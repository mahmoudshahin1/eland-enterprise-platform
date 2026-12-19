import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  mergeCableConstructionDisplay,
  parseCableDescriptionConstruction,
  parseCableDescriptionVoltage,
} from './customerCableCatalog';
import {
  cableColourFamilyKey,
  cableConstructionFillFromDescription,
  formatCableColourCoding,
  inferCableColoursFromSiblings,
  normaliseColourList,
  withCableConstructionFill,
} from './cableConstructionFill';
import { rederiveCableConstruction, sameCableDerivedRecord, withoutDerivedCableValues } from './cableConstructionFill';
import { evaluateCableAuthority } from './cableAuthority';

const parse = parseCableDescriptionConstruction;

describe('cable description parser (Energya description schema)', () => {
  it('reads the official Cable Master forms: MV single core with screen, LV multi-core', () => {
    assert.deepEqual(parse('Al / XLPE / MDPE 18/30 kV CWs 1X630/35 mm2 RMC IEC 60502-2'), {
      conductor: 'Aluminium',
      conductorSize: '630',
      cores: '1',
      insulation: 'XLPE',
      screen: 'CWS',
      armour: 'Unarmoured',
      sheath: 'MDPE',
      standard: 'IEC 60502-2',
    });
    assert.deepEqual(parse('Cu / XLPE / LSHF 0.6/1 kV 5X185 mm2 RMC IEC 60502-1'), {
      conductor: 'Copper',
      conductorSize: '185',
      cores: '5',
      insulation: 'XLPE',
      screen: null,
      armour: 'Unarmoured',
      sheath: 'LSHF',
      standard: 'IEC 60502-1',
    });
  });

  it('reads armour layers, other screens and other standards', () => {
    const swa = parse('Cu / XLPE / SWA / PVC 0.6/1 kV 3X120 mm2 SM IEC 60502-1');
    assert.equal(swa.armour, 'SWA');
    assert.equal(swa.sheath, 'PVC');
    assert.equal(swa.insulation, 'XLPE');
    const sta = parse('Al / XLPE / STA / PVC 18/30 kV CTs 3X240/25 mm2 RMC IEC 60502-2');
    assert.deepEqual([sta.armour, sta.screen, sta.cores, sta.conductorSize], ['STA', 'CTS', '3', '240']);
    const awa = parse('Cu / XLPE / AWA / PVC 19/33 kV CTs 1X300 mm2 RMC BS 6622');
    assert.deepEqual([awa.armour, awa.standard], ['AWA', 'BS 6622']);
    assert.equal(parse('Al / XLPE / MDPE 18/30 kV AF 1X150 mm2 RMC IEC 60502-2').screen, 'AF');
    assert.equal(parse('Cu / PVC / PVC 0.6/1 kV 1X35 mm2 RMC HD 603 Pt.3G').standard, 'HD 603 Pt.3G');
    assert.equal(parse('Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2 SM BS 5467').standard, 'BS 5467');
    assert.equal(parse('TCu / XLPE / PVC 0.6/1 kV 1X10 mm2 RE IEC 60502-1').conductor, 'Tinned Copper');
    assert.equal(parse('Cu / XLPE / Al Foil / PVC 0.6/1 kV 2X1.5 mm2').screen, 'AF');
    assert.equal(parse('Cu / XLPE / Al Foil / PVC 0.6/1 kV 2X1.5 mm2').conductor, 'Copper');
  });

  it('reads sizes with a reduced neutral, decimals, pairs and the "4C" form', () => {
    assert.deepEqual(pick(parse('Cu/XLPE/SWA/PVC 3x240+120 mm2 0.6/1kV')), ['4', '240+120']);
    assert.deepEqual(pick(parse('Cu/XLPE/SWA/PVC 3X240+1X120 mm2 0.6/1 kV')), ['4', '240+120']);
    assert.deepEqual(pick(parse('Cu / XLPE / LSHF 0.6/1 kV 2X2.5 mm2 RM IEC 60502-1')), ['2', '2.5']);
    assert.deepEqual(pick(parse('Instrumentation 10x2x0.5 mm2 Cu PVC')), ['20', '0.5']);
    assert.deepEqual(pick(parse('4C 16mm2 Cu XLPE SWA PVC')), ['4', '16']);
    assert.deepEqual(pick(parse('4Cx16 Cu/PVC')), ['4', '16']);
    assert.deepEqual(pick(parse('Copper 4 core 25 sq mm armoured')), ['4', '25']);
    assert.deepEqual(pick(parse('NYM 3.5x4 mm2 CU')), ['3.5', '4']);
  });

  it('reads constructions written without the schema spacing and designation codes', () => {
    const loose = parse('XLPE/SWA/PVC 4x70 mm2 CU 0.6/1 kV');
    assert.deepEqual([loose.conductor, loose.insulation, loose.armour, loose.sheath], ['Copper', 'XLPE', 'SWA', 'PVC']);
    assert.equal(parse('NA2XY 4x240 mm2 0.6/1 kV').conductor, 'Aluminium');
    assert.equal(parse('(NA)2XS(F)2Y 1x240/25 mm2 12/20 kV').conductor, 'Aluminium');
    assert.equal(parse('N2XH 5x95 mm2 0.6/1 kV').conductor, 'Copper');
    assert.equal(parse('N2XH 5x500 mm2 AL 6/10 kV').conductor, 'Aluminium', 'a metal named in the text wins over the code');
  });

  it('states nothing it cannot read, and never mistakes an item code for cores x size', () => {
    const none = parse('Search cable QRmxquu8wv');
    assert.ok(Object.values(none).every((v) => v === null));
    const code = parse('ICO117X101C0002');
    assert.equal(code.cores, null);
    assert.equal(code.conductorSize, null);
    // A designation code alone gives no insulation/sheath/armour.
    const vde = parse('NA2XY 4x240 mm2');
    assert.deepEqual([vde.insulation, vde.sheath, vde.armour], [null, null, null]);
  });

  it('reads the voltage rating', () => {
    assert.equal(parseCableDescriptionVoltage('Cu / XLPE / MDPE 8.7/15 kV CWs 1X95/16 mm2'), '8.7/15 kV');
    assert.equal(parseCableDescriptionVoltage('H07RN-F 5x70 mm2 CU 450/750 V'), '450/750 V');
    assert.equal(parseCableDescriptionVoltage('Cu/XLPE 0.6/1kV 3x240+120 mm2'), '0.6/1 kV');
    assert.equal(parseCableDescriptionVoltage('1X120/16 mm2'), null);
  });
});

