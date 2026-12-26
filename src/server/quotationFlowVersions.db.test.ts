import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import {
  getQuotationFlow,
  getTechnicalOfficeManagerDashboard,
  listDepartmentQuotations,
  listSalesQuotationFlows,
  listTechnicalOfficeQuotations,
  resetTechnicalOfficeDashboardCache,
  runQuotationFlowAction,
  setQuotationRouting,
} from './quotationFlowService';
import {
  addTechnicalOfficeLine,
  getTechnicalOfficeQuotation,
  recalculateTechnicalOfficeQuotation,
  updateTechnicalOfficeLine,
  uploadTechnicalOffer,
} from './quotationFlowTechnicalRepository';
import {
  addInquiryAttachment,
  addInquiryLine,
  cancelInquiry,
  createInquiryRevision,
  createQuotationFromInquiry,
  updateInquiryLine,
} from './commercialRepository';
import { discardPortalRevision } from './inquiryPortalLifecycleRepository';
import { assertCanManageInquiry } from './rbac';
import { readFlowLockMeta } from '../domain/quotationFlow';
import type { RequestActor } from './auth';
import { EMPTY_ARRANGEMENT } from './containerStudy/containerStudyTestKit';
import { saveTechnicalContainerPlan } from './containerStudy/containerStudyService';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Versions on the Technical Office path: a new version made at every stage, version numbers (also
 * under concurrent copies), resend, read-only earlier versions, the pricing lock, the sentOnce lock,
 * lists and dashboards that count the current version only, cable visibility on copy, and who may copy.
 */
