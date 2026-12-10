/**
 * DM-0b: Playwright UI walks for S2 (VIP approved), S3 (VIP custom), S1 (Standard custom).
 * Auth bootstrap via /api/auth/login (token inject); workflow steps via UI clicks so the browser
 * builds request bodies. Stops at the first real blocker per scenario.
 *
 *   node scripts/demo/dm0bWalk.mjs
 *
 * Env: DM0B_BASE_URL (default http://127.0.0.1:3847), DM0B_PASSWORD (required; no fallback).
 */
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = process.env.DM0B_BASE_URL || 'http://127.0.0.1:3847';
const PASSWORD = (process.env.DM0B_PASSWORD || '').trim();
if (!PASSWORD) {
  throw new Error('DM0B_PASSWORD must be set (no hard-coded fallback).');
}
const OUT_JSON = path.join(process.env.TEMP || '/tmp', 'eland-dm0b-results.json');

/** @typedef {{ step: string, screen: string, role: string, result: string, exactError: string, neededFirst: string, url?: string, status?: number }} Row */

async function apiLogin(email) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: email, password: PASSWORD }),
  });
  const json = await res.json();
  if (!json.success || !json.accessToken) {
    throw new Error(`Login failed for ${email}: ${JSON.stringify(json).slice(0, 300)}`);
  }
  return json;
}

function captureApi(page, bag) {
  page.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('/api/')) return;
    const method = res.request().method();
    if (method === 'OPTIONS' || method === 'GET' && /\/api\/(notifications|auth\/me)/.test(url)) return;
    let body = '';
    try {
      body = (await res.text()).slice(0, 500);
    } catch {
      body = '';
    }
    bag.push({
      method,
      url: url.replace(BASE, ''),
      status: res.status(),
      body,
      at: new Date().toISOString(),
    });
  });
}

async function withSession(email, run) {
  const login = await apiLogin(email);
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await context.addInitScript(
    ({ token, refresh }) => {
      window.localStorage.setItem('jwt_access_token', token);
      window.localStorage.setItem('jwt_refresh_token', refresh || '');
      window.localStorage.setItem('jwt_remember', '1');
      window.localStorage.setItem('eland.customerTour.off', '1');
    },
    { token: login.accessToken, refresh: login.refreshToken }
  );
  const page = await context.newPage();
  const apiLog = [];
  captureApi(page, apiLog);
  try {
    return await run(page, apiLog, login);
  } finally {
    await browser.close();
  }
}

function row(partial) {
  return {
    step: '',
    screen: '',
    role: '',
    result: '',
    exactError: '—',
    neededFirst: '—',
    ...partial,
  };
}

async function clickFirst(page, selectors, timeout = 8000) {
  for (const sel of selectors) {
    const loc = page.locator(sel).first();
    if ((await loc.count()) > 0 && (await loc.isVisible().catch(() => false))) {
      await loc.click({ timeout });
      return sel;
    }
  }
  throw new Error(`No visible control among: ${selectors.join(' | ')}`);
}

