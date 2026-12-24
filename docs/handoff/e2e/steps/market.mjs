// D4 market prices: "Refresh from market" on the exchange rates screen (Costing) and on the LME import screen
// (Master Data, LME Prices), as costing.flow.manager. Where the build machine cannot reach the Central Bank of Egypt
// or Westmetall, the screen must say so plainly ("Nothing was changed"); either way nothing is approved by the fetch:
// new prices are drafts until the usual approvers approve them.
import { loginAs } from '../harness.mjs';

async function api(s, path) {
  const token = s.window.localStorage.getItem('jwt_access_token');
  const res = await s.window.fetch(path, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return res.ok ? res.json() : null;
}
const listOf = (body, ...keys) => (Array.isArray(body) ? body : keys.map((k) => body?.[k]).find(Array.isArray) || []);

/** Exchange rates that are in force (approved or active). */
async function approvedRates(s) {
  const rows = listOf(await api(s, '/api/admin/costing/exchange-rates'), 'exchangeRates', 'rates', 'items', 'data');
  return rows.filter((r) => /^(APPROVED|ACTIVE)$/.test(String(r.workflowStatus || r.status || ''))).map((r) => r.id).sort();
}
/** LME import batches that are approved or published. */
async function approvedImports(s) {
  const rows = listOf(await api(s, '/api/master/market-metals/imports'), 'imports');
  return rows.filter((r) => /^(APPROVED|PUBLISHED)$/.test(String(r.status || ''))).map((r) => r.id).sort();
}

/** Presses Refresh from market in the bar of `kind` and checks the answer; returns the outcome text. */
async function refreshBar(s, report, kind, label, approvedBefore, approvedNow) {
  const bar = await s.waitFor(() => s.document.querySelector(`[data-testid="market-price-${kind}"]`) || s.document.querySelector(`[data-testid="market-price-${kind}-unavailable"]`), { what: `${label} market bar`, timeout: 20000 }).catch(() => null);
  const shown = bar && bar.getAttribute('data-testid') === `market-price-${kind}`;
  report.check(`D4 ${label}: the screen shows the last fetch (date and source) and when prices are fetched on their own`, shown && Boolean(s.document.querySelector(`[data-testid="market-price-${kind}-last-updated"]`)), bar ? s.text(bar).slice(0, 300) : 'no market bar');
  if (!shown) return null;
  const btn = s.document.querySelector(`[data-testid="market-price-${kind}-refresh"]`);
  report.check(`D4 ${label}: costing.flow.manager is offered "Refresh from market"`, Boolean(btn) && /Refresh from market/.test(s.text(btn)), s.text(bar).slice(0, 200));
  if (!btn) return null;
  const n1 = s.requests.length;
  await s.click(btn, { settle: 300 });
  const out = await s.waitFor(() => s.document.querySelector(`[data-testid="market-price-${kind}-outcome"]`), { what: `${label} outcome`, timeout: 60000 }).catch(() => null);
  const text = out ? s.text(out) : '';
  const post = s.requests.slice(n1).find((r) => r.method === 'POST' && /\/api\/market-prices\/refresh$/.test(r.url));
  const failed = /Nothing was changed/.test(text) || Boolean(s.document.querySelector(`[data-testid="market-price-${kind}-failure"]`));
  if (failed) {
    report.check(`D4 ${label}: the source could not be read, and the screen says so plainly (nothing was changed)`, post && post.status === 200 && /Nothing was changed/.test(text), `${post ? post.status : 'no POST'} :: ${text}`);
  } else {
    // The new-draft message: exchange rates "submitted for approval", LME prices "in review ... used once approved and published".
    // 409 is the server's answer when another fetch of the same kind is already going on (BUSY); the screen says so.
    const busy = Boolean(post) && post.status === 409 && /already running/i.test(text);
    report.check(`D4 ${label}: the fetch saved new drafts for approval, found them already stored, or found a fetch already running`, busy || (post && post.status < 300 && /submitted for approval|in review:.*used once approved and published|already stored/i.test(text)), `${post ? post.status : 'no POST'} :: ${text}`);
  }
  const after = await approvedNow();
  report.check(`D4 ${label}: nothing was approved by the fetch`, JSON.stringify(after) === JSON.stringify(approvedBefore), `approved before ${approvedBefore.length}, after ${after.length}`);
  return text;
}

export async function marketRefresh(ctx, report) {
  const s = await loginAs('costing.flow.manager');
  ctx.sessions.push(s);

  // Exchange rates (Costing > Exchange rates).
  await s.go('/internal/costing?tab=exchange_rates');
  const fxBefore = await approvedRates(s);
  const fx = await refreshBar(s, report, 'FX', 'Exchange rates', fxBefore, () => approvedRates(s));
  report.note(`FX refresh: ${fx ?? '(not pressed)'}`);

  // LME prices (Master Data > LME Prices).
  await s.go('/internal/master-data?tab=metals');
  const lmeBefore = await approvedImports(s);
  const lme = await refreshBar(s, report, 'LME', 'LME prices', lmeBefore, () => approvedImports(s));
  report.note(`LME refresh: ${lme ?? '(not pressed)'}`);

  // A Sales representative sees no Refresh from market (the server refuses it too: marketPriceRoutes.test.ts).
  const r = await loginAs('sales.local.1');
  ctx.sessions.push(r);
  const token = r.window.localStorage.getItem('jwt_access_token');
  const res = await r.window.fetch('/api/market-prices/refresh', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ kind: 'FX' }) });
  report.check('D4: the server refuses "Refresh from market" to a Sales representative', res.status === 403, `HTTP ${res.status}`);
}
