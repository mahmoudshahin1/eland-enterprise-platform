import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cableParamsFromAttributes, cableVoltageKv, cableVoltageLabel, cleanCableParams, describeCableParams, num, readCableFigures, readCableParameters, type CableParams } from './cableParameters';
import { splitCableTable, splitCableText } from './cableDocumentSplit';
import { buildCableHistory, compareCableParams, formatParamValue, rankCableCandidates, type LibraryCable } from './cableRematch';
import { readLineCableSpec, writeLineCableSpec } from './lineCableSpec';
import { attributesFromCableParams, prefillFromCableParams } from './cableBuildPrefill';
import { filterVipGroups, groupVipRequests, pairEntryWithCable, vipBuildPhase } from './vipCableGroups';

describe('cable parameters', () => {
  it('reads conductor, cores, size, voltage and layers from a description', () => {
    const p = readCableParameters('Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2 IEC 60502-1');
    assert.equal(p.conductor, 'CU');
    assert.equal(p.cores, 4);
    assert.equal(p.sizeMm2, 240);
    assert.equal(p.voltage, '0.6/1');
    assert.equal(p.insulation, 'XLPE');
    assert.equal(p.armour, 'SWA');
  });
  it('reads diameter, weight, tolerance and length, without taking mm2 or kg/km as a length', () => {
    const f = readCableFigures('OD 52.4 mm, approx. weight 11,250 kg/km, tolerance 2 %, length 1,500 m');
    assert.equal(f.outerDiameterMm, 52.4);
    assert.equal(f.approxWeightKgKm, 11250);
    assert.equal(f.tolerancePercent, 2);
    assert.equal(f.lengthMeters, 1500);
    assert.equal(readCableFigures('4x240 mm2').lengthMeters, undefined);
  });
  it('reads thousands and decimal commas', () => {
    assert.equal(num('1,500'), 1500);
    assert.equal(num('32,5'), 32.5);
  });
  it('maps an attribute bag (VIP configurator, Cable Master) and keeps only known values', () => {
    const p = cableParamsFromAttributes({ conductorMaterial: 'AL', cores: '3', conductorSize: '95', sheathing: 'HDPE', diameter: '38.2' }, '');
    assert.equal(p.conductor, 'AL');
    assert.equal(p.cores, 3);
    assert.equal(p.sizeMm2, 95);
    assert.equal(p.sheath, 'HDPE');
    assert.equal(p.outerDiameterMm, 38.2);
    assert.deepEqual(cleanCableParams({ cores: '', sizeMm2: 0, voltage: ' 0.6/1 ' }), { voltage: '0.6/1' });
    assert.match(describeCableParams(p), /Al .*3x95 mm2/);
  });
});

describe('splitting a cable document', () => {
  it('a table with several cables gives one entry per row, with its parameters and length', () => {
    const rows = [
      ['Item', 'Cable description', 'Voltage', 'Length (m)', 'OD (mm)', 'Weight (kg/km)'],
      [1, 'Cu/XLPE/SWA/PVC 4x240 mm2', '0.6/1 kV', 1500, 52.4, 11250],
      [2, 'Cu/XLPE/PVC 3x70 mm2', '0.6/1 kV', 2000, '', ''],
      [3, 'Al/XLPE/PVC 1x300 mm2', '0.6/1 kV', 750, 41, 2410],
    ];
    const { entries } = splitCableTable(rows, 'list.xlsx', 'Sheet1');
    assert.equal(entries.length, 3);
    assert.match(entries[0].description, /4x240/);
    assert.equal(entries[0].params.cores, 4);
    assert.equal(entries[0].params.outerDiameterMm, 52.4);
    assert.equal(entries[0].params.approxWeightKgKm, 11250);
    assert.equal(entries[0].lengthMeters, 1500);
    assert.equal(entries[2].params.conductor, 'AL');
    assert.equal(entries[1].lengthMeters, 2000);
  });
  it('a design sheet of "Label | value" rows is one cable', () => {
    const rows = [
      ['Conductor', 'Copper'],
      ['Cores', 1],
      ['Cross section', '95 mm2'],
      ['Voltage', '12/20 kV'],
      ['Overall diameter', '31.6 mm'],
      ['Weight', '1520 kg/km'],
    ];
    const { entries } = splitCableTable(rows, 'c2.xlsx', 'Design');
    assert.equal(entries.length, 1);
    assert.equal(entries[0].params.sizeMm2, 95);
    assert.equal(entries[0].params.voltage, '12/20');
    assert.equal(entries[0].params.outerDiameterMm, 31.6);
  });
  it('text with "Cable N" sections is split into one entry per cable', () => {
    const { entries } = splitCableText(
      [
        { text: 'Cable 1' },
        { text: 'Description: Cu/XLPE/SWA/PVC 0.6/1 kV 4x16 mm2' },
        { text: 'Length: 400 m' },
        { text: 'Cable 2' },
        { text: 'Description: Al/XLPE/PVC 0.6/1 kV 1x300 mm2' },
        { text: 'Overall diameter: 41 mm' },
      ],
      'spec.pdf'
    );
    assert.equal(entries.length, 2);
    assert.equal(entries[0].params.sizeMm2, 16);
    assert.equal(entries[0].lengthMeters, 400);
    assert.equal(entries[1].params.outerDiameterMm, 41);
  });
});

