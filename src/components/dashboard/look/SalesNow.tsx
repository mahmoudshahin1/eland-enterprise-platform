/** The Sales home's cards in the approved look: what needs someone, where the quotations are now, and the open ones per region. */
import React from 'react';
import type { SalesDashboard as SalesDashboardData, SalesWhereNow } from '../../../services/technicalOfficeDashboardApiService';
import { Badge, type BadgeTone } from '../../ui/Badge';
import { Card } from '../../ui/Card';
import { Picture, type PictureName } from '../../ui/Picture';
import type { AttentionTone } from '../DashboardShell';
import { ChartFrame, DEPARTMENT_COLORS, OTHER_COLOR, Ring, StackedBar, StageTiles } from '../DashboardCharts';
import { useSalesLinks } from '../SalesFigures';

const PICTURE: Record<SalesWhereNow, PictureName> = {
  DRAFT: 'edit',
  TECHNICAL_OFFICE: 'cable',
  PROCUREMENT: 'parcel',
  COSTING: 'calc',
  RETURNED: 'back',
  PRICED: 'send',
  REJECTED: 'x',
};

/** The groups that count as open, each in its department's colour. */
const OPEN_PARTS: Array<{ key: SalesWhereNow; label: string; color: string }> = [
  { key: 'TECHNICAL_OFFICE', label: 'Technical Office', color: DEPARTMENT_COLORS.technicalOffice },
  { key: 'PROCUREMENT', label: 'Procurement', color: DEPARTMENT_COLORS.procurement },
  { key: 'COSTING', label: 'Costing', color: DEPARTMENT_COLORS.costing },
  { key: 'RETURNED', label: 'Returned to Sales', color: DEPARTMENT_COLORS.sales },
  { key: 'DRAFT', label: 'Draft, not sent', color: OTHER_COLOR },
];

const TONE_WORD: Record<AttentionTone, string> = { critical: 'Critical', warning: 'Warning', info: 'For information' };
const badgeTone = (key: SalesWhereNow, tone: AttentionTone): BadgeTone => (key === 'RETURNED' ? 'returned' : tone === 'info' ? 'info' : 'near');

