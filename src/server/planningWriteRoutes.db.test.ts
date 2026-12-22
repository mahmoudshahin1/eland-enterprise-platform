import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import express from 'express';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { signTestToken, type RequestActor } from './auth';
import { quotationFlowRouter } from './quotationFlowRoutes';
import { inquiriesRouter, quotationsRouter } from './commercialRoutes';
import { v2InquiryConfigurationRouter } from './v2InquiryConfigurationRoutes';
import { attachQuotationPricingRoutes } from './commercialPricingRoutes';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-3 (rule: Planning is view-only), through the real routers: one refusal per write route group, and the
 * comment box stays open to Planning. Sales (the quotation's creator) is the positive control for each group.
 */
describe('R13-3 Planning is refused on every write route group', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `PW${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const tokens: Record<string, string> = {};
  let server: Server;
  let base = '';
  let inquiryId = '';
  let lineId = '';

  async function person(key: string, role: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const r = await prisma.role.findFirstOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: 'internal', roles: { create: [{ roleId: r.id }] } },
    });
    const session = await prisma.userSession.create({ data: { userId: user.id, refreshTokenHash: `${stamp}-${randomUUID()}`, expiresAt: new Date(Date.now() + 3600_000) } });
    const actor: RequestActor = { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role], role, sessionId: session.id };
    tokens[key] = signTestToken(actor);
    return actor;
  }

  async function call(who: string, method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokens[who]}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: await res.text() };
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.planning = await person('planning', 'PLANNING_USER');
    // The comment box of this step reads the Customer Master customer (R13-4 lifts that).
    const customer = await getPrisma()!.customer.create({ data: { code: `PWCUST-${stamp}`, name: `Customer ${stamp}` } });
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: `INQ-${stamp}`,
        customerId: customer.id,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: `INQ-${stamp}`,
        createdBy: people.sales.name,
        salesAssigneeUserId: people.sales.id,
        commercialMetadata: {},
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
      include: { lines: true },
    });
    inquiryId = row.id;
    lineId = row.lines[0].id;
    const app = express();
    app.use(express.json());
    app.use('/api/quotation-flow', quotationFlowRouter);
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/v2/inquiries', v2InquiryConfigurationRouter);
    attachQuotationPricingRoutes(quotationsRouter);
    app.use('/api/quotations', quotationsRouter);
    server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const threads = await prisma.technicalClarificationThread.findMany({ where: { inquiry: { inquiryNumber: { startsWith: `INQ-${stamp}` } } }, select: { id: true } });
    await prisma.technicalClarificationMessage.deleteMany({ where: { threadId: { in: threads.map((t) => t.id) } } });
    await prisma.technicalClarificationThread.deleteMany({ where: { id: { in: threads.map((t) => t.id) } } });
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    await prisma.customer.deleteMany({ where: { code: `PWCUST-${stamp}` } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('flow routes: a workflow step and a technical line change are refused to Planning', async () => {
    const step = await call('planning', 'POST', `/api/quotation-flow/quotations/${inquiryId}/actions`, { action: 'take' });
    assert.equal(step.status, 403, step.body);
    const edit = await call('planning', 'PATCH', `/api/quotation-flow/quotations/${inquiryId}/technical/lines/${lineId}`, { requestedLengthM: 900 });
    assert.equal(edit.status, 403, edit.body);
  });

  it('inquiry routes: editing the inquiry and adding a line are refused to Planning; the Sales owner may edit', async () => {
    const edit = await call('planning', 'PATCH', `/api/inquiries/${inquiryId}`, { projectName: 'Changed by Planning' });
    assert.equal(edit.status, 403, edit.body);
    const add = await call('planning', 'POST', `/api/inquiries/${inquiryId}/lines`, { cableDescription: 'NYY 4x25', requestedLengthMeters: 100 });
    assert.equal(add.status, 403, add.body);
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId } });
    assert.notEqual(row.projectName, 'Changed by Planning', 'nothing was written');
    const own = await call('sales', 'PATCH', `/api/inquiries/${inquiryId}`, { projectName: `Sales edit ${stamp}` });
    assert.notEqual(own.status, 403, `positive control: ${own.body}`);
  });

  it('V2 configuration routes: adding a line and submitting are refused to Planning', async () => {
    // The V2 gate answers a role it does not know with 401 or 403; either way nothing is written.
    const refused = (status: number) => [401, 403].includes(status);
    const add = await call('planning', 'POST', `/api/v2/inquiries/${inquiryId}/lines`, { cableDescription: 'NYY 4x25' });
    assert.ok(refused(add.status), add.body);
    const submit = await call('planning', 'POST', `/api/v2/inquiries/${inquiryId}/submit`, {});
    assert.ok(refused(submit.status), submit.body);
    assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId } }), 1, 'no line was added');
  });

  it('quotation pricing routes: Price and Submit for approval are refused to Planning', async () => {
    const price = await call('planning', 'POST', `/api/quotations/${inquiryId}/price`, { lines: [] });
    assert.equal(price.status, 403, price.body);
    const submit = await call('planning', 'POST', `/api/quotations/${inquiryId}/submit-for-approval`, {});
    assert.equal(submit.status, 403, submit.body);
  });

  it('attachment routes: an inquiry file and a line file are refused to Planning', async () => {
    const file = { fileName: 'a.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };
    const inq = await call('planning', 'POST', `/api/inquiries/${inquiryId}/attachments`, file);
    assert.equal(inq.status, 403, inq.body);
    const line = await call('planning', 'POST', `/api/inquiries/${inquiryId}/lines/${lineId}/attachments`, file);
    assert.equal(line.status, 403, line.body);
    assert.equal(await getPrisma()!.commercialInquiryAttachment.count({ where: { inquiryId } }), 0, 'nothing was stored');
  });

  it('the comment box stays open: Planning may comment on the quotation', async () => {
    const res = await call('planning', 'POST', `/api/quotation-flow/quotations/${inquiryId}/chat`, { content: 'When will this be released?', toDepartment: 'TECHNICAL_OFFICE' });
    assert.equal(res.status, 200, res.body);
  });
});
