import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from '../db';
import { startPackingRulesNow } from '../../testSupport/masterFixtures';
import { ensureIdentitySeed } from '../identityService';
import { addContainerSafetyVersion, listContainerSafety, retireContainerSafetyVersion, verifyContainerSafetyVersion } from '../packing/containerSafetyService';
import { addDrumSafetyVersion, retireDrumSafetyVersion, verifyDrumSafetyVersion } from '../packing/drumSafetyService';
import { savePalletSetting } from '../packing/packingMasterService';
import { setTechnicalLinePacking } from '../packing/linePackingService';
import { setTechnicalLagging } from '../lagging/laggingService';
import { getTechnicalOfficeQuotation } from '../quotationFlowTechnicalRepository';
import { getQuotationTechnicalSummary, technicalSummaryLine } from '../quotationFlowReleaseSummary';
import { loadFingerprintLines, technicalDrumFingerprint } from '../technicalContainerStamp';
import { getTechnicalContainerStudy, MAX_UNITS_PER_CONTAINER, PLAN_AUDIT_ACTION, saveTechnicalContainerPlan } from './containerStudyService';
import { clearStudyPlanCache, studyPlanCacheStats } from './studyPlanCache';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-8A, the container study on the server (isolated test database): the study is worked out from the quotation's own data and
 * reading it writes nothing; a plan is saved only after the same checks on the server's own data (the browser is not trusted);
 * FINAL needs every value; a stacked plan needs the engineer's confirmation and never goes over CANNOT STACK; a plan that is not
 * the recommended one needs a reason; only the engineer who holds the quotation (or a manager) saves; every save stays in the
 * history; a plan saved before this step reads as a legacy plan.
 */
