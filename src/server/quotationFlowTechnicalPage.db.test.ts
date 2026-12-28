import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { repinLinesToLatest } from './cableVersions/cableVersionTestSupport';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import { listQuotationChat, postQuotationChat } from './quotationChatService';
import {
  addTechnicalOfficeLine,
  getTechnicalOfficeQuotation,
  listTechnicalActivity,
  recalculateTechnicalOfficeQuotation,
  suggestTechnicalOfficeDrums,
  technicalContainerStudyHiddenReason,
  technicalContainerStudyShownByDefault,
  technicalScheduleAsSaved,
  updateTechnicalOfficeLine,
} from './quotationFlowTechnicalRepository';
import type { RequestActor } from './auth';
import { EMPTY_ARRANGEMENT, ensureLineDrums, saveRecommendedContainerPlan } from './containerStudy/containerStudyTestKit';
import { saveTechnicalContainerPlan } from './containerStudy/containerStudyService';
import { parseContainerStudyPlan, technicalDrumFingerprint, type FingerprintLine } from './technicalContainerStamp';
import { getQuotationTechnicalSummary } from './quotationFlowReleaseSummary';
import { liveHub, type PendingChange } from './live/liveHub';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

describe('container study shown by default', () => {
  it('export shows it; Local and Ex-Works hide it', () => {
    assert.equal(technicalContainerStudyShownByDefault('EXPORT_EUROPE', 'FOB'), true);
    assert.equal(technicalContainerStudyShownByDefault('EXPORT_AFRICA', 'CIF'), true);
    assert.equal(technicalContainerStudyShownByDefault('EXPORT_EUROPE', 'EXW'), false);
    assert.equal(technicalContainerStudyShownByDefault('EXPORT_EUROPE', 'Ex Works'), false);
    assert.equal(technicalContainerStudyShownByDefault('LOCAL', 'FOB'), false);
    assert.equal(technicalContainerStudyHiddenReason('LOCAL', 'FOB'), 'LOCAL');
    assert.equal(technicalContainerStudyHiddenReason('EXPORT_AFRICA', 'ex-works'), 'EX_WORKS');
    assert.equal(technicalContainerStudyHiddenReason('EXPORT_AFRICA', 'DAP'), null);
  });
});

describe('container plan fingerprint and plan check', () => {
  const line: FingerprintLine = {
    id: 'l1',
    materialNumber: null,
    requestedLengthMeters: 500,
    drumSchedule: { rows: [{ drumCode: 'D1', noOfDrums: 1, cuttingLengthM: 500, drumTolerancePercent: 0 }] },
    diameterMm: 30,
    weightKgPerKm: 1200,
  };
  it("changes when a cable's diameter or weight changes", () => {
    const base = technicalDrumFingerprint([line]);
    assert.equal(technicalDrumFingerprint([{ ...line }]), base);
    assert.notEqual(technicalDrumFingerprint([{ ...line, diameterMm: 32 }]), base, 'diameter');
    assert.notEqual(technicalDrumFingerprint([{ ...line, weightKgPerKm: 1500 }]), base, 'weight');
    assert.notEqual(technicalDrumFingerprint([{ ...line, weightKgPerKm: null }]), base, 'weight removed');
  });
  it('accepts only the four container types and at least one container', () => {
    for (const code of ['20STD', '40STD', '40HQ', '40OT']) {
      assert.deepEqual(parseContainerStudyPlan({ containerTypeCode: code, containers: 2, selected: true }), { containerTypeCode: code, containers: 2, selected: true });
    }
    assert.equal(parseContainerStudyPlan({ containerTypeCode: '45HC', containers: 1 }), null);
    assert.equal(parseContainerStudyPlan({ containerTypeCode: '40hq', containers: 1 }), null);
    assert.equal(parseContainerStudyPlan({ containerTypeCode: ' 40HQ', containers: 1 }), null);
    assert.equal(parseContainerStudyPlan({ containerTypeCode: '40HQ', containers: 0 }), null);
    assert.equal(parseContainerStudyPlan({ containerTypeCode: '40HQ', containers: 1.5 }), null);
    assert.equal(parseContainerStudyPlan({ containerTypeCode: '40HQ', containers: '2' }), null);
    assert.equal(parseContainerStudyPlan({ containerTypeCode: '40HQ', containers: 1001 }), null);
    assert.equal(parseContainerStudyPlan(null), null);
  });
});

