// Real-browser helpers of the flow check: sign in through the form, take a picture, keep each check and its figures.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { APP_ROOT, BASE, WORK, refuseUnlessE2eServer } from '../e2eEnv.mjs';
import { FINDINGS } from './findings.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
export { BASE };
export const OUT = path.join(WORK, 'flow-check');
export const SHOTS = path.join(OUT, 'shots');
const STATE = path.join(OUT, 'state.json');
const RESULTS = path.join(OUT, 'results.json');
fs.mkdirSync(SHOTS, { recursive: true });
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

const git = (...a) => { try { return execFileSync('git', ['-C', APP_ROOT, ...a], { encoding: 'utf8' }).trim(); } catch { return ''; } };
/** The application code this run looks at: its commit, and whether its files were changed since. */
const CODE = { commit: git('rev-parse', '--short=8', 'HEAD'), changed: Boolean(git('status', '--porcelain', '--', 'src', 'server.ts', 'prisma')) };

export const MAILS = path.join(OUT, 'mails.jsonl');
export const state = {
  get: () => readJson(STATE, {}),
  set: (patch) => { const next = { ...readJson(STATE, {}), ...patch }; fs.writeFileSync(STATE, JSON.stringify(next, null, 2)); return next; },
};

/** One scenario's steps: { key, steps: [{ who, text, shot, checks: [{ name, ok, expected, shown }] }] }. */
export class Scenario {
  constructor(key, title) { this.key = key; this.title = title; this.steps = []; this.failed = 0; this.n = 0; console.log(`\n=== ${key} ${title}`); }
  /** A step with a picture of `target` (a page or a locator). `wide`: on a wide screen, for a table with many columns. */
  async step(who, text, target, { full = false, wide = false } = {}) {
    this.n += 1;
    const s = { who, text, shot: null, checks: [] };
    const page = target && (typeof target.goto === 'function' ? target : target.page());
    const size = page?.viewportSize();
    if (wide) {
      await page.setViewportSize({ width: 1760, height: 900 });
      await page.waitForTimeout(700);
      await page.getByText('Working out the cost').waitFor({ state: 'detached', timeout: 90000 }); // the preview may be worked out again
    }
    if (target) {
      s.shot = `${this.key}-${String(this.n).padStart(2, '0')}.jpg`;
      const opts = { path: path.join(SHOTS, s.shot), type: 'jpeg', quality: 72 };
      if (typeof target.goto === 'function') await target.screenshot({ ...opts, fullPage: full });
      else {
        // Not locator.screenshot: it waits for the element to stand still, and the 3D container view never does here.
        const canvas = target.locator('canvas').first();
        if (await canvas.count()) await canvas.evaluate((c) => c.toDataURL().length).catch(() => {}); // the first drawn frame
        await page.evaluate(() => scrollTo(0, 0)); // the top bar is sticky: at the top it covers nothing
        const box = await target.evaluate((e) => { const r = e.getBoundingClientRect(); return { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height }; });
        await page.screenshot({ ...opts, fullPage: true, clip: { ...box, width: Math.max(box.width, 1), height: Math.min(Math.max(box.height, 1), 4000) } });
      }
    }
    if (wide) await page.setViewportSize(size);
    this.steps.push(s);
    console.log(`  ${this.n}. [${who}] ${text}${s.shot ? ` (${s.shot})` : ''}`);
    this.save();
    return s;
  }
  /** A step whose picture is a file made outside the browser (a page of a PDF). */
  async stepFile(who, text, file) {
    const s = await this.step(who, text, null);
    if (file) { s.shot = `${this.key}-${String(this.n).padStart(2, '0')}.jpg`; fs.copyFileSync(file, path.join(SHOTS, s.shot)); this.save(); }
    return s;
  }
  /**
   * `known`: the finding (findings.mjs) that explains a difference already reported; it is shown and does not fail the
   * run, as long as the finding is listed there. `hand`: the expected figure is a hand calculation.
   */
  check(name, ok, { expected = null, shown = null, known: finding = null, hand = false } = {}) {
    const known = finding && FINDINGS[finding] ? finding : null;
    const last = this.steps[this.steps.length - 1] ?? (this.steps.push({ who: '', text: '', shot: null, checks: [] }), this.steps[0]);
    last.checks.push({ name, ok: Boolean(ok), known: ok ? null : known, hand, expected, shown: shown == null ? null : String(shown).slice(0, 400) });
    if (!ok && !known) this.failed += 1;
    console.log(`     ${ok ? 'PASS' : known ? `KNOWN ${known}` : 'FAIL'} ${name}${ok && expected == null ? '' : `  expected ${expected} · shown ${String(shown).slice(0, 300)}`}`);
    this.save();
    return Boolean(ok);
  }
  /** Compares two figures; `tolerance` is what rounding may move. */
  figure(name, expected, shown, tolerance = 0.011, known = null) {
    return this.check(name, shown != null && Math.abs(expected - shown) <= tolerance, { expected: Number(expected.toFixed(2)), shown, known, hand: true });
  }
  /**
   * The refusals and errors `p` saw since the last call. `allowed`: patterns of the refusals this scenario provokes on
   * purpose; anything else fails, so a route or a page that is lost in a clean-up is seen even when the page hides it.
   */
  answers(user, p, allowed = []) {
    const seen = [...new Set(failures(p))];
    for (const f of seen) console.log(`     (${user}) ${f}`);
    const other = seen.filter((f) => !ALWAYS_REFUSED.concat(allowed).some((a) => a.test(f)));
    if (other.length) this.check(`مفيش رد غلط من السيرفر أو عطل في صفحات ${user}`, false, { expected: 'none', shown: other.join(' ; ') });
  }
  crash(e) { this.error = String(e?.message || e).slice(0, 600); this.failed += 1; console.log(`  CRASH ${this.error}`); this.save(); }
  save() {
    const all = readJson(RESULTS, {});
    all[this.key] = { key: this.key, title: this.title, steps: this.steps, failed: this.failed, error: this.error ?? null, code: CODE, at: new Date().toISOString() };
    fs.writeFileSync(RESULTS, JSON.stringify(all, null, 1));
  }
}

