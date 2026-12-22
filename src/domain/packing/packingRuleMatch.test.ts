import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { PACKING_ALARM } from './packingAlarms';
import { cableConstructionLabel, cableSizeLabel, constructionClass, matchPackingRules } from './packingRuleMatch';
import { airCoilCode, readSheetRows, sheetRules } from './packingSheetTestRules';
import type { PackingCable, PackingRule } from './packingTypes';

const singleUnsheathed: PackingCable = { conductor: 'Copper', insulation: 'PVC', sheath: null, cores: '1', conductorSize: '2.5' };
const singleSheathed: PackingCable = { conductor: 'Copper', insulation: 'PVC', sheath: 'PVC', cores: '1', conductorSize: '2.5' };

describe('R13-7A building wire sheet: the sheet itself', () => {
  it('has the 45 rows of the 2021 sheet, in tables 1, 2 and 3', () => {
    const rows = readSheetRows();
    assert.equal(rows.length, 45);
    assert.deepEqual([1, 2, 3].map((t) => rows.filter((r) => r.sourceTable === t).length), [28, 12, 5]);
  });
  it('lists the 1x10 / 50 m row as CSP05 with the note that the sheet said CSP06', () => {
    const row = readSheetRows().find((r) => r.size === '1x10' && r.pieceLengthM === 50 && r.packingType === 'CARTON_SPOOL');
    assert.equal(row?.code, 'CSP05');
    assert.match(row?.note ?? '', /CSP06/);
  });
});

describe('R13-7A cable identity for the rules', () => {
  it('writes size as cores x conductor size and construction as conductor/insulation/sheath', () => {
    assert.equal(cableSizeLabel({ cores: '1', conductorSize: '2.5' }), '1x2.5');
    assert.equal(cableSizeLabel({ cores: '3C', conductorSize: '4 mm2' }), '3x4');
    assert.equal(cableSizeLabel({ cores: '1' }), null);
    assert.equal(cableConstructionLabel(singleSheathed), 'CU/PVC/PVC');
    assert.equal(cableConstructionLabel(singleUnsheathed), 'CU/PVC');
    assert.equal(cableConstructionLabel({ conductor: 'Copper' }), null);
  });
  it('classes only CU/PVC/PVC and CU/XLPE/PVC without screen or armour as the sheet constructions', () => {
    assert.equal(constructionClass(singleSheathed), 'SHEET_COMMON');
    assert.equal(constructionClass({ ...singleSheathed, insulation: 'XLPE' }), 'SHEET_COMMON');
    assert.equal(constructionClass({ ...singleSheathed, armour: 'SWA' }), 'OTHER');
    assert.equal(constructionClass({ ...singleSheathed, screen: 'CWS' }), 'OTHER');
    assert.equal(constructionClass({ ...singleSheathed, conductor: 'Aluminium' }), 'OTHER');
    assert.equal(constructionClass(singleUnsheathed), 'OTHER');
    assert.equal(constructionClass({ cores: '1', conductorSize: '2.5' }), 'UNKNOWN');
  });
});

describe('R13-7A matching a cable to the sheet (positive)', () => {
  const rules = sheetRules();
  it('an unsheathed single core takes table 1: spools and an air coil, in sheet order', () => {
    const m = matchPackingRules(rules, singleUnsheathed);
    assert.deepEqual(m.rules.map((r) => r.item?.code), ['CSP03', 'PWD04', 'PWD02', airCoilCode(230, 60)]);
    assert.deepEqual(m.rules.map((r) => r.pieceLengthM), [100, 200, 500, 100]);
    assert.equal(m.alarms.length, 0);
  });
  it('a sheathed single core of CU/PVC/PVC takes table 3 (the air coil), not table 1', () => {
    const m = matchPackingRules(rules, singleSheathed);
    assert.deepEqual(m.rules.map((r) => r.sourceTable), [3]);
    assert.equal(m.rules[0].item?.code, 'AIR-350x110');
  });
  it('a 3-core CU/XLPE/PVC cable takes table 2', () => {
    const m = matchPackingRules(rules, { conductor: 'Cu', insulation: 'XLPE', sheath: 'PVC', cores: '3', conductorSize: '2.5' });
    assert.deepEqual(m.rules.map((r) => [r.sourceTable, r.sizeLabel]), [[2, '3x2.5']]);
  });
  it('a rule an authorised user added matches by size range', () => {
    const added: PackingRule = { ...rules[0], id: 'user1', sourceTable: null, sequence: 100, sizeLabel: null, minConductorSizeMm2: 35, maxConductorSizeMm2: 95 };
    const m = matchPackingRules([...rules, added], { conductor: 'Cu', insulation: 'PVC', cores: '1', conductorSize: '50' });
    assert.deepEqual(m.rules.map((r) => r.id), ['user1']);
  });
});