function pick(p: ReturnType<typeof parse>) {
  return [p.cores, p.conductorSize];
}

describe('filling blank construction columns', () => {
  const description = 'Cu / XLPE / MDPE 12/20 kV CWs 1X185/25 mm2 RMC IEC 60502-2';

  it('fills only blank columns and never overwrites a stored value', () => {
    const fill = cableConstructionFillFromDescription({
      description,
      conductor: 'Aluminuim',
      conductorSize: '',
      cores: null,
      armour: 'unarmoured',
    });
    assert.equal(fill.conductor, undefined, 'a stored sheet value is kept');
    assert.equal(fill.armour, undefined);
    assert.equal(fill.conductorSize, '185');
    assert.equal(fill.cores, '1');
    assert.equal(fill.voltage, '12/20 kV');
    assert.equal(fill.screen, 'CWS');
    const row = withCableConstructionFill({ description, conductor: 'Aluminuim', cores: '1C' });
    assert.equal(row.conductor, 'Aluminuim');
    assert.equal(row.cores, '1C');
    assert.equal(row.conductorSize, '185');
  });

  it('display merge shows the parsed values when the stored ones are empty', () => {
    const merged = mergeCableConstructionDisplay({ description, conductor: '', conductorSize: null });
    assert.deepEqual([merged.conductor, merged.conductorSize, merged.cores], ['Copper', '185', '1']);
  });
});

