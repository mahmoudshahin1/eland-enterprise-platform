import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { attributesOfParams, bomOverlapPercent, cableSpecOf, closestCable, compareRows, type CableSpec } from './nearestCable';
import { cableParamsFromAttributes } from './cableLibrary/cableParameters';
import { compareCableParams } from './cableLibrary/cableRematch';
import { buildCableSpecFromDesignBom, buildMatchedFieldsBreakdown, readMatchedFields } from './designBomCableMatch';
import { proposeCableCandidates } from './cableLibrary/cableCandidates';
import { rankCableCandidates } from './cableLibrary/cableRematch';

const spec = (materialNumber: string, description: string, bomCodes: string[], extra: Record<string, unknown> = {}, diameterMm = 30, weightKgKm = 4200): CableSpec =>
  cableSpecOf({ materialNumber, description, params: cableParamsFromAttributes(extra, description), diameterMm, weightKgKm, bomCodes });

const base = spec('NEW', 'Cu / XLPE / LSHF 0.6/1 kV 1X400 mm2', ['RM-CU-008', 'RM-XLPE-01', 'RM-LSHF-OR'], { sheathColour: 'Orange' });
const twin = spec('10009812', 'Cu / XLPE / LSHF 0.6/1 kV 1X400 mm2', ['RM-CU-008', 'RM-XLPE-01', 'RM-LSHF-BK'], { sheathColour: 'Black' });
const far = spec('10000001', 'Al / XLPE / PVC 12/20 kV 3X150 mm2', ['RM-AL-9']);

describe('nearestCable evidence rows (the score is the cable library\'s, not computed here)', () => {
  it('lists only the differing rows as not the same', () => {
    const rows = compareRows(base, twin);
    const differ = rows.filter((r) => !r.same).map((r) => r.label);
    assert.deepEqual(differ, ['Sheath colour', 'BOM materials']);
    assert.match(rows.find((r) => r.label === 'BOM materials')!.design, /new: RM-LSHF-OR/);
  });

  it('treats diameter within 2 % as the same', () => {
    const rows = compareRows(base, { ...twin, diameterMm: 30.5 });
    assert.equal(rows.find((r) => r.label === 'Overall diameter')!.same, true);
  });

  it('shows the evidence words from the library parameters (one parser): conductor, size, voltage, armour', () => {
    const a = attributesOfParams(cableParamsFromAttributes({}, 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 RMC IEC 60502-1'));
    assert.deepEqual(a, { conductor: 'Cu', cores: '4', conductorSize: '16', voltage: '0.6/1 kV', standard: 'IEC 60502-1', insulation: 'XLPE', armour: 'SWA', sheath: 'LSHF' });
    assert.equal(attributesOfParams({ armour: 'NONE' }).armour, 'None');
  });

  it('the BOM overlap is its own figure (null when a BOM is unknown) and is not part of the score', () => {
    assert.equal(bomOverlapPercent(base, twin), 50);
    assert.equal(bomOverlapPercent(base, { ...twin, bomCodes: [] }), null);
    assert.equal(bomOverlapPercent(base, far), 0);
    const withBom = compareCableParams(base.params, twin.params).matchPercent;
    const withoutBom = compareCableParams(base.params, cableSpecOf({ ...twin, params: twin.params, bomCodes: [] }).params).matchPercent;
    assert.equal(withBom, withoutBom, 'a different BOM does not move the parameter score');
  });
});

describe('R13-9 the closest cable is the library\'s parameter score', () => {
  it('picks the best core match; equal scores go to the one sharing more BOM materials, then to the lower number; never the design itself', () => {
    const near = spec('10009811', 'Cu / XLPE / LSHF 0.6/1 kV 1X400 mm2', ['RM-CU-008', 'RM-XLPE-01', 'RM-LSHF-OR'], { sheathColour: 'Black' });
    const best = closestCable(base, [base, far, twin, near]);
    assert.equal(best?.cable.materialNumber, '10009811', 'the same parameters and the shared BOM win; the design itself is skipped');
    assert.equal(best?.bomOverlapPercent, 100);
    const tie = closestCable(base, [twin, spec('10009810', 'Cu / XLPE / LSHF 0.6/1 kV 1X400 mm2', ['RM-CU-008', 'RM-XLPE-01', 'RM-LSHF-BK'], { sheathColour: 'Black' })]);
    assert.equal(tie?.cable.materialNumber, '10009810', 'equal score and overlap: the lower number');
    assert.equal(closestCable(base, [base]), null);
    assert.equal(closestCable(base, [far])?.coreMatch, false);
  });
  it('the score is the library\'s: the same number as Rematch for the same two cables', () => {
    const best = closestCable(base, [far, twin])!;
    assert.equal(best.score, compareCableParams(base.params, twin.params).matchPercent / 100);
  });
});

describe('R13-9 the old second matcher is gone', () => {
  it('nearestCable no longer has its own parser or score', async () => {
    const mod = (await import('./nearestCable')) as Record<string, unknown>;
    for (const name of ['attributesFromDescription', 'mergedAttributes', 'similarity', 'pickNearest']) assert.equal(name in mod, false, `${name} is removed`);
    const intake = (await import('./rfqIntakeAgent')) as Record<string, unknown>;
    for (const name of ['compareWithCandidate', 'candidateParams', 'parseCableRequest', 'normaliseVoltage']) assert.equal(name in intake, false, `${name} is no longer defined in the intake agent`);
  });

  it('one matcher: the same pair of cables gets the same score from the intake candidates, Rematch and the DesignBom suggestions', () => {
    const description = 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X16 mm2 IEC 60502-1';
    const requestText = '4x16 Cu XLPE SWA PVC 0.6/1 kV IEC 60502-1';
    const candidate = { source: 'CABLE_MASTER' as const, id: '10099001', materialNumber: '10099001', description, params: cableParamsFromAttributes({}, description), reference: '10099001' };
    const intake = proposeCableCandidates({ text: requestText }, [candidate]).candidates[0];
    const rematch = rankCableCandidates(proposeCableCandidates({ text: requestText }, [candidate]).params, [candidate])[0];
    const designBom = buildMatchedFieldsBreakdown(
      cableSpecOf({ materialNumber: 'X', description: requestText, params: cableParamsFromAttributes({}, requestText) }),
      buildCableSpecFromDesignBom({ id: 'b1', materialNumber: '10099001', designation: description, items: [] })
    );
    assert.equal(intake.parameterScore, rematch.matchPercent);
    assert.equal(designBom.parameterScore, rematch.matchPercent);
    assert.equal(designBom.matchPercent, rematch.matchPercent);
    assert.ok(rematch.matchPercent > 0 && rematch.matchPercent < 100, 'the sheath differs, so the pair is partial');
    assert.ok(typeof designBom.textSimilarity === 'number' && designBom.scoring === 'LIBRARY_PARAMETERS');
  });

  it('a match row saved before R13-9 is read in today\'s shape with its stored score kept', () => {
    const old = readMatchedFields({ score: 0.874, matchPercent: 87, agreedCount: 6, differedCount: 2, agreed: ['Voltage'], differed: ['Sheath'], rows: [{ label: 'Voltage', design: 'a', nearest: 'a', same: true }] });
    assert.equal(old?.matchPercent, 87);
    assert.equal(old?.scoring, undefined, 'it is not relabelled as a library score');
    assert.equal(readMatchedFields({ score: 0.5, rows: [] })?.matchPercent, 50);
    assert.equal(readMatchedFields(null), null);
    assert.equal(readMatchedFields({ matchPercent: 50 }), null);
  });
});
