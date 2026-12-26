import assert from 'node:assert/strict';
import { REQUEST_FILE } from './requestFileTestFixture';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { disconnectPrisma, getPrisma } from './db';
import { ensureIdentitySeed } from './identityService';
import { runQuotationFlowAction } from './quotationFlowService';
import {
  addTechnicalOfficeLine,
  getTechnicalOfficeQuotation,
  listTechnicalActivity,
  recalculateTechnicalOfficeQuotation,
  reorderTechnicalOfficeLines,
  suggestTechnicalOfficeDrums,
  technicalLinePatch,
  updateTechnicalOfficeLine,
} from './quotationFlowTechnicalRepository';
import { getQuotationTechnicalSummary } from './quotationFlowReleaseSummary';
import { freeLineScopedId } from './lineScopedRecordId';
import { pairLinesWithPreviousVersion } from '../domain/technicalOfficeLine';
import type { RequestActor } from './auth';
import { EMPTY_ARRANGEMENT, saveRecommendedContainerPlan } from './containerStudy/containerStudyTestKit';
import { saveTechnicalContainerPlan } from './containerStudy/containerStudyService';

dotenv.config();

const hasDb = Boolean(process.env.DATABASE_URL);

/** The saved drum schedule as the page reads it (stored as JSON). */
type SavedSchedule = {
  cableTolerancePercent?: number;
  source?: string;
  rows: Array<{ drumCode: string; noOfDrums: number; cuttingLengthM: number; drumTolerancePositivePercent?: number; drumToleranceNegativePercent?: number }>;
};
const sched = (value: unknown) => value as SavedSchedule | null | undefined;

describe('line-scoped record ids after a reorder', () => {
  it('keep the familiar id unless another line already holds it', async () => {
    const taken = new Set(['v2drum-INQ-1-L1-v1']);
    const isTaken = async (id: string) => taken.has(id);
    assert.equal(await freeLineScopedId('v2drum-INQ-1-L2-v1', 'line-abcdef123456', isTaken), 'v2drum-INQ-1-L2-v1');
    assert.equal(await freeLineScopedId('v2drum-INQ-1-L1-v1', 'line-abcdef123456', isTaken), 'v2drum-INQ-1-L1-v1-ef123456');
  });
});

describe('technical offer files carried to a new version', () => {
  const prev = (lineNumber: number, materialNumber: string | null) => ({ lineNumber, materialNumber, tag: `p${lineNumber}` });
  it('pair the same cable on the same line first', () => {
    const pairs = pairLinesWithPreviousVersion([prev(1, 'A'), prev(2, 'B')], [
      { id: 'x', lineNumber: 1, materialNumber: 'A' },
      { id: 'y', lineNumber: 2, materialNumber: 'B' },
    ]);
    assert.equal(pairs.get('x')?.tag, 'p1');
    assert.equal(pairs.get('y')?.tag, 'p2');
  });
  it('follow a cable that was moved to another line', () => {
    const pairs = pairLinesWithPreviousVersion([prev(1, 'A'), prev(2, 'B'), prev(3, null)], [
      { id: 'b', lineNumber: 1, materialNumber: 'B' },
      { id: 'a', lineNumber: 2, materialNumber: ' A ' },
      { id: 'c', lineNumber: 3, materialNumber: null },
    ]);
    assert.equal(pairs.get('b')?.tag, 'p2');
    assert.equal(pairs.get('a')?.tag, 'p1');
    assert.equal(pairs.has('c'), false, 'a free-text cable is never paired');
  });
  it('use each earlier line once when the same cable is on two lines', () => {
    const pairs = pairLinesWithPreviousVersion([prev(1, 'A'), prev(2, 'A')], [
      { id: 'second', lineNumber: 2, materialNumber: 'A' },
      { id: 'moved', lineNumber: 3, materialNumber: 'A' },
      { id: 'new', lineNumber: 4, materialNumber: 'A' },
    ]);
    assert.equal(pairs.get('second')?.tag, 'p2');
    assert.equal(pairs.get('moved')?.tag, 'p1');
    assert.equal(pairs.has('new'), false);
  });
});

describe('line tolerance typed by the engineer', () => {
  it('is checked: 0 to 100 %, empty clears it', () => {
    assert.equal(technicalLinePatch({ cableTolerancePercent: 2 }).patch.cableTolerancePercent, 2);
    assert.equal(technicalLinePatch({ cableTolerancePercent: null }).patch.cableTolerancePercent, null);
    assert.equal(technicalLinePatch({ cableToleranceNegativePercent: 0.5 }).negativeTolerancePercent, 0.5);
    assert.throws(() => technicalLinePatch({ cableTolerancePercent: 150 }), /between 0 and 100/);
    assert.throws(() => technicalLinePatch({ cableToleranceNegativePercent: -1 }), /between 0 and 100/);
  });
});

