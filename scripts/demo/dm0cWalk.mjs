/**
 * DM-0c: continue Playwright UI walk (S2 first, then S3, then S1).
 * User-input steps are filled through the UI — not treated as blockers.
 *
 *   $env:DM0B_PASSWORD='…'; node scripts/demo/dm0cWalk.mjs
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.DM0B_BASE_URL || 'http://127.0.0.1:3847';
const PASSWORD = (process.env.DM0B_PASSWORD || '').trim();
if (!PASSWORD) throw new Error('DM0B_PASSWORD must be set (no hard-coded fallback).');
const OUT_JSON = path.join(process.env.TEMP || '/tmp', 'eland-dm0c-results.json');
const STARTED = Date.now();
const TIMEBOX_MS = 2 * 60 * 60 * 1000;

function timeLeft() {
  return TIMEBOX_MS - (Date.now() - STARTED);
}

/** @typedef {{ step: string, screen: string, role: string, result: string, exactError: string, neededFirst: string }} Row */

function row(partial) {
  return { step: '', screen: '', role: '', result: '', exactError: '—', neededFirst: '—', ...partial };
}

async function apiLogin(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!json.success || !json.accessToken) {
    throw new Error(`Login failed for ${email}: ${JSON.stringify(json).slice(0, 400)}`);
  }
  return json;
}

async function withSession(email, run) {
  const login = await apiLogin(email);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1500, height: 960 } });
  await context.addInitScript(
    ({ token, refresh }) => {
      localStorage.setItem('jwt_access_token', token);
      localStorage.setItem('jwt_refresh_token', refresh || '');
      localStorage.setItem('jwt_remember', '1');
      localStorage.setItem('eland.customerTour.off', '1');
    },
    { token: login.accessToken, refresh: login.refreshToken }
  );
  const page = await context.newPage();
  const apiLog = [];
  page.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('/api/')) return;
    const method = res.request().method();
    if (method === 'OPTIONS') return;
    if (method === 'GET' && /\/api\/(notifications|auth\/me|auth\/roles)/.test(url)) return;
    let body = '';
    try {
      body = (await res.text()).slice(0, 700);
    } catch {
      body = '';
    }
    apiLog.push({ method, url: url.replace(BASE, ''), status: res.status(), body, at: new Date().toISOString() });
  });
  try {
    return await run(page, apiLog, login);
  } finally {
    await browser.close();
  }
}

async function clickFirst(page, selectors, timeout = 10000) {
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
      await loc.click({ timeout });
      return sel;
    }
  }
  throw new Error(`No visible control among: ${selectors.join(' | ')}`);
}

/** Fill CableConfiguratorV2 selects by #cfg-* ids (VALID_MV-shaped, odd size → no catalog match). */
async function fillConfiguratorCustom(page) {
  const steps = [
    ['#cfg-family', 'UGC Power Cable'],
    ['#cfg-voltageClass', 'MV'],
    ['#cfg-voltage', '6/10 kV'],
    ['#cfg-standard', 'IEC 60502-2'],
    ['#cfg-conductorMaterial', 'Copper (Cu)'],
    ['#cfg-conductorClass', 'Class 2 — Stranded'],
    ['#cfg-conductorSize', '2000'],
    ['#cfg-cores', '1'],
    ['#cfg-insulation', 'XLPE'],
    ['#cfg-outerSemiConductor', 'Extruded Cold Strippable (Easy-Strip)'],
    ['#cfg-screenType', 'Copper Wire'],
    ['#cfg-screenCSA', '16 mm²'],
    ['#cfg-armour', 'None'],
    ['#cfg-sheathing', 'MDPE'],
  ];
  for (const [sel, value] of steps) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) === 0) continue;
    if (!(await loc.isEnabled().catch(() => false))) continue;
    await loc.selectOption(value).catch(async () => {
      // Option text may differ slightly — pick last non-empty option
      const opts = loc.locator('option');
      const n = await opts.count();
      for (let i = n - 1; i >= 1; i--) {
        const v = await opts.nth(i).getAttribute('value');
        if (v) {
          await loc.selectOption(v).catch(() => undefined);
          break;
        }
      }
    });
    await page.waitForTimeout(250);
  }
  const core0 = page.locator('#cfg-coreColors\\.1, #cfg-coreColors\\.0, select[id^="cfg-coreColors"]').first();
  if ((await core0.count()) > 0) {
    await core0.selectOption('Black').catch(() => undefined);
  }
  await page.waitForTimeout(1500);
}

