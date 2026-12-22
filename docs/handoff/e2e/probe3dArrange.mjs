// R13-8B: a real-browser check of the 3D arranging scene (Chromium with software WebGL), against an e2e server and an _e2e database.
// The click-through steps run in a DOM without WebGL, so they press the buttons and fields; this script drags drums in the real scene:
//   - the 3D canvas is drawn (the shared scene with the new optional parts, and the study's own 3D view with its defaults);
//   - a press on a drum selects it; a drag to a free spot of the floor moves it (the server checked it);
//   - a drag outside the walls is refused: the drum is back where it was, with the reason on screen;
//   - a drag onto another drum stands it on top (or is refused with the reason); Esc cancels a drag.
// Usage: node probe3dArrange.mjs <inquiry id>   (needs E2E_BASE or E2E_PORT, TEST_ACCOUNTS_PASSWORD; the quotation is made by
// seedContainerQuotation.mts; PW_CHROMIUM names a Chromium binary when Playwright's own is not installed). Prints PASS/FAIL lines and exits 1 on any FAIL. Nothing here is a secret or is printed.
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const BASE = process.env.E2E_BASE || `http://127.0.0.1:${process.env.E2E_PORT || 3847}`;
const id = process.argv[2];
const pw = process.env.TEST_ACCOUNTS_PASSWORD;
if (!id || !pw) throw new Error('Usage: node probe3dArrange.mjs <inquiry id> with TEST_ACCOUNTS_PASSWORD set');
let failed = 0;
const check = (name, ok, detail = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${String(detail).slice(0, 220)}` : ''}`);
  if (!ok) failed += 1;
};

