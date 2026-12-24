import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { buildDrumScheduleDocument } from '../../domain/drumScheduleDocument';
import { laggingForScheduleDocument } from './laggingPlan';
import { buildLineLaggingView } from '../../domain/lagging/lineLaggingView';
import { disconnectPrisma, getPrisma } from '../db';
import { commitDrumExcel, createDrum, getDrum, updateDrum } from '../drumMasterWriteRepository';
import { renderDrumSchedulePdf } from '../drumSchedulePdfRenderer';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-7B: the drum master holds the drum with its lagging (empty weight, outer diameter, outer width): entered by hand, imported by
 * drum code from the owner's file, never estimated, and never deleted. Isolated test database; the test drum is removed at the end.
 */
describe('R13-7B Drum Master: lagged weight and size (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LD${Date.now().toString(36)}`.toUpperCase();
  const code = `DRM-${stamp}`;
  const actor = { id: `u-${stamp}`, name: `Tester ${stamp}` };
  const base = { id: `drm-${code}`, drumCode: code, drumType: 'Wooden', description: 'Test drum', flange: 1400, barrel: 800, innerWidth: 900, outerWidth: 1050, capacity: 2500, clearanceMm: 50, maxWeight: 2500, emptyDrumNetWeightKg: 180, dimensionUnitNote: 'SOURCE_UNIT_NOT_IN_FILE' as const, capacityUom: 'CONFIGURATION_REQUIRED' as const, status: 'ACTIVE' as const, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };

  async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string }> {
    const err = await promise.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string };
  }

  before(async () => {
    await createDrum(base, actor);
  });
  after(async () => {
    const prisma = getPrisma()!;
    await prisma.auditEvent.deleteMany({ where: { entity: 'DrumMaster', OR: [{ entityId: code }, { actorId: actor.id }] } });
    await prisma.drumMaster.deleteMany({ where: { drumCode: code } });
    await disconnectPrisma();
  });

  it('a new drum has no lagged values: not entered, nothing estimated', async () => {
    const drum = await getDrum(code);
    assert.deepEqual([drum?.laggedEmptyDrumNetWeightKg, drum?.laggedOuterDiameterMm, drum?.laggedOuterWidthMm], [null, null, null]);
  });

  it('entered by hand: saved, shown back, the weight without lagging untouched; an update that names no lagged field leaves them', async () => {
    const saved = await updateDrum(code, { laggedEmptyDrumNetWeightKg: 205, laggedOuterDiameterMm: 1460, laggedOuterWidthMm: 1110 }, actor);
    assert.deepEqual([saved?.laggedEmptyDrumNetWeightKg, saved?.laggedOuterDiameterMm, saved?.laggedOuterWidthMm, saved?.emptyDrumNetWeightKg], [205, 1460, 1110, 180]);
    const other = await updateDrum(code, { description: 'Test drum, renamed' }, actor);
    assert.equal(other?.laggedEmptyDrumNetWeightKg, 205, 'a change to something else keeps the lagged values');
    const audit = await getPrisma()!.auditEvent.count({ where: { entity: 'DrumMaster', entityId: code, action: 'UPDATE' } });
    assert.ok(audit >= 2, 'each change is audited');
  });

  it('negative: zero, a negative figure and a non-number are refused; empty (null) clears it back to "not entered"', async () => {
    for (const bad of [0, -5, Number.NaN]) {
      const err = await refusal(updateDrum(code, { laggedEmptyDrumNetWeightKg: bad }, actor));
      assert.equal(err.code, 'VALIDATION');
      assert.match(err.message, /above zero, or left empty/);
    }
    assert.equal((await getDrum(code))?.laggedEmptyDrumNetWeightKg, 205, 'a refused change changes nothing');
    const cleared = await updateDrum(code, { laggedOuterWidthMm: null }, actor);
    assert.equal(cleared?.laggedOuterWidthMm, null);
    await updateDrum(code, { laggedOuterWidthMm: 1110 }, actor);
  });

  it('imported by drum code from the owner\'s file: the lagged columns update that drum; a blank cell keeps what is stored; a bad one rejects only its row', async () => {
    const row = (over: Record<string, unknown>) => ({ 'Drum Code': code, Flange: 1400, Barrel: 800, 'Inner Width': 900, 'Outer Width': 1050, Capacity: 2500, 'Clearance Mm': 50, 'Max Load Kg': 2500, 'Empty Drum Net Weight Kg': 180, Description: 'Test drum, renamed', ...over });
    const result = await commitDrumExcel([row({ 'Lagged Empty Drum Net Weight Kg': 230, 'Lagged Outer Diameter Mm': 1500 })], actor, 'owner-lagged.xlsx');
    assert.equal(result.updated.length, 1);
    const afterImport = await getDrum(code);
    assert.deepEqual([afterImport?.laggedEmptyDrumNetWeightKg, afterImport?.laggedOuterDiameterMm, afterImport?.laggedOuterWidthMm], [230, 1500, 1110], 'the width was blank in the file: it stays');
    const blank = await commitDrumExcel([row({ 'Lagged Empty Drum Net Weight Kg': '' })], actor, 'blank.xlsx');
    assert.equal(blank.updated.length, 0, 'nothing to change');
    assert.equal((await getDrum(code))?.laggedEmptyDrumNetWeightKg, 230);
    const bad = await commitDrumExcel([row({ 'Lagged Empty Drum Net Weight Kg': -1 })], actor, 'bad.xlsx');
    assert.equal(bad.updated.length, 0);
    assert.equal((await getDrum(code))?.laggedEmptyDrumNetWeightKg, 230, 'the bad row was rejected, nothing written');
  });

  it('the drum schedule document and its PDF: a lagged row is marked and carries its lagged weight; the PDF is made', async () => {
    const drum = (await getDrum(code))!;
    const facts = new Map([[code, { drumCode: code, emptyWeightKg: 180, outerDiameterMm: 1400, outerWidthMm: 1050, laggedEmptyWeightKg: drum.laggedEmptyDrumNetWeightKg ?? null, laggedOuterDiameterMm: drum.laggedOuterDiameterMm ?? null, laggedOuterWidthMm: drum.laggedOuterWidthMm ?? null }]]);
    const rows = [{ drumCode: code, noOfDrums: 2, cuttingLengthM: 500 }];
    const lagging = buildLineLaggingView({ quotation: 'ON', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: facts, cableWeightKgPerKm: 200 });
    const schedule = { cableTolerancePercent: 1, rows: [{ drumCode: code, noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }] };
    const lagged = buildDrumScheduleDocument([{ lineNumber: 1, cableDescription: 'Cable 1', drumSchedule: schedule, lagging }]);
    assert.deepEqual([lagged.sections[0].rows[0].lagged, lagged.sections[0].rows[0].emptyWeightKg, lagged.sections[0].rows[0].understated], [true, 230, false]);
    const plain = buildDrumScheduleDocument([{ lineNumber: 1, cableDescription: 'Cable 1', drumSchedule: schedule }]);
    assert.equal(plain.sections[0].rows[0].lagged, undefined, 'without lagging the row carries nothing new');
    const pdf = await renderDrumSchedulePdf({ quotationNumber: '', versionNo: 1, customerName: 'Customer', generatedAt: new Date().toISOString(), document: lagged, drumSpecs: [{ ...drum } as never], cables: { 1: { outerDiameterMm: 30, weightKgKm: 200 } } });
    assert.equal(pdf.subarray(0, 4).toString(), '%PDF');
    assert.ok(pdf.length > 1500);
  });

  it('a customer\'s drum schedule is built without lagging (no starred row, no lagged weight, no note); internal readers see it', async () => {
    const drum = (await getDrum(code))!;
    const facts = new Map([[code, { drumCode: code, emptyWeightKg: 180, outerDiameterMm: 1400, outerWidthMm: 1050, laggedEmptyWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null }]]);
    const rows = [{ drumCode: code, noOfDrums: 2, cuttingLengthM: 500 }];
    const lagging = buildLineLaggingView({ quotation: 'ON', state: { choice: 'INHERIT', drumChoices: {} }, rows, drums: facts, cableWeightKgPerKm: 200 });
    assert.equal(lagging.understated, true, 'the internal view is understated: the lagged weight is not entered');
    const schedule = { cableTolerancePercent: 1, rows: [{ drumCode: code, noOfDrums: 2, cuttingLengthM: 500, drumTolerancePercent: 1 }] };
    const documentFor = (actor: { userType?: string }) => buildDrumScheduleDocument([{ lineNumber: 1, cableDescription: 'Cable 1', drumSchedule: schedule, lagging: laggingForScheduleDocument(actor, lagging) }]);
    const internal = documentFor({ userType: 'internal' });
    assert.equal(internal.sections[0].rows[0].lagged, true);
    assert.equal(internal.sections[0].rows[0].understated, true);
    const customer = documentFor({ userType: 'customer' });
    assert.equal(customer.sections[0].rows[0].lagged, undefined, 'no lagged row for a customer');
    assert.equal(customer.sections[0].rows[0].understated, undefined);
    assert.deepEqual(customer, buildDrumScheduleDocument([{ lineNumber: 1, cableDescription: 'Cable 1', drumSchedule: schedule }]), 'the customer\'s document is the one made with no lagging at all');
    void drum;
  });
});