async function fillVipHeader(page, rows, role) {
  // Ensure Inquiry Header section is expanded
  await page.locator('button:has-text("Inquiry Header")').first().click().catch(() => undefined);
  await page.waitForTimeout(500);
  const edit = page.locator('button:has-text("Edit")').first();
  if ((await edit.count()) > 0 && (await edit.isEnabled().catch(() => false))) {
    await edit.click().catch(() => undefined);
    await page.waitForTimeout(800);
  }

  // Country → Port (delivery combo) then Incoterm
  const country = page.locator('select[data-destination-country-select="true"]').first();
  if ((await country.count()) === 0) {
    rows.push(
      row({
        step: 'Fill Destination country',
        screen: 'inquiry header',
        role,
        result: 'blocked',
        exactError: 'Country select missing',
        neededFirst: 'Header destination fields visible',
      })
    );
    return false;
  }
  await country.selectOption({ index: 1 });
  const countryLabel = await country.locator('option:checked').textContent();
  rows.push(row({ step: 'Fill Destination country', screen: 'inquiry header', role, result: `OK ${countryLabel?.trim()}` }));
  await page.waitForTimeout(500);

  const port = page.locator('select[data-destination-port-master-select="true"]').first();
  if ((await port.count()) === 0) {
    rows.push(
      row({
        step: 'Fill Destination port',
        screen: 'inquiry header',
        role,
        result: 'blocked',
        exactError: 'Port select missing after country',
        neededFirst: 'CustomerDeliveryCombination for DEMO-VIP',
      })
    );
    return false;
  }
  await port.selectOption({ index: 1 });
  const portLabel = await port.locator('option:checked').textContent();
  rows.push(row({ step: 'Fill Destination port', screen: 'inquiry header', role, result: `OK ${portLabel?.trim()}` }));

  const incoterm = page.locator('select').filter({ has: page.locator('option', { hasText: 'CIF —' }) }).first();
  if ((await incoterm.count()) === 0) {
    rows.push(
      row({
        step: 'Fill Incoterm',
        screen: 'inquiry header',
        role,
        result: 'blocked',
        exactError: 'Incoterm select not found',
        neededFirst: 'Header form visible/editable',
      })
    );
    return false;
  }
  await incoterm.selectOption({ label: 'CIF — Cost, Insurance and Freight' });
  rows.push(row({ step: 'Fill Incoterm', screen: 'inquiry header', role, result: 'OK CIF' }));

  const save = page.locator('button:has-text("Save")').first();
  if ((await save.count()) > 0) {
    await save.click();
    await page.waitForTimeout(2500);
  } else {
    await page.waitForTimeout(2500);
  }
  rows.push(row({ step: 'Save header Destination+Incoterm', screen: 'inquiry header', role, result: 'OK' }));
  return true;
}

