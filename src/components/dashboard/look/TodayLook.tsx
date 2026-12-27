/**
 * The manager's dashboard for one day (design t_today): the three figures, what needs attention, then three tabs: the work, the
 * engineers today and performance. The same figures as the week and the month, laid out for the day.
 */
import React, { useState } from 'react';
import { Check, ChevronDown, Clock, Inbox } from 'lucide-react';
import type { OfficeListKey } from '../../../domain/dashboardStates';
import { formatElapsed, workingDaysOfLimit } from '../../../domain/elapsedFormat';
import { OVERVIEW_PERIODS, type OverviewPeriod } from '../../../domain/technicalOfficeManagerOverview';
import type { DashboardWorkRow, OfficeManagerFigures } from '../../../services/dashboardStatesApiService';
import type { AttentionItem } from '../../../services/technicalOfficeDashboardApiService';
import { NavIcon } from '../../layout/navIcons';
import { Picture, type PictureName } from '../../ui/Picture';
import { ROW_MENU_ITEM, RowMenu } from '../../ui/RowMenu';
import { GROUP } from './OfficeWork';

/** "Thursday 24 December". */
export const todayWords = (now: Date) => now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Africa/Cairo' }).replace(',', '');

/** The period as one button that opens its choices, as the day's page draws it. */
export const PeriodMenu: React.FC<{ period: OverviewPeriod; onPeriod: (p: OverviewPeriod) => void }> = ({ period, onPeriod }) => (
  <RowMenu
    label="Period"
    testId="period-menu"
    textClassName="whitespace-nowrap"
    text={
      <>
        <Clock className="h-[18px] w-[18px]" aria-hidden /> {OVERVIEW_PERIODS.find((p) => p.value === period)?.label} <ChevronDown className="h-4 w-4" aria-hidden />
      </>
    }
  >
    {OVERVIEW_PERIODS.map((p) => (
      <button key={p.value} type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => onPeriod(p.value)}>
        {p.label}
      </button>
    ))}
  </RowMenu>
);

const ATTENTION_PICTURE: Record<string, PictureName> = {
  late: 'late', vipLate: 'late', near: 'near', waitingBox: 'box', vipUnassigned: 'user', cables: 'cable', procurement: 'parcel', sales: 'back',
};

