import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { autoFillTotal, evaluateLengthPlan, lengthPlanToLine } from './orderLengthPlan';
import { buildCable3DModel, cable3DInputFromTds, layupCentres } from './cable3d/cableLayerModel';
import { quotationRef, salesOrderRef } from './documentNumbers';
import { formatInquiryDrumScheduleExpression } from './inquiryDrumLineSummary';

describe('rc8 order length plan (total / drums / cutting)', () => {
  it('total only → Technical Office plans the drums', () => {
    const p = evaluateLengthPlan({ totalM: '15000', drums: '', cutM: '' });
    assert.equal(p.status, 'TOTAL_ONLY');
    assert.deepEqual(lengthPlanToLine(p), { requestedQuantity: 1, requestedLengthMeters: 15000, cuttingLengthMeters: undefined, quantityUom: 'M' });
  });
  it('drums × cutting = total → planned line', () => {
    const p = evaluateLengthPlan({ totalM: '6000', drums: '3', cutM: '2000' });
    assert.equal(p.status, 'PLANNED');
    assert.deepEqual(lengthPlanToLine(p), { requestedQuantity: 3, requestedLengthMeters: 6000, cuttingLengthMeters: 2000, quantityUom: 'M' });
  });
  it('15 drums × 2000 m against 15000 m is a mismatch, never 30000 silently', () => {
    const p = evaluateLengthPlan({ totalM: '15000', drums: '15', cutM: '2000' });
    assert.equal(p.status, 'MISMATCH');
    assert.equal(p.scheduledM, 30000);
    assert.equal(p.diffM, -15000);
  });
  it('half-filled plan and empty total are flagged', () => {
    assert.equal(evaluateLengthPlan({ totalM: '1000', drums: '2', cutM: '' }).status, 'INCOMPLETE');
    assert.equal(evaluateLengthPlan({ totalM: '', drums: '', cutM: '' }).status, 'EMPTY');
  });
  it('drums and cutting typed first fill the total', () => {
    assert.equal(autoFillTotal({ totalM: '', drums: '4', cutM: '500' }, 'cutM').totalM, '2000');
    assert.equal(autoFillTotal({ totalM: '900', drums: '4', cutM: '500' }, 'cutM').totalM, '900');
  });
});

describe('rc8 3D cable layer model', () => {
  it('4-core LV SWA: four cores in IEC colours, fillers, bedding, wire armour, sheath', () => {
    const m = buildCable3DModel({ conductorMaterial: 'Copper (Cu)', conductorSize: '95', cores: '4', voltage: '0.6/1 kV', insulation: 'XLPE', armour: 'SWA', sheathing: 'PVC' });
    assert.ok(m);
    assert.equal(m!.cores.length, 4);
    assert.deepEqual(m!.cores.map((c) => c.colourName), ['Brown', 'Black', 'Grey', 'Blue']);
    assert.deepEqual(m!.layers.map((l) => l.kind), ['filler', 'bedding', 'armour-wires', 'sheath']);
    const armour = m!.layers.find((l) => l.kind === 'armour-wires')!;
    assert.ok((armour.wireCount ?? 0) >= 12);
    assert.ok(m!.outerR * 2 > 30 && m!.outerR * 2 < 50, `OD ${m!.outerR * 2}`);
  });
  it('single-core MV gets semicon layers and its own copper wire screen', () => {
    const m = buildCable3DModel({ conductorMaterial: 'Copper', conductorSize: '240', cores: '1', voltage: '12/20 kV', insulation: 'XLPE', screenType: 'Copper Wire', sheathing: 'PE' });
    assert.ok(m!.mv);
    assert.equal(m!.coreScreen, 'wires');
    const c = m!.cores[0];
    assert.ok(c.innerSemiR > c.conductorR && c.outerSemiR > c.insulationR && c.screenR > c.outerSemiR);
  });
  it('returns null without a conductor size, and lays up cores without overlap', () => {
    assert.equal(buildCable3DModel({ cores: '3' }), null);
    const pts = layupCentres(5, 1);
    for (let i = 0; i < pts.length; i++)
      for (let j = i + 1; j < pts.length; j++) assert.ok(Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]) >= 1.99);
  });
  it('maps TDS armour names to configurator codes', () => {
    assert.equal(cable3DInputFromTds({ armour: 'Steel Wire' }).armour, 'SWA');
    assert.equal(cable3DInputFromTds({ armour: 'Aluminium Tape' }).armour, 'ATA');
    assert.equal(cable3DInputFromTds({ armour: 'None' }).armour, 'None');
  });
});

describe('rc8 document numbers and drum schedule cell', () => {
  it('quotation always shows its version; SO shows the offer', () => {
    assert.equal(quotationRef({ quotationNumber: 'QUO26-00001', versionNo: 1 }), 'QUO26-00001 V1');
    assert.equal(salesOrderRef({ salesOrderNumber: 'SO26-00001' }, { quotationNumber: 'QUO26-00001', versionNo: 2 }), 'SO26-00001 · QUO26-00001 V2');
  });
  it('an unplanned line reads "To be planned" instead of 1 × total', () => {
    assert.equal(formatInquiryDrumScheduleExpression({ drumType: 'Wood Reel 220', requestedQuantity: 1, requestedLengthMeters: 15000 }), 'To be planned');
    assert.equal(formatInquiryDrumScheduleExpression({ drumType: 'EWD1600', requestedQuantity: 3, cuttingLengthMeters: 2000, requestedLengthMeters: 6000 }), '3 × 2,000m (EWD1600)');
  });
});
