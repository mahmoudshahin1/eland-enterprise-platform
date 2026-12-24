import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { engineerOverview, isOverviewPeriod, regionProgress, type HeldQuotation } from './technicalOfficeManagerOverview';
import { DAY_MS, type FinishedRound } from './technicalOfficeMetrics';
import { assignDueForView, assignDueOf, assignReceivedOf, isDoneView, salesListArgsForReceived, salesListArgsForView, vipRowMatchesDue, vipRowMatchesView, type AssignRow } from './technicalOfficeAssign';

function round(engineerId: string, inquiryId: string, finish: FinishedRound['finish'], days: number, late = days > 3): FinishedRound {
  const finishedAt = new Date('2026-12-16T10:00:00.000Z');
  return {
    inquiryId,
    quotationKey: inquiryId,
    versionNo: 1,
    sentAt: new Date(finishedAt.getTime() - days * DAY_MS),
    finishedAt,
    finish,
    engineerId,
    msToTake: 0,
    workingMs: days * DAY_MS,
    late,
    firstRound: true,
    cameBack: false,
  };
}

describe('Manager Dashboard: region progress', () => {
  it('splits received, open now and finished by region, with Export and Total sums and on-time share', () => {
    const p = regionProgress({
      arrivals: [{ region: 'LOCAL' }, { region: 'LOCAL' }, { region: 'EXPORT_EUROPE' }, { region: 'EXPORT_AFRICA' }],
      open: [
        { region: 'LOCAL', inBox: true },
        { region: 'LOCAL', inBox: false },
        { region: 'EXPORT_AFRICA', inBox: false },
      ],
      rounds: [
        { region: 'LOCAL', finish: 'release', late: false },
        { region: 'LOCAL', finish: 'return_to_sales', late: true },
        { region: 'EXPORT_EUROPE', finish: 'release', late: false },
        { region: 'EXPORT_AFRICA', finish: 'reject', late: true },
      ],
    });
    assert.deepEqual(
      p.rows.map((r) => r.label),
      ['Local', 'Export Europe', 'Export Africa']
    );
    const local = p.rows[0];
    assert.equal(local.received, 2);
    assert.equal(local.openNow, 2);
    assert.equal(local.inBox, 1);
    assert.equal(local.working, 1);
    assert.equal(local.finished, 2);
    assert.equal(local.released, 1);
    assert.equal(local.returned, 1);
    assert.equal(local.onTime, 1);
    assert.equal(local.onTimePct, 50);
    assert.equal(p.exportTotal.label, 'Export');
    assert.equal(p.exportTotal.received, 2);
    assert.equal(p.exportTotal.finished, 2);
    assert.equal(p.exportTotal.released, 1);
    assert.equal(p.exportTotal.rejected, 1);
    assert.equal(p.exportTotal.onTimePct, 50);
    assert.equal(p.exportTotal.openNow, 1);
    assert.equal(p.total.received, 4);
    assert.equal(p.total.finished, 4);
    assert.equal(p.total.onTimePct, 50);
  });

  it('adds a No region row only when something has none, and no finished work means no on-time share', () => {
    const empty = regionProgress({ arrivals: [], open: [], rounds: [] });
    assert.equal(empty.rows.length, 3);
    assert.equal(empty.total.onTimePct, null);
    const p = regionProgress({ arrivals: [{ region: null }], open: [], rounds: [] });
    assert.equal(p.rows.length, 4);
    assert.equal(p.rows[3].label, 'No region');
    assert.equal(p.rows[3].received, 1);
    assert.equal(p.exportTotal.received, 0);
    assert.equal(p.total.received, 1);
  });

  it('reads the period', () => {
    assert.equal(isOverviewPeriod('week'), true);
    assert.equal(isOverviewPeriod('month'), true);
    assert.equal(isOverviewPeriod('today'), true);
    assert.equal(isOverviewPeriod('year'), false);
  });
});

