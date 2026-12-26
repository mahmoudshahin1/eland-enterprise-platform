/**
 * R13-15 on the screen (jsdom, mocked server): the four dashboards in the new look. Everything the older page shows is still there: the
 * test reads the older page with the "New design" switch off, presses every one of its buttons, and asks the same of the new page.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { readFileSync } from 'node:fs';
import { installDom, mount, skip, type TestUser } from '../domTestHarness';
import { EngineerHomePanel } from '../../home/EngineerHomePanel';
import { SalesTechnicalPathWorkspace } from '../../quotation-flow/SalesTechnicalPathWorkspace';
import { SharedBoxTracking } from '../../quotation-flow/SharedBoxTracking';
import { TechnicalOfficeManagerDashboard } from '../../quotation-flow/TechnicalOfficeManagerDashboard';
import { SalesDashboard } from '../SalesDashboard';
import { managerLegacyLink, salesFiltersFromSearch } from '../dashboardLinks';
import { PEOPLE, officeManager, server } from './lookTestData';

interface Screen {
  name: string;
  user: TestUser;
  element: React.ReactElement;
  url: string;
  scope: 'mine' | 'team';
  classic: string;
  look: string;
}
const SCREENS: Screen[] = [
  { name: 'Sales representative', user: PEOPLE.rep, element: <SalesDashboard />, url: '/internal', scope: 'mine', classic: 'sales-dashboard', look: 'sales-rep-look' },
  { name: 'Sales manager', user: PEOPLE.salesManager, element: <SalesDashboard />, url: '/internal', scope: 'team', classic: 'sales-dashboard', look: 'sales-manager-pilot' },
  { name: 'Technical Office manager', user: PEOPLE.manager, element: <TechnicalOfficeManagerDashboard />, url: '/internal/technical-office?tab=manager-dashboard', scope: 'team', classic: 'to-manager-dashboard', look: 'to-manager-pilot' },
  { name: 'Technical Office engineer', user: PEOPLE.engineer, element: <EngineerHomePanel />, url: '/internal', scope: 'mine', classic: 'to-box-counters', look: 'my-quotations' },
];
type Page = Awaited<ReturnType<typeof mount>>;
const nameOf = (b: HTMLElement) => (b.getAttribute('aria-label') || b.textContent || '').replace(/\s+/g, ' ').trim();
const titles = (page: Page) => page.all('h3, th, dt').map((h) => (h.textContent || '').trim()).filter(Boolean);

describe('R13-15: the new look of the four dashboards, pressed in a real DOM', { skip }, () => {
  let env: ReturnType<typeof installDom> | null = null;
  let ui: Page | null = null;
  const close = async () => {
    await ui?.unmount();
    env?.restore();
    ui = null;
    env = null;
  };
  afterEach(close);

  async function start(s: Screen, newLook: boolean, figures = true) {
    env = installDom(s.user, server(s.scope, { newLook, figures }));
    ui = await mount(s.element, s.url);
    const page = ui;
    const last = newLook && figures && s.name === 'Technical Office manager' ? 'needs-you-now' : newLook ? s.look : s.classic;
    await page.waitFor(() => page.all(`[data-testid="${last}"]`).length === 1 && !page.text().includes('Loading…'), `the ${newLook ? 'new' : 'older'} page`);
    return page;
  }
  /** Presses every button of the page, each on a fresh page, and notes where each leads ('' when it stays). */
  async function pressAll(s: Screen, newLook: boolean): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    const count = (await start(s, newLook)).all('button').length;
    await close();
    for (let i = 0; i < count; i += 1) {
      const page = await start(s, newLook);
      const button = page.all('button')[i];
      assert.ok(button, `button ${i}`);
      const label = nameOf(button);
      const at = page.where.path + page.where.search;
      if (!(button as HTMLButtonElement).disabled) await page.click(button);
      const to = page.where.path + page.where.search;
      out.set(label, to === at ? '' : to);
      await close();
    }
    return out;
  }

  for (const s of SCREENS) {
    it(`${s.name}: every title, column and button of the older page is on the new one, and every button leads where it did`, async () => {
      const before = await start(s, false);
      const wanted = titles(before);
      await close();
      const after = await start(s, true);
      const have = new Set(titles(after));
      // The team's table is a list now (title "Sales reps"): every rep's line still gives the name and the open count.
      const listed = have.has('Sales reps') ? ['Sales rep', 'Open'] : [];
      for (const li of after.all('[data-testid="sales-reps"] li')) assert.match(li.textContent || '', /^\S.*\d+ open/, 'a rep with the open count');
      assert.deepEqual(wanted.filter((t) => !have.has(t) && !listed.includes(t)), [], 'no title or column is dropped');
      await close();
      const older = await pressAll(s, false);
      const newer = await pressAll(s, true);
      assert.ok(older.size > 5 && newer.size > older.size);
      const oldest = /Q26-0000\d · /;
      for (const [label, to] of older) {
        // The oldest quotation's button now carries its age as well.
        // A bar ("At Costing: 1. Show the list") is a part of the ring now, and its button is the name of the part.
        const part = /^([^:,]+): \d+\. Show the list$/.exec(label)?.[1];
        const match = newer.has(label) ? label : oldest.test(label) ? [...newer.keys()].find((k) => oldest.test(k)) : part && newer.has(part) ? part : undefined;
        assert.ok(match, `"${label}" is on the new page`);
        assert.equal(newer.get(match), to, `"${label}" leads where it did`);
      }
    });

    it(`${s.name}: Finished, Pending and Late each show a word, a picture and the server's count, and open their list`, async () => {
      for (const state of ['finished', 'pending', 'late']) {
        const page = await start(s, true);
        const card = page.byTestId(`state-card-${state}`);
        const words = { finished: 'Finished', pending: 'Pending', late: 'Late' }[state]!;
        assert.ok(card.classList.contains(`dl-${state}`), 'its own colour');
        assert.match(card.textContent || '', new RegExp(`${words}\\s*\\d+`));
        assert.equal(card.querySelectorAll('img').length, 1, 'a picture');
        await page.click(card);
        const q = new URLSearchParams(page.where.search);
        assert.equal(q.get('state'), state);
        const sales = s.name.startsWith('Sales');
        assert.equal(page.where.path, sales ? '/internal/quotations' : '/internal/technical-office');
        if (sales) assert.equal(q.get('scope'), s.scope === 'team' ? 'all' : null, 'the scope the card counted with');
        else assert.equal(q.get('view'), 'tracking');
        await close();
      }
      const page = await start(s, true);
      const icons = ['finished', 'pending', 'late'].map((x) => page.byTestId(`state-card-${x}`).querySelector('img')!.getAttribute('src'));
      assert.equal(new Set(icons).size, 3, 'three different pictures: they stay apart without colour');
    });

    it(`${s.name}: when the new counts cannot be read the cards show a dash and the page says so; the rest stays`, async () => {
      const page = await start(s, true, false).catch(async () => ui!);
      await page.waitFor(() => page.all('[data-testid="state-cards"]').length === 1, 'the cards');
      assert.equal(page.byTestId('state-count-late').textContent, '—');
      assert.ok(page.text().includes('Part of the dashboard could not be loaded'));
      assert.ok(page.all('button').length > 5);
    });
  }

  const officeScreen = SCREENS[2];
  it('Technical Office manager: left the office, needs you now, days, in and out, and the engineers today', async () => {
    const page = await start(officeScreen, true);
    assert.match(page.byTestId('left-the-office').textContent || '', /3 at Procurement now.*8 released to Costing this week.*2 returned to Sales this week/);
    assert.match(page.byTestId('needs-late').textContent || '', /Late \(6\).*5 d 3 h.*3\.6 of 3 working days.*Show all 6/);
    assert.match(page.byTestId('needs-close_to_limit').textContent || '', /4 d 20 h.*2\.9 of 3 working days/, 'an age past 4 days that is still on time says why');
    assert.match(page.byTestId('needs-nothing').textContent || '', /On hold over 3 days, Urgent/);
    assert.match(page.byTestId('day-late').textContent || '', /Late \(6\).*and 5 more/);
    assert.match(page.byTestId('part-out').textContent || '', /8.*5 to Costing · 1 to Procurement · 2 back to Sales/);
    const rows = page.all('[data-testid="engineer-today-row"]').map((r) => r.textContent);
    assert.deepEqual(rows, ['Omar Engineer · Local3122', 'Hana Engineer · Local0000']);
    assert.equal(page.byTestId('engineer-today-office').textContent, 'The office4122');
    for (const [id, state] of [['left-at_procurement', 'at_procurement'], ['left-released', 'released'], ['left-returned', 'returned']]) {
      const again = page.byTestId(id);
      await page.click(again);
      assert.equal(new URLSearchParams(page.where.search).get('state'), state);
      assert.equal(new URLSearchParams(page.where.search).get('period'), state === 'at_procurement' ? null : 'week');
    }
    assert.ok(!/draft|pipeline|target/i.test(page.byTestId('needs-you-now').textContent + page.byTestId('days-grid').textContent!), 'nothing of Sales alone');
  });

  it('Technical Office manager: Assign and Reassign open the same dialog as before and assign with the same request', async () => {
    const page = await start(officeScreen, true);
    await page.click(page.button('Assign', page.byTestId('needs-in_box')));
    await page.waitFor(() => page.all('select option').some((o) => o.textContent?.includes('Hana Engineer')), 'the engineers');
    const picker = page.all('select').find((x) => x.textContent?.includes('Hana Engineer')) as HTMLSelectElement;
    await page.change(picker, 'e2');
    const dialog = picker.closest('[role="dialog"]') as HTMLElement;
    await page.click(page.button(/^Assign/, dialog));
    await page.waitFor(() => env!.calls.some((c) => c.method === 'POST'), 'the request');
    const post = env!.calls.find((c) => c.method === 'POST')!;
    assert.match(post.url, /\/quotations\/inq-2\/actions$/);
    assert.equal((post.body as { action: string }).action, 'assign');
    assert.equal((post.body as { targetUserId: string }).targetUserId, 'e2');
    await page.waitFor(() => page.text().includes('Q26-00002 is assigned.'), 'the notice');
    assert.ok(page.button('Reassign', page.byTestId('needs-late')), 'work someone has reads Reassign');
  });

  // R13-16: jsdom lays nothing out, so this pins the structure the phone rules of pilot-tokens.css act on.
  it('Technical Office manager on a phone: every day stays on the chart in its own box, and the rows with a button stack', async () => {
    const page = await start(officeScreen, true);
    const box = page.byTestId('moves-days');
    assert.ok(box.classList.contains('dl-days'));
    assert.equal(box.children.length, officeManager.moves.days.length, 'no day is dropped');
    const rows = page.all('[data-testid="needs-you-now"] [data-testid="work-row"]');
    assert.ok(rows.length > 0);
    for (const row of rows) {
      assert.ok(row.classList.contains('dl-row-stack'));
      assert.ok(row.lastElementChild?.matches('button.dl-btn'), 'the button comes after the name and the facts');
      assert.ok(row.querySelector('.dl-age'));
    }
    const css = readFileSync('src/components/ui/pilot/pilot-tokens.css', 'utf8');
    const phone = css.slice(css.indexOf('@media (max-width: 639px)'));
    assert.match(phone, /\.dash-look \.dl-days \{ overflow-x: auto;/);
    assert.match(phone, /\.dash-look \.dl-row-stack \{ flex-direction: column;/);
    assert.match(phone, /\.dash-look \.dl-days > \* \{ flex: 1 0 2\.75rem; \}/, 'a day keeps a readable width');
    assert.match(phone, /\.dash-look \.dl-row-stack > \.dl-btn \{[^}]*min-height: 40px;/, 'a finger can press Assign');
    assert.ok(!css.slice(0, css.indexOf('@media (max-width: 639px)')).includes('.dl-days'), 'a wide screen is as before');
  });

  it('Technical Office manager: the days box opens at the newest day, scrolls only itself, and a refresh leaves it where the reader put it', async () => {
    env = installDom(officeScreen.user, server(officeScreen.scope, { newLook: true }));
    // jsdom lays nothing out: give every element a width to scroll, and remember what is scrolled.
    const proto = (globalThis as unknown as { window: { HTMLElement: { prototype: object } } }).window.HTMLElement.prototype;
    const scrolled = new Map<HTMLElement, number>();
    Object.defineProperty(proto, 'scrollWidth', { configurable: true, get: () => 720 });
    Object.defineProperty(proto, 'scrollLeft', {
      configurable: true,
      get(this: HTMLElement) { return scrolled.get(this) ?? 0; },
      set(this: HTMLElement, v: number) { scrolled.set(this, v); },
    });
    ui = await mount(officeScreen.element, officeScreen.url);
    const page = ui;
    await page.waitFor(() => page.all('[data-testid="moves-days"]').length === 1 && !page.text().includes('Loading…'), 'the chart');
    const box = page.byTestId('moves-days');
    assert.equal(box.scrollLeft, 720, 'at the newest day');
    assert.deepEqual([...scrolled.keys()], [box], 'nothing else was scrolled');
    box.scrollLeft = 100;
    const reads = () => env!.calls.filter((c) => c.url.includes('manager-states')).length;
    const before = reads();
    await page.click(page.button('Refresh'));
    await page.waitFor(() => reads() > before && !page.text().includes('Loading…'), 'the refresh');
    assert.equal(page.byTestId('moves-days').scrollLeft, 100);
  });

  it('a row with no button (the engineer\'s own list) does not stack', async () => {
    const page = await start(SCREENS[3], true);
    assert.equal(page.all('[data-testid="work-row"]').length, 3);
    assert.equal(page.all('.dl-row-stack').length, 0);
    assert.equal(page.all('[data-testid="moves-days"]').length, 0);
  });

  it('Technical Office manager: the period asks the server for that period, and the finished card opens it', async () => {
    const page = await start(officeScreen, true);
    await page.click(page.button('This month'));
    assert.ok(env!.calls.some((c) => c.url.includes('manager-states?period=month')));
    await page.click(page.byTestId('state-card-finished'));
    assert.equal(new URLSearchParams(page.where.search).get('period'), 'month');
  });

  it('Technical Office engineer: my quotations oldest first, or by day', async () => {
    const page = await start(SCREENS[3], true);
    assert.deepEqual(page.all('[data-testid="work-row"] .dl-link').map((b) => b.textContent), ['Q26-00001 V1', 'Q26-00003 V1', 'Q26-00004 V1']);
    assert.match(page.byTestId('to-at-a-glance').textContent || '', /Q26-00001 · 5 d 3 h/);
    await page.click(page.button('By day'));
    assert.equal(page.all('[data-testid="work-row"]').length, 0);
    assert.match(page.byTestId('day-day3').textContent || '', /Q26-00003\s*4 d 20 h/);
    await page.click(page.button('Oldest first'));
    assert.equal(page.all('[data-testid="work-row"]').length, 3);
  });

  it('Tracking shows what a card counted, says so, asks the server for exactly that list, and Clear takes it off', async () => {
    env = installDom(PEOPLE.engineer, server('mine', { newLook: true }));
    ui = await mount(<SharedBoxTracking />, '/internal/technical-office?tab=quotations&view=tracking&state=finished&period=today');
    const page = ui;
    const lists = () => env!.calls.filter((c) => c.url.includes('/technical-office/quotations')).map((c) => new URL(c.url, 'http://localhost').searchParams);
    assert.match(page.byTestId('tracking-state-filter').textContent || '', /Showing: Finished today \(0\)/);
    assert.deepEqual([lists().at(-1)!.get('state'), lists().at(-1)!.get('period'), lists().at(-1)!.get('scope')], ['finished', 'today', 'all']);
    await page.click(page.button('Clear', page.byTestId('tracking-state-filter')));
    assert.equal(page.all('[data-testid="tracking-state-filter"]').length, 0);
    assert.deepEqual([lists().at(-1)!.get('state'), lists().at(-1)!.get('scope')], [null, 'tracking']);
    assert.ok(!page.where.search.includes('state='));
  });

  it("the manager's link to a counted list keeps its state on the Incoming page", () => {
    const to = managerLegacyLink('?tab=quotations&view=tracking&state=released&period=month')!;
    const q = new URLSearchParams(to.split('?')[1]);
    assert.deepEqual([q.get('state'), q.get('period'), q.get('view')], ['released', 'month', 'tracking']);
  });

  it('the Sales list opens on the state a card counted, names it, and Clear takes it off', async () => {
    env = installDom(PEOPLE.rep, (call) => (call.url.includes('/sales/quotations') ? { body: { page: 1, pageSize: 25, total: 0, rows: [] } } : undefined));
    const search = '?tab=technical_path&state=late';
    ui = await mount(<SalesTechnicalPathWorkspace onOpenQuotation={() => {}} initialFilters={salesFiltersFromSearch(search)} />, `/internal/quotations${search}`);
    const page = ui;
    const last = () => new URL(env!.calls.filter((c) => c.url.includes('/sales/quotations')).at(-1)!.url, 'http://localhost').searchParams;
    assert.match(page.byTestId('sales-link-filter').textContent || '', /Showing: Late/);
    assert.deepEqual([last().get('state'), last().get('scope')], ['late', 'mine']);
    assert.ok(page.where.search.includes('state=late'), 'a reload keeps it');
    await page.click(page.button('Clear', page.byTestId('sales-link-filter')));
    assert.equal(last().get('state'), null);
    assert.equal(page.all('[data-testid="sales-link-filter"]').length, 0);
  });

  it('the sample figures the tests use add up as the server promises', () => {
    assert.equal(officeManager.states.pending + officeManager.states.late, officeManager.withTheOffice);
  });
});
