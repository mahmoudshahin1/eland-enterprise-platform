/**
 * R3 buttons of the Technical Office manager's pages, pressed without a browser: each part is expanded
 * into its elements (function components called, a part with state read through its children) and
 * every button's own onClick is called, so each button is checked to do its step. The full pages are
 * pressed in a real DOM in managerPages.dom.test.tsx (when jsdom is available).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { ManagerCards, PeriodSwitch, RegionProgressPanel } from './ManagerDashboardParts';
import { ManagerEngineersPanel } from './ManagerEngineersPanel';
import { ManagerTodayPanel } from './ManagerTodayPanel';
import { IncomingControls, IncomingRowActions } from './IncomingParts';
import { ASSIGN_CARDS } from './AssignModel';
import { regionProgress, type EngineerOverviewRow, type TeamOverviewRow } from '../../domain/technicalOfficeManagerOverview';
import type { AssignRow, AssignSummary, TodayForecast } from '../../services/technicalOfficeDashboardApiService';
import type { ManagerDashboard } from '../../services/quotationFlowApiService';

interface Pressable {
  text: string;
  aria: string | null;
  props: Record<string, unknown>;
}

function textOf(node: React.ReactNode): string {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (React.isValidElement(node)) {
    const el = node as React.ReactElement<Record<string, unknown>>;
    if (typeof el.type === 'function') return textOf(expand(el));
    return textOf(el.props.children as React.ReactNode);
  }
  return '';
}

/** A function component's output, or (a part with state) its children. */
function expand(el: React.ReactElement<Record<string, unknown>>): React.ReactNode {
  try {
    return (el.type as (p: unknown) => React.ReactNode)(el.props);
  } catch {
    return el.props.children as React.ReactNode;
  }
}

/** Every button and select in the tree, in order. */
function controls(node: React.ReactNode, out: Pressable[] = []): Pressable[] {
  if (node == null || typeof node === 'boolean' || typeof node === 'string' || typeof node === 'number') return out;
  if (Array.isArray(node)) {
    for (const n of node) controls(n, out);
    return out;
  }
  if (!React.isValidElement(node)) return out;
  const el = node as React.ReactElement<Record<string, unknown>>;
  if (typeof el.type === 'function') return controls(expand(el), out);
  if ((el.type as unknown) === React.Fragment) return controls(el.props.children as React.ReactNode, out);
  if (el.type === 'button' || el.type === 'select') {
    out.push({ text: textOf(el.props.children as React.ReactNode).trim(), aria: (el.props['aria-label'] as string) ?? null, props: el.props });
  }
  return controls(el.props.children as React.ReactNode, out);
}

const press = (list: Pressable[], name: string | RegExp) => {
  const hit = list.find((b) => (typeof name === 'string' ? b.text === name : name.test(b.text) || name.test(b.aria || '')));
  assert.ok(hit, `a button "${String(name)}" among: ${list.map((b) => b.text || b.aria).join(' | ')}`);
  (hit!.props.onClick as () => void)();
};
/** Server HTML without React's text separators. */
const html = (el: React.ReactElement) => renderToString(el).replace(/<!-- -->/g, '');
const params = (link: string) => Object.fromEntries(new URL(link, 'http://x').searchParams);

const summary: AssignSummary = {
  generatedAt: '2026-12-17T08:00:00.000Z',
  cards: Object.fromEntries(ASSIGN_CARDS.map((c) => [c.view, { sales: 2, vip: 1, total: 3 }])) as AssignSummary['cards'],
  engineers: [],
};

