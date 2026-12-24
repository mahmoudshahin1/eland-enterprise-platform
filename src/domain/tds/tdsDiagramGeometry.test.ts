import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { TDS_PALETTE } from './tdsPalette';
import { buildCableHeroScene, buildCrossSectionScene, transformShapes, type DiagramShape } from './tdsDiagramGeometry';
import { buildTdsSheet, type TdsCableInput } from './tdsSheetModel';

const issuedOn = new Date(2026, 10, 24);

const lv3: TdsCableInput = {
  materialNumber: '10000700',
  description: 'Cu / XLPE / PVC 0.6/1 kV 3X70 mm2 IEC 60502-1',
  voltage: '0.6/1 kV',
  conductorSize: '70',
  cores: '3',
  standard: 'IEC 60502-1',
  approvalStatus: 'APPROVED',
};

const mvArmoured: TdsCableInput = {
  materialNumber: '10009900',
  description: 'Cu / XLPE/CWS/SWA / MDPE 6/10 kV 3X120 mm2 IEC 60502-2',
  voltage: '6/10 kV',
  conductorSize: '120',
  cores: '3',
  standard: 'IEC 60502-2',
  approvalStatus: 'APPROVED',
};

const circles = (shapes: DiagramShape[]) => shapes.filter((s): s is Extract<DiagramShape, { kind: 'circle' }> => s.kind === 'circle');

describe('TDS diagram geometry', () => {
  it('threeCore_usesPhaseColoursRedYellowBlue', () => {
    const sheet = buildTdsSheet(lv3, { issuedOn });
    const fills = circles(buildCrossSectionScene(sheet.payload, sheet.physical).shapes).map((c) => c.fill);
    for (const phase of ['#b3283d', '#e0b92a', '#2a6aa8']) assert.ok(fills.includes(phase), phase);
  });

  it('a medium voltage cable shows white insulation and a metal screen, not phase colours', () => {
    const sheet = buildTdsSheet(mvArmoured, { issuedOn });
    const shapes = buildCrossSectionScene(sheet.payload, sheet.physical).shapes;
    const gradientIds = circles(shapes).flatMap((c) => (typeof c.fill === 'string' ? [] : [c.fill.id]));
    assert.ok(gradientIds.includes('in'), 'white insulation gradient');
    assert.ok(gradientIds.includes('cu'), 'copper screen wires');
    assert.ok(gradientIds.includes('st'), 'steel armour wires');
    assert.ok(shapes.some((s) => s.kind === 'ring'));
  });

  it('the hero scene has one numbered call-out per legend layer and a 930x238 view box', () => {
    const sheet = buildTdsSheet(mvArmoured, { issuedOn });
    const scene = buildCableHeroScene(sheet);
    assert.deepEqual(scene.viewBox, { x: 0, y: 0, width: 930, height: 238 });
    const numbers = scene.shapes.filter((s) => s.kind === 'text' && /^\d+$/.test(s.text)).map((s) => (s.kind === 'text' ? s.text : ''));
    assert.ok(numbers.length >= 4);
    assert.equal(new Set(numbers).size, numbers.length);
    assert.deepEqual(
      numbers.map(Number).sort((a, b) => a - b),
      sheet.legend.map((l) => l.n),
      'every legend layer has its own step and call-out'
    );
    assert.ok(scene.shapes.some((s) => s.kind === 'circle' && s.fill === TDS_PALETTE.blue), 'call-out discs use the palette blue');
  });

  it('the cut-away draws helical wires and strands as curved paths that stay inside the view box', () => {
    const sheet = buildTdsSheet(mvArmoured, { issuedOn });
    const paths = buildCableHeroScene(sheet).shapes.filter((s): s is Extract<DiagramShape, { kind: 'path' }> => s.kind === 'path');
    assert.ok(paths.filter((s) => !s.closed && s.stroke).length > 50, 'armour wires, screen wires and conductor strands');
    for (const shape of paths) {
      for (const [x, y] of shape.points) {
        assert.ok(Number.isFinite(x) && Number.isFinite(y), 'finite point');
        assert.ok(x >= 0 && x <= 930 && y >= 0 && y <= 238, `point ${x},${y} inside the view box`);
      }
    }
  });

  it('every number in every shape is finite', () => {
    for (const cable of [lv3, mvArmoured]) {
      const sheet = buildTdsSheet(cable, { issuedOn });
      for (const shape of buildCableHeroScene(sheet).shapes) {
        for (const value of Object.values(shape)) {
          if (typeof value === 'number') assert.ok(Number.isFinite(value), `${shape.kind} has a non-finite number`);
        }
      }
    }
  });

  it('transformShapes scales radii and positions together', () => {
    const moved = transformShapes([{ kind: 'circle', cx: 1, cy: 2, r: 3, fill: '#fff', strokeWidth: 0.5 }], 10, 20, 2);
    assert.deepEqual(moved[0], { kind: 'circle', cx: 12, cy: 24, r: 6, fill: '#fff', strokeWidth: 1 });
  });
});
