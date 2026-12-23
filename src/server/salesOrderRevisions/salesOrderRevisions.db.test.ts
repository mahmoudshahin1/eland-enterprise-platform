import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { Prisma } from '@prisma/client';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import type { RequestActor } from '../auth';
import { approveCommercialQuotation, createSalesOrderFromApprovedQuotation } from '../commercialCommitmentRepository';
import { notifyOwnersOfAmendment, prepareSalesOrderAmendment, approveSalesOrderAmendment } from './salesOrderAmendmentService';
import { listDepartmentQuotations } from '../quotationFlowService';
import { compareSalesOrderRevisions, loadSalesOrderRevisionsView, salesOrderOfInquiryFamily } from './salesOrderRevisionService';
import { assertNoOtherFamilyOrder, familyInquiryIds, findFamilyLiveOrder } from './salesOrderFamily';
import { recordCustomerQuotationDecision } from '../v2QuotationRepository';
import { salesOrderRevisionRouter } from './salesOrderRevisionRoutes';
import { listReleaseQueue } from '../salesOrderReleaseService';
import { changeQuotationSalesOwner } from '../quotationSalesOwnerService';
import { acceptPortalInquiry } from '../inquiryPortalLifecycleRepository';
import { deleteQuoteToCashDependentsForQuotations } from '../quoteToCashTestCleanup';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-10B against a real database: Rev.0 written by the database, insert-only revisions, a revised Quotation Version preparing an amendment
 * (never changing the order), and the approval by the quotation's Sales owner alone, with a reason, writing the next revision.
 */