describe('Dashboard buttons (R3)', () => {
  it('each of the eight cards opens Incoming on its view', () => {
    const opened: string[] = [];
    const list = controls(<ManagerCards summary={summary} onOpen={(l) => opened.push(l)} />);
    assert.equal(list.length, 8 * 2, 'the value and Show of each card');
    for (const b of list) (b.props.onClick as () => void)();
    const views = [...new Set(opened)].map((l) => {
      const p = params(l);
      return p.due ? `${p.view}+${p.due}` : p.view;
    });
    assert.deepEqual(views, ['unassigned', 'in_progress', 'on_hold', 'at_procurement', 'open+near_limit', 'open+late', 'done_today', 'released_week']);
    assert.ok(opened.every((l) => params(l).tab === 'incoming'));
    assert.match(html(<ManagerCards summary={summary} onOpen={() => undefined} />), /2 Sales · 1 VIP/);
  });

  it('the period switch picks today, this week or this month and marks the one on', () => {
    const picked: string[] = [];
    const list = controls(<PeriodSwitch value="week" onChange={(p) => picked.push(p)} />);
    assert.deepEqual(list.map((b) => [b.text, b.props['aria-pressed']]), [['Today', false], ['This week', true], ['This month', false]]);
    press(list, 'This month');
    press(list, 'This week');
    assert.deepEqual(picked, ['month', 'week']);
  });

  const progress = regionProgress({
    arrivals: [{ region: 'LOCAL' }],
    open: [
      { region: 'LOCAL', inBox: true },
      { region: 'EXPORT_EUROPE', inBox: false },
    ],
    rounds: [{ region: 'LOCAL', finish: 'release', late: false }],
  });

  it("a region's name and Local's \"not done\" open its open work; sums are not links", () => {
    const opened: string[] = [];
    const list = controls(<RegionProgressPanel regions={progress} period="month" onOpen={(l) => opened.push(l)} />);
    for (const region of ['Local', 'Export Europe', 'Export Africa']) press(list, region);
    assert.deepEqual(opened.map((l) => params(l).region), ['LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA']);
    assert.ok(opened.every((l) => params(l).source === 'SALES'), 'the table counts Sales quotations: it opens the Sales list');
    assert.ok(!list.some((b) => b.text === 'Export' || b.text === 'Total'));
    press(list, /not done/);
    assert.deepEqual(params(opened.at(-1)!), { tab: 'incoming', view: 'open', source: 'SALES', region: 'LOCAL' });
    assert.equal(list.filter((b) => /not done/.test(b.text)).length, 1, 'Export spans two regions: no list');
    const page = html(<RegionProgressPanel regions={progress} period="month" onOpen={() => undefined} />);
    assert.match(page, /Regions: Sales quotations this month/);
    assert.match(page, /Local and Export: finished this month/);
  });

  const row = (over: Partial<EngineerOverviewRow>): EngineerOverviewRow => ({
    id: 'e1',
    name: 'Omar Engineer',
    teamName: 'Local',
    marketRegion: 'LOCAL',
    isManager: false,
    finished: 4,
    released: 3,
    avgWorkingDays: 1.5,
    onTimePct: 75,
    open: 5,
    late: 1,
    vipOpen: 0,
    current: [],
    ...over,
  });
  const team: TeamOverviewRow = { region: 'LOCAL', label: 'Local', engineers: 1, open: 5, late: 1, finished: 4, released: 3, avgWorkingDays: 1.5, onTimePct: 75 };

  it("an engineer's, a team's and the whole office's name open their follow-up page; the open count and \"+N more\" open Incoming; a quotation opens itself", () => {
    const held = [1, 2, 3, 4].map((n) => ({ inquiryId: `inq-${n}`, number: `Q26-0000${n}`, versionNo: 1, holderUserId: 'e1', statusLabel: 'In progress', days: n, late: n === 4 }));
    const engineers: string[] = [];
    const follows: string[] = [];
    const quotations: string[] = [];
    const list = controls(
      <ManagerEngineersPanel
        engineers={[row({ current: held })]}
        teams={[team, { ...team, region: null, label: 'No team' }]}
        total={{ ...team, region: null, label: 'Whole office' }}
        period="week"
        onEngineer={(id) => engineers.push(id)}
        onFollow={(scope, id) => follows.push(`${scope}:${id}`)}
        onQuotation={(id) => quotations.push(id)}
      />
    );
    press(list, 'Omar Engineer');
    press(list, 'Local');
    press(list, 'Whole office');
    assert.deepEqual(follows, ['engineer:e1', 'team:LOCAL', 'office:null']);
    assert.ok(!list.some((b) => b.text === 'No team'), 'people with no team have no team page');
    press(list, /5 open: show the work of Omar Engineer/);
    press(list, '+1 more');
    assert.deepEqual(engineers, ['e1', 'e1'], 'the open count and +N more are their own click: Incoming');
    press(list, 'Q26-00002 V1');
    assert.deepEqual(quotations, ['inq-2']);
    assert.equal(list.filter((b) => /^Q26-/.test(b.text)).length, 3, 'three quotations shown, the rest behind +1 more');
    const page = html(
      <ManagerEngineersPanel engineers={[row({})]} teams={[team]} total={{ ...team, region: null, label: 'Whole office' }} period="week" onEngineer={() => undefined} onFollow={() => undefined} onQuotation={() => undefined} />
    );
    assert.match(page, /Engineers: work now and performance this week/);
    assert.match(page, /Whole office<\/button><span[^>]*> \(1 engineer\)/);
    assert.match(page, /75%/);
  });

  it('today: a ring opens its sends, "not done" the open ones, "finished today" the finished list; the forecast reads in words', () => {
    const today = {
      receivedToday: 4,
      workedOnToday: 3,
      finishedToday: 5,
      finishedOfReceivedToday: 2,
      receivedByRegion: { LOCAL: { new: 2, updates: 1, done: 1 }, EXPORT_EUROPE: { new: 1, updates: 0, done: 1 }, EXPORT_AFRICA: { new: 0, updates: 0, done: 0 } },
      newToday: 3,
      updatesToday: 1,
    } as unknown as ManagerDashboard;
    const forecast: TodayForecast = { workingDay: true, hoursElapsed: 3, hoursLeft: 5, pacePerHour: 0.5, receivedToday: 4, finishedOfReceivedToday: 2, projectedOfReceivedToday: 3, projectedFinishedToday: 6, projectedLeftOpen: 1 };
    const opened: string[] = [];
    const list = controls(<ManagerTodayPanel today={today} forecast={forecast} onOpen={(l) => opened.push(l)} />);
    const rings = list.filter((b) => b.props['data-testid'] === 'to-received-ring');
    assert.equal(rings.length, 4, 'Local, Export Europe, Export Africa and Total');
    for (const r of rings) (r.props.onClick as () => void)();
    assert.deepEqual(
      opened.map((l) => [params(l).region ?? 'all', params(l).received, params(l).source]),
      [
        ['LOCAL', 'today', 'SALES'],
        ['EXPORT_EUROPE', 'today', 'SALES'],
        ['EXPORT_AFRICA', 'today', 'SALES'],
        ['all', 'today', 'SALES'],
      ]
    );
    press(list, /^\d+ not done$/);
    assert.equal(params(opened.at(-1)!).received, 'today_open');
    press(list, /Finished today in all: 5/);
    assert.equal(params(opened.at(-1)!).view, 'done_today');
    const page = html(<ManagerTodayPanel today={today} forecast={forecast} onOpen={() => undefined} />);
    assert.match(page, /Received today: done and not done/);
    assert.match(page, /Forecast to 17:00/);
    assert.match(page, /about <strong>6<\/strong> will be finished today/);
    assert.match(page, /1 would still be open/);
  });

});