async function walkS2VipApproved() {
  /** @type {Row[]} */
  const rows = [];
  const role = 'CUSTOMER_USER (demo.vip.dm0)';
  return withSession('demo.vip.dm0@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/inquiries`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('h1, button:has-text("New Inquiry")', { timeout: 30000 });
    rows.push(row({ step: 'Open customer inquiries', screen: '/customer/inquiries', role, result: 'OK' }));

    await clickFirst(page, ['button:has-text("New Inquiry")', 'button:has-text("New")']);
    await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 });
    const inquiryUrl = page.url();
    let inquiryId = inquiryUrl.split('/').pop();
    await page.waitForTimeout(2500);
    const createHit = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/api\/inquiries$/.test(r.url) && r.status < 400);
    let processCode = 'unknown';
    try {
      const parsed = JSON.parse(createHit?.body || '{}');
      processCode =
        parsed?.inquiry?.processCode ||
        parsed?.processCode ||
        parsed?.inquiry?.commercialMetadata?.inquiryProcessCode ||
        'check-body';
    } catch {
      /* ignore */
    }
    rows.push(
      row({
        step: 'New Inquiry (VIP customer screen)',
        screen: 'POST /api/inquiries via New Inquiry',
        role,
        result: createHit ? `OK id=${inquiryId}` : `navigated ${inquiryId}`,
        exactError: processCode === 'VIP_FAST_TRACK' ? '—' : `process=${processCode}`,
        neededFirst: processCode === 'VIP_FAST_TRACK' ? '—' : 'DEMO-VIP defaultInquiryProcessCode',
      })
    );

    // Confirm VIP process from inquiry GET (UI-created)
    try {
      const token = await page.evaluate(() => localStorage.getItem('jwt_access_token'));
      const inqRes = await fetch(`${BASE}/api/inquiries/${inquiryId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const inqJson = await inqRes.json();
      const meta = inqJson.commercialMetadata || inqJson.inquiry?.commercialMetadata || {};
      rows.push(
        row({
          step: 'VIP process on created inquiry',
          screen: `GET /api/inquiries/${inquiryId}`,
          role,
          result: meta.inquiryProcessCode === 'VIP_FAST_TRACK' ? 'OK' : 'blocked',
          exactError:
            meta.inquiryProcessCode === 'VIP_FAST_TRACK'
              ? `workflowChannel=${meta.workflowChannel || '—'}`
              : `process=${meta.inquiryProcessCode || 'null'}`,
          neededFirst: meta.inquiryProcessCode === 'VIP_FAST_TRACK' ? '—' : 'DEMO-VIP defaultInquiryProcessCode',
        })
      );
    } catch (e) {
      rows.push(
        row({
          step: 'VIP process on created inquiry',
          screen: 'GET inquiry',
          role,
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
          neededFirst: '—',
        })
      );
    }

    // Products → search 10009541 → Add to Inquiry
    await page.goto(`${BASE}/customer/products`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(1500);
    const search = page.getByPlaceholder('Search material no., description...');
    await search.fill('10009541');
    await page.waitForTimeout(1200);
    await page.waitForSelector('text=10009541', { timeout: 15000 });
    rows.push(row({ step: 'Open Products catalog + search 10009541', screen: '/customer/products', role, result: 'OK' }));

    let addOk = false;
    let addErr = '—';
    try {
      const rowLoc = page.locator('tr', { hasText: '10009541' }).first();
      const addBtn = rowLoc.locator('button:has-text("Add to Inquiry")');
      if ((await addBtn.count()) === 0) throw new Error('Add to Inquiry button missing on 10009541 row');
      await addBtn.click();
      await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 }).catch(() => null);
      await page.waitForTimeout(2000);
      const addHit = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/lines/.test(r.url));
      if (addHit && addHit.status >= 400) {
        addErr = `${addHit.status} ${addHit.body.slice(0, 240)}`;
      } else if (addHit || /\/customer\/inquiries\//.test(page.url())) {
        addOk = true;
          const navId = page.url().split('/').pop();
        if (navId && navId !== 'inquiries') {
          // Products "Add to Inquiry" creates a fresh inquiry — continue on that one.
          inquiryId = navId;
        }
      } else {
        addErr = 'No POST …/lines and still on products page';
      }
    } catch (e) {
      addErr = e instanceof Error ? e.message : String(e);
    }
    rows.push(
      row({
        step: 'Add catalog cable 10009541',
        screen: 'Products UI → POST …/lines',
        role,
        result: addOk ? `OK inquiry=${inquiryId}` : 'blocked',
        exactError: addOk ? '—' : addErr,
        neededFirst: addOk ? '—' : 'Product add control / inquiry context',
      })
    );
    if (!addOk) return { scenario: 'S2', rows, apiLog, blocked: true, inquiryId };

    // Inquiry detail (catalog line present)
    await page.goto(`${BASE}/customer/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForTimeout(2500);

    // Try Calculate (VIP path)
    let calcOk = false;
    let calcErr = '—';
    try {
      await clickFirst(page, ['button:has-text("Calculate")', 'button:has-text("Recalculate")']);
      await page.waitForTimeout(8000);
      const calcHit = [...apiLog].reverse().find(
        (r) =>
          r.method === 'POST' &&
          (/calculate-vip|\/calculate(\b|\/)|vip.*calculat/i.test(r.url) || /\/api\/inquiries\/[^/]+\/calculate/.test(r.url))
      );
      if (calcHit && calcHit.status >= 400) {
        calcErr = `${calcHit.status} ${calcHit.body.slice(0, 240)}`;
      } else if (calcHit) {
        calcOk = true;
        // inspect body for blocking
        if (/MISSING_PRICE|DRUM_CONFIGURATION|blockingReasons|QUOTATION_BLOCKED/i.test(calcHit.body)) {
          calcOk = false;
          calcErr = calcHit.body.slice(0, 240);
        }
      } else {
        // toast / on-page error
        const toast = await page.locator('.fixed.top-5, [role="alert"], text=/blocked|Missing price|drum/i').first().textContent({ timeout: 2000 }).catch(() => null);
        if (toast && /block|missing|drum|fail/i.test(toast)) {
          calcErr = toast.trim();
        } else {
          calcOk = true;
        }
      }
    } catch (e) {
      calcErr = e instanceof Error ? e.message : String(e);
    }
    rows.push(
      row({
        step: 'VIP Calculate',
        screen: 'Inquiry detail Calculate button',
        role,
        result: calcOk ? 'OK' : 'blocked',
        exactError: calcOk ? '—' : calcErr,
        neededFirst: calcOk ? '—' : 'Drum + prices / VIP calculate readiness',
      })
    );
    if (!calcOk) return { scenario: 'S2', rows, apiLog, blocked: true, inquiryId };

    // Approve button should be hidden until issued
    const approveVisible = await page.locator('button:has-text("Approve")').first().isVisible().catch(() => false);
    rows.push(
      row({
        step: 'Approve button visibility (pre-issue)',
        screen: 'Inquiry detail',
        role,
        result: approveVisible ? 'VISIBLE (unexpected)' : 'hidden (SA-1)',
        exactError: approveVisible ? 'Approve rendered before issue' : '—',
        neededFirst: '—',
      })
    );

    // Look for issue path (sales) — customer cannot issue; record that we need sales issue
    rows.push(
      row({
        step: 'Quotation issue (customer cannot)',
        screen: 'requires internal sales issue',
        role: 'SALES / COSTING',
        result: 'not attempted as customer',
        exactError: '—',
        neededFirst: 'Issue quotation as sales after pricing approval (COSTING_MANAGER)',
      })
    );

    return { scenario: 'S2', rows, apiLog, blocked: false, inquiryId, furthest: 'calculate' };
  });
}