export const DayAttention: React.FC<{ items: Array<AttentionItem & { onPick?: () => void }> }> = ({ items }) => (
  <section className="dl-panel p-5" aria-label="Needs attention" data-testid="needs-attention">
    <h3 className="dl-title mb-2">Needs attention</h3>
    {items.length === 0 && <p className="text-[15px] text-muted">Nothing needs attention right now.</p>}
    <ul className="divide-y divide-line">
      {items.map((a) => (
        <li key={a.key}>
          <button type="button" className="eq-attn" data-tone={a.tone} disabled={!a.onPick} onClick={a.onPick} data-testid={`attention-${a.key}`}>
            <Picture name={ATTENTION_PICTURE[a.key] ?? 'warn'} size={34} />
            <span className="min-w-0 flex-1">
              <span className="eq-attn-title">{a.label}</span>
              <span className="block text-[15px] text-muted">{a.detail}</span>
            </span>
            <span className="eq-chip tabular-nums" data-tone={a.tone === 'critical' ? 'late' : a.tone === 'warning' ? 'near' : a.key === 'sales' ? 'returned' : undefined}>
              {a.tone === 'warning' ? '● ' : ''}{a.count}
            </span>
          </button>
        </li>
      ))}
    </ul>
  </section>
);

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** "Needs you now" as a card for each group, in two columns. */
export const DayWork: React.FC<{
  groups: OfficeManagerFigures['needs'];
  onList: (list: OfficeListKey) => void;
  onOpen: (inquiryId: string) => void;
  onAssign: (row: DashboardWorkRow) => void;
}> = ({ groups, onList, onOpen, onAssign }) => {
  const some = groups.filter((g) => g.count > 0 && g.rows.length > 0);
  const none = groups.filter((g) => g.count === 0);
  const left = some.filter((g) => g.key === 'late' || g.key === 'in_box');
  const card = (g: OfficeManagerFigures['needs'][number]) => {
    const look = GROUP[g.key] ?? GROUP.in_box;
    return (
      <section key={g.key} aria-label={g.label} data-testid={`needs-${g.key}`} className="dl-panel eq-need p-5" data-tone={look.tone}>
        <div className="mb-3 flex items-center gap-3">
          <Picture name={look.picture} size={34} />
          <div>
            <button type="button" className="eq-need-title block" onClick={() => onList(g.key)}>
              {g.label} <span className="tabular-nums">({g.count})</span>
            </button>
            <p className="text-[15px] text-muted">{g.detail}</p>
            {g.count > g.rows.length && (
              <button type="button" className="eq-btn2 mt-1" onClick={() => onList(g.key)}>Show all {g.count}</button>
            )}
          </div>
        </div>
        <ul className="eq-rows grid-cols-1">
          {g.rows.map((row) => {
            const tone = look.tone === 'late' || look.tone === 'near' || look.tone === 'returned' ? look.tone : undefined;
            return (
              <li key={row.inquiryId} className="eq-row eq-mine dl-row-stack" data-tone={tone ?? 'info'} data-testid="work-row">
                {row.holderName ? (
                  <span className="grid h-9 w-9 flex-none place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500" aria-hidden>{initials(row.holderName)}</span>
                ) : (
                  <span className="eq-icotile" aria-hidden><Inbox className="h-[18px] w-[18px]" /></span>
                )}
                <div className="min-w-0 flex-1">
                  <button type="button" className="eq-row-no hover:underline" onClick={() => onOpen(row.inquiryId)} title={`${row.number} V${row.versionNo}: ${row.statusLabel}`}>
                    {row.number}{row.versionNo > 1 ? ` V${row.versionNo}` : ''}
                  </button>
                  <p className="break-words text-[15px] text-muted">{row.customerName} · {row.holderName ?? 'Nobody yet'}{row.urgent ? ' · Urgent' : ''}</p>
                </div>
                <span className="eq-chip tabular-nums" data-tone={tone ?? 'ok'} title={workingDaysOfLimit(row.workingDays, row.dueWorkingDays)}>
                  {tone === 'near' ? '● ' : ''}{formatElapsed(row.ageMs)}
                </span>
                <button type="button" className={`eq-btn2 ${row.holderUserId ? '' : '!border-transparent !bg-tint'}`} onClick={() => onAssign(row)} aria-label={`${row.holderUserId ? 'Reassign' : 'Assign'} ${row.number}`}>
                  <NavIcon name="user" className="h-[18px] w-[18px]" /> {row.holderUserId ? 'Reassign' : 'Assign'}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );
  };
  return (
    <div data-testid="needs-you-now">
      <h3 className="dl-title">Needs you now</h3>
      <p className="mb-3 text-[15px] text-muted">Each quotation is written once, in its first group</p>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <div className="min-w-0 space-y-5">{left.map(card)}</div>
        <div className="min-w-0 space-y-5">
          {some.filter((g) => !left.includes(g)).map(card)}
          {none.length > 0 && (
            <p className="flex items-center gap-3 rounded-panel bg-success-50 px-5 py-4 text-[15px] text-ink" data-testid="needs-nothing">
              <Check className="h-[18px] w-[18px] text-success-500" aria-hidden /> Nothing in: {none.map((g) => g.label).join(', ')}.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};

const TABS = [['work', 'The work'], ['engineers', 'Engineers today'], ['performance', 'Performance']] as const;

/** The three tabs; every panel stays in the page, the others hidden. */
export const DayTabs: React.FC<Record<(typeof TABS)[number][0], React.ReactNode>> = (panels) => {
  const [on, setOn] = useState<(typeof TABS)[number][0]>('work');
  return (
    <div className="space-y-5">
      <div className="eq-tabs flex gap-1 border-b border-line" role="tablist" aria-label="The day">
        {TABS.map(([id, label]) => (
          <button key={id} type="button" role="tab" aria-selected={on === id} className={on === id ? 'is-on' : ''} onClick={() => setOn(id)}>
            {label}
          </button>
        ))}
      </div>
      {TABS.map(([id]) => (
        <div key={id} role="tabpanel" hidden={on !== id} className="space-y-5">{panels[id]}</div>
      ))}
    </div>
  );
};