describe('R13-10B Sales Order revisions and amendment approval', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `R10B${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const userIds: string[] = [];
  const customers: string[] = [];
  const orderIds: string[] = [];
  const inquiryNumbers: string[] = [];
  let customerId = '';
  let seq = 0;

  const PERMISSIONS = { salesQuotations: true, masterData: false } as RequestActor['permissions'];

  async function person(key: string, role: string, extra: Partial<RequestActor> = {}): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: role === 'CUSTOMER_USER' ? 'customer' : 'internal', roles: { create: { roleId: roleRow.id } } },
    });
    userIds.push(user.id);
    return { id: user.id, name: user.fullName, email: user.email, userType: role === 'CUSTOMER_USER' ? 'customer' : 'internal', role, roles: [role], permissions: PERMISSIONS, ...extra } as RequestActor;
  }

  const refusal = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string; details?: Record<string, unknown> };
  };

  /** A quotation family (V1 and V2 of the inquiry, both quotation versions) made by `owner`, and a Sales Order made from V1. */
  async function family(opts: { v2Status?: string; vip?: boolean } = {}) {
    seq += 1;
    const prisma = getPrisma()!;
    const group = `INQ-${stamp}-${seq}`;
    inquiryNumbers.push(group, `${group}-V2`, `${group}-V3`);
    const quotationNumber = `QUO-${stamp}-${seq}`;
    const mkInquiry = (versionNo: number, number: string) =>
      prisma.commercialInquiry.create({
        data: { inquiryNumber: number, inquiryGroupKey: group, versionNo, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, status: 'QUOTED', createdBy: people.owner.name, currency: 'USD', commercialMetadata: opts.vip ? { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' } : {} },
      });
    const lines = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ lineNumber: i + 1, itemDescription: `Cable ${i + 1}`, materialNumber: `MAT-${stamp}-${i + 1}`, quantity: 10, quantityUom: 'KM', lengthMeters: 10000, sellingPrice: 100 }));
    const mkQuotation = async (inquiryId: string, versionNo: number, status: string, lineList: ReturnType<typeof lines>) =>
      prisma.commercialQuotation.create({
        data: {
          quotationNumber, inquiryId, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, versionNo, isCurrent: versionNo === 1, status: status as never, currency: 'USD',
          commercialPricingStatus: 'PRICING_APPROVED', commercialApprovalStatus: 'APPROVED', fulfillmentType: 'DIRECT_ORDER', createdBy: people.owner.name,
          lines: { create: lineList },
        },
        include: { lines: true },
      });
    const inq1 = await mkInquiry(1, group);
    const q1 = await mkQuotation(inq1.id, 1, 'ACCEPTED', lines(2));
    const order = await prisma.epcSalesOrder.create({
      data: {
        salesOrderNumber: `SO-${stamp}-${seq}`, quotationId: q1.id, inquiryId: inq1.id, orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', customerId: `C-${stamp}`, customerMasterId: customerId,
        customerName: `Customer ${stamp}`, currency: 'USD', status: 'CONFIRMED', integrationStatus: 'NOT_SENT', createdBy: people.owner.name,
        lines: { create: q1.lines.map((l) => ({ lineNumber: l.lineNumber, quotationLineId: l.id, materialNumber: l.materialNumber, itemDescription: l.itemDescription, quantity: l.quantity, quantityUom: l.quantityUom, unitPrice: 100, lineAmount: 100, lengthMeters: l.lengthMeters })) },
      },
    });
    orderIds.push(order.id);
    /** A revised version: the customer asked for 12 km on line 1 at another price and a third cable. */
    const revised = async (versionNo: number, status = opts.v2Status ?? 'ACCEPTED') => {
      const inq = await mkInquiry(versionNo, `${group}-V${versionNo}`);
      const l = lines(3).map((x, i) => (i === 0 ? { ...x, quantity: 10 + versionNo, sellingPrice: 95 } : x));
      return mkQuotation(inq.id, versionNo, status, l);
    };
    return { order, q1, inq1, revised, quotationNumber, group };
  }

  const prepare = (orderId: string, toQuotationId: string, path: 'A' | 'B' = 'A', actor: RequestActor = people.customer) =>
    getPrisma()!.$transaction((tx) => prepareSalesOrderAmendment(tx, { orderId, toQuotationId, path, actor }));

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    customerId = (await prisma.customer.create({ data: { code: `RC-${stamp}`, name: `Owner ${stamp}` } })).id;
    customers.push(customerId);
    people.owner = await person('owner', 'SALES_REPRESENTATIVE');
    people.other = await person('other', 'SALES_REPRESENTATIVE');
    people.newOwner = await person('newowner', 'SALES_REPRESENTATIVE');
    people.manager = await person('manager', 'SALES_MANAGER');
    people.admin = await person('admin', 'SYSTEM_ADMINISTRATOR');
    people.to = await person('to', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await person('costing', 'COSTING_MANAGER');
    people.planning = await person('planning', 'PLANNING_USER');
    people.customer = await person('customer', 'CUSTOMER_USER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const orders = await prisma.epcSalesOrder.findMany({ where: { id: { in: orderIds } }, select: { id: true, salesOrderNumber: true } });
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { in: inquiryNumbers } }, select: { id: true, inquiryNumber: true } });
    const entityIds = [...orders.map((o) => o.salesOrderNumber), ...orders.map((o) => o.id), ...inquiries.map((i) => i.inquiryNumber)];
    await prisma.auditEvent.deleteMany({ where: { OR: [{ entityId: { in: entityIds } }, { actorId: { in: userIds } }] } });
    await prisma.userNotification.deleteMany({ where: { OR: [{ entityId: { in: orderIds } }, { userAccountId: { in: userIds } }] } });
    const quotationIds = (await prisma.commercialQuotation.findMany({ where: { inquiryId: { in: inquiries.map((i) => i.id) } }, select: { id: true } })).map((q) => q.id);
    await deleteQuoteToCashDependentsForQuotations(prisma, quotationIds);
    await prisma.epcSalesOrder.deleteMany({ where: { OR: [{ id: { in: orderIds } }, { quotationId: { in: quotationIds } }] } });
    await prisma.commercialQuotationLine.deleteMany({ where: { quotationId: { in: quotationIds } } });
    await prisma.commercialQuotation.deleteMany({ where: { id: { in: quotationIds } } });
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: inquiries.map((i) => i.id) } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiries.map((i) => i.id) } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: userIds } } });
    await prisma.customer.deleteMany({ where: { id: { in: customers } } });
    await disconnectPrisma();
  });

  describe('Rev.0 and insert-only revisions (written and guarded by the database)', () => {
    it('backfill: every order that exists has its Rev.0', async () => {
      const rows = await getPrisma()!.$queryRaw<Array<{ bad: bigint }>>`SELECT count(*) AS bad FROM "EpcSalesOrder" o WHERE NOT EXISTS (SELECT 1 FROM "EpcSalesOrderRevision" r WHERE r."salesOrderId" = o."id" AND r."revNo" = 0)`;
      assert.equal(Number(rows[0].bad), 0);
    });

    it('a new order gets Rev.0 with the same number, its quotation version, a header and a snapshot of every line', async () => {
      const f = await family();
      const revs = await getPrisma()!.epcSalesOrderRevision.findMany({ where: { salesOrderId: f.order.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
      assert.equal(revs.length, 1);
      const [rev0] = revs;
      assert.deepEqual([rev0.revNo, rev0.salesOrderNumber, rev0.quotationId, rev0.quotationVersionNo, rev0.previousRevisionId, rev0.amendmentId], [0, f.order.salesOrderNumber, f.q1.id, 1, null, null]);
      assert.equal((rev0.headerSnapshot as Record<string, unknown>).customerName, `Customer ${stamp}`);
      assert.equal(rev0.approvedBy, people.owner.name);
      assert.deepEqual(rev0.lines.map((l) => [l.lineNumber, Number(l.quantity)]), [[1, 10], [2, 10]]);
    });

    it('a revision and its lines are never updated or deleted while the order exists', async () => {
      const f = await family();
      const prisma = getPrisma()!;
      const rev0 = await prisma.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: f.order.id }, include: { lines: true } });
      assert.match((await refusal(prisma.epcSalesOrderRevision.update({ where: { id: rev0.id }, data: { reason: 'rewritten' } }))).message, /never changed/);
      assert.match((await refusal(prisma.epcSalesOrderRevision.delete({ where: { id: rev0.id } }))).message, /never deleted/);
      assert.match((await refusal(prisma.epcSalesOrderRevision.deleteMany({ where: { salesOrderId: f.order.id } }))).message, /never deleted/);
      assert.match((await refusal(prisma.epcSalesOrderRevisionLine.update({ where: { id: rev0.lines[0].id }, data: { quantity: 99 } }))).message, /never changed/);
      assert.match((await refusal(prisma.epcSalesOrderRevisionLine.deleteMany({ where: { revisionId: rev0.id } }))).message, /never deleted/);
      assert.match((await refusal(prisma.$executeRaw`UPDATE "EpcSalesOrderRevision" SET "approvedBy" = 'x' WHERE "id" = ${rev0.id}`)).message, /never changed/);
    });

    it('the chain: Rev.0 is first, the next is the latest plus one and names it; a gap, a repeat or a wrong previous revision is refused', async () => {
      const f = await family();
      const prisma = getPrisma()!;
      const rev0 = await prisma.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: f.order.id } });
      const base = { salesOrderId: f.order.id, salesOrderNumber: f.order.salesOrderNumber, headerSnapshot: {}, approvedBy: 'x', approvedAt: new Date(), reason: 'x' };
      assert.match((await refusal(prisma.epcSalesOrderRevision.create({ data: { ...base, revNo: 5, previousRevisionId: rev0.id } }))).message, /must follow Rev\.0/);
      assert.match((await refusal(prisma.epcSalesOrderRevision.create({ data: { ...base, revNo: 1, previousRevisionId: null } }))).message, /must follow Rev\.0/);
      assert.match((await refusal(prisma.epcSalesOrderRevision.create({ data: { ...base, revNo: 0, previousRevisionId: null } }))).message, /must follow Rev\.0/);
      assert.equal(await prisma.epcSalesOrderRevision.count({ where: { salesOrderId: f.order.id } }), 1);
    });
  });

  describe('a revised Quotation Version never changes the order; it prepares an amendment', () => {
    it('a new quotation version alone creates no revision and no amendment, and the order and its lines are as they were', async () => {
      const f = await family();
      await f.revised(2);
      const prisma = getPrisma()!;
      assert.equal(await prisma.epcSalesOrderRevision.count({ where: { salesOrderId: f.order.id } }), 1);
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: f.order.id } }), 0);
    });

    it('path A: preparing leaves the order, its number, its lines and revisionNo untouched, and records one pending amendment; the owner is told', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const prisma = getPrisma()!;
      const before = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
      const prepared = await prepare(f.order.id, q2.id, 'A');
      assert.ok(prepared && !prepared.alreadyPending);
      await notifyOwnersOfAmendment(prepared!, q2.inquiryId);
      const after = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
      assert.deepEqual(after.lines.map((l) => [l.id, Number(l.quantity)]), before.lines.map((l) => [l.id, Number(l.quantity)]), 'no line was deleted or recreated');
      assert.deepEqual([after.quotationId, after.revisionNo, after.salesOrderNumber], [before.quotationId, before.revisionNo, before.salesOrderNumber]);
      const [amendment] = await prisma.salesOrderAmendment.findMany({ where: { salesOrderId: f.order.id } });
      assert.deepEqual([amendment.status, amendment.path, amendment.toQuotationId, amendment.toQuotationVersionNo], ['PENDING_APPROVAL', 'A', q2.id, 2]);
      assert.equal(await prisma.epcSalesOrderRevision.count({ where: { salesOrderId: f.order.id } }), 1, 'no revision yet');
      const told = await prisma.userNotification.findMany({ where: { entityId: f.order.id, eventCode: 'SALES_ORDER_AMENDMENT_PREPARED' } });
      assert.deepEqual(told.map((n) => n.userAccountId), [people.owner.id]);
    });

    it('preparing the same version again changes nothing; a newer version replaces the older pending one (kept as SUPERSEDED); only one is ever pending', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const q3 = await f.revised(3);
      const prisma = getPrisma()!;
      const first = await prepare(f.order.id, q2.id);
      assert.equal((await prepare(f.order.id, q2.id))?.alreadyPending, true);
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: f.order.id } }), 1);
      const second = await prepare(f.order.id, q3.id, 'B');
      assert.equal(second?.supersededAmendmentId, first!.amendmentId);
      const all = await prisma.salesOrderAmendment.findMany({ where: { salesOrderId: f.order.id }, orderBy: { preparedAt: 'asc' } });
      assert.deepEqual(all.map((a) => [a.toQuotationVersionNo, a.status]), [[2, 'SUPERSEDED'], [3, 'PENDING_APPROVAL']]);
      assert.equal(all[0].supersededByAmendmentId, second!.amendmentId);
      const err = await refusal(prisma.salesOrderAmendment.create({ data: { salesOrderId: f.order.id, salesOrderNumber: f.order.salesOrderNumber, fromRevisionId: 'x', toQuotationId: q2.id, path: 'A', preparedBy: 'x' } }));
      assert.match(err.message, /one_pending|Unique constraint/i);
    });

    it('an amendment is never deleted or rewritten: what it names is fixed and a decided one never changes', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      const prisma = getPrisma()!;
      assert.match((await refusal(prisma.salesOrderAmendment.delete({ where: { id: prepared!.amendmentId } }))).message, /never deleted/);
      assert.match((await refusal(prisma.salesOrderAmendment.update({ where: { id: prepared!.amendmentId }, data: { toQuotationId: 'other' } }))).message, /never changes what it names/);
      await prisma.salesOrderAmendment.update({ where: { id: prepared!.amendmentId }, data: { status: 'SUPERSEDED' } });
      assert.match((await refusal(prisma.salesOrderAmendment.update({ where: { id: prepared!.amendmentId }, data: { status: 'PENDING_APPROVAL' } }))).message, /never changed/);
    });

    it('a cancelled order takes no amendment', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      await getPrisma()!.epcSalesOrder.update({ where: { id: f.order.id }, data: { status: 'CANCELLED' } });
      assert.match((await refusal(prepare(f.order.id, q2.id))).message, /cancelled/);
    });
  });

  describe('Approve Sales Order Amendment', () => {
    it('the owner approves with a reason: Rev.1 on the same number, linked to the new version; Rev.0 is unchanged; the audit and Planning notice are written', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const prisma = getPrisma()!;
      const rev0Before = await prisma.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: f.order.id, revNo: 0 }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
      const prepared = await prepare(f.order.id, q2.id);
      const done = await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'The customer asked for 12 km and a third cable' }, people.owner);
      assert.deepEqual([done.revNo, done.label, done.salesOrderNumber], [1, `${f.order.salesOrderNumber} Rev.1`, f.order.salesOrderNumber]);
      const order = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
      assert.deepEqual([order.salesOrderNumber, order.quotationId, order.revisionNo], [f.order.salesOrderNumber, q2.id, 2]);
      assert.deepEqual(order.lines.map((l) => [l.lineNumber, Number(l.quantity)]), [[1, 12], [2, 10], [3, 10]], 'the live order has the new version\'s lines');
      const revs = await prisma.epcSalesOrderRevision.findMany({ where: { salesOrderId: f.order.id }, orderBy: { revNo: 'asc' }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
      assert.equal(revs.length, 2);
      const [rev0, rev1] = revs;
      assert.deepEqual([rev1.revNo, rev1.quotationId, rev1.quotationVersionNo, rev1.approvedBy, rev1.approvedByUserId, rev1.reason, rev1.previousRevisionId, rev1.amendmentId], [1, q2.id, 2, people.owner.name, people.owner.id, 'The customer asked for 12 km and a third cable', rev0.id, prepared!.amendmentId]);
      assert.deepEqual(rev1.lines.map((l) => Number(l.quantity)), [12, 10, 10]);
      assert.deepEqual(rev0.lines.map((l) => [l.id, Number(l.quantity)]), rev0Before.lines.map((l) => [l.id, Number(l.quantity)]), 'Rev.0 still shows the original lines');
      assert.equal(rev0.quotationId, f.q1.id);
      const amendment = await prisma.salesOrderAmendment.findUniqueOrThrow({ where: { id: prepared!.amendmentId } });
      assert.deepEqual([amendment.status, amendment.decidedBy, amendment.approvedRevisionId], ['APPROVED', people.owner.name, rev1.id]);
      const audit = await prisma.auditEvent.findFirstOrThrow({ where: { entityId: f.order.salesOrderNumber, action: 'SALES_ORDER_AMENDMENT_APPROVED' } });
      const value = audit.newValue as Record<string, unknown>;
      assert.deepEqual([value.approvedBy, value.reason, value.previousRevision, value.newRevision, value.quotation], [people.owner.name, 'The customer asked for 12 km and a third cable', 0, 1, `${f.quotationNumber} V2`]);
      assert.ok(value.approvedAt, 'the time is recorded');
      const planning = await prisma.userNotification.count({ where: { eventCode: 'SALES_ORDER_AMENDED_TO_PLANNING', entityId: f.order.id } });
      assert.ok(planning >= 1, 'Planning is told');
    });

    it('a second amendment makes Rev.2 after Rev.1', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const q3 = await f.revised(3);
      const prisma = getPrisma()!;
      await approveSalesOrderAmendment((await prepare(f.order.id, q2.id))!.amendmentId, { reason: 'First change' }, people.owner);
      const second = await approveSalesOrderAmendment((await prepare(f.order.id, q3.id, 'B'))!.amendmentId, { reason: 'Second change' }, people.owner);
      assert.equal(second.revNo, 2);
      const revs = await prisma.epcSalesOrderRevision.findMany({ where: { salesOrderId: f.order.id }, orderBy: { revNo: 'asc' } });
      assert.deepEqual(revs.map((r) => [r.revNo, r.quotationVersionNo, r.previousRevisionId === null ? null : revs.find((x) => x.id === r.previousRevisionId)?.revNo]), [[0, 1, null], [1, 2, 0], [2, 3, 1]]);
    });

    it('refused with 403 (NOT_SALES_OWNER): the Sales manager, another Sales rep, an administrator, Technical Office, Costing, Planning and the customer; nothing changes', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      const prisma = getPrisma()!;
      for (const key of ['manager', 'other', 'admin', 'to', 'costing', 'planning', 'customer']) {
        const err = await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'I would like to' }, people[key]));
        assert.equal(err.code, 'UNAUTHORIZED', key);
      }
      for (const key of ['manager', 'other', 'admin']) {
        const err = await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'I would like to' }, people[key]));
        assert.equal(err.details?.reason, 'NOT_SALES_OWNER', key);
      }
      assert.equal(await prisma.epcSalesOrderRevision.count({ where: { salesOrderId: f.order.id } }), 1);
      assert.equal((await prisma.salesOrderAmendment.findUniqueOrThrow({ where: { id: prepared!.amendmentId } })).status, 'PENDING_APPROVAL');
      assert.equal((await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id } })).quotationId, f.q1.id);
    });

    it('refused without a reason; a decided or superseded amendment is not approved again; the order is unchanged', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const q3 = await f.revised(3);
      const first = await prepare(f.order.id, q2.id);
      assert.equal((await refusal(approveSalesOrderAmendment(first!.amendmentId, { reason: '   ' }, people.owner))).code, 'VALIDATION_FAILED');
      assert.equal((await refusal(approveSalesOrderAmendment(first!.amendmentId, {}, people.owner))).code, 'VALIDATION_FAILED');
      const second = await prepare(f.order.id, q3.id);
      assert.match((await refusal(approveSalesOrderAmendment(first!.amendmentId, { reason: 'Old one' }, people.owner))).message, /newer revised version replaced/);
      await approveSalesOrderAmendment(second!.amendmentId, { reason: 'The newest' }, people.owner);
      assert.match((await refusal(approveSalesOrderAmendment(second!.amendmentId, { reason: 'Again' }, people.owner))).message, /already approved/);
      assert.equal(await getPrisma()!.epcSalesOrderRevision.count({ where: { salesOrderId: f.order.id } }), 2);
    });

    it('refused for a cancelled order and for an order sent to the ERP (O25: the amendment stays pending, nothing is sent), and when the quotation version is no longer the accepted one', async () => {
      const prisma = getPrisma()!;
      const sent = await family();
      const qs = await sent.revised(2);
      const ps = await prepare(sent.order.id, qs.id);
      await prisma.epcSalesOrder.update({ where: { id: sent.order.id }, data: { integrationStatus: 'SYNCED' } });
      assert.match((await refusal(approveSalesOrderAmendment(ps!.amendmentId, { reason: 'Please' }, people.owner))).message, /already sent to the ERP/);
      assert.equal((await prisma.salesOrderAmendment.findUniqueOrThrow({ where: { id: ps!.amendmentId } })).status, 'PENDING_APPROVAL');
      assert.equal((await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: sent.order.id } })).integrationStatus, 'SYNCED');

      const cancelled = await family();
      const qc = await cancelled.revised(2);
      const pc = await prepare(cancelled.order.id, qc.id);
      await prisma.epcSalesOrder.update({ where: { id: cancelled.order.id }, data: { status: 'CANCELLED' } });
      assert.match((await refusal(approveSalesOrderAmendment(pc!.amendmentId, { reason: 'Please' }, people.owner))).message, /cancelled/);

      const stale = await family();
      const qt = await stale.revised(2);
      const pt = await prepare(stale.order.id, qt.id);
      await prisma.commercialQuotation.update({ where: { id: qt.id }, data: { status: 'SUPERSEDED', supersededByQuotationId: stale.q1.id } });
      assert.match((await refusal(approveSalesOrderAmendment(pt!.amendmentId, { reason: 'Please' }, people.owner))).message, /no longer the accepted or released version/);
    });

    it('after Change owner the new owner approves and the former owner is refused', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      const prisma = getPrisma()!;
      await prisma.commercialInquiry.update({
        where: { id: f.inq1.id },
        data: { commercialMetadata: { salesOwnerChange: { userId: people.newOwner.id, at: new Date().toISOString(), byUserId: people.manager.id, byName: people.manager.name, previousUserId: people.owner.id } } },
      });
      const err = await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Former owner' }, people.owner));
      assert.equal(err.details?.reason, 'NOT_SALES_OWNER');
      const done = await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'New owner approves' }, people.newOwner);
      assert.equal(done.revNo, 1);
      assert.equal((await prisma.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: f.order.id, revNo: 1 } })).approvedByUserId, people.newOwner.id);
    });
  });

  describe('reading revisions and comparing', () => {
    it('the list shows Rev.0, the pending amendment and who may approve it; Compare lists the line differences, also against the prepared version', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      await prepare(f.order.id, q2.id);
      const asOwner = await loadSalesOrderRevisionsView(f.order.salesOrderNumber, people.owner);
      assert.deepEqual([asOwner.currentRevNo, asOwner.currentLabel, asOwner.revisions.length, asOwner.pending?.toQuotationVersionNo, asOwner.canApprove], [0, `${f.order.salesOrderNumber} Rev.0`, 1, 2, true]);
      const asManager = await loadSalesOrderRevisionsView(f.order.id, people.manager);
      assert.equal(asManager.canApprove, false);
      assert.match(asManager.approveBlockedReason ?? '', /Only the quotation's Sales owner/);
      const against = await compareSalesOrderRevisions(f.order.id, 0, 'pending', people.manager);
      assert.deepEqual(against.differences.filter((d) => d.scope === 'LINE').map((d) => [d.lineNumber, d.key, d.kind]).sort(), [[1, 'lineAmount', 'CHANGED'], [1, 'quantity', 'CHANGED'], [1, 'unitPrice', 'CHANGED'], [3, 'line', 'ADDED']].sort());
      await approveSalesOrderAmendment(asOwner.pending!.id, { reason: 'Approved' }, people.owner);
      const compared = await compareSalesOrderRevisions(f.order.id, 0, 1, people.planning);
      assert.ok(compared.differences.some((d) => d.lineNumber === 1 && d.key === 'quantity' && d.from === 10 && d.to === 12));
      assert.ok(compared.differences.some((d) => d.scope === 'HEADER' && d.key === 'quotationId'));
      assert.equal((await compareSalesOrderRevisions(f.order.id, 1, 1, people.planning)).differences.length, 0);
    });

    // R13-17: the same for the prepared quotation version, and after the ERP the screen is told so.
    it('no approval is offered when the revised version is no longer the accepted or released one; the reason is the approval\'s own', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      const open = await loadSalesOrderRevisionsView(f.order.id, people.owner);
      assert.deepEqual([open.canApprove, open.orderRefusal, open.sentToErp], [true, null, false]);
      await prisma.commercialQuotation.update({ where: { id: q2.id }, data: { status: 'SUPERSEDED', supersededByQuotationId: f.q1.id } });
      const view = await loadSalesOrderRevisionsView(f.order.id, people.owner);
      const refused = await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Try.' }, people.owner));
      assert.deepEqual([view.canApprove, view.approveBlockedReason, view.orderRefusal, view.sentToErp], [false, refused.message, refused.message, false]);
      assert.match(refused.message, /no longer the accepted or released version/);
      assert.equal((await loadSalesOrderRevisionsView(f.order.id, people.manager)).orderRefusal, refused.message);

      const sent = await family();
      const qs = await sent.revised(2);
      await prepare(sent.order.id, qs.id);
      await prisma.epcSalesOrder.update({ where: { id: sent.order.id }, data: { integrationStatus: 'SYNCED' } });
      const erp = await loadSalesOrderRevisionsView(sent.order.id, people.planning);
      assert.deepEqual([erp.sentToErp, erp.pending?.toQuotationVersionNo, erp.pending?.preparedBy], [true, 2, people.customer.name]);
    });

    // R13-16: the screen offers the button only where this answer says so.
    it('the view offers no approval on an order that can no longer be amended, and says why in the words the approval refuses with', async () => {
      const prisma = getPrisma()!;
      for (const change of [{ status: 'SUPERSEDED' as const }, { status: 'CANCELLED' as const }, { integrationStatus: 'SYNCED' as const }]) {
        const status = JSON.stringify(change);
        const f = await family();
        const q2 = await f.revised(2);
        const prepared = await prepare(f.order.id, q2.id);
        const open = await loadSalesOrderRevisionsView(f.order.id, people.owner);
        assert.deepEqual([open.canApprove, open.approveBlockedReason], [true, null], 'a confirmed order is offered');
        assert.equal(open.orderRefusal, null);
        await prisma.epcSalesOrder.update({ where: { id: f.order.id }, data: change });
        const view = await loadSalesOrderRevisionsView(f.order.id, people.owner);
        const refused = await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Try.' }, people.owner));
        assert.equal(view.canApprove, false, status);
        assert.equal(view.approveBlockedReason, refused.message, status);
        assert.equal(view.orderRefusal, refused.message, status);
        assert.equal((await loadSalesOrderRevisionsView(f.order.id, people.manager)).orderRefusal, refused.message, `${status}: whoever reads`);
        assert.equal(await prisma.epcSalesOrderRevision.count({ where: { salesOrderId: f.order.id } }), 1, 'nothing was approved');
      }
    });

    it('the order release queue (what Planning reads) shows each order\'s revision and whether an amendment waits', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      const find = async () => (await listReleaseQueue(people.owner)).rows.find((r) => r.salesOrderId === f.order.id)!;
      assert.deepEqual([(await find()).revisionNo, (await find()).amendmentPending], [0, false]);
      const prepared = await prepare(f.order.id, q2.id);
      assert.deepEqual([(await find()).revisionNo, (await find()).amendmentPending], [0, true]);
      await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Approved for the queue' }, people.owner);
      assert.deepEqual([(await find()).revisionNo, (await find()).amendmentPending], [1, false]);
    });

    // R13-16: Planning's list says the same as the queue, from the same reading.
    it('Planning\'s list shows the order\'s revision and whether an amendment waits, as the queue does; no prices; a quotation without an order shows none', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const bare = await family();
      await prisma.epcSalesOrder.delete({ where: { id: bare.order.id } });
      for (const inq of [f.inq1, bare.inq1]) {
        await prisma.quotationFlow.create({
          data: { inquiryId: inq.id, inquiryGroupKey: inq.inquiryGroupKey, stage: 'COSTING', toStatus: 'RELEASED', sentToTechnicalOfficeAt: new Date(), lastActionAt: new Date(), stageEnteredAt: new Date() },
        });
      }
      const row = async (inq: { id: string; inquiryNumber: string }) =>
        (await listDepartmentQuotations('planning', { search: inq.inquiryNumber, pageSize: 100 }, people.planning)).rows.find((r) => r.inquiryId === inq.id)!;
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      const waiting = (await row(f.inq1)).salesOrder!;
      assert.deepEqual(Object.keys(waiting).sort(), ['amendmentPending', 'id', 'revisionNo', 'salesOrderNumber', 'status']);
      assert.deepEqual([waiting.salesOrderNumber, waiting.revisionNo, waiting.amendmentPending], [f.order.salesOrderNumber, 0, true]);
      await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Approved' }, people.owner);
      // The approved order moves to the revised version of the family; the first version's row still finds it.
      const after = (await row(f.inq1)).salesOrder!;
      const queue = (await listReleaseQueue(people.owner)).rows.find((r) => r.salesOrderId === f.order.id)!;
      assert.deepEqual([after.revisionNo, after.amendmentPending], [1, false]);
      assert.deepEqual([queue.revisionNo, queue.amendmentPending], [after.revisionNo, after.amendmentPending]);
      assert.equal((await row(bare.inq1)).salesOrder, null);
    });

    const flowRow = (inq: { id: string; inquiryGroupKey: string | null }) =>
      getPrisma()!.quotationFlow.create({
        data: { inquiryId: inq.id, inquiryGroupKey: inq.inquiryGroupKey, stage: 'COSTING', toStatus: 'RELEASED', sentToTechnicalOfficeAt: new Date(), lastActionAt: new Date(), stageEnteredAt: new Date() },
      });
    const planningRow = async (inq: { id: string; inquiryNumber: string }) =>
      (await listDepartmentQuotations('planning', { search: inq.inquiryNumber, pageSize: 100 }, people.planning)).rows.find((r) => r.inquiryId === inq.id)!;

    it('neither list says "Amendment waiting" on an order that can no longer be amended (cancelled, superseded, sent to the ERP)', async () => {
      const prisma = getPrisma()!;
      for (const change of [{ status: 'CANCELLED' as const }, { status: 'SUPERSEDED' as const }, { integrationStatus: 'SYNCED' as const }]) {
        const what = JSON.stringify(change);
        const f = await family();
        await flowRow(f.inq1);
        await prepare(f.order.id, (await f.revised(2)).id);
        assert.equal((await planningRow(f.inq1)).salesOrder!.amendmentPending, true, `${what}: waiting while it can be amended`);
        await prisma.epcSalesOrder.update({ where: { id: f.order.id }, data: change });
        assert.equal((await planningRow(f.inq1)).salesOrder!.amendmentPending, false, what);
        const queued = (await listReleaseQueue(people.owner)).rows.find((r) => r.salesOrderId === f.order.id);
        // The queue lists confirmed orders only; the one sent to the ERP stays in it.
        assert.equal(queued?.amendmentPending, 'integrationStatus' in change ? false : undefined, what);
      }
    });

    it('Planning\'s row never shows another customer\'s order when the two share a group key', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      await flowRow(f.inq1);
      const number = `${f.group}-OTHER`;
      inquiryNumbers.push(number);
      const other = await prisma.commercialInquiry.create({
        data: { inquiryNumber: number, inquiryGroupKey: f.group, versionNo: 1, customerId: `C-OTHER-${stamp}`, customerName: `Other ${stamp}`, status: 'QUOTED', createdBy: people.owner.name, currency: 'USD' },
      });
      await flowRow(other);
      assert.equal((await planningRow(other)).salesOrder, null, 'the other customer has no order');
      const order = await prisma.epcSalesOrder.create({
        data: { salesOrderNumber: `SO-OTHER-${stamp}`, inquiryId: other.id, orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', customerId: `C-OTHER-${stamp}`, customerName: `Other ${stamp}`, status: 'CONFIRMED' },
      });
      orderIds.push(order.id);
      assert.equal((await planningRow(other)).salesOrder!.salesOrderNumber, order.salesOrderNumber);
      assert.equal((await planningRow(f.inq1)).salesOrder!.salesOrderNumber, f.order.salesOrderNumber, 'the newer order of the other customer is not ours');
    });

    it('a customer reads no revisions or amendments', async () => {
      const f = await family();
      assert.equal((await refusal(loadSalesOrderRevisionsView(f.order.id, people.customer))).code, 'UNAUTHORIZED');
      assert.equal((await refusal(compareSalesOrderRevisions(f.order.id, 0, 0, people.customer))).code, 'UNAUTHORIZED');
    });

    it('the revision router has three read routes and the one approval; no route creates, changes or deletes a revision or an amendment', () => {
      const stack = (salesOrderRevisionRouter as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack;
      const routes = stack.filter((l) => l.route).flatMap((l) => Object.keys(l.route!.methods).map((m) => `${m.toUpperCase()} ${l.route!.path}`)).sort();
      assert.deepEqual(routes, ['GET /:id/revisions', 'GET /:id/revisions/compare', 'GET /by-inquiry/:inquiryId', 'POST /amendments/:amendmentId/approve']);
    });
  });

  describe('path B: releasing a later approved version while an order exists', () => {
    it('opens no new order and no new number: it prepares an amendment, and a second release of the same version is the same one', async () => {
      const prisma = getPrisma()!;
      const q = `P10B-${stamp}`;
      seq += 1;
      const inquiryNumber = `INQ-${stamp}-${seq}`;
      inquiryNumbers.push(inquiryNumber, `${inquiryNumber}-V2`);
      const mkInquiry = (versionNo: number, number: string) =>
        prisma.commercialInquiry.create({ data: { inquiryNumber: number, inquiryGroupKey: inquiryNumber, versionNo, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, status: 'QUOTED', currency: 'USD', createdBy: people.owner.name, commercialMetadata: {} } });
      const mkQuotation = (inquiryId: string, versionNo: number) =>
        prisma.commercialQuotation.create({
          data: {
            quotationNumber: q, inquiryId, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, versionNo, isCurrent: true, status: 'OPEN', currency: 'USD',
            commercialPricingStatus: 'PRICING_APPROVED', commercialApprovalStatus: 'NOT_SUBMITTED', sellingPrice: 1000 * versionNo, createdBy: people.manager.name,
            lines: { create: [{ lineNumber: 1, itemDescription: `Cable v${versionNo}`, materialNumber: `MAT-${q}`, quantity: 10 * versionNo, quantityUom: 'KM', lengthMeters: 10000 * versionNo, sellingPrice: 100, materialCost: 70, commercialStatus: 'PRICING_APPROVED' }] },
          },
        });
      const q1 = await mkQuotation((await mkInquiry(1, inquiryNumber)).id, 1);
      const manager = { ...people.manager, permissions: { salesQuotations: true, masterData: true, costingPricing: true } } as RequestActor;
      await approveCommercialQuotation(q1.id, { fulfillmentType: 'DIRECT_ORDER' }, manager);
      const so1 = await createSalesOrderFromApprovedQuotation(q1.id, {}, manager);
      orderIds.push(so1.id);
      // The revised version becomes the current one and is approved and released.
      await prisma.commercialQuotation.update({ where: { id: q1.id }, data: { isCurrent: false } });
      const q2 = await mkQuotation((await mkInquiry(2, `${inquiryNumber}-V2`)).id, 2);
      await approveCommercialQuotation(q2.id, { fulfillmentType: 'DIRECT_ORDER' }, manager);
      const released = (await createSalesOrderFromApprovedQuotation(q2.id, {}, manager)) as typeof so1 & { amendment?: { id: string; alreadyPending: boolean } | null };
      assert.equal(released.id, so1.id, 'the same order, the same number');
      assert.equal(released.salesOrderNumber, so1.salesOrderNumber);
      assert.ok(released.amendment?.id);
      assert.equal(await prisma.epcSalesOrder.count({ where: { quotationId: { in: [q1.id, q2.id] } } }), 1, 'no second order number was opened');
      const order = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: so1.id }, include: { lines: true } });
      assert.deepEqual([order.status, order.quotationId, order.lines.map((l) => Number(l.quantity))], ['CONFIRMED', q1.id, [10]], 'the order is unchanged');
      const [amendment] = await prisma.salesOrderAmendment.findMany({ where: { salesOrderId: so1.id } });
      assert.deepEqual([amendment.path, amendment.status, amendment.toQuotationId], ['B', 'PENDING_APPROVAL', q2.id]);
      const again = (await createSalesOrderFromApprovedQuotation(q2.id, {}, manager)) as typeof released;
      assert.equal(again.amendment?.alreadyPending, true);
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: so1.id } }), 1);
    });
  });

  describe('review fixes: one order for the family, the header and the label follow the revised version', () => {
    it('the family guard: a revised version opens no second Sales Order (any creating path), whatever the quotation number; the order\'s own version and an approved amendment are fine', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await f.revised(2);
      const own = { inquiryId: f.inq1.id, quotationId: f.q1.id };
      await assertNoOtherFamilyOrder(prisma, own);
      const refused = await refusal(assertNoOtherFamilyOrder(prisma, { inquiryId: q2.inquiryId, quotationId: q2.id }));
      assert.equal(refused.code, 'CONFLICT');
      assert.match(refused.message, new RegExp(`${f.order.salesOrderNumber} already exists`));
      // The family is the inquiry's versions, not the quotation number: another number on the revised version changes nothing.
      await prisma.commercialQuotation.update({ where: { id: q2.id }, data: { quotationNumber: `${f.quotationNumber}-X` } });
      assert.equal((await refusal(assertNoOtherFamilyOrder(prisma, { inquiryId: q2.inquiryId, quotationId: q2.id }))).code, 'CONFLICT');
      assert.equal((await findFamilyLiveOrder(prisma, q2.inquiryId))?.id, f.order.id);
      // After the owner approves the amendment, the order is the revised version's own: no second order, and the earlier version no longer is.
      const prepared = await prepare(f.order.id, q2.id);
      await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Revised version approved.' }, people.owner);
      await assertNoOtherFamilyOrder(prisma, { inquiryId: q2.inquiryId, quotationId: q2.id });
      assert.equal((await refusal(assertNoOtherFamilyOrder(prisma, own))).code, 'CONFLICT');
      // A cancelled order is no live order of the family.
      await prisma.epcSalesOrder.update({ where: { id: f.order.id }, data: { status: 'CANCELLED' } });
      await assertNoOtherFamilyOrder(prisma, own);
    });

    it('releasing the revised version again after its amendment was approved gives the same order, never a second one', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await f.revised(2);
      const manager = { ...people.manager, permissions: { salesQuotations: true, masterData: true, costingPricing: true } } as RequestActor;
      const first = (await createSalesOrderFromApprovedQuotation(q2.id, {}, manager)) as { id: string; amendment?: { id: string } | null };
      assert.equal(first.id, f.order.id, 'the family\'s order, not a new one');
      assert.ok(first.amendment?.id, 'an amendment was prepared');
      await approveSalesOrderAmendment(first.amendment!.id, { reason: 'Approved after release.' }, people.owner);
      const again = (await createSalesOrderFromApprovedQuotation(q2.id, {}, manager)) as { id: string };
      assert.equal(again.id, f.order.id, 'the same order after the approval');
      assert.equal(await prisma.epcSalesOrder.count({ where: { OR: [{ quotationId: { in: [f.q1.id, q2.id] } }, { inquiryId: { in: [f.inq1.id, q2.inquiryId] } }] } }), 1, 'one order, one number');
    });

    it('the approval carries the revised version\'s commercial header (terms, currency, reference) and Compare shows it before the approval', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await f.revised(2);
      await prisma.commercialInquiry.update({ where: { id: q2.inquiryId }, data: { paymentTerms: 'LC 60 days', incoterms: 'CIF Alexandria', currency: 'EUR', customerReference: 'PO-REV-2' } });
      const prepared = await prepare(f.order.id, q2.id);
      const compared = await compareSalesOrderRevisions(f.order.id, 0, 'pending', people.owner);
      const changedKeys = JSON.stringify(compared.differences);
      for (const word of ['LC 60 days', 'CIF Alexandria', 'EUR', 'PO-REV-2']) assert.ok(changedKeys.includes(word), `Compare shows ${word}`);
      await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Terms follow the revised version.' }, people.owner);
      const order = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id } });
      assert.deepEqual([order.paymentTerms, order.incoterms, order.currency, order.customerReference], ['LC 60 days', 'CIF Alexandria', 'EUR', 'PO-REV-2']);
      const rev1 = await prisma.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: f.order.id, revNo: 1 } });
      const header = rev1.headerSnapshot as Record<string, unknown>;
      assert.deepEqual([header.paymentTerms, header.currency], ['LC 60 days', 'EUR'], 'the revision records what the order now has');
    });

    it('an order that another order replaced cannot be amended or approved', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      await prisma.epcSalesOrder.update({ where: { id: f.order.id }, data: { status: 'SUPERSEDED' } });
      assert.match((await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Try.' }, people.owner))).message, /replaced by another order/);
      const f2 = await family();
      const q22 = await f2.revised(2);
      await prisma.epcSalesOrder.update({ where: { id: f2.order.id }, data: { status: 'SUPERSEDED' } });
      assert.match((await refusal(prepare(f2.order.id, q22.id))).message, /superseded/i);
    });

    it('a revised version\'s page finds the family\'s order (so the amendment can be approved there); a customer is refused', async () => {
      const f = await family();
      const q2 = await f.revised(2);
      assert.equal((await salesOrderOfInquiryFamily(q2.inquiryId, people.owner))?.salesOrderNumber, f.order.salesOrderNumber);
      assert.equal(await salesOrderOfInquiryFamily(`missing-${stamp}`, people.owner), null);
      await refusal(salesOrderOfInquiryFamily(q2.inquiryId, people.customer));
    });
  });

  describe('owner answers (23 Dec): VIP revised offers update the order directly (O52); a Sales manager takes ownership, then approves (O54)', () => {
    const managerActor = () => ({ ...people.manager, permissions: { salesQuotations: true, masterData: true, costingPricing: true } }) as RequestActor;
    const withoutSalesOwner = (group: string) =>
      getPrisma()!.commercialInquiry.updateMany({ where: { inquiryGroupKey: group }, data: { createdBy: 'Portal request', salesAssigneeUserId: null } });

    it('VIP, path B: the released revised offer updates the existing order directly: same number, no approval step, Rev.1 written, and it does not need a Sales owner', async () => {
      const prisma = getPrisma()!;
      const f = await family({ vip: true });
      await withoutSalesOwner(f.group);
      const q2 = await f.revised(2);
      const updated = (await createSalesOrderFromApprovedQuotation(q2.id, {}, managerActor())) as { id: string; salesOrderNumber: string; quotationId: string | null; lines: unknown[] };
      assert.equal(updated.id, f.order.id, 'the existing order, not a second one');
      assert.equal(updated.salesOrderNumber, f.order.salesOrderNumber);
      assert.equal(updated.quotationId, q2.id, 'the order follows the revised version');
      assert.equal(updated.lines.length, 3);
      assert.equal(await prisma.epcSalesOrder.count({ where: { OR: [{ quotationId: { in: [f.q1.id, q2.id] } }, { inquiryId: { in: [f.inq1.id, q2.inquiryId] } }] } }), 1, 'one order, one number');
      assert.deepEqual((await prisma.epcSalesOrderRevision.findMany({ where: { salesOrderId: f.order.id }, orderBy: { revNo: 'asc' } })).map((r) => r.revNo), [0, 1]);
      const [amendment] = await prisma.salesOrderAmendment.findMany({ where: { salesOrderId: f.order.id } });
      assert.equal(amendment.status, 'APPROVED', 'nothing waits for a Sales owner');
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: f.order.id, status: 'PENDING_APPROVAL' } }), 0);
      const audit = await prisma.auditEvent.findFirst({ where: { entity: 'EpcSalesOrder', entityId: f.order.salesOrderNumber, action: 'SALES_ORDER_REVISED_DIRECTLY' } });
      assert.ok(audit, 'the direct update is audited');
      // Releasing the same revised offer again changes nothing and opens no second order.
      const again = (await createSalesOrderFromApprovedQuotation(q2.id, {}, managerActor())) as { id: string };
      assert.equal(again.id, f.order.id);
      assert.deepEqual((await prisma.epcSalesOrderRevision.findMany({ where: { salesOrderId: f.order.id } })).map((r) => r.revNo).sort(), [0, 1]);
    });

    it('VIP, path A: the customer\'s acceptance of the revised offer updates the existing order directly, in the same transaction that accepts the version', async () => {
      const prisma = getPrisma()!;
      const f = await family({ vip: true });
      await withoutSalesOwner(f.group);
      const q2 = await f.revised(2, 'SUBMITTED');
      await prisma.commercialQuotation.update({ where: { id: q2.id }, data: { isCurrent: true, issuedAt: new Date(), commercialApprovalStatus: 'NOT_SUBMITTED', fulfillmentType: null } });
      await prisma.commercialInquiry.update({
        where: { id: q2.inquiryId },
        data: { supersedesInquiryId: f.inq1.id, commercialMetadata: { inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE', revisionBaseSalesOrderId: f.order.id } },
      });
      const customer = { ...people.customer, customerId: `C-${stamp}`, customerMasterIds: [customerId] } as RequestActor;
      await acceptPortalInquiry(q2.inquiryId, customer, 'DIRECT_ORDER');
      const order = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id }, include: { lines: true } });
      assert.equal(order.quotationId, q2.id);
      assert.equal(order.lines.length, 3);
      assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: { in: [f.inq1.id, q2.inquiryId] } } }), 1, 'no second Sales Order number');
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: f.order.id, status: 'PENDING_APPROVAL' } }), 0, 'no approval step on the VIP path');
      const revisions = await prisma.epcSalesOrderRevision.findMany({ where: { salesOrderId: f.order.id }, orderBy: { revNo: 'asc' } });
      assert.deepEqual(revisions.map((r) => r.revNo), [0, 1]);
      assert.equal(revisions[1].approvedByUserId, people.customer.id, 'the revision names who accepted');
    });

    it('a Standard quotation is not changed by this: the revised version still waits for its Sales owner', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await f.revised(2);
      const released = (await createSalesOrderFromApprovedQuotation(q2.id, {}, managerActor())) as { quotationId: string | null; amendment?: { id: string } | null };
      assert.equal(released.quotationId, f.q1.id, 'the order is unchanged');
      assert.ok(released.amendment?.id, 'an amendment waits for the Sales owner');
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: f.order.id, status: 'PENDING_APPROVAL' } }), 1);
    });

    it('a Sales manager makes themselves the owner with Change owner and then approves; the change is recorded; before that, or as another manager, they cannot approve', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      await prisma.commercialInquiry.updateMany({ where: { inquiryGroupKey: f.group }, data: { commercialMetadata: { quotationFlowLock: { stage: 'SALES' } } } });
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      const refused = await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Not yet the owner' }, people.manager));
      assert.equal(refused.details?.reason, 'NOT_SALES_OWNER', 'a manager who is not the owner cannot approve');
      await changeQuotationSalesOwner(f.inq1.id, { userId: people.manager.id }, people.manager);
      const secondManager = await person('manager2', 'SALES_MANAGER');
      assert.equal((await refusal(approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Another manager' }, secondManager))).details?.reason, 'NOT_SALES_OWNER');
      const done = await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'The manager took ownership and approves' }, people.manager);
      assert.equal(done.revNo, 1);
      const revision = await prisma.epcSalesOrderRevision.findFirstOrThrow({ where: { salesOrderId: f.order.id, revNo: 1 } });
      assert.equal(revision.approvedByUserId, people.manager.id);
      const change = await prisma.auditEvent.findFirst({ where: { entity: 'CommercialInquiry', action: 'SALES_OWNER_CHANGED', entityId: { in: [f.inq1.inquiryNumber, `${f.group}-V2`] } } });
      assert.ok(change, 'the change of owner is recorded');
      assert.equal((change!.newValue as { ownerUserId?: string }).ownerUserId, people.manager.id);
    });

    it('a Sales representative cannot take ownership for themselves; the owner step is not opened to them', async () => {
      const f = await family();
      await getPrisma()!.commercialInquiry.updateMany({ where: { inquiryGroupKey: f.group }, data: { commercialMetadata: { quotationFlowLock: { stage: 'SALES' } } } });
      const err = await refusal(changeQuotationSalesOwner(f.inq1.id, { userId: people.other.id }, people.other));
      assert.equal(err.code, 'FORBIDDEN');
    });
  });

  describe('review fixes (23 Dec): the family is built by customer; no accept path opens a second order number; the document is approved again', () => {
    const customerActor = () => ({ ...people.customer, customerId: `C-${stamp}`, customerMasterIds: [customerId] }) as RequestActor;
    const nextSerial = async () => (await getPrisma()!.numberSequence.findUnique({ where: { code: 'SALES_ORDER' } }))?.nextSerial ?? 0;
    /** The revised version as the customer sees it: current, issued, undecided. */
    async function issueRevised(f: Awaited<ReturnType<typeof family>>, versionNo: number, metadata: Prisma.InputJsonValue = {}) {
      const prisma = getPrisma()!;
      const q = await f.revised(versionNo, 'SUBMITTED');
      await prisma.commercialQuotation.update({ where: { id: q.id }, data: { isCurrent: true, issuedAt: new Date(), commercialApprovalStatus: 'NOT_SUBMITTED', fulfillmentType: null, workflowChannel: 'V2_CONFIGURATION' } });
      await prisma.commercialInquiry.update({ where: { id: q.inquiryId }, data: { status: 'QUOTED', commercialMetadata: metadata } });
      return q;
    }

    it('the family is the group key AND the customer: another customer sharing an old key is no version; a version with no key is found by the inquiry number', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const other = await prisma.commercialInquiry.create({
        data: { inquiryNumber: `${f.group}-OTHER`, inquiryGroupKey: f.group, versionNo: 1, customerId: `C-other-${stamp}`, customerName: `Other ${stamp}`, status: 'QUOTED', createdBy: people.owner.name, currency: 'USD', commercialMetadata: {} },
      });
      inquiryNumbers.push(other.inquiryNumber);
      assert.deepEqual(await familyInquiryIds(prisma, other.id), [other.id], 'the other customer\'s inquiry has no sibling');
      assert.equal(await findFamilyLiveOrder(prisma, other.id), null, 'it sees none of this customer\'s orders');
      await assertNoOtherFamilyOrder(prisma, { inquiryId: other.id, quotationId: null });
      const q2 = await f.revised(2);
      assert.deepEqual((await familyInquiryIds(prisma, q2.inquiryId)).sort(), [f.inq1.id, q2.inquiryId].sort());
      // V1 without a key: the later version carries V1's number as its key and still finds the order.
      await prisma.commercialInquiry.update({ where: { id: f.inq1.id }, data: { inquiryGroupKey: null } });
      assert.equal((await findFamilyLiveOrder(prisma, q2.inquiryId))?.id, f.order.id);
      assert.equal((await findFamilyLiveOrder(prisma, f.inq1.id))?.id, f.order.id);
    });

    it('a legacy family with two live orders is refused for either version', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await f.revised(2);
      const second = await prisma.epcSalesOrder.create({
        data: { salesOrderNumber: `SO-${stamp}-L${seq}`, quotationId: q2.id, inquiryId: q2.inquiryId, orderOrigin: 'QUOTATION', orderFulfillmentMode: 'MTO', customerId: `C-${stamp}`, customerMasterId: customerId, customerName: `Customer ${stamp}`, currency: 'USD', status: 'CONFIRMED', integrationStatus: 'NOT_SENT', createdBy: people.owner.name },
      });
      orderIds.push(second.id);
      assert.equal((await refusal(assertNoOtherFamilyOrder(prisma, { inquiryId: q2.inquiryId, quotationId: q2.id }))).code, 'CONFLICT');
      assert.equal((await refusal(assertNoOtherFamilyOrder(prisma, { inquiryId: f.inq1.id, quotationId: f.q1.id }))).code, 'CONFLICT');
    });

    it('customer accepts, first-acceptance branch: the family\'s order made on an internal path is amended, no second order and no number used', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await issueRevised(f, 2);
      const before = await nextSerial();
      await acceptPortalInquiry(q2.inquiryId, customerActor(), 'DIRECT_ORDER');
      assert.equal(await prisma.epcSalesOrder.count({ where: { OR: [{ inquiryId: { in: [f.inq1.id, q2.inquiryId] } }, { quotationId: { in: [f.q1.id, q2.id] } }] } }), 1, 'one order');
      assert.equal(await nextSerial(), before, 'no Sales Order number was used');
      const amendments = await prisma.salesOrderAmendment.findMany({ where: { salesOrderId: f.order.id } });
      assert.deepEqual(amendments.map((a) => [a.path, a.status, a.toQuotationId]), [['A', 'PENDING_APPROVAL', q2.id]]);
      assert.equal((await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id } })).quotationId, f.q1.id, 'the order itself is unchanged');
    });

    it('customer decision on the V2 path: a later version prepares an amendment and uses no number; the version that already has its order creates nothing', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      const q2 = await issueRevised(f, 2, { workflowChannel: 'V2_CONFIGURATION' });
      const before = await nextSerial();
      await recordCustomerQuotationDecision(q2.inquiryId, customerActor(), { decision: 'ACCEPT' });
      assert.equal(await nextSerial(), before, 'no Sales Order number was used for the amendment');
      assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: { in: [f.inq1.id, q2.inquiryId] } } }), 1);
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: f.order.id, status: 'PENDING_APPROVAL', toQuotationId: q2.id } }), 1);
      // The version the order was made from, decided on the V2 path: the order exists, so nothing is created and no number is used.
      const g = await family();
      await prisma.commercialQuotation.update({ where: { id: g.q1.id }, data: { status: 'SUBMITTED', issuedAt: new Date(), customerDecision: null, isCurrent: true, workflowChannel: 'V2_CONFIGURATION' } });
      await prisma.commercialInquiry.update({ where: { id: g.inq1.id }, data: { status: 'QUOTED', commercialMetadata: { workflowChannel: 'V2_CONFIGURATION' } } });
      const beforeSame = await nextSerial();
      await recordCustomerQuotationDecision(g.inq1.id, customerActor(), { decision: 'ACCEPT' });
      assert.equal(await nextSerial(), beforeSame, 'no number for a version that already has its order');
      assert.equal(await prisma.epcSalesOrder.count({ where: { inquiryId: g.inq1.id } }), 1);
    });

    it('VIP on the V2 decision path: the existing order follows the accepted revised version directly', async () => {
      const prisma = getPrisma()!;
      const f = await family({ vip: true });
      await prisma.commercialInquiry.updateMany({ where: { inquiryGroupKey: f.group }, data: { createdBy: 'Portal request' } });
      const q2 = await issueRevised(f, 2, { workflowChannel: 'V2_CONFIGURATION', inquiryProcessCode: 'VIP_FAST_TRACK', inquiryProcessSource: 'CUSTOMER_OVERRIDE' });
      await recordCustomerQuotationDecision(q2.inquiryId, customerActor(), { decision: 'ACCEPT' });
      const order = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id }, include: { lines: true } });
      assert.equal(order.quotationId, q2.id);
      assert.equal(order.lines.length, 3);
      assert.equal(await prisma.salesOrderAmendment.count({ where: { salesOrderId: f.order.id, status: 'PENDING_APPROVAL' } }), 0);
    });

    it('O53: approving an amendment resets the document approval, so the new revision\'s document is approved again', async () => {
      const prisma = getPrisma()!;
      const f = await family();
      await prisma.epcSalesOrder.update({ where: { id: f.order.id }, data: { documentApprovedAt: new Date(), documentApprovedBy: 'Sales' } });
      const q2 = await f.revised(2);
      const prepared = await prepare(f.order.id, q2.id);
      assert.ok((await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id } })).documentApprovedAt, 'preparing the amendment changes nothing');
      await approveSalesOrderAmendment(prepared!.amendmentId, { reason: 'Revised document follows' }, people.owner);
      const after = await prisma.epcSalesOrder.findUniqueOrThrow({ where: { id: f.order.id } });
      assert.equal(after.documentApprovedAt, null);
      assert.equal(after.documentApprovedBy, null);
    });
  });
});