const browser = await chromium.launch({ ...(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {}), args: ['--use-angle=swiftshader', '--use-gl=angle', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--enable-webgl'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 1500 } });
const errors = [];
const marks = [];
const mark = (label) => marks.push(`${label}:${errors.length}`);
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => (process.env.PROBE_DEBUG && /ARRDBG/.test(m.text()) && console.log('      [page]', m.text())) || m.type() === 'error' && !/favicon|Failed to load resource/.test(m.text()) && errors.push(m.text()));

await page.goto(`${BASE}/login`);
await page.fill('#email', 'to.local.1');
await page.fill('#password', pw);
await page.click('form button[type="submit"]');
await page.waitForURL((u) => !/\/login/.test(u.pathname), { timeout: 30000 });
// The classic screen (the one the click-through steps use): My profile > New design: off.
await page.goto(`${BASE}/internal/profile`);
const classic = page.getByTestId('new-design-off');
await classic.waitFor({ timeout: 30000 });
if ((await classic.getAttribute('aria-checked')) !== 'true') await classic.click();
await page.waitForFunction(() => document.querySelector('[data-testid="new-design-off"]')?.getAttribute('aria-checked') === 'true', null, { timeout: 15000 });
await page.goto(`${BASE}/internal/technical-office/quotations/${id}`);
await page.getByTestId('techquote-show-container').click({ timeout: 45000 });
await page.getByTestId('techquote-container-totals').waitFor({ timeout: 60000 });

// The study's own 3D view (the shared scene with its defaults: no arranging parts).
await page.locator('[data-testid="techquote-container-3d"] canvas').first().waitFor({ timeout: 60000 }).catch(() => {});
check('the study\'s own 3D view draws its canvas (the shared scene with its defaults)', (await page.locator('[data-testid="techquote-container-3d"] canvas').count()) > 0, '');

mark('study-3d-view');
await page.getByTestId('techquote-arrange-open').click();
await page.locator('[data-testid="techquote-arrange-3d"] canvas').first().waitFor({ timeout: 60000 });
const canvas = page.locator('[data-testid="techquote-arrange-3d"] canvas').first();
const box = await canvas.boundingBox();
// The camera glides to the top view over some frames (slowly with software drawing): wait until the picture stops changing.
async function settled(maxMs = 60000) {
  let last = await canvas.screenshot();
  const until = Date.now() + maxMs;
  while (Date.now() < until) {
    await page.waitForTimeout(1200);
    const next = await canvas.screenshot();
    if (Buffer.compare(last, next) === 0) return next;
    last = next;
  }
  return last;
}
const shot1 = await settled();
mark('canvas');
if (process.env.PROBE_SHOTS) {
  const { writeFileSync } = await import('node:fs');
  writeFileSync(`${process.env.PROBE_SHOTS}/arrange-start.png`, shot1);
}
if (process.env.PROBE_SHOT_ONLY) {
  await browser.close();
  process.exit(0);
}
check('the arranging scene draws its canvas (not blank)', Boolean(box) && shot1.length > 15000, `${box ? Math.round(box.width) + 'x' + Math.round(box.height) : 'no box'}, ${shot1.length} bytes`);

const token = await page.evaluate(() => localStorage.getItem('jwt_access_token'));
const study = await page.evaluate(async ({ id: qid, token: t }) => {
  const r = await fetch(`/api/quotation-flow/quotations/${qid}/technical/container-study`, { headers: { Authorization: `Bearer ${t}` } });
  return r.json();
}, { id, token });
const units = new Map(study.units.map((u) => [u.id, u]));

const rows = () => page.locator('[data-testid="techquote-arrange-unit"]');
const posOf = async (unitId) => {
  const t = await page.locator(`[data-testid="techquote-arrange-unit"][data-unit-id="${unitId}"]`).innerText();
  const m = t.match(/(\d+) along, (\d+) across/);
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null;
};
const selectedId = () => page.evaluate(() => document.querySelector('[data-testid="techquote-arrange-unit"][aria-pressed="true"]')?.getAttribute('data-unit-id') ?? null);
const deselect = () => page.evaluate(() => document.querySelector('[data-testid="techquote-arrange-unit"][aria-pressed="true"]')?.click());

// Where each unit is on screen: the arranging scene opens on the top view (the container's length runs up the picture, slightly
// turned), so the floor maps linearly to the picture. Press the floor on a coarse grid to find units, press around each finely to find
// its middle, and fit the mapping (an affine fit of screen position on mm along and mm across). A press selects the unit under it.
// PROBE_FIT_FILE keeps the fit between runs on the same seed (it is checked again with three presses before it is used).
const press = async (px, py) => {
  await deselect();
  await page.mouse.click(px, py);
  return selectedId();
};
const solve = (pts, coord) => {
  const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  const B = [0, 0, 0];
  for (const p of pts) {
    const v = [1, p.pos.x, p.pos.y];
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j];
      B[i] += v[i] * p.c[coord];
    }
  }
  const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A);
  return [0, 1, 2].map((k) => det(A.map((row, i) => row.map((v, j) => (j === k ? B[i] : v)))) / D);
};
const allPos = new Map();
for (const uid of units.keys()) {
  const pos = await posOf(uid);
  if (pos) allPos.set(uid, pos);
}
let fitK = null;
let foundCount = 0;
if (process.env.PROBE_FIT_FILE) {
  try {
    const { readFileSync } = await import('node:fs');
    const c = JSON.parse(readFileSync(process.env.PROBE_FIT_FILE, 'utf8'));
    const probeUnits = [...allPos.entries()].filter(([uid]) => units.get(uid)?.kind === 'DRUM').slice(0, 3);
    const vb = await canvas.boundingBox();
    let ok = 0;
    for (const [uid, pos] of probeUnits) {
      const px = vb.x + c.kx[0] + c.kx[1] * pos.x + c.kx[2] * pos.y;
      const py = vb.y + c.ky[0] + c.ky[1] * pos.x + c.ky[2] * pos.y;
      if ((await press(px, py)) === uid) ok += 1;
    }
    if (ok >= 2) {
      fitK = c;
      foundCount = ok;
    }
  } catch {
    fitK = null;
  }
}
let residual = 0;
if (!fitK) {
  const coarse = new Map();
  const calBox = await canvas.boundingBox();
  for (let py = calBox.y + 12; py < box.y + box.height - 8; py += 30) {
    for (let px = calBox.x + 100; px < calBox.x + calBox.width - 100; px += 30) {
      const got = await press(px, py);
      if (got && !coarse.has(got)) coarse.set(got, [px, py]);
    }
  }
  foundCount = coarse.size;
  const pts = [];
  for (const [uid, [cx, cy]] of [...coarse].slice(0, 7)) {
    const list = [];
    for (let py = cy - 28; py <= cy + 28; py += 8) {
      for (let px = cx - 28; px <= cx + 28; px += 8) {
        if (px < calBox.x || py < calBox.y || px > calBox.x + calBox.width || py > calBox.y + calBox.height) continue;
        if ((await press(px, py)) === uid) list.push([px, py]);
      }
    }
    const pos = allPos.get(uid);
    if (list.length >= 3 && pos) pts.push({ uid, pos, c: [list.reduce((s, p) => s + p[0], 0) / list.length, list.reduce((s, p) => s + p[1], 0) / list.length] });
  }
  const refBox = await canvas.boundingBox();
  const abs = { kx: solve(pts, 0), ky: solve(pts, 1) };
  // kept relative to the canvas: the page can scroll between steps
  fitK = { kx: [abs.kx[0] - calBox.x, abs.kx[1], abs.kx[2]], ky: [abs.ky[0] - calBox.y, abs.ky[1], abs.ky[2]] };
  void refBox;
  residual = pts.length >= 3 ? pts.reduce((m, p) => Math.max(m, Math.hypot(abs.kx[0] + abs.kx[1] * p.pos.x + abs.kx[2] * p.pos.y - p.c[0], abs.ky[0] + abs.ky[1] * p.pos.x + abs.ky[2] * p.pos.y - p.c[1])), 0) : Infinity;
  check('a press on a drum in the 3D view selects it (found on screen: ' + foundCount + ' of ' + units.size + ' units)', foundCount >= 4, `${foundCount} units hit`);
  check('the top view maps the floor linearly (the pressed positions fit within 25 px)', pts.length >= 4 && residual < 25, `${pts.length} units, max residual ${residual.toFixed(1)} px`);
  if (process.env.PROBE_FIT_FILE && residual < 25) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync(process.env.PROBE_FIT_FILE, JSON.stringify(fitK));
  }
} else {
  check('a press on a drum in the 3D view selects it (the saved fit found ' + foundCount + ' of 3 drums at their predicted places)', foundCount >= 2, '');
}
mark('calibrated');
const { kx, ky } = fitK;
// The fit is relative to the canvas; a position is resolved against where the canvas is NOW (a button press or a screenshot can scroll the page).
const toPx = async (xMm, yMm) => {
  const now = await canvas.boundingBox();
  return [now.x + kx[0] + kx[1] * xMm + kx[2] * yMm, now.y + ky[0] + ky[1] * xMm + ky[2] * yMm];
};
// How far a drop can land from where it was aimed: the fit is within ~10 px, and one pixel is about 18 mm of floor.
const TOL_MM = 260;

