import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildTdsSheet, isCableApprovedByTechnicalOffice, normalizeVoltage, tdsPayloadFromCable, type TdsCableInput } from './tdsSheetModel';
import { dcResistance20, designation, minimumBendingRadiusMm, voltageLabel } from './tdsEngineering';

/** The reference sheet: Cu / PVC / PVC 0.6/1 kV 1×95 mm², Ø 18.2 mm, 1078 kg/km. */
const nyy: TdsCableInput = {
  materialNumber: '10000654',
  description: 'Cu / PVC / PVC 0.6/1 kV 1X95 mm2 RMC IEC 60502-1',
  family: 'LV',
  voltage: '0.6/1 kV',
  conductor: 'Copper',
  conductorSize: '95',
  cores: '1',
  insulation: 'PVC',
  sheath: 'PVC',
  standard: 'IEC 60502-1',
  diameterMm: 18.2,
  weightKgKm: 1078,
  approvalStatus: 'IMPORTED',
};

describe('TDS sheet model — reference sheet NYY 0.6/1 (1.2) kV 1×95', () => {
  const sheet = buildTdsSheet(nyy, { issuedOn: new Date(2026, 10, 24) });

  it('title, designation, voltage label and metadata match the reference', () => {
    assert.equal(sheet.designation, 'NYY');
    assert.equal(sheet.voltageLabel, '0.6/1 (1.2) kV');
    assert.equal(sheet.categoryTitle, 'LOW VOLTAGE POWER CABLE');
    assert.equal(sheet.documentNumber, 'TDS-10000654');
    assert.equal(sheet.revision, '00');
    assert.equal(sheet.issued, '24/11/2026');
    assert.equal(sheet.materialNumber, '10000654');
    assert.deepEqual(sheet.keySpecs, ['Copper Conductor', 'PVC Insulation', 'PVC Sheath', 'IEC 60502-1']);
  });

  it('numbered layer legend runs conductor → insulation → sheath', () => {
    assert.deepEqual(
      sheet.legend.map((l) => `${l.n} ${l.label}`),
      ['1 Copper Conductor', '2 PVC Insulation', '3 PVC Sheath']
    );
    assert.deepEqual(sheet.construction, [
      'Compact circular stranded plain copper conductor',
      'PVC insulated',
      'And extruded by coloured Polyvinyl Chloride (PVC) as an outer sheath (Black)',
    ]);
  });

  it('general information rows', () => {
    const row = (label: string) => sheet.general.find((g) => g.label === label)?.value;
    assert.equal(row('Short Description'), 'Cu / PVC/PVC NYY');
    assert.equal(row('Voltage'), '0.6/1 (1.2) kV');
    assert.equal(row('Conductor'), 'Stranded Circular Compacted Copper Conductor according to IEC 60228 Class 2');
    assert.equal(row('Insulation / Temperature'), 'Polyvinyl Chloride (PVC) according to IEC 60502-1 / 70°C');
    assert.equal(row('Sheathing Material / Color'), 'PVC / Black');
  });

  it('electrical data: IEC 60228 R20 0.193, 0.231 Ω/km at 70 °C, reactance ≈ 0.086, MV-only columns blank', () => {
    assert.equal(sheet.electrical.size, '1 X 95');
    assert.equal(sheet.electrical.r20, '0.193');
    assert.equal(sheet.electrical.rTheta, '0.231');
    assert.ok(Math.abs(Number(sheet.electrical.reactance) - 0.086) <= 0.003, sheet.electrical.reactance);
    assert.equal(sheet.electrical.capacitance, '—');
    assert.deepEqual(
      sheet.electricalTemps.map((t) => t.value),
      ['70 °C', '160 °C', '160 °C']
    );
  });

  it('specification table prefers the real Cable Master OD and weight; bending radius follows the real OD', () => {
    assert.deepEqual(sheet.specification, {
      coresBySize: '1 X 95',
      overallDiameter: '18.2',
      weight: '1078',
      bendingRadius: '275',
      screenCsa: '—',
      packingType: 'wooden drum',
    });
  });

  it('falls back to the engineering estimate when the master has no diameter / weight', () => {
    const estimated = buildTdsSheet({ ...nyy, diameterMm: null, weightKgKm: null }, { issuedOn: new Date(2026, 10, 24) });
    assert.ok(Number(estimated.specification.overallDiameter) > 10 && Number(estimated.specification.overallDiameter) < 30);
    assert.ok(Number(estimated.specification.weight) > 500 && Number(estimated.specification.weight) < 2500);
  });

  it('carries NO customer name or customer logo anywhere in the model', () => {
    const json = JSON.stringify(sheet);
    assert.doesNotMatch(json, /prepared for/i);
    assert.doesNotMatch(json, /customer/i);
    assert.doesNotMatch(json, /logo/i);
    assert.equal('preparedFor' in sheet, false);
    assert.equal(sheet.preparedBy, 'Energya Technical Office');
  });
});