const lib = (over: Partial<LibraryCable> & Pick<LibraryCable, 'source' | 'id' | 'params'>): LibraryCable => ({
  materialNumber: null,
  description: describeCableParams(over.params),
  ...over,
});

describe('rematch', () => {
  const requested = cleanCableParams({ conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC' });
  it('gives 100 % and no differences for the same cable', () => {
    const r = compareCableParams(requested, requested);
    assert.equal(r.matchPercent, 100);
    assert.equal(r.exact, true);
    assert.deepEqual(r.differences, []);
  });
  it('lists each difference with the requested and the candidate value, and lowers the %', () => {
    const r = compareCableParams(requested, { ...requested, armour: 'STA', sizeMm2: 185 });
    assert.ok(r.matchPercent < 100 && r.matchPercent > 50, String(r.matchPercent));
    assert.equal(r.coreMatch, false);
    const labels = r.differences.map((d) => d.label);
    assert.equal(r.differences.length, 2);
    assert.ok(labels.some((l) => /size/i.test(l)));
    const armour = r.differences.find((d) => d.key === 'armour')!;
    assert.equal(armour.requested, 'SWA');
    assert.equal(armour.candidate, 'STA');
  });
  it('an unknown value is not a difference; diameter within 5 % is the same', () => {
    const r = compareCableParams({ ...requested, outerDiameterMm: 52 }, { conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1', outerDiameterMm: 53.5 });
    assert.equal(r.differences.length, 0);
    assert.ok(r.unknown.length >= 3);
    assert.equal(r.exact, false);
  });
  it('ranks exact matches first and keeps one row per cable and source', () => {
    const ranked = rankCableCandidates(requested, [
      lib({ source: 'QUOTATION', id: 'q1', params: { ...requested, sheath: 'LSHF' } }),
      lib({ source: 'CABLE_MASTER', id: 'M1', materialNumber: 'M1', params: requested }),
      lib({ source: 'QUOTATION', id: 'q2', materialNumber: 'M1', params: requested }),
      lib({ source: 'QUOTATION', id: 'q3', materialNumber: 'M1', params: requested }),
      lib({ source: 'C2_LIBRARY', id: 'b1', params: { conductor: 'AL', cores: 1, sizeMm2: 95 } }),
    ]);
    assert.equal(ranked[0].id, 'M1');
    assert.equal(ranked[0].matchPercent, 100);
    assert.equal(ranked.filter((c) => c.source === 'QUOTATION' && c.materialNumber === 'M1').length, 1);
    assert.ok(ranked.some((c) => c.id === 'q1' && c.matchPercent < 100 && c.coreMatch));
    assert.equal(ranked.some((c) => c.id === 'b1'), false, 'a cable that shares nothing (0 %) is not offered');
  });
});

describe('cable history', () => {
  it('counts how often the cable came, from which customers, and what differed', () => {
    const target = { params: cleanCableParams({ conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1', armour: 'SWA' }) };
    const history = buildCableHistory(target, [
      lib({ source: 'QUOTATION', id: 'a', params: target.params, customerName: 'Acme', at: '2026-10-01' }),
      lib({ source: 'QUOTATION', id: 'b', params: { ...target.params, armour: 'STA' }, customerName: 'Acme', at: '2026-11-01' }),
      lib({ source: 'VIP_REQUEST', id: 'c', params: target.params, customerName: 'Nile Power', at: '2026-12-01' }),
      lib({ source: 'QUOTATION', id: 'd', params: { conductor: 'CU', cores: 3, sizeMm2: 240 }, customerName: 'Other' }),
      lib({ source: 'CABLE_MASTER', id: 'M', params: target.params }),
    ]);
    assert.equal(history.timesSeen, 3);
    assert.equal(history.identicalCount, 2);
    assert.equal(history.differentCount, 1);
    assert.equal(history.quotationCount, 2);
    assert.equal(history.vipRequestCount, 1);
    assert.deepEqual(history.customers, [
      { name: 'Acme', count: 2 },
      { name: 'Nile Power', count: 1 },
    ]);
    assert.equal(history.items[0].id, 'c', 'newest first');
    const changed = history.items.find((i) => i.id === 'b')!;
    assert.equal(changed.differences[0].candidate, 'STA');
  });
});

describe('cable history: the same family, any size', () => {
  it('lists an earlier 25 mm² cable for a 16 mm² request, with Size as the difference', () => {
    const target = { params: cleanCableParams({ conductor: 'CU', cores: 4, sizeMm2: 16, voltage: '0.6/1', sheath: 'PVC' }) };
    const history = buildCableHistory(target, [
      lib({ source: 'QUOTATION', id: 'q25', params: { ...target.params, sizeMm2: 25 }, customerName: 'Acme', at: '2026-11-01' }),
      lib({ source: 'QUOTATION', id: 'q3c', params: { ...target.params, cores: 3 }, customerName: 'Acme' }),
      lib({ source: 'QUOTATION', id: 'qal', params: { ...target.params, conductor: 'AL' }, customerName: 'Acme' }),
      lib({ source: 'QUOTATION', id: 'qmv', params: { ...target.params, voltage: '6.35/11' }, customerName: 'Acme' }),
    ]);
    assert.deepEqual(history.items.map((i) => i.id), ['q25'], 'other cores, conductor or voltage are another family');
    assert.equal(history.identicalCount, 0);
    assert.deepEqual(history.items[0].differences.map((d) => [d.label, d.candidate, d.requested]), [['Size', '25 mm²', '16 mm²']]);
  });
  it('a PVC Cable Master line lists its LSHF sibling though the material numbers differ', () => {
    const pvc = cleanCableParams({ conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1', insulation: 'XLPE', armour: 'SWA', sheath: 'PVC' });
    const history = buildCableHistory({ materialNumber: 'CM-PVC', params: pvc }, [
      lib({ source: 'QUOTATION', id: 'q-lshf', materialNumber: 'CM-LSHF', params: { ...pvc, sheath: 'LSHF' }, customerName: 'Nile', at: '2026-10-01' }),
      lib({ source: 'QUOTATION', id: 'q-same', materialNumber: 'CM-PVC', params: pvc, customerName: 'Acme', at: '2026-09-01' }),
    ]);
    assert.equal(history.timesSeen, 2);
    assert.equal(history.items[0].id, 'q-same', 'the identical cable comes first');
    assert.equal(history.items[0].identical, true);
    const sibling = history.items.find((i) => i.id === 'q-lshf')!;
    assert.equal(sibling.identical, false);
    assert.deepEqual(sibling.differences.map((d) => [d.label, d.candidate, d.requested]), [['Sheath', 'LSHF', 'PVC']]);
  });
  it('another material number with the same parameters is not "the same cable"', () => {
    const p = cleanCableParams({ conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1' });
    const history = buildCableHistory({ materialNumber: 'A', params: p }, [lib({ source: 'QUOTATION', id: 'x', materialNumber: 'B', params: p })]);
    assert.equal(history.timesSeen, 1);
    assert.equal(history.items[0].identical, false);
  });
});

describe('line cable spec in configurationPayload', () => {
  it('stores diameter and weight under the VIP keys and keeps other payload keys', () => {
    const payload = writeLineCableSpec({ selections: { cores: 4 } }, { params: { cores: 4, sizeMm2: 240, outerDiameterMm: 52.4, approxWeightKgKm: 11250 }, origin: 'MANUAL' });
    assert.equal(payload.outerDiameterMm, 52.4);
    assert.equal(payload.approxWeightKgKm, 11250);
    assert.deepEqual(payload.selections, { cores: 4 });
    const read = readLineCableSpec(payload)!;
    assert.equal(read.params.sizeMm2, 240);
    assert.equal(read.params.outerDiameterMm, 52.4);
    assert.equal(read.origin, 'MANUAL');
  });
});

describe('VIP build prefill and groups', () => {
  it('"Build new" prefill carries the requested parameters and no material number', () => {
    const p = prefillFromCableParams({ conductor: 'AL', cores: 4, sizeMm2: 95, voltage: '0.6/1', armour: 'STA', outerDiameterMm: 38.2 });
    assert.equal(p.materialNumber, '');
    assert.equal(p.outerDiameterMm, '38.2');
    assert.equal(p.attributes.conductor, 'Aluminium');
    assert.equal(p.attributes.conductorSize, '4x95');
    assert.equal(p.attributes.voltage, '0.6/1 kV');
    assert.deepEqual(attributesFromCableParams({}), {});
  });
  it('groups requests by inquiry, a request without an inquiry on its own, cables to build first', () => {
    const base = { customerName: 'Acme', updatedAt: '2026-12-01T00:00:00Z' };
    const groups = groupVipRequests([
      { ...base, id: 'r1', requestNumber: 'TCR-2', state: 'CABLE_CREATED', inquiryId: 'i1', inquiryNumber: 'INQ-1' },
      { ...base, id: 'r2', requestNumber: 'TCR-1', state: 'TO_IN_REVIEW', inquiryId: 'i1', inquiryNumber: 'INQ-1' },
      { ...base, id: 'r3', requestNumber: 'TCR-3', state: 'APPROVED', inquiryId: 'i2', inquiryNumber: 'INQ-2', updatedAt: '2026-12-05T00:00:00Z' },
      { ...base, id: 'r4', requestNumber: 'TCR-4', state: 'TO_IN_REVIEW', inquiryId: null, inquiryNumber: null },
    ]);
    assert.equal(groups.length, 3);
    const inq1 = groups.find((g) => g.key === 'i1')!;
    assert.deepEqual(inq1.requests.map((r) => r.requestNumber), ['TCR-1', 'TCR-2']);
    assert.equal(inq1.openCount, 1);
    assert.equal(inq1.waitingCount, 1);
    assert.ok(groups.find((g) => g.key === 'request:r4'));
    assert.equal(groups[2].key, 'i2', 'a group with nothing to build comes last');
    assert.equal(filterVipGroups(groups, 'TO_BUILD').length, 2);
    assert.equal(filterVipGroups(groups, 'DONE').length, 1);
    assert.equal(filterVipGroups(groups, 'ALL', 'tcr-4').length, 1);
    assert.equal(vipBuildPhase('RETURNED_TO_TO'), 'TO_BUILD');
  });
});

describe('VIP build page: a cable read from a document goes to the cable it fits', () => {
  it('pairs each entry with the best-matching requested cable, and none when nothing fits', () => {
    const cables = [
      { id: 'a', params: readCableParameters('Cu/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2') },
      { id: 'b', params: readCableParameters('Al/XLPE/PVC 0.6/1 kV 1x300 mm2') },
    ];
    assert.equal(pairEntryWithCable(readCableParameters('AL XLPE PVC 1x300mm2 0.6/1kV'), cables)?.id, 'b');
    assert.equal(pairEntryWithCable(readCableParameters('4 x 240 sq.mm copper XLPE SWA PVC 0.6/1 kV'), cables)?.id, 'a');
    assert.equal(pairEntryWithCable({}, cables), null);
    assert.equal(pairEntryWithCable(readCableParameters('4x240'), []), null);
  });
});

describe('cable voltage in volts and kV (clean-install finding: 300/500 V shown as 300/500 kV)', () => {
  const cases: Array<[string, string]> = [
    ['300/500 V', '0.3/0.5'],
    ['300/500V', '0.3/0.5'],
    ['300/500', '0.3/0.5'],
    ['0.3/0.5 kV', '0.3/0.5'],
    ['0.6/1 kV', '0.6/1'],
    ['0,6/1kV', '0.6/1'],
    ['600/1000 V (0.6/1 kV)', '0.6/1'],
    ['450/750 V', '0.45/0.75'],
    ['450/750', '0.45/0.75'],
    ['12/20 kV', '12/20'],
    ['12/20', '12/20'],
    ['1800/3000 V (1.8/3 kV)', '1.8/3'],
  ];
  it('keeps every voltage as the Uo/U pair in kV', () => {
    for (const [raw, kv] of cases) assert.equal(cableVoltageKv(raw), kv, raw);
    assert.equal(cableVoltageKv(''), undefined);
    assert.equal(cableVoltageLabel('300/500 V'), '0.3/0.5 kV');
    assert.equal(cableVoltageLabel('12/20 kV'), '12/20 kV');
  });
  it('reads the voltage of a description and of an attribute bag (VIP configurator, Cable Master)', () => {
    assert.equal(readCableParameters('H05VV-F 3x1.5 mm2 Cu PVC 300/500 V').voltage, '0.3/0.5');
    assert.equal(readCableParameters('H07RN-F 450/750V 3x2.5').voltage, '0.45/0.75');
    assert.equal(readCableParameters('Cu/XLPE/PVC 12/20 kV 3x240 mm2').voltage, '12/20');
    for (const [raw, kv] of cases) assert.equal(cableParamsFromAttributes({ voltage: raw }, '').voltage, kv, raw);
    // A size written with a slash is not a voltage.
    assert.equal(readCableParameters('Cu/XLPE/CTS/PVC 1x300/35 mm2 18/30 kV').voltage, '18/30');
    // Older saved parameters in volts are read in kV.
    assert.deepEqual(cleanCableParams({ voltage: '300/500' }), { voltage: '0.3/0.5' });
  });
  it('shows volts as the right kV figure in the construction text, the build prefill and the rematch', () => {
    const p = cableParamsFromAttributes({ conductor: 'CU', cores: 3, conductorSize: '1.5', insulation: 'PVC', sheath: 'PVC', voltage: '300/500 V' }, '');
    assert.equal(describeCableParams(p), 'Cu / PVC / PVC 0.3/0.5 kV 3x1.5 mm2');
    assert.doesNotMatch(describeCableParams(p), /300\/500 kV/);
    assert.equal(prefillFromCableParams(p).attributes.voltage, '0.3/0.5 kV');
    assert.equal(formatParamValue('voltage', p.voltage), '0.3/0.5 kV');
    assert.equal(formatParamValue('voltage', '450/750'), '0.45/0.75 kV');
    assert.equal(formatParamValue('voltage', '0.6/1'), '0.6/1 kV');
  });
  it('the rematch compares voltages by value, whatever the unit', () => {
    const asked: CableParams = { conductor: 'CU', cores: 3, sizeMm2: 1.5, voltage: '0.3/0.5' };
    assert.equal(compareCableParams(asked, { ...asked, voltage: '300/500' }).exact, true);
    assert.equal(compareCableParams(asked, { ...asked, voltage: '300/500 V' }).exact, true);
    assert.equal(compareCableParams(asked, { ...asked, voltage: '450/750' }).exact, false);
    assert.equal(compareCableParams(asked, { ...asked, voltage: '0.6/1' }).exact, false);
    // A 300/500 kV reading never matches a 300/500 V cable.
    assert.equal(compareCableParams(asked, { ...asked, voltage: '300/500 kV' }).exact, false);
    const mv: CableParams = { conductor: 'CU', cores: 1, sizeMm2: 240, voltage: '12/20' };
    assert.equal(compareCableParams(mv, { ...mv, voltage: '12/20 kV' }).exact, true);
  });
});
