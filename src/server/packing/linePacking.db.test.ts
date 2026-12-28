import assert from 'node:assert/strict';
import { repinLinesToLatest } from '../cableVersions/cableVersionTestSupport';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import { PACKING_ALARM } from '../../domain/packing/packingAlarms';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from '../db';
import { startPackingRulesNow } from '../../testSupport/masterFixtures';
import { ensureIdentitySeed } from '../identityService';
import { getTechnicalOfficeQuotation, suggestTechnicalOfficeDrums } from '../quotationFlowTechnicalRepository';
import { listLinePackingChoices, setTechnicalLinePacking } from './linePackingService';
import { createPackingOption, savePalletSetting } from './packingMasterService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-7A, the Packing button of a cable (isolated test database): off by default and then exactly today's drum behaviour;
 * on = the packing distributed by the sheet; chosen by hand (drums and packings mixed); a missing rule, weight or price is an
 * alarm and never a stop; only the engineer who holds the quotation changes it.
 */
describe('R13-7A the Packing button of a cable (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `LP${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let inquiryId = '';
  let lineId = '';

  async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string }> {
    const err = await promise.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string };
  }
  const line = async () => (await getTechnicalOfficeQuotation(inquiryId, people.engineer)).lines.find((l) => l.id === lineId)!;
  const codes = (p: { alarms: Array<{ code: string }> } | null) => (p?.alarms ?? []).map((a) => a.code);

  before(async () => {
    await ensureIdentitySeed();
    await startPackingRulesNow(getPrisma()!);
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.engineer2 = await testPerson(stamp, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.procurement = await testPerson(stamp, 'proc', 'PROCUREMENT_USER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.planning = await testPerson(stamp, 'plan', 'PLANNING_USER');
    const prisma = getPrisma()!;
    masters = await seedCostableMasters(stamp);
    // The fixture cable becomes a plain single core 1x2.5 (copper, PVC, no sheath): table 1 of the sheet.
    await prisma.cableMaster.update({ where: { materialNumber: masters.material }, data: { conductor: 'Copper', cores: '1', conductorSize: '2.5', insulation: 'PVC', sheath: null, screen: null, armour: null, description: `H07V-K 1x2.5 ${stamp}` } });
    ({ inquiryId, lineIds: [lineId] } = (await quotationWithCosting(
      stamp,
      'PACK',
      [{ materialNumber: masters.material, drums: [{ drumCode: masters.drums.large, noOfDrums: 1, cuttingLengthM: 1000 }] }],
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true, stopBeforeRelease: true }
    )) as unknown as { inquiryId: string; lineIds: string[] });
    await prisma.commercialInquiryLine.update({ where: { id: lineId }, data: { requestedLengthMeters: 5000, cuttingLengthMeters: 500 } });
  });

  after(async () => {
    const prisma = getPrisma()!;
    const ids = Object.values(people).map((p) => p.id!);
    await prisma.packingOption.deleteMany({ where: { createdBy: { in: ids } } });
    await prisma.packingPalletSetting.deleteMany({ where: { createdBy: { in: ids } } });
    const latest = await prisma.packingPalletSetting.findFirst({ orderBy: { versionNo: 'desc' } });
    if (latest?.validTo) await prisma.packingPalletSetting.update({ where: { id: latest.id }, data: { validTo: null } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('starts off for every cable: no plan, the drums as before', async () => {
    const l = await line();
    assert.deepEqual([l.packing?.enabled, l.packing?.plan], [false, null]);
    assert.ok(l.drumSchedule, 'the drum schedule is untouched');
  });

  it('on: 5000 m of 1x2.5 cut at 500 m is 10 plywood spools PWD02 on 1 pallet; the line stores type, coil type and reel', async () => {
    const view = await setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer);
    assert.equal(view.plan?.rows[0].code, 'PWD02');
    assert.equal(view.plan?.rows[0].pieces, 10);
    assert.equal(view.plan?.rows[0].pallets, 1);
    const row = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } });
    assert.deepEqual([row.packingEnabled, row.packingType, row.coilType, row.reelCode], [true, 'COIL', 'PLYWOOD_SPOOL', 'PWD02']);
    assert.equal(Number(row.requestedLengthMeters), 5000, 'the ordered length is never changed');
    const shown = await line();
    assert.equal(shown.packing?.plan?.totalPieces, 10);
    assert.ok(codes(shown.packing?.plan ?? null).includes(PACKING_ALARM.ITEM_WEIGHT_MISSING), 'a missing empty weight is an alarm, not a refusal');
  });

  it('the plan follows the line: a new cutting length gives the new distribution at once', async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiryLine.update({ where: { id: lineId }, data: { cuttingLengthMeters: 100 } });
    const l = await line();
    assert.equal(l.packing?.plan?.rows[0].code, 'CSP03');
    assert.equal(l.packing?.plan?.rows[0].pieces, 50);
    await prisma.commercialInquiryLine.update({ where: { id: lineId }, data: { cuttingLengthMeters: 150 } });
    const none = await line();
    assert.equal(none.packing?.plan?.rows.length, 0);
    assert.deepEqual(codes(none.packing?.plan ?? null), [PACKING_ALARM.NO_PIECE_LENGTH], 'no listed piece length fits: an alarm, no result, nothing changed');
    await prisma.commercialInquiryLine.update({ where: { id: lineId }, data: { cuttingLengthMeters: 500 } });
  });

  it('off again: the columns are cleared and the drum plan and the drum suggestion are exactly what they were', async () => {
    const before = await suggestTechnicalOfficeDrums(inquiryId, lineId, { totalLengthM: 5000 }, people.engineer);
    const scheduleBefore = JSON.stringify((await line()).drumSchedule);
    const off = await setTechnicalLinePacking(inquiryId, lineId, { enabled: false }, people.engineer);
    assert.equal(off.enabled, false);
    const row = await getPrisma()!.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineId } });
    assert.deepEqual([row.packingEnabled, row.packingType, row.coilType, row.reelCode, row.packingPlan], [false, null, null, null, null]);
    assert.equal(JSON.stringify((await line()).drumSchedule), scheduleBefore);
    assert.deepEqual(await suggestTechnicalOfficeDrums(inquiryId, lineId, { totalLengthM: 5000 }, people.engineer), before);
  });

  it('the packing choices follow the engineer rule: Sales, Procurement, Costing and Planning cannot read them, the Technical Office can', async () => {
    for (const who of ['sales', 'procurement', 'costing', 'planning'] as const) {
      const err = await refusal(listLinePackingChoices(inquiryId, lineId, people[who]));
      assert.equal(err.code, 'FORBIDDEN', `${who} is refused`);
    }
    assert.ok((await listLinePackingChoices(inquiryId, lineId, people.engineer)).drums.length > 0, 'the engineer reads the list');
    assert.ok((await listLinePackingChoices(inquiryId, lineId, people.manager)).drums.length > 0, 'the manager reads the list');
  });

  it('by hand: drums and packings in one list; spools and a drum can be mixed on one cable', async () => {
    const choices = await listLinePackingChoices(inquiryId, lineId, people.engineer);
    assert.ok(choices.drums.some((d) => d.code === masters!.drums.large));
    assert.ok(choices.packings.some((p) => p.code === 'PWD02' && p.coilType === 'PLYWOOD_SPOOL'));
    assert.ok(choices.packings.some((p) => p.coilType === 'AIR_COIL'));
    const keys = [...choices.drums, ...choices.packings].flatMap((c) => Object.keys(c));
    assert.ok(keys.every((k) => !/price|cost/i.test(k)), 'no price field in the list');
    const view = await setTechnicalLinePacking(
      inquiryId,
      lineId,
      { enabled: true, rows: [{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 8 }, { packingKind: 'DRUM', code: masters!.drums.large, pieceLengthM: 1000, pieces: 1 }] },
      people.engineer
    );
    assert.equal(view.source, 'MANUAL');
    assert.deepEqual(view.plan?.rows.map((r) => r.packingKind), ['COIL', 'DRUM']);
    assert.equal(view.reelCode, 'PWD02');
    const back = await setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer);
    assert.equal(back.source, 'AUTO');
  });

  it('negative: an unknown reel, a wrong coil type, a zero count, a coil row without a code and a row that is not a list are refused', async () => {
    const send = (rows: unknown) => setTechnicalLinePacking(inquiryId, lineId, { enabled: true, rows }, people.engineer);
    assert.match((await refusal(send([{ packingKind: 'DRUM', code: 'NO-SUCH-DRUM' }]))).message, /not in the Drum Master/);
    assert.match((await refusal(send([{ packingKind: 'COIL', code: 'NO-SUCH-SPOOL' }]))).message, /not in the packing list/);
    assert.match((await refusal(send([{ packingKind: 'COIL', coilType: 'AIR_COIL', code: 'PWD02' }]))).message, /plywood spool/);
    assert.match((await refusal(send([{ packingKind: 'COIL', code: 'PWD02', pieces: 0 }]))).message, /whole number above zero/);
    assert.match((await refusal(send([{ packingKind: 'COIL', code: '' }]))).message, /choose a spool or coil/);
    assert.match((await refusal(send('PWD02'))).message, /must be a list/);
    assert.match((await refusal(setTechnicalLinePacking(inquiryId, lineId, { enabled: 'yes' }, people.engineer))).message, /on or off/);
  });

  it('negative: Sales, an engineer who does not hold the quotation, and a missing quotation cannot change it; a manager may', async () => {
    assert.equal((await refusal(setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.sales))).code, 'FORBIDDEN');
    assert.equal((await refusal(setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer2))).code, 'INVALID_STATE');
    assert.equal((await refusal(setTechnicalLinePacking('NO-SUCH-QUOTATION', lineId, { enabled: true }, people.engineer))).code, 'NOT_FOUND');
    assert.equal((await setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.manager)).enabled, true);
  });

  it('a size with no rule: still usable, the alarm "No packing rule for this cable size", and the engineer chooses by hand', async () => {
    const prisma = getPrisma()!;
    await prisma.cableMaster.update({ where: { materialNumber: masters!.material }, data: { conductorSize: '300' } });
    await repinLinesToLatest(prisma, masters!.material); // R13-10A: the line follows the cable only when it is moved to the latest version
    const l = await line();
    assert.equal(l.packing?.plan?.rows.length, 0);
    assert.equal(l.packing?.plan?.alarms[0].message, 'No packing rule for this cable size');
    const manual = await setTechnicalLinePacking(inquiryId, lineId, { enabled: true, rows: [{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 10 }] }, people.engineer);
    assert.equal(manual.plan?.rows.length, 1);
    await prisma.cableMaster.update({ where: { materialNumber: masters!.material }, data: { conductorSize: '2.5' } });
    await repinLinesToLatest(prisma, masters!.material); // R13-10A: the line follows the cable only when it is moved to the latest version
    await setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer);
  });

  it('a drum rule restricts the drum suggestion to its reels while Packing is on, and not when it is off', async () => {
    const unrestricted = await suggestTechnicalOfficeDrums(inquiryId, lineId, { totalLengthM: 5000 }, people.engineer);
    await createPackingOption({ packingKind: 'DRUM', drumCode: masters!.drums.small, sizeLabel: '1x2.5' }, people.manager);
    // The rule starts at the database client's clock, which can be a millisecond ahead of this process.
    await new Promise((resolve) => setTimeout(resolve, 10));
    const on = await suggestTechnicalOfficeDrums(inquiryId, lineId, { totalLengthM: 5000 }, people.engineer).then((r) => r, (e: Error) => e);
    if (on instanceof Error) {
      assert.match(on.message, /drum|length|fit/i, 'with only the small drum allowed the plan may not fit; the refusal is the optimizer\'s own words');
    } else {
      assert.ok(on.rows.every((r) => r.drumCode === masters!.drums.small), 'only the allowed reel is proposed');
    }
    await setTechnicalLinePacking(inquiryId, lineId, { enabled: false }, people.engineer);
    assert.deepEqual(await suggestTechnicalOfficeDrums(inquiryId, lineId, { totalLengthM: 5000 }, people.engineer), unrestricted, 'off: today\'s suggestion, unrestricted');
  });

  it('a pallet that would carry more than its known payload is refused; a missing weight never is', async () => {
    await savePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800, maxPayloadKg: 1 }, people.manager);
    const err = await refusal(setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer));
    assert.equal(err.code, 'VALIDATION_FAILED');
    assert.match(err.message, /over the pallet payload/);
    await savePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800 }, people.manager);
    assert.equal((await setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer)).enabled, true);
  });

  it('by hand: pieces per pallet come from the rules of THIS cable (1x16 with PWD04 at 100 m is 56 a pallet)', async () => {
    const prisma = getPrisma()!;
    await prisma.cableMaster.update({ where: { materialNumber: masters!.material }, data: { conductorSize: '16' } });
    await repinLinesToLatest(prisma, masters!.material); // R13-10A: the line follows the cable only when it is moved to the latest version
    await prisma.commercialInquiryLine.update({ where: { id: lineId }, data: { requestedLengthMeters: 5600, cuttingLengthMeters: 100 } });
    try {
      const view = await setTechnicalLinePacking(inquiryId, lineId, { enabled: true, rows: [{ packingKind: 'COIL', code: 'PWD04', pieceLengthM: 100, pieces: 56 }] }, people.engineer);
      assert.equal(view.plan?.rows[0].piecesPerPallet, 56, 'the 1x16 row, not the 72 of the 1x10 row');
      assert.equal(view.plan?.rows[0].pallets, 1);
      // PWD04 at 500 m is listed for 1x1.5, not for 1x16: no count and the existing alarm.
      const other = await setTechnicalLinePacking(inquiryId, lineId, { enabled: true, rows: [{ packingKind: 'COIL', code: 'PWD04', pieceLengthM: 500, pieces: 11 }] }, people.engineer);
      assert.equal(other.plan?.rows[0].piecesPerPallet, null);
      assert.ok(codes(other.plan).includes(PACKING_ALARM.PIECES_PER_PALLET_MISSING));
    } finally {
      await prisma.cableMaster.update({ where: { materialNumber: masters!.material }, data: { conductorSize: '2.5' } });
      await repinLinesToLatest(prisma, masters!.material); // R13-10A: the line follows the cable only when it is moved to the latest version
      await prisma.commercialInquiryLine.update({ where: { id: lineId }, data: { requestedLengthMeters: 5000, cuttingLengthMeters: 500 } });
      await setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer);
    }
  });

  it('by hand with several rows: each spool or coil row says its pieces, and the covered length is compared with the order', async () => {
    const drum = masters!.drums.large;
    const send = (rows: unknown) => setTechnicalLinePacking(inquiryId, lineId, { enabled: true, rows }, people.engineer);
    // A drum, then a spool with no pieces: refused (the spool would be given the whole order a second time).
    assert.match((await refusal(send([{ packingKind: 'DRUM', code: drum }, { packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500 }]))).message, /how many pieces/);
    // The same spool alone may still leave its pieces to the order.
    assert.equal((await send([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500 }])).plan?.rows[0].pieces, 10);
    // 8 spools of 500 m and a drum with no figures cover 4000 of 5000 m.
    const short = await send([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 8 }, { packingKind: 'DRUM', code: drum }]);
    assert.ok(codes(short.plan).includes(PACKING_ALARM.LENGTH_DIFFERS));
    // With a drum that holds the 1000 m left, the order is covered.
    const whole = await send([{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 8 }, { packingKind: 'DRUM', code: drum, pieceLengthM: 1000, pieces: 1 }]);
    assert.ok(!codes(whole.plan).includes(PACKING_ALARM.LENGTH_DIFFERS));
    await setTechnicalLinePacking(inquiryId, lineId, { enabled: true }, people.engineer);
  });

  it('a cable that is not in the Cable Master is read the same way on save and on the page: its weight refuses an over-payload hand choice', async () => {
    const prisma = getPrisma()!;
    // A custom cable: copper, 1 core, 2.5 mm2, 4000 kg/km (a spool of 500 m carries 2000 kg of cable).
    const custom = await prisma.commercialInquiryLine.create({
      data: {
        inquiryId,
        lineNumber: 2,
        cableDescription: `Custom cable ${stamp}`,
        requestedLengthMeters: 1000,
        cuttingLengthMeters: 500,
        requestedQuantity: 1,
        status: 'CABLE_VALIDATED',
        configurationPayload: { cableSpec: { params: { conductor: 'Copper', cores: 1, sizeMm2: 2.5 }, origin: 'MANUAL' }, outerDiameterMm: 20, approxWeightKgKm: 4000 },
      },
    });
    await createPackingOption({ packingKind: 'COIL', coilType: 'PLYWOOD_SPOOL', itemCode: 'PWD02', sizeLabel: '1x2.5', pieceLengthM: 500, piecesPerPallet: 48 }, people.manager);
    try {
      await savePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800, maxPayloadKg: 1000 }, people.manager);
      const err = await refusal(setTechnicalLinePacking(inquiryId, custom.id, { enabled: true, rows: [{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 2 }] }, people.engineer));
      assert.equal(err.code, 'VALIDATION_FAILED');
      assert.match(err.message, /over the pallet payload/);
      // One spool (2000 kg) is over the payload too; under a larger payload the same choice is saved and the page shows the weights.
      await savePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800, maxPayloadKg: 5000 }, people.manager);
      const saved = await setTechnicalLinePacking(inquiryId, custom.id, { enabled: true, rows: [{ packingKind: 'COIL', code: 'PWD02', pieceLengthM: 500, pieces: 2 }] }, people.engineer);
      assert.equal(saved.plan?.rows[0].piecesPerPallet, 48);
      const shown = (await getTechnicalOfficeQuotation(inquiryId, people.engineer)).lines.find((l) => l.id === custom.id)!;
      assert.equal(shown.packing?.plan?.cableWeightKg, 4000, 'the page reads the same cable weight as the save');
    } finally {
      await savePalletSetting({ maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800 }, people.manager);
    }
  });
});