/** What needs someone now; each line opens the list it counts. */
export const SalesAttention: React.FC<{ d: SalesDashboardData }> = ({ d }) => {
  const { go } = useSalesLinks(d);
  return (
    <Card title="Needs attention" data-testid="needs-attention">
      {d.attention.length === 0 ? (
        <p className="text-[15px] text-muted">Nothing needs attention right now.</p>
      ) : (
        <ul className="divide-y divide-line">
          {d.attention.map((a) => (
            <li key={a.key}>
              <button type="button" className="group flex w-full items-center gap-3 py-2.5 text-start" onClick={() => go(a.key)} data-testid={`attention-${a.key}`}>
                <span className="sr-only">{TONE_WORD[a.tone]}: </span>
                <span className="order-last ml-auto shrink-0">
                  <Badge tone={badgeTone(a.key, a.tone)}>{a.count}</Badge>
                </span>
                <Picture name={PICTURE[a.key] ?? 'bell'} size={34} />
                <span className="min-w-0 break-words">
                  <span className="block text-[15px] font-semibold text-brand-500 group-hover:underline">{a.label}</span>
                  <span className="block text-[13px] text-muted">
                    <span className="sr-only">· </span>
                    {a.detail}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
};

/** Where the quotations are now: the open ones in a ring by who holds them, the priced and rejected ones under it. */
export const SalesWhereNowCard: React.FC<{ d: SalesDashboardData }> = ({ d }) => {
  const { go } = useSalesLinks(d);
  const open = OPEN_PARTS.filter((p) => p.key !== 'DRAFT').flatMap((p) => {
    const w = d.byWhereNow.find((x) => x.key === p.key);
    return w ? [{ key: w.key, label: w.label, value: w.count, color: p.color, onPick: () => go(w.key) }] : [];
  });
  // Drafts, priced and rejected are not with a department: one bar each under the ring and the tiles.
  const rest = d.byWhereNow.filter((w) => !open.some((p) => p.key === w.key));
  const share = (value: number) => (d.totals.open ? `${Math.round((100 * value) / d.totals.open)}% of the open work` : 'None open');
  return (
    <ChartFrame title="Where the quotations are now" rows={d.byWhereNow.map((w) => ({ label: w.label, value: w.count }))} testId="sales-where-now">
      <div className="grid grid-cols-1 items-center gap-5 lg:grid-cols-[184px_minmax(0,1fr)]">
        <div className="flex justify-center [&_ul]:hidden">
          <Ring parts={open} total={d.totals.open} caption="open quotations" />
        </div>
        <StageTiles stages={open.map((p) => ({ ...p, picture: PICTURE[p.key as SalesWhereNow], share: share(p.value), noChip: true }))} />
      </div>
      {rest.length > 0 && (
        <ul className="mt-4 grid gap-3 border-t border-line pt-3 md:grid-cols-3">
          {rest.map((w) => (
            <li key={w.key} className="flex items-center gap-2.5 rounded-field bg-brand-50 px-3 py-1.5 text-[15px]">
              <Picture name={PICTURE[w.key]} size={26} />
              <button type="button" className="eq-link min-w-0 flex-1 text-start" onClick={() => go(w.key)} aria-label={`${w.label}: ${w.count}${w.key === 'PRICED' && d.totals.pricedLate ? `, ${d.totals.pricedLate} late` : ''}. Show the list`}>
                {w.label}
              </button>
              {w.key === 'PRICED' && d.totals.pricedLate ? <Badge tone="late">{d.totals.pricedLate} late</Badge> : null}
              <b className="font-semibold tabular-nums text-ink">{w.count}</b>
            </li>
          ))}
        </ul>
      )}
    </ChartFrame>
  );
};

/** The open quotations of each region, and who holds them. */
export const SalesRegionsCard: React.FC<{ d: SalesDashboardData }> = ({ d }) => {
  const { go } = useSalesLinks(d);
  const regions = d.byRegion.filter((r) => r.region !== 'NONE' || r.open > 0);
  const largest = Math.max(1, ...regions.map((r) => r.open));
  return (
    <ChartFrame
      title="Open per region"
      rows={regions.map((r) => ({ label: r.label, value: OPEN_PARTS.map((p) => `${p.label} ${r.counts[p.key]}`).join(' · ') }))}
      valueHead="Open"
      testId="sales-by-region"
    >
      <ul className="divide-y divide-line">
        {regions.map((r) => (
          <li key={r.region} className="py-3.5 first:pt-0 last:pb-0" data-testid={`pilot-sales-region-${r.region}`}>
            <p className="mb-2 flex items-baseline justify-between gap-3 text-[15px]">
              <button type="button" className="min-w-0 break-words text-start text-[15px] font-semibold text-ink hover:underline" onClick={() => go('OPEN', r.region)}>
                {r.label}
              </button>{' '}
              <span className="shrink-0 text-muted">
                <b className="text-[18px] tabular-nums text-ink">{r.open}</b> open
              </span>
            </p>
            <StackedBar
              of={largest}
              parts={OPEN_PARTS.filter((p) => p.key !== 'DRAFT' || r.counts.DRAFT > 0).map((p) => ({
                key: p.key,
                label: p.label,
                value: r.counts[p.key],
                color: p.color,
                hint: `${r.label}, ${p.label}: ${r.counts[p.key]}`,
                onPick: () => go(p.key, r.region),
              }))}
            />
          </li>
        ))}
      </ul>
      <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 rounded-field bg-brand-50 px-3 py-2 text-[13px] text-muted">
        <span><b className="tabular-nums text-ink">{d.totals.open}</b> open in all</span>
        {OPEN_PARTS.filter((p) => p.key !== 'DRAFT').map((p) => (
          <span key={p.key}>
            <b className="tabular-nums text-ink">{regions.reduce((n, r) => n + r.counts[p.key], 0)}</b> {p.key === 'RETURNED' ? 'returned to Sales' : p.label}
          </span>
        ))}
      </p>
    </ChartFrame>
  );
};