const sizeOf = (uid) => ({ along: units.get(uid).lengthMm ?? 1000, across: units.get(uid).widthMm ?? 800 });
const floor = study.containerFloors[study.options.find((o) => o.recommended).plan.containers[0].typeCode];
const taken = [...allPos.entries()].map(([uid, pos]) => ({ uid, ...pos }));
function freeSpot(uid) {
  const fp = sizeOf(uid);
  for (let x = fp.along / 2; x <= floor.lengthMm - fp.along / 2; x += 50) {
    for (let y = fp.across / 2; y <= floor.widthMm - fp.across / 2; y += 50) {
      const clash = [...units.keys()].some((o) => {
        if (o === uid) return false;
        const p = taken.find((t) => t.uid === o);
        if (!p) return false;
        const s = sizeOf(o);
        return x - fp.along / 2 < p.x + s.along / 2 - 1 && p.x - s.along / 2 < x + fp.along / 2 - 1 && y - fp.across / 2 < p.y + s.across / 2 - 1 && p.y - s.across / 2 < y + fp.across / 2 - 1;
      });
      if (!clash) return { x, y };
    }
  }
  return null;
}

const drag = async (from, to, { escape = false } = {}) => {
  await page.mouse.move(from[0], from[1]);
  await page.mouse.down();
  const steps = 14;
  for (let i = 1; i <= steps; i++) await page.mouse.move(from[0] + ((to[0] - from[0]) * i) / steps, from[1] + ((to[1] - from[1]) * i) / steps);
  if (escape) await page.keyboard.press('Escape');
  await page.mouse.up();
  await settled(20000);
};

