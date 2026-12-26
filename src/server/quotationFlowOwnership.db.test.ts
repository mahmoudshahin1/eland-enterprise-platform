import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, listTechnicalOfficeQuotations, runQuotationFlowAction } from './quotationFlowService';
import { uploadTechnicalOffer } from './quotationFlowTechnicalRepository';
import { assertInquiryVersionWritable } from './inquiryVersionGuard';
import { listRejectReasons, resolveRejectReason, saveRejectReason } from './rejectReasonService';
import { listNotificationEventSettings, setNotificationEventSetting } from './notificationEventSettingService';
import { disabledChannelsFor } from './notificationEventChannels';
import { readMailConfig } from './email/mailConfig';
import { priceQuotation, submitQuotationForApproval } from './commercialPricingRepository';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);
const REASON = 'MISSING_TECHNICAL_DATA';

/**
 * R13-3, against the local database: Reject (manager role, listed reason), Costing's return to the Technical Office,
 * ownership locks, the Shared Box and Tracking lists, manager Release to box / Reassign, and the notification switches.
 */
describe('R13-3 workflow ownership', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `OW${Date.now().toString(36)}`;
  /** Codes and event names are upper case in the service. */
  const CODE = stamp.toUpperCase();
  const people: Record<string, RequestActor> = {};
  let seq = 0;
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

  async function inquiry() {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    return getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000, drumSchedule: { cableTolerancePercent: 0, rows: [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }] } }] },
      },
      include: { lines: true },
    });
  }

  const send = (id: string, region: 'LOCAL' | 'EXPORT_EUROPE' | 'EXPORT_AFRICA' = 'LOCAL') =>
    runQuotationFlowAction(id, { action: 'send_to_technical_office', marketRegion: region, priority: 'NORMAL' }, people.sales);
  const sendTaken = async (row: { id: string }) => {
    await send(row.id);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
  };
  const released = async () => {
    const row = await inquiry();
    await sendTaken(row);
    for (const line of row.lines) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await runQuotationFlowAction(row.id, { action: 'release', comment: 'Checked' }, people.eng1);
    return row;
  };
  const writable = async (id: string, actor: RequestActor) => {
    const row = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id } });
    return () => assertInquiryVersionWritable(row as never, actor);
  };
  const bells = (user: RequestActor, inquiryId: string, eventCode: string) =>
    getPrisma()!.userNotification.findMany({ where: { userAccountId: user.id!, entityId: inquiryId, eventCode } });
  const mails = (user: RequestActor, inquiryId: string, eventCode: string) =>
    getPrisma()!.emailOutbox.count({ where: { toAddress: user.email!, entityId: inquiryId, eventCode } });

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', ['SALES_REPRESENTATIVE']);
    people.eng1 = await person('eng1', ['TECHNICAL_OFFICE_ENGINEER']);
    people.eng2 = await person('eng2', ['TECHNICAL_OFFICE_ENGINEER']);
    people.manager = await person('mgr', ['TECHNICAL_OFFICE_MANAGER']);
    people.manager2 = await person('mgr2', ['TECHNICAL_OFFICE_MANAGER']);
    people.admin = await person('adm', ['SYSTEM_ADMINISTRATOR']);
    people.costing = await person('cost', ['COSTING_USER']);
    people.planning = await person('plan', ['PLANNING_USER']);
    people.customer = await person('cust', [], 'customer');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    await prisma.emailOutbox.deleteMany({ where: { entityId: { in: inquiries.map((i) => i.id) } } });
    await prisma.commercialQuotation.deleteMany({ where: { inquiryId: { in: inquiries.map((i) => i.id) } } });
    await prisma.commercialInquiry.deleteMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } } });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await prisma.notificationEventSetting.deleteMany({ where: { eventCode: { startsWith: `TEST_${CODE}` } } });
    await prisma.notificationEventSetting.deleteMany({ where: { updatedBy: { in: users.map((u) => u.id) } } });
    await prisma.rejectReason.deleteMany({ where: { code: { startsWith: `TEST_${CODE}` } } });
    await disconnectPrisma();
  });

  describe('Reject: manager role, listed reason, comment', () => {
    it('the eight reasons are seeded, and only a manager or administrator lists them', async () => {
      const codes = (await listRejectReasons(people.manager)).map((r) => r.code);
      for (const code of ['MISSING_TECHNICAL_DATA', 'OUTSIDE_MANUFACTURING_RANGE', 'STANDARD_NOT_AVAILABLE', 'BELOW_MINIMUM_LENGTH', 'RAW_MATERIAL_NOT_AVAILABLE', 'DELIVERY_DATE_NOT_POSSIBLE', 'DUPLICATE_INQUIRY', 'OTHER']) {
        assert.ok(codes.includes(code), code);
      }
      await assert.rejects(listRejectReasons(people.eng1), /FORBIDDEN|manager/i);
      await assert.rejects(listRejectReasons(people.sales));
    });

    it('a manager rejects with a reason and a comment: closed as rejected, with the reason and the holder in the history', async () => {
      const row = await inquiry();
      await sendTaken(row);
      const out = await runQuotationFlowAction(row.id, { action: 'reject', comment: 'Not in our range', rejectReasonCode: 'OUTSIDE_MANUFACTURING_RANGE' }, people.manager);
      assert.equal(out.toStatus, 'REJECTED');
      const flow = await getQuotationFlow(row.id, people.manager);
      const event = flow.events.find((e) => e.action === 'reject')!;
      assert.equal(event.rejectReason, 'Cable outside our manufacturing range');
      assert.equal(event.comment, 'Not in our range');
      assert.equal(event.ownerTo, 'Nobody');
      assert.equal((await bells(people.sales, row.id, 'QUOTATION_FLOW_REJECT')).length, 1);
    });

    it('negative: an administrator, the holder engineer and another engineer cannot reject', async () => {
      const row = await inquiry();
      await sendTaken(row);
      const body = { action: 'reject' as const, comment: 'x', rejectReasonCode: REASON };
      for (const who of [people.admin, people.eng1, people.eng2, people.sales, people.costing, people.planning]) {
        await assert.rejects(runQuotationFlowAction(row.id, body, who), (err: unknown) => (err as { code?: string }).code === 'FORBIDDEN', who.name || '');
      }
      assert.equal((await getQuotationFlow(row.id, people.manager)).toStatus, 'IN_PROGRESS');
      // The screens build their buttons from availableActions: Reject is offered to the manager only.
      for (const who of [people.admin, people.eng1, people.eng2, people.sales, people.costing, people.planning]) {
        assert.equal((await getQuotationFlow(row.id, who)).availableActions.includes('reject'), false, `${who.name} is not offered Reject`);
      }
      assert.ok((await getQuotationFlow(row.id, people.manager)).availableActions.includes('reject'), 'the manager is offered Reject');
    });

    it('negative: no reason, an unknown reason, an inactive reason, and "Other" with no comment are refused', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'reject', comment: 'x' }, people.manager), (e: unknown) => (e as { code?: string }).code === 'REASON_REQUIRED');
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'reject', comment: 'x', rejectReasonCode: 'NOT_A_REASON' }, people.manager), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
      await assert.rejects(resolveRejectReason('OTHER', '   '), (e: unknown) => (e as { code?: string }).code === 'REASON_REQUIRED');
      const inactive = `TEST_${CODE}_OFF`;
      await saveRejectReason({ code: inactive, label: 'Retired reason', isActive: false, sortOrder: 99 }, people.admin);
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'reject', comment: 'x', rejectReasonCode: inactive }, people.manager), (e: unknown) => (e as { code?: string }).code === 'VALIDATION_FAILED');
      assert.equal((await getQuotationFlow(row.id, people.manager)).toStatus, 'IN_PROGRESS');
    });

    it('only the administrator edits the reason list', async () => {
      await assert.rejects(saveRejectReason({ code: `TEST_${CODE}_X`, label: 'X' }, people.manager), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      const saved = await saveRejectReason({ code: `TEST_${CODE}_ON`, label: 'A new reason', sortOrder: 90 }, people.admin);
      assert.equal(saved.code, `TEST_${CODE}_ON`);
    });
  });

  describe('Costing returns it to the Technical Office', () => {
    it('lands in the Shared Box unassigned, keeps the version and marks Costing’s work stale; Technical Office and Sales hear', async () => {
      const row = await released();
      const before = await getQuotationFlow(row.id, people.costing);
      assert.equal(before.stage, 'COSTING');
      assert.equal(before.owner.department, 'COSTING');
      assert.ok(before.availableActions.includes('costing_return_to_technical_office'));
      const out = await runQuotationFlowAction(row.id, { action: 'costing_return_to_technical_office', comment: 'Core size is wrong' }, people.costing);
      assert.equal(out.stage, 'TECHNICAL_OFFICE');
      assert.equal(out.toStatus, 'IN_BOX');
      assert.equal(out.holderUserId, null);
      const after = await getQuotationFlow(row.id, people.manager);
      assert.equal(after.versionNo, before.versionNo);
      assert.equal(after.owner.department, 'TECHNICAL_OFFICE');
      const flowRow = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: row.id }, select: { commercialMetadata: true } });
      assert.ok((flowRow.commercialMetadata as Record<string, unknown>).quotationFlowCostingStale, 'Costing work is marked stale');
      assert.equal((await bells(people.eng1, row.id, 'QUOTATION_FLOW_COSTING_RETURN_TO_TECHNICAL_OFFICE')).length, 1, 'the last holder hears');
      assert.equal((await bells(people.manager, row.id, 'QUOTATION_FLOW_COSTING_RETURN_TO_TECHNICAL_OFFICE')).length, 1);
      assert.equal((await bells(people.sales, row.id, 'QUOTATION_FLOW_COSTING_RETURN_TO_TECHNICAL_OFFICE')).length, 1);
      // The box lists it for the Technical Office, unassigned.
      const box = await listTechnicalOfficeQuotations({ scope: 'box', search: row.inquiryNumber }, people.eng2);
      assert.equal(box.total, 1);
      assert.equal(box.rows[0].engineerName, null);
    });

    it('negative: no comment, outside Costing, and a Technical Office or Sales actor are refused', async () => {
      const row = await released();
      const body = { action: 'costing_return_to_technical_office' as const, comment: 'x' };
      await assert.rejects(runQuotationFlowAction(row.id, { ...body, comment: ' ' }, people.costing), (e: unknown) => (e as { code?: string }).code === 'REASON_REQUIRED');
      await assert.rejects(runQuotationFlowAction(row.id, body, people.manager), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(runQuotationFlowAction(row.id, body, people.sales), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      const atTo = await inquiry();
      await sendTaken(atTo);
      await assert.rejects(runQuotationFlowAction(atTo.id, body, people.costing), (e: unknown) => ['INVALID_STATE', 'FORBIDDEN'].includes((e as { code?: string }).code || ''));
    });

    it('edits follow the owner: the Technical Office is refused at Costing, and Costing is refused after the return', async () => {
      const row = await released();
      for (const who of [people.eng1, people.manager, people.sales, people.planning]) {
        assert.throws(await writable(row.id, who), /read-only|Costing|view-only/i, `${who.name} at Costing`);
      }
      assert.doesNotThrow(await writable(row.id, people.costing));
      await runQuotationFlowAction(row.id, { action: 'costing_return_to_technical_office', comment: 'Please fix' }, people.costing);
      assert.throws(await writable(row.id, people.costing), /Technical Office|read-only/i, 'Costing after the return');
      // Nobody holds it in the box: even an engineer must take it first.
      assert.throws(await writable(row.id, people.eng2), /Take the quotation first/);
      await runQuotationFlowAction(row.id, { action: 'take' }, people.eng2);
      assert.doesNotThrow(await writable(row.id, people.eng2));
    });
  });

  describe('ownership guards', () => {
    it('another engineer cannot take, edit or reassign a quotation an engineer holds', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'take' }, people.eng2), (e: unknown) => (e as { code?: string }).code === 'INVALID_STATE');
      assert.throws(await writable(row.id, people.eng2), /Take the quotation first/);
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'assign', targetUserId: people.eng2.id! }, people.eng2), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'return_to_box', comment: 'x' }, people.eng2), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      assert.equal((await getQuotationFlow(row.id, people.manager)).holderUserId, people.eng1.id);
    });

    it('Sales cannot change lines while the Technical Office owns it, and the read shows owner and banner', async () => {
      const row = await inquiry();
      await sendTaken(row);
      assert.throws(await writable(row.id, people.sales), /Technical Office/);
      const asSales = await getQuotationFlow(row.id, people.sales);
      assert.equal(asSales.owner.department, 'TECHNICAL_OFFICE');
      assert.equal(asSales.readOnlyBanner, 'Read only — owned by Technical Office');
      const asEngineer = await getQuotationFlow(row.id, people.eng1);
      assert.equal(asEngineer.readOnlyBanner, null);
    });

    it('Planning is view-only at every stage and has no workflow action', async () => {
      const fresh = await inquiry();
      assert.throws(await writable(fresh.id, people.planning), /view-only/i, 'with Sales, never sent');
      const row = await released();
      assert.throws(await writable(row.id, people.planning), /view-only/i, 'at Costing');
      for (const action of ['take', 'release', 'hold', 'costing_return_to_technical_office', 'send_to_technical_office'] as const) {
        await assert.rejects(runQuotationFlowAction(row.id, { action, comment: 'x', marketRegion: 'LOCAL' }, people.planning), (e: unknown) => ['FORBIDDEN', 'INVALID_STATE'].includes((e as { code?: string }).code || ''), action);
      }
      assert.deepEqual((await getQuotationFlow(row.id, people.planning)).availableActions, []);
    });

    it('a customer cannot read the history', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await assert.rejects(getQuotationFlow(row.id, people.customer), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
    });
  });

  describe('the legacy quotation pricing paths follow the same lock', () => {
    it('Price and Submit are refused while the Technical Office owns the version, with a plain reason', async () => {
      const row = await inquiry();
      await sendTaken(row);
      const quotation = await getPrisma()!.commercialQuotation.create({
        data: { quotationNumber: `QUO-${stamp}-1`, inquiryId: row.id, customerId: `C-${stamp}`, customerName: `Customer ${stamp}` },
      });
      await assert.rejects(priceQuotation(quotation.id, {}, people.sales as never), (e: unknown) => (e as { code?: string }).code === 'INVALID_STATE');
      await assert.rejects(submitQuotationForApproval(quotation.id, people.sales as never), (e: unknown) => (e as { code?: string }).code === 'INVALID_STATE');
      const after = await getPrisma()!.commercialQuotation.findUniqueOrThrow({ where: { id: quotation.id } });
      assert.notEqual(after.commercialPricingStatus, 'PRICING_APPROVAL_REQUIRED', 'nothing was written');
    });

    it('Submit is allowed on a version that is not on the path (unchanged for Eland and plain quotations)', async () => {
      const row = await inquiry();
      const quotation = await getPrisma()!.commercialQuotation.create({
        data: { quotationNumber: `QUO-${stamp}-2`, inquiryId: row.id, customerId: `C-${stamp}`, customerName: `Customer ${stamp}` },
      });
      const updated = await submitQuotationForApproval(quotation.id, people.sales as never);
      assert.equal(updated.commercialPricingStatus, 'PRICING_APPROVAL_REQUIRED');
    });
  });

  describe('manager Release to box and Reassign', () => {
    it('Reassign moves it between engineers, writes both engineers into the event, and tells the old and the new engineer', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await runQuotationFlowAction(row.id, { action: 'assign', targetUserId: people.eng2.id! }, people.manager);
      const flow = await getQuotationFlow(row.id, people.manager);
      assert.equal(flow.holderUserId, people.eng2.id);
      const event = flow.events.find((e) => e.action === 'assign')!;
      assert.equal(event.fromName, people.eng1.name);
      assert.equal(event.targetName, people.eng2.name);
      assert.equal((await bells(people.eng2, row.id, 'QUOTATION_FLOW_ASSIGN')).length, 1);
      assert.equal((await bells(people.eng1, row.id, 'QUOTATION_FLOW_ASSIGN')).length, 1, 'the old engineer hears');
    });

    it('Reassign works from the box and from hold, with no comment', async () => {
      const inBox = await inquiry();
      await send(inBox.id);
      await runQuotationFlowAction(inBox.id, { action: 'assign', targetUserId: people.eng1.id! }, people.manager);
      assert.equal((await getQuotationFlow(inBox.id, people.manager)).toStatus, 'IN_PROGRESS');
      const onHold = await inquiry();
      await sendTaken(onHold);
      await runQuotationFlowAction(onHold.id, { action: 'hold', comment: 'Waiting' }, people.eng1);
      await runQuotationFlowAction(onHold.id, { action: 'assign', targetUserId: people.eng2.id! }, people.manager2);
      const flow = await getQuotationFlow(onHold.id, people.manager);
      assert.equal(flow.toStatus, 'ON_HOLD');
      assert.equal(flow.holderUserId, people.eng2.id);
    });

    it('Release to box by a manager needs a comment, empties the holder and tells the engineer; an engineer cannot do it to another', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'return_to_box' }, people.manager), (e: unknown) => (e as { code?: string }).code === 'REASON_REQUIRED');
      await runQuotationFlowAction(row.id, { action: 'return_to_box', comment: 'Too busy this week' }, people.manager);
      const flow = await getQuotationFlow(row.id, people.manager);
      assert.equal(flow.toStatus, 'IN_BOX');
      assert.equal(flow.holderUserId, null);
      assert.equal((await bells(people.eng1, row.id, 'QUOTATION_FLOW_RETURN_TO_BOX')).length, 1);
    });

    it('the holder’s own Return to box stays', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await runQuotationFlowAction(row.id, { action: 'return_to_box', comment: 'Not my range' }, people.eng1);
      assert.equal((await getQuotationFlow(row.id, people.manager)).toStatus, 'IN_BOX');
    });
  });

  describe('a restart after Reject', () => {
    it('the new version links back to the rejected one and starts with Sales', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await runQuotationFlowAction(row.id, { action: 'reject', comment: 'x', rejectReasonCode: REASON }, people.manager);
      const v2 = await copyInquiryToNewVersion(row.id, people.sales, { mode: 'STAFF' });
      assert.equal(v2.versionNo, 2);
      const copy = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id }, select: { commercialMetadata: true } });
      const meta = copy.commercialMetadata as Record<string, unknown>;
      assert.equal(meta.revisionOfInquiryId, row.id, 'the link to the rejected version');
      assert.equal(meta.copiedFromVersionNo, 1);
      assert.equal((await getQuotationFlow(v2.id, people.sales)).toStatus, 'NOT_SENT');
    });
  });

  describe('Return to Sales, then resend', () => {
    it('the resubmission lands in the Shared Box, unassigned, and the same version number is kept', async () => {
      const row = await inquiry();
      await sendTaken(row);
      await assert.rejects(runQuotationFlowAction(row.id, { action: 'return_to_sales' }, people.eng1), (e: unknown) => (e as { code?: string }).code === 'REASON_REQUIRED');
      await runQuotationFlowAction(row.id, { action: 'return_to_sales', comment: 'Voltage missing' }, people.eng1);
      const again = await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'LOCAL', priority: 'NORMAL' }, people.sales);
      assert.equal(again.toStatus, 'IN_BOX');
      assert.equal(again.holderUserId, null);
      assert.equal((await getQuotationFlow(row.id, people.manager)).versionNo, 1);
    });
  });

  describe('Shared Box and Tracking lists', () => {
    it('Tracking lists quotations wherever they are, hides rejected ones by default and shows them with the filter', async () => {
      const search = `INQ-${stamp}`;
      const atCosting = await released();
      const atTo = await inquiry();
      await send(atTo.id, 'EXPORT_AFRICA');
      const rejected = await inquiry();
      await send(rejected.id);
      await runQuotationFlowAction(rejected.id, { action: 'reject', comment: 'x', rejectReasonCode: REASON }, people.manager);
      const base = await listTechnicalOfficeQuotations({ scope: 'tracking', search, pageSize: 100 }, people.eng2);
      const numbers = base.rows.map((r) => r.inquiryNumber);
      assert.ok(numbers.includes(atCosting.inquiryNumber), 'the released one is tracked at Costing');
      assert.ok(numbers.includes(atTo.inquiryNumber));
      assert.ok(!numbers.includes(rejected.inquiryNumber), 'rejected hidden by default');
      const costingRow = base.rows.find((r) => r.inquiryNumber === atCosting.inquiryNumber)!;
      assert.equal(costingRow.owner.department, 'COSTING');
      assert.equal(costingRow.classification, 'Local');
      const africa = base.rows.find((r) => r.inquiryNumber === atTo.inquiryNumber)!;
      assert.deepEqual([africa.classification, africa.classificationSubLabel], ['Export', 'Africa']);
      const all = await listTechnicalOfficeQuotations({ scope: 'tracking', search, pageSize: 100, includeClosed: true }, people.eng2);
      assert.ok(all.rows.some((r) => r.inquiryNumber === rejected.inquiryNumber));
      // Filters: owning department, classification.
      const byDept = await listTechnicalOfficeQuotations({ scope: 'tracking', search, pageSize: 100, owningDepartment: 'COSTING' }, people.eng2);
      const deptNumbers = byDept.rows.map((r) => r.inquiryNumber);
      assert.ok(deptNumbers.includes(atCosting.inquiryNumber));
      assert.ok(!deptNumbers.includes(atTo.inquiryNumber), 'the one at the Technical Office is not Costing’s');
      assert.ok(byDept.rows.every((r) => r.owner.department === 'COSTING'));
      const export_ = await listTechnicalOfficeQuotations({ scope: 'tracking', search, pageSize: 100, classification: 'EXPORT' }, people.eng2);
      assert.ok(export_.rows.some((r) => r.inquiryNumber === atTo.inquiryNumber));
      assert.ok(!export_.rows.some((r) => r.inquiryNumber === atCosting.inquiryNumber), 'a Local quotation is not Export');
      assert.ok(export_.rows.every((r) => r.classification === 'Export'));
    });

    it('a version with no region shows “Region not set”, and the filter finds it', async () => {
      const row = await inquiry();
      await send(row.id);
      await getPrisma()!.commercialInquiry.update({ where: { id: row.id }, data: { marketRegion: null } });
      const list = await listTechnicalOfficeQuotations({ scope: 'box', search: row.inquiryNumber }, people.eng2);
      assert.equal(list.rows[0].classification, 'Region not set');
      const filtered = await listTechnicalOfficeQuotations({ scope: 'tracking', search: row.inquiryNumber, classification: 'NOT_SET' }, people.eng2);
      assert.equal(filtered.total, 1);
    });

    it('the Shared Box lists every quotation waiting in it with its owning department and time in stage', async () => {
      const row = await inquiry();
      await send(row.id);
      const list = await listTechnicalOfficeQuotations({ scope: 'box', search: row.inquiryNumber }, people.eng2);
      const r = list.rows[0];
      assert.equal(r.owner.department, 'TECHNICAL_OFFICE');
      assert.equal(r.engineerName, null);
      assert.equal(typeof r.counters.technicalOfficeWorkingDays, 'number');
    });
  });

  describe('notification switches', () => {
    it('a non-administrator cannot change them; the administrator can', async () => {
      const event = `TEST_${CODE}_EVENT`;
      for (const who of [people.manager, people.sales, people.eng1]) {
        await assert.rejects(setNotificationEventSetting({ eventCode: event, channel: 'EMAIL', enabled: false }, who), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
        await assert.rejects(listNotificationEventSettings(who), (e: unknown) => (e as { code?: string }).code === 'FORBIDDEN');
      }
      await setNotificationEventSetting({ eventCode: event, channel: 'EMAIL', enabled: false }, people.admin);
      assert.ok((await disabledChannelsFor(event)).has('EMAIL'));
      assert.equal((await disabledChannelsFor(`TEST_${CODE}_OTHER`)).size, 0, 'a missing row is today’s behaviour');
      await setNotificationEventSetting({ eventCode: event, channel: 'EMAIL', enabled: true }, people.admin);
      assert.equal((await disabledChannelsFor(event)).size, 0);
    });

    it('email off for one event writes the bell notice only', async () => {
      const code = 'QUOTATION_FLOW_SEND_TO_TECHNICAL_OFFICE';
      await setNotificationEventSetting({ eventCode: code, channel: 'EMAIL', enabled: false }, people.admin);
      try {
        const row = await inquiry();
        await send(row.id);
        const bellCount = (await bells(people.manager, row.id, code)).length;
        assert.equal(bellCount, 1, 'the bell notice is still written');
        assert.equal(await mails(people.manager, row.id, code), 0, 'no email was queued');
      } finally {
        await setNotificationEventSetting({ eventCode: code, channel: 'EMAIL', enabled: true }, people.admin);
      }
      const row2 = await inquiry();
      await send(row2.id);
      assert.equal(await mails(people.manager, row2.id, code), 1, 'with the switch back on the email is queued again');
    });

    it('MAIL_TRANSPORT=off still wins over a configured SMTP server', () => {
      assert.equal(readMailConfig({ MAIL_TRANSPORT: 'off', SMTP_HOST: 'smtp.example.test', SMTP_FROM: 'a@example.test' }).transport, 'off');
      assert.equal(readMailConfig({ SMTP_HOST: 'smtp.example.test', SMTP_FROM: 'a@example.test' }).transport, 'smtp');
    });
  });
});