/**
 * Cable lines on the Technical Office quotation page: reordering inside the version, the + / − tolerance
 * of each line and its drums, drums for custom cables, and the container plan built on the page.
 */
describe('Technical Office cable lines', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `TL${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  const material = `TLM-${stamp}`;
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

  async function sentQuotation(lines = 3) {
    seq += 1;
    const number = `INQ-${stamp}-${seq}`;
    const row = await getPrisma()!.commercialInquiry.create({
      data: {
        attachments: { create: [REQUEST_FILE] },
        inquiryNumber: number,
        customerId: `C-${stamp}`,
        customerName: `Customer ${stamp}`,
        inquiryGroupKey: number,
        createdBy: people.sales.name,
        commercialMetadata: {},
        lines: {
          create: Array.from({ length: lines }, (_, i) => ({
            lineNumber: i + 1,
            materialNumber: material,
            cableDescription: `NYY order ${i + 1}`,
            requestedLengthMeters: 1000 + i * 100,
          })),
        },
      },
      include: { lines: { orderBy: { lineNumber: 'asc' } } },
    });
    await runQuotationFlowAction(row.id, { action: 'send_to_technical_office', marketRegion: 'EXPORT_EUROPE', priority: 'NORMAL' }, people.sales);
    return row;
  }

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await person('sales', 'SALES_REPRESENTATIVE');
    people.eng1 = await person('eng1', 'TECHNICAL_OFFICE_ENGINEER');
    people.eng2 = await person('eng2', 'TECHNICAL_OFFICE_ENGINEER');
    await getPrisma()!.cableMaster.create({
      data: { materialNumber: material, itemCode: `TLI-${stamp}`, customerCode: `TLC-${stamp}`, description: `Line cable ${stamp}`, diameter: 20, weight: 900 },
    });
  });

  after(async () => {
    const prisma = getPrisma()!;
    const inquiries = await prisma.commercialInquiry.findMany({ where: { inquiryNumber: { startsWith: `INQ-${stamp}` } }, select: { id: true } });
    const ids = inquiries.map((i) => i.id);
    await prisma.auditEvent.deleteMany({ where: { entity: { in: ['QuotationTechnical', 'QuotationContainerPlan'] }, entityId: { in: ids } } });
    await prisma.commercialInquiry.deleteMany({ where: { id: { in: ids } } });
    await prisma.cableMaster.deleteMany({ where: { materialNumber: material } }).catch(() => undefined);
    const users = await prisma.userAccount.findMany({ where: { email: { endsWith: `${stamp}@test.local`.toLowerCase() } }, select: { id: true } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: users.map((u) => u.id) } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    await disconnectPrisma();
  });

  it('reorders the cables of the version: drums and tolerance move with their cable, no new version', async () => {
    const row = await sentQuotation(3);
    const [a, b, c] = row.lines;
    await assert.rejects(reorderTechnicalOfficeLines(row.id, { lineIds: [c.id, a.id, b.id] }, people.eng1), /Take/i);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    await assert.rejects(reorderTechnicalOfficeLines(row.id, { lineIds: [c.id, a.id, b.id] }, people.eng2), /Take the quotation first/, 'only the engineer holding it');
    await assert.rejects(reorderTechnicalOfficeLines(row.id, { lineIds: [c.id, a.id] }, people.eng1), /Reload/);
    await assert.rejects(reorderTechnicalOfficeLines(row.id, { lineIds: [c.id, a.id, a.id] }, people.eng1), /Reload/);
    await updateTechnicalOfficeLine(
      row.id,
      c.id,
      {
        cableTolerancePercent: 2,
        drumSchedule: { cableTolerancePercent: 2, source: 'MANUAL', rows: [{ drumCode: 'MOVE-1', noOfDrums: 2, cuttingLengthM: 600, drumTolerancePercent: 2 }] },
      },
      people.eng1
    );
    await saveRecommendedContainerPlan(row.id, people.eng1);

    const moved = await reorderTechnicalOfficeLines(row.id, { lineIds: [c.id, a.id, b.id] }, people.eng1);
    assert.deepEqual(moved.lines.map((l) => l.id), [c.id, a.id, b.id]);
    assert.deepEqual(moved.lines.map((l) => l.lineNumber), [1, 2, 3]);
    assert.equal(moved.lines[0].cableTolerancePercent, 2);
    assert.equal(sched(moved.lines[0].drumSchedule)?.rows[0]?.drumCode, 'MOVE-1');
    assert.equal(moved.versionNo, 1, 'no new version');
    assert.equal(moved.containerStudy?.stale, false, 'moving a cable does not change what goes in the containers');

    const reloaded = await getTechnicalOfficeQuotation(row.id, people.sales);
    assert.deepEqual(reloaded.lines.map((l) => l.id), [c.id, a.id, b.id], 'the order is kept after a reload');
    const versions = await getPrisma()!.commercialInquiry.count({ where: { inquiryGroupKey: row.inquiryNumber } });
    assert.equal(versions, 1);
    const activity = await listTechnicalActivity(row.id, people.eng1);
    const entry = activity.items.find((i) => i.action === 'LINES_REORDERED');
    assert.match(entry?.message ?? '', /line 3 → line 1/);

    const same = await reorderTechnicalOfficeLines(row.id, { lineIds: [c.id, a.id, b.id] }, people.eng1);
    assert.deepEqual(same.lines.map((l) => l.id), [c.id, a.id, b.id]);
    const after = await listTechnicalActivity(row.id, people.eng1);
    assert.equal(after.items.filter((i) => i.action === 'LINES_REORDERED').length, 1, 'the same order writes no activity');
  });

  it('two reorders of the same cables at the same moment both finish (no deadlock)', async () => {
    const row = await sentQuotation(4);
    const [a, b, c, d] = row.lines;
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    // Opposite orders, so writing rows in the new order would lock them in opposite orders.
    const one = [d.id, c.id, b.id, a.id];
    const two = [a.id, b.id, d.id, c.id];
    for (let round = 0; round < 8; round += 1) {
      const results = await Promise.allSettled([
        reorderTechnicalOfficeLines(row.id, { lineIds: one }, people.eng1),
        reorderTechnicalOfficeLines(row.id, { lineIds: two }, people.eng1),
      ]);
      // A reorder may find the list already changed by the other one (it says Reload); never a deadlock.
      for (const r of results) {
        if (r.status === 'rejected') assert.doesNotMatch(String((r.reason as Error)?.message ?? r.reason), /deadlock|40P01/i);
      }
      const stored = await getPrisma()!.commercialInquiryLine.findMany({ where: { inquiryId: row.id }, orderBy: { lineNumber: 'asc' } });
      assert.deepEqual(stored.map((l) => l.lineNumber), [1, 2, 3, 4], 'every line keeps its own number');
      const order = stored.map((l) => l.id).join(',');
      assert.ok(order === one.join(',') || order === two.join(','), 'the order is one of the two sent');
    }
  });

  it('saves + and − tolerance on the line, and the saved drums follow it', async () => {
    const row = await sentQuotation(1);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const line = row.lines[0];
    const fresh = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(fresh.lines[0].cableTolerancePercent, null, 'nobody set it yet (the page shows 1 %)');
    await updateTechnicalOfficeLine(
      row.id,
      line.id,
      { drumSchedule: { cableTolerancePercent: 0, source: 'MANUAL', rows: [{ drumCode: 'TOL-1', noOfDrums: 1, cuttingLengthM: 1000, drumTolerancePercent: 0 }] } },
      people.eng1
    );
    const withDefault = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(sched(withDefault.lines[0].drumSchedule)?.cableTolerancePercent, 1, 'drums saved without a line tolerance take 1 %');

    const view = await updateTechnicalOfficeLine(row.id, line.id, { cableTolerancePercent: 3, cableToleranceNegativePercent: 0.5 }, people.eng1);
    const saved = view.lines[0];
    assert.equal(saved.cableTolerancePercent, 3);
    assert.equal(saved.cableToleranceNegativePercent, 0.5);
    const rows = sched(saved.drumSchedule)?.rows ?? [];
    assert.equal(rows[0]?.drumCode, 'TOL-1', 'the drums stay');
    assert.equal(Number(rows[0]?.drumTolerancePositivePercent), 3);
    assert.equal(Number(rows[0]?.drumToleranceNegativePercent), 0.5);
    assert.equal(sched(saved.drumSchedule)?.cableTolerancePercent, 3);

    const cleared = await updateTechnicalOfficeLine(row.id, line.id, { cableToleranceNegativePercent: null }, people.eng1);
    assert.equal(cleared.lines[0].cableToleranceNegativePercent, null);
    assert.equal(Number(sched(cleared.lines[0].drumSchedule)?.rows[0]?.drumToleranceNegativePercent), 3, 'without a − side the + side counts for both');
    await assert.rejects(updateTechnicalOfficeLine(row.id, line.id, { cableTolerancePercent: 101 }, people.eng1), /between 0 and 100/);
    const activity = await listTechnicalActivity(row.id, people.eng1);
    assert.ok(activity.items.some((i) => /tolerance \+3 % \/ −0.5 %/.test(i.message ?? '')));
  });

  it('Recalculate and Suggest use the line tolerance', async () => {
    const row = await sentQuotation(1);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const line = row.lines[0];
    await updateTechnicalOfficeLine(row.id, line.id, { cableTolerancePercent: 4 }, people.eng1);
    const proposal = await suggestTechnicalOfficeDrums(row.id, line.id, { totalLengthM: 1500 }, people.eng1);
    assert.equal(proposal.cableTolerancePercent, 4);
    const { results, technical } = await recalculateTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(results[0].status, 'UPDATED', results[0].message);
    assert.equal(sched(technical.lines[0].drumSchedule)?.cableTolerancePercent, 4);
    assert.equal(Number(sched(technical.lines[0].drumSchedule)?.rows[0]?.drumTolerancePositivePercent), 4);
  });

  it('a custom cable with its own diameter and weight gets drums; without them it is skipped', async () => {
    const prisma = getPrisma()!;
    const row = await sentQuotation(1);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const added = await addTechnicalOfficeLine(row.id, { custom: true, source: 'PARAMETERS', description: 'Custom 3x150 Cu XLPE', requestedLengthMeters: 800 }, people.eng1);
    const custom = added.lines.find((l) => l.isCustom)!;
    assert.equal(custom.engineering?.source, 'ESTIMATE', 'the description gives an estimate only');
    const skipped = await recalculateTechnicalOfficeQuotation(row.id, people.eng1);
    assert.equal(skipped.results.find((r) => r.lineId === custom.id)?.status, 'SKIPPED');

    await prisma.commercialInquiryLine.update({ where: { id: custom.id }, data: { configurationPayload: { outerDiameterMm: 32, approxWeightKgKm: 2100 } } });
    const known = await getTechnicalOfficeQuotation(row.id, people.eng1);
    assert.deepEqual(known.lines.find((l) => l.id === custom.id)?.engineering, { diameterMm: 32, weightKgPerKm: 2100, source: 'LINE' });
    const proposal = await suggestTechnicalOfficeDrums(row.id, custom.id, { totalLengthM: 800 }, people.eng1);
    assert.ok(proposal.rows.length > 0);
    const done = await recalculateTechnicalOfficeQuotation(row.id, people.eng1);
    const result = done.results.find((r) => r.lineId === custom.id);
    assert.equal(result?.status, 'UPDATED', result?.message);
    const drums = sched(done.technical.lines.find((l) => l.id === custom.id)?.drumSchedule);
    assert.equal(drums?.source, 'AUTO');
    const total = (drums?.rows ?? []).reduce((sum, r) => sum + Number(r.noOfDrums) * Number(r.cuttingLengthM), 0);
    assert.equal(total, 800);
  });

  it('the container plan built on the page is kept with the stamp and handed over on release', async () => {
    const row = await sentQuotation(1);
    await runQuotationFlowAction(row.id, { action: 'take' }, people.eng1);
    const line = row.lines[0];
    await updateTechnicalOfficeLine(
      row.id,
      line.id,
      { drumSchedule: { cableTolerancePercent: 1, source: 'MANUAL', rows: [{ drumCode: 'PLAN-1', noOfDrums: 3, cuttingLengthM: 400, drumTolerancePercent: 1 }] } },
      people.eng1
    );
    const saved = await saveRecommendedContainerPlan(row.id, people.eng1);
    const view = await getTechnicalOfficeQuotation(row.id, people.eng1);
    const plan = view.containerStudy?.plan;
    assert.ok(plan && plan.containers >= 1 && plan.selected === false, 'the recommended plan is what was saved');
    const summary = await getQuotationTechnicalSummary(row.id);
    assert.equal(summary?.drums, 3);
    assert.equal(summary?.containers, saved.saved?.containers);
    assert.equal(summary?.containers, plan.containers);
    assert.equal(summary?.containerTypeCode, plan.containerTypeCode);
    assert.equal(summary?.containerTypeSelected, false);

    await updateTechnicalOfficeLine(row.id, line.id, { requestedLengthMeters: 1300 }, people.eng1);
    const stale = await getQuotationTechnicalSummary(row.id);
    assert.equal(stale?.containers, null, 'a plan made before the drums changed is not handed over');

    // A plan the server cannot read as an arrangement is refused, never recorded.
    await assert.rejects(saveTechnicalContainerPlan(row.id, people.eng1, { arrangement: { containers: [{ typeCode: '', units: [] }] } }), /not a container type/);
    await assert.rejects(saveTechnicalContainerPlan(row.id, people.eng1, { containerTypeCode: '', containers: -1 } as never), /no containers/);
  });
});