describe('colour coding from sibling cables of the same construction', () => {
  const lv = (materialNumber: string, size: string, colours: { coreColour?: string | null; sheathColour?: string | null } = {}) => ({
    materialNumber,
    description: `Cu / XLPE / LSHF 0.6/1 kV 4X${size} mm2 RMC IEC 60502-1`,
    ...colours,
  });

  it('copies the colours every sibling agrees on, in the siblings own spelling', () => {
    const rows = [lv('A', '35', { coreColour: 'Blue,Brown,Black,Grey', sheathColour: 'Black' }), lv('B', '95'), lv('C', '16')];
    const colours = inferCableColoursFromSiblings(rows);
    assert.deepEqual(colours.get('B'), { coreColour: 'Blue,Brown,Black,Grey', sheathColour: 'Black' });
    assert.deepEqual(colours.get('C'), { coreColour: 'Blue,Brown,Black,Grey', sheathColour: 'Black' });
    assert.equal(colours.has('A'), false, 'a cable with colours is not touched');
  });

  it('copies nothing when siblings disagree or the construction differs', () => {
    const disagree = inferCableColoursFromSiblings([
      lv('A', '35', { coreColour: 'Blue,Brown,Black,Grey', sheathColour: 'Black' }),
      lv('B', '50', { coreColour: 'Brown,Grey,Black,Y/G', sheathColour: 'black' }),
      lv('C', '16'),
    ]);
    assert.equal(disagree.get('C')?.coreColour, undefined);
    assert.equal(disagree.get('C')?.sheathColour, 'Black', 'Black and black are the same colour');
    const otherCores = inferCableColoursFromSiblings([
      lv('A', '35', { coreColour: 'Blue,Brown,Black,Grey', sheathColour: 'Black' }),
      { materialNumber: 'D', description: 'Cu / XLPE / LSHF 0.6/1 kV 3X35 mm2 RMC IEC 60502-1' },
    ]);
    assert.equal(otherCores.has('D'), false);
    const otherScreen = inferCableColoursFromSiblings([
      { materialNumber: 'E', description: 'Al / XLPE / MDPE 18/30 kV AF 1X150 mm2 RMC IEC 60502-2', coreColour: 'Natural', sheathColour: 'Red' },
      { materialNumber: 'F', description: 'Al / XLPE / MDPE 18/30 kV CWs 1X150/25 mm2 RMC IEC 60502-2' },
    ]);
    assert.equal(otherScreen.has('F'), false, 'a CWS cable does not take the colours of an AF cable');
  });

  it('size and voltage within the class do not change the family; stored spellings are canonicalised', () => {
    const a = cableColourFamilyKey({ description: 'Al / XLPE / MDPE 6/10 kV CWs 1X240/25 mm2 RMC IEC 60502-2' });
    const b = cableColourFamilyKey({
      description: 'Al / XLPE / MDPE 18/30 kV CWs 1X800/35 mm2 RMC IEC 60502-2',
      conductor: 'Aluminuim',
      armour: 'unarmoured',
      cores: '1C',
    });
    assert.ok(a);
    assert.equal(a, b);
    assert.equal(cableColourFamilyKey({ description: 'Search cable X' }), null);
  });

  it('formats the colour coding for the grid', () => {
    assert.equal(normaliseColourList('Brown,black , Grey'), 'Brown, Black, Grey');
    assert.equal(formatCableColourCoding('Brown,Black,Grey', 'Black'), 'Cores Brown, Black, Grey · Sheath Black');
    assert.equal(formatCableColourCoding(null, 'Black'), 'Sheath Black');
    assert.equal(formatCableColourCoding('', null), null);
  });
});