// A drum that has free floor beside the others: the one with the largest position along the container among those found.
const mover = taken.filter((p) => units.get(p.uid)?.kind === 'DRUM').sort((a, b) => b.x - a.x).map((p) => ({ uid: p.uid, pos: { x: p.x, y: p.y } }))[0];
if (!mover) {
  check('a drum to drag was found on screen', false, 'none');
} else {
  const start = mover.pos;
  const start0 = mover.pos;
  const spot = freeSpot(mover.uid);
  check('a free spot exists on the floor for a drag test', Boolean(spot), JSON.stringify(spot));
  if (spot) {
    // 1. Esc cancels a drag: nothing moves.
    await drag(await toPx(start.x, start.y), await toPx(spot.x, spot.y), { escape: true });
    const afterEsc = await posOf(mover.uid);
    check('Esc during a drag cancels it: the drum stays where it was', afterEsc && afterEsc.x === start.x && afterEsc.y === start.y, JSON.stringify(afterEsc));
    // 2. A drag to the free spot moves it (the server checks it).
    await drag(await toPx(start.x, start.y), await toPx(spot.x, spot.y));
    const moved = await posOf(mover.uid);
    const tol = TOL_MM;
    check('dragging a drum to a free spot moves it there (checked by the server), and Undo is on', moved && Math.abs(moved.x - spot.x) <= tol && Math.abs(moved.y - spot.y) <= tol && (await page.getByTestId('techquote-arrange-undo').isEnabled()), `from ${JSON.stringify(start)} to ${JSON.stringify(moved)} (wanted ${JSON.stringify(spot)})`);
    mark('moved');
    const shot2 = await canvas.screenshot();
    check('the picture changed with the move', Buffer.compare(shot1, shot2) !== 0, '');
    taken.find((t) => t.uid === mover.uid).x = moved?.x ?? start.x;
    taken.find((t) => t.uid === mover.uid).y = moved?.y ?? start.y;
    // 3. A drag outside the walls (beyond the front bulkhead): refused, the drum is back, the reason is on screen.
    const before = (await posOf(mover.uid)) ?? start;
    await drag(await toPx(before.x, before.y), await toPx(-350, before.y));
    const after = await posOf(mover.uid);
    const refusal = await page.getByTestId('techquote-arrange-refusal').innerText().catch(() => '');
    check('a drag through the front wall is refused: the drum is back where it was, and the reason is shown', after && after.x === before.x && after.y === before.y && /wall/.test(refusal), `${refusal.replace(/\s+/g, ' ').slice(0, 160)}`);
    if (await page.getByTestId('techquote-arrange-refusal-dismiss').count()) await page.getByTestId('techquote-arrange-refusal-dismiss').click();
    // 4. Undo takes the move back.
    await page.getByTestId('techquote-arrange-undo').click();
    await settled(20000);
    const undone = await posOf(mover.uid);
    mark('undone');
    check('Undo puts the dragged drum back', undone && undone.x === start.x && undone.y === start.y, JSON.stringify(undone));
  }
  // 5. A drag onto another drum: the drum stands on it, or the rules refuse it with the reason (both come from the same server rule).
  const lowerT = taken.find((p) => p.uid !== mover.uid && units.get(p.uid)?.kind === 'DRUM' && units.get(p.uid).code === units.get(mover.uid).code);
  const lower = lowerT ? { uid: lowerT.uid, pos: { x: lowerT.x, y: lowerT.y } } : null;
  if (lower) {
    const cur = (await posOf(mover.uid)) ?? start0;
    const rowsText = async () => Object.fromEntries(await Promise.all([...units.keys()].map(async (u) => [u, (await page.locator(`[data-testid="techquote-arrange-unit"][data-unit-id="${u}"]`).innerText()).replace(/\s+/g, ' ')])));
    const rowsBefore = await rowsText();
    await drag(await toPx(cur.x, cur.y), await toPx(lower.pos.x, lower.pos.y));
    await page.waitForTimeout(2500);
    const rowsAfter = await rowsText();
    const changed = Object.keys(rowsAfter).filter((u) => rowsAfter[u] !== rowsBefore[u]);
    console.log(`      (stack drag: ${mover.uid} from ${cur.x},${cur.y} onto ${lower.uid} at ${lower.pos.x},${lower.pos.y}; rows changed: ${changed.join(',') || 'none'}; selected ${await selectedId()})`);
    const text = await page.locator(`[data-testid="techquote-arrange-unit"][data-unit-id="${mover.uid}"]`).innerText();
    const refusal = await page.getByTestId('techquote-arrange-refusal').innerText().catch(() => '');
    check('a drag onto another drum stands it on top (second layer), or is refused with the reason', /on top of another drum/.test(text) || /cannot|two layers|same floor space/.test(refusal), `${text.replace(/\s+/g, ' ').slice(0, 100)} | ${refusal.replace(/\s+/g, ' ').slice(0, 120)}`);
  }
}
mark('end');
const errorsAtCanvas = Number(marks.find((m) => m.startsWith('canvas:'))?.split(':')[1] ?? 0);
check('no new error was thrown in the page while arranging (the same "unmount a root" message also appears when the study\'s own 3D view is first drawn: it is not from this step)', errors.length === errorsAtCanvas, `${marks.join(' ')} | ${errors.slice(errorsAtCanvas, errorsAtCanvas + 2).join(' | ')}`);
await browser.close();
process.exit(failed ? 1 : 0);
