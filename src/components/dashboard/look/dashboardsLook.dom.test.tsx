/**
 * R13-15 on the screen (jsdom, mocked server): the four dashboards in the new look. Everything the older page shows is still there: the
 * test reads the older page with the "New design" switch off, presses every one of its buttons, and asks the same of the new page.
 */
import { afterEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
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
  /** Presses every button of the page, each on a fresh page, and notes where each leads ('' when it stays). Two buttons may share a name. */
  async function pressAll(s: Screen, newLook: boolean): Promise<Map<string, Set<string>>> {
    const out = new Map<string, Set<string>>();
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
      out.set(label, (out.get(label) ?? new Set()).add(to === at ? '' : to));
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
      // A card of the new look is titled "In the box: 4"; one section has a shorter title.
      const RENAMED: Record<string, string> = { 'Regions: Sales quotations this week': 'By region this week' };
      const kept = (t: string) => have.has(t) || listed.includes(t) || have.has(RENAMED[t]) || [...have].some((n) => n.startsWith(`${t}: `) && /^\d+$/.test(n.slice(t.length + 2)));
      assert.deepEqual(wanted.filter((t) => !kept(t)), [], 'no title or column is dropped');
      await close();
      const older = await pressAll(s, false);
      const newer = await pressAll(s, true);
      assert.ok(older.size > 5 && newer.size > older.size);
      const oldest = /Q26-0000\d · /;
      for (const [label, targets] of older) for (const to of targets) {
        // The new look's engineers table has no team rows: a team's follow-up opens from the whole office's page
        // (dashboards.dom, "the whole office page opens a team").
        if (label === 'Local' && /follow=team/.test(to)) {
          assert.ok(newer.get('Whole office')?.has(to.replace(/follow=team.*$/, 'follow=office')), 'the way to the team follow-up');
          continue;
        }
        // The oldest quotation's button now carries its age as well.
        // A bar ("At Costing: 1. Show the list") is a part of the ring now, and its button is the name of the part.
        const part = /^([^:,]+): \d+\. Show the list$/.exec(label)?.[1];
        // "Critical: 1Mine late· ..." is now the line "Mine late ... 1" of Needs attention.
        const attention = /^(?:Critical|Warning|For information): (\d+)([^·]+)·/.exec(label);
        // A card's figure ("4") and "Open list" are now inside the card's one button ("In the box: 4", "Open list: In the box").
        const inCard = /^\d+$/.test(label) || label === 'Open list' ? /^Open list: / : null;
        const reaches = (k: string) => newer.get(k)!.has(to);
        const match = newer.has(label) && (!inCard || reaches(label))
          ? label
          : oldest.test(label)
            ? [...newer.keys()].find((k) => oldest.test(k))
            : part && newer.has(part)
              ? part
              : attention
                ? [...newer.keys()].find((k) => k.startsWith(attention[2]) && k.endsWith(attention[1]))
                : inCard
                  ? [...newer.keys()].find((k) => inCard.test(k) && reaches(k))
                  : undefined;
        assert.ok(match, `"${label}" is on the new page`);
        assert.ok(reaches(match), `"${label}" leads where it did (${to || 'stays'}; now ${[...newer.get(match)!].join(' | ')})`);
      }
    });

    it(`${s.name}: Finished, Pending and Late each show a word, a picture and the server's count, and open their list`, async () => {
      for (const state of ['finished', 'pending', 'late']) {
        const page = await start(s, true);
        const card = page.byTestId(`state-card-${state}`);
        const words = { finished: 'Finished', pending: 'Pending', late: 'Late' }[state]!;
        assert.ok(card.classList.contains(`dl-${state}`), 'its own colour');
        assert.match(card.textContent || '', new RegExp(`${words}\\s*\\d+`));
        assert.equal(card.querySelectorAll(s.name === 'Technical Office engineer' ? 'svg' : 'img').length, 1, 'a picture, or the engineer\'s line icon');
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
      // The engineer's cards carry line icons (as their design draws them), the others pictures.
      const icons = ['finished', 'pending', 'late'].map((x) => {
        const card = page.byTestId(`state-card-${x}`);
        return s.name === 'Technical Office engineer' ? card.querySelector('svg')!.innerHTML : card.querySelector('img')!.getAttribute('src');
      });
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
    assert.match(page.byTestId('day-late').textContent || '', /Late\s*6 quotations.*Show 5 more/);
    assert.match(page.byTestId('part-out').textContent || '', /8/);
    assert.match(page.byTestId('moves-where').textContent || '', /Where the 8 went.*To Costing5To Procurement1Back to Sales2/);
    const rows = page.all('[data-testid="engineer-today-row"]').map((r) => r.textContent);
    assert.deepEqual(rows, ['Omar EngineerLocal3122', 'Hana EngineerLocal0000']);
    assert.equal(page.byTestId('engineer-today-office').textContent, 'The office4122');
    for (const [id, state] of [['left-at_procurement', 'at_procurement'], ['left-released', 'released'], ['left-returned', 'returned']]) {
      const again = page.byTestId(id);
      await page.click(again);
      assert.equal(new URLSearchParams(page.where.search).get('state'), state);
      assert.equal(new URLSearchParams(page.where.search).get('period'), state === 'at_procurement' ? null : 'week');
    }
    assert.ok(!/draft|pipeline|target/i.test(page.byTestId('needs-you-now').textContent + page.byTestId('days-grid').textContent!), 'nothing of Sales alone');
  });

  it('Technical Office manager: Assign and Reassign open the window of Incoming and assign with the same request', async () => {
    const page = await start(officeScreen, true);
    await page.click(page.button('Assign', page.byTestId('needs-in_box')));
    await page.waitFor(() => Boolean(page.host.ownerDocument.querySelector('[data-testid="assign-engineer-choice"] input[value="e2"]')), 'the engineers');
    const choice = page.host.ownerDocument.querySelector('[data-testid="assign-engineer-choice"] input[value="e2"]') as HTMLInputElement;
    await page.click(choice);
    const dialog = choice.closest('[role="dialog"]') as HTMLElement;
    await page.click(dialog.querySelector('[data-testid="assign-confirm"]') as HTMLElement);
    await page.waitFor(() => env!.calls.some((c) => c.method === 'POST'), 'the request');
    const post = env!.calls.find((c) => c.method === 'POST')!;
    assert.match(post.url, /\/quotations\/inq-2\/actions$/);
    assert.equal((post.body as { action: string }).action, 'assign');
    assert.equal((post.body as { targetUserId: string }).targetUserId, 'e2');
    await page.waitFor(() => page.host.ownerDocument.body.textContent!.includes('Q26-00002 is assigned to Hana Engineer'), 'the notice');
    assert.ok(page.button('Reassign', page.byTestId('needs-late')), 'work someone has reads Reassign');
  });

  it('Technical Office manager on a phone: every working day has its line in the table, and each row keeps its button last', async () => {
    const page = await start(officeScreen, true);
    assert.equal(page.byTestId('moves-days').querySelectorAll('tbody tr').length, officeManager.moves.days.length, 'no day is dropped');
    const rows = page.all('[data-testid="needs-you-now"] [data-testid="work-row"]');
    assert.ok(rows.length > 0);
    for (const row of rows) {
      assert.ok(row.lastElementChild?.matches('button.dl-btn'), 'the button comes after the name and the facts');
      assert.ok(row.querySelector('.dl-age'));
    }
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
    assert.deepEqual(page.all('[data-testid="work-row"] .dl-link').map((b) => b.textContent), ['Q26-00001', 'Q26-00003', 'Q26-00004']);
    assert.match(page.byTestId('to-at-a-glance').textContent || '', /Q26-00001 · 5 d 3 h/);
    await page.click(page.button('By day'));
    assert.equal(page.all('[data-testid="work-row"]').length, 0);
    assert.match(page.byTestId('day-day3').textContent || '', /Q26-00003\s*4 d 20 h/);
    await page.click(page.button(/Oldest first/));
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