describe('Manager Dashboard: engineers', () => {
  const people = [
    { id: 'e1', name: 'Eslam', teamName: 'Local team', marketRegion: 'LOCAL' as const, isManager: false },
    { id: 'e2', name: 'Nouran', teamName: 'Europe team', marketRegion: 'EXPORT_EUROPE' as const, isManager: false },
    { id: 'm', name: 'Manager', teamName: null, marketRegion: null, isManager: true },
  ];
  const held: HeldQuotation[] = [
    { inquiryId: 'q1', number: 'QUO-1', versionNo: 1, holderUserId: 'e1', statusLabel: 'In progress', days: 1, late: false },
    { inquiryId: 'q2', number: 'QUO-2', versionNo: 2, holderUserId: 'e1', statusLabel: 'On hold', days: 3.5, late: true },
  ];
  const rounds = [round('e1', 'a', 'release', 1), round('e1', 'b', 'release', 2), round('e1', 'c', 'return_to_sales', 4), round('e2', 'd', 'reject', 0.5)];

  it('gives each engineer the work held now (oldest first), the done count, the average working days and the on-time share', () => {
    const o = engineerOverview({ people, rounds, held, vipOpenOf: (id) => (id === 'e2' ? 2 : 0) });
    const e1 = o.engineers.find((e) => e.id === 'e1')!;
    assert.deepEqual(
      e1.current.map((c) => c.number),
      ['QUO-2', 'QUO-1']
    );
    assert.equal(e1.open, 2);
    assert.equal(e1.late, 1);
    assert.equal(e1.finished, 3);
    assert.equal(e1.released, 2);
    assert.equal(e1.avgWorkingDays, 2.33);
    assert.equal(e1.onTimePct, 66.7);
    const e2 = o.engineers.find((e) => e.id === 'e2')!;
    assert.equal(e2.open, 2, 'VIP requests count as open work');
    assert.equal(e2.vipOpen, 2);
    assert.equal(e2.finished, 1);
    assert.equal(e2.avgWorkingDays, 0.5);
    assert.equal(e2.onTimePct, 100);
  });

  it('leaves out a manager with nothing held or finished, and sums the teams and the whole office', () => {
    const o = engineerOverview({ people, rounds, held, vipOpenOf: () => 0 });
    assert.equal(o.engineers.some((e) => e.id === 'm'), false);
    assert.equal(o.total.engineers, 2);
    assert.equal(o.total.finished, 4);
    assert.equal(o.total.open, 2);
    assert.equal(o.total.onTimePct, 75);
    assert.equal(o.total.avgWorkingDays, 1.88);
    const local = o.teams.find((t) => t.region === 'LOCAL')!;
    assert.equal(local.finished, 3);
    assert.equal(o.teams.find((t) => t.region === 'EXPORT_AFRICA')!.engineers, 0);
    assert.equal(o.teams.some((t) => t.label === 'No team'), false);
    const withManager = engineerOverview({ people, rounds: [...rounds, round('m', 'z', 'release', 1)], held, vipOpenOf: () => 0 });
    assert.equal(withManager.engineers.some((e) => e.id === 'm'), true);
    assert.equal(withManager.teams.find((t) => t.label === 'No team')!.finished, 1);
  });

  it('the whole office counts every round of the period, also one finished by someone not listed (an administrator, a deactivated engineer)', () => {
    const extra = [round('admin', 'x', 'release', 1), round('gone', 'y', 'reject', 5)];
    const o = engineerOverview({ people, rounds: [...rounds, ...extra], held, vipOpenOf: () => 0 });
    assert.equal(o.engineers.some((e) => e.id === 'admin' || e.id === 'gone'), false, 'they have no row of their own');
    assert.equal(o.total.finished, 6, 'the same as the regions Total over the same rounds');
    assert.equal(o.total.released, 3);
    assert.equal(o.total.engineers, 2, 'listed engineers');
    const regions = regionProgress({ arrivals: [], open: [], rounds: [...rounds, ...extra].map((r) => ({ region: 'LOCAL' as const, finish: r.finish, late: r.late })) });
    assert.equal(o.total.finished, regions.total.finished);
    assert.equal(o.total.onTimePct, regions.total.onTimePct);
    // The teams still count their own engineers' rounds only.
    assert.equal(o.teams.reduce((n, t) => n + t.finished, 0), 4);
  });
});

describe('Incoming list: due filter and released views', () => {
  it('adds late or close-to-the-limit on top of the status view', () => {
    assert.deepEqual(salesListArgsForView('in_progress', 'late'), { scope: 'all', status: 'IN_PROGRESS', lateOnly: true, nearOnly: false });
    assert.deepEqual(salesListArgsForView('unassigned', 'near_limit'), { scope: 'box', nearOnly: true });
    assert.deepEqual(salesListArgsForView('late', 'near_limit'), { scope: 'all', lateOnly: true, nearOnly: false });
    assert.deepEqual(salesListArgsForView('released_week'), { scope: 'done_since', status: 'RELEASED' });
    assert.equal(assignDueOf('late'), 'late');
    assert.equal(assignDueOf('soon'), null);
    assert.equal(isDoneView('released_month'), true);
    assert.equal(isDoneView('open'), false);
  });

  it('the finished views ignore Due, for Sales and VIP rows alike', () => {
    for (const view of ['done_today', 'released_week', 'released_month'] as const) {
      assert.equal(assignDueForView(view, 'late'), null, view);
      assert.equal(assignDueForView(view, 'near_limit'), null, view);
      assert.deepEqual(salesListArgsForView(view, 'late'), salesListArgsForView(view), `${view}: the Sales list is the same with or without Due`);
    }
    assert.equal(assignDueForView('in_progress', 'late'), 'late');
    assert.equal(assignDueForView('open', 'soon'), null);
    // A finished VIP row stays on a finished view whatever Due the link carried.
    const done = { status: 'done', timer: { tone: 'DONE', label: '' } } as AssignRow;
    assert.equal(vipRowMatchesView(done, 'released_week') && vipRowMatchesDue(done, assignDueForView('released_week', 'late')), true);
  });

  it('"Received today" is the Technical Office list of today\'s sends, done or not, or those still open', () => {
    assert.equal(assignReceivedOf('today'), 'today');
    assert.equal(assignReceivedOf('today_open'), 'today_open');
    assert.equal(assignReceivedOf('yesterday'), null);
    assert.deepEqual(salesListArgsForReceived('today'), { scope: 'received_today' });
    assert.deepEqual(salesListArgsForReceived('today_open'), { scope: 'received_today_open' });
  });

  it('matches VIP rows on their timer, and finished VIP rows on the released views', () => {
    const row = (status: AssignRow['status'], tone: AssignRow['timer']['tone']) => ({ status, timer: { tone, label: '' } }) as AssignRow;
    assert.equal(vipRowMatchesDue(row('in_progress', 'LATE'), 'late'), true);
    assert.equal(vipRowMatchesDue(row('in_progress', 'NEAR'), 'late'), false);
    assert.equal(vipRowMatchesDue(row('unassigned', 'NEAR'), 'near_limit'), true);
    assert.equal(vipRowMatchesDue(row('done', 'LATE'), 'late'), false);
    assert.equal(vipRowMatchesDue(row('done', 'DONE'), null), true);
    assert.equal(vipRowMatchesView(row('done', 'DONE'), 'released_week'), true);
    assert.equal(vipRowMatchesView(row('in_progress', 'ON_TIME'), 'released_month'), false);
  });
});
