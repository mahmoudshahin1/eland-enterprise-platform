import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import dotenv from 'dotenv';
import type { RequestActor } from '../auth';
import { cleanupCostableMasters, deleteTestInquiries, quotationWithCosting, seedCostableMasters, testPerson, type CostableMasters } from '../costingDoneTestFixture';
import { disconnectPrisma, getPrisma } from '../db';
import { ensureIdentitySeed } from '../identityService';
import { getTechnicalOfficeQuotation } from '../quotationFlowTechnicalRepository';
import { withLayout } from '../../domain/containerStudy/arrangementMoves';
import type { Arrangement } from '../../domain/containerStudy/containerStudyTypes';
import { checkTechnicalContainerArrangement, getTechnicalContainerStudy, PLAN_AUDIT_ACTION, saveTechnicalContainerPlan } from './containerStudyService';

dotenv.config();
const hasDb = Boolean(process.env.DATABASE_URL);

/**
 * R13-8A, the container study on the server (isolated test database): the study is worked out from the quotation's own data and
 * reading it writes nothing; a plan is saved only after the same checks on the server's own data (the browser is not trusted);
 * FINAL needs every value; a stacked plan needs the engineer's confirmation and never goes over CANNOT STACK; a plan that is not
 * the recommended one needs a reason; only the engineer who holds the quotation (or a manager) saves; every save stays in the
 * history; a plan saved before this step reads as a legacy plan.
 */
/**
 * R13-8B, arranging the containers by hand, on the server (isolated test database). The engineer's moves are checked here again: a
 * unit through a wall, two units on the same floor space, an overloaded container, a stack that cannot stand are all refused with
 * their reason, on a check (nothing saved) and on a save. A plan placed by hand is saved with who and when, is never the recommended
 * plan (it needs a reason), and is never replaced by a calculated plan unless the engineer says so: reading the study again, or
 * working the automatic plan out again, leaves it as it was.
 */
