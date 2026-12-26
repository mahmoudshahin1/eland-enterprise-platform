/**
 * B2 review (Ehab, 19 Dec: "All tenant and ownership checks must be enforced server-side and fail closed"): the custom
 * cable drawer's Return to Costing / Return to Technical Office follow the Sales workbench's owner rule. No database:
 * the rule runs with injected readers and a fake transaction, and the repository's source is read to prove the check
 * runs before the write and inside it. The same cases against a database (and through the route) are in
 * customCableSalesReturnOwner.db.test.ts.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { describe, it } from 'node:test';
import type { Prisma } from '@prisma/client';
import type { RequestActor } from './auth';
import { mapErrorToHttp } from './httpErrorMapper';
import {
  assertMaySalesReturnCustomCable,
  assertMaySalesReturnCustomCableInTx,
  isCustomCableSalesReturn,
  SalesReturnAccessError,
  type SalesReturnAccessDeps,
  type SalesReturnGrant,
  type SalesReturnInquiry,
} from './customCableSalesReturnAccess';
import { salesMayReturnCustomCable, SALES_HOLDER_OR_MANAGER_MESSAGE } from '../domain/salesWorkbench';

const actor = (id: string, roles: string[], userType: 'internal' | 'customer' = 'internal'): RequestActor => ({
  id,
  name: id,
  email: `${id}@test.local`,
  userType,
  role: roles[0],
  roles,
});

const rep1 = actor('rep-1', ['SALES_REPRESENTATIVE']);
const rep2 = actor('rep-2', ['SALES_REPRESENTATIVE']);
const manager = actor('sales-mgr', ['SALES_MANAGER']);
const admin = actor('admin', ['SYSTEM_ADMINISTRATOR']);
const customer = actor('buyer', ['CUSTOMER_USER'], 'customer');
const engineer = actor('eng', ['TECHNICAL_OFFICE_ENGINEER']);
const costing = actor('cost', ['COSTING_USER']);

function deps(inquiry: SalesReturnInquiry | null, owned: Record<string, string[]> = {}): SalesReturnAccessDeps & { reads: string[] } {
  const reads: string[] = [];
  return {
    reads,
    async loadInquiry(id) {
      reads.push(`inquiry:${id}`);
      return inquiry && inquiry.id === id ? inquiry : null;
    },
    async ownedCustomerIds(userId) {
      reads.push(`owned:${userId}`);
      return owned[userId] ?? [];
    },
  };
}

const heldBy = (userId: string | null, customerMasterId: string | null = 'cust-A'): SalesReturnInquiry => ({
  id: 'inq-1',
  salesAssigneeUserId: userId,
  customerMasterId,
});

const forbidden = (err: unknown) => {
  assert.ok(err instanceof SalesReturnAccessError, String(err));
  assert.equal(err.code, 'FORBIDDEN');
  return true;
};

describe('B2 review: the shared rule (src/domain/salesWorkbench.ts)', () => {
  it('holder or manager, and on an unheld inquiry a rep whose team owns the customer', () => {
    assert.equal(salesMayReturnCustomCable('rep-1', { userId: 'rep-1', isManager: false }, false), true);
    assert.equal(salesMayReturnCustomCable('rep-1', { userId: 'rep-2', isManager: false }, true), false, 'owning the customer never beats another holder');
    assert.equal(salesMayReturnCustomCable('rep-1', { userId: 'mgr', isManager: true }, false), true);
    assert.equal(salesMayReturnCustomCable(null, { userId: 'mgr', isManager: true }, false), true);
    assert.equal(salesMayReturnCustomCable(null, { userId: 'rep-2', isManager: false }, true), true);
    assert.equal(salesMayReturnCustomCable(null, { userId: 'rep-2', isManager: false }, false), false);
  });
});

describe('B2 review: who may return a custom cable from Sales (before the write)', () => {
  it('only the two drawer returns are covered', () => {
    assert.equal(isCustomCableSalesReturn('sales_return_to_costing'), true);
    assert.equal(isCustomCableSalesReturn('sales_return_to_to'), true);
    for (const other of ['notify_customer', 'return_costing', 'return_to_to', 'assign', 'approve'] as const) {
      assert.equal(isCustomCableSalesReturn(other), false, other);
    }
  });

  it('allows the inquiry\'s assigned Sales user', async () => {
    const grant = await assertMaySalesReturnCustomCable('inq-1', rep1, deps(heldBy('rep-1')));
    assert.equal(grant.sales.userId, 'rep-1');
    assert.equal(grant.inquiry?.id, 'inq-1');
  });

  it('refuses another rep on an inquiry someone else holds, even when their team owns the customer', async () => {
    await assert.rejects(assertMaySalesReturnCustomCable('inq-1', rep2, deps(heldBy('rep-1'))), forbidden);
    await assert.rejects(assertMaySalesReturnCustomCable('inq-1', rep2, deps(heldBy('rep-1'), { 'rep-2': ['cust-A'] })), (err: Error) => {
      forbidden(err);
      assert.equal(err.message, SALES_HOLDER_OR_MANAGER_MESSAGE);
      return true;
    });
  });

  it('allows a Sales manager and an administrator without reading the inquiry', async () => {
    for (const who of [manager, admin]) {
      const d = deps(heldBy('rep-1'));
      const grant = await assertMaySalesReturnCustomCable('inq-1', { ...who, permissions: { salesQuotations: true } }, d);
      assert.equal(grant.sales.isManager, true, who.id);
      assert.equal(grant.inquiry, null, who.id);
      assert.deepEqual(d.reads, [], who.id);
    }
  });

  it('on an inquiry nobody holds: a rep whose Sales team owns the customer, nobody else', async () => {
    await assertMaySalesReturnCustomCable('inq-1', rep2, deps(heldBy(null), { 'rep-2': ['cust-A'] }));
    await assert.rejects(assertMaySalesReturnCustomCable('inq-1', rep2, deps(heldBy(null), { 'rep-2': ['cust-B'] })), forbidden);
    await assert.rejects(assertMaySalesReturnCustomCable('inq-1', rep2, deps(heldBy(null, null), { 'rep-2': ['cust-A'] })), forbidden);
  });

  it('fails closed: no inquiry on the request, or an inquiry that cannot be read', async () => {
    await assert.rejects(assertMaySalesReturnCustomCable(null, rep1, deps(heldBy('rep-1'))), forbidden);
    await assert.rejects(assertMaySalesReturnCustomCable('inq-gone', rep1, deps(heldBy('rep-1'))), forbidden);
  });

  it('refuses a customer, a Technical Office engineer and a Costing user (403)', async () => {
    for (const who of [customer, engineer, costing]) {
      await assert.rejects(assertMaySalesReturnCustomCable('inq-1', who, deps(heldBy(who.id as string))), forbidden, who.id);
    }
  });

  it('the refusal is answered with 403 FORBIDDEN by the shared error mapper', () => {
    const mapped = mapErrorToHttp(new SalesReturnAccessError(SALES_HOLDER_OR_MANAGER_MESSAGE), { authenticated: true });
    assert.equal(mapped.status, 403);
    assert.equal((mapped.body as { code?: string }).code, 'FORBIDDEN');
  });
});

/** A transaction that records the lock and answers the inquiry as it is "now". */
function fakeTx(now: SalesReturnInquiry | null) {
  const calls: string[] = [];
  const tx = {
    $queryRaw: (strings: TemplateStringsArray, ...values: unknown[]) => {
      calls.push(`${strings.join('?').replace(/\s+/g, ' ').trim()} [${values.join(',')}]`);
      return Promise.resolve([]);
    },
    commercialInquiry: {
      findUnique: async () => {
        calls.push('read');
        return now;
      },
    },
  };
  return { tx: tx as unknown as Prisma.TransactionClient, calls };
}

