import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { isBomKgUnit } from '../src/domain/costing/costSheetBomScrap';
import { extractTextLines, proposeLines } from '../src/domain/rfqIntakeAgent';
import { cableParamsFromAttributes } from '../src/domain/cableLibrary/cableParameters';
import type { LibraryCable } from '../src/domain/cableLibrary/cableRematch';
import {
  E2E_APPROVED_CABLE,
  E2E_BOM,
  E2E_BOM_UOM,
  E2E_CABLES,
  E2E_DRUMS,
  E2E_METAL_PRICES,
  E2E_RAW_MATERIALS,
  type E2eBomStage,
} from '../docs/handoff/e2e/e2eMasterData.mts';

// The e2e steps costingPreview and costingScrap (docs/handoff/e2e/steps/costing.mjs) run the cost preview on
// quotation qa. Costing done, and so the preview, refuses a cable with no BOM ("cable ... has no BOM") and offers
// "BOM and scrap" only for a costed cable with BOM lines. These checks keep the e2e master data (seedMasters.mts)
// able to cost every cable the e2e quotations are matched to, with no database.
const e2e = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'handoff', 'e2e');
const read = (file: string) => fs.readFileSync(path.join(e2e, file), 'utf8');

/** The cable lines the e2e Sales steps paste for each quotation key (qa..qd), read from steps/sales.mjs. */
function salesLines(): Record<string, string[]> {
  const text = read('steps/sales.mjs');
  const out: Record<string, string[]> = {};
  for (const m of text.matchAll(/\{ key: '(q[a-z])'[^\n]*?lines: \[([^\]]*)\] \}/g)) {
    out[m[1]] = Array.from(m[2].matchAll(/'([^']+)'/g), (x) => x[1]);
  }
  const qe = /project: `E2E QE costing[^`]*`[^\n]*?lines: \[([^\]]*)\]/.exec(text);
  if (qe) out.qe = Array.from(qe[1].matchAll(/'([^']+)'/g), (x) => x[1]);
  return out;
}

/** The released catalogue the New Quotation agent reads on the e2e database: the e2e cables and 91000070. */
type CatalogueRow = { materialNumber: string; description: string; [column: string]: unknown };
const catalogueRows: CatalogueRow[] = [
  ...E2E_CABLES.map((c) => ({
    materialNumber: c.materialNumber,
    description: c.description,
    conductor: c.conductor,
    cores: c.cores,
    conductorSize: c.conductorSize,
    voltage: c.voltage,
    sheathColour: c.sheathColour,
  })),
  (({ materialNumber, description, conductor, cores, conductorSize, voltage, insulation, sheath, sheathColour, standard }) => ({
    materialNumber, description, conductor, cores, conductorSize, voltage, insulation, sheath, sheathColour, standard,
  }))(E2E_APPROVED_CABLE),
];

/** The same rows as the cable library holds them (parameters from the columns, then the description, as Cable Master rows are read). */
const catalogue: LibraryCable[] = catalogueRows.map((c) => ({
  source: 'CABLE_MASTER' as const,
  id: c.materialNumber,
  materialNumber: c.materialNumber,
  description: c.description,
  params: cableParamsFromAttributes(c as Record<string, unknown>, c.description),
  reference: c.materialNumber,
}));

/** What "Read with agent" proposes for pasted lines (the same domain functions as POST /api/rfq-intake/preview). */
const propose = (lines: string[]) => proposeLines(extractTextLines(lines.join('\n')).lines, catalogue).proposals;

const allCables = [...E2E_CABLES, E2E_APPROVED_CABLE];
/** The cables with a BOM: the ones that reach Costing (E2E-NA2XY-4X95, quotation qb, has none). */
const bomCables = allCables.filter((c) => (E2E_BOM[c.materialNumber] ?? []).length > 0);
const rmByCode = new Map(E2E_RAW_MATERIALS.map((r) => [r.code, r]));
/** The e2e quotations that reach Costing (steps/costing.mjs, steps/to2.mjs): qa, qd and qe. qb and qc do not. */
const COSTED_QUOTATIONS = ['qa', 'qd', 'qe'];

describe('e2e master data (seedMasters.mts): every e2e cable can be costed', () => {
  it('reads the e2e quotation lines from steps/sales.mjs', () => {
    const lines = salesLines();
    assert.deepEqual(Object.keys(lines).sort(), ['qa', 'qb', 'qc', 'qd', 'qe']);
    assert.equal(lines.qa.length, 2);
  });

  it("quotation qa's lines are matched to E2E-NYY-4X50 and E2E-N2XSY-1X240, each with a BOM", () => {
    const proposals = propose(salesLines().qa);
    assert.deepEqual(
      proposals.map((p) => [p.outcome, p.candidates[0]?.materialNumber]),
      [
        ['EXISTS', 'E2E-NYY-4X50'],
        ['EXISTS', 'E2E-N2XSY-1X240'],
      ]
    );
    for (const p of proposals) assert.ok((E2E_BOM[p.candidates[0]!.materialNumber] ?? []).length > 0, `${p.candidates[0]!.materialNumber} has a BOM`);
  });

  it('every line of every e2e quotation that reaches Costing (qa, qd, qe) is matched to a cable that has a BOM', () => {
    const all = salesLines();
    for (const key of COSTED_QUOTATIONS) {
      const lines = all[key];
      assert.ok(lines?.length, `${key} has lines`);
      const proposals = propose(lines);
      assert.equal(proposals.length, lines.length, key);
      for (const p of proposals) {
        assert.equal(p.outcome, 'EXISTS', `${key} line ${p.lineNo} "${p.text}": ${p.reason}`);
        assert.ok((E2E_BOM[p.candidates[0]!.materialNumber] ?? []).length > 0, `${key} line ${p.lineNo}: ${p.candidates[0]!.materialNumber} has a BOM`);
      }
    }
  });

  it('every e2e cable the Technical Office and Costing steps name has a BOM (the cable the engineer adds too)', () => {
    const named = new Set<string>();
    for (const file of ['steps/to.mjs', 'steps/to2.mjs', 'steps/costing.mjs']) {
      // A regular expression in a step writes the dot as \. : read it as a dot.
      const text = read(file).replace(/\\\./g, '.');
      for (const m of text.matchAll(/E2E-(?:NYY|N2XSY|NA2XY|H07RNF)-[0-9X]+(?:\.[0-9]+)?/g)) named.add(m[0]);
    }
    assert.ok(named.has('E2E-H07RNF-3X2.5') && named.has('E2E-NYY-4X50') && named.has('E2E-N2XSY-1X240'), [...named].join(', '));
    for (const material of named) assert.ok((E2E_BOM[material] ?? []).length > 0, `${material} has a BOM`);
  });

  it('every cable with a BOM has a conductor of its own metal, an insulation and a sheath (and a screen when it has one)', () => {
    assert.deepEqual(bomCables.map((c) => c.materialNumber).sort(), ['91000070', 'E2E-H07RNF-3X2.5', 'E2E-N2XSY-1X240', 'E2E-NYY-4X50']);
    for (const cable of bomCables) {
      const bom = E2E_BOM[cable.materialNumber] ?? [];
      const stages = new Set<E2eBomStage>(bom.map((b) => b.processStage));
      for (const stage of ['CONDUCTOR', 'INSULATION', 'SHEATH'] as const) assert.ok(stages.has(stage), `${cable.materialNumber} has a ${stage} line`);
      const metal = cable.conductor === 'Aluminium' ? 'ALUMINIUM' : 'COPPER';
      const conductor = bom.filter((b) => b.processStage === 'CONDUCTOR');
      assert.ok(conductor.every((b) => rmByCode.get(b.rawMaterialCode)?.metalType === metal), `${cable.materialNumber}: conductor is ${metal}`);
      if (/CWS|screen/i.test(cable.description)) {
        assert.ok(bom.some((b) => b.processStage === 'SCREEN' && rmByCode.get(b.rawMaterialCode)?.metalType === 'COPPER'), `${cable.materialNumber}: copper wire screen`);
      }
    }
  });

  it('every BOM line uses a seeded raw material, in kg, with a consumption above 0, and no line twice', () => {
    assert.ok(isBomKgUnit(E2E_BOM_UOM), 'the BOM unit is kg: a line in another unit blocks Costing done');
    for (const [material, bom] of Object.entries(E2E_BOM)) {
      const keys = bom.map((b) => `${b.rawMaterialCode}|${b.processStage}`);
      assert.equal(new Set(keys).size, keys.length, `${material}: (raw material, stage) is unique, so the upsert adds no duplicate`);
      for (const b of bom) {
        assert.ok(rmByCode.has(b.rawMaterialCode), `${material}: ${b.rawMaterialCode} is seeded`);
        assert.ok(Number.isFinite(b.consumption) && b.consumption > 0, `${material}: ${b.rawMaterialCode} consumption ${b.consumption}`);
      }
    }
  });

  it("each cable's BOM adds up to about its Cable Master weight (both kg per km, within 5%)", () => {
    for (const cable of bomCables) {
      // 91000070's pre-existing BOM (2.69 + 0.42 + 0.55) is in kg per metre, not the kg per km the costing engine
      // reads; it is left as it was (correcting it waits for Ehab's decision, HANDOVER_REPORT outstanding issues).
      if (cable.materialNumber === E2E_APPROVED_CABLE.materialNumber) continue;
      const kgPerKm = (E2E_BOM[cable.materialNumber] ?? []).reduce((n, b) => n + b.consumption, 0);
      assert.ok(Math.abs(kgPerKm / cable.weight - 1) <= 0.05, `${cable.materialNumber}: ${kgPerKm} kg per km against ${cable.weight} kg/km`);
    }
  });

  it('every raw material has a price above 0 per kg, and every metal the BOMs use has a published LME price', () => {
    for (const rm of E2E_RAW_MATERIALS) {
      assert.equal(rm.uom, 'kg', rm.code);
      assert.ok(rm.price > 0, `${rm.code} price`);
    }
    const usages = new Set(E2E_METAL_PRICES.filter((m) => m.cashAsk > 0).map((m) => m.costingUsage));
    const used = new Set(Object.values(E2E_BOM).flat().map((b) => rmByCode.get(b.rawMaterialCode)?.metalType));
    if (used.has('COPPER')) assert.ok(usages.has('CABLE_COPPER'), 'copper LME price');
    if (used.has('ALUMINIUM')) assert.ok(usages.has('CABLE_ALUMINIUM'), 'aluminium LME price');
  });

  it('touches only e2e rows: E2E- codes (and the e2e full-path cable 91000070)', () => {
    for (const c of E2E_CABLES) assert.match(c.materialNumber, /^E2E-/);
    for (const material of Object.keys(E2E_BOM)) assert.ok(/^E2E-/.test(material) || material === E2E_APPROVED_CABLE.materialNumber, material);
    for (const rm of E2E_RAW_MATERIALS) assert.match(rm.code, /^E2E-RM-/);
    for (const d of E2E_DRUMS) assert.match(d.drumCode, /^E2E-/);
    for (const m of E2E_METAL_PRICES) assert.match(m.code, /^E2E-/);
  });

  it('seedMasters.mts checks the e2e database before it opens Prisma or writes anything', () => {
    const text = read('seedMasters.mts');
    const guard = text.indexOf('await assertE2eDatabase();');
    const open = text.indexOf("await appImport('src/server/db.ts')");
    const firstUse = text.indexOf('prisma.');
    assert.ok(guard > 0 && guard < open && open < firstUse, `guard ${guard}, open ${open}, first prisma use ${firstUse}`);
    assert.ok(!/energya_dev|eland_test/.test(text), 'names no other database');
  });
});