/** Two lists Sales' pages ask for and are not allowed to read, and the preview Costing's page asks for once more after Costing done. */
const ALWAYS_REFUSED = [/^GET 401 \/api\/v2\/destination-ports/, /^GET 403 \/api\/customer\/destination-ports/, /^GET 409 \/api\/quotation-flow\/quotations\/[^/]+\/cost-preview .*before Costing done/];
let browser;
export const opened = () => [...open.entries()];
const open = new Map();
export async function start() {
  await refuseUnlessE2eServer();
  browser = await chromium.launch({
    ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}),
    args: ['--no-sandbox', '--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
  });
}
export const stop = () => browser?.close();

/** A signed-in page of `user` (kept open and used again). */
export async function as(user) {
  if (open.has(user)) return open.get(user);
  const pw = process.env.TEST_ACCOUNTS_PASSWORD;
  if (!pw) throw new Error('TEST_ACCOUNTS_PASSWORD is not set');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const p = await ctx.newPage();
  p.setDefaultTimeout(20000);
  p.setDefaultNavigationTimeout(90000);
  p.failures = [];
  // The development server's live reload socket is not part of the app (another server may hold its port).
  p.on('pageerror', (e) => /WebSocket closed without opened/.test(e.message) || p.failures.push(`page error: ${e.message.slice(0, 200)}`));
  p.on('response', async (r) => {
    if (!r.url().includes('/api/') || r.status() < 400) return;
    const body = await r.text().catch(() => '');
    p.failures.push(`${r.request().method()} ${r.status()} ${r.url().replace(BASE, '')} ${body.slice(0, 220)}`);
  });
  p.on('dialog', (d) => d.accept().catch(() => {})); // window.confirm of "Approve all"
  await p.goto(`${BASE}/login`);
  await p.locator('#email').fill(user);
  await p.locator('#password').fill(pw);
  await p.locator('form button[type=submit]').click();
  await p.locator('#password').waitFor({ state: 'detached', timeout: 60000 });
  await p.waitForTimeout(800);
  open.set(user, p);
  return p;
}
export async function go(p, url, wait = 2500) { await p.goto(BASE + url); await p.waitForTimeout(wait); return p; }
export const main = (p) => p.locator('main').first();
export const mainText = async (p) => (await main(p).innerText()).replace(/\s+/g, ' ');
export const number = (t) => { const m = /-?\d[\d,]*(?:\.\d+)?/.exec(String(t ?? '')); return m ? Number(m[0].replace(/,/g, '')) : null; };
/** The failures a page saw since the last call (HTTP errors and page errors). */
export const failures = (p) => p.failures.splice(0);
/** A call the page itself makes with the signed-in user's session; used only where no screen does it (listed in the report). */
export const api = (p, method, url, body) => p.evaluate(async ({ method: m, url: u, body: b }) => {
  const t = localStorage.getItem('jwt_access_token');
  const r = await fetch(u, { method: m, headers: { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) }, ...(b ? { body: JSON.stringify(b) } : {}) });
  return { status: r.status, body: await r.json().catch(() => null) };
}, { method, url, body });
/** The form field whose label reads `label` ("Unit Price", also "Unit Price *"), by aria-label or by the label around or before it. */
export function field(p, label) {
  const re = new RegExp(`^\\s*${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*\\*?\\s*$`);
  const wrapped = p.locator('label').filter({ has: p.locator('span, div, p').filter({ hasText: re }) }).locator('input, select, textarea');
  return p.getByLabel(label, { exact: true }).or(wrapped).last();
}
/** Types or chooses `value` in the field, whichever it is. */
export async function put(p, label, value) {
  const f = field(p, label);
  if ((await f.evaluate((e) => e.tagName)) === 'SELECT') await f.selectOption(String(value));
  else await f.fill(String(value));
}
