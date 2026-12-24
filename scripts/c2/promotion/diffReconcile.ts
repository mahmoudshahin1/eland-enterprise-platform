/* Task 9 follow-up: READ-ONLY reconcile of the NEW differences() against staged rows of a (rolled back) batch and
 * the DEV masters; cables are also compared per-row with the Task 8.5 rule set (analyze.ts) computed from the raw C2 values.
 * No writes. DEV DB only. Run: node node_modules/tsx/dist/cli.mjs scripts/c2/promotion/diffReconcile.ts [batchNumber] */
import { getPrisma, disconnectPrisma } from '../../../src/server/db';
import { differences, hasValueDifference, CABLE_DIFF_FIELDS, DRUM_DIFF_FIELDS, type FieldDifference } from '../../../src/server/importCenter/promotion';

const s = (v: unknown) => (v == null ? '' : String(v).trim());
const num = (v: unknown) => { const t = s(v); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null; };
const eqNum = (a: number | null, b: number | null) => a != null && b != null && Math.abs(a - b) < 0.005;

/** Task 8.5 (analyze.ts) cable rule: description string compare + diameter(1 decimal)/weight(integer) rounding rules. */
function rule85Cable(raw: Record<string, any>, m: any): { needsUpdate: boolean; fields: string[] } {
  const fields: string[] = [];
  if (s(raw['Designation']) !== s(m.description)) fields.push('description');
  const cd = num(raw['Outer Diameter mm']), ad = num(m.diameter);
  if (!eqNum(cd, ad) && !(cd != null && ad != null && eqNum(Math.round(cd * 10) / 10, ad))) fields.push('diameter');
  const cw = num(raw['Weight kg/km']), aw = num(m.weight);
  if (!eqNum(cw, aw) && !(cw != null && aw != null && eqNum(Math.round(cw), aw))) fields.push('weight');
  return { needsUpdate: fields.length > 0, fields };
}

const tally = (xs: FieldDifference[][]) => {
  const t: Record<string, Record<string, number>> = {};
  for (const d of xs.flat()) { (t[d.field] ??= {})[d.kind] = ((t[d.field] ??= {})[d.kind] ?? 0) + 1; }
  return t;
};

(async () => {
  const p = getPrisma()!;
  const db = (await p.$queryRaw<{ d: string }[]>`select current_database() d`)[0].d;
  if (db !== 'energya_dev') throw new Error('refusing: ' + db);
  const bn = process.argv[2] ?? 'IC-20261213092206-e4062d';
  const batch = await p.importBatch.findFirstOrThrow({ where: { batchNumber: bn } });
  console.log('batch', bn, 'status', batch.status, 'db', db);
  const rows = await p.$queryRaw<{ t: string; rn: number; n: any; raw: any }[]>`
    select s."selectedDataType" t, r."rowNumber" rn, r."normalizedJson" n, r."rawJson" raw from "ImportSourceRow" r join "ImportSourceSheet" s on s.id=r."sheetId"
    where s."batchId"=${batch.id} and s."selectedDataType" in ('c2_cable','c2_drum') and r.status not in ('ERROR','DUPLICATE','SKIPPED')`;
  const num2 = (v: any) => (v === null ? null : Number(v));
  const cables = new Map((await p.cableMaster.findMany()).map((c) => [c.materialNumber, { description: c.description, diameter: Number(c.diameter), weight: Number(c.weight) }]));
  const drums = new Map((await p.drumMaster.findMany()).map((d) => [d.drumCode, {
    description: d.description, drumType: d.drumType, flange: num2(d.flange), barrel: num2(d.barrel), innerWidth: num2(d.innerWidth), outerWidth: num2(d.outerWidth),
    usableWidth: num2(d.usableWidth), capacity: num2(d.capacity), maxWeight: num2(d.maxWeight), emptyDrumNetWeightKg: num2(d.emptyDrumNetWeightKg),
  } as Record<string, any>]));

  // ---- cables
  let matched = 0, newValue = 0, r85 = 0, agree = 0;
  const cableDiffs: FieldDifference[][] = [];
  const disagreements: any[] = [];
  const byField: Record<string, number> = {};
  for (const r of rows.filter((x) => x.t === 'c2_cable')) {
    const key = s(r.n.materialNumber); const m = cables.get(key); if (!m) continue;
    matched++;
    const d = differences(r.n, m as any, CABLE_DIFF_FIELDS); cableDiffs.push(d);
    const mine = hasValueDifference(d);
    const old = rule85Cable(r.raw, m);
    if (mine) newValue++; if (old.needsUpdate) r85++;
    if (mine === old.needsUpdate) agree++;
    else disagreements.push({ key, newValue: d.filter((x) => x.kind === 'VALUE').map((x) => x.field), rule85: old.fields });
    for (const x of d.filter((x) => x.kind === 'VALUE')) byField[x.field] = (byField[x.field] ?? 0) + 1;
  }
  console.log(`\nCABLES matched=${matched}  new: exact=${matched - newValue} needsUpdate=${newValue}  | 8.5 rules from raw: exact=${matched - r85} needsUpdate=${r85}  | per-row agreement ${agree}/${matched}`);
  console.log('VALUE diffs by field', byField, '\nkind tally', JSON.stringify(tally(cableDiffs)));
  console.log('disagreements', disagreements.length, JSON.stringify(disagreements.slice(0, 10)));

  // ---- drums
  let dm = 0, dvalue = 0;
  const drumDiffs: FieldDifference[][] = [];
  const ex: Record<string, any[]> = {};
  for (const r of rows.filter((x) => x.t === 'c2_drum')) {
    const m = drums.get(s(r.n.drumCode)); if (!m) continue; dm++;
    const d = differences(r.n, m, DRUM_DIFF_FIELDS); drumDiffs.push(d);
    if (hasValueDifference(d)) dvalue++;
    for (const x of d) { const k = x.field + '|' + x.kind; (ex[k] ??= []).length < 3 && ex[k].push({ drum: r.n.drumCode, source: x.source, master: x.master }); }
  }
  console.log(`\nDRUMS matched=${dm}  hasDifferences(VALUE)=${dvalue}  none-or-non-VALUE=${dm - dvalue}`);
  console.log('kind tally by field', JSON.stringify(tally(drumDiffs)));
  console.log('examples', JSON.stringify(ex));
  await disconnectPrisma();
})();