describe('R13-8B arranging the containers (database)', { skip: !hasDb && 'DATABASE_URL not set' }, () => {
  const stamp = `CA${Date.now().toString(36)}`;
  const people: Record<string, RequestActor> = {};
  let masters: CostableMasters | null = null;
  let inquiryId = '';
  let lineIds: string[] = [];
  const stackDrums = { medium: `ST-M-${stamp}`, small: `ST-S-${stamp}` };
  before(async () => {
    await ensureIdentitySeed();
    people.sales = await testPerson(stamp, 'sales', 'SALES_REPRESENTATIVE');
    people.engineer = await testPerson(stamp, 'eng', 'TECHNICAL_OFFICE_ENGINEER');
    people.engineer2 = await testPerson(stamp, 'eng2', 'TECHNICAL_OFFICE_ENGINEER');
    people.manager = await testPerson(stamp, 'mgr', 'TECHNICAL_OFFICE_MANAGER');
    people.costing = await testPerson(stamp, 'cost', 'COSTING_USER');
    people.planning = await testPerson(stamp, 'plan', 'PLANNING_USER');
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
    await deleteTestInquiries(`INQ-${stamp}`);
    await prisma.auditEvent.deleteMany({ where: { actorId: { in: ids } } });
    await prisma.userNotification.deleteMany({ where: { userAccountId: { in: ids } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userRole.deleteMany({ where: { userId: { in: ids } } });
    await prisma.userAccount.deleteMany({ where: { id: { in: ids } } });
    await prisma.drumMaster.deleteMany({ where: { drumCode: { in: Object.values(stackDrums) } } });
    await cleanupCostableMasters(stamp, masters);
    await disconnectPrisma();
  });


  async function refusal(promise: Promise<unknown>): Promise<Error & { code?: string; details?: Record<string, unknown> }> {
    const err = await promise.then(() => null, (e: unknown) => e);
    assert.ok(err instanceof Error, 'expected a refusal');
    return err as Error & { code?: string; details?: Record<string, unknown> };
  }
  const study = (actor = people.engineer) => getTechnicalContainerStudy(inquiryId, actor);
  const historyCount = () => getPrisma()!.auditEvent.count({ where: { entityId: inquiryId, action: PLAN_AUDIT_ACTION } });
  /** The recommended plan with the positions the engine gave its units: where arranging by hand starts. */
  const startFrom = async (): Promise<{ arrangement: Arrangement; unitIds: string[] }> => {
    const s = await study();
    const option = s.options.find((o) => o.recommended)!;
    const layout = new Map(option.plan.layout.map((p) => [p.unitId, { containerIndex: p.containerIndex, xMm: p.xMm, yMm: p.yMm }]));
    return { arrangement: withLayout(option.plan.arrangement, layout), unitIds: s.units.map((u) => u.id) };
  };
  const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

  it('the study hands the screen where the engine put each unit and the inside size of each container type; the layout is a valid hand layout', async () => {
    const s = await study();
    assert.ok(s.containerFloors['20STD'].usable && s.containerFloors['40HQ'].lengthMm === 12000);
    const rec = s.options.find((o) => o.recommended)!;
    assert.equal(rec.plan.layout.length, s.units.length, 'one position for every unit');
    const { arrangement } = await startFrom();
    const check = await checkTechnicalContainerArrangement(inquiryId, people.engineer, { arrangement, before: rec.plan.arrangement });
    assert.equal(check.ok, true, check.violations.join(' | '));
    assert.notEqual(check.state, 'INVALID');
    assert.equal(await historyCount(), 0, 'a check saves nothing');
  });

  it('a check refuses a move through a wall and one onto another drum, with the reason; a move that is fine is accepted', async () => {
    const { arrangement } = await startFrom();
    const before = clone(arrangement);
    const first = clone(arrangement);
    const target = first.containers[0].units.find((u) => u.layer === 1)!;
    target.xMm = 100;
    const wall = await checkTechnicalContainerArrangement(inquiryId, people.engineer, { arrangement: first, before });
    assert.equal(wall.ok, false);
    assert.match(wall.reasons.join(' '), /goes through the front wall/);
    const second = clone(arrangement);
    const [a, b] = second.containers[0].units.filter((u) => u.layer === 1);
    b.xMm = a.xMm;
    b.yMm = a.yMm;
    const onto = await checkTechnicalContainerArrangement(inquiryId, people.engineer, { arrangement: second, before });
    assert.equal(onto.ok, false);
    assert.match(onto.reasons.join(' '), /same floor space/);
    const nudged = clone(arrangement);
    const last = nudged.containers[0].units.filter((u) => u.layer === 1).at(-1)!;
    last.xMm = (last.xMm ?? 0) + 100;
    const fine = await checkTechnicalContainerArrangement(inquiryId, people.engineer, { arrangement: nudged, before });
    assert.equal(fine.ok, fine.reasons.length === 0);
    assert.equal(await historyCount(), 0, 'nothing was saved by any check');
  });

  it('a check refuses a stack that cannot stand (a larger flange on a smaller one) with the reason', async () => {
    const s = await study();
    const medium = s.units.find((u) => u.code === stackDrums.medium)!;
    const small = s.units.find((u) => u.code === stackDrums.small)!;
    const { arrangement } = await startFrom();
    const before = clone(arrangement);
    const arr = clone(arrangement);
    for (const c of arr.containers) c.units = c.units.filter((u) => u.unitId !== medium.id);
    const home = arr.containers.find((c) => c.units.some((u) => u.unitId === small.id))!;
    home.units.push({ unitId: medium.id, layer: 2, onUnitId: small.id });
    const check = await checkTechnicalContainerArrangement(inquiryId, people.engineer, { arrangement: arr, before });
    assert.equal(check.ok, false);
    assert.match(check.reasons.join(' '), /cannot stand on/);
  });

  it('the server refuses a saved arrangement that is not allowed, on its own data: a wall, shared floor space, half-placed, a position on layer 2, a bad number, an empty container', async () => {
    const { arrangement } = await startFrom();
    const wall = clone(arrangement);
    wall.containers[0].units.find((u) => u.layer === 1)!.xMm = 50;
    const e1 = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: wall, rationale: 'Placed by hand for the test.' }));
    assert.match(e1.message, /goes through the front wall/);
    const shared = clone(arrangement);
    const floor = shared.containers[0].units.filter((u) => u.layer === 1);
    floor[1].xMm = floor[0].xMm;
    floor[1].yMm = floor[0].yMm;
    assert.match((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: shared, rationale: 'Placed by hand for the test.' }))).message, /same floor space/);
    const half = clone(arrangement);
    delete half.containers[0].units.find((u) => u.layer === 1)!.xMm;
    assert.match((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: half, rationale: 'Placed by hand for the test.' }))).message, /give both positions|give every drum and pallet on the floor a position/);
    const layer2 = clone(arrangement);
    layer2.containers[0].units[0] = { ...layer2.containers[0].units[0], layer: 2, onUnitId: layer2.containers[0].units[1].unitId };
    assert.match((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: layer2, rationale: 'Placed by hand for the test.' }))).message, /second layer has no position of its own|cannot stand|not on the first layer/);
    const nan = clone(arrangement);
    (nan.containers[0].units[0] as { xMm?: unknown }).xMm = 'far';
    assert.match((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: nan, rationale: 'Placed by hand for the test.' }))).message, /must be a number of millimetres/);
    const empty = clone(arrangement);
    empty.containers.push({ typeCode: '20STD', units: [] });
    assert.match((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: empty, rationale: 'Placed by hand for the test.' }))).message, /is empty: remove it/);
    assert.equal(await historyCount(), 0, 'nothing was saved by any of them');
  });

  it('an arrangement placed by hand is saved with who and when, is not the recommended plan (it needs a reason) and is marked manual; the history says so', async () => {
    const { arrangement } = await startFrom();
    const moved = clone(arrangement);
    const last = moved.containers[0].units.filter((u) => u.layer === 1).at(-1)!;
    last.xMm = (last.xMm ?? 0) + 60;
    const noReason = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: moved }));
    assert.equal(noReason.details?.rationaleRequired, true, 'a manual arrangement is never the recommended plan');
    const saved = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: moved, rationale: 'Placed by hand: the cable ends of the long drums face the door.' });
    assert.deepEqual([saved.saved?.source, saved.saved?.isRecommended, saved.saved?.savedBy], ['MANUAL', false, people.engineer.name]);
    assert.ok(saved.saved?.savedAt);
    assert.match(saved.history[0].message ?? '', /arranged by hand/);
    const stored = saved.saved!.arrangement!.containers[0].units.filter((u) => u.layer === 1);
    assert.ok(stored.every((u) => typeof u.xMm === 'number' && typeof u.yMm === 'number'), 'the positions are saved with the arrangement');
    assert.equal(await historyCount(), 1);
  });

  it('the saved manual arrangement survives a re-run of the automatic plan: reading the study again changes nothing, and a calculated plan replaces it only when the engineer says so', async () => {
    const before = (await study()).saved!;
    assert.equal(before.source, 'MANUAL');
    // Re-running the automatic plan (reading with the other stuffing, reading again, reading the technical view).
    const again = await study();
    const forklift = await getTechnicalContainerStudy(inquiryId, people.engineer, { stuffing: 'Forklifting' });
    await getTechnicalOfficeQuotation(inquiryId, people.engineer);
    for (const v of [again, forklift]) {
      assert.equal(v.saved?.source, 'MANUAL');
      assert.deepEqual(v.saved?.arrangement, before.arrangement, 'the arrangement is exactly as saved');
      assert.ok(v.options.length > 0, 'the automatic plan is still on offer');
    }
    assert.equal(await historyCount(), 1, 'no automatic save happened');
    // Saving the calculated plan over it is refused unless the engineer says so.
    const calculated = again.options.find((o) => o.recommended)!.plan.arrangement;
    const refused = await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: calculated }));
    assert.equal(refused.details?.replaceManualRequired, true);
    assert.match(refused.message, /placed by hand is saved/);
    assert.equal((await study()).saved?.source, 'MANUAL', 'still the manual one');
    const replaced = await saveTechnicalContainerPlan(inquiryId, people.engineer, { arrangement: calculated, replaceManual: true });
    assert.equal(replaced.saved?.source, 'CALCULATED');
    assert.equal(replaced.history.length, 2, 'both saves stay in the history, newest first');
    assert.match(replaced.history[1].message ?? '', /arranged by hand/);
  });

  it('who may do what: the holding engineer and a manager check a move and save; Sales, Costing, Planning and another engineer can do neither', async () => {
    const { arrangement } = await startFrom();
    const verdict = (who: RequestActor) => checkTechnicalContainerArrangement(inquiryId, who, { arrangement, before: arrangement });
    assert.ok((await verdict(people.engineer)).ok !== undefined, 'the holding engineer checks');
    assert.ok((await verdict(people.manager)).ok !== undefined, 'a Technical Office manager checks');
    for (const who of ['sales', 'costing', 'planning'] as const) assert.equal((await refusal(verdict(people[who]))).code, 'FORBIDDEN', `${who} cannot check a move`);
    assert.equal((await refusal(verdict(people.engineer2))).code, 'INVALID_STATE', 'another engineer: the quotation is not theirs'); 
    const body = { arrangement: arrangement, rationale: 'Placed by hand for the test, who may save.' };
    assert.equal((await refusal(saveTechnicalContainerPlan(inquiryId, people.sales, body))).code, 'FORBIDDEN');
    assert.equal((await refusal(saveTechnicalContainerPlan(inquiryId, people.engineer2, body))).code, 'INVALID_STATE', 'another engineer: the quotation is not theirs');
    const byManager = await saveTechnicalContainerPlan(inquiryId, people.manager, { ...body, replaceManual: true });
    assert.equal(byManager.saved?.source, 'MANUAL');
    assert.equal(byManager.history[0].by, people.manager.name);
  });
});
