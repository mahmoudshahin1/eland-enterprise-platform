import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from './db';
import type { RequestActor } from './auth';
import { ensureIdentitySeed } from './identityService';
import { deleteTestInquiries, testPerson } from './costingDoneTestFixture';
import { getQuotationFlow, getTechnicalOfficeEngineerDashboard, listTechnicalOfficeEngineers, listTechnicalOfficeQuotations, runQuotationFlowAction } from './quotationFlowService';
import { getTechnicalOfficeQuotation } from './quotationFlowTechnicalRepository';
import { copyInquiryToNewVersion } from './inquiryPortalLifecycleRepository';
import { getTechnicalOfficeFollowUp } from './technicalOfficeFollowUpService';
import { getTechnicalOfficeAssignSummary, listTechnicalOfficeAssignQueue } from './technicalOfficeAssignService';
import { getTechnicalOfficeManagerInsights } from './technicalOfficeInsightsService';
import { decideCableImport, listCableImports, reviewCableImport } from './cableLibrary/cableImportService';
import { countCablesToDecide } from './cableLibrary/quotationCablesWaiting';
import { addReviewedCables, reviewCableFiles } from './cableLibrary/quotationCableUpload';
import { approveQuotationLineCable, buildQuotationLineCable, returnQuotationLineCable } from './cableLibrary/quotationNewCableService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);
type Region = 'LOCAL' | 'EXPORT_EUROPE';