describe('derived values follow the description', () => {
  const first = 'Cu / XLPE / LSHF 0.6/1 kV 4X25 mm2 RMC BS 7870';
  const second = 'Al / XLPE / PVC 0.6/1 kV 3X50 mm2 RMC BS 7870';

  it('records what it filled, and a second run with the same description changes nothing', () => {
    const one = rederiveCableConstruction({ description: first }, null);
    assert.equal(one.values.conductor, 'Copper');
    assert.equal(one.record.fields.cores, '4');
    const again = rederiveCableConstruction({ description: first, ...one.values }, one.record);
    assert.deepEqual(again.values, {});
    assert.ok(sameCableDerivedRecord(again.record, one.record));
  });

  it('a new description re-reads the derived values but never a real one', () => {
    const one = rederiveCableConstruction({ description: first }, null);
    // The engineer set the sheath by hand since (a real value), and a colour was copied from siblings.
    const stored = { description: second, ...one.values, sheath: 'HFFR', coreColour: 'Brown, Black, Grey' };
    const record = { ...one.record, fields: { ...one.record.fields, coreColour: 'Brown, Black, Grey' } };
    const next = rederiveCableConstruction(stored, record);
    assert.equal(next.values.conductor, 'Aluminium');
    assert.equal(next.values.cores, '3');
    assert.equal(next.values.conductorSize, '50');
    assert.equal('sheath' in next.values, false, 'a value changed by hand is real data and stays');
    assert.equal('insulation' in next.values, false, 'XLPE read again from the new description: nothing to write');
    assert.equal(next.values.coreColour, null, 'colour from the old construction is cleared for the sibling fill');
    assert.equal(next.record.description, second);
    assert.equal(next.record.fields.sheath, undefined);
  });

  it('a value the caller gives now is never cleared, even when it equals what was derived', () => {
    const one = rederiveCableConstruction({ description: first }, null);
    const next = rederiveCableConstruction({ description: second, ...one.values }, one.record, new Set(['conductor'] as const));
    assert.equal('conductor' in next.values, false);
    assert.equal(next.record.fields.conductor, undefined);
  });

  it('an unchanged construction keeps its derived colours when only the wording changes', () => {
    const one = rederiveCableConstruction({ description: first }, null);
    const record = { ...one.record, fields: { ...one.record.fields, sheathColour: 'Black' } };
    const next = rederiveCableConstruction({ description: `${first} rev`, ...one.values, sheathColour: 'Black' }, record);
    assert.deepEqual(next.values, {});
    assert.equal(next.record.fields.sheathColour, 'Black');
  });
});

describe('derived values never count as authoritative', () => {
  const derived = {
    description: 'CU/XLPE/PVC 1x16 mm2 0.6/1 kV',
    fields: { voltage: '0.6/1 kV', conductor: 'Cu', conductorSize: '16', cores: '1', insulation: 'XLPE', armour: 'Unarmoured', coreColour: 'Black' },
  };
  const row = {
    materialNumber: '10009487',
    description: 'CU/XLPE/PVC 1x16 mm2 0.6/1 kV',
    family: 'LV',
    voltage: '0.6/1 kV',
    conductor: 'Cu',
    conductorSize: '16',
    cores: '1',
    insulation: 'XLPE',
    armour: 'Unarmoured',
    sheath: 'PVC',
    coreColour: 'Black',
  };

  it('blanks exactly the values still as they were derived', () => {
    const out = withoutDerivedCableValues(row, derived);
    for (const key of ['voltage', 'conductor', 'conductorSize', 'cores', 'insulation', 'armour', 'coreColour'] as const) assert.equal(out[key], null, key);
    assert.equal(out.family, 'LV');
    assert.equal(out.sheath, 'PVC');
    assert.equal(out.description, row.description);
    assert.equal(row.voltage, '0.6/1 kV', 'the input row is not changed');
  });

  it('keeps a value changed since it was derived, and the whole row when nothing was derived', () => {
    assert.equal(withoutDerivedCableValues({ ...row, insulation: 'EPR' }, derived).insulation, 'EPR');
    assert.deepEqual(withoutDerivedCableValues(row, null), row);
  });

  it('an unmapped official cable stays CONFIGURATION_REQUIRED for structured configurator fields (8a regression)', () => {
    const snapshot = { id: 'c1', itemCode: 'I1', customerCode: 'C1', status: 'ACTIVE', ...withoutDerivedCableValues(row, derived) };
    const config = { materialNumber: '10009487', family: 'LV', voltage: '600/1000V', conductor: 'Copper', conductorSize: 16, cores: 1, insulation: 'XLPE' };
    const compatibility = [{ fromKind: 'FAMILY', fromCode: 'LV', toKind: 'VOLTAGE', toCode: '600/1000V', relation: 'ALLOWED' as const }];
    const decision = evaluateCableAuthority(config, { cables: [snapshot], parameters: [], compatibility });
    assert.equal(decision.code, 'CONFIGURATION_REQUIRED');
    // Before the fix the derived values made the same cable count as mapped.
    const withDerived = evaluateCableAuthority(config, { cables: [{ ...snapshot, ...row }], parameters: [], compatibility });
    assert.notEqual(withDerived.code, 'CONFIGURATION_REQUIRED');
  });
});
