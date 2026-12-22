import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { drumRowKey } from '../../domain/lagging/laggingChoice';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteSalesTeams, deleteTestInquiries, joinSalesTeam, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { getTechnicalOfficeQuotation, uploadTechnicalOffer } from '../quotationFlowTechnicalRepository';
import { runQuotationFlowAction } from '../quotationFlowService';
import { pricingAlarmLabel } from '../../domain/pricingAlarms';
import { copyInquiryToNewVersion } from '../inquiryPortalLifecycleRepository';
import { readLineLaggingState } from '../../domain/lagging/laggingStorage';
import { getCostingPreview } from '../costingPreviewService';
import { setTechnicalLagging } from './laggingService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-7B on the isolated test database: the Lagging switch at three levels (quotation, cable, drum row), who may change it, the
 * lagged weights and sizes from the Drum Master, the alarm and understated mark when a lagged value is missing, the saved drum
 * plan at Costing done and the Costing alarms. Rows of this file's quotations carry its stamp and are removed at the end.
 */
describe('R13-7B lagging (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LG${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let inquiryId = '';
  let lineIds: string[] = [];

  async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string }> {
    const err = await promise.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string };
  }
  const view = (who: RequestActor = people.engineer) => getTechnicalOfficeQuotation(inquiryId, who);
  const keyOf = (drumCode: string, cut: number) => drumRowKey(drumCode, cut);
  const history = () => getPrisma()!.auditEvent.findMany({ where: { entityId: inquiryId, action: 'LAGGING_SET' }, orderBy: { at: 'asc' } });

  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.engineer2 = await testPerson(stamp, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.salesManager = await testPerson(stamp, 'salesmgr', 'SALES_MANAGER');
    await joinSalesTeam(stamp, people.salesManager, 'LOCAL');
    masters = await seedCostableMasters(stamp);
    const prisma = getPrisma()!;
    // The large drum has its lagged values; the small one has none (so lagging it raises the alarms).
    await prisma.drumMaster.update({ where: { drumCode: masters.drums.large }, data: { laggedEmptyDrumNetWeightKg: 350, laggedOuterDiameterMm: 1850, laggedOuterWidthMm: 1330 } });
    const q = await quotationWithCosting(
      stamp,
      'LAG',
      [
        { materialNumber: masters.material, drums: [{ drumCode: masters.drums.large, noOfDrums: 2, cuttingLengthM: 400 }] },
        { materialNumber: masters.material, drums: [{ drumCode: masters.drums.small, noOfDrums: 1, cuttingLengthM: 300 }, { drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 300 }] },
      ],
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true, stopBeforeRelease: true }
    );
    inquiryId = q.inquiryId;
    lineIds = q.lineIds;
  });

  after(async () => {
    const prisma = getPrisma()!;
    const ids = Object.values(people).map((p) => p.id!);
    await deleteTestInquiries(`INQ-${stamp}`);
    await deleteSalesTeams(stamp);
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('starts off at every level: the plain weights, no alarm, nothing lagged', async () => {
    const t = await view();
    assert.equal(t.lagging?.mode, 'OFF');
    assert.deepEqual([t.lagging?.anyLagged, t.lagging?.issues.length, t.lagging?.understated, t.lagging?.canChange], [false, 0, false, true]);
    for (const l of t.lines) {
      assert.equal(l.lagging?.lagged, false);
      assert.ok(l.lagging?.rows.every((r) => !r.lagged && r.choice === 'INHERIT' && !r.changedHere));
    }
    assert.equal(t.lines[0].lagging?.rows[0].emptyWeightKg, 320, 'the plain empty weight');
  });

  it('the engineer turns the quotation on: lagged drums use the lagged weight and size; the history records it', async () => {
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'ON' }, people.engineer);
    const t = await view();
    assert.equal(t.lagging?.mode, 'ON');
    const row = t.lines[0].lagging!.rows[0];
    assert.deepEqual([row.lagged, row.source, row.emptyWeightKg, row.outerDiameterMm, row.outerWidthMm], [true, 'QUOTATION', 350, 1850, 1330]);
    assert.equal(t.lines[0].lagging?.understated, false);
    const [event] = await history();
    assert.match(event.message ?? '', /whole quotation turned on/);
    assert.equal(event.actorId, people.engineer.id);
  });

  it('a lagged weight or size that is missing: the plain value is used, the alarm names the drum, the total is understated, and Lagging not priced is raised', async () => {
    const t = await view();
    const cable2 = t.lines[1].lagging!;
    const small = cable2.rows.find((r) => r.drumCode === masters!.drums.small)!;
    assert.equal(small.lagged, true);
    assert.equal(small.emptyWeightKg, 180, 'the plain weight stands in, never silently: it is flagged');
    assert.equal(small.understated, true);
    assert.deepEqual(cable2.issues.map((i) => i.message).sort(), [`Lagging size missing for drum ${masters!.drums.small}`, `Lagging weight missing for drum ${masters!.drums.small}`].sort());
    assert.equal(t.lagging?.understated, true);
    assert.deepEqual([...(t.lagging?.alarmCodes ?? [])].sort(), ['LAGGING_NOT_PRICED', 'LAGGING_SIZE_MISSING', 'LAGGING_WEIGHT_MISSING']);
    assert.equal(cable2.rows.find((r) => r.drumCode === masters!.drums.large)!.understated, false);
  });

  it('precedence: a cable off beats the quotation on; a drum on inside it beats the cable; resetting goes back to inheriting; "changed here" says where', async () => {
    await setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[1], choice: 'OFF' }, people.engineer);
    let t = await view();
    assert.deepEqual([t.lines[1].lagging?.lagged, t.lines[1].lagging?.changedHere, t.lines[1].lagging?.issues.length], [false, true, 0], 'cable 2 off: no lagging, so no alarm');
    assert.equal(t.lines[0].lagging?.lagged, true, 'cable 1 still follows the quotation');
    await setTechnicalLagging(inquiryId, { level: 'DRUM', lineId: lineIds[1], drumKey: keyOf(masters!.drums.large, 300), choice: 'ON' }, people.engineer);
    t = await view();
    const rows = t.lines[1].lagging!.rows;
    assert.deepEqual(rows.map((r) => [r.drumCode === masters!.drums.large, r.lagged, r.source, r.changedHere]), [[false, false, 'LINE', false], [true, true, 'DRUM', true]]);
    assert.equal(rows[1].emptyWeightKg, 350);
    // The quotation off does not erase the explicit choices below it.
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'OFF' }, people.engineer);
    t = await view();
    assert.equal(t.lines[0].lagging?.lagged, false);
    assert.equal(t.lines[1].lagging?.rows[1].lagged, true, 'the drum choice survived');
    assert.equal(t.lines[1].lagging?.changedHere, false, 'cable 2 off equals what it now inherits: nothing is changed here');
    // Reset the drum and the cable.
    await setTechnicalLagging(inquiryId, { level: 'DRUM', lineId: lineIds[1], drumKey: keyOf(masters!.drums.large, 300), choice: 'INHERIT' }, people.engineer);
    await setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[1], choice: 'INHERIT' }, people.engineer);
    t = await view();
    assert.deepEqual([t.lines[1].lagging?.choice, t.lines[1].lagging?.rows.map((r) => r.choice)], ['INHERIT', ['INHERIT', 'INHERIT']]);
    const stored = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[1] } });
    assert.equal('lagging' in ((stored.configurationPayload as Record<string, unknown> | null) ?? {}), false, 'back to inherit everywhere: nothing is stored');
    assert.ok((await history()).length >= 6, 'every change is in the history');
  });

  it('quotation on with one cable off and one drum on, and the container study fingerprint changes with the lagged rows', async () => {
    const { loadFingerprintLines, technicalDrumFingerprint } = await import('../technicalContainerStamp');
    const prisma = getPrisma()!;
    const before = technicalDrumFingerprint(await loadFingerprintLines(prisma, inquiryId));
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'ON' }, people.engineer);
    const after = technicalDrumFingerprint(await loadFingerprintLines(prisma, inquiryId));
    assert.notEqual(before, after, 'a lagged drum weighs and measures more: the container result is out of date');
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'OFF' }, people.engineer);
    assert.equal(technicalDrumFingerprint(await loadFingerprintLines(prisma, inquiryId)), before, 'off again: the fingerprint is what it was');
  });

  it('a choice equal to what the level inherits is not stored (no hidden choice): turning the quotation off later turns the cable and the drum off', async () => {
    const prisma = getPrisma()!;
    const payloadOf = async (i: number) => ((await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[i] } })).configurationPayload as Record<string, unknown> | null) ?? {};
    const large = keyOf(masters!.drums.large, 400);
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'ON' }, people.engineer);
    // Cable 1 off (a real choice), then "on" again: the same as the quotation, so it is stored as inherit.
    await setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[0], choice: 'OFF' }, people.engineer);
    assert.deepEqual(readLineLaggingState(await payloadOf(0)).choice, 'OFF');
    await setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[0], choice: 'ON' }, people.engineer);
    assert.equal(readLineLaggingState(await payloadOf(0)).choice, 'INHERIT', 'on equals what the quotation says: nothing pinned');
    // The same for a drum row: off is a choice, on again is not.
    await setTechnicalLagging(inquiryId, { level: 'DRUM', lineId: lineIds[0], drumKey: large, choice: 'OFF' }, people.engineer);
    assert.equal(readLineLaggingState(await payloadOf(0)).drumChoices[large], 'OFF');
    await setTechnicalLagging(inquiryId, { level: 'DRUM', lineId: lineIds[0], drumKey: large, choice: 'ON' }, people.engineer);
    assert.deepEqual(readLineLaggingState(await payloadOf(0)).drumChoices, {}, 'the drum is back to inheriting');
    // Quotation off: nothing stays lagged by a choice nobody meant to keep, and nothing is marked "changed here".
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'OFF' }, people.engineer);
    const t = await view();
    assert.deepEqual([t.lines[0].lagging?.lagged, t.lines[0].lagging?.changedHere, t.lines[0].lagging?.rows.map((r) => [r.lagged, r.changedHere])], [false, false, [[false, false]]]);
    assert.equal('lagging' in (await payloadOf(0)), false, 'nothing is stored on the cable');
    // With the quotation off, "off" is what it inherits (stored as inherit) and "on" is a real choice.
    await setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[0], choice: 'OFF' }, people.engineer);
    assert.equal(readLineLaggingState(await payloadOf(0)).choice, 'INHERIT');
    await setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[0], choice: 'ON' }, people.engineer);
    assert.equal(readLineLaggingState(await payloadOf(0)).choice, 'ON');
    await setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[0], choice: 'INHERIT' }, people.engineer);
    assert.equal('lagging' in (await payloadOf(0)), false, 'back to nothing stored');
    const words = (await history()).map((h) => h.message ?? '');
    assert.ok(words.some((w) => /back to what it inherits/.test(w)), 'the history says it went back to inheriting');
  });

  it('negative: Sales, Costing, an engineer who does not hold the quotation and a missing quotation cannot change it; a manager can', async () => {
    const body = { level: 'QUOTATION', choice: 'ON' };
    assert.equal((await refusal(setTechnicalLagging(inquiryId, body, people.sales))).code, 'FORBIDDEN');
    assert.equal((await refusal(setTechnicalLagging(inquiryId, body, people.costing))).code, 'FORBIDDEN');
    assert.equal((await refusal(setTechnicalLagging(inquiryId, body, people.engineer2))).code, 'INVALID_STATE', 'another engineer: the quotation is not theirs');
    assert.equal((await refusal(setTechnicalLagging('NO-SUCH-QUOTATION', body, people.engineer))).code, 'NOT_FOUND');
    assert.equal((await view()).lagging?.mode, 'OFF', 'nothing changed');
    await setTechnicalLagging(inquiryId, body, people.manager);
    assert.equal((await view()).lagging?.mode, 'ON', 'a Technical Office manager may');
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'OFF' }, people.manager);
  });

  it('negative: a bad level, a bad choice, "inherit" for the quotation, an unknown cable, a drum that is not in the schedule are refused', async () => {
    assert.match((await refusal(setTechnicalLagging(inquiryId, { level: 'SPOOL', choice: 'ON' }, people.engineer))).message, /quotation, a cable or a drum/);
    assert.match((await refusal(setTechnicalLagging(inquiryId, { level: 'LINE', lineId: lineIds[0], choice: 'MAYBE' }, people.engineer))).message, /on, off or inherit/);
    assert.match((await refusal(setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'INHERIT' }, people.engineer))).message, /either on or off/);
    assert.equal((await refusal(setTechnicalLagging(inquiryId, { level: 'LINE', lineId: 'no-such-line', choice: 'ON' }, people.engineer))).code, 'NOT_FOUND');
    assert.equal((await refusal(setTechnicalLagging(inquiryId, { level: 'DRUM', lineId: lineIds[0], drumKey: 'NOPE@1', choice: 'ON' }, people.engineer))).code, 'NOT_FOUND');
    assert.equal((await refusal(setTechnicalLagging(inquiryId, { level: 'DRUM', lineId: lineIds[0], choice: 'ON' }, people.engineer))).code, 'NOT_FOUND', 'no drum key');
  });

  it('Costing done with lagging on: nothing is refused; the saved plan carries the lagged weights; the line records the alarms', async () => {
    const prisma = getPrisma()!;
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'ON' }, people.engineer);
    for (const [i, lineId] of lineIds.entries()) {
      await uploadTechnicalOffer(inquiryId, lineId, { fileName: `tds-${i + 1}.pdf`, mimeType: 'application/pdf', contentBase64: Buffer.from('%PDF-1 test').toString('base64') }, people.engineer);
    }
    await runQuotationFlowAction(inquiryId, { action: 'release' }, people.engineer);
    // Costing's cost preview shows the same alarms as warnings on the cable rows, each naming its drum; none of them stops Costing done.
    const preview = await getCostingPreview(inquiryId, people.costing);
    const notPriced = pricingAlarmLabel('LAGGING_NOT_PRICED');
    assert.deepEqual(preview.lines[0].warnings.filter((w) => /agging/.test(w)), [notPriced], 'cable 1: its lagged drum has its values, so only the missing price');
    const second = preview.lines[1].warnings.filter((w) => /agging/.test(w));
    assert.ok(second.includes(notPriced));
    assert.ok(second.includes(`Lagging weight missing for drum ${masters!.drums.small}`), JSON.stringify(second));
    assert.ok(second.includes(`Lagging size missing for drum ${masters!.drums.small}`), JSON.stringify(second));
    assert.ok(!second.some((w) => w.includes(masters!.drums.large) && /missing/.test(w)), 'the drum that has its lagged values is not named');
    const done = await runQuotationFlowAction(inquiryId, { action: 'costing_complete' }, people.costing);
    assert.equal(done.stage, 'SALES', 'Costing finished: a missing lagged value or the missing lagging price never refuses it');
    const lines = await prisma.commercialInquiryLine.findMany({ where: { id: { in: lineIds } }, orderBy: { lineNumber: 'asc' } });
    assert.ok(lines.every((l) => l.v2CurrentDrumPlanId));
    // Cable 1: the large drum is lagged with its lagged weight: only "not priced".
    assert.deepEqual(lines[0].alarmCodes, ['LAGGING_NOT_PRICED']);
    // Cable 2: the small drum is lagged with no lagged values.
    assert.deepEqual([...(lines[1].alarmCodes as string[])].sort(), ['LAGGING_NOT_PRICED', 'LAGGING_SIZE_MISSING', 'LAGGING_WEIGHT_MISSING']);
    const plan1 = await prisma.v2DrumPlanLine.findMany({ where: { drumPlan: { id: lines[0].v2CurrentDrumPlanId! } } });
    assert.ok(plan1.length > 0 && plan1.every((l) => l.lagged === true));
    assert.ok(plan1.every((l) => Number(l.emptyDrumNetWeightKg) === 350), 'the plan holds the lagged empty weight');
    assert.ok(plan1.every((l) => Math.abs(Number(l.grossLoadedDrumWeightKg) - (Number(l.cableWeightKg) + 350)) < 0.01), 'and the gross weight on it');
    const plan2 = await prisma.v2DrumPlanLine.findMany({ where: { drumPlan: { id: lines[1].v2CurrentDrumPlanId! } }, orderBy: { lineNo: 'asc' } });
    const smallRow = plan2.find((l) => l.drumCode === masters!.drums.small)!;
    assert.equal(smallRow.lagged, true);
    assert.equal(Number(smallRow.emptyDrumNetWeightKg), 180, 'the plain weight stands in, with the issue kept on the row');
    assert.match(JSON.stringify(smallRow.laggingIssues), /Lagging weight missing for drum/);
  });

  it('a new version of the quotation keeps the lagging choices and the Packing of each cable', async () => {
    const prisma = getPrisma()!;
    // What the engineer set: quotation on (above); cable 2 off with one drum on; and cable 1 with Packing on.
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[0] }, data: { packingEnabled: true, packingType: 'COIL', coilType: 'PLYWOOD_SPOOL', reelCode: 'PWD02', packingPlan: { source: 'AUTO' } } });
    const { withLineLaggingState } = await import('../../domain/lagging/laggingStorage');
    const second = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[1] } });
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { configurationPayload: withLineLaggingState(second.configurationPayload, { choice: 'OFF', drumChoices: { [keyOf(masters!.drums.large, 300)]: 'ON' } }) as never } });
    const copy = (await copyInquiryToNewVersion(inquiryId, people.sales, { mode: 'STAFF' })) as { id?: string; inquiry?: { id: string } };
    const newId = copy.id ?? copy.inquiry?.id;
    assert.ok(newId, 'the new version exists');
    const header = await prisma.commercialInquiry.findUniqueOrThrow({ where: { id: newId! }, include: { lines: { orderBy: { lineNumber: 'asc' } } } });
    assert.equal((header.commercialMetadata as Record<string, unknown>).laggingMode, 'ON', 'the quotation\'s choice travels');
    const { readLineLaggingState } = await import('../../domain/lagging/laggingStorage');
    assert.deepEqual(readLineLaggingState(header.lines[1].configurationPayload), { choice: 'OFF', drumChoices: { [keyOf(masters!.drums.large, 300)]: 'ON' } }, 'the cable and drum choices travel');
    assert.deepEqual([header.lines[0].packingEnabled, header.lines[0].packingType, header.lines[0].coilType, header.lines[0].reelCode], [true, 'COIL', 'PLYWOOD_SPOOL', 'PWD02'], 'so does the Packing of the cable');
    assert.equal(header.lines[1].packingEnabled, false);
  });
});
