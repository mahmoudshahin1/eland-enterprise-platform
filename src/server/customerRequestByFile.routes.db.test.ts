/**
 * Owner decision (26 Dec): an ordinary customer sends a request from the portal with a file alone. It reaches Sales (Customer requests)
 * with its file, Sales sends it to the Technical Office, which reads the file and adds the cables, and it is costed, offered and answered
 * like a quotation Sales made. With neither a file nor a cable the server refuses. The VIP customer still needs cables and Calculate.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { inquiriesRouter } from './commercialRoutes';
import { salesWorkbenchRouter } from './salesWorkbenchRoutes';
import { signTestToken, type RequestActor } from './auth';
import { ensureIdentitySeed } from './identityService';
import { CUSTOMER_REQUEST_IS_EMPTY } from '../domain/customerRequest';
import { isSalesPathQuotation } from '../domain/salesQuotationPage';
import { pendingProposalJobs } from './cableLibrary/cableProposalService';
import { getQuotationFlow, runQuotationFlowAction } from './quotationFlowService';
import { addTechnicalOfficeLine, updateTechnicalOfficeLine } from './quotationFlowTechnicalRepository';
import { createV2QuotationDraft, issueV2Quotation, persistV2QuotationPricing, approveV2Quotation } from './v2QuotationRepository';
import { getCustomerReplyState, recordCustomerReplyOnBehalf } from './customerReplyOnBehalfService';
import { assertMayViewLineCostBreakdown } from './lineCostingAccess';
import { addV2InquiryLine } from './v2InquiryConfigurationRepository';
import { readFlowLockMeta } from '../domain/quotationFlow';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, joinSalesTeam, seedCostableMasters, testPerson, type CostableMasters } from './costingDoneTestFixture';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

describe("An ordinary customer's request with a file alone", { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CRF${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const tokens = new Map<RequestActor, string>();
  let masters: CostableMasters | null = null;
  let server: http.Server;
  let base = '';
  let seq = 0;

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.manager = await testPerson(stamp, 'mgr', 'SALES_MANAGER');
    await joinSalesTeam(stamp, people.manager, 'LOCAL');
    masters = await seedCostableMasters(stamp);
    const customer = await prisma.customer.create({ data: { code: `C-${stamp}`, name: `Customer ${stamp}`, defaultInquiryProcessCode: 'STANDARD_WORKFLOW' } });
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'CUSTOMER_USER' } });
    const user = await prisma.userAccount.create({
      data: { username: `buyer-${stamp}`.toLowerCase(), email: `buyer-${stamp}@test.local`.toLowerCase(), fullName: 'Portal Buyer', passwordHash: 'x', userType: 'customer', roles: { create: { roleId: role.id } } },
    });
    await prisma.customerUser.create({ data: { customerId: customer.id, userAccountId: user.id, status: 'ACTIVE' } });
    people.buyer = { id: user.id, name: user.fullName, email: user.email, userType: 'customer', roles: ['CUSTOMER_USER'], customerId: customer.id, customerScopeKeys: [customer.id, customer.code], customerMasterIds: [customer.id] };

    for (const person of Object.values(people)) {
      const session = await prisma.userSession.create({ data: { userId: person.id!, refreshTokenHash: `${stamp}-${person.id}`, expiresAt: new Date(Date.now() + 3_600_000) } });
      tokens.set(person, signTestToken({ ...person, sessionId: session.id }));
    }

    const app = express();
    app.use(express.json({ limit: '5mb' }));
    app.use('/api/inquiries', inquiriesRouter);
    app.use('/api/sales-workbench', salesWorkbenchRouter);
    server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  after(async () => {
    const prisma = getPrisma()!;
    await Promise.allSettled([...pendingProposalJobs]);
    await prisma.epcSalesOrder.deleteMany({ where: { customerId: people.buyer.customerId! } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    const ids = users.map((u) => u.id);
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.customerUser.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await prisma.storedFile.deleteMany({ where: { ownerCustomerId: people.buyer.customerId! } });
    await prisma.customer.deleteMany({ where: { id: people.buyer.customerId! } });
    await cleanupCostableMasters(stamp, masters);
    await new Promise((resolve) => server.close(resolve));
    await disconnectPrisma();
  });

  async function call(who: RequestActor, method: string, path: string, body?: unknown) {
    const res = await fetch(`${base}${path}`, { method, headers: { Authorization: `Bearer ${tokens.get(who)}`, 'Content-Type': 'application/json' }, body: method === 'GET' || method === 'DELETE' ? undefined : JSON.stringify(body ?? {}) });
    return { status: res.status, body: (await res.json().catch(() => ({}))) as Record<string, any> };
  }

  /** The customer's own draft, as New Inquiry in the portal makes it. */
  async function draft(process: 'STANDARD_WORKFLOW' | 'VIP_FAST_TRACK' = 'STANDARD_WORKFLOW', lines = 0) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    return getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, inquiryGroupKey: number, customerId: people.buyer.customerId!, customerMasterId: people.buyer.customerId!, customerName: `Customer ${stamp}`, createdBy: 'Portal Buyer', currency: 'USD', status: 'DRAFT',
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: process, inquiryProcessSource: 'CUSTOMER_DEFAULT' },
        lines: { create: Array.from({ length: lines }, (_, i) => ({ lineNumber: i + 1, cableDescription: `Cable ${i + 1}`, requestedLengthMeters: 1000, requestedQuantity: 1 })) },
      },
    });
  }
  const attach = (id: string, fileName = 'BOQ.csv', text = 'Description,Qty,Unit\n4x240 Cu XLPE SWA PVC 0.6/1kV,2,km\n') =>
    call(people.buyer, 'POST', `/api/inquiries/${id}/attachments`, { fileName, mimeType: 'text/csv', contentBase64: Buffer.from(text).toString('base64') });
  const inCustomerRequests = async (id: string) => {
    const { requests } = (await call(people.sales, 'GET', '/api/sales-workbench')).body;
    return requests.some((r: { inquiryId?: string; id?: string }) => (r.inquiryId ?? r.id) === id);
  };
  const sendToSales = (id: string) => call(people.buyer, 'POST', `/api/inquiries/${id}/send-to-sales`, {});

  it('neither a file nor a cable: refused, saying what is missing, and nothing reaches Sales', async () => {
    const q = await draft();
    const refused = await sendToSales(q.id);
    assert.equal(refused.status, 422, JSON.stringify(refused.body));
    assert.equal(refused.body.error, CUSTOMER_REQUEST_IS_EMPTY);
    assert.equal(await inCustomerRequests(q.id), false);
  });

  it('a VIP inquiry with a file alone is still refused: it needs cables and Calculate', async () => {
    const q = await draft('VIP_FAST_TRACK');
    assert.equal((await attach(q.id)).status, 201);
    const refused = await sendToSales(q.id);
    assert.equal(refused.status, 422);
    assert.match(refused.body.error, /Add at least one cable line/);
  });

  it('cable lines alone reach Sales too, and go on to the Technical Office without a file', async () => {
    const q = await draft('STANDARD_WORKFLOW', 2);
    assert.equal((await sendToSales(q.id)).status, 200);
    assert.equal((await call(people.sales, 'POST', `/api/sales-workbench/${q.id}/take`)).status, 200);
    assert.equal((await runQuotationFlowAction(q.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales)).stage, 'TECHNICAL_OFFICE');
  });

  it('a file alone, all the way: Sales, Technical Office (the file is read), Costing, the offer, and Sales approves it', async () => {
    const prisma = getPrisma()!;
    const q = await draft();
    const attached = await attach(q.id);
    assert.equal(attached.status, 201, JSON.stringify(attached.body));
    const sent = await sendToSales(q.id);
    assert.equal(sent.status, 200, JSON.stringify(sent.body));
    assert.equal(sent.body.inquiry.commercialMetadata.submittedToSales, true);
    assert.equal((await sendToSales(q.id)).body.alreadySent, true, 'a second press sends nothing again');
    await Promise.allSettled([...pendingProposalJobs]);
    assert.ok((await prisma.cableItemProposal.count({ where: { inquiryId: q.id } })) > 0, 'the item list was read, as one Sales attached');

    // The file the customer sent stays on the request.
    const [file] = await prisma.commercialInquiryAttachment.findMany({ where: { inquiryId: q.id } });
    const removed = await call(people.buyer, 'DELETE', `/api/inquiries/${q.id}/attachments/${file.id}`);
    assert.ok(removed.status >= 400, `refused: ${removed.status}`);

    // Customer requests: listed, with the file, and worked on from the quotation page.
    assert.equal(await inCustomerRequests(q.id), true);
    assert.equal((await call(people.sales, 'POST', `/api/sales-workbench/${q.id}/take`)).status, 200);
    const opened = (await call(people.sales, 'GET', `/api/sales-workbench/${q.id}`)).body.detail;
    assert.equal(opened.onPath, true);
    assert.deepEqual(opened.requestFiles.map((f: { fileName: string }) => f.fileName), ['BOQ.csv']);
    assert.equal(opened.actions.canMarkWon, false);
    const flow = await getQuotationFlow(q.id, people.sales);
    assert.equal(isSalesPathQuotation(flow), true, 'the quotation page opens it');
    assert.ok(flow.availableActions.includes('send_to_technical_office'));

    await runQuotationFlowAction(q.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(q.id, { action: 'take' }, people.engineer);
    await addTechnicalOfficeLine(q.id, { materialNumber: masters!.material, cableDescription: 'From the BOQ', requestedLengthMeters: 1000 }, people.engineer);
    const line = await prisma.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: q.id } });
    await updateTechnicalOfficeLine(q.id, line.id, { drumSchedule: { rows: [{ drumCode: masters!.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }], source: 'MANUAL' } }, people.engineer);
    await runQuotationFlowAction(q.id, { action: 'release' }, people.engineer);
    await runQuotationFlowAction(q.id, { action: 'costing_complete' }, people.costing);
    await assert.rejects(assertMayViewLineCostBreakdown(people.sales, q.id), "a Sales representative does not read the cost breakdown, as on a quotation Sales made");

    await createV2QuotationDraft(q.id, people.sales);
    await persistV2QuotationPricing(q.id, people.sales, { terms: { marginPercent: 20 } });
    await approveV2Quotation(q.id, people.manager, { alarmApprovalReason: 'Agreed' });
    assert.ok((await issueV2Quotation(q.id, people.sales)).issuedAt);
    assert.equal((await getCustomerReplyState(q.id, people.sales)).canRecord, true, 'the customer has a portal account and Sales does not wait');
    const state = await recordCustomerReplyOnBehalf(q.id, { decision: 'ACCEPT', customerDecisionDate: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10) }, people.sales);
    assert.equal(state.decision?.decision, 'ACCEPT');
    assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: q.id, status: 'DRAFT' } }), 1);
  });

  it('once sent it is fixed for the customer on every route, a file may still be added, and only the customer uses the portal approval', async () => {
    const prisma = getPrisma()!;
    const q = await draft('STANDARD_WORKFLOW', 1);
    assert.equal((await attach(q.id)).status, 201);
    assert.equal((await sendToSales(q.id)).status, 200);
    await assert.rejects(addV2InquiryLine(q.id, { cableDescription: 'Late cable' }, people.buyer), /already with Sales/);
    assert.equal(await prisma.commercialInquiryLine.count({ where: { inquiryId: q.id } }), 1);
    assert.equal((await attach(q.id, 'Spec.csv')).status, 201);
    const approve = await call(people.sales, 'POST', `/api/inquiries/${q.id}/approve`, {});
    assert.equal(approve.status, 403, JSON.stringify(approve.body));
    assert.match(approve.body.error, /Only the customer approves here/);
  });

  it('a new version stays with the customer until they send it, and a Send never takes the Technical Office off a version it works on', async () => {
    const prisma = getPrisma()!;
    const q = await draft();
    assert.equal((await attach(q.id)).status, 201);
    assert.equal((await sendToSales(q.id)).status, 200);
    assert.equal((await call(people.sales, 'POST', `/api/sales-workbench/${q.id}/take`)).status, 200);
    const send = { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' } as const;
    await runQuotationFlowAction(q.id, send, people.sales);
    const revised = await call(people.buyer, 'POST', `/api/inquiries/${q.id}/revisions`, { reason: 'Another drawing' });
    assert.equal(revised.status, 201, JSON.stringify(revised.body));
    const v2 = await prisma.commercialInquiry.findFirstOrThrow({ where: { supersedesInquiryId: q.id } });
    await assert.rejects(runQuotationFlowAction(v2.id, send, people.sales), /has not sent this version to Sales yet/);
    // Their own unsent version: a wrong file can go.
    const [file] = await prisma.commercialInquiryAttachment.findMany({ where: { inquiryId: v2.id } });
    assert.equal((await call(people.buyer, 'DELETE', `/api/inquiries/${v2.id}/attachments/${file.id}`)).status, 200);
    assert.equal((await attach(v2.id, 'New.csv')).status, 201);
    // As data saved before this rule: at the Technical Office, not marked as sent by the customer.
    const meta = v2.commercialMetadata as Record<string, unknown>;
    const lock = { inquiryId: v2.id, stage: 'TECHNICAL_OFFICE', toStatus: 'IN_PROGRESS', holderUserId: people.engineer.id, sentOnce: true };
    await prisma.commercialInquiry.update({ where: { id: v2.id }, data: { commercialMetadata: { ...meta, quotationFlowLock: lock } as object } });
    await sendToSales(v2.id);
    const kept = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id } });
    assert.equal(readFlowLockMeta(kept.commercialMetadata, v2.id)?.stage, 'TECHNICAL_OFFICE');
  });
});
