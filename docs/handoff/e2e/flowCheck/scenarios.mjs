// Every scenario of the ordinary quotation flow, one function each: run.sh scenarios            (all, in order)
//                                                                     run.sh scenarios s1 s3     (some of them)
import path from 'node:path';
import { opened, SHOTS, start, stop, Scenario } from './lib.mjs';
import { FINDINGS } from './findings.mjs';
import { SCENARIOS } from './scenarioSteps.mjs';

const ORDER = Object.keys(SCENARIOS);
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : ORDER;
await start();
let failed = 0;
const met = new Set();
for (const key of wanted) {
  const { title, run, refused = [] } = SCENARIOS[key] ?? {};
  if (!run) { console.error(`no scenario ${key}; have ${ORDER.join(', ')}`); process.exit(2); }
  const sc = new Scenario(key, title);
  try { await run(sc); } catch (e) {
    sc.crash(e);
    for (const [user, p] of opened()) await p.screenshot({ path: path.join(SHOTS, `crash-${key}-${user}.png`) }).catch(() => {});
  }
  for (const [user, p] of opened()) sc.answers(user, p, refused);
  for (const s of sc.steps) for (const c of s.checks) if (c.known) met.add(c.known);
  failed += sc.failed;
}
await stop();
if (wanted.length === ORDER.length) {
  const gone = Object.entries(FINDINGS).filter(([id, f]) => f.in !== 'data' && !f.sometimes && !met.has(id)).map(([id]) => id);
  if (gone.length) console.log(`\nNo longer seen, take out of findings.mjs: ${gone.join(', ')}`);
}
console.log(failed ? `\n${failed} checks differ or failed` : '\nevery check passed');
process.exit(failed ? 1 : 0);