describe('R13-7A matching a cable to the sheet (negative)', () => {
  const rules = sheetRules();
  it('a size that is not on the sheet has no rule and the alarm "No packing rule for this cable size"', () => {
    const m = matchPackingRules(rules, { ...singleUnsheathed, conductorSize: '240' });
    assert.equal(m.rules.length, 0);
    assert.deepEqual(m.alarms.map((a) => a.code), [PACKING_ALARM.NO_RULE]);
    assert.equal(m.alarms[0].message, 'No packing rule for this cable size');
  });
  it('an armoured or screened multi-core cable has no sheet rule', () => {
    const m = matchPackingRules(rules, { conductor: 'Cu', insulation: 'XLPE', sheath: 'PVC', armour: 'SWA', cores: '3', conductorSize: '2.5' });
    assert.equal(m.rules.length, 0);
    assert.equal(m.alarms[0].code, PACKING_ALARM.NO_RULE);
  });
  it('an unknown construction gets no sheet rule and its own alarm (the engineer chooses by hand)', () => {
    const m = matchPackingRules(rules, { cores: '1', conductorSize: '2.5' });
    assert.equal(m.rules.length, 0);
    assert.deepEqual(m.alarms.map((a) => a.code), [PACKING_ALARM.CONSTRUCTION_UNKNOWN]);
  });
  it('an unknown construction of a size the sheet does not list is simply "no packing rule for this cable size"', () => {
    const m = matchPackingRules(rules, { cores: '4', conductorSize: '50' });
    assert.deepEqual(m.alarms.map((a) => a.code), [PACKING_ALARM.NO_RULE]);
    assert.deepEqual(matchPackingRules(rules, { conductor: 'Copper' }).alarms.map((a) => a.code), [PACKING_ALARM.NO_RULE], 'no size either: no rule');
  });
  it('a closed rule (valid to in the past) is not used', () => {
    const closed = rules.map((r) => ({ ...r, validTo: '2021-01-01T00:00:00.000Z' }));
    const m = matchPackingRules(closed, singleUnsheathed, new Date('2026-12-22T00:00:00Z'));
    assert.equal(m.rules.length, 0);
    assert.equal(m.alarms[0].code, PACKING_ALARM.NO_RULE);
  });
  it('a rule that starts in the future is not used yet', () => {
    const future = rules.map((r) => ({ ...r, validFrom: '2030-01-01T00:00:00.000Z' }));
    assert.equal(matchPackingRules(future, singleUnsheathed, new Date('2026-12-22T00:00:00Z')).rules.length, 0);
  });
});

describe('R13-7A which cables get no sheet rule (the handoff words are pinned here)', () => {
  const rules = sheetRules();
  it('an aluminium or other single-core building wire (not screened, not armoured) takes table 1', () => {
    for (const odd of [{ conductor: 'Aluminium' }, { insulation: 'XLPE', sheath: null }]) {
      const m = matchPackingRules(rules, { ...singleSheathed, ...odd });
      assert.ok(m.rules.length > 0, `a single core with ${JSON.stringify(odd)} has table 1 rules`);
      assert.ok(m.rules.every((r) => r.sourceTable === 1), 'table 1 only');
    }
  });
  it('a screened or armoured SINGLE core is not building wire: no sheet rule, the alarm, and the engineer chooses by hand', () => {
    for (const odd of [{ armour: 'SWA' }, { screen: 'CWS' }]) {
      const m = matchPackingRules(rules, { ...singleSheathed, ...odd });
      assert.deepEqual(m.rules, [], `a single core with ${JSON.stringify(odd)} has no sheet rule`);
      assert.deepEqual(m.alarms.map((a) => a.code), [PACKING_ALARM.NO_RULE]);
    }
  });
  it('a multi-core cable that is not CU/PVC/PVC or CU/XLPE/PVC (armoured, screened, aluminium) gets no sheet rule, and the alarm says so', () => {
    for (const odd of [{ armour: 'SWA' }, { screen: 'CWS' }, { conductor: 'Aluminium' }]) {
      const m = matchPackingRules(rules, { ...singleSheathed, cores: '3', ...odd });
      assert.deepEqual(m.rules, [], `a 3-core cable with ${JSON.stringify(odd)} has no sheet rule`);
      assert.deepEqual(m.alarms.map((a) => a.code), [PACKING_ALARM.NO_RULE]);
    }
  });
});
