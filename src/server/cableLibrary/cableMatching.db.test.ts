import assert from 'node:assert/strict';
import { REQUEST_FILE } from '../requestFileTestFixture';
import { after, afterEach, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import * as XLSX from 'xlsx';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { deleteTechnicalOfficeTeams, technicalOfficeTeam } from '../costingDoneTestFixture';
import { hydrateActorFromDatabase, type RequestActor } from '../auth';
import { runQuotationFlowAction } from '../quotationFlowService';
import { addInquiryAttachment } from '../commercialRepository';
import { getTechnicalOfficeQuotation } from '../quotationFlowTechnicalRepository';
import { commitIntake, previewIntake } from '../rfqIntakeService';
import { findLibraryCable } from './cableLibraryRepository';
import { searchCables, bindSearchedCable, libraryReadApprovedOnly } from './cableSearchService';
import { useCableMatchOnLine } from './technicalQuotationCableService';
import {
  acceptExactItemProposals, bindItemProposal, listItemProposals, pendingProposalJobs, proposeForAttachment, readItemListNow, refreshItemProposals,
} from './cableProposalService';
import { __setCableAiModelClientForTests, aiCableParseRequest } from './cableAiParse';
import { assertCanDownloadTemplate, decideCableImport, importTemplateWorkbook, listCableImports, uploadCableImport } from './cableImportService';
import { updateUser } from '../identityAdminRepository';
import { IMPORT_BOM_COLUMNS, IMPORT_CABLE_COLUMNS } from '../../domain/cableLibrary/cableImport';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-9 against a real database: the one matcher (candidates with separate scores), nothing bound without a click, the server working the
 * match out again at bind and at intake commit (and refusing a pending, rejected, inactive or other customer's cable), manual search,
 * the AI step being off, and the Excel import with its approval rules.
 */
describe('R13-9 cable matching and import', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `M9${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const ids: string[] = [];
  const customers: string[] = [];
  const materials: Record<string, string> = {};
  const attachmentsToDelete: string[] = [];
  let seq = 0;
  const PLACEHOLDER = 'Cu XLPE SWA PVC 0.6/1 kV 4x240 mm2';
  let customerId = '';
  let otherCustomerId = '';

  async function person(key: string, role: string, extra: Record<string, unknown> = {}): Promise<RequestActor> {
    const prisma = getPrisma()!;
    const roleRow = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.userAccount.create({
      data: { username: `${key}-${stamp}`.toLowerCase(), email: `${key}-${stamp}@test.local`.toLowerCase(), fullName: `${key} ${stamp}`, passwordHash: 'x', userType: 'internal', roles: { create: { roleId: roleRow.id } }, ...extra },
    });
    ids.push(user.id);
    return { id: user.id, name: user.fullName, email: user.email, userType: 'internal', role, roles: [role] };
  }

  async function cable(key: string, data: Record<string, unknown>) {
    const materialNumber = `${key}-${stamp}`;
    materials[key] = materialNumber;
    await getPrisma()!.cableMaster.create({
      data: {
        materialNumber, itemCode: `IC-${materialNumber}`, customerCode: `CC-${materialNumber}`, description: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 ${key} ${stamp}`,
        conductor: 'Copper', cores: '4', conductorSize: '240', voltage: '0.6/1 kV', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC', diameter: 50, weight: 9000, ...data,
      } as never,
    });
    return materialNumber;
  }

  async function quotation(opts: { customer?: string | null; take?: boolean } = {}) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: { attachments: { create: [REQUEST_FILE] }, inquiryNumber: number, customerId: `C-${stamp}`, customerName: `Customer ${stamp}`, customerMasterId: opts.customer === undefined ? customerId : opts.customer, inquiryGroupKey: number, createdBy: people.sales.name, commercialMetadata: {} },
    });
    // The Technical Office only receives a quotation that has a cable: one placeholder line (the lines the tests add come after it).
    await getPrisma()!.commercialInquiryLine.create({ data: { inquiryId: row.id, lineNumber: 1, cableDescription: PLACEHOLDER, requestedLengthMeters: 1000, configurationPayload: {} } });
    if (opts.take) await handOver(row);
    return row;
  }

  /** Sales sends the quotation to the Technical Office and an engineer takes it. */
  async function handOver(row: { id: string }) {
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'NORMAL' }, people.sales);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
  }

  /** Sales attaches an item list while the quotation is still with Sales (the proposals job runs), then hands it over. */
  async function salesList(rows: unknown[][], name: string) {
    const q = await quotation();
    const added = await addInquiryAttachment(q.id, { fileName: `${name}-${stamp}.xlsx`, contentBase64: listBase64(rows) }, people.sales);
    await Promise.allSettled([...pendingProposalJobs]);
    await handOver(q);
    return { q, added };
  }

  const refusal = async (p: Promise<unknown>) => {
    const err = await p.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string; details?: Record<string, unknown> };
  };

  /** A small Excel item list as base64. */
  const listBase64 = (rows: unknown[][]) => {
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'List');
    return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
  };

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    customerId = (await prisma.customer.create({ data: { code: `MC-${stamp}`, name: `Owner ${stamp}` } })).id;
    otherCustomerId = (await prisma.customer.create({ data: { code: `MO-${stamp}`, name: `Other ${stamp}` } })).id;
    customers.push(customerId, otherCustomerId);
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.mgr1 = await person('mgr1', 'TECHNICAL_OFFICE_MANAGER');
    people.mgr2 = await person('mgr2', 'TECHNICAL_OFFICE_MANAGER');
    people.sectionHead = await person('head', 'TECHNICAL_OFFICE_MANAGER', { isTechnicalOfficeSectionHead: true });
    people.admin = await person('admin', 'SYSTEM_ADMINISTRATOR');
    people.customer = { ...(await person('cust', 'CUSTOMER_USER').catch(() => people.sales)), userType: 'customer' };
    await cable('A', {});
    await cable('PEND', { approvalStatus: 'PENDING_TO_APPROVAL' });
    await cable('REJ', { approvalStatus: 'REJECTED' });
    await cable('INACT', { status: 'INACTIVE' });
    await cable('OTHER', { visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: otherCustomerId });
    await cable('OWN', { visibilityScope: 'CUSTOMER_ONLY', ownerCustomerId: customerId, description: `Al/XLPE/PVC 0.6/1 kV 1x95 mm2 OWN ${stamp}`, conductor: 'Aluminium', cores: '1', conductorSize: '95', armour: null });
  });

  afterEach(() => __setCableAiModelClientForTests(null));

  after(async () => {
    await Promise.allSettled([...pendingProposalJobs]);
    const prisma = getPrisma()!;
    const numbers = Object.values(materials);
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true, inquiryNumber: true } });
    const inquiryIds = inquiries.map((i) => i.id);
    await prisma.cableItemProposal.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    // Only this test's own batches (the audit rows of any other batch in the database are never touched).
    const ownBatchIds = (await prisma.cableImportBatch.findMany({ where: { uploadedByUserId: { in: ids } }, select: { id: true } })).map((b) => b.id);
    await prisma.auditEvent.deleteMany({ where: { OR: [{ entityId: { in: inquiries.map((i) => i.inquiryNumber) } }, { actorId: { in: ids } }, { entity: 'CableImportBatch', entityId: { in: ownBatchIds } }, { entityId: { in: inquiryIds } }] } }).catch(() => undefined);
    const batches = await prisma.cableImportBatch.findMany({ where: { uploadedByUserId: { in: ids } }, select: { id: true, rows: { select: { appliedMaterialNumber: true } } } });
    const imported = batches.flatMap((b) => b.rows.map((r) => r.appliedMaterialNumber)).filter((m): m is string => Boolean(m));
    await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: { in: [...numbers, ...imported] } } });
    // The upload told every active Technical Office manager of the database (the seeded ones too): those notices go with their batches.
    await prisma.userNotification.deleteMany({ where: { entityType: 'CableImportBatch', entityId: { in: batches.map((b) => b.id) } } });
    await prisma.cableImportBatch.deleteMany({ where: { id: { in: batches.map((b) => b.id) } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.technicalOfficeRequestEvent?.deleteMany?.({ where: { request: { inquiryId: { in: inquiryIds } } } }).catch(() => undefined);
    await prisma.commercialInquiryLine.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    await prisma.commercialInquiryAttachment.deleteMany({ where: { inquiryId: { in: inquiryIds } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: { in: [...numbers, ...imported] } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await prisma.customer.deleteMany({ where: { id: { in: customers } } });
    await disconnectPrisma();
  });

  describe('the server works the match out again, and refuses a cable that cannot be used', () => {
    it('Intake preview: pending, rejected, inactive and another customer\'s cable are not proposed; the customer\'s own cable is', async () => {
      const text = `4x240 Cu XLPE SWA PVC 0.6/1kV`;
      const preview = await previewIntake({ text, customerMasterId: customerId }, people.sales);
      const offered = new Set(preview.proposals[0].candidates.map((c) => c.materialNumber));
      assert.ok(offered.has(materials.A), 'the approved shared cable is offered');
      for (const k of ['PEND', 'REJ', 'INACT', 'OTHER']) assert.equal(offered.has(materials[k]), false, `${k} is not offered`);
      const own = await previewIntake({ text: `1x95 Al XLPE PVC 0.6/1kV`, customerMasterId: customerId }, people.sales);
      assert.ok(own.proposals[0].candidates.some((c) => c.materialNumber === materials.OWN));
      const without = await previewIntake({ text: `1x95 Al XLPE PVC 0.6/1kV` }, people.sales);
      assert.equal(without.proposals[0].candidates.some((c) => c.materialNumber === materials.OWN), false, 'without the customer, its own cable is not offered');
    });

    it('Intake commit: a browser-sent outcome, parsed text and percent are ignored; the server\'s own number is recorded', async () => {
      const q = await quotation();
      // Owner decision (26 Dec): Sales enters no cable line; the Technical Office does.
      assert.match((await refusal(commitIntake(q.id, { lines: [{ lineNo: 1, text: 'x', quantity: 1, uom: 'KM', materialNumber: materials.A }] }, people.sales))).message, /The Technical Office adds and changes the cables/);
      const done = await commitIntake(q.id, { lines: [{ lineNo: 1, text: '4x240 Cu XLPE SWA PVC 0.6/1kV', quantity: 2, uom: 'KM', materialNumber: materials.A, outcome: 'NEW_DESIGN', parsed: { cores: 99 }, matchPercent: 12, requestDesign: true }] }, people.admin);
      assert.equal(done.added[0].materialNumber, materials.A);
      assert.equal(done.added[0].technicalOfficeRequest, undefined, 'a design is not requested for a line that has its cable');
      assert.ok((done.added[0].matchPercent ?? 0) > 50, `the match is the server's own: ${done.added[0].matchPercent}`);
      assert.notEqual(done.added[0].matchPercent, 12);
      const line = await getPrisma()!.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: q.id, lineNumber: { gt: 1 } } });
      assert.equal(line.materialNumber, materials.A);
      assert.equal(Number(line.requestedLengthMeters), 2000);
    });

    it('Intake commit refuses a pending, rejected, inactive or other customer\'s cable, adds nothing, and names the lines', async () => {
      for (const k of ['PEND', 'REJ', 'INACT', 'OTHER']) {
        const q = await quotation();
        const err = await refusal(commitIntake(q.id, { lines: [{ lineNo: 1, text: 'ok line', quantity: 1, uom: 'KM', materialNumber: materials.A }, { lineNo: 2, text: 'bad line', quantity: 1, uom: 'KM', materialNumber: materials[k] }] }, people.admin));
        assert.match(err.message, new RegExp(materials[k]), k);
        assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } }), 1, `${k}: nothing was added, not even the good line (only the placeholder is there)`);
      }
    });

    it('"Use this" on a line: the browser\'s matchPercent is ignored and a cable that is not usable is refused', async () => {
      const q = await quotation({ take: true });
      const line = await getPrisma()!.commercialInquiryLine.findFirstOrThrow({ where: { inquiryId: q.id } });
      for (const k of ['PEND', 'REJ', 'INACT', 'OTHER']) {
        const err = await refusal(useCableMatchOnLine(q.id, line.id, { source: 'CABLE_MASTER', id: materials[k], matchPercent: 100 }, people.eng1));
        assert.ok(/not approved|rejected|not active|no longer in the library/.test(err.message), `${k}: ${err.message}`);
      }
      const ok = await useCableMatchOnLine(q.id, line.id, { source: 'CABLE_MASTER', id: materials.A, matchPercent: 3 }, people.eng1);
      assert.ok(ok);
      assert.equal((await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } })).materialNumber, materials.A);
      const found = await findLibraryCable('CABLE_MASTER', materials.PEND, { approvedCableMasterOnly: true, customerMasterIds: [customerId] });
      assert.equal(found, null, 'the library itself does not hold a pending cable for a quotation');
    });
  });

  describe('automatic proposals for an item list Sales attached', () => {
    const header = ['Item', 'Material No.', 'Description', 'Qty', 'Unit'];

    it('a 20-item Excel gives 20 proposals with up to 3 candidates and three separate scores; nothing is bound; a second run changes nothing', async () => {
      const items = Array.from({ length: 20 }, (_, i) => (i < 5 ? [String(i + 1), materials.A, `4x240 Cu XLPE SWA PVC 0.6/1kV item ${i + 1}`, '1', 'km'] : [String(i + 1), '', `4x${[95, 120, 150, 185, 240][i % 5]} Cu XLPE SWA PVC 0.6/1kV item ${i + 1}`, '2', 'km']));
      const { q, added } = await salesList([header, ...items], 'list');
      attachmentsToDelete.push(added.id);
      const before = await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } });
      const listed = await listItemProposals(q.id, people.eng1);
      assert.equal(listed.proposals.length, 20);
      for (const p of listed.proposals) {
        assert.ok(p.candidates.length <= 3);
        for (const c of p.candidates) assert.ok(typeof c.parameterScore === 'number' && typeof c.textSimilarity === 'number' && typeof c.matchPercent === 'number');
      }
      assert.ok(listed.proposals.slice(0, 5).every((p) => p.candidates[0].exactMaterialNumber && p.candidates[0].matchPercent === 100 && p.candidates[0].materialNumber === materials.A), 'the named material number comes first at 100%');
      assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } }), before, 'the job bound nothing: no line was added');
      assert.ok(listed.proposals.every((p) => p.status === 'OPEN' && !p.boundLineId));
      const again = await proposeForAttachment(q.id, added.id, people.eng1);
      assert.deepEqual([again.created, again.changed], [0, 0], 'idempotent per attachment');
      assert.equal((await listItemProposals(q.id, people.eng1)).proposals.length, 20);
    });

    it('two runs at once (the upload\'s job and Read this list) do not fail on each other and leave one proposal per item', async () => {
      const q = await quotation({ take: false });
      const added = await addInquiryAttachment(q.id, { fileName: `race-${stamp}.xlsx`, contentBase64: listBase64([header, ['1', '', '4x240 Cu XLPE SWA PVC 0.6/1kV', '1', 'km'], ['2', '', '4x95 Cu XLPE SWA PVC 0.6/1kV', '1', 'km']]) }, people.sales);
      await Promise.all([proposeForAttachment(q.id, added.id, people.eng1), proposeForAttachment(q.id, added.id, people.eng1), ...pendingProposalJobs]);
      assert.equal(await getPrisma()!.cableItemProposal.count({ where: { attachmentId: added.id } }), 2);
    });

    it('a Technical Office file is not an item list job (only Sales\' attachments start it); a scanned or empty PDF gives a plain message', async () => {
      const q = await quotation({ take: true });
      const added = await addInquiryAttachment(q.id, { fileName: `tolist-${stamp}.xlsx`, contentBase64: listBase64([header, ['1', '', '4x240 Cu XLPE SWA PVC 0.6/1kV', '1', 'km']]) }, people.eng1);
      await Promise.allSettled([...pendingProposalJobs]);
      assert.equal((await listItemProposals(q.id, people.eng1)).proposals.length, 0, 'not started by a Technical Office upload');
      const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF');
      const scanned = await addInquiryAttachment(q.id, { fileName: `scan-${stamp}.pdf`, mimeType: 'application/pdf', contentBase64: pdf.toString('base64') }, people.eng1);
      const run = await readItemListNow(q.id, scanned.id, people.eng1);
      assert.equal(run.items, 0);
      assert.ok(run.warnings.some((w) => /no cable text was found|could not be read/.test(w)), run.warnings.join(' | '));
      assert.ok(added.id);
    });

    it('Use this binds one item after the server looks the cable up and works the match out; a stale or unusable cable is refused; the item cannot be used twice', async () => {
      const { q, added } = await salesList([header, ['1', '', '4x240 Cu XLPE SWA PVC 0.6/1kV', '', ''], ['2', '', '4x240 Cu XLPE SWA PVC 0.6/1kV', '2', 'km']], 'use');
      const { proposals } = await listItemProposals(q.id, people.eng1);
      const [noQty, withQty] = proposals;
      assert.match((await refusal(bindItemProposal(q.id, noQty.id, { source: 'CABLE_MASTER', id: materials.A }, people.eng1))).message, /Enter the length/);
      // a hand-made request naming a cable that is not usable
      const bad = await refusal(bindItemProposal(q.id, withQty.id, { source: 'CABLE_MASTER', id: materials.PEND }, people.eng1));
      assert.match(bad.message, /not approved|no longer/);
      assert.equal((await getPrisma()!.cableItemProposal.findUniqueOrThrow({ where: { id: withQty.id } })).status, 'OPEN', 'a refused bind leaves the item open');
      assert.match((await refusal(bindItemProposal(q.id, withQty.id, { source: 'CABLE_MASTER', id: materials.A }, people.sales))).message, /Technical Office|engineer|permission|not allowed|Only/i);
      await bindItemProposal(q.id, withQty.id, { source: 'CABLE_MASTER', id: materials.A, matchPercent: 1 }, people.eng1);
      const lines = await getPrisma()!.commercialInquiryLine.findMany({ where: { inquiryId: q.id } });
      const added1 = lines.filter((l) => l.lineNumber > 1);
      assert.equal(added1.length, 1, 'one line was added after the placeholder');
      assert.equal(added1[0].materialNumber, materials.A);
      assert.equal(Number(added1[0].requestedLengthMeters), 2000);
      assert.match((await refusal(bindItemProposal(q.id, withQty.id, { source: 'CABLE_MASTER', id: materials.A }, people.eng1))).message, /already has its cable/);
      assert.ok(added.id);
    });

    it('a quantity with no unit is never read as kilometres: the item cannot be bound, nor accepted with the others, until a length is typed', async () => {
      const { q } = await salesList([header, ['1', materials.A, '4x240 Cu XLPE SWA PVC 0.6/1kV', '500', '']], 'nounit');
      const [item] = (await listItemProposals(q.id, people.eng1)).proposals;
      assert.deepEqual([item.quantity, item.uom], [500, null], 'the list gave 500 and no unit');
      const bind = (body: Record<string, unknown>) => bindItemProposal(q.id, item.id, { source: 'CABLE_MASTER', id: materials.A, ...body }, people.eng1);
      assert.match((await refusal(bind({}))).message, /no unit \(km or m\)/);
      const taken = await acceptExactItemProposals(q.id, people.eng1);
      assert.equal(taken.accepted, 0, 'Accept all does not take it');
      assert.ok(taken.skipped.some((x) => x.itemNo === 1 && /no unit/.test(x.reason)), JSON.stringify(taken.skipped));
      assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } }), 1, 'nothing was added (only the placeholder)');
      await bind({ lengthMeters: 500 });
      const added = (await getPrisma()!.commercialInquiryLine.findMany({ where: { inquiryId: q.id } })).filter((l) => l.lineNumber > 1);
      assert.equal(Number(added[0].requestedLengthMeters), 500, 'the typed length, not 500 km');
    });

    it('"Accept all exact material-number matches" takes only the items whose file names a material number; CLOSE candidates and conflicts stay open', async () => {
      const { q } = await salesList([header, ['1', materials.A, '4x240 Cu XLPE SWA PVC 0.6/1kV', '1', 'km'], ['2', '', '4x240 Cu XLPE SWA LSHF 0.6/1kV', '1', 'km'], ['3', materials.A, '4x95 Cu XLPE SWA PVC 0.6/1kV', '1', 'km'], ['4', materials.OWN, '1x95 Al XLPE PVC 0.6/1kV', '1', 'km']], 'exact');
      const outcome = await acceptExactItemProposals(q.id, people.eng1);
      assert.equal(outcome.accepted, 2, JSON.stringify(outcome.skipped));
      const after = await listItemProposals(q.id, people.eng1);
      assert.deepEqual(after.proposals.map((p) => p.status), ['BOUND', 'OPEN', 'OPEN', 'BOUND']);
      assert.ok(outcome.skipped.some((s) => s.itemNo === 3 && /states something else/.test(s.reason)), 'the conflict is reported');
      assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } }), 3, 'the placeholder and the two bound items; item 2 (CLOSE) and item 3 (conflict) added nothing');
      assert.match((await refusal(acceptExactItemProposals(q.id, people.sales))).message, /Technical Office|engineer|Only/i);
    });

    it('a rematch after the library changes marks the items whose proposals changed', async () => {
      const { q } = await salesList([header, ['1', '', '2x6 Cu PVC 0.6/1kV', '1', 'km']], 'rem');
      assert.equal((await listItemProposals(q.id, people.eng1)).proposals[0].changedAt, null);
      await cable('NEW26', { description: `Cu/PVC/PVC 0.6/1 kV 2x6 mm2 ${stamp}`, cores: '2', conductorSize: '6', armour: null, insulation: 'PVC' });
      const refreshed = await refreshItemProposals(q.id, people.eng1);
      assert.ok(refreshed.changed >= 1);
      const item = refreshed.proposals[0];
      assert.ok(item.changedAt && /first was/.test(item.changeNote ?? ''));
      assert.equal(item.candidates[0].materialNumber, materials.NEW26);
    });

    it('item list actions follow the engineer rule: the holding engineer reads and rematches; another engineer and Sales do not', async () => {
      const { q, added } = await salesList([header, ['1', '', '2x6 Cu PVC 0.6/1kV', '1', 'km']], 'guard');
      const before = await getPrisma()!.cableItemProposal.count({ where: { inquiryId: q.id } });
      for (const who of ['eng2', 'sales'] as const) {
        assert.ok(await refusal(readItemListNow(q.id, added.id, people[who])), `${who}: Read this list is refused`);
        assert.ok(await refusal(refreshItemProposals(q.id, people[who])), `${who}: Rematch is refused`);
      }
      assert.equal(await getPrisma()!.cableItemProposal.count({ where: { inquiryId: q.id } }), before, 'nothing was written');
      assert.equal((await readItemListNow(q.id, added.id, people.eng1)).items, 1, 'the holding engineer reads the list');
    });
  });

  describe('manual search', () => {
    it('finds by material number, item code, customer code and parameters, paged, active and in scope only', async () => {
      const q = await quotation();
      const bySearch = async (query: Record<string, unknown>) => searchCables({ inquiryId: q.id, ...query }, people.eng1, [customerId], true);
      assert.equal((await bySearch({ q: materials.A })).hits[0].materialNumber, materials.A);
      assert.equal((await bySearch({ q: `IC-${materials.A}` })).hits[0].materialNumber, materials.A, 'by item code');
      assert.equal((await bySearch({ q: `CC-${materials.A}` })).hits[0].materialNumber, materials.A, 'by customer code');
      const params = await bySearch({ q: stamp, conductor: 'CU', cores: '4', sizeMm2: '240' });
      const found = params.hits.map((h) => h.materialNumber);
      assert.ok(found.includes(materials.A));
      assert.ok(params.hits.every((h) => h.parameterScore === 100), 'every hit meets every typed parameter');
      for (const k of ['PEND', 'REJ', 'INACT', 'OTHER']) assert.equal(found.includes(materials[k]), false, `${k} is not in the search`);
      assert.equal(found.includes(materials.OWN), false, 'the Al 1x95 cable does not meet the typed parameters');
      const own = await bySearch({ q: materials.OWN });
      assert.equal(own.hits[0]?.materialNumber, materials.OWN, 'the quotation customer\'s own cable is in scope');
      const paged = await bySearch({ q: stamp, page: 1, pageSize: 5 });
      assert.equal(paged.pageSize, 5);
      assert.ok(paged.hits.length <= 5 && paged.total >= paged.hits.length);
      assert.match((await refusal(searchCables({ q: 'x' }, people.sales, [], true))).message, /Technical Office/);
    });

    it('manual search for a quotation offers approved cables', async () => {
      const q = await quotation({ take: true });
      for (const query of [{ inquiryId: q.id }, { inquiryId: q.id, forQuotationLine: 'false' }, { inquiryId: q.id, forQuotationLine: false }, { forQuotationLine: 'true' }]) {
        assert.equal(libraryReadApprovedOnly(query), true, JSON.stringify(query));
      }
      assert.equal(libraryReadApprovedOnly({}), false, 'a read with no quotation and no flag (the VIP build page) is unchanged');
      // The route passes that decision on.
      const asked = { inquiryId: q.id, forQuotationLine: 'false', q: stamp };
      const found = (await searchCables(asked, people.eng1, [customerId], libraryReadApprovedOnly(asked))).hits.map((h) => h.materialNumber);
      for (const k of ['PEND', 'REJ']) assert.equal(found.includes(materials[k]), false, `${k} is not offered`);
    });

    it('Bind adds the line only on a click, by the engineer holding the quotation, after the server looks the cable up again', async () => {
      const q = await quotation({ take: true });
      const before = await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } });
      await searchCables({ inquiryId: q.id, q: materials.A }, people.eng1, [customerId], true);
      assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } }), before, 'searching binds nothing');
      assert.match((await refusal(bindSearchedCable(q.id, { materialNumber: materials.A, lengthMeters: 500 }, people.eng2))).message, /holds|engineer|Only|taken|owner/i);
      assert.match((await refusal(bindSearchedCable(q.id, { materialNumber: materials.PEND, lengthMeters: 500 }, people.eng1))).message, /not approved|no longer/);
      assert.match((await refusal(bindSearchedCable(q.id, { materialNumber: materials.A }, people.eng1))).message, /length/);
      await bindSearchedCable(q.id, { materialNumber: materials.A, lengthMeters: 500, criteria: { cores: '4', sizeMm2: '240' } }, people.eng1);
      assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } }), before + 1);
      assert.equal((await getTechnicalOfficeQuotation(q.id, people.eng1)).lines.length, before + 1);
    });
  });

  describe('the AI step', () => {
    it('is off by default: no outbound call is made, even for an item the parser cannot read', async () => {
      let calls = 0;
      __setCableAiModelClientForTests({ models: { generateContent: async () => ((calls += 1), { text: '{}' }) } });
      const { q } = await salesList([['Item', 'Description', 'Qty', 'Unit'], ['1', 'armoured power cable 0.6/1 kV for the pump house', '1', 'km']], 'ai-off');
      assert.equal((await listItemProposals(q.id, people.eng1)).proposals.length, 1);
      assert.equal(calls, 0);
    });

    it('when on (mocked), it sends only the description text, its answer only adds parameters, and it binds nothing', async () => {
      const sent: unknown[] = [];
      __setCableAiModelClientForTests({ models: { generateContent: async (args) => (sent.push(args), { text: '{"conductor":"CU","cores":4,"sizeMm2":240,"voltage":"0.6/1","insulation":"XLPE","armour":"SWA","sheath":"PVC"}' }) } });
      process.env.ENABLE_AI_CABLE_PARSE = 'true';
      try {
        const description = 'heavy duty armoured power cable 0.6/1 kV for the pump house';
        const { q } = await salesList([['Item', 'Description', 'Qty', 'Unit'], ['1', description, '1', 'km'], ['2', '4x240 Cu XLPE SWA PVC 0.6/1kV', '1', 'km']], 'ai-on');
        assert.equal(sent.length, 1, 'only the item the text parser could not read is sent');
        assert.deepEqual(sent[0], aiCableParseRequest(description), 'exactly the description is sent, with the fixed instruction');
        const payload = JSON.stringify(sent[0]);
        for (const secret of [q.inquiryNumber, `Customer ${stamp}`, customerId, 'price', stamp]) assert.equal(payload.includes(secret), false, `${secret} is not sent`);
        const { proposals } = await listItemProposals(q.id, people.eng1);
        assert.equal(proposals[0].candidates[0]?.materialNumber, materials.A, 'the parameters it read were matched like any others');
        assert.equal(proposals[0].candidates[0].exactMaterialNumber, false);
        assert.equal(await getPrisma()!.commercialInquiryLine.count({ where: { inquiryId: q.id } }), 1, 'it bound nothing (only the placeholder line is there)');
      } finally {
        delete process.env.ENABLE_AI_CABLE_PARSE;
      }
    });
  });

  describe('the Excel import with approval', () => {
    const cableSheet = (rows: string[][], drop: string[] = []) => {
      const cols = IMPORT_CABLE_COLUMNS.filter((c) => !drop.includes(c));
      return [cols as unknown as string[], ...rows.map((r) => cols.map((c) => r[IMPORT_CABLE_COLUMNS.indexOf(c)] ?? ''))];
    };
    const row = (mat: string, over: Record<string, string> = {}) => {
      const v: Record<string, string> = { 'Material No.': mat, 'C2 No.': `C2-${mat}`, Designation: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x16 mm2 ${stamp}`, Family: 'Power', Voltage: '0.6/1', Conductor: 'Cu', 'Size mm2': '16', Cores: '4', Insulation: 'XLPE', Screen: '', Armour: 'SWA', Sheath: 'PVC', 'Outer Diameter mm': '24', 'Weight kg/km': '1200', Standard: 'IEC 60502-1', ...over };
      return IMPORT_CABLE_COLUMNS.map((c) => v[c] ?? '');
    };
    const workbook = (cables: string[][], bom?: string[][], drop: string[] = []) => {
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cableSheet(cables, drop)), 'Cables');
      if (bom) XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([[...IMPORT_BOM_COLUMNS], ...bom]), 'BOM');
      return (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64');
    };
    let n = 0;
    /** The decision with the rematch limited to the quotations of this test (the rematch of a real database is never touched). */
    const decide = (batchId: string, body: { decision?: unknown; reason?: unknown; rowIds?: unknown }, actor: RequestActor, rematchInquiryIds: string[] = []) => decideCableImport(batchId, body, actor, { rematchInquiryIds });
    const upload = (cables: string[][], actor = people.eng1, bom?: string[][], drop: string[] = []) => uploadCableImport({ fileName: `import-${stamp}-${(n += 1)}.xlsx`, contentBase64: workbook(cables, bom, drop) }, actor);

    it('the template downloads for the Technical Office with every column, and nobody else', () => {
      const wb = XLSX.read(importTemplateWorkbook(), { type: 'buffer' });
      assert.deepEqual(wb.SheetNames, ['Cables', 'BOM', 'Drums', 'Cable drums']);
      const header = XLSX.utils.sheet_to_json<string[]>(wb.Sheets.Cables, { header: 1 })[0];
      assert.deepEqual(header, [...IMPORT_CABLE_COLUMNS]);
      assert.doesNotThrow(() => assertCanDownloadTemplate(people.eng1));
      for (const k of ['sales', 'customer']) assert.throws(() => assertCanDownloadTemplate(people[k]), /Technical Office|Sign in/);
    });

    it('an upload is staged as PENDING_APPROVAL: no cable exists, it is not in the library or the search; every other TO manager is told', async () => {
      const mat = `IMP1-${stamp}`;
      const done = await upload([row(mat)]);
      assert.equal(done.rows, 1);
      assert.equal(done.managersNotified >= 3, true, 'mgr1, mgr2 and the section head are told');
      const prisma = getPrisma()!;
      assert.equal(await prisma.cableMaster.count({ where: { materialNumber: mat } }), 0, 'not a cable yet');
      const staged = await prisma.cableImportRow.findFirstOrThrow({ where: { materialNumber: mat } });
      assert.equal(staged.status, 'PENDING_APPROVAL');
      assert.equal((await searchCables({ q: mat }, people.eng1, [], true)).hits.length, 0, 'not in the search');
      assert.equal(await findLibraryCable('CABLE_MASTER', mat, { approvedCableMasterOnly: true, customerMasterIds: [] }), null);
      for (const m of [people.mgr1, people.mgr2, people.sectionHead]) {
        assert.equal(await prisma.userNotification.count({ where: { userAccountId: m.id, eventCode: 'CABLE_IMPORT_PENDING', entityId: done.batchId } }), 1, `${m.name} is told`);
      }
      assert.equal(await prisma.userNotification.count({ where: { userAccountId: people.eng1.id, eventCode: 'CABLE_IMPORT_PENDING' } }), 0, 'the uploader is not asked to approve their own file');
    });

    it('a workbook missing a column is refused by its name; so are an empty Material No., a duplicate, an unknown raw material and a missing sheet', async () => {
      assert.match((await refusal(upload([row(`IMPX-${stamp}`)], people.eng1, undefined, ['Armour', 'Standard']))).message, /missing the columns: Armour, Standard/);
      assert.match((await refusal(upload([row('', {})]))).message, /Material No. is empty/);
      assert.match((await refusal(upload([row(`D-${stamp}`), row(`D-${stamp}`)]))).message, /already on row 2/);
      assert.match((await refusal(upload([row(`B-${stamp}`)], people.eng1, [[`B-${stamp}`, 'NO-SUCH-RAW-MATERIAL', '1', 'kg', 'INSULATION']]))).message, /not in the raw material master/);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['x']]), 'Other');
      assert.match((await refusal(uploadCableImport({ fileName: 'x.xlsx', contentBase64: (XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer).toString('base64') }, people.eng1))).message, /no "Cables" sheet/);
      assert.equal(await getPrisma()!.cableImportBatch.count({ where: { fileName: { contains: `${stamp}` }, uploadedByUserId: people.eng1.id, rowCount: 0 } }), 0);
    });

    it('Sales, customers and Admin (by role alone) cannot upload; a TO engineer and a TO manager can', async () => {
      for (const k of ['sales', 'admin']) assert.match((await refusal(upload([row(`NU-${k}-${stamp}`)], people[k]))).message, /Only Technical Office/, k);
      assert.match((await refusal(upload([row(`NU-c-${stamp}`)], { ...people.sales, userType: 'customer' }))).message, /Technical Office|Sign in/);
      assert.ok((await upload([row(`UPM-${stamp}`)], people.mgr1)).batchId);
    });

    it('approval: any TO manager (a Section Head, or one without the label) approves another user\'s batch; the label gives nothing extra', async () => {
      const a = `AP1-${stamp}`;
      const b = `AP2-${stamp}`;
      const up1 = await upload([row(a)]);
      const up2 = await upload([row(b)], people.mgr1);
      const first = await decide(up1.batchId, { decision: 'APPROVE' }, people.sectionHead);
      assert.deepEqual(first.createdCables, [a]);
      const second = await decide(up2.batchId, { decision: 'APPROVE' }, people.mgr2);
      assert.deepEqual(second.createdCables, [b]);
      const prisma = getPrisma()!;
      for (const mat of [a, b]) {
        const created = await prisma.cableMaster.findUniqueOrThrow({ where: { materialNumber: mat } });
        assert.equal(created.approvalStatus, 'APPROVED');
        assert.equal(created.status, 'ACTIVE');
        materials[`imp-${mat}`] = mat;
      }
      assert.equal((await searchCables({ q: a }, people.eng1, [], true)).hits[0]?.materialNumber, a, 'an approved cable is usable now');
      assert.equal((await prisma.cableImportBatch.findUniqueOrThrow({ where: { id: up1.batchId } })).status, 'APPROVED');
      assert.equal(await prisma.auditEvent.count({ where: { entity: 'CableImportBatch', entityId: up1.batchId, action: 'CABLE_IMPORT_APPROVED', actorId: people.sectionHead.id } }), 1, 'who, when, batch and outcome are recorded');
      assert.equal(await prisma.userNotification.count({ where: { userAccountId: people.eng1.id, eventCode: 'CABLE_IMPORT_APPROVED', entityId: up1.batchId } }), 1, 'the uploader is told');
    });

    it('a manager approves their own upload; a TO engineer, Admin, Sales and a customer are refused; a second decision is refused', async () => {
      const own = await upload([row(`SELF-${stamp}`)], people.mgr1);
      assert.equal((await decide(own.batchId, { decision: 'APPROVE' }, people.mgr1)).approved, 1);
      materials.self = `SELF-${stamp}`;
      const batch = await upload([row(`NOAP-${stamp}`)]);
      for (const k of ['eng2', 'admin', 'sales']) assert.match((await refusal(decide(batch.batchId, { decision: 'APPROVE' }, people[k]))).message, /Only a Technical Office manager/, k);
      assert.match((await refusal(decide(batch.batchId, { decision: 'APPROVE' }, { ...people.sales, userType: 'customer' }))).message, /Only a Technical Office manager|Technical Office/);
      assert.equal(await getPrisma()!.cableMaster.count({ where: { materialNumber: `NOAP-${stamp}` } }), 0, 'nothing was created by any refused attempt');
      await decide(batch.batchId, { decision: 'APPROVE' }, people.mgr2);
      materials.noap = `NOAP-${stamp}`;
      assert.match((await refusal(decide(batch.batchId, { decision: 'APPROVE' }, people.mgr1))).message, /Nothing in this import is waiting/);
    });

    it('rejection needs a reason (English, 500 characters at most); a reject with a reason creates nothing and tells the uploader', async () => {
      const batch = await upload([row(`REJ1-${stamp}`)]);
      assert.match((await refusal(decide(batch.batchId, { decision: 'REJECT' }, people.mgr1))).message, /reason is needed/);
      assert.match((await refusal(decide(batch.batchId, { decision: 'REJECT', reason: '   ' }, people.mgr1))).message, /reason is needed/);
      assert.match((await refusal(decide(batch.batchId, { decision: 'REJECT', reason: 'x'.repeat(501) }, people.mgr1))).message, /at most 500/);
      assert.match((await refusal(decide(batch.batchId, { decision: 'REJECT', reason: 'هذا غير صحيح' }, people.mgr1))).message, /English/i);
      const done = await decide(batch.batchId, { decision: 'REJECT', reason: 'The designation does not match the C2 record.' }, people.mgr1);
      assert.equal(done.status, 'REJECTED');
      assert.equal(await getPrisma()!.cableMaster.count({ where: { materialNumber: `REJ1-${stamp}` } }), 0);
      const row0 = await getPrisma()!.cableImportRow.findFirstOrThrow({ where: { batchId: batch.batchId } });
      assert.deepEqual([row0.status, row0.decisionReason, row0.decidedByUserId], ['REJECTED', 'The designation does not match the C2 record.', people.mgr1.id]);
      assert.equal(await getPrisma()!.userNotification.count({ where: { userAccountId: people.eng1.id, eventCode: 'CABLE_IMPORT_REJECTED', entityId: batch.batchId } }), 1);
    });

    it('a raw material repeated in the same stage of one cable is refused at upload (approval could never succeed), and the queue links to the Cable import tab', async () => {
      const prisma = getPrisma()!;
      const rm = `RMD-${stamp}`;
      await prisma.rawMaterial.create({ data: { code: rm, description: `Test raw material ${rm}`, uom: 'kg' } });
      try {
        const mat = `DUP-${stamp}`;
        const err = await refusal(upload([row(mat)], people.eng1, [[mat, rm, '1', 'kg', 'SHEATH'], [mat, rm, '2', 'kg', 'SHEATH']]));
        assert.match(err.message, /is repeated for/);
        assert.equal(await prisma.cableImportBatch.count({ where: { fileName: { contains: `import-${stamp}-${n}.xlsx` } } }), 0, 'nothing was staged');
        const ok = await upload([row(mat)], people.eng1, [[mat, rm, '1', 'kg', 'SHEATH'], [mat, rm, '2', 'kg', 'INSULATION']]);
        const note = await prisma.userNotification.findFirst({ where: { entityType: 'CableImportBatch', entityId: ok.batchId } });
        assert.equal(note?.link, '/internal/technical-office?tab=cable-import', 'the notice opens the Cable import tab');
      } finally {
        await prisma.rawMaterial.deleteMany({ where: { code: rm } });
      }
    });

    it('the approver sees the BOM changes of an existing cable line by line (a line added, dropped or changed); the same BOM shows none', async () => {
      const prisma = getPrisma()!;
      const rm1 = `RMX1-${stamp}`;
      const rm2 = `RMX2-${stamp}`;
      const rm3 = `RMX3-${stamp}`;
      for (const code of [rm1, rm2, rm3]) await prisma.rawMaterial.create({ data: { code, description: `Test raw material ${code}`, uom: 'kg' } });
      try {
        await prisma.cableBomLine.createMany({ data: [
          { cableMaterialNumber: materials.A, rawMaterialCode: rm1, consumption: 2, uom: 'kg', processStage: 'INSULATION', bomVersion: 1 },
          { cableMaterialNumber: materials.A, rawMaterialCode: rm2, consumption: 1, uom: 'kg', processStage: 'SHEATH', bomVersion: 1 },
        ] });
        const same = await upload([row(materials.A)], people.eng1, [[materials.A, rm1, '2', 'kg', 'INSULATION'], [materials.A, rm2, '1', 'kg', 'SHEATH']]);
        const noChange = (await prisma.cableImportRow.findFirstOrThrow({ where: { batchId: same.batchId } })).proposedChange as Record<string, unknown> | null;
        assert.deepEqual(Object.keys(noChange ?? {}).filter((k) => k.startsWith('BOM ')), [], 'the same BOM lists nothing');
        const changed = await upload([row(materials.A)], people.eng1, [[materials.A, rm1, '2.5', 'kg', 'INSULATION'], [materials.A, rm3, '0.4', 'kg', 'SHEATH']]);
        const diff = (await prisma.cableImportRow.findFirstOrThrow({ where: { batchId: changed.batchId } })).proposedChange as Record<string, { from: string; to: string }>;
        assert.deepEqual(diff[`BOM ${rm1} (insulation)`], { from: '2 kg', to: '2.5 kg' }, 'a changed quantity');
        assert.deepEqual(diff[`BOM ${rm3} (sheath)`], { from: '—', to: '0.4 kg' }, 'a line the file adds');
        assert.deepEqual(diff[`BOM ${rm2} (sheath)`], { from: '1 kg', to: 'removed' }, 'a line the file drops');
        const listed = (await listCableImports(people.mgr1)).batches.find((b) => b.id === changed.batchId)!.rows[0];
        assert.ok(Object.keys(listed.proposedChange ?? {}).some((k) => k.startsWith('BOM ')), 'the approver\'s list carries the BOM differences');
      } finally {
        await prisma.cableBomLine.deleteMany({ where: { cableMaterialNumber: materials.A, rawMaterialCode: { in: [rm1, rm2, rm3] } } });
        await prisma.rawMaterial.deleteMany({ where: { code: { in: [rm1, rm2, rm3] } } });
      }
    });

    it('a change to an EXISTING material is staged with the change, and approving it writes the NEXT VERSION of that cable (R13-10A): version 1 keeps the old design', async () => {
      const target = await cable('CHG', { sheath: 'PVC' });
      const before = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: target } });
      const batch = await upload([row(target, { Designation: `Changed designation ${stamp}`, Sheath: 'LSHF' })]);
      const staged = await getPrisma()!.cableImportRow.findFirstOrThrow({ where: { batchId: batch.batchId } });
      assert.equal(staged.existingMaterial, true);
      const change = staged.proposedChange as Record<string, { from: string; to: string }>;
      assert.deepEqual(change.sheath, { from: 'PVC', to: 'LSHF' });
      assert.equal(change.description.to, `Changed designation ${stamp}`);
      // while it waits, the existing cable is untouched
      assert.equal((await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: target } })).description, before.description);
      const done = await decide(batch.batchId, { decision: 'APPROVE' }, people.mgr2);
      assert.deepEqual([done.createdCables, done.notApplied, done.versioned.map((v) => [v.materialNumber, v.versionNo])], [[], [], [[target, 2]]]);
      const after = await getPrisma()!.cableMaster.findUniqueOrThrow({ where: { materialNumber: target } });
      assert.deepEqual([after.description, after.sheath], [`Changed designation ${stamp}`, 'LSHF'], 'the cable holds the current values');
      const versions = await getPrisma()!.cableVersion.findMany({ where: { cableMaterialNumber: target }, orderBy: { versionNo: 'asc' } });
      assert.deepEqual(versions.map((v) => [v.versionNo, (v.snapshot as Record<string, unknown>).sheath, v.validTo !== null]), [[1, 'PVC', true], [2, 'LSHF', false]], 'nothing was overwritten: version 1 still shows PVC');
      assert.equal(versions[1].createdBy, people.mgr2.name);
      assert.equal(versions[1].sourceBatch, `CABLE_IMPORT:${batch.batchId}`);
      const final = await getPrisma()!.cableImportRow.findFirstOrThrow({ where: { batchId: batch.batchId } });
      assert.equal(final.status, 'APPROVED_APPLIED');
      const queue = await listCableImports(people.eng1);
      assert.equal(queue.notAppliedChanges.some((r) => r.materialNumber === target), false, 'nothing is left waiting');
    });

    it('the queue says who may decide: not on your own upload, not for engineers; rows can be decided one by one', async () => {
      const batch = await upload([row(`Q1-${stamp}`), row(`Q2-${stamp}`)], people.eng2);
      const asMgr = (await listCableImports(people.mgr1)).batches.find((b) => b.id === batch.batchId)!;
      assert.equal(asMgr.canDecide, true);
      const asEng = (await listCableImports(people.eng2)).batches.find((b) => b.id === batch.batchId)!;
      assert.equal(asEng.canDecide, false);
      assert.equal(asEng.uploadedByYou, true);
      const asAdmin = await refusal(listCableImports(people.admin));
      assert.match(asAdmin.message, /Technical Office/);
      const [r1, r2] = asMgr.rows;
      const one = await decide(batch.batchId, { decision: 'APPROVE', rowIds: [r1.id] }, people.mgr1);
      assert.equal(one.status, 'PENDING_APPROVAL', 'one row is still waiting');
      assert.deepEqual(one.createdCables, [r1.materialNumber]);
      const two = await decide(batch.batchId, { decision: 'REJECT', reason: 'Duplicate of an older record.', rowIds: [r2.id] }, people.mgr1);
      assert.equal(two.status, 'APPROVED');
      materials.q1 = r1.materialNumber;
      const own = (await listCableImports(people.mgr1)).batches.find((b) => b.id === batch.batchId)!;
      assert.equal(own.canDecide, false, 'nothing left to decide');
    });

    it('an approved import with new cables rematches the open proposals and marks what changed', async () => {
      const { q } = await salesList([['Item', 'Description', 'Qty', 'Unit'], ['1', '4x35 Cu XLPE SWA PVC 0.6/1kV IEC 60502-1', '1', 'km']], 'after');
      const mat = `AFT-${stamp}`;
      const up = await upload([row(mat, { 'Size mm2': '35', Designation: `Cu/XLPE/SWA/PVC 0.6/1 kV 4x35 mm2 ${stamp}` })]);
      await decide(up.batchId, { decision: 'APPROVE' }, people.mgr1, [q.id]);
      materials.aft = mat;
      // The approval has answered; the rematch is a job that runs after it (it is not done yet, and nothing was marked yet).
      assert.ok(pendingProposalJobs.size > 0, 'the rematch is scheduled, not run inside the approval');
      assert.equal((await listItemProposals(q.id, people.eng1)).proposals[0].changedAt, null, 'the approval answered before the rematch ran');
      await Promise.allSettled([...pendingProposalJobs]);
      const item = (await listItemProposals(q.id, people.eng1)).proposals[0];
      assert.equal(item.candidates[0].materialNumber, mat);
      assert.ok(item.changedAt, 'highlighted as changed');
    });

    it('role codes of a signed-in user come from active roles', async () => {
      const prisma = getPrisma()!;
      const dead = await prisma.role.create({ data: { code: `TO_MANAGER_OFF_${stamp}`.toUpperCase(), name: `Off ${stamp}`, isActive: false } as never });
      const who = await person('rolesoff', 'TECHNICAL_OFFICE_ENGINEER');
      await prisma.userRole.create({ data: { userId: who.id!, roleId: dead.id } });
      const session = await prisma.userSession.create({ data: { userId: who.id!, refreshTokenHash: `${stamp}-roles-off`, expiresAt: new Date(Date.now() + 3600_000) } });
      try {
        const seen = await hydrateActorFromDatabase({ id: who.id!, userType: 'internal', sessionId: session.id } as RequestActor);
        assert.ok(seen.roles?.includes('TECHNICAL_OFFICE_ENGINEER'), 'the active role counts');
        assert.equal(seen.roles?.includes(dead.code), false, 'an inactive role is not among the roles');
        // The decision gate reads the role codes.
        const live = await prisma.role.findUniqueOrThrow({ where: { code: 'TECHNICAL_OFFICE_MANAGER' } });
        await prisma.userRole.create({ data: { userId: who.id!, roleId: live.id } });
        const withManager = await hydrateActorFromDatabase({ id: who.id!, userType: 'internal', sessionId: session.id } as RequestActor);
        assert.ok(withManager.roles?.includes('TECHNICAL_OFFICE_MANAGER'), 'the active manager role counts');
        await prisma.userRole.delete({ where: { userId_roleId: { userId: who.id!, roleId: live.id } } });
        await prisma.userRole.deleteMany({ where: { userId: who.id!, roleId: dead.id } });
        await prisma.userRole.create({ data: { userId: who.id!, roleId: dead.id } });
        const batch = await upload([row(`ROFF-${stamp}`)]);
        assert.ok((await refusal(decide(batch.batchId, { decision: 'APPROVE' }, seen))).message, 'the decision is refused');
      } finally {
        await prisma.userSession.deleteMany({ where: { userId: who.id! } });
        await prisma.userRole.deleteMany({ where: { userId: who.id!, roleId: dead.id } });
        await prisma.role.deleteMany({ where: { id: dead.id } });
      }
    });

    it('the Section Head label is set by Admin only, audited; on an engineer it allows adding cables to the master', async () => {
      const target = await person('lbl', 'TECHNICAL_OFFICE_ENGINEER');
      await assert.rejects(() => updateUser(target.id!, { isTechnicalOfficeSectionHead: true }, people.mgr1), /permission|not allowed|Forbidden|ADMIN/i);
      await assert.rejects(() => updateUser(target.id!, { isTechnicalOfficeSectionHead: true }, people.sectionHead), /permission|not allowed|Forbidden|ADMIN/i);
      const adminActor = { ...people.admin, permissionCodes: ['ADMIN:USER:UPDATE'], permissions: { admin: true } } as RequestActor;
      await updateUser(target.id!, { isTechnicalOfficeSectionHead: true }, adminActor);
      assert.equal((await getPrisma()!.userAccount.findUniqueOrThrow({ where: { id: target.id! } })).isTechnicalOfficeSectionHead, true);
      assert.equal(await getPrisma()!.auditEvent.count({ where: { entity: 'UserAccount', entityId: target.id!, action: 'UPDATE_USER' } }) >= 1, true, 'audited');
      // An engineer without the mark is refused; with it, adds the cable (owner decision, 26 Dec 2026).
      const batch = await upload([row(`LBL-${stamp}`)], people.eng1);
      assert.match((await refusal(decide(batch.batchId, { decision: 'APPROVE' }, { ...target, roles: ['TECHNICAL_OFFICE_ENGINEER'] }))).message, /Only a Technical Office manager/);
      // For the own team only (decision 5): without a team it is refused.
      const marked = { ...target, roles: ['TECHNICAL_OFFICE_ENGINEER'], technicalOfficeSectionHead: true };
      assert.match((await refusal(decide(batch.batchId, { decision: 'APPROVE' }, marked))).message, /An administrator has to set your team/);
      await technicalOfficeTeam(stamp, 'LOCAL', marked, people.eng1);
      assert.equal((await decide(batch.batchId, { decision: 'APPROVE' }, marked)).approved, 1);
      await deleteTechnicalOfficeTeams(stamp);
      materials.lbl = `LBL-${stamp}`;
    });
  });
});
