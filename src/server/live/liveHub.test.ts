import test from 'node:test';
import assert from 'node:assert/strict';
import type { Response } from 'express';
import { LiveHub, topicsOf } from './liveHub';
import { describeWrite } from './livePublisher';
import type { LiveMessage } from '../../domain/liveTopics';

/** A stand-in for an Express response that records what was written. */
function fakeResponse() {
  const chunks: string[] = [];
  const res = {
    writableEnded: false,
    destroyed: false,
    write(chunk: string) {
      chunks.push(chunk);
      return true;
    },
    end() {
      res.writableEnded = true;
    },
  };
  const events = (name: string) =>
    chunks
      .filter((c) => c.startsWith(`event: ${name}\n`))
      .map((c) => JSON.parse(c.split('\ndata: ')[1]) as LiveMessage);
  return { res: res as unknown as Response, raw: res, chunks, events };
}

const internal = (userId: string, roles: string[] = []) => ({ userId, userType: 'internal', roles });

test('a quotation change reaches internal users only, never customers', async () => {
  const hub = new LiveHub({ windowMs: 1000 });
  const sales = fakeResponse();
  const customer = fakeResponse();
  hub.add(sales.res, internal('u-sales'));
  hub.add(customer.res, { userId: 'u-cust', userType: 'customer', roles: ['CUSTOMER'] });
  hub.publish({ kind: 'line', scope: { kind: 'internal' }, inquiryIds: ['inq-1'] });
  await hub.flush();
  const [msg] = sales.events('change');
  assert.deepEqual(msg.changes, [{ kind: 'line', topics: ['quotations', 'quotation:inq-1'] }]);
  assert.equal(customer.events('change').length, 0);
  hub.closeAll();
});

test('a notification reaches its own user, or the members of its role, and nobody else', async () => {
  const hub = new LiveHub({ windowMs: 1000 });
  const a = fakeResponse();
  const b = fakeResponse();
  const costing = fakeResponse();
  hub.add(a.res, internal('u-a'));
  hub.add(b.res, internal('u-b'));
  hub.add(costing.res, internal('u-c', ['COSTING_MANAGER']));
  hub.publish({ kind: 'notification', scope: { kind: 'users', userIds: ['u-a'] } });
  await hub.flush();
  assert.equal(a.events('change').length, 1);
  assert.equal(b.events('change').length, 0);
  assert.equal(costing.events('change').length, 0);
  hub.publish({ kind: 'notification', scope: { kind: 'roles', roles: ['COSTING_MANAGER'] } });
  await hub.flush();
  assert.equal(costing.events('change').length, 1);
  assert.equal(a.events('change').length, 1);
  hub.closeAll();
});

test('a burst of writes in one window is one message, de-duplicated, with lines resolved to their quotation', async () => {
  const hub = new LiveHub({
    windowMs: 1000,
    resolver: {
      inquiriesOfLines: async (ids) => new Map(ids.map((id) => [id, 'inq-9'])),
      recordsOfThreads: async (ids) => new Map(ids.map((id) => [id, { inquiryId: null, requestId: 'req-3' }])),
    },
  });
  const c = fakeResponse();
  hub.add(c.res, internal('u-1'));
  for (let i = 0; i < 10; i += 1) hub.publish({ kind: 'line', scope: { kind: 'internal' }, lineIds: [`line-${i}`] });
  hub.publish({ kind: 'quotation', scope: { kind: 'internal' }, threadIds: ['thr-1'] });
  await hub.flush();
  const msgs = c.events('change');
  assert.equal(msgs.length, 1);
  assert.deepEqual(msgs[0].changes, [
    { kind: 'line', topics: ['quotations', 'quotation:inq-9'] },
    { kind: 'quotation', topics: ['quotations', 'requests', 'request:req-3'] },
  ]);
  hub.closeAll();
});

test('heartbeat pings every open stream; a closed stream is removed and gets nothing more', async () => {
  const hub = new LiveHub({ windowMs: 1000 });
  const open = fakeResponse();
  const gone = fakeResponse();
  hub.add(open.res, internal('u-1'));
  const remove = hub.add(gone.res, internal('u-2'));
  hub.heartbeat();
  assert.equal(open.chunks.filter((c) => c.startsWith('event: ping')).length, 1);
  assert.equal(gone.chunks.filter((c) => c.startsWith('event: ping')).length, 1);
  remove();
  assert.equal(hub.connectionCount, 1);
  hub.heartbeat();
  hub.publish({ kind: 'quotation', scope: { kind: 'internal' }, inquiryIds: ['x'] });
  await hub.flush();
  assert.equal(gone.chunks.length, 1);
  // A stream that ended under us is dropped on the next write.
  open.raw.writableEnded = true;
  hub.heartbeat();
  assert.equal(hub.connectionCount, 0);
  hub.closeAll();
});