describe('TDS DRAFT notice — only while not approved by the Technical Office', () => {
  it('shown for imported / pending cables, hidden once approved', () => {
    for (const status of ['IMPORTED', 'PENDING_TO_APPROVAL', null, undefined, '']) {
      assert.equal(buildTdsSheet({ ...nyy, approvalStatus: status }).draft, true, String(status));
    }
    for (const status of ['APPROVED', 'APPROVED_MAPPING', 'approved']) {
      assert.equal(buildTdsSheet({ ...nyy, approvalStatus: status }).draft, false, status);
    }
    assert.equal(isCableApprovedByTechnicalOffice('APPROVED'), true);
    assert.equal(buildTdsSheet(nyy).draftNotice, 'DRAFT — calculated values pending Technical Office review');
  });
});

describe('TDS mapping and engineering helpers', () => {
  it('normalises the voltage forms found in Cable Master', () => {
    assert.equal(normalizeVoltage('0.6/1 kV'), '0.6/1kV');
    assert.equal(normalizeVoltage('600/1000V'), '0.6/1kV');
    assert.equal(normalizeVoltage('600/1000 V (0.6/1 kV)'), '0.6/1kV');
    assert.equal(normalizeVoltage('300/500V'), '300/500V');
    assert.equal(normalizeVoltage(null, 'Cu / XLPE/CWS / MDPE 6/10 kV 1X120/16 mm2'), '6/10kV');
    assert.equal(voltageLabel('6/10kV'), '6/10 (12) kV');
    assert.equal(voltageLabel('300/500V'), '300/500 V');
  });

  it('maps a medium voltage screened, armoured construction (MV semicon rows, capacitance filled)', () => {
    const mv = buildTdsSheet({
      materialNumber: '90000001',
      description: 'Cu / XLPE/CWS/SWA / MDPE 6/10 kV 3X120 mm2 IEC 60502-2',
      cores: '3',
      conductorSize: '120',
      voltage: '6/10 kV',
      approvalStatus: 'APPROVED',
    });
    assert.equal(mv.categoryTitle, 'MEDIUM VOLTAGE POWER CABLE');
    assert.equal(mv.designation, 'N2XSR2Y');
    assert.ok(mv.general.some((g) => g.label === 'Inner Semi Conductor'));
    assert.ok(mv.general.some((g) => g.label === 'Screening Type' && g.value === 'Copper Wire'));
    assert.ok(mv.general.some((g) => g.label === 'Armour' && /Steel Wire/.test(g.value)));
    assert.notEqual(mv.electrical.capacitance, '—');
    assert.equal(mv.draft, false);
    assert.ok(mv.legend.length >= 7);
  });

  it('payload derives insulation, sheath, screen and armour from the description when fields are empty', () => {
    const p = tdsPayloadFromCable({ materialNumber: 'x', description: 'Al / XLPE/CTS/AWA / HDPE 12/20 kV 1X240 mm2 IEC 60502-2' });
    assert.equal(p.conductor_material, 'Aluminium');
    assert.equal(p.insulation, 'XLPE');
    assert.equal(p.sheath, 'HDPE');
    assert.equal(p.metal_screen, 'Copper Tape');
    assert.equal(p.armour, 'Aluminium Wire');
    assert.equal(p.voltage_class, 'M.V');
    assert.equal(p.cross_section, 240);
  });

  it('IEC 60228 resistance table, designation and bending radius', () => {
    assert.equal(dcResistance20('Copper', 95), 0.193);
    assert.equal(dcResistance20('Aluminium', 240), 0.125);
    assert.equal(designation({ conductor_material: 'Copper', insulation: 'PVC', sheath: 'PVC' }), 'NYY');
    assert.equal(
      designation({ conductor_material: 'Aluminium', insulation: 'XLPE', metal_screen: 'Copper Wire', armour: 'Steel Wire', sheath: 'PVC' }),
      'NA2XSRY'
    );
    assert.equal(minimumBendingRadiusMm(18.2, 1), 275);
    assert.equal(minimumBendingRadiusMm(30, 3), 360);
  });
});
