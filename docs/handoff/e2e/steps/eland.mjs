// Eland (VIP) customer pages still load. Read only: nothing is created.
import { Session } from '../harness.mjs';

// eland.cables is a demo customer persona (identityService demo seed), not one of the TEST_ACCOUNTS accounts:
// its password is DEMO_CUSTOMER_PASSWORD, or the app's development default when that is not set.
const ELAND_PASSWORD = process.env.DEMO_CUSTOMER_PASSWORD || 'Customer@2026!';

export async function elandView(ctx, report) {
  const s = new Session('eland.cables');
  await s.open('/login');
  await s.login('eland.cables', ELAND_PASSWORD);
  ctx.sessions.push(s);
  const landing = s.path();
  report.check('Eland: customer signs in and lands on the customer portal', /customer|portal/i.test(landing) || s.has(/Eland/i), landing);
  report.note(`Eland landing: ${landing} :: ${s.text(s.document.querySelector('main') || s.document.body).slice(0, 400)}`);
  const navs = s.all('a, button').map((b) => s.text(b)).filter((t) => t && t.length < 40);
  report.note(`Eland nav: ${[...new Set(navs)].slice(0, 30).join(' | ')}`);
  report.check('Eland: no Technical Office path on customer pages', !s.has(/Technical Office path|Send to Technical Office/));
  // Open each sidebar entry that looks like a page and make sure it renders without an app error.
  const entries = s.all('aside a, aside button, nav a, nav button').filter((b) => /Inquir|Quot|Order|Request|Dashboard|Home|Cable/i.test(s.text(b)) && s.text(b).length < 40);
  const seen = new Set();
  for (const e of entries.slice(0, 8)) {
    const label = s.text(e);
    if (seen.has(label) || !s.document.contains(e)) continue;
    seen.add(label);
    await s.click(e, { settle: 1500 });
    const errs = s.takeErrors ? s.takeErrors() : [];
    const body = s.text(s.document.querySelector('main') || s.document.body);
    report.check(`Eland: "${label}" page loads`, body.length > 50 && !/Something went wrong|Unexpected Application Error/i.test(body) && errs.length === 0, `${s.path()} ${errs.join(' ; ').slice(0, 200)}`);
  }
}

// Mirror of CUSTOMER_REQUEST_STAGE_LABEL (src/domain/customerRequestStage.ts); keep the two in step.
const STAGE_LABEL = {
  RECEIVED: 'Received',
  TECHNICAL_REVIEW: 'Technical review',
  COSTING: 'Costing',
  PREPARING_OFFER: 'Preparing your offer',
  OFFER_SENT: 'Offer sent',
};
const STAGES = Object.values(STAGE_LABEL);

/**
 * D3: on an Eland request the customer sees "Where your request is": the five stages by department only (no person,
 * no internal comment), the current one marked, and a draft shows none. Read only.
 * It reads the Eland customer's own requests: only r2Customer makes them (a draft inquiry, CU3, and a custom cable
 * request sent to the Technical Office, CU10), and resetFlow.mts removes every quotation before a run, so fresh.sh
 * runs this step after r2Customer (and r2VipInternal). Run alone, run r2Customer first.
 */
export async function elandStageTrack(ctx, report) {
  const s = new Session('eland.cables.stage');
  await s.open('/login');
  await s.login('eland.cables', ELAND_PASSWORD);
  ctx.sessions.push(s);
  const token = s.window.localStorage.getItem('jwt_access_token');
  const res = await s.window.fetch('/api/inquiries?pageSize=50', { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const list = res.ok ? (await res.json()).inquiries || [] : [];
  const staged = list.filter((i) => i.customerStage);
  const draft = list.find((i) => !i.customerStage);
  // Say why the list is empty: the server refused the read, or the Eland customer has no request in this database.
  if (!res.ok) report.note(`Eland D3: GET /api/inquiries answered HTTP ${res.status} for eland.cables`);
  else if (!list.length) report.note('Eland D3: the Eland customer has no request in this database; only r2Customer makes one (resetFlow.mts removed every quotation): run r2Customer before this step');
  report.note(`Eland D3 list: ${list.map((i) => `${i.inquiryNumber} ${i.status} ${i.customerStage || '(no stage)'}`).join(' | ').slice(0, 380)}`);
  report.check('Eland D3: the request list carries a stage for each sent request (customerStage)', staged.length > 0, `HTTP ${res.status}: ${list.length} requests, ${staged.length} with a stage`);
  // The draft inquiry r2Customer opened (CU3) is the customer's own, so it is in their list.
  const made = ctx.state.r2?.custInq;
  if (made?.id) {
    report.check(`Eland D3: the inquiry r2Customer opened (${made.number || made.id}) is in the customer's request list`, list.some((i) => i.id === made.id), `${list.length} requests`);
  } else report.note('Eland D3: no inquiry from r2Customer in the state file');
  for (const inq of staged.slice(0, 2)) {
    await s.go(`/customer/inquiries/${encodeURIComponent(inq.id)}`);
    const track = await s.waitFor(() => s.document.querySelector('[data-testid="customer-request-stage"]'), { what: `stage track ${inq.inquiryNumber}`, timeout: 20000 }).catch(() => null);
    const steps = track ? s.all('li', track).map((li) => s.text(li)) : [];
    const current = track ? s.all('li[aria-current="step"]', track).map((li) => s.text(li)) : [];
    report.check(`Eland D3: ${inq.inquiryNumber} shows "Where your request is" with the five stages in order`, Boolean(track) && JSON.stringify(steps) === JSON.stringify(STAGES), steps.join(' > '));
    // Once the offer is sent every step is done (none current); otherwise exactly one, the stage the server gives.
    const stageOk = inq.customerStage === 'OFFER_SENT'
      ? current.length === 0
      : current.length === 1 && current[0] === STAGE_LABEL[inq.customerStage];
    report.check(`Eland D3: ${inq.inquiryNumber} marks the stage the server gives (${inq.customerStage}): ${inq.customerStage === 'OFFER_SENT' ? 'none current, all done' : `"${STAGE_LABEL[inq.customerStage]}" current`}`, Boolean(track) && stageOk, `${current.join('|') || '(none current)'} :: ${track ? s.text(track.querySelector('[data-testid="customer-request-stage-line"]')) : ''}`);
    const line = track ? s.text(track.querySelector('[data-testid="customer-request-stage-line"]')) : '';
    report.check(`Eland D3: ${inq.inquiryNumber} names a department (or that the offer was sent), never a person or an internal comment`, /Sales|Technical Office|Costing|offer has been sent/.test(line) && !/engineer|assigned to|comment/i.test(line), line);
  }
  if (draft) {
    await s.go(`/customer/inquiries/${encodeURIComponent(draft.id)}`);
    await s.settle(2500);
    report.check(`Eland D3: a draft (${draft.inquiryNumber}) shows no stage track`, !s.document.querySelector('[data-testid="customer-request-stage"]'), s.path());
  } else report.note('Eland D3: no draft request to check');
}