describe('Technical Office path: versions', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `QV${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const groups: string[] = [];
  let seq = 0;
  const pdf = { fileName: 'tds.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') };

  async function person(key: string, role: string): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: {
        username: `${key}-${stamp}`.toLowerCase(),
        email: `${key}-${stamp}@test.local`.toLowerCase(),
        fullName: `${key} ${stamp}`,
        passwordHash: 'x',
        userType: 'internal',
        roles: { create: { roleId: roleRow.id } },
      },
    });
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', roles: [role] };
  }

  /** A quotation as Sales makes it (never sent), with its own project name to search by. */
  async function quotation(options: { materials?: Array<string | null>; customerMasterId?: string } = {}) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    groups.push(number);
    const materials = options.materials ?? [null, null];
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerMasterId: options.customerMasterId ?? null,
        customerName: `Customer ${stamp}`,
        projectName: `P-${stamp}-${seq}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' },
        lines: {
          create: materials.map((materialNumber, i) => ({
            lineNumber: i + 1,
            materialNumber,
            cableDescription: `NYY 4x${16 + i}`,
            requestedLengthMeters: 1000,
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    return row;
  }

  const act = (id: string, action: string, who: RequestActor, extra: Record<string, unknown> = {}) =>
    runQuotationFlowAction(id, { action, ...extra }, who);
  const send = (id: string) => act(id, 'send_to_technical_office', people.sales, { marketRegion: 'LOCAL', priority: 'NORMAL' });
  /** Staff "Copy to new version" exactly as POST /api/inquiries/:id/new-version runs it. */
  const copy = (id: string, who: RequestActor = people.sales) => createInquiryRevision(id, who);

  async function lines(id: string) {
    return getPrisma()!.commercialInquiryLine.findMany({ where: { inquiryId: id }, orderBy: { lineNumber: 'asc' } });
  }

  async function release(id: string) {
    for (const line of await lines(id)) await uploadTechnicalOffer(id, line.id, pdf, people.eng1);
    await act(id, 'release', people.eng1);
  }

  type Stage =
    | 'in box'
    | 'taken'
    | 'on hold'
    | 'at Procurement'
    | 'Costing question'
    | 'returned to Sales'
    | 'rejected'
    | 'released'
    | 'costing finished';

  /** Drives a new quotation to the stage. */
  async function at(stage: Stage) {
    const row = await quotation();
    if (stage === 'Costing question') {
      await send(row.id);
      await act(row.id, 'take', people.eng1);
      await act(row.id, 'return_to_sales', people.eng1, { comment: 'Check price basis first' });
      await act(row.id, 'send_to_costing', people.sales, { comment: 'Which copper basis?' });
      return row;
    }
    await send(row.id);
    if (stage === 'in box') return row;
    await act(row.id, 'take', people.eng1);
    // Technical Office work on the version: a TDS on line 1 and Description 2.
    await uploadTechnicalOffer(row.id, row.lines[0].id, pdf, people.eng1);
    await updateTechnicalOfficeLine(row.id, row.lines[0].id, { description2: 'Armoured' }, people.eng1);
    if (stage === 'taken') return row;
    if (stage === 'on hold') {
      await act(row.id, 'hold', people.eng1, { comment: 'Waiting for drawing' });
      return row;
    }
    if (stage === 'at Procurement') {
      await act(row.id, 'send_to_procurement', people.eng1, { comment: 'Confirm XLPE stock' });
      return row;
    }
    if (stage === 'returned to Sales') {
      await act(row.id, 'return_to_sales', people.eng1, { comment: 'Voltage missing' });
      return row;
    }
    if (stage === 'rejected') {
      await act(row.id, 'reject', people.manager, { comment: 'We do not make it', rejectReasonCode: 'MISSING_TECHNICAL_DATA' });
      return row;
    }
    await release(row.id);
    if (stage === 'costing finished') await act(row.id, 'costing_complete', people.costing, { comment: 'Done' });
    return row;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.sales2 = await person('sales2', 'SALES_REPRESENTATIVE');
    people.salesManager = await person('smgr', 'SALES_MANAGER');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await person('cost', 'COSTING_USER');
    people.procurement = await person('proc', 'PROCUREMENT_USER');
    people.planning = await person('plan', 'PLANNING_USER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const where = { OR: [{ inquiryGroupKey: { in: groups } }, { customerName: { contains: stamp } }] };
    await prisma.commercialQuotation.deleteMany({ where: { inquiry: where } }).catch(() => undefined);
    await prisma.commercialInquiry.deleteMany({ where });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { contains: stamp } } }).catch(() => undefined);
    await prisma.customer.deleteMany({ where: { code: { contains: stamp } } }).catch(() => undefined);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  // ------------------------------------------------------------------------------------------
  // A new version at each stage

  it('a draft that was never sent is edited in place, not copied', async () => {
    const row = await quotation();
    await assert.rejects(copy(row.id), (err: Error & { code?: string }) => err.code === 'INVALID_STATE' && /still a draft/.test(err.message));
  });

  for (const stage of [
    'in box',
    'taken',
    'on hold',
    'at Procurement',
    'Costing question',
    'returned to Sales',
    'rejected',
    'released',
    'costing finished',
  ] as Stage[]) {
    it(`a new version made while the quotation is ${stage}`, async () => {
      const prisma = getPrisma()!;
      const row = await at(stage);
      const before = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
      const oldLinesBefore = await prisma.commercialInquiryLine.findMany({
        where: { inquiryId: row.id },
        orderBy: { lineNumber: 'asc' },
        include: { attachments: { select: { id: true } } },
      });
      const v2 = await copy(row.id);
      assert.equal(v2.versionNo, 2);
      assert.equal(v2.inquiryGroupKey, row.inquiryGroupKey);
      assert.equal(v2.isCurrent, true);
      assert.equal(v2.status, 'DRAFT');
      // The new version starts with Sales, unsent and unlocked, with no path row yet.
      const lock = readFlowLockMeta(v2.commercialMetadata, v2.id);
      assert.deepEqual(lock && { stage: lock.stage, toStatus: lock.toStatus, sentOnce: lock.sentOnce }, { stage: 'SALES', toStatus: 'NOT_SENT', sentOnce: false });
      assert.equal(await prisma.quotationFlow.count({ where: { inquiryId: v2.id } }), 0);
      assert.equal((await lines(v2.id)).length, row.lines.length, 'the cables are copied');
      // The old version is history and has left the path; its work is kept as it was.
      const old = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
      assert.equal(old.isCurrent, false);
      const oldFlow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
      assert.equal(oldFlow.stage, 'CLOSED');
      assert.equal(oldFlow.holderUserId, null);
      if (stage === 'rejected') assert.equal(oldFlow.toStatus, 'REJECTED');
      else assert.equal(oldFlow.lastAction, 'new_version');
      assert.equal(oldFlow.toStatus, before.toStatus, 'the old status is kept for history');
      const oldLinesAfter = await prisma.commercialInquiryLine.findMany({
        where: { inquiryId: row.id },
        orderBy: { lineNumber: 'asc' },
        include: { attachments: { select: { id: true } } },
      });
      assert.deepEqual(
        oldLinesAfter.map((l) => [l.id, l.description2, l.attachments.length]),
        oldLinesBefore.map((l) => [l.id, l.description2, l.attachments.length])
      );
      // Only the new version is on screen anywhere.
      const flowV1 = await getQuotationFlow(row.id, people.manager);
      assert.deepEqual(flowV1.availableActions, []);
      assert.equal(flowV1.isCurrent, false);
      const flowV2 = await getQuotationFlow(v2.id, people.sales);
      assert.deepEqual(flowV2.versions.map((v) => v.versionNo), [2, 1]);
      assert.ok(flowV2.availableActions.includes('send_to_technical_office'));
    });
  }

  it('a cancelled quotation cannot be copied to a new version', async () => {
    const row = await at('in box');
    await cancelInquiry(row.id, people.sales, { reason: 'Customer dropped it' });
    await assert.rejects(copy(row.id), /cancelled/);
  });

  it('only one unsent new version at a time: the copy and the old version both refuse another copy', async () => {
    const row = await at('returned to Sales');
    const v2 = await copy(row.id);
    await assert.rejects(copy(v2.id), /V2 (of this inquiry )?is still a draft/);
    await assert.rejects(copy(row.id), /V2 of this inquiry is still a draft/);
  });

  // ------------------------------------------------------------------------------------------
  // Version numbers

  it('version numbers run 1, 2, 3, 4 with no gap and no duplicate, newest first everywhere', async () => {
    const prisma = getPrisma()!;
    let current = (await at('returned to Sales')).id;
    const ids = [current];
    for (let i = 0; i < 3; i += 1) {
      const next = await copy(current);
      ids.push(next.id);
      await send(next.id);
      await act(next.id, 'return_to_sales', people.eng1, { comment: `Round ${i + 2}` });
      current = next.id;
    }
    const family = await prisma.commercialInquiry.findMany({ where: { id: { in: ids } }, orderBy: { versionNo: 'asc' } });
    assert.deepEqual(family.map((r) => r.versionNo), [1, 2, 3, 4]);
    assert.deepEqual(family.map((r) => r.isCurrent), [false, false, false, true]);
    assert.equal(new Set(family.map((r) => r.inquiryGroupKey)).size, 1);
    // Every version keeps the quotation's first number (stored as "<first>-Vn"), shown as the first number.
    const first = family[0].inquiryNumber;
    assert.deepEqual(family.map((r) => r.inquiryNumber), [first, `${first}-V2`, `${first}-V3`, `${first}-V4`]);
    // Smoke check: a search by the first number finds the newest version, shown with the first number.
    const box = await listTechnicalOfficeQuotations({ scope: 'returned', refNo: first }, people.manager);
    assert.ok(box.rows.some((r) => r.inquiryId === current && r.inquiryNumber === first));
    const flow = await getQuotationFlow(current, people.sales);
    assert.deepEqual(flow.versions.map((v) => v.versionNo), [4, 3, 2, 1]);
    const list = await listSalesQuotationFlows({ search: family[0].projectName }, people.sales);
    assert.equal(list.total, 1);
    assert.deepEqual(list.rows[0].versions.map((v) => v.versionNo), [4, 3, 2, 1]);
  });

  it('copying an earlier version makes the next number from its cables and closes the current one', async () => {
    const prisma = getPrisma()!;
    const row = await at('returned to Sales');
    const v2 = await copy(row.id);
    const v2Lines = await lines(v2.id);
    await updateInquiryLine(v2.id, v2Lines[0].id, { requestedLengthMeters: 3000 }, people.eng1);
    await send(v2.id);
    const v3 = await copy(row.id);
    assert.equal(v3.versionNo, 3);
    assert.equal(Number((await lines(v3.id))[0].requestedLengthMeters), 1000, 'V3 is a copy of V1, not of V2');
    const v2Flow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: v2.id } });
    assert.equal(v2Flow.stage, 'CLOSED');
    const family = await prisma.commercialInquiry.findMany({ where: { inquiryGroupKey: row.inquiryGroupKey }, orderBy: { versionNo: 'asc' } });
    assert.deepEqual(family.map((r) => [r.versionNo, r.isCurrent]), [[1, false], [2, false], [3, true]]);
  });

  it('copies requested at the same moment make one new version; the others get a clear refusal', async () => {
    const prisma = getPrisma()!;
    const row = await at('taken');
    const results = await Promise.allSettled([copy(row.id), copy(row.id), copy(row.id, people.salesManager)]);
    const made = results.filter((r) => r.status === 'fulfilled');
    const refused = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    assert.equal(made.length, 1);
    for (const r of refused) {
      assert.equal((r.reason as { code?: string }).code, 'INVALID_STATE', String(r.reason));
      assert.match((r.reason as Error).message, /still a draft/);
    }
    const family = await prisma.commercialInquiry.findMany({ where: { inquiryGroupKey: row.inquiryGroupKey } });
    assert.deepEqual(family.map((r) => r.versionNo).sort(), [1, 2]);
    assert.equal(family.filter((r) => r.isCurrent).length, 1);
  });

  it('a copy and an engineer step at the same moment leave the old version closed and the new one with Sales', async () => {
    const prisma = getPrisma()!;
    const row = await at('in box');
    const [copied, taken] = await Promise.allSettled([copy(row.id), act(row.id, 'take', people.eng1)]);
    assert.equal(copied.status, 'fulfilled', String((copied as PromiseRejectedResult).reason));
    void taken;
    const oldFlow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: row.id } });
    assert.equal(oldFlow.stage, 'CLOSED');
    assert.equal(oldFlow.holderUserId, null);
    const box = await listTechnicalOfficeQuotations({ scope: 'all', search: row.projectName }, people.manager);
    assert.equal(box.total, 0);
  });

  // ------------------------------------------------------------------------------------------
  // Resend

  it('a new version sent again goes back to the engineer who had it, with a fresh round', async () => {
    const prisma = getPrisma()!;
    const row = await at('returned to Sales');
    const v2 = await copy(row.id);
    const sent = await send(v2.id);
    assert.equal(sent.toStatus, 'IN_PROGRESS');
    assert.equal(sent.holderUserId, people.eng1.id);
    const flow = await prisma.quotationFlow.findUniqueOrThrow({ where: { inquiryId: v2.id } });
    assert.equal(flow.roundNo, 1, 'the new version starts its own first round');
    assert.equal(flow.versionNo, 2);
    assert.ok(flow.sentToTechnicalOfficeAt && flow.sentToTechnicalOfficeAt.getTime() > Date.now() - 60_000);
    assert.ok(sent.counters.technicalOfficeWorkingDays < 0.01, 'the Technical Office counter restarts');
    assert.notEqual(sent.counters.technicalOfficeTone, 'LATE');
    // The tracker keeps the whole story, each step with its version.
    assert.deepEqual([...new Set(sent.events.map((e) => e.versionNo))].sort(), [1, 2]);
    assert.equal(sent.events[0].versionNo, 2);
    assert.equal(sent.events[0].action, 'send_to_technical_office');
    const list = await listTechnicalOfficeQuotations({ scope: 'mine', search: row.projectName }, people.eng1);
    assert.equal(list.total, 1);
    assert.equal(list.rows[0].isUpdate, true);
    assert.equal(list.rows[0].versionNo, 2);
  });

  it('a new version of a quotation nobody took goes into the box', async () => {
    const row = await at('in box');
    const v2 = await copy(row.id);
    const sent = await send(v2.id);
    assert.equal(sent.toStatus, 'IN_BOX');
    assert.equal(sent.holderUserId, null);
    const box = await listTechnicalOfficeQuotations({ scope: 'box', search: row.projectName }, people.eng1);
    assert.deepEqual(box.rows.map((r) => r.inquiryId), [v2.id]);
  });

  it('a new version goes into the box when the earlier engineer is no longer active', async () => {
    const prisma = getPrisma()!;
    const leaver = await person(`leaver${seq}`, 'TECHNICAL_OFFICE_ENGINEER');
    const row = await quotation();
    await send(row.id);
    await act(row.id, 'take', leaver);
    await act(row.id, 'return_to_sales', leaver, { comment: 'Length?' });
    await prisma.userAccount.update({ where: { id: leaver.id }, data: { isActive: false } });
    const v2 = await copy(row.id);
    const sent = await send(v2.id);
    assert.equal(sent.toStatus, 'IN_BOX');
  });

  it('after the engineer gave it back to the box, the new version goes to the shared box', async () => {
    const row = await quotation();
    await send(row.id);
    await act(row.id, 'take', people.eng1);
    await act(row.id, 'return_to_box', people.eng1, { comment: 'Not my region' });
    const v2 = await copy(row.id);
    const sent = await send(v2.id);
    assert.equal(sent.holderUserId, null);
    assert.equal(sent.toStatus, 'IN_BOX');
  });

  it('an engineer who released an earlier version still gets the new version', async () => {
    const row = await at('released');
    const v2 = await copy(row.id, people.sales);
    const sent = await send(v2.id);
    assert.equal(sent.holderUserId, people.eng1.id, 'the new version goes back to the engineer who released the earlier one');
    assert.equal(sent.toStatus, 'IN_PROGRESS');
  });

  it('a version given back to the box is not skipped: the next version goes to the box, not to an older engineer', async () => {
    const row = await at('released');
    const v2 = await copy(row.id);
    assert.equal((await send(v2.id)).holderUserId, people.eng1.id);
    await act(v2.id, 'return_to_box', people.eng1, { comment: 'Leaving for a week' });
    await act(v2.id, 'take', people.eng2);
    await act(v2.id, 'return_to_box', people.eng2, { comment: 'Not my region' });
    const v3 = await copy(v2.id);
    const sent = await send(v3.id);
    assert.equal(sent.holderUserId, null);
    assert.equal(sent.toStatus, 'IN_BOX');
  });

  it('the same version resent after it was given back to the box goes to the box, not to an older engineer', async () => {
    const row = await at('released');
    const v2 = await copy(row.id);
    assert.equal((await send(v2.id)).holderUserId, people.eng1.id);
    await act(v2.id, 'return_to_box', people.eng1, { comment: 'Leaving for a week' });
    await act(v2.id, 'return_to_sales', people.manager, { comment: 'Add the drawing first' });
    const resent = await send(v2.id);
    assert.equal(resent.holderUserId, null);
    assert.equal(resent.toStatus, 'IN_BOX');
  });

  it('the counters of a new version made after a reject keep running with Sales', async () => {
    const row = await at('rejected');
    const v2 = await copy(row.id);
    const list = await listSalesQuotationFlows({ search: row.projectName }, people.sales);
    assert.equal(list.total, 1);
    const r = list.rows[0];
    assert.equal(r.inquiryId, v2.id);
    assert.equal(r.departmentNow.department, 'SALES', 'the new version is with Sales');
    const flow = await getQuotationFlow(v2.id, people.sales);
    // The quotation is open again: the tracker must not read as closed at the reject.
    assert.ok(flow.events.some((e) => e.action === 'new_version'), 'the copy is on the tracker');
  });

  // ------------------------------------------------------------------------------------------
  // Earlier versions are read-only on the server

  it('every step on an earlier version is refused by the server', async () => {
    const row = await at('taken');
    const v2 = await copy(row.id);
    void v2;
    const earlier = /earlier version/;
    for (const [action, who, extra] of [
      ['send_to_technical_office', people.sales, { marketRegion: 'LOCAL' }],
      ['send_to_costing', people.sales, { comment: 'q' }],
      ['take', people.eng2, {}],
      ['assign', people.manager, { targetUserId: people.eng2.id }],
      ['delegate', people.eng1, { targetUserId: people.eng2.id }],
      ['hold', people.eng1, { comment: 'x' }],
      ['return_to_box', people.eng1, { comment: 'x' }],
      ['return_to_sales', people.eng1, { comment: 'x' }],
      ['reject', people.manager, { comment: 'x', rejectReasonCode: 'MISSING_TECHNICAL_DATA' }],
      ['release', people.eng1, {}],
      ['send_to_procurement', people.eng1, { comment: 'x' }],
      ['procurement_reply', people.procurement, { answer: 'AVAILABLE', comment: 'x' }],
      ['costing_reply', people.costing, { comment: 'x' }],
      ['costing_complete', people.costing, { comment: 'x' }],
    ] as Array<[string, RequestActor, Record<string, unknown>]>) {
      await assert.rejects(act(row.id, action, who, extra), earlier, `${action} on V1`);
    }
    const line = row.lines[0];
    await assert.rejects(addTechnicalOfficeLine(row.id, { custom: true, description: 'Extra cable' }, people.eng1), earlier);
    await assert.rejects(updateTechnicalOfficeLine(row.id, line.id, { requestedLengthMeters: 1500 }, people.eng1), earlier);
    await assert.rejects(
      updateTechnicalOfficeLine(row.id, line.id, { drumSchedule: { rows: [{ noOfDrums: 1, cuttingLengthM: 1000 }] } }, people.eng1),
      earlier
    );
    await assert.rejects(uploadTechnicalOffer(row.id, line.id, pdf, people.eng1), earlier);
    await assert.rejects(recalculateTechnicalOfficeQuotation(row.id, people.eng1), earlier);
    await assert.rejects(saveTechnicalContainerPlan(row.id, people.eng1, EMPTY_ARRANGEMENT), earlier);
    await assert.rejects(setQuotationRouting(row.id, { priority: 'URGENT' }, people.sales), /new version/);
    // Sales' own screens: lines, header attachments.
    await assert.rejects(updateInquiryLine(row.id, line.id, { requestedLengthMeters: 1500 }, people.sales), /earlier version|not the current version/);
    await assert.rejects(addInquiryLine(row.id, { cableDescription: 'More', requestedLengthMeters: 100 }, people.sales), /earlier version|not the current version/);
    await assert.rejects(addInquiryAttachment(row.id, { fileName: 'po.pdf', contentBase64: pdf.contentBase64 }, people.sales), /earlier version/);
    const view = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(view.canEdit, false);
    assert.match(view.lockedReason ?? '', earlier);
  });

  it('the old version at Procurement or at Costing leaves those boxes and cannot be answered', async () => {
    const procRow = await at('at Procurement');
    await copy(procRow.id);
    const procBox = await listDepartmentQuotations('procurement', { search: procRow.projectName }, people.procurement);
    assert.equal(procBox.total, 0);
    await assert.rejects(act(procRow.id, 'procurement_reply', people.procurement, { answer: 'AVAILABLE', comment: 'ok' }), /earlier version/);

    const questionRow = await at('Costing question');
    await copy(questionRow.id);
    const questions = await listDepartmentQuotations('costing', { search: questionRow.projectName }, people.costing);
    assert.equal(questions.total, 0);

    const released = await at('released');
    const before = await listDepartmentQuotations('costing', { search: released.projectName }, people.costing);
    assert.equal(before.total, 1);
    await copy(released.id);
    const afterCopy = await listDepartmentQuotations('costing', { search: released.projectName }, people.costing);
    assert.equal(afterCopy.total, 0);
    const planning = await listDepartmentQuotations('planning', { search: released.projectName }, people.planning);
    assert.equal(planning.total, 0);
  });

  // ------------------------------------------------------------------------------------------
  // Pricing lock

  it('pricing waits for release, per version; an earlier released version is not priced once a newer one exists', async () => {
    const row = await at('taken');
    await assert.rejects(createQuotationFromInquiry({ inquiryId: row.id }, people.sales), /cannot be priced/);
    for (const line of await lines(row.id)) await uploadTechnicalOffer(row.id, line.id, pdf, people.eng1);
    await act(row.id, 'release', people.eng1);
    // Released: the path no longer stops pricing (other rules may still refuse).
    await createQuotationFromInquiry({ inquiryId: row.id }, people.sales).catch((err: Error) => {
      assert.doesNotMatch(err.message, /cannot be priced|Technical Office/);
    });
    const v2 = await copy(row.id);
    await assert.rejects(createQuotationFromInquiry({ inquiryId: v2.id }, people.sales), /cannot be priced/);
    // V1 was released but is now an earlier version: pricing it would quote cables Sales already changed.
    await assert.rejects(createQuotationFromInquiry({ inquiryId: row.id }, people.sales), /earlier version on the Technical Office path/);
  });

  // ------------------------------------------------------------------------------------------
  // sentOnce

  it('a sent version is not edited as a draft; its copy starts unlocked and locks again when sent', async () => {
    const row = await at('returned to Sales');
    const line = row.lines[0];
    await assert.rejects(updateInquiryLine(row.id, line.id, { requestedLengthMeters: 1500 }, people.sales), /already sent/);
    await assert.rejects(addInquiryLine(row.id, { cableDescription: 'More', requestedLengthMeters: 100 }, people.sales), /already sent/);
    await assert.rejects(setQuotationRouting(row.id, { priority: 'URGENT' }, people.sales), /new version/);
    const v2 = await copy(row.id);
    const v2Lines = await lines(v2.id);
    // Owner decision (26 Dec): the cables are the Technical Office's, on a draft too.
    await assert.rejects(updateInquiryLine(v2.id, v2Lines[0].id, { requestedLengthMeters: 1500 }, people.sales), /The Technical Office adds and changes the cables/);
    await updateInquiryLine(v2.id, v2Lines[0].id, { requestedLengthMeters: 1500 }, people.eng1);
    await setQuotationRouting(v2.id, { priority: 'URGENT', marketRegion: 'EXPORT_AFRICA' }, people.sales);
    // Sent without naming them again: the routing Sales set on the copy is what goes.
    await act(v2.id, 'send_to_technical_office', people.sales);
    const sentRow = await getPrisma()!.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id } });
    assert.equal(readFlowLockMeta(sentRow.commercialMetadata, v2.id)?.sentOnce, true);
    assert.equal(sentRow.priority, 'URGENT');
    assert.equal(sentRow.marketRegion, 'EXPORT_AFRICA');
    assert.equal(Number((await lines(v2.id))[0].requestedLengthMeters), 1500);
    // The old version kept its own values.
    assert.equal(Number((await lines(row.id))[0].requestedLengthMeters), 1000);
  });

  // ------------------------------------------------------------------------------------------
  // Lists and dashboards

  it('lists and dashboards count the current version only', async () => {
    resetTechnicalOfficeDashboardCache();
    const base = await getTechnicalOfficeManagerDashboard(people.manager);
    const row = await at('in box');
    const v2 = await copy(row.id);
    await send(v2.id);
    const box = await listTechnicalOfficeQuotations({ scope: 'all', search: row.projectName }, people.manager);
    assert.deepEqual(box.rows.map((r) => r.inquiryId), [v2.id]);
    const sales = await listSalesQuotationFlows({ search: row.projectName }, people.sales);
    assert.equal(sales.total, 1);
    assert.equal(sales.rows[0].inquiryId, v2.id);
    assert.deepEqual(sales.rows[0].versions.map((v) => v.versionNo), [2, 1]);
    assert.equal(sales.rows[0].versions[1].whereNow, 'Replaced by a newer version');
    resetTechnicalOfficeDashboardCache();
    const now = await getTechnicalOfficeManagerDashboard(people.manager);
    assert.equal(now.status.inBox - base.status.inBox, 1, 'one quotation in the box, not two');
    assert.equal(now.openTotal - base.openTotal, 1);
    // Both arrivals happened today: one new quotation and one update.
    assert.equal(now.newToday - base.newToday, 1);
    assert.equal(now.updatesToday - base.updatesToday, 1);

    // Costing box: a released V1 copied, V2 released again: one row.
    const rel = await at('released');
    const r2 = await copy(rel.id);
    await send(r2.id);
    await release(r2.id);
    const costing = await listDepartmentQuotations('costing', { search: rel.projectName }, people.costing);
    assert.deepEqual(costing.rows.map((r) => r.inquiryId), [r2.id]);
    const planning = await listDepartmentQuotations('planning', { search: rel.projectName }, people.planning);
    assert.deepEqual(planning.rows.map((r) => r.inquiryId), [r2.id]);
    // Version history stays reachable from the current version and from the old one.
    const fromOld = await getQuotationFlow(rel.id, people.costing);
    assert.deepEqual(fromOld.versions.map((v) => v.versionNo), [2, 1]);
    const oldView = await getTechnicalOfficeQuotation(rel.id, people.eng1);
    assert.equal(oldView.isCurrent, false);
    assert.equal(oldView.lines.length, rel.lines.length);
  });

  it("the manager's Released / Rejected / Finished today count what was done, also after Sales makes a new version", async () => {
    resetTechnicalOfficeDashboardCache();
    const base = await getTechnicalOfficeManagerDashboard(people.manager);
    const rel = await at('released');
    const rej = await at('rejected');
    resetTechnicalOfficeDashboardCache();
    const done = await getTechnicalOfficeManagerDashboard(people.manager);
    assert.equal(done.status.releasedToday - base.status.releasedToday, 1);
    assert.equal(done.status.rejectedToday - base.status.rejectedToday, 1);
    assert.equal(done.finishedToday - base.finishedToday, 2);
    // Sales copies both: the work done today still counts, and the cards' list still shows it.
    await copy(rel.id);
    await copy(rej.id);
    resetTechnicalOfficeDashboardCache();
    const after = await getTechnicalOfficeManagerDashboard(people.manager);
    assert.equal(after.status.releasedToday, done.status.releasedToday);
    assert.equal(after.status.rejectedToday, done.status.rejectedToday);
    assert.equal(after.finishedToday, done.finishedToday);
    const released = await listTechnicalOfficeQuotations({ scope: 'done_today', status: 'RELEASED', search: rel.projectName }, people.manager);
    assert.deepEqual(released.rows.map((r) => r.inquiryId), [rel.id]);
    const rejected = await listTechnicalOfficeQuotations({ scope: 'done_today', status: 'REJECTED', search: rej.projectName }, people.manager);
    assert.deepEqual(rejected.rows.map((r) => r.inquiryId), [rej.id]);
    // The engineer who did it sees it in their own "finished today"; another engineer does not.
    const mine = await listTechnicalOfficeQuotations({ scope: 'done_today', search: rel.projectName }, people.eng1);
    assert.equal(mine.total, 1);
    assert.equal((await listTechnicalOfficeQuotations({ scope: 'done_today', search: rel.projectName }, people.eng2)).total, 0);
    // A status that never finishes a round lists nothing.
    assert.equal((await listTechnicalOfficeQuotations({ scope: 'done_today', status: 'IN_BOX', search: rel.projectName }, people.manager)).total, 0);
    // The manager's engineer filter on the same list.
    assert.equal((await listTechnicalOfficeQuotations({ scope: 'done_today', engineerId: people.eng2.id, search: rel.projectName }, people.manager)).total, 0);
  });

  // ------------------------------------------------------------------------------------------
  // Cable visibility on copy

  it("a customer's private cable copied into a new version of the same customer stays usable", async () => {
    const prisma = getPrisma()!;
    const customer = await prisma.customer.create({ data: { code: `CUST-${stamp}`, name: `Owner ${stamp}` } });
    await prisma.cableMaster.create({
      data: {
        itemCode: `ICV-${stamp}`,
        customerCode: `CCV-${stamp}`,
        description: `Private ${stamp}`,
        materialNumber: `PV-${stamp}`,
        diameter: 21,
        weight: 1.5,
        visibilityScope: 'CUSTOMER_ONLY',
        ownerCustomerId: customer.id,
      },
    });
    const row = await quotation({ materials: [null], customerMasterId: customer.id });
    await send(row.id);
    await act(row.id, 'take', people.eng1);
    await addTechnicalOfficeLine(row.id, { materialNumber: `PV-${stamp}`, requestedLengthMeters: 2000 }, people.eng1);
    const added = (await lines(row.id)).find((l) => l.materialNumber === `PV-${stamp}`)!;
    await uploadTechnicalOffer(row.id, added.id, pdf, people.eng1);
    await act(row.id, 'return_to_sales', people.eng1, { comment: 'Confirm length' });
    const v2 = await copy(row.id);
    assert.equal(v2.customerMasterId, customer.id);
    await send(v2.id);
    const view = await getTechnicalOfficeQuotation(v2.id, people.eng1);
    const line = view.lines.find((l) => l.materialNumber === `PV-${stamp}`);
    assert.ok(line, 'the private cable is on the new version');
    assert.equal(line!.diameterMm, 21);
    assert.ok(line!.technicalOffer, 'its TDS carried over (same Cable Master cable on the same line)');
    assert.equal(view.canEdit, true);
    await updateTechnicalOfficeLine(v2.id, line!.id, { requestedLengthMeters: 2500 }, people.eng1);
    // And the same private cable can be added again on the new version.
    await addTechnicalOfficeLine(v2.id, { materialNumber: `PV-${stamp}`, requestedLengthMeters: 500 }, people.eng1);
  });

  // ------------------------------------------------------------------------------------------
  // Who may copy

  it("only the quotation's Sales owner or a Sales manager makes a new version", async () => {
    const row = await at('returned to Sales');
    const refused = (err: Error & { code?: string }) => err.code === 'UNAUTHORIZED';
    // Technical Office engineers are also refused at the route (assertCanManageInquiry).
    assert.throws(() => assertCanManageInquiry(people.eng1));
    await assert.rejects(copy(row.id, people.eng1), refused);
    await assert.rejects(copy(row.id, people.costing), refused);
    await assert.rejects(copy(row.id, people.procurement), refused);
    // Another Sales user (not the owner) is refused with a plain reason.
    await assert.rejects(copy(row.id, people.sales2), (err: Error & { code?: string }) => refused(err) && /Sales owner or a Sales manager/.test(err.message));
    // A Sales manager may copy any quotation; the owner may copy their own.
    const v2 = await copy(row.id, people.salesManager);
    assert.equal(v2.versionNo, 2);
    // While V2 is a draft, a non-owner still hears that they may not copy (not that a draft exists).
    await assert.rejects(copy(v2.id, people.sales2), refused);
    // Only the Sales owner sends (item 0): the Sales manager who made V2 may not send it; the rep who sent V1 does.
    await assert.rejects(
      act(v2.id, 'send_to_technical_office', people.salesManager, { marketRegion: 'LOCAL', priority: 'NORMAL' }),
      (err: Error & { code?: string }) => err.code === 'FORBIDDEN' && /Sales owner sends it/.test(err.message)
    );
    await act(v2.id, 'send_to_technical_office', people.sales, { marketRegion: 'LOCAL', priority: 'NORMAL' });
    await act(v2.id, 'return_to_sales', people.eng1, { comment: 'Again' });
    // The Sales manager made V2, but that does not make another rep the owner, and the owner still copies.
    await assert.rejects(copy(v2.id, people.sales2), refused);
    const v3 = await copy(v2.id, people.sales);
    assert.equal(v3.versionNo, 3);
  });

  it('a Sales quotation copied off the path keeps its first number (item 6: no new number is used)', async () => {
    const prisma = getPrisma()!;
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    groups.push(number);
    const row = await prisma.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        projectName: `P-${stamp}-${seq}`,
        inquiryGroupKey: number,
        status: 'QUOTED',
        createdBy: people.sales.name,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES' },
        lines: { create: [{ lineNumber: 1, cableDescription: 'NYY 4x16', requestedLengthMeters: 1000 }] },
      },
    });
    const v2 = await copy(row.id, people.sales2);
    assert.equal(v2.versionNo, 2);
    assert.equal(v2.inquiryNumber, `${number}-V2`, 'the first number with -V2, not a newly allocated one');
  });

  // ------------------------------------------------------------------------------------------
  // Discard

  it('a new version already sent to the Technical Office cannot be discarded', async () => {
    const prisma = getPrisma()!;
    const row = await at('returned to Sales');
    const v2 = await copy(row.id);
    await send(v2.id);
    await assert.rejects(discardPortalRevision(v2.id, people.sales), /Technical Office/);
    const still = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: v2.id } });
    assert.equal(still.isCurrent, true);
  });

  it('an unsent new version on the path cannot be discarded either (the earlier version already left the path)', async () => {
    const prisma = getPrisma()!;
    const row = await at('taken');
    const v2 = await copy(row.id);
    await assert.rejects(discardPortalRevision(v2.id, people.sales), (err: Error & { code?: string }) => err.code === 'INVALID_STATE' && /Technical Office path/.test(err.message));
    const v1 = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: row.id } });
    assert.equal(v1.isCurrent, false);
    const view = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(view.canEdit, false, 'the earlier engineer cannot change the replaced version');
  });

  // ------------------------------------------------------------------------------------------
  // Cancelled

  it('a cancelled quotation is read-only for the engineer who held it', async () => {
    const row = await at('taken');
    await cancelInquiry(row.id, people.sales, { reason: 'Customer dropped it' });
    const line = row.lines[1];
    await assert.rejects(act(row.id, 'release', people.eng1), /cancelled/);
    await assert.rejects(updateTechnicalOfficeLine(row.id, line.id, { description2: 'Changed after cancel' }, people.eng1), /cancelled/);
    await assert.rejects(updateTechnicalOfficeLine(row.id, line.id, { requestedLengthMeters: 1200 }, people.eng1), /cancelled/);
    await assert.rejects(uploadTechnicalOffer(row.id, line.id, pdf, people.eng1), /cancelled/);
    await assert.rejects(addTechnicalOfficeLine(row.id, { custom: true, description: 'Extra cable' }, people.eng1), /cancelled/);
    await assert.rejects(saveTechnicalContainerPlan(row.id, people.eng1, EMPTY_ARRANGEMENT), /cancelled/);
    await assert.rejects(recalculateTechnicalOfficeQuotation(row.id, people.eng1), /cancelled/);
    const view = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(view.canEdit, false);
    assert.match(view.lockedReason ?? '', /cancelled/);
    const after = await lines(row.id);
    assert.equal(after[1].description2, null);
  });
});