/** Decision 5: one queue of cables, decided once; a Section Head acts for the own team only, whatever door the cable came through. */
describe('Section Head of the own team, and the one queue of cables', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `SH${Date.now().toString(36)}`;
  const digits = String(Date.now()).slice(-5);
  const no = (n: number) => `6${digits}${String(n).padStart(2, '0')}`;
  const code = (n: number) => `ZS${digits}${n}`;
  const people: Record<string, RequestActor> = {};
  let customerId = '';
  let seq = 0;

  async function join(teamCode: string, ...users: RequestActor[]) {
    const team = await getPrisma()!.orgTeam.findUniqueOrThrow({ where: { code: teamCode } });
    for (const u of users) await getPrisma()!.orgTeamMember.create({ data: { teamId: team.id, userId: u.id!, position: 'ENGINEER' } });
  }
  /** As auth.ts reads the mark from the account. */
  async function sectionHead(key: string) {
    const user = await testPerson(stamp, key, 'TECHNICAL_OFFICE_ENGINEER');
    await getPrisma()!.userAccount.update({ where: { id: user.id! }, data: { isTechnicalOfficeSectionHead: true } });
    return { ...user, technicalOfficeSectionHead: true };
  }
  async function quotation(region: Region, holder?: RequestActor) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: customerId, inquiryGroupKey: number, currency: 'USD', createdBy: people.sales.name,
        commercialMetadata: { workflowChannel: 'V2_CONFIGURATION', inquiryProcessSource: 'CREATED_BY_SALES' }, attachments: { create: [{ fileName: 'request.txt', mimeType: 'text/plain', byteSize: 2, content: Buffer.from('4x') }] },
      },
    });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: region, priority: 'NORMAL' }, people.sales);
    if (holder) await runQuotationFlowAction(row.id, { action: 'take' }, holder);
    return { id: row.id, number };
  }
  const assign = (id: string, to: RequestActor, by: RequestActor) => runQuotationFlowAction(id, { action: 'assign', targetUserId: to.id! }, by);
  /** A cable built on the line of a quotation ("Save as new cable"). */
  async function built(n: number, holder: RequestActor, region: Region = 'LOCAL') {
    const q = await quotation(region, holder);
    const line = await getPrisma()!.commercialInquiryLine.create({ data: { inquiryId: q.id, lineNumber: 1, materialNumber: null, cableDescription: 'Special 3x50 mm2', requestedLengthMeters: 1000 } });
    const save = () => buildQuotationLineCable(q.id, line.id, { materialNumber: no(n), description: 'Special 3x50 mm2', outerDiameterMm: 28, weightKgKm: 2100, attributes: { conductor: 'Copper', cores: '3', conductorSize: '50', insulation: 'PVC', sheath: 'PVC' }, bomLines: [{ rawMaterialCode: code(1), consumption: 1.4, uom: 'kg', stage: 'CONDUCTOR' }] }, holder);
    await save();
    return { ...q, lineId: line.id, save };
  }
  /** A cable of a file C2 made, uploaded on a quotation. */
  async function uploaded(n: number, holder: RequestActor, region: Region = 'LOCAL') {
    const q = await quotation(region, holder);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Cable Desc:', 'Cu / XLPE / PVC 0.6/1 kV 4x16 mm2'], ['Cable Material Number  : ', no(n)], ['Total Cable Weight:', 84], ['Cable Diameter :', 24.5], ['Component', 'Description', 'Quantity', 'Unit'], [code(2), 'Copper', 60, 'kg'], [code(3), 'XLPE', 23, 'kg'], [code(4), 'Tape', 1, 'kg']]), 'Sheet');
    const review = await reviewCableFiles(q.id, { files: [{ fileName: `${no(n)}.xlsx`, contentBase64: (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64') }] }, holder);
    await addReviewedCables(q.id, { cables: [{ ...review.cables[0], useBom: 'FILE', lengthMeters: 1000 }] }, holder);
    const batch = await getPrisma()!.cableImportBatch.findFirstOrThrow({ where: { inquiryId: q.id } });
    return { ...q, batchId: batch.id };
  }
  const entry = async (n: number, actor: RequestActor) => (await listCableImports(actor)).quotationCables!.find((c) => c.materialNumber === no(n));
  const batchFor = async (id: string, actor: RequestActor) => (await listCableImports(actor)).batches.find((b) => b.id === id)!;
  const seen = async (n: number, actor: RequestActor) => {
    const c = (await entry(n, actor))!;
    return { materialNumber: c.materialNumber, builtAt: c.builtAt, cableUpdatedAt: c.cableUpdatedAt };
  };
  const decide = async (batchId: string, actor: RequestActor) => decideCableImport(batchId, { decision: 'APPROVE' }, actor, { rematchInquiryIds: [], fingerprint: (await reviewCableImport(batchId, people.manager)).fingerprint });
  const bells = (who: RequestActor, eventCode: string) => getPrisma()!.userNotification.findMany({ where: { userAccountId: who.id!, eventCode }, orderBy: { createdAt: 'asc' } });

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    const department = await prisma.orgDepartment.upsert({ where: { code: 'TECHNICAL_OFFICE' }, create: { code: 'TECHNICAL_OFFICE', name: 'Technical Office' }, update: {} });
    for (const [key, marketRegion] of [['L', 'LOCAL'], ['E', 'EXPORT_EUROPE']] as const) await prisma.orgTeam.create({ data: { code: `SH-${key}-${stamp}`, name: `Team ${key} ${stamp}`, departmentId: department.id, marketRegion } });
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.localEng = await testPerson(stamp, 'engl', 'TECHNICAL_OFFICE_ENGINEER');
    people.europeEng = await testPerson(stamp, 'enge', 'TECHNICAL_OFFICE_ENGINEER');
    people.localHead = await sectionHead('headl');
    people.europeHead = await sectionHead('heade');
    people.lonely = await sectionHead('lonely');
    await join(`SH-L-${stamp}`, people.localHead, people.localEng);
    await join(`SH-E-${stamp}`, people.europeHead, people.europeEng);
    customerId = (await prisma.customer.create({ data: { code: `SHC-${stamp}`, name: `Owner ${stamp}` } })).id;
    await prisma.rawMaterial.create({ data: { code: code(1), description: `Test ${code(1)}`, uom: 'kg', sourceBatch: stamp, priceStatus: 'CONFIGURED', currency: 'USD' } });
  });

  after(async () => {
    await deleteTestInquiries(`INQ-${stamp}`);
    await getPrisma()!.orgTeam.deleteMany({ where: { code: { endsWith: `-${stamp}` } } });
    await disconnectPrisma();
  });

  it('assigns the quotations of the own team to its engineers, and no other', async () => {
    const mine = await quotation('LOCAL');
    const theirs = await quotation('EXPORT_EUROPE');
    const people2 = await listTechnicalOfficeEngineers(people.localHead);
    const inTeam = (who: RequestActor) => people2.find((p) => p.id === who.id)!.inMyTeam;
    assert.deepEqual([inTeam(people.localEng), inTeam(people.localHead), inTeam(people.europeEng)], [true, true, false]);
    assert.ok((await listTechnicalOfficeEngineers(people.manager)).every((p) => !('inMyTeam' in p)));

    await assert.rejects(assign(mine.id, people.europeEng, people.localHead), /Choose an engineer of your own team/);
    await assert.rejects(assign(theirs.id, people.localEng, people.localHead), /of another team: yours is Local/);
    await assert.rejects(assign(mine.id, people.localEng, people.localEng), /Only the Technical Office manager assigns/, 'an engineer without the mark');
    await assert.rejects(assign(mine.id, people.localEng, people.lonely), /An administrator has to set your team/);
    assert.equal((await assign(mine.id, people.localEng, people.localHead)).holderUserId, people.localEng.id);
    // Held by the other team, although it is of the region.
    const lent = await quotation('LOCAL');
    await assign(lent.id, people.europeEng, people.manager);
    await assert.rejects(assign(lent.id, people.localEng, people.localHead), /with an engineer of another team/);
    // The same on the screens: the action is offered only where the server takes it.
    const offered = async (id: string, who: RequestActor) => (await getQuotationFlow(id, who)).availableActions.includes('assign');
    assert.deepEqual([await offered(mine.id, people.localHead), await offered(lent.id, people.localHead), await offered(theirs.id, people.localHead), await offered(mine.id, people.lonely), await offered(theirs.id, people.manager)], [true, false, false, false, true]);
  });

  it('the list and the figures of the own team; the manager screens and another team stay closed', async () => {
    const box = await quotation('LOCAL');
    const held = await quotation('LOCAL', people.localEng);
    const theirs = await quotation('EXPORT_EUROPE');
    const list = await listTechnicalOfficeQuotations({ scope: 'team', pageSize: '100' } as never, people.localHead);
    const ids = list.rows.map((r) => r.inquiryId);
    assert.deepEqual([ids.includes(box.id), ids.includes(held.id), ids.includes(theirs.id)], [true, true, false]);
    assert.ok(list.rows.every((r) => (r as { canAssign?: boolean }).canAssign));
    await assert.rejects(listTechnicalOfficeQuotations({ scope: 'team' }, people.localEng), /Only a Section Head/);
    await assert.rejects(listTechnicalOfficeQuotations({ scope: 'team' }, people.lonely), /administrator has to set your team/);
    const figures = (await getTechnicalOfficeEngineerDashboard(people.localHead)).sectionHead!;
    assert.deepEqual([figures.teamOpen, figures.note], [list.total, null], 'the card counts what its list shows');
    assert.match((await getTechnicalOfficeEngineerDashboard(people.lonely)).sectionHead!.note!, /administrator has to set your team/);
    assert.equal((await getTechnicalOfficeEngineerDashboard(people.localEng)).sectionHead, undefined);

    const page = await getTechnicalOfficeFollowUp({ scope: 'team' }, people.localHead);
    assert.deepEqual([page.id, page.ownRegions], ['LOCAL', ['LOCAL']]);
    assert.equal((await getTechnicalOfficeFollowUp({ scope: 'engineer', id: people.localEng.id }, people.localHead)).id, people.localEng.id);
    for (const [request, why] of [[{ scope: 'office' }, /own team only/], [{ scope: 'team', id: 'EXPORT_EUROPE' }, /own team only/], [{ scope: 'engineer', id: people.europeEng.id }, /own team only/]] as const) await assert.rejects(getTechnicalOfficeFollowUp(request, people.localHead), why);
    await assert.rejects(getTechnicalOfficeFollowUp({ scope: 'team' }, people.lonely), /administrator has to set your team/);
    await assert.rejects(getTechnicalOfficeFollowUp({ scope: 'team', id: 'LOCAL' }, people.localEng), /only their own/);
    for (const closed of [() => listTechnicalOfficeAssignQueue({}, people.localHead), () => getTechnicalOfficeAssignSummary(people.localHead), () => getTechnicalOfficeManagerInsights(people.localHead)]) await assert.rejects(closed(), /Only the Technical Office manager/);
  });

  it('every door leads to the one queue, with the quotation and customer; the people who may decide it are told, and nobody else', async () => {
    const before1 = await countCablesToDecide(people.manager);
    const line = await built(1, people.localEng);
    const file = await uploaded(2, people.localEng);
    const mine = (await entry(1, people.localHead))!;
    assert.deepEqual([mine.inquiryNumber, mine.customerName, mine.lineNumber, mine.canDecide, mine.bomLines.map((b) => b.rawMaterialCode), mine.weightKgKm], [line.number, `Customer ${stamp}`, 1, true, [code(1)], 2100]);
    const batch = await batchFor(file.batchId, people.localHead);
    assert.deepEqual([batch.quotation!.inquiryNumber, batch.quotation!.customerName, batch.canDecide], [file.number, `Customer ${stamp}`, true]);
    // Another team's Section Head sees them with the reason; an engineer decides none.
    assert.deepEqual([(await entry(1, people.europeHead))!.canDecide, (await batchFor(file.batchId, people.europeHead)).canDecide], [false, false]);
    assert.match((await entry(1, people.europeHead))!.cannotDecide!, /another team/);
    assert.match((await batchFor(file.batchId, people.europeHead)).cannotDecide!, /another team/);
    assert.match((await entry(1, people.lonely))!.cannotDecide!, /administrator has to set your team/);
    assert.equal((await batchFor(file.batchId, people.localEng)).canDecide, false);
    // The counts of the manager's page and of the Section Head's box.
    assert.equal(await countCablesToDecide(people.manager), before1 + 2);
    assert.equal((await getTechnicalOfficeManagerInsights(people.manager)).attention.find((a) => a.key === 'cables')!.count, before1 + 2);
    assert.deepEqual([(await getTechnicalOfficeEngineerDashboard(people.localHead)).sectionHead!.cablesWaiting, (await getTechnicalOfficeEngineerDashboard(people.europeHead)).sectionHead!.cablesWaiting], [2, 0]);
    // The bell, once for each cable, and the mail beside it.
    for (const who of [people.manager, people.localHead]) {
      const told = (await bells(who, 'CABLE_IMPORT_PENDING')).filter((b) => [no(1), line.number, file.number].some((w) => `${b.title} ${b.message}`.includes(w)));
      assert.equal(told.length, 2, who.name!);
      assert.ok(told.every((b) => b.link === '/internal/technical-office?tab=cable-import'), 'the notice opens the queue');
      assert.ok((await getPrisma()!.emailOutbox.count({ where: { toAddress: who.email!, eventCode: 'CABLE_IMPORT_PENDING' } })) >= 2);
    }
    for (const who of [people.europeHead, people.lonely, people.localEng]) assert.equal((await bells(who, 'CABLE_IMPORT_PENDING')).length, 0, who.name!);
    // Saved again while it waits: no second notice.
    await line.save();
    assert.equal((await bells(people.manager, 'CABLE_IMPORT_PENDING')).filter((b) => b.title.includes(no(1))).length, 1);
  });

  it('decided once: another team is refused, the own Section Head adds it, and the button on the line is the same decision', async () => {
    const line = await built(3, people.localEng);
    const file = await uploaded(4, people.localEng);
    const body = await seen(3, people.manager);
    for (const who of [people.europeHead, people.lonely, people.localEng]) {
      await assert.rejects(approveQuotationLineCable(line.id, line.lineId, body, who), /another team|set your team|Only a Technical Office manager or Section Head/);
      await assert.rejects(returnQuotationLineCable(line.id, line.lineId, { ...body, reason: 'No' }, who), /another team|set your team|Only a Technical Office manager or Section Head/);
      await assert.rejects(decide(file.batchId, who), /another team|set your team|Only a Technical Office manager or Section Head/);
    }
    // The shortcut on the line shows only to who decides this cable.
    const button = async (who: RequestActor) => (await getTechnicalOfficeQuotation(line.id, who)).lines[0].newCable!.canApprove;
    assert.deepEqual([await button(people.localHead), await button(people.europeHead), await button(people.manager)], [true, false, true]);
    await approveQuotationLineCable(line.id, line.lineId, body, people.localHead);
    assert.equal(await entry(3, people.manager), undefined, 'it left the queue');
    assert.equal(await button(people.manager), false);
    await decide(file.batchId, people.localHead);
    await assert.rejects(decide(file.batchId, people.manager), /./, 'not a second time');
    assert.equal(await getPrisma()!.cableMaster.count({ where: { materialNumber: { in: [no(3), no(4)] }, approvalStatus: 'APPROVED' } }), 2);
    // The own cable too (C2 decision D4).
    const own = await built(5, people.europeHead, 'EXPORT_EUROPE');
    await approveQuotationLineCable(own.id, own.lineId, await seen(5, people.europeHead), people.europeHead);
  });

  it('returned from the queue: the engineer is told why, it waits for nobody until it is saved again, and an unseen change is refused', async () => {
    const line = await built(6, people.localEng);
    const body = await seen(6, people.manager);
    await assert.rejects(returnQuotationLineCable(line.id, line.lineId, { ...body, reason: ' ' }, people.manager), /a reason is needed/);
    await line.save();
    await assert.rejects(returnQuotationLineCable(line.id, line.lineId, { ...body, reason: 'Old' }, people.manager), /changed since you opened it/);
    await returnQuotationLineCable(line.id, line.lineId, { ...(await seen(6, people.manager)), reason: 'The sheath is wrong.' }, people.localHead);
    assert.equal(await entry(6, people.manager), undefined);
    const view = (await getTechnicalOfficeQuotation(line.id, people.localEng)).lines[0];
    assert.deepEqual([view.masterState, view.newCable!.returned!.reason], [{ state: 'RETURNED', reason: 'The sheath is wrong.' }, 'The sheath is wrong.']);
    assert.match((await bells(people.localEng, 'CABLE_IMPORT_REJECTED')).at(-1)!.message, /The sheath is wrong/);
    await assert.rejects(approveQuotationLineCable(line.id, line.lineId, body, people.manager), /was returned to the engineer/);
    const told = (await bells(people.manager, 'CABLE_IMPORT_PENDING')).length;
    await line.save();
    assert.equal((await entry(6, people.localHead))!.canDecide, true, 'saved again: it waits again');
    assert.equal((await bells(people.manager, 'CABLE_IMPORT_PENDING')).length, told + 1);
  });

  it('a later version of the quotation has the same cable: returning it is said there too, and it cannot be added from there', async () => {
    const line = await built(8, people.localEng);
    await runQuotationFlowAction(line.id, { action: 'return_to_sales', comment: 'The length is missing' }, people.localEng);
    const next = await copyInquiryToNewVersion(line.id, people.sales, { mode: 'STAFF' });
    const copy = await getPrisma()!.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: next.id } });
    const body = await seen(8, people.manager);
    await returnQuotationLineCable(line.id, line.lineId, { ...body, reason: 'The sheath is wrong.' }, people.manager);
    assert.deepEqual((await getTechnicalOfficeQuotation(next.id, people.localEng)).lines[0].masterState, { state: 'RETURNED', reason: 'The sheath is wrong.' });
    await assert.rejects(approveQuotationLineCable(next.id, copy.id, body, people.manager), /was returned to the engineer/);
  });

  it('the mark and the team are read when they are used: a Section Head taken out of the team decides nothing more', async () => {
    const line = await built(7, people.localEng);
    const body = await seen(7, people.localHead);
    await getPrisma()!.orgTeamMember.updateMany({ where: { userId: people.localHead.id! }, data: { isActive: false } });
    try {
      await assert.rejects(approveQuotationLineCable(line.id, line.lineId, body, people.localHead), /administrator has to set your team/);
      await assert.rejects(assign(line.id, people.localEng, people.localHead), /administrator has to set your team/);
    } finally {
      await getPrisma()!.orgTeamMember.updateMany({ where: { userId: people.localHead.id! }, data: { isActive: true } });
    }
  });
});