async function walkS3VipCustom() {
  /** @type {Row[]} */
  const rows = [];
  const role = 'CUSTOMER_USER (demo.vip.dm0)';
  return withSession('demo.vip.dm0@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/inquiries`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('button:has-text("New Inquiry"), button:has-text("New")', { timeout: 30000 });
    await clickFirst(page, ['button:has-text("New Inquiry")', 'button:has-text("New")']);
    await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 });
    const inquiryId = page.url().split('/').pop();
    rows.push(row({ step: 'New Inquiry for custom path', screen: '/customer/inquiries', role, result: `OK ${inquiryId}` }));

    // Custom Cable Requests nav (customer portal)
    let customErr = '—';
    let customOk = false;
    try {
      await clickFirst(page, [
        'button:has-text("Custom Cable Requests")',
        'a:has-text("Custom Cable Requests")',
        'text=Custom Cable Requests',
      ]);
      await page.waitForTimeout(2000);
      if (!/custom/i.test(page.url())) {
        await page.goto(`${BASE}/customer/custom-cable-requests`, { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
        await page.waitForTimeout(1500);
      }
      const bodyText = await page.locator('body').innerText();
      if (/not found|404|unauthorized|forbidden|no application access/i.test(bodyText.slice(0, 500))) {
        customErr = bodyText.slice(0, 200);
      } else {
        customOk = true;
      }
    } catch (e) {
      customErr = e instanceof Error ? e.message : String(e);
    }
    rows.push(
      row({
        step: 'Open custom cable entry',
        screen: 'Inquiry / custom-cables',
        role,
        result: customOk ? 'OK' : 'blocked',
        exactError: customOk ? '—' : customErr,
        neededFirst: customOk ? '—' : 'Customer custom-cable UI entry',
      })
    );
    if (!customOk) return { scenario: 'S3', rows, apiLog, blocked: true, inquiryId };

    // List page has no create — custom requests start from an inquiry line.
    const createBtn = page.locator('button:has-text("New request"), button:has-text("New Request"), button:has-text("Create request")');
    if ((await createBtn.count()) === 0) {
      rows.push(
        row({
          step: 'Create custom cable request from list',
          screen: 'Custom Cable Requests',
          role,
          result: 'blocked',
          exactError: 'No create control on Custom Cable Requests (list/messages only)',
          neededFirst: 'Start custom from inquiry line (Technical Office request) — list page is tracking-only',
        })
      );
      // Try inquiry detail for a custom-request action
      await page.goto(`${BASE}/customer/inquiries/${inquiryId}`, { waitUntil: 'domcontentloaded' });
      await page.waitForTimeout(2000);
      try {
        await clickFirst(
          page,
          [
            'button:has-text("Request custom")',
            'button:has-text("Custom cable")',
            'button:has-text("Send to Technical Office")',
            'button:has-text("Technical Office")',
          ],
          5000
        );
        await page.waitForTimeout(2500);
        const hit = [...apiLog].reverse().find((r) => r.method === 'POST' && /custom|technical-office|cable-request/i.test(r.url));
        if (hit && hit.status >= 400) {
          rows.push(
            row({
              step: 'Start custom from inquiry',
              screen: hit.url,
              role,
              result: 'blocked',
              exactError: `${hit.status} ${hit.body.slice(0, 240)}`,
              neededFirst: 'Inquiry line + custom request payload',
            })
          );
          return { scenario: 'S3', rows, apiLog, blocked: true, inquiryId };
        }
        rows.push(
          row({
            step: 'Start custom from inquiry',
            screen: 'inquiry detail',
            role,
            result: hit ? 'OK' : 'clicked',
            exactError: '—',
          })
        );
      } catch (e) {
        rows.push(
          row({
            step: 'Start custom from inquiry',
            screen: 'inquiry detail',
            role,
            result: 'blocked',
            exactError: e instanceof Error ? e.message : String(e),
            neededFirst: 'UI control to open custom cable / TO request from VIP inquiry (with or without a line)',
          })
        );
        return { scenario: 'S3', rows, apiLog, blocked: true, inquiryId };
      }
    }

    return { scenario: 'S3', rows, apiLog, blocked: false, inquiryId };
  });
}

