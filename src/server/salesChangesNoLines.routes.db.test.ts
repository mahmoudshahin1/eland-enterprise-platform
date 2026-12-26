/**
 * Owner decision (26 Dec): on an ordinary quotation Sales sends the customer's data and the request; the Technical Office adds the
 * cables. Every HTTP route that writes a cable line, its quantity, cutting or drums refuses a Sales role (403, a plain reason), on a
 * draft too. The VIP customer's inquiry keeps its rules, and old drafts with cables still go to the Technical Office with a file.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { inquiriesRouter } from './commercialRoutes';
import { rfqIntakeRouter } from './rfqIntakeRoutes';
import { v2InquiryConfigurationRouter } from './v2InquiryConfigurationRoutes';
import { signTestToken, type RequestActor } from './auth';
import { INITIAL_ROLES, PERMISSION_CATALOG, permissionCode } from '../domain/permissionCatalog';
import { deriveLegacyPermissions } from '../domain/rbacCompatibility';
import { SALES_LINES_REFUSED } from '../domain/salesLineAccess';
import { ensureIdentitySeed } from './identityService';
import { deleteTestInquiries, testPerson } from './costingDoneTestFixture';
import { createInquiryRevision } from './commercialRepository';
import { runQuotationFlowAction } from './quotationFlowService';
import { REQUEST_FILE } from './requestFileTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

function actorFor(role: string): RequestActor {
  const def = INITIAL_ROLES.find((r) => r.code === role);
  assert.ok(def, `${role} is in the role catalog`);
  const codes = def.permissionFilter ? PERMISSION_CATALOG.filter(def.permissionFilter).map(permissionCode) : PERMISSION_CATALOG.map(permissionCode);
  return { id: `u-snl-${role}`, name: role, email: `${role}@test.local`.toLowerCase(), userType: 'internal', role, roles: [role], permissionCodes: codes, permissions: deriveLegacyPermissions(codes) as unknown as Record<string, boolean> };
}

describe('Sales changes no cable line of an ordinary quotation', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SNL${Date.now().toString(36)}`;
  let server: http.Server;
  let base = '';
  let seq = 0;

  before(async () => {
    const app = express();
    app.use(express.json());
    app.use('/api/v2/inquiries', v2InquiryConfigurationRouter);
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/rfq-intake', rfqIntakeRouter);
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    await deleteTestInquiries(`QUO-${stamp}`);
    const users = await getPrisma()!.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await getPrisma()!.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await getPrisma()!.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await new Promise((resolve) => server.close(resolve));
    await disconnectPrisma();
  });

  async function quotation(process: 'STANDARD_WORKFLOW' | 'VIP_FAST_TRACK' = 'STANDARD_WORKFLOW', files: Array<typeof REQUEST_FILE> = [], createdBy = 'SALES_REPRESENTATIVE') {
    seq += 1;
    const number = `QUO-${stamp}-${seq}`;
    return getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, inquiryGroupKey: number, createdBy, status: 'DRAFT', incoterms: 'FOB',
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: process, inquiryProcessSource: process === 'VIP_FAST_TRACK' ? 'CUSTOMER_OVERRIDE' : 'CREATED_BY_SALES' },
        attachments: { create: files },
        lines: { create: [1, 2].map((lineNumber) => ({ lineNumber, cableDescription: `Cable ${lineNumber}`, requestedLengthMeters: 1000, requestedQuantity: 1 })) },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
  }

  async function call(who: RequestActor, method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${signTestToken(who)}`, 'Content-Type': 'application/json' }, body: method === 'DELETE' ? undefined : JSON.stringify(body ?? {}) });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as { error?: string; inquiry?: { id: string } } };
  }

  const linesOf = (inquiryId: string) =>
    getPrisma()!.commercialInquiryLine.findMany({
      where: { inquiryId }, orderBy: { lineNumber: 'asc' },
      select: { id: true, lineNumber: true, cableDescription: true, materialNumber: true, requestedLengthMeters: true, requestedQuantity: true, drumSchedule: true, updatedAt: true },
    });

  /** Every route that writes a line, on the quotation's first line. */
  function writes(id: string, lineIds: string[]): Array<[string, string, unknown?]> {
    const line = `/api/inquiries/${id}/lines/${lineIds[0]}`;
    const v2 = `/api/v2/inquiries/${id}/lines/${lineIds[0]}`;
    return [
      ['POST', `/api/inquiries/${id}/lines`, { cableDescription: 'More', requestedLengthMeters: 500 }],
      ['POST', `/api/inquiries/${id}/lines/reorder`, { lineIds: [...lineIds].reverse() }],
      ['PATCH', line, { requestedLengthMeters: 9 }],
      ['PATCH', line, { cableTolerancePercent: 3 }],
      ['POST', `${line}/duplicate`],
      ['POST', `${line}/drum-schedule/confirm`, { rows: [{ drumCode: 'X', noOfDrums: 1, cuttingLengthM: 100 }] }],
      ['POST', `${line}/drum-schedule/auto-optimize`, { totalLengthMeters: 100 }],
      ['DELETE', line],
      ['POST', `/api/v2/inquiries/${id}/lines`, { cableDescription: 'More' }],
      ['POST', `${v2}/snapshots`, { selections: {} }],
      ['POST', `${v2}/cutting-plans`, {}],
      ['POST', `${v2}/cutting-requirements`, {}],
      ['POST', `${v2}/drum-plans`, {}],
      ['POST', `${v2}/drum-plans/none/validate`],
      ['POST', `${v2}/drum-plans/none/confirm`],
      ['POST', `/api/rfq-intake/inquiries/${id}/commit`, { lines: [{ lineNo: 1, text: '4x16 Cu', quantity: 1, uom: 'KM' }] }],
    ];
  }

  for (const role of ['SALES_REPRESENTATIVE', 'SALES_MANAGER']) {
    it(`${role}: every line route refuses on a draft, and nothing changed`, async () => {
      const q = await quotation();
      const before = await linesOf(q.id);
      for (const [method, path, body] of writes(q.id, q.lines.map((l) => l.id))) {
        const res = await call(actorFor(role), method, path, body);
        assert.equal(res.status, 403, `${method} ${path}: ${JSON.stringify(res.body)}`);
        assert.equal(res.body.error, SALES_LINES_REFUSED, `${method} ${path}`);
      }
      assert.deepEqual(await linesOf(q.id), before);
    });
  }

  it('cables sent with a new quotation are not saved: it starts without a line', async () => {
    const created = await call(actorFor('SALES_REPRESENTATIVE'), 'POST', '/api/inquiries', { customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, lines: [{ cableDescription: '4x16', requestedLengthMeters: 1000 }] });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await linesOf(created.body.inquiry!.id)).length, 0);
    await getPrisma()!.commercialInquiry.delete({ where: { id: created.body.inquiry!.id } });
  });

  it('Copy as new by Sales starts without cables on an ordinary quotation, and with them on a VIP inquiry', async () => {
    for (const [process, count] of [['STANDARD_WORKFLOW', 0], ['VIP_FAST_TRACK', 2]] as const) {
      const q = await quotation(process);
      const copy = await call(actorFor('SALES_REPRESENTATIVE'), 'POST', `/api/inquiries/${q.id}/copy`);
      assert.equal(copy.status, 201, JSON.stringify(copy.body));
      assert.equal((await linesOf(copy.body.inquiry!.id)).length, count, process);
      await getPrisma()!.commercialInquiry.delete({ where: { id: copy.body.inquiry!.id } });
    }
  });

  it('the VIP inquiry keeps its rules: Sales may still change its cables', async () => {
    const vip = await quotation('VIP_FAST_TRACK');
    const res = await call(actorFor('SALES_REPRESENTATIVE'), 'PATCH', `/api/inquiries/${vip.id}/lines/${vip.lines[0].id}`, { requestedLengthMeters: 1200 });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(Number((await linesOf(vip.id))[0].requestedLengthMeters), 1200);
  });

  it('an old draft with cables Sales typed: refused without a file, sent with one, and it keeps its cables; a new version copies them', async () => {
    await ensureIdentitySeed();
    const sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    const engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    const q = await quotation('STANDARD_WORKFLOW', [], sales.name!);
    const send = () => runQuotationFlowAction(q.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, sales);
    await assert.rejects(send(), /Attach the customer's request \(a file or the pasted text\)/);
    await getPrisma()!.commercialInquiryAttachment.create({ data: { inquiryId: q.id, ...REQUEST_FILE, uploadedByDepartment: 'TECHNICAL_OFFICE' } });
    await assert.rejects(send(), /Attach the customer's request/, "the Technical Office's own file is not the request");
    await getPrisma()!.commercialInquiryAttachment.create({ data: { inquiryId: q.id, ...REQUEST_FILE, uploadedByDepartment: 'SALES' } });
    assert.equal((await send()).stage, 'TECHNICAL_OFFICE');
    assert.deepEqual((await linesOf(q.id)).map((l) => l.cableDescription), ['Cable 1', 'Cable 2']);
    await runQuotationFlowAction(q.id, { action: 'take' }, engineer);
    await runQuotationFlowAction(q.id, { action: 'return_to_sales', comment: 'The voltage is missing' }, engineer);
    const next = await createInquiryRevision(q.id, sales);
    assert.deepEqual((await linesOf(next.id)).map((l) => l.cableDescription), ['Cable 1', 'Cable 2']);
  });
});
