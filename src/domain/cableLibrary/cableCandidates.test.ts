import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { acceptableAsExactMaterialNumber, MAX_CABLE_CANDIDATES, namedMaterialNumber, proposeCableCandidates } from './cableCandidates';
import { cableParamsFromAttributes, readCableParameters } from './cableParameters';
import { compareCableParams, rankCableCandidates, type LibraryCable } from './cableRematch';
import { descriptionWords, textSimilarity } from './cableTextSimilarity';
import { extractBoqLines } from '../rfqIntakeAgent';

const cable = (materialNumber: string, description: string, source: LibraryCable['source'] = 'CABLE_MASTER'): LibraryCable => ({
  source,
  id: materialNumber,
  materialNumber,
  description,
  params: cableParamsFromAttributes({}, description),
  reference: materialNumber,
});

const LIBRARY: LibraryCable[] = [
  cable('10009500', 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2 RM IEC 60502-1'),
  cable('10009501', 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X95 mm2 RM IEC 60502-1'),
  cable('10009502', 'Cu / XLPE / SWA / LSHF 0.6/1 kV 4X240 mm2 RM IEC 60502-1'),
  cable('10009503', 'Cu / XLPE / PVC 0.6/1 kV 4X240 mm2 RM IEC 60502-1'),
  cable('10011200', 'Al / XLPE / MDPE 12/20 kV CWs 1X50/16 mm2 RMC IEC 60502-2'),
];

describe('R13-9 the one matcher: candidates with separate scores', () => {
  it('an item that names a material number of the library gets that cable first, shown as 100%, by its Material No. column or a word of its text', () => {
    const byColumn = proposeCableCandidates({ text: '4x240 Cu XLPE SWA PVC 0.6/1kV', materialNumber: ' 10009500 ' }, LIBRARY);
    assert.equal(byColumn.namedMaterialNumber, '10009500');
    assert.equal(byColumn.candidates[0].materialNumber, '10009500');
    assert.equal(byColumn.candidates[0].exactMaterialNumber, true);
    assert.equal(byColumn.candidates[0].matchPercent, 100);
    const byText = proposeCableCandidates({ text: 'Supply of 10009501 as per list' }, LIBRARY);
    assert.equal(byText.candidates[0].materialNumber, '10009501');
    assert.equal(byText.candidates[0].matchPercent, 100);
    assert.equal(acceptableAsExactMaterialNumber(byText.candidates[0]), true);
  });

  it('a number the library does not hold, or a short word, names nothing', () => {
    assert.equal(namedMaterialNumber({ text: 'cable 99999999', materialNumber: '99999999' }, LIBRARY), null);
    assert.equal(namedMaterialNumber({ text: 'cable 1000 m' }, [cable('1000', 'Cu 1X1000 0.6/1 kV')]), null, 'four digits in the text are not taken for a material number');
    const none = proposeCableCandidates({ text: 'Notes only', materialNumber: 'X' }, LIBRARY);
    assert.deepEqual(none.candidates, [], 'no stated parameter and no material number: nothing is offered, nothing is guessed');
    const vague = proposeCableCandidates({ text: 'Copper XLPE cable for lighting 0.6/1 kV' }, LIBRARY);
    assert.deepEqual(vague.candidates, [], 'without cores and size nothing is offered (one stated word would put every copper cable at 100%)');
  });

  it('the parameter score is the library weights (the same number as Rematch), and is not the shown percent for a named number', () => {
    const item = { text: '4x95 Cu XLPE SWA PVC 0.6/1 kV' };
    const proposal = proposeCableCandidates(item, LIBRARY);
    const top = proposal.candidates[0];
    assert.equal(top.materialNumber, '10009501');
    assert.equal(top.parameterScore, compareCableParams(proposal.params, LIBRARY[1].params).matchPercent);
    assert.equal(top.matchPercent, top.parameterScore);
    assert.equal(top.exactMaterialNumber, false);
    // Rematch ranks the same pair to the same number.
    const rematch = rankCableCandidates(proposal.params, LIBRARY, { limit: 5 }).find((c) => c.materialNumber === '10009501')!;
    assert.equal(rematch.matchPercent, top.parameterScore);
  });

  it('the text similarity is its own figure: it never changes the parameter score', () => {
    const a = proposeCableCandidates({ text: '4x240 Cu XLPE SWA PVC 0.6/1 kV' }, LIBRARY).candidates.find((c) => c.materialNumber === '10009500')!;
    const b = proposeCableCandidates({ text: '4x240 Cu XLPE SWA PVC 0.6/1 kV, power cable for the pump house, delivered to site' }, LIBRARY).candidates.find((c) => c.materialNumber === '10009500')!;
    assert.equal(a.parameterScore, b.parameterScore);
    assert.notEqual(a.textSimilarity, b.textSimilarity);
    assert.ok(a.textSimilarity > b.textSimilarity);
    assert.equal(textSimilarity('4x240 Cu', '4x240 Cu'), 100);
    assert.equal(textSimilarity('4x240 Cu', 'Al 1x50'), 0);
    assert.equal(textSimilarity('', 'Al 1x50'), 0);
    assert.deepEqual(descriptionWords('4×240 mm2 Cu, 1,5 kV cable'), ['4X240', 'CU', '1.5']);
  });

  it('gives at most three candidates, one row per cable, best first, with what matched, differs and is unknown', () => {
    const doubled = [...LIBRARY, cable('10009500', 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2', 'C2_LIBRARY')];
    const proposal = proposeCableCandidates({ text: '4x240 Cu XLPE SWA PVC 0.6/1 kV' }, doubled);
    assert.ok(proposal.candidates.length <= MAX_CABLE_CANDIDATES);
    assert.equal(proposal.candidates.length, 3);
    assert.equal(new Set(proposal.candidates.map((c) => c.materialNumber)).size, 3, 'the same material number is not listed twice');
    assert.equal(proposal.candidates[0].materialNumber, '10009500');
    assert.equal(proposal.candidates[0].source, 'CABLE_MASTER', 'the Cable Master row comes before the C2 row of the same number');
    assert.equal(proposal.candidates[0].exact, true);
    const lshf = proposal.candidates.find((c) => c.materialNumber === '10009502');
    assert.ok(lshf?.differences.some((d) => d.label === 'Sheath'), 'the sheath that differs is named');
    assert.ok(proposal.candidates.every((c, i, all) => i === 0 || all[i - 1].parameterScore >= c.parameterScore || !all[i - 1].coreMatch === !c.coreMatch));
    assert.ok(proposal.candidates.every((c) => Array.isArray(c.matched) && Array.isArray(c.unknown)));
  });

  it('a material number that names a cable whose core differs from the text is flagged, and is not taken by "accept all exact"', () => {
    const conflict = proposeCableCandidates({ text: '4x95 Cu XLPE SWA PVC 0.6/1 kV', materialNumber: '10009500' }, LIBRARY).candidates[0];
    assert.equal(conflict.exactMaterialNumber, true);
    assert.equal(conflict.matchPercent, 100);
    assert.equal(conflict.materialNumberConflict, true);
    assert.ok(conflict.differences.some((d) => d.label === 'Size'));
    assert.equal(acceptableAsExactMaterialNumber(conflict), false);
    const fine = proposeCableCandidates({ text: '4x240 Cu XLPE SWA PVC 0.6/1 kV', materialNumber: '10009500' }, LIBRARY).candidates[0];
    assert.equal(fine.materialNumberConflict, false);
    assert.equal(acceptableAsExactMaterialNumber(fine), true);
  });

  it('a close candidate is never marked exact material number, whatever its percent', () => {
    const proposal = proposeCableCandidates({ text: '4x240 Cu XLPE SWA LSHF 0.6/1 kV' }, LIBRARY);
    assert.ok(proposal.candidates.every((c) => !c.exactMaterialNumber && !acceptableAsExactMaterialNumber(c)));
  });

  it('a BOQ with a Material No. column carries the number to each item; a row with only a number is an item', () => {
    const rows = [
      ['Item', 'Material No.', 'Description', 'Qty', 'Unit'],
      ['1', '10009500', '4x240 Cu XLPE SWA PVC 0.6/1kV', '2', 'km'],
      ['2', '', '4x95 Cu XLPE SWA PVC 0.6/1kV', '1', 'km'],
      ['3', '10009502', '', '3', 'km'],
      ['', '', 'LV CABLES', '', ''],
    ];
    const out = extractBoqLines(rows, 'list.xlsx');
    assert.deepEqual(out.lines.map((l) => l.materialNumber ?? null), ['10009500', null, '10009502']);
    assert.equal(out.lines[2].text, '10009502');
    assert.deepEqual(out.lines.map((l) => l.text).slice(0, 2), ['4x240 Cu XLPE SWA PVC 0.6/1kV', '4x95 Cu XLPE SWA PVC 0.6/1kV'], 'an Item column beside Description is not read as the description');
  });
});

describe('R13-9 one reader: the same text gives the same parameters and the same score in the proposals and in Rematch', () => {
  const TEXTS = [
    'Cu / XLPE / SWA / PVC 600/1000V 4x240 mm2 IEC 60502-1',
    'Cu XLPE SWA PVC 0.6/1 kV 4x240 mm2 overall diameter 62 mm 9500 kg/km',
    '4x95 Cu XLPE SWA PVC 600/1000 V OD 45mm',
  ];
  for (const text of TEXTS) {
    it(`"${text}"`, () => {
      const proposal = proposeCableCandidates({ text }, LIBRARY, { limit: 5 });
      // The item's parameters are exactly what the library and Rematch read from the same text (the voltage, OD and weight included).
      const reader = readCableParameters(text);
      for (const [k, v] of Object.entries(reader)) assert.deepEqual((proposal.params as Record<string, unknown>)[k], v, `parameter ${k}`);
      // Rematch of a line with that description ranks the same cables with the same percent as the proposals give.
      const ranked = rankCableCandidates(reader, LIBRARY, { limit: 5 });
      for (const c of proposal.candidates) {
        const same = ranked.find((r) => r.materialNumber === c.materialNumber);
        if (same) assert.equal(same.matchPercent, c.parameterScore, `${c.materialNumber}: the same score in both`);
      }
    });
  }
});

describe('R13-9 a named material number is a Cable Master number', () => {
  const earlier = cable('99887766', 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2 RM IEC 60502-1', 'QUOTATION');
  const vip = cable('99887755', 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X95 mm2 RM IEC 60502-1', 'VIP_REQUEST');
  const lib = [...LIBRARY, earlier, vip];
  it('a number found only on an earlier quotation line or a VIP request is not shown as an exact number', () => {
    for (const number of ['99887766', '99887755']) {
      assert.equal(namedMaterialNumber({ text: 'Power cable 4x240', materialNumber: number }, lib), null, number);
      const proposal = proposeCableCandidates({ text: `4x240 Cu XLPE SWA PVC 0.6/1kV ${number}` }, lib);
      assert.equal(proposal.namedMaterialNumber, null);
      assert.ok(proposal.candidates.every((c) => !c.exactMaterialNumber), 'nothing is shown as a 100% number match');
    }
  });
  it('a Cable Master number still counts (and is the Cable Master row)', () => {
    assert.equal(namedMaterialNumber({ text: 'x', materialNumber: '10009500' }, lib), '10009500');
  });
});