describe('B2 review: the re-check inside the write transaction', () => {
  const repGrant: SalesReturnGrant = { sales: { userId: 'rep-1', isManager: false }, inquiry: heldBy('rep-1'), ownsCustomer: false };

  it('locks the inquiry row, reads it again and lets the unchanged holder through', async () => {
    const { tx, calls } = fakeTx(heldBy('rep-1'));
    await assertMaySalesReturnCustomCableInTx(tx, repGrant);
    assert.match(calls[0], /SELECT id FROM "CommercialInquiry" WHERE id = \? FOR UPDATE \[inq-1\]/);
    assert.equal(calls[1], 'read');
  });

  it('refuses when the inquiry was given to another rep after the first check', async () => {
    const { tx } = fakeTx(heldBy('rep-2'));
    await assert.rejects(assertMaySalesReturnCustomCableInTx(tx, repGrant), forbidden);
  });

  it('refuses when the inquiry is gone, and reports a changed customer as a change (CONFLICT)', async () => {
    await assert.rejects(assertMaySalesReturnCustomCableInTx(fakeTx(null).tx, repGrant), forbidden);
    await assert.rejects(assertMaySalesReturnCustomCableInTx(fakeTx(heldBy('rep-1', 'cust-B')).tx, repGrant), (err: Error & { code?: string }) => {
      assert.equal(err.code, 'CONFLICT');
      return true;
    });
  });

  it('a rep whose team owns the customer still passes when the holder released the inquiry meanwhile', async () => {
    const owner: SalesReturnGrant = { ...repGrant, ownsCustomer: true };
    await assertMaySalesReturnCustomCableInTx(fakeTx(heldBy(null)).tx, owner);
    await assert.rejects(assertMaySalesReturnCustomCableInTx(fakeTx(heldBy(null)).tx, repGrant), forbidden);
  });

  it('a Sales manager\'s grant locks and reads nothing', async () => {
    const { tx, calls } = fakeTx(heldBy('rep-2'));
    await assertMaySalesReturnCustomCableInTx(tx, { sales: { userId: 'mgr', isManager: true }, inquiry: null, ownsCustomer: false });
    assert.deepEqual(calls, []);
  });
});

describe('B2 review: the repository runs the check before the write and inside it', () => {
  const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'customCableRequestRepository.ts');
  const text = readFileSync(file, 'utf8');
  const start = text.indexOf('export async function transitionCustomCableRequest(');
  const body = text.slice(start, text.indexOf('\n}\n', start));

  it('checks the Sales return before the transaction opens', () => {
    const check = body.indexOf('await assertMaySalesReturnCustomCable(row.inquiryId, actor)');
    assert.ok(check > 0, 'transitionCustomCableRequest calls assertMaySalesReturnCustomCable');
    assert.ok(body.indexOf('isCustomCableSalesReturn(action)') > 0, 'only for the Sales returns');
    assert.ok(check < body.indexOf('prisma.$transaction('), 'before the write transaction');
  });

  it('re-checks inside the transaction, after the user locks and before the request row is locked or written', () => {
    const tx = body.indexOf('prisma.$transaction(');
    const inTx = body.indexOf('assertMaySalesReturnCustomCableInTx(tx, salesReturnGrant)');
    assert.ok(inTx > tx, 'inside the transaction');
    assert.ok(inTx > body.indexOf('lockUsersOrderedTx(', tx));
    assert.ok(inTx < body.indexOf('lockRequestsOrderedTx(', tx));
    assert.ok(inTx < body.indexOf('updateRequestIfUnchanged(', tx));
  });
});
