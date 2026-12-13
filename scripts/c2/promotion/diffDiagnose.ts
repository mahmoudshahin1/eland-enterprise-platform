/* Task 9 follow-up: READ-ONLY diagnosis of the legacy differences() flag. Uses the OLD comparison
 * (verbatim copy) over staged rows of a batch vs the DEV masters. No writes. DEV DB only.
 * Run: node node_modules/tsx/dist/cli.mjs scripts/c2/promotion/diffDiagnose.ts [batchNumber] */
import { getPrisma, disconnectPrisma } from '../../../src/server/db';

type F = [string, string, 'num' | 'text'][];
const CABLE: F = [['description', 'description', 'text'], ['diameter', 'diameter', 'num'], ['weight', 'weight', 'num']];
const DRUM: F = [
  ['description', 'description', 'text'], ['drumType', 'drumType', 'text'], ['flange', 'flange', 'num'], ['barrel', 'barrel', 'num'],
  ['innerWidth', 'innerWidth', 'num'], ['outerWidth', 'outerWidth', 'num'], ['usableWidth', 'usableWidth', 'num'],
  ['capacity', 'capacity', 'num'], ['maxWeight', 'maxWeight', 'num'], ['emptyDrumNetWeightKg', 'emptyDrumNetWeightKg', 'num'],
];
const str = (v: unknown) => (v === null || v === undefined || String(v).trim() === '' ? null : String(v));
const numOf = (v: unknown) => { const x = str(v); if (x === null) return null; const n = Number(x); return Number.isFinite(n) ? n : null; };

function oldDiff(n: any, m: any, fields: F) {
  const out: any[] = [];
  for (const [sf, mf, k] of fields) {
    const sv = n[sf];
    if (sv === null || sv === undefined || sv === '') continue;
    const mv = m[mf] ?? null;
    if (k === 'num') {
      const a = numOf(sv); const b = mv === null ? null : Number(mv);
      if (a === null) continue;
      if (b === null || Math.abs(a - b) >= 0.005) out.push({ field: sf, source: a, master: b });
    } else {
      const a = String(sv).trim(); const b = mv === null ? null : String(mv).trim();
      if (a !== b) out.push({ field: sf, source: a, master: b });
    }
  }
  return out;
}

(async () => {
  const p = getPrisma()!;
  const db = (await p.$queryRaw<{ d: string }[]>`select current_database() d`)[0].d;
  if (db !== 'energya_dev') throw new Error('refusing: ' + db);
  const bn = process.argv[2] ?? 'IC-20261213092206-e4062d';
  const batch = await p.importBatch.findFirstOrThrow({ where: { batchNumber: bn } });
  const rows = await p.$queryRaw<{ t: string; rn: number; n: any }[]>`
    select s."selectedDataType" t, r."rowNumber" rn, r."normalizedJson" n from "ImportSourceRow" r join "ImportSourceSheet" s on s.id=r."sheetId"
    where s."batchId"=${batch.id} and s."selectedDataType" in ('c2_cable','c2_drum') and r.status not in ('ERROR','DUPLICATE','SKIPPED')`;
  const cables = new Map((await p.cableMaster.findMany()).map((c) => [c.materialNumber, c]));
  const drums = new Map((await p.drumMaster.findMany()).map((c) => [c.drumCode, c]));
  for (const [type, masters, fields, keyf] of [['c2_cable', cables, CABLE, 'materialNumber'], ['c2_drum', drums, DRUM, 'drumCode']] as const) {
    const sub = rows.filter((r) => r.t === type);
    let matched = 0, flagged = 0;
    const per = new Map<string, { n: number; ex: any[] }>();
    for (const r of sub) {
      const key = str(r.n[keyf]); const m: any = key ? (masters as any).get(key) : null;
      if (!m) continue; matched++;
      const d = oldDiff(r.n, m, fields as F);
      if (d.length) flagged++;
      for (const x of d) {
        const e = per.get(x.field) ?? { n: 0, ex: [] }; e.n++;
        if (e.ex.length < 5) e.ex.push({ key, source: x.source, master: x.master }); per.set(x.field, e);
      }
    }
    console.log(`\n=== ${type}: staged ${sub.length}, matched ${matched}, old hasDifferences ${flagged}`);
    for (const [f, v] of per) console.log(f, v.n, JSON.stringify(v.ex));
  }
  await disconnectPrisma();
})();