describe('R13-8A the container study (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CS${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let inquiryId = '';
  let lineIds: string[] = [];
  const stackDrums = { medium: `ST-M-${stamp}`, small: `ST-S-${stamp}` };

  async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string; details?: Record<string, unknown> }> {
    const err = await promise.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string; details?: Record<string, unknown> };
  }
  const study = (actor = people.engineer, stuffing?: string) => getTechnicalContainerStudy(inquiryId, actor, { stuffing });
  const history = async () => getPrisma()!.auditEvent.count({ where: { entityId: inquiryId, action: PLAN_AUDIT_ACTION } });

  before(async () => {
    await ensureIdentitySeed();
    await startPackingRulesNow(getPrisma()!);
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.engineer2 = await testPerson(stamp, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    const prisma = getPrisma()!;
    masters = await seedCostableMasters(stamp);
    // The fixture cable as a plain single core 1x2.5 (copper, PVC, no sheath), 3400 kg/km: its drums are small enough to stack.
    await prisma.cableMaster.update({ where: { materialNumber: masters.material }, data: { conductor: 'Copper', cores: '1', conductorSize: '2.5', insulation: 'PVC', sheath: null, screen: null, armour: null, description: `H07V-K 1x2.5 ${stamp}` } });
    for (const [code, flange, width, tare] of [[stackDrums.medium, 1000, 800, 80], [stackDrums.small, 900, 700, 60]] as const) {
      await prisma.drumMaster.create({
        data: { drumCode: code, drumType: 'Wooden', description: `Stack test ${flange}`, flange, barrel: 400, innerWidth: width - 40, outerWidth: width, capacity: 1000, maxWeight: 2000, emptyDrumNetWeightKg: tare, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', sourceBatch: stamp },
      });
    }
    ({ inquiryId, lineIds } = (await quotationWithCosting(
      stamp,
      'STUDY',
      [
        { materialNumber: masters.material, drums: [{ drumCode: stackDrums.medium, noOfDrums: 4, cuttingLengthM: 100 }, { drumCode: stackDrums.small, noOfDrums: 4, cuttingLengthM: 100 }] },
        { materialNumber: masters.material, drums: [{ drumCode: masters.drums.small, noOfDrums: 2, cuttingLengthM: 300 }] },
      ],
      { sales: people.sales, engineer: people.engineer },
      { engineerSavesDrums: true, stopBeforeRelease: true }
    )) as unknown as { inquiryId: string; lineIds: string[] });
  });

  after(async () => {
    const prisma = getPrisma()!;
    const ids = Object.values(people).map((p) => p.id!);
    await prisma.containerSafetySpecVersion.deleteMany({ where: { createdBy: { in: ids } } });
    await prisma.packingPalletSetting.deleteMany({ where: { createdBy: { in: ids } } });
    // A pallet version this file saved closed the one before it: that one is open again (the seeded setting is back in force).
    const latestPallet = await prisma.packingPalletSetting.findFirst({ orderBy: { versionNo: 'desc' } });
    if (latestPallet && latestPallet.validTo) await prisma.packingPalletSetting.update({ where: { id: latestPallet.id }, data: { validTo: null } });
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    // The manufacturer versions the stale test entered for its own drum (retired is not deleted): its rows go with it.
    await prisma.drumSafetyProfileVersion.deleteMany({ where: { profile: { drumCode: { in: Object.values(stackDrums) } } } });
    await prisma.drumSafetyProfile.deleteMany({ where: { drumCode: { in: Object.values(stackDrums) } } });
    await prisma.drumMaster.deleteMany({ where: { drumCode: { in: Object.values(stackDrums) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });

  it('works the study out on the server: PRELIMINARY plans on one layer, 40OT planned, stacked variants offered, door and floor data listed as missing; reading saves nothing', async () => {
    const before = await history();
    const s = await study();
    assert.equal(before, 0);
    assert.equal(s.units.length, 10, '4 + 4 + 2 drums, one unit each');
    assert.ok(s.options.length >= 4, s.options.map((o) => o.key).join(','));
    for (const key of ['SINGLE-20STD', 'SINGLE-40STD', 'SINGLE-40HQ', 'SINGLE-40OT']) assert.ok(s.options.some((o) => o.key === key), `${key} is planned`);
    assert.ok(s.recommendedKey && s.options[0].key === s.recommendedKey && s.options[0].recommended);
    for (const o of s.options) {
      assert.equal(o.plan.state, 'PRELIMINARY', `${o.key}: door and floor data are not in the code`);
      assert.ok(o.plan.arrangement.containers.every((c) => c.units.every((u) => u.layer === 1)), `${o.key} is one layer`);
    }
    const missing = s.options[0].plan.missingData.join(' | ');
    for (const need of [/Door width/, /Door height/, /Loading clearance/, /Floor uniform load rating/, /Floor concentrated load rating/]) assert.match(missing, need);
    assert.ok(s.options.some((o) => o.stacked), 'drums that can go two high are offered as a stacked variant');
    assert.match(s.stackingBasisNote, /Calculated from size and weight; no manufacturer load rating/);
    assert.equal(s.saved, null);
    assert.equal(s.canEdit, true);
    assert.equal(await history(), 0, 'reading wrote nothing');
    assert.equal((await study(people.sales)).canEdit, false, 'Sales reads the study but cannot save');
    assert.equal((await study(people.engineer, 'Forklifting')).stuffing, 'Forklifting');
  });

  it('O32: the four types carry a published door opening as an unverified draft (version 2) beside their verified size (version 1); the study uses it as a limit and lists it as not verified, so no plan is FINAL', async () => {
    const list = await listContainerSafety(people.manager);
    const doors: Record<string, [number, number]> = { '20STD': [2340, 2292], '40STD': [2340, 2292], '40HQ': [2340, 2597], '40OT': [2340, 2276] };
    for (const c of list.containers) {
      const v1 = c.versions.find((v) => v.versionNo === 1)!;
      const v2 = c.versions.find((v) => v.versionNo === 2)!;
      assert.equal(v1.status, 'VERIFIED', `${c.typeCode}: the verified size is untouched`);
      assert.equal(v1.doorWidthMm, null, `${c.typeCode}: nothing was put on the verified version`);
      assert.deepEqual([v2.status, v2.doorWidthMm, v2.doorHeightMm, v2.sourceRef], ['DRAFT', doors[c.typeCode][0], doors[c.typeCode][1], 'Hapag-Lloyd published specification, example values, not verified by Energya'], c.typeCode);
      assert.deepEqual([v2.payloadKg, v2.internalLengthMm, v2.internalWidthMm, v2.internalHeightMm], [v1.payloadKg, v1.internalLengthMm, v1.internalWidthMm, v1.internalHeightMm], `${c.typeCode}: the draft copies the verified size`);
    }
    const s = await study();
    const missing = s.options[0].plan.missingData.join(' | ');
    assert.match(missing, /Door width \(container [0-9A-Z]+\): 2340 mm from a published specification is used as a limit; it is not verified/);
    assert.match(missing, /Door height \(container [0-9A-Z]+\): (2292|2597) mm from a published specification/);
    assert.ok(s.options.every((o) => o.plan.state === 'PRELIMINARY'), 'with the door unverified and the floor ratings missing no plan is FINAL');
  });

  it('saves the recommended plan as PRELIMINARY with the state the server worked out; the history and the release summary follow', async () => {
    const s = await study();
    const rec = s.options.find((o) => o.recommended)!;
    const saved = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: rec.plan.arrangement, requestedState: 'PRELIMINARY' });
    assert.equal(saved.saved?.kind, 'VERIFIED');
    assert.equal(saved.saved?.state, 'PRELIMINARY');
    assert.equal(saved.saved?.isRecommended, true);
    assert.equal(saved.saved?.stale, false);
    assert.ok(saved.saved && saved.saved.missingData.length > 0);
    assert.equal(saved.history.length, 1);
    assert.equal(saved.history[0].by, people.engineer.name);
    const summary = await getQuotationTechnicalSummary(inquiryId);
    assert.equal(summary?.containers, saved.saved?.containers, 'the release summary reads the saved plan');
    assert.equal(summary?.containerState, 'PRELIMINARY');
    assert.match(technicalSummaryLine(summary), /preliminary\)/, 'the notices and the Costing and Sales views say the plan is preliminary');
    const view = await getTechnicalOfficeQuotation(inquiryId, people.engineer);
    assert.equal(view.containerStudy?.plan?.containers, saved.saved?.containers);
  });

  it('a FINAL plan is refused while anything is missing, and the missing data comes back as a list', async () => {
    const s = await study();
    const rec = s.options.find((o) => o.recommended)!;
    const err = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: rec.plan.arrangement, requestedState: 'FINAL' }));
    assert.equal(err.code, 'VALIDATION_FAILED');
    assert.match(err.message, /A FINAL plan needs every value and every check/);
    const list = (err.details?.missingData ?? []) as string[];
    assert.ok(list.length > 0 && list.some((m) => /Door width/.test(m)), list.join(' | '));
  });

  it('the browser is not trusted: a drum that is not on the quotation, a drum missing, a drum twice and a hand-made container type are refused', async () => {
    const s = await study();
    const arr = JSON.parse(JSON.stringify(s.options.find((o) => o.recommended)!.plan.arrangement)) as typeof s.options[0]['plan']['arrangement'];
    const save = (a: unknown) => saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: a });
    const withUnit = (u: unknown) => ({ ...arr, containers: [{ ...arr.containers[0], units: [...arr.containers[0].units, u] }, ...arr.containers.slice(1)] });
    assert.match((await refusal(save(withUnit({ unitId: 'invented-drum', layer: 1 })))).message, /invented-drum is not a drum or pallet of this quotation/);
    const dropped = { ...arr, containers: [{ ...arr.containers[0], units: arr.containers[0].units.slice(1) }, ...arr.containers.slice(1)] };
    assert.match((await refusal(save(dropped))).message, /is in no container/);
    assert.match((await refusal(save(withUnit(arr.containers[0].units[0])))).message, /more than one place/);
    assert.match((await refusal(save({ ...arr, containers: [{ typeCode: '45HC', units: [] }] }))).message, /45HC is not a container type/);
    assert.match((await refusal(save({ containers: [] }))).message, /no containers/);
  });

  it('an arrangement is limited in size: more than the technical limit of drums and pallets in one container is refused', async () => {
    const s = await study();
    const arr = JSON.parse(JSON.stringify(s.options.find((o) => o.recommended)!.plan.arrangement)) as typeof s.options[0]['plan']['arrangement'];
    const many = Array.from({ length: MAX_UNITS_PER_CONTAINER + 1 }, (_, i) => ({ unitId: `filler-${i}`, layer: 1 }));
    const err = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: { ...arr, containers: [{ ...arr.containers[0], units: many }] } }));
    assert.match(err.message, /too many drums and pallets/);
    assert.equal(err.code, 'VALIDATION_FAILED');
  });

  it('the study read keeps its plans for a short time per quotation fingerprint; another stuffing mode is its own entry; saving works them out afresh', async () => {
    clearStudyPlanCache();
    const first = await study(people.engineer, 'Rolling');
    assert.deepEqual([studyPlanCacheStats.hits, studyPlanCacheStats.misses], [0, 1]);
    const again = await study(people.engineer, 'Rolling');
    assert.deepEqual([studyPlanCacheStats.hits, studyPlanCacheStats.misses], [1, 1], 'the second read of the same quotation is served from the kept plans');
    assert.deepEqual(again.options.map((o) => o.key), first.options.map((o) => o.key));
    await study(people.engineer, 'Forklifting');
    assert.equal(studyPlanCacheStats.misses, 2, 'the other stuffing mode is worked out on its own');
    await study(people.sales, 'Rolling').catch(() => null);
    const before = studyPlanCacheStats.misses;
    const arr = first.options.find((o) => o.recommended)!.plan.arrangement;
    await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: arr });
    assert.equal(studyPlanCacheStats.misses, before, 'saving does not read or fill the kept plans');
  });

  it('a hard limit cannot be saved over: a payload or a length the container does not have is refused, with every reason', async () => {
    const s = await study();
    const std20 = s.options.find((o) => o.key === 'SINGLE-20STD')!;
    const save = () => saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: std20.plan.arrangement, rationale: 'Everything in the small boxes.' });
    // The same arrangement is fine on today's 20STD values...
    assert.equal((await save()).saved?.state, 'PRELIMINARY');
    // ...and refused once the 20STD's verified payload is lower than what it carries.
    const low = await addContainerSafetyVersion('20STD', { payloadKg: 1000, internalLengthMm: 5900, internalWidthMm: 2350, internalHeightMm: 2390, sourceRef: 'TEST-LOW-PAYLOAD' }, people.manager);
    await verifyContainerSafetyVersion('20STD', low.versionNo, people.manager);
    try {
      const err = await refusal(save());
      assert.equal(err.code, 'VALIDATION_FAILED');
      assert.match(err.message, /cannot be saved: /);
      assert.match(err.message, /over the payload of 1000 kg/);
      assert.ok(((err.details?.violations ?? []) as string[]).length > 0);
    } finally {
      await retireContainerSafetyVersion('20STD', low.versionNo, people.manager);
    }
    // A container too short for its drums: they do not fit by the packing rule.
    const short = await addContainerSafetyVersion('20STD', { payloadKg: 26000, internalLengthMm: 1200, internalWidthMm: 2350, internalHeightMm: 2390, sourceRef: 'TEST-SHORT' }, people.manager);
    await verifyContainerSafetyVersion('20STD', short.versionNo, people.manager);
    try {
      assert.match((await refusal(save())).message, /do not fit inside it by the packing rule/);
    } finally {
      await retireContainerSafetyVersion('20STD', short.versionNo, people.manager);
    }
  });

  it('stacking: an unconfirmed stacked arrangement is refused; confirmed, it is saved with who confirmed it and stays PRELIMINARY', async () => {
    const s = await study();
    const rec = s.options.find((o) => o.recommended)!;
    assert.ok(rec.stacked, 'the recommended plan has a stacked variant');
    const arr = rec.stacked!.arrangement;
    assert.ok(arr.containers.some((c) => c.units.some((u) => u.layer === 2)));
    const refused = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: arr }));
    assert.match(refused.message, /stacking has not been confirmed by the engineer/);
    const saved = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: arr, confirmStacking: true });
    assert.equal(saved.saved?.state, 'PRELIMINARY');
    assert.equal(saved.saved?.stacking?.confirmedBy, people.engineer.name);
    assert.ok(saved.saved?.stacking?.confirmedAt);
    assert.ok(saved.history[0].stacked, 'the history says it is stacked');
    assert.deepEqual(saved.saved?.arrangement?.containers.flatMap((c) => c.units.filter((u) => u.layer === 2)).every((u) => u.onUnitId), true);
  });

  it('stacking: a drum on one it cannot stand on (a larger flange on top) is refused even when the engineer confirms', async () => {
    const s = await study();
    const arr = JSON.parse(JSON.stringify(s.options.find((o) => o.recommended)!.plan.arrangement)) as typeof s.options[0]['plan']['arrangement'];
    const units = s.units;
    const medium = units.find((u) => u.code === stackDrums.medium)!;
    const small = units.find((u) => u.code === stackDrums.small)!;
    // Put the medium drum (1000 mm flange) on the small one (900 mm).
    for (const c of arr.containers) c.units = c.units.filter((u) => u.unitId !== medium.id);
    const home = arr.containers.find((c) => c.units.some((u) => u.unitId === small.id))!;
    home.units.push({ unitId: medium.id, layer: 2, onUnitId: small.id });
    const err = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: arr, confirmStacking: true }));
    assert.match(err.message, /cannot stand on drum/);
    assert.match(err.message, /flange of drum/);
  });

  it('a plan that is not the recommended one needs the engineer’s reason, and the reason is saved with it', async () => {
    const s = await study();
    const other = s.options.find((o) => !o.recommended && o.plan.mix !== s.options.find((x) => x.recommended)!.plan.mix && !o.plan.missingData.length === false);
    assert.ok(other, 'an alternative with other containers exists');
    const refused = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: other!.plan.arrangement }));
    assert.match(refused.message, /not the recommended plan: give the reason/);
    const saved = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: other!.plan.arrangement, rationale: 'The customer wants one open top box for the whole order.' });
    assert.equal(saved.saved?.isRecommended, false);
    assert.equal(saved.saved?.rationale, 'The customer wants one open top box for the whole order.');
    assert.equal((await getTechnicalOfficeQuotation(inquiryId, people.engineer)).containerStudy?.plan?.selected, true, 'a chosen plan reads as chosen');
  });

  it('who may save: the engineer who holds the quotation and a Technical Office manager; not another engineer, not Sales', async () => {
    const s = await study();
    const arr = s.options.find((o) => o.recommended)!.plan.arrangement;
    assert.equal((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer2, { arrangement: arr }))).code, 'INVALID_STATE');
    assert.equal((await refusal(saveTechnicalContainerPlan(inquiryId, people.sales, { arrangement: arr }))).code, 'FORBIDDEN');
    assert.equal((await refusal(saveTechnicalContainerPlan('NO-SUCH-QUOTATION', people.engineer, { arrangement: arr }))).code, 'NOT_FOUND');
    const byManager = await saveTechnicalContainerPlan(inquiryId, people.manager, { arrangement: arr });
    assert.equal(byManager.history[0].by, people.manager.name);
  });

  it('the history only grows: every save is its own entry, newest first', async () => {
    const n = await history();
    assert.ok(n >= 4, `saves so far: ${n}`);
    const s = await study();
    assert.equal(s.history.length, Math.min(n, 20));
    const times = s.history.map((h) => Date.parse(h.at));
    assert.deepEqual([...times].sort((a, b) => b - a), times);
    const before = await history();
    await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: s.options.find((o) => o.recommended)!.plan.arrangement });
    assert.equal(await history(), before + 1);
  });

  it('a plan saved before this step (a type and a count) reads as a legacy plan, not verified, and still reaches the release summary', async () => {
    const prisma = getPrisma()!;
    const fresh = (await quotationWithCosting(stamp, 'LEGACY', [{ materialNumber: masters!.material, drums: [{ drumCode: stackDrums.medium, noOfDrums: 2, cuttingLengthM: 100 }] }], { sales: people.sales, engineer: people.engineer }, { engineerSavesDrums: true, stopBeforeRelease: true })) as unknown as { inquiryId: string };
    const current = await getTechnicalContainerStudy(fresh.inquiryId, people.engineer);
    const v1 = { inquiryId: fresh.inquiryId, fingerprint: 'made-before-this-step', calculatedAt: '2026-12-01T10:00:00.000Z', calculatedBy: 'Someone', plan: { containerTypeCode: '40HQ', containers: 2, selected: false } };
    await prisma.$executeRaw`UPDATE "CommercialInquiry" SET "commercialMetadata" = jsonb_set(COALESCE("commercialMetadata", '{}'::jsonb), ${['technicalOfficeContainerStudy']}::text[], ${JSON.stringify(v1)}::jsonb, true) WHERE id = ${fresh.inquiryId}`;
    const read = await getTechnicalContainerStudy(fresh.inquiryId, people.engineer);
    assert.equal(current.saved, null);
    assert.deepEqual([read.saved?.kind, read.saved?.state, read.saved?.mix, read.saved?.stale], ['LEGACY', null, '2 × 40HQ', true]);
    assert.equal((await getTechnicalOfficeQuotation(fresh.inquiryId, people.engineer)).containerStudy?.plan?.containerTypeCode, '40HQ');
    // Made on the drums as they are now, the old plan still reaches the release summary, marked as not verified.
    const now = technicalDrumFingerprint(await loadFingerprintLines(prisma, fresh.inquiryId));
    await prisma.$executeRaw`UPDATE "CommercialInquiry" SET "commercialMetadata" = jsonb_set(COALESCE("commercialMetadata", '{}'::jsonb), ${['technicalOfficeContainerStudy']}::text[], ${JSON.stringify({ ...v1, fingerprint: now })}::jsonb, true) WHERE id = ${fresh.inquiryId}`;
    const summary = await getQuotationTechnicalSummary(fresh.inquiryId);
    assert.deepEqual([summary?.containers, summary?.containerState], [2, 'LEGACY']);
    assert.match(technicalSummaryLine(summary), /legacy plan, not verified/);
  });

  it('a saved plan goes out of date when the Drum Master changes a value of a drum it uses (weight or size; lagged values while lagged) and is current again when the value is back', async () => {
    const prisma = getPrisma()!;
    const rec = (await study()).options.find((o) => o.recommended)!;
    const saved = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: rec.plan.arrangement });
    const read = async () => ({
      study: (await study()).saved?.stale,
      view: (await getTechnicalOfficeQuotation(inquiryId, people.engineer)).containerStudy?.stale,
      summary: (await getQuotationTechnicalSummary(inquiryId))?.containers ?? null,
    });
    assert.deepEqual(await read(), { study: false, view: false, summary: saved.saved?.containers ?? null }, 'a fresh save is current everywhere');
    const where = { drumCode: stackDrums.medium };
    const original = await prisma.drumMaster.findUniqueOrThrow({ where });
    // The empty weight and the flange of a drum the quotation uses.
    for (const change of [{ emptyDrumNetWeightKg: Number(original.emptyDrumNetWeightKg) + 5 }, { flange: Number(original.flange) + 50 }]) {
      await prisma.drumMaster.update({ where, data: change });
      try {
        const r = await read();
        assert.deepEqual([r.study, r.view], [true, true], `${JSON.stringify(change)} makes the plan out of date on the study and on the technical view`);
        assert.equal(r.summary, null, 'an out-of-date plan does not reach the release summary');
      } finally {
        await prisma.drumMaster.update({ where, data: { emptyDrumNetWeightKg: original.emptyDrumNetWeightKg, flange: original.flange } });
      }
      assert.deepEqual(await read(), { study: false, view: false, summary: saved.saved?.containers ?? null }, 'the value is back: the plan is current again');
    }
    // A drum the quotation does not use changes nothing (the test makes its own drum for this and removes it).
    const unused = `ST-U-${stamp}`;
    await prisma.drumMaster.create({ data: { drumCode: unused, drumType: 'Wooden', description: 'Unused', flange: 900, barrel: 400, innerWidth: 660, outerWidth: 700, capacity: 1000, maxWeight: 2000, emptyDrumNetWeightKg: 60, clearanceMm: 50, capacityUom: 'M', status: 'ACTIVE', sourceBatch: stamp } });
    try {
      await prisma.drumMaster.update({ where: { drumCode: unused }, data: { emptyDrumNetWeightKg: 99, flange: 1200 } });
      assert.equal((await read()).study, false, 'a drum of no cable of this quotation does not matter');
    } finally {
      await prisma.drumMaster.delete({ where: { drumCode: unused } });
    }
    // Lagged values: while lagging is off they change nothing in the plan, so they do not make it out of date.
    await prisma.drumMaster.update({ where, data: { laggedEmptyDrumNetWeightKg: 20, laggedOuterDiameterMm: 1100, laggedOuterWidthMm: 900 } });
    try {
      assert.equal((await read()).study, false, 'lagging off: the owner uploading lagged values is not a change of this plan');
      // Lagging on: the plan is worked out again with them, and a later change of a lagged value makes it out of date.
      await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'ON' }, people.engineer);
      const laggedRec = (await study()).options.find((o) => o.recommended)!;
      await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: laggedRec.plan.arrangement });
      assert.equal((await read()).study, false);
      await prisma.drumMaster.update({ where, data: { laggedEmptyDrumNetWeightKg: 25 } });
      assert.equal((await read()).study, true, 'lagging on: a changed lagged weight makes the plan out of date');
      assert.equal((await read()).view, true);
    } finally {
      await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'OFF' }, people.engineer);
      await prisma.drumMaster.update({ where, data: { laggedEmptyDrumNetWeightKg: null, laggedOuterDiameterMm: null, laggedOuterWidthMm: null } });
    }
  });

  it('Packing on with drums chosen by hand: the containers hold the plan\'s drums, not the drum schedule\'s; Packing off brings the schedule back', async () => {
    const countOf = async () => (await study()).units.filter((u) => u.kind === 'DRUM' && u.lineNumber === 1);
    assert.equal((await countOf()).length, 8, 'the schedule: 4 + 4 drums');
    await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: true, rows: [{ packingKind: 'DRUM', code: stackDrums.small, pieceLengthM: 100, pieces: 2 }] }, people.engineer);
    try {
      const units = await countOf();
      assert.equal(units.length, 2, 'two drums of the plan');
      assert.ok(units.every((u) => u.id.includes(stackDrums.small)), units.map((u) => u.id).join(','));
    } finally {
      await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: false }, people.engineer);
    }
    assert.equal((await countOf()).length, 8, 'Packing off: the schedule again');
  });

  it('lagged drums use the lagged size and weight; a lagged value nobody entered keeps the plan PRELIMINARY and is listed', async () => {
    await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'ON' }, people.engineer);
    try {
      const s = await study();
      assert.ok(s.units.filter((u) => u.kind === 'DRUM').every((u) => u.lagged), 'every drum is lagged');
      const list = s.options[0].plan.missingData.join(' | ');
      assert.match(list, /lagging/i);
      assert.equal(s.options[0].plan.state, 'PRELIMINARY');
      const understated = s.units.find((u) => u.missing.some((m) => /lagging/i.test(m)));
      assert.ok(understated, 'the drum says what is missing');
    } finally {
      await setTechnicalLagging(inquiryId, { level: 'QUOTATION', choice: 'OFF' }, people.engineer);
    }
  });

  it('pallets: a cable packed in spools gives pallets beside the drums in the same containers; a pending footprint keeps the plan PRELIMINARY and says why', async () => {
    const prisma = getPrisma()!;
    await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { requestedLengthMeters: 5000, cuttingLengthMeters: 500 } });
    await setTechnicalLinePacking(inquiryId, lineIds[1], { enabled: true }, people.engineer);
    try {
      const s = await study();
      const pallets = s.units.filter((u) => u.kind === 'PALLET');
      assert.ok(pallets.length >= 1, 'the spools are on a pallet');
      assert.ok(s.units.filter((u) => u.kind === 'DRUM' && u.lineNumber === 2).length === 0, 'its schedule drums are replaced by the pallet');
      for (const o of s.options) {
        assert.ok(o.plan.arrangement.containers.some((c) => c.units.some((u) => u.unitId === pallets[0].id)), `${o.key} carries the pallet`);
        assert.ok(o.plan.arrangement.containers.some((c) => c.units.some((u) => u.unitId === pallets[0].id) && c.units.some((u) => s.units.find((x) => x.id === u.unitId)?.kind === 'DRUM')) || o.plan.containers.length > 1, 'drums and pallets share a container');
      }
      assert.match(s.options[0].plan.missingData.join(' | '), /pallet footprint is waiting for approval/);
      assert.match(pallets[0].missing.join(' '), /empty weight of the pallet is not entered/);
      const saved = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: s.options.find((o) => o.recommended)!.plan.arrangement });
      assert.equal(saved.saved?.state, 'PRELIMINARY');
      const final = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: s.options.find((o) => o.recommended)!.plan.arrangement, requestedState: 'FINAL' }));
      assert.match(((final.details?.missingData ?? []) as string[]).join(' | '), /footprint is waiting for approval/);
    } finally {
      await setTechnicalLinePacking(inquiryId, lineIds[1], { enabled: false }, people.engineer);
    }
  });

  it('40OT is never planned from 40 ft values: a version of its own that lacks a size leaves it out, listing why; verified values bring it back', async () => {
    const draft = await addContainerSafetyVersion('40OT', { payloadKg: 25000, sourceRef: 'TEST-OT incomplete' }, people.manager);
    await verifyContainerSafetyVersion('40OT', draft.versionNo, people.manager);
    try {
      const s = await study();
      assert.ok(!s.options.some((o) => o.key === 'SINGLE-40OT'));
      const ot = s.unavailable.find((u) => u.typeCode === '40OT');
      assert.ok(ot && ot.reasons.some((r) => /internal length is missing/.test(r)), JSON.stringify(s.unavailable));
      const arr = s.options[0].plan.arrangement;
      const err = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: { stuffing: 'Rolling', containers: [{ typeCode: '40OT', units: arr.containers.flatMap((c) => c.units) }] }, rationale: 'Try the open top.' }));
      assert.match(err.message, /40OT: internal length is missing/);
    } finally {
      await retireContainerSafetyVersion('40OT', draft.versionNo, people.manager);
    }
    assert.ok((await study()).options.some((o) => o.key === 'SINGLE-40OT'), 'its seeded values count again');
  });

  it('with verified container data in full and drums of known size and weight, a FINAL plan is accepted and says so', async () => {
    const full = { payloadKg: 26000, internalLengthMm: 12000, internalWidthMm: 2350, internalHeightMm: 2700, doorWidthMm: 2340, doorHeightMm: 2580, loadingClearanceMm: 50, floorUniformLoadRating: 5000, floorUniformLoadUnit: 'KG_PER_M2', floorConcentratedLoadRating: 20000, floorConcentratedLoadUnit: 'KG_PER_CONTACT', loadTestBasis: 'test basis', concentratedLoadMethodRef: 'TEST-METHOD-1', sourceRef: 'TEST-FULL rev 1' };
    const v = await addContainerSafetyVersion('40HQ', full, people.manager);
    await verifyContainerSafetyVersion('40HQ', v.versionNo, people.manager);
    try {
      const s = await study();
      const hq = s.options.find((o) => o.key === 'SINGLE-40HQ')!;
      assert.equal(hq.plan.state, 'FINAL', `missing: ${hq.plan.missingData.join(' | ')}`);
      const saved = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: hq.plan.arrangement, requestedState: 'FINAL', rationale: 'All 40HQ, as the customer asked.' });
      assert.equal(saved.saved?.state, 'FINAL');
      assert.deepEqual(saved.saved?.missingData, []);
      // The other types still lack the door and floor data: they stay PRELIMINARY and cannot be claimed as FINAL.
      const std = s.options.find((o) => o.key === 'SINGLE-40STD')!;
      assert.equal(std.plan.state, 'PRELIMINARY');
      const claim = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: std.plan.arrangement, requestedState: 'FINAL', rationale: 'Claiming FINAL on missing data.' }));
      assert.match(claim.message, /A FINAL plan needs every value/);
    } finally {
      await retireContainerSafetyVersion('40HQ', v.versionNo, people.manager);
    }
  });

  it('review fix 1: a cable with no drums keeps every plan PRELIMINARY, FINAL is refused, and the line is listed', async () => {
    const prisma = getPrisma()!;
    const full = { payloadKg: 26000, internalLengthMm: 12000, internalWidthMm: 2350, internalHeightMm: 2700, doorWidthMm: 2340, doorHeightMm: 2580, loadingClearanceMm: 50, floorUniformLoadRating: 5000, floorUniformLoadUnit: 'KG_PER_M2', floorConcentratedLoadRating: 20000, floorConcentratedLoadUnit: 'KG_PER_CONTACT', loadTestBasis: 'test basis', concentratedLoadMethodRef: 'TEST-METHOD-1', sourceRef: 'TEST-SPEC' };
    const v = await addContainerSafetyVersion('40HQ', full, people.manager);
    await verifyContainerSafetyVersion('40HQ', v.versionNo, people.manager);
    const line = await prisma.commercialInquiryLine.findUniqueOrThrow({ where: { id: lineIds[1] }, select: { drumSchedule: true } });
    try {
      const withDrums = await study();
      assert.equal(withDrums.options.find((o) => o.key === 'SINGLE-40HQ')!.plan.state, 'FINAL', 'with every cable on drums the 40HQ plan is FINAL');
      await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { drumSchedule: { cableTolerancePercent: 1, source: 'MANUAL', rows: [] } } });
      const s = await study();
      const hq = s.options.find((o) => o.key === 'SINGLE-40HQ')!;
      assert.deepEqual(s.linesWithoutDrums, [2]);
      assert.equal(hq.plan.state, 'PRELIMINARY', 'a plan that leaves a whole cable out is never FINAL');
      assert.ok(hq.plan.missingData.some((m) => /Line 2: it has no drums or packing yet, so it is not in the containers\./.test(m)), hq.plan.missingData.join(' | '));
      const claim = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: hq.plan.arrangement, requestedState: 'FINAL', rationale: 'Claiming FINAL with a cable left out.' }));
      assert.match(claim.message, /A FINAL plan needs every value/);
      assert.match(((claim.details?.missingData ?? []) as string[]).join(' | '), /Line 2: it has no drums or packing yet/);
    } finally {
      await prisma.commercialInquiryLine.update({ where: { id: lineIds[1] }, data: { drumSchedule: line.drumSchedule as never } });
      await retireContainerSafetyVersion('40HQ', v.versionNo, people.manager);
    }
  });

  it('review fix 5: the reason is English only and at most 500 characters; a plain English reason is saved', async () => {
    const s = await study();
    const other = s.options.find((o) => o.rationaleRequired)!;
    assert.ok(other, 'an option that is not the recommended one exists');
    assert.match((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: other.plan.arrangement, rationale: 'هذا السبب غير إنجليزي تماما ولا يقبل' }))).message, /English/i);
    assert.match((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: other.plan.arrangement, rationale: 'x'.repeat(501) }))).message, /at most 500 characters/);
    const ok = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: other.plan.arrangement, rationale: 'The customer asked for this container type.' });
    assert.equal(ok.saved?.rationale, 'The customer asked for this container type.');
  });

  it('review fix 6: the server says which options need the reason, and saving without it is refused exactly for those', async () => {
    const s = await study();
    const rec = s.options.find((o) => o.recommended)!;
    assert.equal(rec.rationaleRequired, false);
    const required = s.options.filter((o) => o.rationaleRequired);
    assert.ok(required.length > 0);
    for (const o of required) assert.equal((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: o.plan.arrangement }))).details?.rationaleRequired, true, o.key);
    for (const o of s.options.filter((x) => !x.rationaleRequired)) await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: o.plan.arrangement });
  });

  describe('review fix 4: the saved plan reads as out of date when ANY input it was worked out from changes, and is current again when the change is put back', () => {
    const stale = async () => {
      const technical = (await getTechnicalOfficeQuotation(inquiryId, people.engineer)).containerStudy?.stale;
      const study_ = (await study()).saved?.stale;
      assert.equal(technical, study_, 'the technical view and the study agree');
      return study_;
    };
    const freshPlan = async () => {
      const rec = (await study()).options.find((o) => o.recommended)!;
      await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: rec.plan.arrangement });
      assert.equal(await stale(), false, 'a fresh save is current');
    };
    it('turning Packing on and off', async () => {
      await freshPlan();
      await setTechnicalLinePacking(inquiryId, lineIds[1], { enabled: true }, people.engineer);
      assert.equal(await stale(), true, 'Packing on: the units are not the ones the plan names');
      await setTechnicalLinePacking(inquiryId, lineIds[1], { enabled: false }, people.engineer);
      assert.equal(await stale(), false, 'Packing off again: current again');
    });
    it('the rows of a hand-chosen packing (a drum, the number of pieces)', async () => {
      await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: true, rows: [{ packingKind: 'DRUM', code: stackDrums.small, pieceLengthM: 100, pieces: 2 }] }, people.engineer);
      await freshPlan();
      await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: true, rows: [{ packingKind: 'DRUM', code: stackDrums.small, pieceLengthM: 100, pieces: 3 }] }, people.engineer);
      assert.equal(await stale(), true, 'one more piece');
      await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: true, rows: [{ packingKind: 'DRUM', code: stackDrums.small, pieceLengthM: 100, pieces: 2 }] }, people.engineer);
      assert.equal(await stale(), false, 'the same pieces again');
      await setTechnicalLinePacking(inquiryId, lineIds[0], { enabled: false }, people.engineer);
      assert.equal(await stale(), true, 'Packing off: back to the schedule\'s drums');
      await freshPlan();
    });
    it('the pallet setting', async () => {
      await freshPlan();
      const original = { maxStackHeightMm: 1000, footprintLengthMm: 1200, footprintWidthMm: 800 };
      await savePalletSetting({ ...original, emptyWeightKg: 25, ownHeightMm: 144 }, people.manager);
      assert.equal(await stale(), true, 'a pallet weight and height were entered');
      await savePalletSetting(original, people.manager);
      assert.equal(await stale(), false, 'the values put back');
    });
    it('a new verified container specification', async () => {
      await freshPlan();
      const v = await addContainerSafetyVersion('20STD', { payloadKg: 24000, internalLengthMm: 5900, internalWidthMm: 2350, internalHeightMm: 2390, sourceRef: 'TEST-STALE' }, people.manager);
      assert.equal(await stale(), false, 'a draft does not count');
      await verifyContainerSafetyVersion('20STD', v.versionNo, people.manager);
      assert.equal(await stale(), true, 'it counts now');
      await retireContainerSafetyVersion('20STD', v.versionNo, people.manager);
      assert.equal(await stale(), false, 'retired: the earlier specification counts again');
    });
    it('a new verified manufacturer version of a drum the quotation uses', async () => {
      await freshPlan();
      const v = await addDrumSafetyVersion(stackDrums.medium, { manufacturer: 'Stale Maker', stackingInstructionRef: 'STALE-1', stackingPermitted: true, maxVerticalLoadKg: 1000, maxTiers: 2, permittedOrientations: ['UPRIGHT'], canBeStackedOn: [] }, people.manager);
      assert.equal(await stale(), false, 'a draft does not count');
      await verifyDrumSafetyVersion(stackDrums.medium, v.versionNo, people.manager);
      assert.equal(await stale(), true, 'verified: it can only make the answer stricter, so the saved plan is out of date');
      await retireDrumSafetyVersion(stackDrums.medium, v.versionNo, people.manager);
      assert.equal(await stale(), false);
    });
  });
});