async function walkS1StandardCustom() {
  /** @type {Row[]} */
  const rows = [];
  const role = 'CUSTOMER_USER (demo.std.so1)';
  return withSession('demo.std.so1@example.com', async (page, apiLog) => {
    await page.goto(`${BASE}/customer/inquiries`, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('button:has-text("New Inquiry")', { timeout: 30000 });
    rows.push(row({ step: 'Open Standard inquiries', screen: '/customer/inquiries', role, result: 'OK' }));

    // Standard V2 path: try /customer/v2 or configurator if present; else New Inquiry then V2 workspace
    let v2Ok = false;
    let v2Err = '—';
    try {
      await page.goto(`${BASE}/customer/v2/inquiries`, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await page.waitForTimeout(1500);
      if (/login/i.test(page.url())) throw new Error('redirected to login');
      v2Ok = true;
    } catch (e) {
      v2Err = e instanceof Error ? e.message : String(e);
      // fallback: New Inquiry commercial then look for V2 tab
      await page.goto(`${BASE}/customer/inquiries`, { waitUntil: 'domcontentloaded' });
      await clickFirst(page, ['button:has-text("New Inquiry")']);
      await page.waitForURL(/\/customer\/inquiries\/[^/]+/, { timeout: 60000 });
      const inquiryId = page.url().split('/').pop();
      rows.push(
        row({
          step: 'V2 inquiries route',
          screen: '/customer/v2/inquiries',
          role,
          result: 'blocked',
          exactError: v2Err,
          neededFirst: 'V2 customer route or Standard V2 entry',
        })
      );
      rows.push(row({ step: 'Fallback New Inquiry', screen: `/customer/inquiries/${inquiryId}`, role, result: 'OK' }));

      // Try open V2 / configuration tab
      try {
        await clickFirst(page, ['button:has-text("Configuration")', 'button:has-text("V2")', 'a:has-text("Configurator")'], 5000);
        rows.push(row({ step: 'Open configuration / V2 tab', screen: 'inquiry detail', role, result: 'OK' }));
      } catch (err) {
        rows.push(
          row({
            step: 'Open configuration / V2 tab',
            screen: 'inquiry detail',
            role,
            result: 'blocked',
            exactError: err instanceof Error ? err.message : String(err),
            neededFirst: 'Standard custom requires V2 inquiry (POST /api/v2/inquiries), not commercial New Inquiry',
          })
        );
        return { scenario: 'S1', rows, apiLog, blocked: true, inquiryId };
      }
      return { scenario: 'S1', rows, apiLog, blocked: true, inquiryId };
    }

    rows.push(row({ step: 'V2 inquiries route', screen: '/customer/v2/inquiries', role, result: 'OK' }));
    try {
      await clickFirst(page, ['button:has-text("New")', 'button:has-text("New Inquiry")', 'button:has-text("Create")']);
      await page.waitForTimeout(3000);
      const hit = [...apiLog].reverse().find((r) => r.method === 'POST' && /\/api\/v2\/inquiries/.test(r.url));
      if (hit && hit.status >= 400) {
        rows.push(
          row({
            step: 'Create V2 inquiry',
            screen: hit.url,
            role,
            result: 'blocked',
            exactError: `${hit.status} ${hit.body.slice(0, 240)}`,
            neededFirst: 'V2 create permissions / Standard process',
          })
        );
        return { scenario: 'S1', rows, apiLog, blocked: true };
      }
      rows.push(row({ step: 'Create V2 inquiry', screen: 'V2 UI', role, result: hit ? 'OK' : 'clicked' }));
    } catch (e) {
      rows.push(
        row({
          step: 'Create V2 inquiry',
          screen: 'V2 UI',
          role,
          result: 'blocked',
          exactError: e instanceof Error ? e.message : String(e),
          neededFirst: 'New V2 inquiry control',
        })
      );
      return { scenario: 'S1', rows, apiLog, blocked: true };
    }

    return { scenario: 'S1', rows, apiLog, blocked: false };
  });
}

async function main() {
  const results = [];
  console.log('DM-0b Playwright walk start', { BASE });

  for (const [label, fn] of [
    ['S2 VIP approved', walkS2VipApproved],
    ['S3 VIP custom', walkS3VipCustom],
    ['S1 Standard custom', walkS1StandardCustom],
  ]) {
    console.log(`— ${label} —`);
    try {
      results.push(await fn());
    } catch (err) {
      results.push({
        scenario: label.slice(0, 2),
        blocked: true,
        rows: [
          row({
            step: 'Walk crashed',
            screen: label,
            role: '—',
            result: 'blocked',
            exactError: err instanceof Error ? err.message : String(err),
            neededFirst: 'Stable UI entry control',
          }),
        ],
        apiLog: [],
      });
      console.error(label, err);
    }
  }

  fs.writeFileSync(OUT_JSON, JSON.stringify(results, null, 2), 'utf8');
  console.log('Wrote', OUT_JSON);
  for (const r of results) {
    console.log(`\n## ${r.scenario} blocked=${r.blocked}`);
    for (const row of r.rows || []) {
      console.log(`- ${row.step}: ${row.result} | ${row.exactError}`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
