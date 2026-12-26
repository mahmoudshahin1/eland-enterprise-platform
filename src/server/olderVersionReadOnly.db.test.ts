import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { getQuotationFlow, runQuotationFlowAction, setQuotationRouting } from './quotationFlowService';
import {
  addTechnicalOfficeLine,
  deleteTechnicalOfficeLine,
  recalculateTechnicalOfficeLine,
  recalculateTechnicalOfficeQuotation,
  removeTechnicalOffer,
  reorderTechnicalOfficeLines,
  suggestTechnicalOfficeDrums,
  updateTechnicalOfficeLine,
  uploadTechnicalOffer,
} from './quotationFlowTechnicalRepository';
import { EMPTY_ARRANGEMENT } from './containerStudy/containerStudyTestKit';
import { saveTechnicalContainerPlan } from './containerStudy/containerStudyService';
import {
  addInquiryAttachment,
  addInquiryLine,
  autoOptimizeInquiryLineDrumSchedule,
  calculateInquiryCost,
  calculateInquiryLineCost,
  cancelInquiry,
  confirmInquiryDrumSchedule,
  createInquiryRevision,
  createQuotationFromInquiry,
  deleteInquiryAttachment,
  deleteInquiryLine,
  duplicateInquiryLine,
  reorderInquiryLines,
  submitInquiry,
  updateInquiry,
  updateInquiryLine,
} from './commercialRepository';
import { mapErrorToHttp } from './httpErrorMapper';
import type { RequestActor } from './auth';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * Owner decision (16 Dec): going back to an older version opens it read-only; to change it, the user presses
 * Copy to new version, which becomes the newest. Every write route refuses an older Sales quotation version,
 * on and off the Technical Office path, and Copy to new version from it works for the Sales owner and a Sales manager.
 */