async function walkS2() {
  /** @type {Row[]} */
  const rows = [];
  const roleCust = 'CUSTOMER_USER (demo.vip.dm0)';
  let inquiryId = '';
  let quotationReady = false;

  // --- Customer: create + line + header + calculate ---
  const customerPhase = await withSession('demo.vip.dm0@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/products?q=10009541`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1500);
    const search = page.getByPlaceholder('Search material no., description...');
    await search.click();
    await search.fill('10009541');
    await page.waitForResponse(
      (r) => r.url().includes('/api/v2/cables/products') && r.url().includes('q=10009541') && r.ok(),
      { timeout: 20000 }
    ).catch(() => null);
    await page.waitForSelector('tr:has-text("10009541")', { timeout: 20000 });
    const prodRow = page.locator('tr', { hasText: '10009541' }).first();
    await prodRow.locator('button:has-text("Add to Inquiry")').click();
    await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 });
    inquiryId = page.url().split('/').pop();
    rows.push(row({ step: 'Products Add to Inquiry 10009541', screen: '/customer/products', role: roleCust, result: `OK ${inquiryId}` }));

    const headerOk = await fillVipHeader(page, rows, roleCust);
    if (!headerOk) return { blocked: true, inquiryId };

    await clickFirst(page, ['button:has-text("Calculate")', 'button:has-text("Recalculate")']);
    await page.waitForTimeout(10000);
    const calcHit = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/calculate/.test(r.url));
    if (calcHit && calcHit.status >= 400) {
      rows.push(
        row({
          step: 'VIP Calculate',
          screen: calcHit.url,
          role: roleCust,
          result: 'blocked',
          exactError: `${calcHit.status} ${calcHit.body.slice(0, 280)}`,
          neededFirst: 'Header/drums/prices ready for VIP calculate',
        })
      );
      return { blocked: true, inquiryId, calcHit };
    }

    // If blocked in body with status BLOCKED
    if (calcHit && /"status":"BLOCKED"|DESTINATION_REQUIRED|DRUM_/i.test(calcHit.body)) {
      // Try drum auto-optimize if drum-related
      if (/DRUM/i.test(calcHit.body)) {
        rows.push(
          row({
            step: 'VIP Calculate (first pass)',
            screen: calcHit.url,
            role: roleCust,
            result: 'needs drum',
            exactError: calcHit.body.slice(0, 220),
            neededFirst: 'Auto-optimize drum with length',
          })
        );
      } else {
        rows.push(
          row({
            step: 'VIP Calculate',
            screen: calcHit.url,
            role: roleCust,
            result: 'blocked',
            exactError: calcHit.body.slice(0, 280),
            neededFirst: 'Clear remaining VIP gates',
          })
        );
        return { blocked: true, inquiryId, calcHit };
      }
    } else {
      rows.push(row({ step: 'VIP Calculate', screen: calcHit?.url || 'Calculate', role: roleCust, result: 'OK' }));
      quotationReady = /quotation|COMPLETED/i.test(calcHit?.body || '');
    }

    // Drum: Cable Lines / Cutting & Drums — length + aria-label Auto-optimize
    await page.locator('button:has-text("Cable Lines")').first().click().catch(() => undefined);
    await page.waitForTimeout(500);
    const lengthInput = page.locator('input[aria-label*="Total length" i]').first();
    if ((await lengthInput.count()) > 0) {
      await lengthInput.fill('1000');
      await lengthInput.blur();
      await page.waitForTimeout(800);
      rows.push(row({ step: 'Enter length 1000 m', screen: 'inquiry line / drum', role: roleCust, result: 'OK' }));
    } else {
      rows.push(
        row({
          step: 'Enter length 1000 m',
          screen: 'inquiry line / drum',
          role: roleCust,
          result: 'blocked',
          exactError: 'Length input not found',
          neededFirst: 'Cable Lines length field',
        })
      );
      return { blocked: true, inquiryId };
    }
    // UX-1c: no per-line Auto-optimize — UX-1b VIP Calculate creates AUTO drums (tolerance 0).
    await clickFirst(page, ['button:has-text("Calculate")', 'button:has-text("Recalculate")']);
    await page.waitForTimeout(10000);
    const calc2 = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/calculate/.test(r.url));
    const drumHit = [...apiLog].reverse().find((r) => /drum-schedule\/auto-optimize/i.test(r.url));
    rows.push(
      row({
        step: 'VIP Calculate AUTO drums',
        screen: drumHit?.url || calc2?.url || 'Calculate',
        role: roleCust,
        result: drumHit && drumHit.status >= 400 ? 'blocked' : 'OK',
        exactError: drumHit && drumHit.status >= 400 ? drumHit.body.slice(0, 220) : 'source=AUTO via Calculate',
        neededFirst: drumHit && drumHit.status >= 400 ? 'Valid length + cable OD/weight' : '—',
      })
    );
    if (drumHit && drumHit.status >= 400) return { blocked: true, inquiryId };
    if (calc2 && (calc2.status >= 400 || /"status":"BLOCKED"/i.test(calc2.body))) {
      rows.push(
        row({
          step: 'VIP Calculate after length',
          screen: calc2.url,
          role: roleCust,
          result: 'blocked',
          exactError: `${calc2.status} ${calc2.body.slice(0, 280)}`,
          neededFirst: 'VIP calculate gates after length',
        })
      );
      return { blocked: true, inquiryId, calcHit: calc2 };
    }
    rows.push(row({ step: 'VIP Calculate after length', screen: calc2?.url || 'Calculate', role: roleCust, result: 'OK' }));
    quotationReady = true;

    // SA-1: Approve should be hidden before issue
    const approveVisible = await page.locator('button:has-text("Approve")').first().isVisible().catch(() => false);
    rows.push(
      row({
        step: 'Approve visibility before issue (SA-1)',
        screen: 'inquiry detail',
        role: roleCust,
        result: approveVisible ? 'VISIBLE (gap)' : 'hidden',
        exactError: approveVisible ? 'Approve shown before issuedAt' : '—',
      })
    );

    return { blocked: false, inquiryId, apiLog, quotationReady };
  });

  if (customerPhase.blocked) return { scenario: 'S2', rows, blocked: true, inquiryId: customerPhase.inquiryId };
  inquiryId = customerPhase.inquiryId;

  if (timeLeft() < 5 * 60 * 1000) {
    rows.push(row({ step: 'Timebox', screen: 'S2', role: '—', result: 'stopped', exactError: 'Under 5 min left before pricing/issue' }));
    return { scenario: 'S2', rows, blocked: true, inquiryId };
  }

  // --- Sales: Price → (costing approve-pricing if required) → Approve → Issue ---
  // QuotationSectionV2 buttons: Price / Approve / Issue on internal inquiry detail.
  const salesPhase = await withSession('demo.sales.mgr@example.com', async (page, apiLog) => {
    // Try common internal inquiry URLs
    const candidates = [
      `${BASE}/inquiries/${inquiryId}`,
      `${BASE}/sales/inquiries/${inquiryId}`,
      `${BASE}/commercial/inquiries/${inquiryId}`,
      `${BASE}/app/inquiries/${inquiryId}`,
    ];
    for (const url of candidates) {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
      await page.waitForTimeout(1200);
      if ((await page.locator('button:has-text("Price"), button:has-text("Issue")').count()) > 0) break;
    }
    rows.push(row({ step: 'Open inquiry as Sales', screen: page.url(), role: 'SALES_MANAGER', result: 'OK' }));

    const token = await page.evaluate(() => localStorage.getItem('jwt_access_token'));

    // Price (creates commercial pricing snapshot)
    try {
      await clickFirst(page, ['button:has-text("Price")'], 6000);
      await page.waitForTimeout(5000);
      const hit = [...apiLog].reverse().find((r) => /quotation\/price/.test(r.url));
      rows.push(
        row({
          step: 'Sales Price quotation',
          screen: hit?.url || 'UI Price',
          role: 'SALES_MANAGER',
          result: hit && hit.status >= 400 ? 'blocked' : hit ? 'OK' : 'clicked',
          exactError: hit && hit.status >= 400 ? hit.body.slice(0, 240) : '—',
          neededFirst: hit && hit.status >= 400 ? 'Costed line + drum for pricing' : '—',
        })
      );
      if (hit && hit.status >= 400) return { issued: false };
    } catch {
      const pr = await fetch(`${BASE}/api/v2/inquiries/${inquiryId}/quotation/price`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = await pr.text();
      rows.push(
        row({
          step: 'Sales Price quotation',
          screen: `/api/v2/inquiries/${inquiryId}/quotation/price`,
          role: 'SALES_MANAGER',
          result: pr.ok ? 'OK (API; UI Price missing)' : 'blocked',
          exactError: pr.ok ? '—' : `${pr.status} ${body.slice(0, 240)}`,
          neededFirst: pr.ok ? '—' : 'Costed line + drum for pricing snapshot',
        })
      );
      if (!pr.ok) return { issued: false };
    }
    return { priced: true, token, pageUrl: page.url(), apiLog };
  });

  if (!salesPhase.priced) return { scenario: 'S2', rows, blocked: true, inquiryId };

  // Costing manager: approve-pricing when status requires it
  // Note: GET /api/v2/inquiries/:id/quotation is sales/customer-gated (COSTING gets 401) — use sales token for status read.
  await withSession('demo.costing@example.com', async (page, apiLog, login) => {
    await page.goto(salesPhase.pageUrl || `${BASE}/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded' }).catch(() => null);
    await page.waitForTimeout(1500);
    const salesTok = salesPhase.token || (await apiLogin('demo.sales.mgr@example.com')).accessToken;
    const tok =
      (await page.evaluate(() => localStorage.getItem('jwt_access_token')).catch(() => null)) || login.accessToken;
    const v2Res = await fetch(`${BASE}/api/v2/inquiries/${inquiryId}/quotation`, {
      headers: { Authorization: `Bearer ${salesTok}` },
    });
    const v2 = await v2Res.json().catch(() => ({}));
    const status = v2?.quotation?.commercialPricingStatus || v2?.commercialPricingStatus;
    const qid = v2?.quotation?.id || v2?.id;
    rows.push(
      row({
        step: 'Pricing status after Price',
        screen: 'GET v2 quotation',
        role: 'COSTING_MANAGER',
        result: status || (v2Res.ok ? 'unknown' : `HTTP ${v2Res.status}`),
        exactError: `quotationId=${qid || '—'} body=${JSON.stringify(v2).slice(0, 180)}`,
      })
    );
    if (status === 'PRICING_APPROVAL_REQUIRED' || status === 'PRICING_CALCULATED') {
      try {
        await clickFirst(page, ['button:has-text("Approve Pricing")', 'button:has-text("Approve pricing")'], 5000);
        await page.waitForTimeout(3000);
        rows.push(row({ step: 'Approve pricing', screen: page.url(), role: 'COSTING_MANAGER', result: 'OK' }));
      } catch {
        if (qid) {
          const res = await fetch(`${BASE}/api/quotations/${qid}/approve-pricing`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' },
            body: '{}',
          });
          const body = await res.text();
          rows.push(
            row({
              step: 'Approve pricing',
              screen: `/api/quotations/${qid}/approve-pricing`,
              role: 'COSTING_MANAGER',
              result: res.ok ? 'OK (API; UI missing)' : 'blocked',
              exactError: res.ok ? '—' : `${res.status} ${body.slice(0, 220)}`,
            })
          );
          if (!res.ok) return { ok: false };
        }
      }
    } else if (status === 'PRICING_APPROVED') {
      rows.push(row({ step: 'Approve pricing', screen: 'already PRICING_APPROVED', role: 'COSTING_MANAGER', result: 'OK' }));
    } else {
      // VIP Price may already leave pricing approved; Issue/Accept prove readiness.
      rows.push(
        row({
          step: 'Approve pricing',
          screen: 'v2 quotation',
          role: 'COSTING_MANAGER',
          result: 'skipped',
          exactError: `commercialPricingStatus=${status || 'n/a'}; continuing to Issue`,
          neededFirst: '—',
        })
      );
    }
    return { ok: true };
  });

  // Sales: Approve + Issue
  const issuePhase = await withSession('demo.sales.mgr@example.com', async (page, apiLog) => {
    await page.goto(salesPhase.pageUrl || `${BASE}/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded' }).catch(() => null);
    await page.waitForTimeout(1500);
    const token = await page.evaluate(() => localStorage.getItem('jwt_access_token'));

    try {
      await clickFirst(page, ['button:has-text("Approve")'], 6000);
      await page.waitForTimeout(3000);
      rows.push(row({ step: 'Sales approve quotation', screen: page.url(), role: 'SALES_MANAGER', result: 'OK' }));
    } catch {
      const apr = await fetch(`${BASE}/api/v2/inquiries/${inquiryId}/quotation/approve`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = await apr.text();
      rows.push(
        row({
          step: 'Sales approve quotation',
          screen: `/api/v2/inquiries/${inquiryId}/quotation/approve`,
          role: 'SALES_MANAGER',
          result: apr.ok ? 'OK (API; UI missing)' : 'blocked',
          exactError: apr.ok ? '—' : `${apr.status} ${body.slice(0, 240)}`,
          neededFirst: apr.ok ? '—' : 'PRICING_APPROVED + readiness',
        })
      );
      if (!apr.ok) return { issued: false };
    }

    try {
      await clickFirst(page, ['button:has-text("Issue")', 'button:has-text("Issue Quotation")'], 6000);
      await page.waitForTimeout(6000);
      const hit = [...apiLog].reverse().find((r) => /quotation\/issue/.test(r.url));
      rows.push(
        row({
          step: 'Issue quotation',
          screen: hit?.url || 'UI Issue',
          role: 'SALES_MANAGER',
          result: hit && hit.status >= 400 ? 'blocked' : hit ? 'OK' : 'clicked',
          exactError: hit && hit.status >= 400 ? hit.body.slice(0, 240) : '—',
        })
      );
      return { issued: !(hit && hit.status >= 400) };
    } catch {
      const iss = await fetch(`${BASE}/api/v2/inquiries/${inquiryId}/quotation/issue`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = await iss.text();
      rows.push(
        row({
          step: 'Issue quotation',
          screen: `/api/v2/inquiries/${inquiryId}/quotation/issue`,
          role: 'SALES_MANAGER',
          result: iss.ok ? 'OK (API; UI missing)' : 'blocked',
          exactError: iss.ok ? '—' : `${iss.status} ${body.slice(0, 240)}`,
          neededFirst: iss.ok ? '—' : 'Issue readiness',
        })
      );
      return { issued: iss.ok };
    }
  });

  if (!issuePhase.issued) return { scenario: 'S2', rows, blocked: true, inquiryId };

  // EmailOutbox proof (legacy route: GET /api/notifications/emails)
  try {
    const adminLogin = await apiLogin('demo.costing@example.com');
    const out = await fetch(`${BASE}/api/notifications/emails`, {
      headers: { Authorization: `Bearer ${adminLogin.accessToken}` },
    });
    const text = await out.text();
    const hasSent =
      out.ok &&
      /"status"\s*:\s*"SENT"/i.test(text) &&
      (/QUOTATION_ISSUED|STANDARD_QUOTATION_ISSUED/i.test(text) || /quotation/i.test(text));
    rows.push(
      row({
        step: 'EmailOutbox after issue',
        screen: '/api/notifications/emails',
        role: 'COSTING_MANAGER',
        result: hasSent ? 'OK SENT' : out.ok ? 'no SENT quotation mail in page' : `blocked ${out.status}`,
        exactError: text.slice(0, 240),
      })
    );
  } catch (e) {
    rows.push(
      row({
        step: 'EmailOutbox after issue',
        screen: '/api/notifications/emails',
        role: 'COSTING_MANAGER',
        result: 'blocked',
        exactError: e instanceof Error ? e.message : String(e),
      })
    );
  }

  // --- Customer: Approve after issue ---
  const acceptPhase = await withSession('demo.vip.dm0@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    const approveVisible = await page.locator('button:has-text("Approve")').first().isVisible().catch(() => false);
    rows.push(
      row({
        step: 'Approve visibility after issue (SA-1)',
        screen: 'inquiry detail',
        role: roleCust,
        result: approveVisible ? 'visible' : 'hidden',
        exactError: approveVisible ? '—' : 'Approve still hidden — quotation may not be issued',
        neededFirst: approveVisible ? '—' : 'Successful issue with issuedAt',
      })
    );
    if (!approveVisible) return { accepted: false };

    await page.locator('button:has-text("Approve")').first().click();
    await page.waitForTimeout(4000);
    // Fulfillment selector may need Direct Order confirm
    const confirm = page.locator('button:has-text("Approve")').last();
    if ((await confirm.count()) > 0) await confirm.click().catch(() => undefined);
    await page.waitForTimeout(4000);
    const hit = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/approve$/.test(r.url));
    rows.push(
      row({
        step: 'Customer Approve (portal accept)',
        screen: hit?.url || 'Approve',
        role: roleCust,
        result: hit && hit.status >= 400 ? 'blocked' : 'OK',
        exactError: hit && hit.status >= 400 ? hit.body.slice(0, 220) : '—',
      })
    );
    if (hit && hit.status >= 400) return { accepted: false };

    await page.goto(`${BASE}/customer/sales-orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    const draftTab = page.locator('button:has-text("Awaiting confirmation"), button:has-text("DRAFT")').first();
    if ((await draftTab.count()) > 0) await draftTab.click();
    await page.waitForTimeout(1000);
    const body = await page.locator('body').innerText();
    const hasDraft = /DRAFT|Awaiting confirmation/i.test(body) && /SO\d+/i.test(body);
    rows.push(
      row({
        step: 'DRAFT under Awaiting confirmation',
        screen: '/customer/sales-orders',
        role: roleCust,
        result: hasDraft ? 'OK' : 'blocked',
        exactError: hasDraft ? '—' : 'No DRAFT SO visible',
        neededFirst: 'Portal accept creates DRAFT',
      })
    );
    return { accepted: !(hit && hit.status >= 400), hasDraft };
  });

  if (!acceptPhase.accepted) return { scenario: 'S2', rows, blocked: true, inquiryId };

  // --- Sales: Create Sales Order ---
  await withSession('demo.sales.mgr@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded' }).catch(() => null);
    await page.waitForTimeout(2000);
    try {
      await clickFirst(page, ['button:has-text("Create Sales Order")', 'button:has-text("Confirm Sales Order")'], 8000);
      await page.waitForTimeout(4000);
      const hit = [...apiLog].reverse().find((r) => /sales-order/i.test(r.url) && r.method === 'POST');
      rows.push(
        row({
          step: 'Create Sales Order',
          screen: hit?.url || 'UI',
          role: 'SALES_MANAGER',
          result: hit && hit.status >= 400 ? 'blocked' : 'OK',
          exactError: hit && hit.status >= 400 ? hit.body.slice(0, 220) : '—',
        })
      );
    } catch (e) {
      const token = await page.evaluate(() => localStorage.getItem('jwt_access_token'));
      const res = await fetch(`${BASE}/api/inquiries/${inquiryId}/sales-order`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: '{}',
      });
      const body = await res.text();
      rows.push(
        row({
          step: 'Create Sales Order',
          screen: `/api/inquiries/${inquiryId}/sales-order`,
          role: 'SALES_MANAGER',
          result: res.ok ? 'OK (API; UI missing)' : 'blocked',
          exactError: res.ok ? '—' : `${res.status} ${body.slice(0, 220)}`,
        })
      );
    }
  });

  // --- Customer: CONFIRMED ---
  await withSession('demo.vip.dm0@example.com', async (page) => {
    await page.goto(`${BASE}/customer/sales-orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    const confTab = page.locator('button:has-text("CONFIRMED"), button:has-text("Confirmed")').first();
    if ((await confTab.count()) > 0) await confTab.click();
    await page.waitForTimeout(1000);
    const body = await page.locator('body').innerText();
    const ok = /CONFIRMED/i.test(body) && /SO\d+/i.test(body);
    rows.push(
      row({
        step: 'CONFIRMED on customer page',
        screen: '/customer/sales-orders',
        role: roleCust,
        result: ok ? 'OK' : 'blocked',
        exactError: ok ? '—' : 'No CONFIRMED SO visible',
      })
    );
  });

  const confirmed = rows.some((r) => r.step === 'CONFIRMED on customer page' && r.result === 'OK');
  const hardBlocked = rows.some(
    (r) =>
      r.result === 'blocked' &&
      !['EmailOutbox after issue', 'Approve pricing', 'Pricing status after Price'].includes(r.step)
  );
  return { scenario: 'S2', rows, blocked: !confirmed || hardBlocked, inquiryId };
}

async function walkS3Quick() {
  /** @type {Row[]} */
  const rows = [];
  if (timeLeft() < 20 * 60 * 1000) {
    return {
      scenario: 'S3',
      blocked: true,
      rows: [row({ step: 'Timebox', screen: 'S3', role: '—', result: 'skipped', exactError: 'Insufficient time after S2' })],
    };
  }
  return withSession('demo.vip.dm0@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/inquiries`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('button:has-text("New Inquiry")', { timeout: 30000 });
    await clickFirst(page, ['button:has-text("New Inquiry")']);
    await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 });
    const inquiryId = page.url().split('/').pop();
    rows.push(row({ step: 'New VIP inquiry', screen: 'inquiries', role: 'CUSTOMER_USER', result: `OK ${inquiryId}` }));

    // Lines tab → Add Cable Line → search modal path
    await page.locator('button:has-text("Cables"), button:has-text("Lines")').first().click().catch(() => undefined);
    await page.waitForTimeout(800);
    try {
      await page.waitForSelector('button:has-text("Add Cable Line"), button:has-text("Add Line")', { timeout: 25000 });
      await clickFirst(page, ['button:has-text("Add Cable Line")', 'button:has-text("Add Line")', 'button:has-text("Add line")'], 8000);
      await page.waitForTimeout(1500);
      rows.push(row({ step: 'Open Add Line', screen: 'inquiry detail', role: 'CUSTOMER_USER', result: 'OK' }));
    } catch (e) {
      rows.push(
        row({
          step: 'Open Add Line',
          screen: 'inquiry detail',
          role: 'CUSTOMER_USER',
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
          neededFirst: 'Add Line control on VIP inquiry',
        })
      );
      return { scenario: 'S3', rows, blocked: true, inquiryId };
    }

    // CableSearchSelectModal → Build via Parameters → configurator → Send to TO
    try {
      await clickFirst(page, ['button:has-text("Build via Parameters")'], 8000);
      await page.waitForTimeout(2000);
      rows.push(row({ step: 'Open Build via Parameters', screen: 'cable search modal', role: 'CUSTOMER_USER', result: 'OK' }));
    } catch (e) {
      rows.push(
        row({
          step: 'Open Build via Parameters',
          screen: 'cable search modal',
          role: 'CUSTOMER_USER',
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
          neededFirst: 'Add Cable Line opens CableSearchSelectModal with Build via Parameters',
        })
      );
      return { scenario: 'S3', rows, blocked: true, inquiryId, apiLog };
    }

    await fillConfiguratorCustom(page);
    rows.push(row({ step: 'Fill custom MV parameters (size 2000)', screen: 'CableConfiguratorV2', role: 'CUSTOMER_USER', result: 'OK' }));

    const sendTo = page
      .locator('button:has-text("Send to Technical Office"), button:has-text("Request Technical Office Review")')
      .first();
    if ((await sendTo.count()) > 0 && (await sendTo.isVisible().catch(() => false))) {
      await sendTo.click();
      await page.waitForTimeout(1500);
      const submit = page.locator('button:has-text("Submit to Technical Office"), button:has-text("Submit")').first();
      if ((await submit.count()) > 0) {
        await submit.click().catch(() => undefined);
        await page.waitForTimeout(3000);
      }
      const tcrHit = [...apiLog].reverse().find((r) => /technical-office|tcr|custom-cable/i.test(r.url) && r.method === 'POST');
      rows.push(
        row({
          step: 'Send to Technical Office',
          screen: tcrHit?.url || 'SendToTechnicalOfficeDialog',
          role: 'CUSTOMER_USER',
          result: tcrHit && tcrHit.status >= 400 ? 'blocked' : tcrHit ? 'OK' : 'clicked',
          exactError: tcrHit && tcrHit.status >= 400 ? tcrHit.body.slice(0, 220) : '—',
        })
      );
      return { scenario: 'S3', rows, blocked: Boolean(tcrHit && tcrHit.status >= 400), inquiryId, apiLog };
    }

    rows.push(
      row({
        step: 'Send to Technical Office',
        screen: 'CableConfiguratorV2',
        role: 'CUSTOMER_USER',
        result: 'blocked',
        exactError: 'Send control not visible after Build via Parameters (need valid no-match construction)',
        neededFirst: 'Complete V2 parameter set with no Cable Master match',
      })
    );
    return { scenario: 'S3', rows, blocked: true, inquiryId, apiLog };
  });
}

