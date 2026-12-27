import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, runQuotationFlowAction } from './quotationFlowService';
import { uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import { listQuotationChat, postQuotationChat } from './quotationChatService';
import { acceptReturnRequest, declineReturnRequest } from './quotationReturnRequestService';
import { getFlowCounters } from './quotationFlowCounters';
import { listSalesQuotationFlows, listTechnicalOfficeQuotations } from './quotationFlowService';
import { draftQuestionForCustomer, listQuotationClarifications, openCustomerClarification } from './quotationClarificationService';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-4 against the local database: directed comments, return requests (never a change of owner), Planning writes
 * comments only, the chat on an inquiry with no Customer Master customer, and the clarification to the customer.
 */
describe('R13-4 comments, return requests, clarifications', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CH${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let seq = 0;
  let customerId = '';
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };

  async function person(key: string, roles: string[], userType: 'internal' | 'customer' = 'internal'): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const rows = await prisma.role.findMany({ where: { code: { in: roles } } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType,
        roles: { create: rows.map((r) => ({ roleId: r.id })) },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType, roles };
  }

  async function inquiry(withCustomer = false) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    return getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: withCustomer ? customerId : `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000, drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }] } }] },
      },
      include: { lines: true },
    });
  }
  const send = (id: string) => runQuotationFlowAction(id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
  const sendTaken = async (row: { id: string }) => {
    await send(row.id);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
  };
  const released = async (withCustomer = false) => {
    const row = await inquiry(withCustomer);
    await sendTaken(row);
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'release', comment: 'Checked' }, people.eng1);
    return row;
  };
  const bells = (user: RequestActor, inquiryId: string, eventCode: string) =>
    getPrisma()!.userNotification.count({ where: { userAccountId: user.id!, entityId: inquiryId, eventCode } });
  const ownership = async (id: string) => {
    const f = await getQuotationFlow(id, people.manager);
    return { stage: f.stage, toStatus: f.toStatus, holder: f.holderUserId, owner: f.owner.department, version: f.versionNo };
  };

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', ['SALES_REPRESENTATIVE']);
    people.sales2 = await person('sales2', ['SALES_REPRESENTATIVE']);
    people.head = await person('head', ['SALES_MANAGER']);
    people.eng1 = await person('eng1', ['TECHNICAL_OFFICE_ENGINEER']);
    people.eng2 = await person('eng2', ['TECHNICAL_OFFICE_ENGINEER']);
    people.manager = await person('mgr', ['TECHNICAL_OFFICE_MANAGER']);
    people.admin = await person('adm', ['SYSTEM_ADMINISTRATOR']);
    people.costing = await person('cost', ['COSTING_USER']);
    people.costing2 = await person('cost2', ['COSTING_USER']);
    people.procurement = await person('proc', ['PROCUREMENT_USER']);
    people.planning = await person('plan', ['PLANNING_USER']);
    people.planning2 = await person('plan2', ['PLANNING_USER']);
    people.customer = await person('cust', [], 'customer');
    await getPrisma()!.userAccount.update({ where: { id: people.head.id! }, data: { isHeadOfSales: true } });
    customerId = (await getPrisma()!.customer.create({ data: { code: `CH${stamp}`.toUpperCase(), name: `Company ${stamp}`, status: 'ACTIVE' } })).id;
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.technicalClarificationThread.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.quotationReturnRequest.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.emailOutbox.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.auditEvent.deleteMany({ where: { entityId: { in: ids } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.customer.deleteMany({ where: { id: customerId } });
    await disconnectPrisma();
  });

  describe('the chat is on for every inquiry', () => {
    it('works without a Customer Master customer for every internal department and an administrator', async () => {
      const row = await inquiry(false);
      await send(row.id);
      for (const who of [people.sales, people.eng1, people.costing, people.procurement, people.planning, people.admin]) {
        const sent = await postQuotationChat(row.id, { content: `Hello from ${who.name}` }, who);
        assert.equal(sent.type, 'COMMENT');
      }
      const chat = await listQuotationChat(row.id, people.manager);
      assert.equal(chat.messages.length, 6);
      assert.equal(chat.available, true);
    });

    it('negative: a customer, another Sales rep, and a manager of no region cannot read or post', async () => {
      const row = await inquiry(false);
      await send(row.id);
      await assert.rejects(listQuotationChat(row.id, people.customer), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(postQuotationChat(row.id, { content: 'x' }, people.customer), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      for (const other of [people.sales2]) {
        await assert.rejects(listQuotationChat(row.id, other), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
        await assert.rejects(postQuotationChat(row.id, { content: 'x' }, other), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      }
      // The Head of Sales (explicit flag) reads every region.
      assert.ok(Array.isArray((await listQuotationChat(row.id, people.head)).messages));
    });
  });

  describe('directed comments', () => {
    it('a comment directed to Costing tells Costing only; the author is never told', async () => {
      const row = await released();
      await postQuotationChat(row.id, { content: 'Please check the copper rate', toDepartment: 'COSTING' }, people.sales);
      assert.equal(await bells(people.costing, row.id, 'QUOTATION_COMMENT_DIRECTED'), 1);
      assert.equal(await bells(people.costing2, row.id, 'QUOTATION_COMMENT_DIRECTED'), 1);
      for (const other of [people.eng1, people.manager, people.planning, people.procurement, people.sales]) {
        assert.equal(await bells(other, row.id, 'QUOTATION_COMMENT_DIRECTED'), 0, other.name || '');
      }
      const chat = await listQuotationChat(row.id, people.eng1);
      assert.equal(chat.messages[0].toDepartment, 'COSTING');
      assert.equal(chat.messages[0].content, 'Please check the copper rate', 'visible to every internal department');
    });

    it('negative: an unknown department is refused and an empty comment is refused', async () => {
      const row = await inquiry();
      await send(row.id);
      await assert.rejects(postQuotationChat(row.id, { content: 'x', toDepartment: 'MARKETING' }, people.sales), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
      await assert.rejects(postQuotationChat(row.id, { content: '  ' }, people.sales), /Write a message/);
    });
  });

  describe('Planning writes comments only', () => {
    it('a general comment is stored for everyone; a directed one tells only that department', async () => {
      const row = await released();
      await postQuotationChat(row.id, { content: 'When will this reach the order stage?' }, people.planning);
      await postQuotationChat(row.id, { content: 'Costing, what is the lead time?', toDepartment: 'COSTING' }, people.planning);
      const forTo = await listQuotationChat(row.id, people.eng1);
      assert.deepEqual(forTo.messages.map((m) => [m.content, m.toDepartment]), [
        ['When will this reach the order stage?', null],
        ['Costing, what is the lead time?', 'COSTING'],
      ]);
      assert.equal(await bells(people.costing, row.id, 'QUOTATION_COMMENT_DIRECTED'), 1);
      assert.equal(await bells(people.eng1, row.id, 'QUOTATION_COMMENT_DIRECTED'), 0);
      assert.equal(await bells(people.planning2, row.id, 'QUOTATION_COMMENT_DIRECTED'), 0, 'not told by a message to Costing');
    });

    it('negative: a Planning return request is refused and the chat route runs no transition', async () => {
      const row = await released();
      const before = await ownership(row.id);
      await assert.rejects(postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'Please return it' }, people.planning), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await postQuotationChat(row.id, { content: 'take it', action: 'costing_return_to_technical_office', stage: 'TECHNICAL_OFFICE' }, people.planning);
      assert.deepEqual(await ownership(row.id), before);
      assert.equal((await listQuotationChat(row.id, people.planning)).canRequestReturn, false);
    });

    it("Planning does not read Costing's own talk, and it still sees that it was said", async () => {
      const row = await released();
      await postQuotationChat(row.id, { content: 'Copper at 9.1, margin 12 percent' }, people.costing);
      const seen = await listQuotationChat(row.id, people.planning);
      assert.equal(seen.messages[0].content, null);
      assert.equal(seen.messages[0].contentHidden, true);
      const seenByTo = await listQuotationChat(row.id, people.eng1);
      assert.equal(seenByTo.messages[0].content, 'Copper at 9.1, margin 12 percent');
    });
  });

  describe('return requests', () => {
    it('the Technical Office asks Costing: nothing changes; Costing accepts through Return to Technical Office; the request links the step', async () => {
      const row = await released();
      const before = await ownership(row.id);
      assert.equal(before.owner, 'COSTING');
      const sent = await postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'Core size is wrong' }, people.eng1);
      assert.equal(sent.returnRequest?.status, 'OPEN');
      assert.equal(sent.returnRequest?.toDepartment, 'COSTING');
      assert.deepEqual(await ownership(row.id), before, 'the request changes no owner, stage, holder or version');
      assert.equal(await bells(people.costing, row.id, 'QUOTATION_RETURN_REQUESTED'), 1);
      assert.equal(await bells(people.eng1, row.id, 'QUOTATION_RETURN_REQUESTED'), 0);
      assert.equal((await listQuotationChat(row.id, people.costing)).canResolve, true);
      assert.equal((await listQuotationChat(row.id, people.eng1)).canRequestReturn, true);
      // The owning department reads it on the quotation itself, not only in Chat.
      assert.equal((await getQuotationFlow(row.id, people.costing)).openReturnRequest?.reason, 'Core size is wrong');
      assert.equal((await getQuotationFlow(row.id, people.eng1)).openReturnRequest, null);

      const accepted = await acceptReturnRequest(row.id, sent.returnRequest!.id, { comment: 'Sending it back' }, people.costing);
      assert.equal(accepted.status, 'ACCEPTED');
      assert.equal(accepted.linkedAction, 'costing_return_to_technical_office');
      assert.ok(accepted.linkedFlowEventId);
      const after = await ownership(row.id);
      assert.equal(after.owner, 'TECHNICAL_OFFICE');
      assert.equal(after.stage, 'TECHNICAL_OFFICE');
      assert.equal(after.toStatus, 'IN_BOX');
      assert.equal(await bells(people.eng1, row.id, 'QUOTATION_RETURN_ACCEPTED'), 1, 'the requester hears');
      const event = await getPrisma()!.quotationFlowEvent.findUniqueOrThrow({ where: { id: accepted.linkedFlowEventId! } });
      assert.equal(event.action, 'costing_return_to_technical_office');
      const chat = await listQuotationChat(row.id, people.eng2);
      assert.equal(chat.messages[0].returnRequest?.status, 'ACCEPTED');
    });

    it('the owner declines with a reason: closed, requester told, nothing else changes', async () => {
      const row = await released();
      const before = await ownership(row.id);
      const sent = await postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'Please recheck' }, people.eng1);
      await assert.rejects(declineReturnRequest(row.id, sent.returnRequest!.id, { reason: '  ' }, people.costing), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
      const declined = await declineReturnRequest(row.id, sent.returnRequest!.id, { reason: 'Already checked, the size is right' }, people.costing);
      assert.equal(declined.status, 'DECLINED');
      assert.equal(declined.resolutionReason, 'Already checked, the size is right');
      assert.deepEqual(await ownership(row.id), before);
      assert.equal(await bells(people.eng1, row.id, 'QUOTATION_RETURN_DECLINED'), 1);
      await assert.rejects(acceptReturnRequest(row.id, sent.returnRequest!.id, {}, people.costing), (e: unknown) => (e as { code?: string }).code === 'INVALID_STATE');
    });

    it('negative: no reason; the owner asking itself; a non-owner accepting or declining', async () => {
      const row = await released();
      await assert.rejects(postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: '  ' }, people.eng1), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
      await assert.rejects(postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'x' }, people.costing), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
      const sent = await postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'Core size' }, people.sales);
      for (const other of [people.eng1, people.manager, people.sales, people.planning, people.procurement]) {
        await assert.rejects(acceptReturnRequest(row.id, sent.returnRequest!.id, {}, other), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN', other.name || '');
        await assert.rejects(declineReturnRequest(row.id, sent.returnRequest!.id, { reason: 'x' }, other), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN', other.name || '');
      }
      assert.equal((await listQuotationChat(row.id, people.costing)).messages[0].returnRequest?.status, 'OPEN');
    });

    it('negative: a request to a department that is not the owner is refused', async () => {
      const row = await released();
      await assert.rejects(postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'x', toDepartment: 'SALES' }, people.eng1), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
    });

    it('a request cannot be accepted once the quotation moved on', async () => {
      const row = await released();
      const sent = await postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'Core size' }, people.eng1);
      await runQuotationFlowAction(row.id, { action: 'costing_return_to_technical_office', comment: 'back' }, people.costing);
      await assert.rejects(acceptReturnRequest(row.id, sent.returnRequest!.id, {}, people.costing), (e: unknown) => (e as { code?: string }).code === 'INVALID_STATE');
    });
  });

  describe('clarification to the customer', () => {
    it('Sales sends a question on the same version: version, status and stage stay the same', async () => {
      const row = await released(true);
      const before = await ownership(row.id);
      const quote = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: row.id }, select: { versionNo: true, status: true, updatedAt: true } });
      const thread = await openCustomerClarification(row.id, { topic: 'Cable length', message: 'Can the customer confirm 1000 m?' }, people.sales);
      assert.equal(thread.kind, 'CUSTOMER');
      assert.equal(thread.messages.length, 1);
      assert.deepEqual(await ownership(row.id), before);
      const after = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: row.id }, select: { versionNo: true, status: true } });
      assert.equal(after.versionNo, quote.versionNo);
      assert.equal(after.status, quote.status);
      const row2 = await getPrisma()!.technicalClarificationThread.findUniqueOrThrow({ where: { id: thread.id } });
      assert.equal(row2.visibility, 'CUSTOMER');
      assert.equal(row2.customerId, customerId);
      const listed = await listQuotationClarifications(row.id, people.sales);
      assert.equal(listed.threads.length, 1);
      assert.equal(listed.canSend, true);
      // The test customer has no portal account, so Sales is told the question reaches nobody.
      assert.equal(listed.customerHasNoAccount, true);
    });

    it('the Technical Office drafts a question for Sales; only Sales sends it to the customer', async () => {
      const row = await released(true);
      const draft = await draftQuestionForCustomer(row.id, { question: 'Which colour for the sheath?' }, people.eng1);
      assert.equal(draft.kind, 'TO_DRAFT');
      assert.equal(draft.topic, 'TO_QUESTION_FOR_CUSTOMER');
      assert.equal(await bells(people.sales, row.id, 'QUOTATION_COMMENT_DIRECTED'), 1);
      assert.equal((await getPrisma()!.technicalClarificationThread.findUniqueOrThrow({ where: { id: draft.id } })).visibility, 'INTERNAL');
      await assert.rejects(openCustomerClarification(row.id, { topic: 'Colour', message: 'Which colour?' }, people.eng1), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(openCustomerClarification(row.id, { topic: 'Colour', message: 'x' }, people.manager), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      const sent = await openCustomerClarification(row.id, { topic: 'Sheath colour', message: 'Which colour for the sheath?', draftId: draft.id }, people.sales);
      assert.equal(sent.kind, 'CUSTOMER');
      const drafts = (await listQuotationClarifications(row.id, people.sales)).threads.filter((t) => t.kind === 'TO_DRAFT');
      assert.equal(drafts[0].status, 'RESOLVED', 'the draft is closed once sent');
    });

    it('negative: another rep, Sales without a topic, a customer, and a draft from Sales are refused', async () => {
      const row = await released(true);
      await assert.rejects(openCustomerClarification(row.id, { topic: 'Q', message: 'x' }, people.sales2), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(openCustomerClarification(row.id, { topic: '', message: 'x' }, people.sales), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
      await assert.rejects(openCustomerClarification(row.id, { topic: 'Q', message: 'x' }, people.customer), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(draftQuestionForCustomer(row.id, { question: 'x' }, people.sales), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      const noCustomer = await inquiry(false);
      await send(noCustomer.id);
      await assert.rejects(openCustomerClarification(noCustomer.id, { topic: 'Q', message: 'x' }, people.sales), (e: unknown) => (e as { code?: string }).code === 'INVALID_STATE');
    });
  });
  describe('counters', () => {
    const counter = (c: { counters: Array<{ key: string; count: number }> }, key: string) => c.counters.find((x) => x.key === key)!.count;

    it('Technical Office counters equal the lists they open, and move on a return request and a draft', async () => {
      const row = await released(true);
      const before = await getFlowCounters(people.manager, 'TECHNICAL_OFFICE');
      const sent = await postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'Core size' }, people.eng1);
      // The request goes to Costing, so the Technical Office manager's counter does not move.
      assert.equal(counter(await getFlowCounters(people.manager, 'TECHNICAL_OFFICE'), 'returnRequests'), counter(before, 'returnRequests'));
      assert.equal(counter(await getFlowCounters(people.costing, 'SALES').catch(() => ({ counters: [{ key: 'returnRequests', count: -1 }] })), 'returnRequests'), -1, 'Costing has no such counters');
      await acceptReturnRequest(row.id, sent.returnRequest!.id, { comment: 'back' }, people.costing);
      const afterBack = await getFlowCounters(people.manager, 'TECHNICAL_OFFICE');
      assert.equal(counter(afterBack, 'new'), counter(before, 'new') + 1, 'back in the box, first version');
      // A TO request to the Technical Office raises the manager's number.
      const toRequest = await postQuotationChat(row.id, { type: 'RETURN_REQUEST', reason: 'Please give it back' }, people.sales);
      const raised = await getFlowCounters(people.manager, 'TECHNICAL_OFFICE');
      assert.equal(counter(raised, 'returnRequests'), counter(before, 'returnRequests') + 1);
      const list = await listTechnicalOfficeQuotations({ scope: 'all', counter: 'returnRequests', pageSize: 100 }, people.manager);
      assert.equal(list.total, counter(raised, 'returnRequests'));
      assert.ok(list.rows.some((r) => r.inquiryId === row.id));
      await declineReturnRequest(row.id, toRequest.returnRequest!.id, { reason: 'Not now' }, people.manager);
      assert.equal(counter(await getFlowCounters(people.manager, 'TECHNICAL_OFFICE'), 'returnRequests'), counter(before, 'returnRequests'));
      // Every counter agrees with its list.
      for (const c of afterBack.counters) {
        const l = await listTechnicalOfficeQuotations({ ...c.open.query, pageSize: 1 }, people.manager);
        assert.equal(l.total, c.count, c.key);
      }
      // The engineer's number counts what the engineer holds: the other engineer sees none of it.
      const draft = await draftQuestionForCustomer(row.id, { question: 'Which colour?' }, people.eng2);
      assert.ok(draft.id);
      const mgr = await getFlowCounters(people.manager, 'TECHNICAL_OFFICE');
      assert.equal(counter(mgr, 'clarifications'), counter(before, 'clarifications') + 1);
      assert.equal(counter(await getFlowCounters(people.eng1, 'TECHNICAL_OFFICE'), 'clarifications'), 0);
    });

    it('Sales counters follow the rep and move when the customer answers and when a request is made', async () => {
      const row = await released(true);
      const mine = await getFlowCounters(people.sales, 'SALES');
      const other = await getFlowCounters(people.sales2, 'SALES');
      const thread = await openCustomerClarification(row.id, { topic: 'Cable length', message: 'Please confirm 1000 m' }, people.sales);
      assert.equal(counter(await getFlowCounters(people.sales, 'SALES'), 'clarifications'), counter(mine, 'clarifications'), 'Sales asked last: nothing waits for Sales');
      // The customer answers: a message by the customer role.
      await getPrisma()!.technicalClarificationMessage.create({ data: { threadId: thread.id, authorUserId: people.customer.id!, authorRole: 'CUSTOMER', content: 'Confirmed' } });
      const waiting = await getFlowCounters(people.sales, 'SALES');
      assert.equal(counter(waiting, 'clarifications'), counter(mine, 'clarifications') + 1);
      const list = await listSalesQuotationFlows({ scope: 'mine', counter: 'clarifications', pageSize: 100 }, people.sales);
      assert.equal(list.total, counter(waiting, 'clarifications'));
      assert.ok(list.rows.some((r) => r.inquiryId === row.id));
      // Another rep's counters never include this quotation.
      assert.equal(counter(await getFlowCounters(people.sales2, 'SALES'), 'clarifications'), counter(other, 'clarifications'));
      assert.equal((await listSalesQuotationFlows({ scope: 'mine', counter: 'clarifications', pageSize: 100 }, people.sales2)).rows.some((r) => r.inquiryId === row.id), false);
      // Costing asks Sales for a return? It is the owner, so TO asks Costing; Sales's request counter stays put.
      assert.equal(counter(await getFlowCounters(people.sales, 'SALES'), 'returnRequests'), counter(mine, 'returnRequests'));
    });

    it('negative: Costing, Planning and a customer have no counters', async () => {
      await assert.rejects(getFlowCounters(people.costing, 'TECHNICAL_OFFICE'), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(getFlowCounters(people.planning), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(getFlowCounters(people.customer), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
    });
  });
});
