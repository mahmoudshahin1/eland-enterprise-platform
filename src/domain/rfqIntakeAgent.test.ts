import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  extractBoqLines,
  extractTextLines,
  intakeLineLengthMeters,
  proposeLine,
  proposeLines,
} from './rfqIntakeAgent';
import { normaliseVoltage, parseCableRequest } from './cableLibrary/cableRequestParser';
import { cableParamsFromAttributes } from './cableLibrary/cableParameters';
import type { LibraryCable } from './cableLibrary/cableRematch';

const rows = [
  { materialNumber: '10009490', description: 'Cu / XLPE / LSHF 0.6/1 kV 1X50 mm2 RMC IEC 60502-1' },
  { materialNumber: '10009500', description: 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2 RM IEC 60502-1' },
  { materialNumber: '10009501', description: 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X95 mm2 RM IEC 60502-1' },
  { materialNumber: '10011100', description: 'Cu / XLPE / MDPE 6/10 kV CWs 1X70/16 mm2 RMC IEC 60502-2' },
  { materialNumber: '10011200', description: 'Al / XLPE / MDPE 12/20 kV CWs 1X50/16 mm2 RMC IEC 60502-2' },
];
/** The Cable Master rows as the library holds them (parameters read from the description by the one parser). */
const CATALOGUE: LibraryCable[] = rows.map((r) => ({
  source: 'CABLE_MASTER' as const,
  id: r.materialNumber,
  materialNumber: r.materialNumber,
  description: r.description,
  params: cableParamsFromAttributes({}, r.description),
  reference: r.materialNumber,
}));

describe('parseCableRequest', () => {
  it('reads a typical BOQ description', () => {
    assert.deepEqual(parseCableRequest('4×240 mm² Cu/XLPE/SWA/PVC 0.6/1 kV IEC 60502-1, black'), {
      conductor: 'CU', cores: 4, sizeMm2: 240, insulation: 'XLPE', armour: 'SWA', sheath: 'PVC',
      voltage: '0.6/1', standard: 'IEC 60502-1', colour: 'BLACK',
    });
  });

  it('reads the Cable Master description format, including screen CSA', () => {
    const p = parseCableRequest('Al / XLPE / MDPE 12/20 kV CWs 1X50/16 mm2 RMC IEC 60502-2');
    assert.equal(p.conductor, 'AL');
    assert.equal(p.cores, 1);
    assert.equal(p.sizeMm2, 50);
    assert.equal(p.screenMm2, 16);
    assert.equal(p.sheath, 'MDPE');
    assert.equal(p.screen, 'CWS');
    assert.equal(p.voltage, '12/20');
  });

  it('reads "3C 70" style and a single-value voltage', () => {
    const p = parseCableRequest('3C 70 sqmm copper XLPE armoured 11kV');
    assert.equal(p.cores, 3);
    assert.equal(p.sizeMm2, 70);
    assert.equal(p.conductor, 'CU');
    assert.equal(p.voltage, '6.35/11');
  });

  it('does not treat PVC insulation as the sheath when it is the only PVC', () => {
    const p = parseCableRequest('1x2.5 mm2 Cu PVC 450/750V');
    assert.equal(p.insulation, 'PVC');
    assert.equal(p.sheath, undefined);
  });
});

describe('normaliseVoltage', () => {
  it('normalises comma decimals and spacing', () => {
    assert.equal(normaliseVoltage('0,6/1kV'), '0.6/1');
    assert.equal(normaliseVoltage('127 / 220 KV'), '127/220');
  });
  it('reads a volt pair written straight after the numbers, as on flexible cables', () => {
    assert.equal(normaliseVoltage('H07RN-F 450/750V 3x2.5'), '450/750');
    assert.equal(normaliseVoltage('H07RN-F 450/750 V 3x2.5'), '450/750');
  });
});

describe('proposeLine', () => {
  it('EXISTS when every stated parameter matches', () => {
    const p = proposeLine({ lineNo: 1, text: '4x240 Cu XLPE SWA PVC 0.6/1kV', quantity: 2, uom: 'km' }, CATALOGUE);
    assert.equal(p.outcome, 'EXISTS');
    assert.equal(p.candidates[0]?.materialNumber, '10009500');
    assert.equal(p.uom, 'KM');
    assert.deepEqual(p.questions, []);
  });

  it('CLOSE when the core matches but the sheath differs', () => {
    const p = proposeLine({ lineNo: 2, text: '4x95 Cu XLPE SWA LSHF 0.6/1 kV', quantity: 1.5, uom: 'km' }, CATALOGUE);
    assert.equal(p.outcome, 'CLOSE');
    assert.equal(p.candidates[0]?.materialNumber, '10009501');
    assert.match(p.reason, /Sheath LSHF vs PVC/);
  });

  it('NEW_DESIGN when no released cable has the same core', () => {
    const p = proposeLine({ lineNo: 3, text: '1x1000 mm2 Cu XLPE HDPE 127/220 kV', quantity: 1.2, uom: 'km' }, CATALOGUE);
    assert.equal(p.outcome, 'NEW_DESIGN');
  });

  it('never invents a quantity: missing quantity becomes a question', () => {
    const p = proposeLine({ lineNo: 4, text: '1x50 Cu XLPE LSHF 0.6/1 kV', quantity: null }, CATALOGUE);
    assert.equal(p.quantity, null);
    assert.equal(p.outcome, 'EXISTS');
    assert.ok(p.questions.some((q) => /quantity is missing/.test(q)));
  });

  it('NEEDS_INFO when size or cores are missing', () => {
    const p = proposeLine({ lineNo: 5, text: 'Copper XLPE cable for lighting', quantity: 3, uom: 'km' }, CATALOGUE);
    assert.equal(p.outcome, 'NEEDS_INFO');
    assert.ok(p.questions.length > 0);
  });

  it('NEEDS_INFO when voltage is not stated', () => {
    const p = proposeLine({ lineNo: 6, text: '4x240 Cu XLPE SWA PVC', quantity: 1, uom: 'km' }, CATALOGUE);
    assert.equal(p.outcome, 'NEEDS_INFO');
    assert.ok(p.questions.some((q) => /voltage/.test(q)));
  });

  it('does not match aluminium request to copper cable', () => {
    const p = proposeLine({ lineNo: 7, text: 'Al XLPE MDPE 1x70/16 6/10 kV', quantity: 1, uom: 'km' }, CATALOGUE);
    assert.notEqual(p.outcome, 'EXISTS');
  });
});

describe('extractBoqLines', () => {
  it('finds the header row and reads description, quantity and unit', () => {
    const rows = [
      ['SUBSTATION PACKAGE 4 — BOQ'],
      [],
      ['Item', 'Description', 'Unit', 'Qty'],
      ['1', '4x240 Cu XLPE SWA PVC 0.6/1kV', 'km', '2'],
      ['', 'LV CABLES'],
      ['2', '1x1000 Cu XLPE HDPE 127/220 kV', 'm', '1,200'],
      ['3', '4x95 Cu XLPE SWA PVC 0.6/1kV', 'km', ''],
    ];
    const out = extractBoqLines(rows, 'BOQ.xlsx');
    assert.equal(out.headerRow, 2);
    assert.equal(out.lines.length, 3);
    assert.equal(out.lines[1].quantity, 1200);
    assert.equal(out.lines[1].uom, 'm');
    assert.equal(out.lines[2].quantity, null);
    assert.equal(out.lines[0].source, 'BOQ.xlsx · row 4');
  });
});

describe('extractBoqLines: figures are not cables', () => {
  it('reads only the cable lines of the app\'s own inquiry export', () => {
    const rows = [
      ['Inquiry Summary'],
      ['Cable Lines'],
      ['Inquiry Number', 'Line Number', 'Cable Material Number', 'Cable Description', 'Total Length'],
      ['QUO26-00001', 1, '10009490', 'Cu / XLPE / LSHF 0.6/1 kV 1X50 mm2', 511785],
      [],
      ['Drum Schedule'],
      ['Inquiry Number', 'Line Number', 'Drum Code', 'Number of Drums', 'Cutting Length M'],
      ['QUO26-00001', 1, 'EWD1700-10', 100, 5000],
      ['QUO26-00001', 1, 'EWD2600-K26', 1, 11785],
    ];
    const out = extractBoqLines(rows, 'Inquiry.xlsx');
    assert.equal(out.lines.length, 1);
    assert.equal(out.lines[0].materialNumber, '10009490');
    assert.equal(out.lines[0].quantity, 511785);
  });

  it('leaves out a row whose description is only a figure, and keeps one that is a material number', () => {
    const rows = [['Description', 'Qty'], ['4x95 Cu XLPE PVC 0.6/1kV', '500'], ['5000', ''], ['11,785 m', ''], ['99000002', '300']];
    assert.deepEqual(extractBoqLines(rows, 'BOQ.xlsx').lines.map((l) => l.text), ['4x95 Cu XLPE PVC 0.6/1kV', '99000002']);
  });
});

describe('extractTextLines and proposeLines', () => {
  it('reads pasted lines with trailing quantities and summarises outcomes', () => {
    const ex = extractTextLines('4x240 Cu XLPE SWA PVC 0.6/1kV - 2 km\n1x1000 Cu XLPE HDPE 127/220 kV - 1200 m\nNotes only');
    assert.equal(ex.lines.length, 2);
    const result = proposeLines(ex.lines, CATALOGUE);
    assert.equal(result.summary.exists, 1);
    assert.equal(result.summary.newDesign, 1);
    assert.equal(result.summary.missingQuantity, 0);
  });
});

describe('intakeLineLengthMeters', () => {
  it('turns the confirmed quantity into the required metres', () => {
    assert.equal(intakeLineLengthMeters(2, 'KM'), 2000);
    assert.equal(intakeLineLengthMeters(2.5, 'km'), 2500);
    assert.equal(intakeLineLengthMeters(750, 'M'), 750);
  });
});