async function walkS1Quick() {
  /** @type {Row[]} */
  const rows = [];
  if (timeLeft() < 15 * 60 * 1000) {
    return {
      scenario: 'S1',
      blocked: true,
      rows: [row({ step: 'Timebox', screen: 'S1', role: '—', result: 'skipped', exactError: 'Insufficient time after S2/S3' })],
    };
  }
  return withSession('demo.std.so1@example.com', async (page) => {
    await page.goto(`${BASE}/customer/inquiries`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForSelector('button:has-text("New Inquiry")', { timeout: 30000 });
    await clickFirst(page, ['button:has-text("New Inquiry")']);
    await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 });
    const inquiryId = page.url().split('/').pop();
    rows.push(row({ step: 'New Standard inquiry', screen: 'inquiries', role: 'CUSTOMER_USER', result: `OK ${inquiryId}` }));
    await page.locator('button:has-text("Cables"), button:has-text("Lines")').first().click().catch(() => undefined);
    await page.waitForTimeout(800);
    try {
      await page.waitForSelector('button:has-text("Add Cable Line"), button:has-text("Add Line")', { timeout: 25000 });
      await clickFirst(page, ['button:has-text("Add Cable Line")', 'button:has-text("Add Line")', 'button:has-text("Add line")'], 8000);
      rows.push(row({ step: 'Open Add Line', screen: 'inquiry', role: 'CUSTOMER_USER', result: 'OK' }));
    } catch (e) {
      rows.push(
        row({
          step: 'Open Add Line',
          screen: 'inquiry',
          role: 'CUSTOMER_USER',
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
          neededFirst: 'Add Line on Standard inquiry',
        })
      );
      return { scenario: 'S1', rows, blocked: true, inquiryId };
    }
    try {
      await clickFirst(page, ['button:has-text("Build via Parameters")'], 8000);
      rows.push(row({ step: 'Open Build via Parameters', screen: 'cable search modal', role: 'CUSTOMER_USER', result: 'OK' }));
    } catch (e) {
      rows.push(
        row({
          step: 'Open Build via Parameters',
          screen: 'cable search modal',
          role: 'CUSTOMER_USER',
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
        })
      );
      return { scenario: 'S1', rows, blocked: true, inquiryId };
    }
    await fillConfiguratorCustom(page);
    rows.push(row({ step: 'Fill custom MV parameters (size 2000)', screen: 'CableConfiguratorV2', role: 'CUSTOMER_USER', result: 'OK' }));
    const sendTo = page.locator('button:has-text("Send to Technical Office")').first();
    const sendVisible = (await sendTo.count()) > 0 && (await sendTo.isVisible().catch(() => false));
    if (sendVisible) {
      await sendTo.click();
      await page.waitForTimeout(1200);
      const submit = page.locator('button:has-text("Submit to Technical Office")').first();
      if ((await submit.count()) > 0) await submit.click().catch(() => undefined);
      await page.waitForTimeout(2500);
    }
    rows.push(
      row({
        step: 'Send to Technical Office entry',
        screen: 'CableConfiguratorV2',
        role: 'CUSTOMER_USER',
        result: sendVisible ? 'OK' : 'blocked',
        exactError: sendVisible ? '—' : 'Control not visible yet (need valid no-match construction in configurator)',
        neededFirst: 'CableConfiguratorV2 no-match → SendToTechnicalOfficeDialog',
      })
    );
    return { scenario: 'S1', rows, blocked: !sendVisible, inquiryId };
  });
}

async function main() {
  console.log('DM-0c start', { BASE, timeboxMin: TIMEBOX_MS / 60000 });
  const results = [];
  console.log('— S2 —');
  results.push(await walkS2());
  console.log('— S3 —');
  try {
    results.push(await walkS3Quick());
  } catch (e) {
    results.push({
      scenario: 'S3',
      blocked: true,
      rows: [row({ step: 'Walk crashed', screen: 'S3', role: '—', result: 'blocked', exactError: String(e) })],
    });
  }
  console.log('— S1 —');
  try {
    results.push(await walkS1Quick());
  } catch (e) {
    results.push({
      scenario: 'S1',
      blocked: true,
      rows: [row({ step: 'Walk crashed', screen: 'S1', role: '—', result: 'blocked', exactError: String(e) })],
    });
  }
  fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2), 'utf8');
  console.log('Wrote', OUT_JSON);
  for (const r of results) {
    console.log(`\n## ${r.scenario} blocked=${r.blocked}`);
    for (const x of r.rows || []) console.log(`- ${x.step}: ${x.result} | ${x.exactError}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