test('a user with more tabs than the cap loses the oldest stream', () => {
  const hub = new LiveHub({ maxConnectionsPerUser: 2 });
  const first = fakeResponse();
  const second = fakeResponse();
  const third = fakeResponse();
  hub.add(first.res, internal('u-1'));
  hub.add(second.res, internal('u-1'));
  hub.add(third.res, internal('u-1'));
  assert.equal(hub.connectionsOf('u-1'), 2);
  assert.equal(first.raw.writableEnded, true);
  assert.equal(third.raw.writableEnded, false);
  // The evicted stream is told why before it closes (its browser then does not reconnect at once).
  assert.deepEqual(first.events('evicted'), [{ reason: 'too-many-streams', max: 2 }]);
  assert.equal(second.events('evicted').length, 0);
  hub.closeAll();
});

test('topicsOf names list and record topics', () => {
  assert.deepEqual(topicsOf({ kind: 'order', scope: { kind: 'internal' }, orderIds: ['o1'] }), ['orders', 'order:o1']);
  assert.deepEqual(topicsOf({ kind: 'assignment', scope: { kind: 'internal' }, requestIds: ['r1'], inquiryIds: ['i1'] }), [
    'quotations',
    'quotation:i1',
    'requests',
    'request:r1',
  ]);
});

test('describeWrite: what each write publishes', () => {
  assert.deepEqual(describeWrite('CommercialInquiry', 'findMany', {}, []), [], 'reads publish nothing');
  assert.deepEqual(describeWrite('CableMaster', 'update', { where: { id: 'c' } }, {}), [], 'models no page shows live publish nothing');
  assert.deepEqual(describeWrite('CommercialInquiry', 'update', { where: { id: 'i1' }, data: { status: 'X' } }, { id: 'i1', supersedesInquiryId: null }), [
    { kind: 'quotation', scope: { kind: 'internal' }, inquiryIds: ['i1'] },
  ]);
  const version = describeWrite('CommercialInquiry', 'create', { data: { supersedesInquiryId: 'i1' } }, { id: 'i2', supersedesInquiryId: 'i1' });
  assert.equal(version[0].kind, 'version');
  assert.deepEqual(version[0].inquiryIds, ['i2', 'i1']);
  const line = describeWrite('CommercialInquiryLine', 'updateMany', { where: { inquiryId: 'i1', id: { in: ['l1', 'l2'] } }, data: { sortOrder: 1 } }, { count: 2 });
  assert.deepEqual(line[0].inquiryIds, ['i1']);
  assert.deepEqual(line[0].lineIds, ['l1', 'l2']);
  assert.deepEqual(describeWrite('V2DrumPlan', 'create', { data: { inquiryLineId: 'l7' } }, { id: 'd', inquiryLineId: 'l7' })[0].lineIds, ['l7']);
  assert.equal(describeWrite('QuotationFlow', 'update', { where: { id: 'f' }, data: { holderUserId: 'u' } }, { inquiryId: 'i1' })[0].kind, 'assignment');
  assert.equal(describeWrite('QuotationFlow', 'update', { where: { id: 'f' }, data: { status: 'DONE' } }, { inquiryId: 'i1' })[0].kind, 'status');
  const request = describeWrite('TechnicalOfficeRequest', 'update', { where: { id: 'r1' }, data: { assignedToUserId: 'u' } }, { id: 'r1', inquiryId: 'i1' });
  assert.equal(request[0].kind, 'assignment');
  assert.deepEqual(request[0].requestIds, ['r1']);
  assert.deepEqual(describeWrite('SalesOrderRelease', 'create', { data: { salesOrderId: 'o1' } }, { id: 'rel', salesOrderId: 'o1' })[0].orderIds, ['o1']);
  const notes = describeWrite(
    'UserNotification',
    'createMany',
    { data: [{ userAccountId: 'u1' }, { userAccountId: 'u2' }, { roleCode: 'SALES_MANAGER' }] },
    { count: 3 }
  );
  assert.deepEqual(notes, [
    { kind: 'notification', scope: { kind: 'users', userIds: ['u1', 'u2'] } },
    { kind: 'notification', scope: { kind: 'roles', roles: ['SALES_MANAGER'] } },
  ]);
  // Mark all read: the reader's own bell (their other tabs), never anyone else's.
  assert.deepEqual(describeWrite('UserNotification', 'updateMany', { where: { readAt: null, OR: [{ userAccountId: 'u1' }, { roleCode: { in: ['R'] }, userAccountId: null }] }, data: { readAt: new Date() } }, { count: 4 }), [
    { kind: 'notification', scope: { kind: 'users', userIds: ['u1'] } },
  ]);
  assert.deepEqual(describeWrite('UserNotification', 'updateMany', { where: { roleCode: 'R' }, data: { readAt: new Date() } }, { count: 4 }), []);
});