const assignRow = (over: Partial<AssignRow> = {}): AssignRow =>
  ({
    kind: 'SALES',
    key: 'k',
    number: 'Q26-00042',
    versionNo: 1,
    requestNumbers: [],
    requestIds: [],
    inquiryId: 'inq-1',
    customerName: 'C',
    projectName: null,
    cableCount: 1,
    cables: [],
    sentByName: null,
    sentAt: null,
    marketRegion: 'LOCAL',
    priority: 'NORMAL',
    status: 'unassigned',
    statusLabel: '',
    assigneeId: null,
    assigneeName: null,
    timer: { tone: 'ON_TIME', label: '' },
    attachmentCount: 0,
    lastActionAt: null,
    isUpdate: false,
    flow: { stage: 'TECHNICAL_OFFICE', toStatus: 'IN_BOX', holderUserId: null },
    assignableRequestIds: [],
    vipGroupKey: null,
    ...over,
  }) as AssignRow;

describe('Incoming buttons (R3)', () => {
  it('Open, Take, Assign and Delegate call their step with the row; only the allowed ones show', () => {
    const calls: string[] = [];
    const r = assignRow();
    const handlers = {
      onOpen: (x: AssignRow) => calls.push(`open:${x.key}`),
      onTake: (x: AssignRow) => calls.push(`take:${x.key}`),
      onAssign: (x: AssignRow) => calls.push(`assign:${x.key}`),
      onDelegate: (x: AssignRow) => calls.push(`delegate:${x.key}`),
    };
    const list = controls(<IncomingRowActions row={r} actions={['take', 'assign', 'delegate']} canOpen busy={false} {...handlers} />);
    // One button (Assign), then the "⋯" menu: Take, Open, Delegate. The menu's own button comes before its choices.
    const steps = list.filter((b) => b.aria !== 'More for Q26-00042');
    assert.deepEqual(steps.map((b) => b.aria), ['Assign Q26-00042', 'Take Q26-00042', 'Open Q26-00042', 'Delegate Q26-00042']);
    for (const b of steps) (b.props.onClick as () => void)();
    assert.deepEqual(calls, ['assign:k', 'take:k', 'open:k', 'delegate:k']);

    const few = controls(<IncomingRowActions row={assignRow({ assigneeId: 'e2' })} actions={['assign']} canOpen={false} busy={false} {...handlers} />);
    assert.deepEqual(few.map((b) => b.text), ['Reassign'], 'a held row is reassigned; no Open without a page');
    const busy = controls(<IncomingRowActions row={r} actions={['take']} canOpen busy {...handlers} />);
    assert.deepEqual([busy[0].text, busy[0].props.disabled], ['Taking…', true]);
  });

  it('Type, Status and Due set their filter', () => {
    const set: string[] = [];
    const list = controls(
      <IncomingControls source="" view="open" due="" onSource={(s) => set.push(`source:${s}`)} onView={(v) => set.push(`view:${v}`)} onDue={(d) => set.push(`due:${d}`)} />
    );
    assert.deepEqual(list.filter((b) => b.props.type).slice(0, 3).map((b) => [b.text, b.props['aria-pressed']]), [['All', true], ['Sales quotations', false], ['VIP requests', false]]);
    press(list, 'VIP requests');
    press(list, 'All');
    const [status, due] = list.filter((b) => !b.props.type);
    (status.props.onChange as (e: unknown) => void)({ target: { value: 'released_month' } });
    (due.props.onChange as (e: unknown) => void)({ target: { value: 'late' } });
    assert.deepEqual(set, ['source:VIP', 'source:', 'view:released_month', 'due:late']);
    const page = html(<IncomingControls source="" view="open" due="" onSource={() => undefined} onView={() => undefined} onDue={() => undefined} />);
    // The first choice of Status is all open work: it reads the field's name.
    assert.match(page, /<option value=""[^>]*>Status<\/option>/);
    (status.props.onChange as (e: unknown) => void)({ target: { value: '' } });
    assert.equal(set.at(-1), 'view:open');
    // Likewise Due: its first choice is any time.
    assert.match(page, /<option value=""[^>]*>Due<\/option>/);
    (due.props.onChange as (e: unknown) => void)({ target: { value: '' } });
    assert.equal(set.at(-1), 'due:');
    for (const label of ['In the box', 'Released this week', 'Released this month', 'Close to the limit', 'Late']) assert.match(page, new RegExp(`>${label}<`));
  });

  it('Due is off on the finished views (it shows Any time) and on "Received today"; Status is off on "Received today"', () => {
    const selects = (el: React.ReactElement) => controls(el).filter((b) => !b.props.type);
    const none = () => undefined;
    for (const view of ['done_today', 'released_week', 'released_month'] as const) {
      const [status, due] = selects(<IncomingControls source="" view={view} due="late" onSource={none} onView={none} onDue={none} />);
      assert.deepEqual([status.props.disabled, due.props.disabled, due.props.value], [false, true, ''], view);
    }
    const [status, due] = selects(<IncomingControls source="" view="open" due="late" onSource={none} onView={none} onDue={none} />);
    assert.deepEqual([status.props.disabled, due.props.disabled, due.props.value], [false, false, 'late']);
    const [rStatus, rDue] = selects(<IncomingControls source="" view="open" due="" received="today" onSource={none} onView={none} onDue={none} />);
    assert.deepEqual([rStatus.props.disabled, rDue.props.disabled], [true, true]);
  });
});