describe('drums saved from the cutting popup', () => {
  it('are saved confirmed, so the container study can use drums set by hand', () => {
    const now = new Date('2026-12-16T10:00:00Z');
    const saved = technicalScheduleAsSaved(
      { cableTolerancePercent: 1, rows: [{ drumCode: 'D1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }], source: 'MANUAL' },
      now
    ) as Record<string, unknown>;
    assert.equal(saved.lifecycleStatus, 'CONFIRMED');
    assert.equal(saved.confirmedAt, now.toISOString());
    assert.equal(saved.source, 'MANUAL');
  });
  it('leaves an empty or incomplete schedule as it is', () => {
    const empty = { cableTolerancePercent: 0, rows: [], source: 'MANUAL' };
    assert.deepEqual(technicalScheduleAsSaved(empty), empty);
    const noDrum = { cableTolerancePercent: 0, rows: [{ drumCode: '', noOfDrums: 1, cuttingLengthM: 100, drumTolerancePercent: 0 }] };
    assert.equal((technicalScheduleAsSaved(noDrum) as Record<string, unknown>).lifecycleStatus, undefined);
    assert.equal(technicalScheduleAsSaved(null), null);
  });
});

/**
 * The Technical Office quotation page: Suggest is a dry run, one Recalculate for the whole quotation
 * keeps drums set by hand, custom cables with a design file, the container study's out-of-date mark,
 * the inquiry chat and the activity list. Nothing here carries a price.
 */
describe('Technical Office quotation page', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `TP${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const material = `TPM-${stamp}`;
  let customerId = '';
  let seq = 0;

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

  /** A quotation sent to the Technical Office and taken by eng1, with one Cable Master cable per entry. */
  async function takenQuotation(options: { lines?: number; withCustomer?: boolean; region?: 'LOCAL' | 'EXPORT_EUROPE' } = {}) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        customerMasterId: options.withCustomer ? customerId : null,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: {
          create: Array.from({ length: options.lines ?? 2 }, (_, i) => ({
            lineNumber: i + 1,
            materialNumber: material,
            cableDescription: `NYY test ${i + 1}`,
            requestedLengthMeters: 1000,
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: options.region ?? 'EXPORT_EUROPE', priority: 'NORMAL' }, people.sales);
    return row;
  }

  before(async () => {
    await ensureIdentitySeed();
    const prisma = getPrisma()!;
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    await prisma.cableMaster.create({
      data: { materialNumber: material, itemCode: `TPI-${stamp}`, customerCode: `TPC-${stamp}`, description: `Page cable ${stamp}`, diameter: 20, weight: 900 },
    });
    customerId = (await prisma.customer.create({ data: { code: `TPCUST-${stamp}`, name: `Chat customer ${stamp}` } })).id;
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.auditEvent.deleteMany({ where: { entity: { in: ['QuotationTechnical', 'QuotationContainerPlan'] }, entityId: { in: ids } } });
    await prisma.technicalClarificationThread.deleteMany({ where: { inquiryId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.customer.deleteMany({ where: { id: customerId } }).catch(() => undefined);
    await prisma.cableMaster.deleteMany({ where: { materialNumber: material } }).catch(() => undefined);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('Suggest returns drums for the typed length and saves nothing; it needs the quotation taken', async () => {
    const prisma = getPrisma()!;
    const row = await takenQuotation({ lines: 1 });
    const line = row.lines[0];
    await assert.rejects(suggestTechnicalOfficeDrums(row.id, line.id, { totalLengthM: 1500 }, people.eng1), /Take/i);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await assert.rejects(suggestTechnicalOfficeDrums(row.id, line.id, { totalLengthM: 1500 }, people.eng2));
    const proposal = await suggestTechnicalOfficeDrums(row.id, line.id, { totalLengthM: 1500 }, people.eng1);
    assert.ok(proposal.rows.length > 0);
    const total = proposal.rows.reduce((sum, r) => sum + r.noOfDrums * r.cuttingLengthM, 0);
    assert.equal(total, 1500);
    const stored = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: line.id } });
    assert.equal(stored.drumSchedule, null, 'a suggestion is not saved');
    assert.equal(Number(stored.requestedLengthMeters), 1000, 'the typed length is not saved either');
    await assert.rejects(suggestTechnicalOfficeDrums(row.id, line.id, { totalLengthM: 0 }, people.eng1), /required length/);
  });

  it('one Recalculate updates every cable but keeps drums set by hand and skips custom cables', async () => {
    const row = await takenQuotation({ lines: 2 });
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const [auto, manual] = row.lines;
    await updateTechnicalOfficeLine(
      row.id,
      manual.id,
      { drumSchedule: { cableTolerancePercent: 0, source: 'MANUAL', rows: [{ drumCode: 'HAND-1', noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 0 }] } },
      people.eng1
    );
    await addTechnicalOfficeLine(row.id, { custom: true, source: 'DESIGN_FILE', description: 'Special 3x95 design', requestedLengthMeters: 400 }, people.eng1);
    const { results, technical } = await recalculateTechnicalOfficeQuotation(row.id, people.eng1);
    const byId = new Map(results.map((r) => [r.lineId, r]));
    assert.equal(byId.get(auto.id)?.status, 'UPDATED', byId.get(auto.id)?.message);
    assert.equal(byId.get(manual.id)?.status, 'KEPT');
    assert.equal(results.find((r) => r.lineNumber === 3)?.status, 'SKIPPED');
    const autoLine = technical.lines.find((l) => l.id === auto.id)!;
    assert.ok(autoLine.drumSchedule, 'the auto line has drums now');
    const manualLine = technical.lines.find((l) => l.id === manual.id)!;
    assert.equal((manualLine.drumSchedule as { rows: Array<{ drumCode: string }> }).rows[0].drumCode, 'HAND-1');
    // A drum's type, sizes and empty weight only, never its price.
    assert.ok(Object.keys(technical.drums).length > 0, 'the recalculated drums are described');
    for (const info of Object.values(technical.drums)) {
      assert.deepEqual(Object.keys(info).sort(), ['barrelMm', 'description', 'drumType', 'emptyWeightKg', 'flangeMm', 'widthMm']);
    }
    const activity = await listTechnicalActivity(row.id, people.sales);
    assert.ok(activity.items.some((i) => i.action === 'DRUMS_RECALCULATED' && /1 of 3/.test(i.message ?? '')));
    assert.ok(activity.items.some((i) => i.action === 'DRUMS_SAVED'));
    assert.ok(activity.items.some((i) => i.action === 'CABLE_ADDED'));
    assert.equal(activity.items[0].versionNo, 1);
  });

  it('saving drums keeps the required length, and a saved suggestion stays open to Recalculate', async () => {
    const row = await takenQuotation({ lines: 1 });
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const line = row.lines[0];
    const saved = await updateTechnicalOfficeLine(
      row.id,
      line.id,
      {
        requestedLengthMeters: 1100,
        drumSchedule: { cableTolerancePercent: 0, source: 'AUTO', rows: [{ drumCode: 'SUG-1', noOfDrums: 2, cuttingLengthM: 600, drumTolerancePercent: 0 }] },
      },
      people.eng1
    );
    const after = saved.lines[0];
    assert.equal(after.requestedLengthMeters, 1100, 'the required length is what the engineer typed, not the 1,200 m cut');
    assert.equal((after.drumSchedule as { source?: string } | null)?.source, 'AUTO');
    const keepOld = await updateTechnicalOfficeLine(
      row.id,
      line.id,
      { drumSchedule: { cableTolerancePercent: 0, source: 'MANUAL', rows: [{ drumCode: 'SUG-1', noOfDrums: 1, cuttingLengthM: 500, drumTolerancePercent: 0 }] } },
      people.eng1
    );
    assert.equal(keepOld.lines[0].requestedLengthMeters, 1100, 'without a new length the old one stays');
    // Saved drums are confirmed, and can still be changed again while the engineer holds the quotation.
    assert.equal((keepOld.lines[0].drumSchedule as { lifecycleStatus?: string } | null)?.lifecycleStatus, 'CONFIRMED');
    assert.equal((keepOld.lines[0].drumSchedule as { rows: unknown[] }).rows.length, 1);
    await assert.rejects(updateTechnicalOfficeLine(row.id, line.id, { requestedLengthMeters: 0 }, people.eng1), /more than zero/);
  });

  it('a custom cable is added with its design file, and needs a description', async () => {
    const row = await takenQuotation({ lines: 1 });
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await assert.rejects(
      addTechnicalOfficeLine(row.id, { custom: true, source: 'PARAMETERS', description: '  ', requestedLengthMeters: 100 }, people.eng1),
      /Describe the cable/
    );
    const next = await addTechnicalOfficeLine(
      row.id,
      {
        custom: true,
        source: 'DESIGN_FILE',
        description: 'Custom 4x240 Al XLPE',
        requestedLengthMeters: 750,
        designFile: { fileName: 'design.pdf', mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 design').toString('base64') },
      },
      people.eng1
    );
    assert.equal(next.lines.length, 2);
    const line = next.lines[1];
    assert.equal(line.isCustom, true);
    assert.equal(line.description, 'Custom 4x240 Al XLPE');
    assert.equal(line.requestedLengthMeters, 750);
    assert.equal(line.designFile?.fileName, 'design.pdf');
    assert.equal(line.technicalOffer, null, 'the design file is not the technical offer');
  });

  it('the container study is marked out of date when drums or lengths change after it was calculated', async () => {
    const row = await takenQuotation({ lines: 1 });
    const before = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(before.containerStudy, null);
    assert.equal(before.containerStudyShownByDefault, true);
    await assert.rejects(saveTechnicalContainerPlan(row.id, people.eng1, EMPTY_ARRANGEMENT), /Take/i);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await ensureLineDrums(row.id);
    await saveRecommendedContainerPlan(row.id, people.eng1);
    const stamped = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(stamped.containerStudy?.stale, false);
    assert.ok(stamped.containerStudy?.calculatedAt);
    // The flow lock in the same metadata is untouched.
    const flowStillHeld = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(flowStillHeld.canEdit, true);
    // The cable has drums now, so its length follows them: changing the drums is what makes the plan out of date.
    const changed = await updateTechnicalOfficeLine(
      row.id,
      row.lines[0].id,
      { drumSchedule: { cableTolerancePercent: 1, source: 'MANUAL', rows: [{ drumCode: 'TESTKIT-D1', noOfDrums: 3, cuttingLengthM: 500, drumTolerancePercent: 1 }] } },
      people.eng1
    );
    assert.equal(changed.containerStudy?.stale, true);
    await saveRecommendedContainerPlan(row.id, people.eng1);
    assert.equal((await getTechnicalOfficeQuotation(row.id, people.eng1)).containerStudy?.stale, false);
    const description2Only = await updateTechnicalOfficeLine(row.id, row.lines[0].id, { description2: 'Red sheath' }, people.eng1);
    assert.equal(description2Only.containerStudy?.stale, false, 'Description 2 does not change the containers');
  });

  it('a container study tells the other screens of the quotation to refresh (raw SQL bypasses the publisher)', async () => {
    const row = await takenQuotation({ lines: 1 });
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const published: PendingChange[] = [];
    const original = liveHub.publish.bind(liveHub);
    liveHub.publish = (changes) => {
      published.push(...(Array.isArray(changes) ? changes : [changes]));
      original(changes);
    };
    await ensureLineDrums(row.id);
    try {
      await saveRecommendedContainerPlan(row.id, people.eng1);
    } finally {
      liveHub.publish = original;
    }
    const change = published.find((c) => c.kind === 'quotation' && c.inquiryIds?.includes(row.id));
    assert.ok(change, `a quotation change for ${row.id} (got ${JSON.stringify(published)})`);
    assert.deepEqual(change.scope, { kind: 'internal' });
  });

  it("the container count goes out of date when a cable's diameter or weight changes", async () => {
    const prisma = getPrisma()!;
    const row = await takenQuotation({ lines: 1 });
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const added = await addTechnicalOfficeLine(
      row.id,
      { custom: true, source: 'PARAMETERS', description: 'Custom 3x95 Cu XLPE', requestedLengthMeters: 600 },
      people.eng1
    );
    const custom = added.lines.find((l) => l.isCustom)!;
    // The custom cable's own diameter and weight, as its specs keep them on the line.
    await prisma.commercialInquiryLine.update({ where: { id: custom.id }, data: { configurationPayload: { outerDiameterMm: 40, approxWeightKgKm: 3000 } } });
    await ensureLineDrums(row.id);
    const savedPlan = await saveRecommendedContainerPlan(row.id, people.eng1);
    const summary = await getQuotationTechnicalSummary(row.id);
    assert.equal(summary?.containers, savedPlan.saved?.containers, 'the recorded plan counts for Costing while it is current');

    // The custom cable's specs change (the same cable, the same length, the same drums).
    await prisma.commercialInquiryLine.update({ where: { id: custom.id }, data: { configurationPayload: { outerDiameterMm: 46, approxWeightKgKm: 3000 } } });
    const view = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(view.lines.find((l) => l.id === custom.id)?.engineering.diameterMm, 46);
    assert.equal(view.containerStudy?.stale, true, 'a new diameter makes the container study out of date');
    assert.equal((await getQuotationTechnicalSummary(row.id))?.containers, null, 'an out-of-date count is not given to Costing');

    // Recorded again: current; then the Cable Master weight of the other cable changes.
    await saveRecommendedContainerPlan(row.id, people.eng1);
    assert.equal((await getTechnicalOfficeQuotation(row.id, people.eng1)).containerStudy?.stale, false);
    await prisma.cableMaster.update({ where: { materialNumber: material }, data: { weight: 950 } });
    try {
      // R13-10A: the line keeps the cable version it was made with, so its container count stays current while the Cable Master weight changes...
      assert.equal((await getTechnicalOfficeQuotation(row.id, people.eng1)).containerStudy?.stale, false, 'the line keeps the weight of its cable version');
      // ...until the engineer moves the line to the latest version (Use latest).
      await repinLinesToLatest(prisma, material);
      assert.equal((await getTechnicalOfficeQuotation(row.id, people.eng1)).containerStudy?.stale, true, 'a new weight (the line on the latest version) makes it out of date');
      assert.equal((await getQuotationTechnicalSummary(row.id))?.containers, null);
    } finally {
      await prisma.cableMaster.update({ where: { materialNumber: material }, data: { weight: 900 } });
    }
  });

  it('a container plan with an unknown type or no containers is refused and not kept', async () => {
    const row = await takenQuotation({ lines: 1 });
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await assert.rejects(saveTechnicalContainerPlan(row.id, people.eng1, { arrangement: { containers: [{ typeCode: 'BIGBOX', units: [] }], stuffing: 'Rolling' } }), /BIGBOX is not a container type/);
    await assert.rejects(saveTechnicalContainerPlan(row.id, people.eng1, { arrangement: { containers: [], stuffing: 'Rolling' } }), /no containers/);
    assert.equal((await getTechnicalOfficeQuotation(row.id, people.eng1)).containerStudy, null);
    assert.equal((await getQuotationTechnicalSummary(row.id))?.containers, null);
  });

  it('a Local quotation starts with the container study hidden', async () => {
    const row = await takenQuotation({ lines: 1, region: 'LOCAL' });
    const view = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(view.containerStudyShownByDefault, false);
    assert.equal(view.containerStudyHiddenReason, 'LOCAL');
  });

  it('the inquiry chat is shared by Sales and the Technical Office and stays internal', async () => {
    const prisma = getPrisma()!;
    const noCustomer = await takenQuotation({ lines: 1 });
    // R13-4 rule 4: the chat is on for every inquiry, also one with no Customer Master customer.
    const noCustomerChat = await listQuotationChat(noCustomer.id, people.eng1);
    assert.equal(noCustomerChat.available, true);
    const hello = await postQuotationChat(noCustomer.id, { content: 'Hello' }, people.eng1);
    assert.equal(hello.content, 'Hello');

    const row = await takenQuotation({ lines: 1, withCustomer: true });
    await assert.rejects(postQuotationChat(row.id, { content: '   ' }, people.eng1), /Write a message/);
    // Read-only before Take does not stop asking a question.
    const sent = await postQuotationChat(row.id, { content: 'Which voltage for line 1?' }, people.eng1);
    assert.equal(sent.mine, true);
    await postQuotationChat(row.id, { content: '0.6/1 kV' }, people.sales);
    const seenBySales = await listQuotationChat(row.id, people.sales);
    assert.equal(seenBySales.available, true);
    assert.deepEqual(
      seenBySales.messages.map((m) => [m.content, m.mine]),
      [
        ['Which voltage for line 1?', false],
        ['0.6/1 kV', true],
      ]
    );
    assert.equal(seenBySales.messages[0].versionNo, 1);
    const threads = await prisma.technicalClarificationThread.findMany({ where: { inquiryId: row.id } });
    assert.equal(threads.length, 1);
    assert.equal(threads[0].visibility, 'INTERNAL', 'the customer-facing clarification list never shows it');
    await assert.rejects(listQuotationChat(row.id, { id: 'c', userType: 'customer', roles: [] }), /Customers/);
  });
});
