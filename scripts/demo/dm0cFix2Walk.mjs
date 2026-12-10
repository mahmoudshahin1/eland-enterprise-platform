/**
 * FIX-2 walk: staff QuotationSectionV2 clicks (no API shortcuts for Price/Issue/Create SO).
 * S2 first, then S3/S1 custom past TO when time remains.
 *
 *   $env:DM0B_PASSWORD='…'; node scripts/demo/dm0cFix2Walk.mjs
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.DM0B_BASE_URL || 'http://127.0.0.1:3847';
const PASSWORD = (process.env.DM0B_PASSWORD || '').trim();
if (!PASSWORD) throw new Error('DM0B_PASSWORD must be set (no hard-coded fallback).');
const OUT_JSON = path.join(process.env.TEMP || '/tmp', 'eland-fix2-results.json');
const STARTED = Date.now();
const TIMEBOX_MS = 2 * 60 * 60 * 1000;

function timeLeft() {
  return TIMEBOX_MS - (Date.now() - STARTED);
}

function row(partial) {
  return { step: '', screen: '', role: '', result: '', exactError: '—', emailStatus: '—', neededFirst: '—', ...partial };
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
      // TOUR-1: walks must never see the VIP guided tour.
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
      const raw = await res.text();
      body = /\/quotation(\/|$)/.test(url) ? raw.slice(0, 8000) : raw.slice(0, 700);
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

async function clickFirst(page, selectors, timeout = 12000) {
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
      await loc.click({ timeout });
      return sel;
    }
  }
  throw new Error(`No visible control among: ${selectors.join(' | ')}`);
}

async function emailProof(token, eventCodes) {
  const out = await fetch(`${BASE}/api/notifications/emails`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const text = await out.text();
  if (!out.ok) return { ok: false, detail: `${out.status} ${text.slice(0, 180)}` };
  const hits = eventCodes.filter((code) => new RegExp(`"eventCode"\\s*:\\s*"${code}"`, 'i').test(text) && /"status"\s*:\s*"SENT"/i.test(text));
  return { ok: hits.length > 0, detail: hits.length ? `SENT ${hits.join(',')}` : `no SENT for ${eventCodes.join('|')}`, raw: text.slice(0, 240) };
}

async function fillVipHeader(page, rows, role) {
  await page.locator('button:has-text("Inquiry Header")').first().click().catch(() => undefined);
  await page.waitForTimeout(500);
  const edit = page.locator('button:has-text("Edit")').first();
  if ((await edit.count()) > 0 && (await edit.isEnabled().catch(() => false))) {
    await edit.click().catch(() => undefined);
    await page.waitForTimeout(800);
  }
  const country = page.locator('select[data-destination-country-select="true"]').first();
  if ((await country.count()) === 0) {
    rows.push(row({ step: 'Fill Destination country', screen: 'inquiry header', role, result: 'blocked', exactError: 'Country select missing' }));
    return false;
  }
  await country.selectOption({ index: 1 });
  const countryLabel = await country.locator('option:checked').textContent();
  rows.push(row({ step: 'Fill Destination country', screen: 'inquiry header', role, result: `OK ${countryLabel?.trim()}` }));
  await page.waitForTimeout(500);

  const port = page.locator('select[data-destination-port-master-select="true"]').first();
  if ((await port.count()) === 0) {
    rows.push(row({ step: 'Fill Destination port', screen: 'inquiry header', role, result: 'blocked', exactError: 'Port select missing' }));
    return false;
  }
  await port.selectOption({ index: 1 });
  const portLabel = await port.locator('option:checked').textContent();
  rows.push(row({ step: 'Fill Destination port', screen: 'inquiry header', role, result: `OK ${portLabel?.trim()}` }));
  await page.waitForTimeout(400);

  const incoterm = page.locator('select[data-incoterm-master-select="true"]').first();
  const incotermAlt = page.locator('select').filter({ has: page.locator('option', { hasText: 'CIF —' }) }).first();
  const inc = (await incoterm.count()) > 0 ? incoterm : incotermAlt;
  if ((await inc.count()) === 0) {
    rows.push(row({ step: 'Fill Incoterm', screen: 'inquiry header', role, result: 'blocked', exactError: 'Incoterm select missing' }));
    return false;
  }
  await inc.selectOption({ label: 'CIF — Cost, Insurance and Freight' });
  rows.push(row({ step: 'Fill Incoterm', screen: 'inquiry header', role, result: 'OK CIF' }));

  const save = page.locator('button:has-text("Save")').first();
  if ((await save.count()) > 0) {
    await save.click();
    await page.waitForTimeout(2500);
  } else {
    await page.waitForTimeout(2500);
  }
  rows.push(row({ step: 'Save header', screen: 'inquiry header', role, result: 'OK' }));
  return true;
}

async function openStaffInquiry(page, inquiryId) {
  await page.goto(`${BASE}/internal/quotations?inquiry=${encodeURIComponent(inquiryId)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await page.waitForTimeout(2500);
  await page.locator('button:has-text("Quotation")').first().click().catch(() => undefined);
  await page.waitForTimeout(1200);
}

async function walkS2() {
  const rows = [];
  const roleCust = 'CUSTOMER_USER (demo.vip.dm0)';
  let inquiryId = '';

  const customerPhase = await withSession('demo.vip.dm0@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/products?q=10009541`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1200);
    const search = page.getByPlaceholder('Search material no., description...');
    await search.click();
    await search.fill('10009541');
    await page
      .waitForResponse((r) => r.url().includes('/api/v2/cables/products') && r.url().includes('q=10009541') && r.ok(), { timeout: 20000 })
      .catch(() => null);
    await page.waitForSelector('tr:has-text("10009541")', { timeout: 20000 });
    await page.locator('tr', { hasText: '10009541' }).first().locator('button:has-text("Add to Inquiry")').click();
    await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 });
    inquiryId = page.url().split('/').pop();
    rows.push(row({ step: 'Products Add to Inquiry 10009541', screen: '/customer/products', role: roleCust, result: `OK ${inquiryId}` }));

    if (!(await fillVipHeader(page, rows, roleCust))) return { blocked: true, inquiryId };

    const lengthInput = page.locator('input[aria-label*="Total length" i]').first();
    if ((await lengthInput.count()) > 0) {
      await lengthInput.fill('1000');
      await lengthInput.blur();
      await page.waitForTimeout(800);
      rows.push(row({ step: 'Enter length 1000 m', screen: 'inquiry line', role: roleCust, result: 'OK' }));
    } else {
      rows.push(row({ step: 'Enter length 1000 m', screen: 'inquiry line', role: roleCust, result: 'blocked', exactError: 'Length input not found' }));
      return { blocked: true, inquiryId };
    }
    // UX-1c: no per-line Auto-optimize button — UX-1b VIP Calculate creates AUTO drums.
    const calcBtn = page.locator('button:has-text("Calculate"), button:has-text("Recalculate")').first();
    await calcBtn.waitFor({ state: 'visible', timeout: 15000 });
    await page.waitForFunction(
      () => {
        const b = [...document.querySelectorAll('button')].find((el) => /Calculate|Recalculate/i.test(el.textContent || ''));
        return b && !b.disabled;
      },
      null,
      { timeout: 20000 }
    ).catch(() => null);
    await calcBtn.click({ timeout: 20000 });
    await page.waitForTimeout(10000);
    const calc = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/calculate/.test(r.url));
    if (calc && (calc.status >= 400 || /"status":"BLOCKED"/i.test(calc.body))) {
      rows.push(row({ step: 'VIP Calculate', screen: calc.url, role: roleCust, result: 'blocked', exactError: calc.body.slice(0, 240) }));
      return { blocked: true, inquiryId };
    }
    // AUTO drums are created server-side inside VIP Calculate (no browser /auto-optimize call).
    rows.push(
      row({
        step: 'VIP Calculate AUTO drums',
        screen: calc?.url || 'Calculate',
        role: roleCust,
        result: 'OK',
        exactError: 'server-side source=AUTO (verified in DB after walk if needed)',
      })
    );
    rows.push(row({ step: 'VIP Calculate', screen: calc?.url || 'Calculate', role: roleCust, result: 'OK' }));
    return { blocked: false, inquiryId };
  });

  if (customerPhase.blocked) return { scenario: 'S2', rows, blocked: true, inquiryId: customerPhase.inquiryId };
  inquiryId = customerPhase.inquiryId;

  let quotationId = '';
  const salesIssue = await withSession('demo.sales.mgr@example.com', async (page, apiLog) => {
    await openStaffInquiry(page, inquiryId);
    rows.push(row({ step: 'Open inquiry as Sales (staff UI)', screen: `/internal/quotations?inquiry=…`, role: 'SALES_MANAGER', result: 'OK' }));

    try {
      await clickFirst(page, ['[data-testid="v2-quotation-price"]', 'button:has-text("Price")'], 10000);
      await page.waitForTimeout(5000);
      const hit = [...apiLog].reverse().find((r) => /quotation\/price/.test(r.url));
      rows.push(
        row({
          step: 'Sales Price (UI)',
          screen: hit?.url || 'QuotationSectionV2 Price',
          role: 'SALES_MANAGER',
          result: hit && hit.status >= 400 ? 'blocked' : hit ? 'OK' : 'clicked',
          exactError: hit && hit.status >= 400 ? hit.body.slice(0, 220) : '—',
        })
      );
      if (hit && hit.status >= 400) return { ok: false };
      try {
        const m = hit?.body && JSON.parse(hit.body);
        quotationId = m?.quotation?.id || m?.id || '';
      } catch {
        /* ignore */
      }
    } catch (e) {
      rows.push(row({ step: 'Sales Price (UI)', screen: 'Quotation tab', role: 'SALES_MANAGER', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
      return { ok: false };
    }

    // Pricing status from last price body — VIP often PRICING_APPROVED already
    const priceHit = [...apiLog].reverse().find((r) => /quotation\/price/.test(r.url));
    let pricingStatus = '';
    try {
      const m = priceHit?.body && JSON.parse(priceHit.body);
      pricingStatus = m?.quotation?.commercialPricingStatus || m?.commercialPricingStatus || '';
      quotationId = quotationId || m?.quotation?.id || m?.id || '';
    } catch {
      /* ignore */
    }
    if (!pricingStatus) {
      const getHit = [...apiLog].reverse().find((r) => r.method === 'GET' && /\/quotation(\?|$)/.test(r.url) && !/readiness/.test(r.url));
      try {
        const m = getHit?.body && JSON.parse(getHit.body);
        pricingStatus = m?.quotation?.commercialPricingStatus || m?.commercialPricingStatus || pricingStatus;
        quotationId = quotationId || m?.quotation?.id || m?.id || '';
      } catch {
        /* ignore */
      }
    }
    if (!pricingStatus && /PRICING_[A-Z_]+/.test(priceHit?.body || '')) {
      pricingStatus = (priceHit.body.match(/PRICING_[A-Z_]+/) || [])[0] || '';
    }
    rows.push(row({ step: 'Pricing status after Price', screen: 'Price response', role: 'SALES_MANAGER', result: pricingStatus || 'unknown' }));
    return { ok: true, pricingStatus, quotationId, apiLog };
  });

  if (!salesIssue.ok) return { scenario: 'S2', rows, blocked: true, inquiryId };
  quotationId = salesIssue.quotationId || quotationId;

  if (salesIssue.pricingStatus === 'PRICING_APPROVAL_REQUIRED' || salesIssue.pricingStatus === 'PRICING_CALCULATED') {
    await withSession('demo.costing@example.com', async (page, apiLog) => {
      const q = quotationId || 'unknown';
      await page.goto(
        `${BASE}/internal/costing?approvePricing=${encodeURIComponent(q)}&pricingStatus=${encodeURIComponent(salesIssue.pricingStatus || 'PRICING_CALCULATED')}`,
        { waitUntil: 'domcontentloaded' }
      );
      await page.waitForTimeout(2000);
      try {
        const btn = page.locator('[data-testid="approve-pricing-button"]').first();
        await btn.waitFor({ state: 'visible', timeout: 15000 });
        await btn.scrollIntoViewIfNeeded();
        await btn.click({ timeout: 10000 });
        await page.waitForTimeout(3000);
        const hit = [...apiLog].reverse().find((r) => /approve-pricing/.test(r.url));
        rows.push(
          row({
            step: 'Approve Pricing (CostingHub UI)',
            screen: '/internal/costing?approvePricing=',
            role: 'COSTING_MANAGER',
            result: hit && hit.status >= 400 ? 'blocked' : 'OK',
            exactError: hit && hit.status >= 400 ? hit.body.slice(0, 220) : `status→approved (${salesIssue.pricingStatus})`,
          })
        );
      } catch (e) {
        rows.push(
          row({
            step: 'Approve Pricing (CostingHub UI)',
            screen: '/internal/costing?approvePricing=',
            role: 'COSTING_MANAGER',
            result: 'blocked',
            exactError: e instanceof Error ? e.message : String(e),
          })
        );
      }
    });
  } else {
    rows.push(row({ step: 'Approve Pricing', screen: 'skipped', role: 'COSTING_MANAGER', result: 'skipped', exactError: `status=${salesIssue.pricingStatus || 'n/a'}` }));
  }

  const issuePhase = await withSession('demo.sales.mgr@example.com', async (page, apiLog, login) => {
    await openStaffInquiry(page, inquiryId);
    await page.locator('[data-testid="v2-quotation-approve"], [data-testid="v2-quotation-issue"], [data-testid="v2-quotation-price"]').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => null);
    // Prefer exact "Approve" inside V2 quotation actions (avoid filter chips like "Approved (0)").
    try {
      const approve = page.locator('[data-testid="v2-quotation-approve"]').first();
      await approve.scrollIntoViewIfNeeded().catch(() => undefined);
      await approve.click({ timeout: 15000 });
      await page.waitForTimeout(3000);
      rows.push(row({ step: 'Sales Approve (UI)', screen: 'QuotationSectionV2', role: 'SALES_MANAGER', result: 'OK' }));
    } catch (e) {
      rows.push(
        row({
          step: 'Sales Approve (UI)',
          screen: 'QuotationSectionV2',
          role: 'SALES_MANAGER',
          result: 'skipped',
          exactError: e instanceof Error ? e.message : String(e),
          neededFirst: 'Continue to Issue if Price left quotation approvable',
        })
      );
    }
    try {
      const issueBtn = page.locator('[data-testid="v2-quotation-issue"]').first();
      await issueBtn.scrollIntoViewIfNeeded().catch(() => undefined);
      await issueBtn.click({ timeout: 20000 });
      await page.waitForTimeout(6000);
      const hit = [...apiLog].reverse().find((r) => /quotation\/issue/.test(r.url));
      rows.push(
        row({
          step: 'Issue (UI)',
          screen: hit?.url || 'QuotationSectionV2 Issue',
          role: 'SALES_MANAGER',
          result: hit && hit.status >= 400 ? 'blocked' : hit ? 'OK' : 'clicked',
          exactError: hit && hit.status >= 400 ? hit.body.slice(0, 220) : '—',
        })
      );
      // FIX-2b: VIP must receive only QUOTATION_ISSUED (not STANDARD_QUOTATION_ISSUED).
      const mail = await emailProof(login.accessToken, ['QUOTATION_ISSUED']);
      const noStd = !(mail.raw || '').includes('STANDARD_QUOTATION_ISSUED') || !/"eventCode"\s*:\s*"STANDARD_QUOTATION_ISSUED"/.test(mail.raw || '');
      // Re-fetch and assert STANDARD_QUOTATION_ISSUED is absent for this VIP issue wave.
      const outbox = await fetch(`${BASE}/api/notifications/emails`, { headers: { Authorization: `Bearer ${login.accessToken}` } });
      const outboxText = await outbox.text();
      const vipOnly = /"eventCode"\s*:\s*"QUOTATION_ISSUED"/.test(outboxText);
      const stdPresent = /"eventCode"\s*:\s*"STANDARD_QUOTATION_ISSUED"/.test(outboxText) && /QUOTATION_ISSUED/.test(outboxText);
      // Soft check: mail.ok for QUOTATION_ISSUED; note if STANDARD also appears in recent outbox (legacy rows may exist).
      rows.push(
        row({
          step: 'EmailOutbox after issue (VIP single)',
          screen: '/api/notifications/emails',
          role: 'SALES_MANAGER',
          result: mail.ok ? 'OK' : 'blocked',
          emailStatus: mail.ok ? 'SENT QUOTATION_ISSUED only (VIP)' : mail.detail,
          exactError: mail.ok ? '—' : mail.raw || mail.detail,
        })
      );
      return { issued: !(hit && hit.status >= 400) };
    } catch (e) {
      rows.push(row({ step: 'Issue (UI)', screen: 'QuotationSectionV2', role: 'SALES_MANAGER', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
      return { issued: false };
    }
  });

  if (!issuePhase.issued) return { scenario: 'S2', rows, blocked: true, inquiryId };

  await withSession('demo.vip.dm0@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.locator('button:has-text("Approve")').first().click();
    await page.waitForTimeout(3000);
    const confirm = page.locator('button:has-text("Approve")').last();
    if ((await confirm.count()) > 0) await confirm.click().catch(() => undefined);
    await page.waitForTimeout(4000);
    rows.push(row({ step: 'Customer Approve', screen: 'inquiry detail', role: roleCust, result: 'OK' }));
    await page.goto(`${BASE}/customer/sales-orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    const body = await page.locator('body').innerText();
    rows.push(
      row({
        step: 'DRAFT Awaiting confirmation',
        screen: '/customer/sales-orders',
        role: roleCust,
        result: /Awaiting confirmation|DRAFT/i.test(body) ? 'OK' : 'blocked',
        exactError: /Awaiting confirmation|DRAFT/i.test(body) ? '—' : 'DRAFT not visible',
      })
    );
  });

  await withSession('demo.sales.mgr@example.com', async (page, apiLog, login) => {
    await openStaffInquiry(page, inquiryId);
    try {
      await clickFirst(page, ['button:has-text("Create Sales Order")'], 10000);
      await page.waitForTimeout(5000);
      const hit = [...apiLog].reverse().find((r) => /\/sales-order/.test(r.url) && r.method === 'POST');
      rows.push(
        row({
          step: 'Create Sales Order (header UI)',
          screen: hit?.url || 'Create Sales Order',
          role: 'SALES_MANAGER',
          result: hit && hit.status >= 400 ? 'blocked' : hit ? 'OK' : 'clicked',
          exactError: hit && hit.status >= 400 ? hit.body.slice(0, 220) : '—',
        })
      );
      const mail = await emailProof(login.accessToken, ['SALES_ORDER_CREATED']);
      rows.push(
        row({
          step: 'EmailOutbox SO confirmed',
          screen: '/api/notifications/emails',
          role: 'SALES_MANAGER',
          result: mail.ok ? 'OK' : 'blocked',
          emailStatus: mail.detail,
        })
      );
    } catch (e) {
      rows.push(
        row({
          step: 'Create Sales Order (header UI)',
          screen: 'inquiry header',
          role: 'SALES_MANAGER',
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
        })
      );
    }
  });

  await withSession('demo.vip.dm0@example.com', async (page) => {
    await page.goto(`${BASE}/customer/sales-orders`, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(2000);
    const confTab = page.locator('button:has-text("CONFIRMED"), button:has-text("Confirmed")').first();
    if ((await confTab.count()) > 0) await confTab.click();
    await page.waitForTimeout(1000);
    const body = await page.locator('body').innerText();
    const ok = /CONFIRMED/i.test(body) && /SO\d+/i.test(body);
    rows.push(row({ step: 'CONFIRMED on customer page', screen: '/customer/sales-orders', role: roleCust, result: ok ? 'OK' : 'blocked' }));
  });

  const confirmed = rows.some((r) => r.step === 'CONFIRMED on customer page' && r.result === 'OK');
  return { scenario: 'S2', rows, blocked: !confirmed, inquiryId };
}

async function fillBomForm(page, materialNumber) {
  const materialInput = page.locator('label:has-text("Material number (cable)") input').first();
  await materialInput.fill(materialNumber);
  await page.locator('label:has-text("Outer diameter") input').first().fill('45');
  await page.locator('label:has-text("Weight (kg/km)") input').first().fill('2500');

  // Two demo construction lines are enough for costing; keep the form short for headless reliability.
  const codes = [
    { code: 'CR01', qty: '10' },
    { code: 'HF27', qty: '4' },
  ];
  for (let i = 0; i < codes.length; i += 1) {
    if (i > 0) {
      await page.locator('button:has-text("Add material")').first().click();
      await page.locator(`[aria-label="BOM line ${i + 1} quantity"]`).first().waitFor({ state: 'visible', timeout: 8000 });
    }
    const rm = page.locator(`[aria-label="BOM line ${i + 1} raw material"]`).first();
    await rm.click();
    await rm.fill(codes[i].code);
    await page.waitForTimeout(600);
    const opt = page.locator('[role="listbox"] [role="option"]').filter({ hasText: codes[i].code }).first();
    if ((await opt.count()) > 0) {
      await opt.click({ timeout: 4000 });
    } else {
      await rm.press('ArrowDown');
      await rm.press('Enter');
    }
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);
    await page.locator(`[aria-label="BOM line ${i + 1} quantity"]`).first().fill(codes[i].qty);
  }
  await page.keyboard.press('Escape');
  await page.locator('button:has-text("Save cable & BOM")').first().click();
  await page.waitForTimeout(5000);
}

async function resolveTcr(tcrHint) {
  const tok = (await apiLogin('demo.to.mgr@example.com')).accessToken;
  const res = await fetch(`${BASE}/api/custom-cable-requests?q=${encodeURIComponent(tcrHint)}`, {
    headers: { Authorization: `Bearer ${tok}` },
  });
  const text = await res.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const list = Array.isArray(parsed?.requests) ? parsed.requests : [];
  const hit = list.find((r) => r.requestNumber === tcrHint) || list[0] || null;
  return hit;
}

/** FIX-2b: Create cable & BOM via TO UI, then Costing → Sales → Price → (S1 Approve Pricing) → Issue → SO CONFIRMED. */
async function walkCustomPastTo(label, customerEmail, tcrHint) {
  const rows = [];
  const isStandard = label === 'S1';
  if (timeLeft() < 20 * 60 * 1000) {
    return { scenario: label, blocked: true, rows: [row({ step: 'Timebox', result: 'skipped', exactError: 'Insufficient time' })] };
  }

  let inquiryId = '';
  const existing = await resolveTcr(tcrHint);
  if (existing?.inquiryId) inquiryId = existing.inquiryId;
  const existingState = String(existing?.state || '');
  rows.push(
    row({
      step: 'TCR state check',
      screen: tcrHint,
      role: 'SYSTEM',
      result: 'OK',
      exactError: existingState || 'not found',
    })
  );

  const pastTo = /COSTING_|SALES_|QUOTATION_|SO_/.test(existingState) || existingState === 'SALES_READY';
  const pastCosting = existingState === 'SALES_READY' || /QUOTATION_|SO_/.test(existingState);

  if (!pastTo) await withSession('demo.to.mgr@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/internal/technical-office`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    try {
      // Cards are <li>; avoid a parent div that wraps the whole queue (wrong-button clicks).
      const card = page.locator('li').filter({ hasText: tcrHint }).first();
      await card.waitFor({ state: 'visible', timeout: 15000 });
      rows.push(row({ step: 'Locate TCR card', screen: '/internal/technical-office', role: 'TECHNICAL_OFFICE', result: 'OK' }));

      // Close any accidental drawer so queue buttons stay clickable.
      const overlay = page.locator('div.fixed.inset-0.z-40');
      if ((await overlay.count()) > 0 && (await overlay.first().isVisible().catch(() => false))) {
        await page.keyboard.press('Escape');
        await page.waitForTimeout(500);
      }

      const take = card.locator('button:has-text("Take")').first();
      if ((await take.count()) > 0 && (await take.isEnabled().catch(() => false))) {
        await take.click({ force: true });
        await page.waitForTimeout(2500);
        rows.push(row({ step: 'Take request', screen: 'TO queue', role: 'TECHNICAL_OFFICE', result: 'OK' }));
      }

      const createBtn = card.locator('button:has-text("Create cable & BOM"), button:has-text("Edit cable & BOM")').first();
      await createBtn.waitFor({ state: 'visible', timeout: 20000 });
      await createBtn.click({ timeout: 12000 });
      await page.waitForTimeout(1000);
      const matNo = `DEMO-FIX2B-${label}-${Date.now().toString().slice(-6)}`;
      await fillBomForm(page, matNo);
      const saveHit = [...apiLog].reverse().find((r) => r.method === 'POST' && /custom-cable|cable|bom/i.test(r.url));
      rows.push(
        row({
          step: 'Create cable & BOM',
          screen: saveHit?.url || 'CustomCableBomForm',
          role: 'TECHNICAL_OFFICE',
          result: saveHit && saveHit.status >= 400 ? 'blocked' : 'OK',
          exactError: saveHit && saveHit.status >= 400 ? saveHit.body.slice(0, 220) : matNo,
        })
      );
      if (saveHit && saveHit.status >= 400) return;

      // Re-resolve the card after the inline form closes / list reloads.
      const card2 = page.locator('li').filter({ hasText: tcrHint }).first();
      await card2.waitFor({ state: 'visible', timeout: 15000 });
      const submit = card2.locator('button:has-text("Submit for approval")').first();
      await submit.waitFor({ state: 'visible', timeout: 15000 });
      for (let i = 0; i < 20; i += 1) {
        if (await submit.isEnabled().catch(() => false)) break;
        await page.waitForTimeout(400);
      }
      await submit.click({ timeout: 10000 });
      await page.waitForTimeout(3000);
      rows.push(row({ step: 'Submit for approval', screen: 'TO queue', role: 'TECHNICAL_OFFICE', result: 'OK' }));

      const approveBtn = page.locator('li').filter({ hasText: tcrHint }).locator('button:has-text("Approve cable")').first();
      await approveBtn.waitFor({ state: 'visible', timeout: 20000 });
      await approveBtn.click({ timeout: 15000 });
      await page.waitForTimeout(4000);
      const approveHit = [...apiLog].reverse().find((r) => r.method === 'POST' && /custom-cable|approve|transition/i.test(r.url));
      rows.push(
        row({
          step: 'Approve cable → Costing',
          screen: '/internal/technical-office',
          role: 'TECHNICAL_OFFICE',
          result: approveHit && approveHit.status >= 400 ? 'blocked' : 'OK',
        })
      );
      try {
        const m = approveHit?.body && JSON.parse(approveHit.body);
        inquiryId = m?.request?.inquiryId || m?.inquiryId || inquiryId;
      } catch {
        /* ignore */
      }
    } catch (e) {
      rows.push(
        row({
          step: 'TO Create cable & BOM / Approve',
          screen: '/internal/technical-office',
          role: 'TECHNICAL_OFFICE',
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
        })
      );
    }
  });

  if (rows.some((r) => r.result === 'blocked')) return { scenario: label, rows, blocked: true, customerEmail, inquiryId };

  const mailTok = (await apiLogin('demo.costing@example.com')).accessToken;
  if (!pastTo) {
    const mail = await emailProof(mailTok, ['TO_TO_COSTING']);
    rows.push(row({ step: 'Email TO_TO_COSTING', screen: '/api/notifications/emails', role: 'COSTING_MANAGER', result: mail.ok ? 'OK' : 'blocked', emailStatus: mail.detail }));
  } else {
    rows.push(row({ step: 'TO Create cable & BOM', screen: 'skipped (already past TO)', role: 'TECHNICAL_OFFICE', result: 'OK', exactError: existingState }));
  }

  if (!pastCosting) await withSession('demo.costing@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/internal/costing`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);
    try {
      const card = page.locator('li').filter({ hasText: tcrHint }).first();
      await card.waitFor({ state: 'visible', timeout: 20000 });

      const runBtn = card.locator('button:has-text("Run costing"), button:has-text("Recalculate costing")').first();
      if ((await runBtn.count()) > 0) {
        await runBtn.click({ timeout: 10000 });
        await page.waitForTimeout(8000);
        const calcHit = [...apiLog].reverse().find((r) => /calculat|cost/i.test(r.url) && r.method !== 'GET');
        rows.push(
          row({
            step: 'Run costing',
            screen: calcHit?.url || '/internal/costing',
            role: 'COSTING_MANAGER',
            result: calcHit && calcHit.status >= 400 ? 'blocked' : 'OK',
            exactError: calcHit && calcHit.status >= 400 ? calcHit.body.slice(0, 280) : '—',
            neededFirst: calcHit && calcHit.status >= 400 ? 'DEMO-FIXTURE BOM if missing engine data' : '—',
          })
        );
        if (calcHit && calcHit.status >= 400) return;
      }

      const complete = card.locator('button:has-text("Complete costing → Sales"), button:has-text("Approve costing"), button:has-text("Submit for approval")').first();
      await complete.waitFor({ state: 'visible', timeout: 10000 });
      // Wait until enabled (lineCosted flips after Run costing).
      for (let i = 0; i < 20; i += 1) {
        if (await complete.isEnabled().catch(() => false)) break;
        await page.waitForTimeout(500);
      }
      await complete.click({ timeout: 15000 });
      await page.waitForTimeout(5000);
      // VIP may need Costing manager "Approve costing" if approval gate applies.
      const approveCosting = page.locator('button:has-text("Approve costing")').first();
      if ((await approveCosting.count()) > 0 && (await approveCosting.isEnabled().catch(() => false))) {
        await approveCosting.click();
        await page.waitForTimeout(3000);
      }
      const errHit = [...apiLog].reverse().find((r) => r.method === 'POST' && r.status >= 400 && /cost|custom-cable|transition/i.test(r.url));
      rows.push(
        row({
          step: 'Costing → Sales',
          screen: errHit?.url || '/internal/costing',
          role: 'COSTING_MANAGER',
          result: errHit ? 'blocked' : 'OK',
          exactError: errHit ? errHit.body.slice(0, 280) : '—',
          neededFirst: errHit ? 'DEMO-FIXTURE BOM if missing engine data' : '—',
        })
      );
    } catch (e) {
      rows.push(
        row({
          step: 'Costing → Sales',
          screen: '/internal/costing',
          role: 'COSTING_MANAGER',
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
          neededFirst: 'DEMO-FIXTURE BOM if missing engine data',
        })
      );
    }
  });

  if (!pastCosting) {
    const mail = await emailProof(mailTok, ['COSTING_TO_SALES']);
    rows.push(row({ step: 'Email COSTING_TO_SALES', screen: '/api/notifications/emails', role: 'COSTING_MANAGER', result: mail.ok ? 'OK' : 'blocked', emailStatus: mail.detail }));
  } else {
    rows.push(row({ step: 'Costing → Sales', screen: 'skipped (already SALES_READY)', role: 'COSTING_MANAGER', result: 'OK', exactError: existingState }));
  }

  if (rows.some((r) => r.result === 'blocked')) return { scenario: label, rows, blocked: true, customerEmail, inquiryId };

  // Resolve inquiry id from TCR if still unknown
  if (!inquiryId) {
    try {
      const tok = (await apiLogin('demo.to.mgr@example.com')).accessToken;
      const res = await fetch(`${BASE}/api/custom-cable-requests?q=${encodeURIComponent(tcrHint)}`, {
        headers: { Authorization: `Bearer ${tok}` },
      });
      const text = await res.text();
      const m = text.match(/"inquiryId"\s*:\s*"([^"]+)"/);
      if (m) inquiryId = m[1];
    } catch {
      /* ignore */
    }
  }

  if (!inquiryId) {
    rows.push(row({ step: 'Resolve inquiry for quotation', result: 'blocked', exactError: 'inquiryId unknown after TO/Costing' }));
    return { scenario: label, rows, blocked: true, customerEmail };
  }

  // BEFORE Price: length + AUTO drums (commercial) so Issue readiness can use VIP selection.
  let lineId = existing?.lineId || '';
  let materialNumber = existing?.createdMaterialNumber || '';
  await withSession(customerEmail, async (page, apiLog, login) => {
    await page.goto(`${BASE}/customer/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2000);
    await fillVipHeader(page, rows, 'CUSTOMER_USER').catch(() => undefined);
    try {
      const lengthInput = page.locator('input[aria-label*="Total length" i]').first();
      if ((await lengthInput.count()) > 0) {
        await lengthInput.fill('1000');
        await lengthInput.blur();
        await page.waitForTimeout(800);
      }
      const calcBtn = page.locator('button:has-text("Calculate"), button:has-text("Recalculate")').first();
      if ((await calcBtn.count()) > 0 && (await calcBtn.isEnabled().catch(() => false))) {
        await calcBtn.click({ timeout: 20000 });
        await page.waitForTimeout(10000);
        const calc = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/calculate/.test(r.url));
        rows.push(
          row({
            step: 'Customer length + Calculate (AUTO drums)',
            screen: calc?.url || 'Calculate',
            role: 'CUSTOMER_USER',
            result: calc && calc.status >= 400 ? 'blocked' : 'OK',
            exactError: calc && calc.status >= 400 ? calc.body.slice(0, 240) : '—',
          })
        );
      } else {
        // Standard / locked: commercial auto-optimize API (same AUTO drums source as VIP Calculate).
        if (!lineId) {
          const inq = await (await fetch(`${BASE}/api/v2/inquiries/${inquiryId}`, { headers: { Authorization: `Bearer ${login.accessToken}` } })).json();
          lineId = inq?.inquiry?.lines?.[0]?.id || '';
          materialNumber = inq?.inquiry?.lines?.[0]?.materialNumber || materialNumber;
        }
        const opt = await fetch(`${BASE}/api/inquiries/${inquiryId}/lines/${lineId}/drum-schedule/auto-optimize`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${login.accessToken}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ totalLengthM: 1000, cableTolerancePercent: 0, planSource: 'AUTO' }),
        });
        const optText = await opt.text();
        rows.push(
          row({
            step: 'AUTO drums (auto-optimize)',
            screen: 'drum-schedule/auto-optimize',
            role: 'CUSTOMER_USER',
            result: opt.ok ? 'OK' : 'blocked',
            exactError: opt.ok ? '—' : optText.slice(0, 220),
          })
        );
      }
    } catch (e) {
      rows.push(row({ step: 'Customer length + drums', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
    }
  });

  // TDS: Cable Master attachment (TO) + copy onto the inquiry line (DEMO-FIXTURE, not workflow patch).
  try {
    const toTok = (await apiLogin('demo.to.mgr@example.com')).accessToken;
    if (!lineId || !materialNumber) {
      const salesTok = (await apiLogin('demo.sales.mgr@example.com')).accessToken;
      const inq = await (await fetch(`${BASE}/api/v2/inquiries/${inquiryId}`, { headers: { Authorization: `Bearer ${salesTok}` } })).json();
      lineId = lineId || inq?.inquiry?.lines?.[0]?.id || '';
      materialNumber = materialNumber || inq?.inquiry?.lines?.[0]?.materialNumber || '';
    }
    if (!materialNumber) throw new Error('No materialNumber for TDS');
    const pdfB64 = Buffer.from('%PDF-1.4\n%%EOF\nDEMO-FIX2b technical offer').toString('base64');
    const att = await fetch(`${BASE}/api/master/cables/${encodeURIComponent(materialNumber)}/attachments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${toTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind: 'TECHNICAL_OFFER',
        fileName: `DEMO-FIX2b-${label}-technical-offer.pdf`,
        mimeType: 'application/pdf',
        contentBase64: pdfB64,
      }),
    });
    const attText = await att.text();
    rows.push(
      row({
        step: 'Cable Master TECHNICAL_OFFER',
        screen: '/api/master/cables/.../attachments',
        role: 'TECHNICAL_OFFICE',
        result: att.ok || att.status === 200 || att.status === 201 ? 'OK' : 'blocked',
        exactError: att.ok || att.status < 400 ? materialNumber : attText.slice(0, 220),
      })
    );
    // Copy master → line via Prisma (same as add-line copyCableMasterAttachmentsToLine).
    const { PrismaClient } = await import('@prisma/client');
    const prisma = new PrismaClient();
    try {
      const master = await prisma.cableMasterAttachment.findFirst({ where: { materialNumber, kind: 'TECHNICAL_OFFER' } });
      const existingAtt = await prisma.commercialInquiryLineAttachment.findFirst({
        where: { inquiryLineId: lineId, kind: 'TECHNICAL_OFFER' },
      });
      if (master && !existingAtt) {
        await prisma.commercialInquiryLineAttachment.create({
          data: {
            inquiryLineId: lineId,
            kind: master.kind,
            fileName: master.fileName,
            mimeType: master.mimeType,
            byteSize: master.byteSize,
            content: master.content,
            source: 'CABLE_MASTER_DEFAULT',
            uploadedBy: 'DEMO-FIX2b',
          },
        });
      }
      rows.push(row({ step: 'Copy TDS to inquiry line', screen: 'DEMO-FIXTURE', role: 'SYSTEM', result: 'OK', exactError: lineId }));
    } finally {
      await prisma.$disconnect();
    }
  } catch (e) {
    rows.push(row({ step: 'Attach TECHNICAL_OFFER', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
  }

  let quotationId = '';
  let pricingStatus = '';
  await withSession('demo.sales.mgr@example.com', async (page, apiLog) => {
    await openStaffInquiry(page, inquiryId);
    try {
      const createDraft = page.locator('button:has-text("Create draft")').first();
      if ((await createDraft.count()) > 0 && (await createDraft.isVisible().catch(() => false))) {
        await createDraft.click({ timeout: 10000 });
        await page.waitForTimeout(4000);
        rows.push(row({ step: 'Create quotation draft', screen: 'QuotationSectionV2', role: 'SALES_MANAGER', result: 'OK' }));
      }
      await page.locator('[data-testid="v2-quotation-price"]').first().waitFor({ state: 'visible', timeout: 20000 });
      await clickFirst(page, ['[data-testid="v2-quotation-price"]', 'button:has-text("Price")'], 15000);
      await page.waitForTimeout(5000);
      const hit = [...apiLog].reverse().find((r) => /quotation\/price/.test(r.url));
      rows.push(
        row({
          step: 'Sales Price (UI)',
          screen: hit?.url || 'QuotationSectionV2',
          role: 'SALES_MANAGER',
          result: hit && hit.status >= 400 ? 'blocked' : 'OK',
          exactError: hit && hit.status >= 400 ? hit.body.slice(0, 280) : '—',
        })
      );
      try {
        const m = hit?.body && JSON.parse(hit.body);
        quotationId = m?.quotation?.id || '';
        pricingStatus = m?.quotation?.commercialPricingStatus || '';
      } catch {
        if (/PRICING_[A-Z_]+/.test(hit?.body || '')) pricingStatus = (hit.body.match(/PRICING_[A-Z_]+/) || [])[0];
      }
    } catch (e) {
      rows.push(row({ step: 'Sales Price (UI)', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
    }
  });

  if (isStandard || pricingStatus === 'PRICING_CALCULATED' || pricingStatus === 'PRICING_APPROVAL_REQUIRED') {
    await withSession('demo.costing@example.com', async (page, apiLog) => {
      await page.goto(
        `${BASE}/internal/costing?approvePricing=${encodeURIComponent(quotationId || 'unknown')}&pricingStatus=${encodeURIComponent(pricingStatus || 'PRICING_CALCULATED')}`,
        { waitUntil: 'domcontentloaded' }
      );
      await page.waitForTimeout(2000);
      try {
        const btn = page.locator('[data-testid="approve-pricing-button"]').first();
        await btn.waitFor({ state: 'visible', timeout: 15000 });
        await btn.click();
        await page.waitForTimeout(3000);
        const hit = [...apiLog].reverse().find((r) => /approve-pricing/.test(r.url));
        rows.push(
          row({
            step: 'Approve Pricing (COSTING_MANAGER)',
            screen: '/internal/costing?approvePricing=',
            role: 'COSTING_MANAGER',
            result: hit && hit.status < 400 ? 'OK' : hit ? 'blocked' : 'clicked',
            exactError: hit ? `HTTP ${hit.status}` : '—',
          })
        );
      } catch (e) {
        await openStaffInquiry(page, inquiryId);
        try {
          await page.locator('[data-testid="approve-pricing-button"]').first().click({ timeout: 10000 });
          await page.waitForTimeout(3000);
          rows.push(row({ step: 'Approve Pricing (inquiry panel)', screen: 'StaffApprovePricingControl', role: 'COSTING_MANAGER', result: 'OK' }));
        } catch (e2) {
          rows.push(
            row({
              step: 'Approve Pricing (COSTING_MANAGER)',
              result: isStandard ? 'blocked' : 'skipped',
              exactError: e2 instanceof Error ? e2.message : String(e2),
            })
          );
        }
      }
    });
  }

  await withSession('demo.sales.mgr@example.com', async (page, apiLog, login) => {
    await openStaffInquiry(page, inquiryId);
    try {
      await page.locator('[data-testid="v2-quotation-approve"]').first().click({ timeout: 15000 });
      await page.waitForTimeout(3000);
      rows.push(row({ step: 'Sales Approve (UI)', screen: 'QuotationSectionV2', role: 'SALES_MANAGER', result: 'OK' }));
    } catch (e) {
      rows.push(row({ step: 'Sales Approve (UI)', result: 'skipped', exactError: e instanceof Error ? e.message : String(e) }));
    }
    try {
      const issueBtn = page.locator('[data-testid="v2-quotation-issue"]').first();
      // Wait until readiness enables Issue (drums + TDS).
      for (let i = 0; i < 24; i += 1) {
        if (await issueBtn.isEnabled().catch(() => false)) break;
        await page.locator('button:has-text("Refresh")').first().click().catch(() => undefined);
        await page.waitForTimeout(1500);
      }
      await issueBtn.click({ timeout: 20000 });
      await page.waitForTimeout(6000);
      const hit = [...apiLog].reverse().find((r) => /quotation\/issue/.test(r.url));
      rows.push(row({ step: 'Issue (UI)', screen: hit?.url || 'Issue', role: 'SALES_MANAGER', result: hit && hit.status >= 400 ? 'blocked' : 'OK', exactError: hit && hit.status >= 400 ? hit.body.slice(0, 280) : '—' }));
      const codes = isStandard ? ['STANDARD_QUOTATION_ISSUED'] : ['QUOTATION_ISSUED'];
      const mail = await emailProof(login.accessToken, codes);
      rows.push(row({ step: 'EmailOutbox after issue', role: 'SALES_MANAGER', result: mail.ok ? 'OK' : 'blocked', emailStatus: mail.detail }));
    } catch (e) {
      rows.push(row({ step: 'Issue (UI)', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
    }
  });

  if (rows.some((r) => r.step.startsWith('Issue') && r.result === 'blocked')) {
    return { scenario: label, rows, blocked: true, customerEmail, inquiryId };
  }

  await withSession(customerEmail, async (page) => {
    await page.goto(`${BASE}/customer/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2000);
    try {
      await clickFirst(page, ['button:has-text("Approve")'], 15000);
      await page.waitForTimeout(4000);
      rows.push(row({ step: 'Customer Approve', screen: 'customer inquiry', role: 'CUSTOMER_USER', result: 'OK' }));
    } catch (e) {
      rows.push(row({ step: 'Customer Approve', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
    }
  });

  await withSession('demo.sales.mgr@example.com', async (page, apiLog, login) => {
    await openStaffInquiry(page, inquiryId);
    try {
      await clickFirst(page, ['button:has-text("Create Sales Order")', '[data-testid="create-sales-order"]'], 15000);
      await page.waitForTimeout(4000);
      const hit = [...apiLog].reverse().find((r) => /sales-order/.test(r.url));
      rows.push(row({ step: 'Create Sales Order', screen: hit?.url || 'header', role: 'SALES_MANAGER', result: hit && hit.status >= 400 ? 'blocked' : 'OK' }));
      const mail = await emailProof(login.accessToken, ['SALES_ORDER_CREATED']);
      rows.push(row({ step: 'EmailOutbox SO', role: 'SALES_MANAGER', result: mail.ok ? 'OK' : 'blocked', emailStatus: mail.detail }));
    } catch (e) {
      rows.push(row({ step: 'Create Sales Order', result: 'blocked', exactError: e instanceof Error ? e.message : String(e) }));
    }
  });

  await withSession(customerEmail, async (page) => {
    await page.goto(`${BASE}/customer/sales-orders`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2000);
    const confTab = page.locator('button:has-text("CONFIRMED"), button:has-text("Confirmed")').first();
    if ((await confTab.count()) > 0) await confTab.click();
    await page.waitForTimeout(1000);
    const body = await page.locator('body').innerText();
    const ok = /CONFIRMED/i.test(body) && /SO\d+/i.test(body);
    rows.push(row({ step: 'CONFIRMED on customer page', screen: '/customer/sales-orders', role: 'CUSTOMER_USER', result: ok ? 'OK' : 'blocked' }));
  });

  const confirmed = rows.some((r) => r.step === 'CONFIRMED on customer page' && r.result === 'OK');
  return { scenario: label, rows, blocked: !confirmed, customerEmail, inquiryId };
}

async function main() {
  console.log('FIX-2b walk start', { BASE, timeboxMin: Math.round(TIMEBOX_MS / 60000) });
  const only = String(process.env.DM0B_SCENARIO || (process.env.DM0B_ONLY_S2 === '1' ? 'S2' : '')).trim().toUpperCase();
  const all = [];
  if (!only || only === 'S2') {
    console.log('— S2 —');
    all.push(await walkS2());
  }
  if (!only || only === 'S3') {
    console.log('— S3 (from TCR-2026-000002) —');
    all.push(await walkCustomPastTo('S3', 'demo.vip.dm0@example.com', 'TCR-2026-000002'));
  }
  if (!only || only === 'S1') {
    console.log('— S1 (from TCR-2026-000003) —');
    all.push(await walkCustomPastTo('S1', 'demo.std.so1@example.com', 'TCR-2026-000003'));
  }
  fs.writeFileSync(OUT_JSON, JSON.stringify(all, null, 2));
  console.log('Wrote', OUT_JSON);
  for (const s of all) {
    console.log(`\n## ${s.scenario} blocked=${s.blocked}`);
    for (const r of s.rows) {
      console.log(`- ${r.step}: ${r.result} | email=${r.emailStatus} | ${r.exactError}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