describe('Older quotation versions are read-only on every route', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `OV${Date.now().toString(36)}`;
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

  async function quotation(status: 'DRAFT' | 'SUBMITTED' = 'DRAFT') {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    groups.push(number);
    return getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        projectName: `P-${stamp}-${seq}`,
        inquiryGroupKey: number,
        status,
        incoterms: 'FOB',
        createdBy: people.sales.name,
        commercialMetadata: { inquiryProcessCode: 'STANDARD_WORKFLOW', inquiryProcessSource: 'CREATED_BY_SALES', displayInquiryNumber: number },
        lines: {
          create: [0, 1].map((i) => ({ lineNumber: i + 1, materialNumber: null, cableDescription: `NYY 4x${16 + i}`, requestedLengthMeters: 1000 })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
  }

  const act = (id: string, action: string, who: RequestActor, extra: Record<string, unknown> = {}) => runQuotationFlowAction(id, { action, ...extra }, who);

  /** V1 sent to the Technical Office and taken, then copied by Sales: V1 is the older version. */
  async function olderOnPath() {
    const row = await quotation();
    await act(row.id, 'send_to_technical_office', people.sales, { marketRegion: 'LOCAL', priority: 'NORMAL' });
    await act(row.id, 'take', people.eng1);
    await uploadTechnicalOffer(row.id, row.lines[0].id, pdf, people.eng1);
    const v2 = await createInquiryRevision(row.id, people.sales);
    return { row, v2 };
  }

  /** A submitted Sales quotation that never went to the Technical Office, copied to V2. */
  async function olderOffPath() {
    const row = await quotation('SUBMITTED');
    const v2 = await createInquiryRevision(row.id, people.sales);
    return { row, v2 };
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.sales2 = await person('sales2', 'SALES_REPRESENTATIVE');
    people.salesManager = await person('smgr', 'SALES_MANAGER');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await person('mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await person('cost', 'COSTING_USER');
  });

  after(async () => {
    const prisma = getPrisma()!;
    const where = { OR: [{ inquiryGroupKey: { in: groups } }, { customerName: { contains: stamp } }] };
    await prisma.commercialQuotation.deleteMany({ where: { inquiry: where } }).catch(() => undefined);
    await prisma.commercialInquiry.deleteMany({ where });
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  /** Every write a Sales, Technical Office or Costing screen can send for one version. */
  function writes(id: string, lineIds: string[], attachmentId: string, offerId: string) {
    const [l1, l2] = lineIds;
    return [
      ['header edit', people.sales, () => updateInquiry(id, { notes: 'changed' } as any, people.sales)],
      ['line edit', people.sales, () => updateInquiryLine(id, l1, { requestedLengthMeters: 5 } as any, people.sales)],
      ['add line', people.sales, () => addInquiryLine(id, { cableDescription: 'More', requestedLengthMeters: 100 } as any, people.sales)],
      ['delete line', people.sales, () => deleteInquiryLine(id, l2, people.sales)],
      ['duplicate line', people.sales, () => duplicateInquiryLine(id, l1, people.sales)],
      ['reorder lines', people.sales, () => reorderInquiryLines(id, [l2, l1], people.sales)],
      ['confirm drum plan', people.sales, () => confirmInquiryDrumSchedule(id, l1, { rows: [{ drumCode: 'D1', noOfDrums: 1, cuttingLengthM: 1000 }] } as any, people.sales)],
      ['optimize drums', people.sales, () => autoOptimizeInquiryLineDrumSchedule(id, l1, { totalLengthM: 1000 } as any, people.sales)],
      ['upload document', people.sales, () => addInquiryAttachment(id, { fileName: 'a.txt', contentBase64: Buffer.from('a').toString('base64') }, people.sales)],
      ['delete document', people.sales, () => deleteInquiryAttachment(id, attachmentId, people.sales)],
      ['submit', people.sales, () => submitInquiry(id, people.sales)],
      ['generate quotation', people.sales, () => createQuotationFromInquiry({ inquiryId: id } as any, people.sales)],
      ['calculate cost', people.sales, () => calculateInquiryCost(id, people.sales)],
      ['calculate line cost', people.costing, () => calculateInquiryLineCost(id, l1, people.costing)],
      ['cancel (Sales)', people.sales, () => cancelInquiry(id, people.sales, { reason: 'No longer needed' })],
      ['cancel (Sales manager)', people.salesManager, () => cancelInquiry(id, people.salesManager, { reason: 'No longer needed' })],
      ['region and priority', people.sales, () => setQuotationRouting(id, { priority: 'URGENT' }, people.sales)],
      ['send to the Technical Office', people.sales, () => act(id, 'send_to_technical_office', people.sales, { marketRegion: 'LOCAL' })],
      ['send to Costing', people.sales, () => act(id, 'send_to_costing', people.sales, { comment: 'q' })],
      ['take', people.eng1, () => act(id, 'take', people.eng1)],
      ['release', people.eng1, () => act(id, 'release', people.eng1)],
      ['costing reply', people.costing, () => act(id, 'costing_reply', people.costing, { comment: 'x' })],
      ['TO add cable', people.eng1, () => addTechnicalOfficeLine(id, { custom: true, description: 'Extra cable' }, people.eng1)],
      ['TO line edit', people.eng1, () => updateTechnicalOfficeLine(id, l1, { requestedLengthMeters: 1500 }, people.eng1)],
      ['TO delete cable', people.eng1, () => deleteTechnicalOfficeLine(id, l2, people.eng1)],
      ['TO reorder', people.eng1, () => reorderTechnicalOfficeLines(id, { lineIds: [l2, l1] }, people.eng1)],
      ['TO recalculate line', people.eng1, () => recalculateTechnicalOfficeLine(id, l1, {}, people.eng1)],
      ['TO suggest drums', people.eng1, () => suggestTechnicalOfficeDrums(id, l1, {}, people.eng1)],
      ['TO recalculate all', people.eng1, () => recalculateTechnicalOfficeQuotation(id, people.eng1)],
      ['TO upload TDS', people.eng1, () => uploadTechnicalOffer(id, l1, pdf, people.eng1)],
      ['TO remove TDS', people.eng1, () => removeTechnicalOffer(id, l1, offerId, people.eng1)],
      ['TO container study', people.eng1, () => saveTechnicalContainerPlan(id, people.eng1, EMPTY_ARRANGEMENT)],
    ] as Array<[string, RequestActor, () => Promise<unknown>]>;
  }

  async function assertEveryWriteRefused(id: string) {
    const prisma = getPrisma()!;
    const lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: id }, orderBy: { lineNumber: 'asc' } });
    const attachment = await prisma.commercialInquiryAttachment.create({
      data: { inquiryId: id, fileName: 'seed.txt', mimeType: 'text/plain', byteSize: 1, content: Buffer.from('x'), uploadedBy: 'seed' },
    });
    const offer =
      (await prisma.commercialInquiryLineAttachment.findFirst({ where: { inquiryLineId: lines[0].id, kind: 'TECHNICAL_OFFER' } })) ??
      (await prisma.commercialInquiryLineAttachment.create({
        data: { inquiryLineId: lines[0].id, kind: 'TECHNICAL_OFFER', fileName: 'seed.pdf', mimeType: 'application/pdf', byteSize: 1, content: Buffer.from('x'), uploadedBy: 'seed' },
      }));
    const before = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id }, include: { lines: true, attachments: true, quotations: true, quotationFlow: true } });
    const failures: string[] = [];
    for (const [name, , write] of writes(id, lines.map((l) => l.id), attachment.id, offer.id)) {
      try {
        await write();
        failures.push(`${name}: went through`);
      } catch (err: any) {
        const status = err?.name === 'QuotationFlowError' || err?.constructor?.name === 'QuotationFlowError' ? (err.code === 'INVALID_STATE' ? 409 : 0) : mapErrorToHttp(err).status;
        if (status !== 409 && err?.code !== 'INVALID_STATE' && err?.code !== 'CONFLICT') failures.push(`${name}: ${err?.code} ${err?.message}`);
      }
    }
    assert.deepEqual(failures, [], 'every write on the older version is refused (409)');
    const after = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id }, include: { lines: true, attachments: true, quotations: true, quotationFlow: true } });
    assert.equal(after.status, before.status, 'status did not move');
    assert.equal(after.isCurrent, false);
    assert.equal(after.notes, before.notes);
    assert.equal(after.lines.length, before.lines.length, 'no line added or removed');
    assert.deepEqual(
      after.lines.map((l) => [l.id, l.lineNumber, String(l.requestedLengthMeters)]).sort(),
      before.lines.map((l) => [l.id, l.lineNumber, String(l.requestedLengthMeters)]).sort(),
      'lines unchanged'
    );
    assert.equal(after.attachments.length, before.attachments.length);
    assert.equal(after.quotations.length, before.quotations.length, 'no quotation made on the older version');
    assert.equal(after.quotationFlow?.stage ?? null, before.quotationFlow?.stage ?? null, 'flow stage unchanged');
    assert.equal(await prisma.commercialInquiryLineAttachment.count({ where: { inquiryLineId: lines[0].id, kind: 'TECHNICAL_OFFER' } }), 1);
  }

  it('an older version on the Technical Office path takes no change through any route', async () => {
    const { row } = await olderOnPath();
    await assertEveryWriteRefused(row.id);
  });

  it('an older Sales quotation that never went to the Technical Office takes no change through any route', async () => {
    const { row } = await olderOffPath();
    await assertEveryWriteRefused(row.id);
  });

  it('the server tells the screen the version is older, which is the newest, and who may copy it', async () => {
    const { row, v2 } = await olderOnPath();
    await act(v2.id, 'send_to_technical_office', people.sales, { marketRegion: 'LOCAL' });
    const v3 = await createInquiryRevision(v2.id, people.sales);
    const whileDraft = await getQuotationFlow(row.id, people.sales);
    assert.equal(whileDraft.canCopyToNewVersion, true);
    assert.match(whileDraft.copyBlockedReason ?? '', /V3 of this inquiry is still a draft/, 'the copy waits for the unsent V3');
    await act(v3.id, 'send_to_technical_office', people.sales, { marketRegion: 'LOCAL' });
    const asOwner = await getQuotationFlow(row.id, people.sales);
    assert.equal(asOwner.isCurrent, false);
    assert.deepEqual(asOwner.newestVersion, { id: v3.id, versionNo: 3 });
    assert.equal(asOwner.canCopyToNewVersion, true);
    assert.equal(asOwner.copyBlockedReason, null);
    assert.equal(asOwner.availableActions.length, 0, 'no step offered on an older version');
    assert.equal((await getQuotationFlow(row.id, people.salesManager)).canCopyToNewVersion, true);
    assert.equal((await getQuotationFlow(row.id, people.sales2)).canCopyToNewVersion, false, 'another rep may not copy');
    assert.equal((await getQuotationFlow(row.id, people.eng1)).canCopyToNewVersion, false, 'the Technical Office does not copy');
    assert.equal((await getQuotationFlow(row.id, people.costing)).canCopyToNewVersion, false, 'Costing does not copy');
    const current = await getQuotationFlow(v3.id, people.sales);
    assert.equal(current.newestVersion, null, 'the newest version names no newer one');
  });

  it('Copy to new version from an older version makes the newest version, editable, with the older cables', async () => {
    const { row, v2 } = await olderOnPath();
    // V2 is sent too, so it can be replaced by a copy of V1.
    await act(v2.id, 'send_to_technical_office', people.sales, { marketRegion: 'LOCAL' });
    await assert.rejects(createInquiryRevision(row.id, people.sales2), /Sales owner or a Sales manager/);
    const v3 = await createInquiryRevision(row.id, people.salesManager);
    const prisma = getPrisma()!;
    const family = await prisma.commercialInquiry.findMany({ where: { inquiryGroupKey: row.inquiryGroupKey! }, orderBy: { versionNo: 'asc' } });
    assert.deepEqual(family.map((v) => [v.versionNo, v.isCurrent]), [[1, false], [2, false], [3, true]]);
    assert.equal(v3.versionNo, 3);
    const v3Lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: v3.id }, orderBy: { lineNumber: 'asc' } });
    assert.deepEqual(v3Lines.map((l) => l.cableDescription), ['NYY 4x16', 'NYY 4x17']);
    // The copy is the working version: its cables are edited in place, by the Technical Office (owner decision, 26 Dec), not by Sales.
    await assert.rejects(updateInquiryLine(v3.id, v3Lines[0].id, { requestedLengthMeters: 1200 } as any, people.sales), /The Technical Office adds and changes the cables/);
    await updateInquiryLine(v3.id, v3Lines[0].id, { requestedLengthMeters: 1200 } as any, people.eng1);
    const edited = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: v3Lines[0].id } });
    assert.equal(Number(edited.requestedLengthMeters), 1200);
    // The older versions stay as they were.
    const v1Lines = await prisma.commercialInquiryLine.findMany({ where: { inquiryId: row.id } });
    assert.ok(v1Lines.every((l) => Number(l.requestedLengthMeters) === 1000));
  });
});
