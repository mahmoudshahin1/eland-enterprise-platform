import React, { useState } from 'react';
import type { UiPilotAccent } from '../../../domain/uiPilot';
import { PilotProvider } from './PilotProvider';
import { PageHeader } from './PageHeader';
import { Card, SolidCard } from './Card';
import { KpiHero, KpiChip } from './Kpi';
import { AreaTrend, RingGauge, Donut } from './Charts';
import { DataTable } from './DataTable';
import { PeriodSwitch } from './PeriodSwitch';
import { StatusPill } from './StatusPill';
import { SkeletonCard } from './SkeletonCard';
import { ReadOnlyBanner } from './ReadOnlyBanner';
import { useUiPilotR13 } from './useUiPilotR13';

interface SampleRow {
  id: string;
  number: string;
  customer: string;
  status: 'On time' | 'Late';
}

const SAMPLE_ROWS: SampleRow[] = [
  { id: '1', number: 'Q26-00101', customer: 'Nile Contracting', status: 'On time' },
  { id: '2', number: 'Q26-00102', customer: 'Delta Build', status: 'Late' },
  { id: '3', number: 'Q26-00103', customer: 'Cairo Power', status: 'On time' },
];

/**
 * R13-2 (D9): the system administrator's own preview of the UI_PILOT_R13 component library and both accent
 * options — not a real screen, reads only this page's own sample data. Separate from the per-user and
 * admin-wide switches: this preview always shows the pilot look so there is something to look at.
 */
export const DesignPreviewPage: React.FC = () => {
  const [accent, setAccent] = useState<UiPilotAccent>('energya');
  const [period, setPeriod] = useState<'week' | 'month'>('week');
  const { state, loading, setMine } = useUiPilotR13();

  return (
    <div className="space-y-4">
      <div className="pilot-card p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-[13px]">
          <span className="font-semibold">Accent:</span>
          {(['energya', 'candidate'] as const).map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => setAccent(a)}
              className={`px-2.5 py-1 rounded-[8px] border ${accent === a ? 'font-semibold' : ''}`}
            >
              {a === 'energya' ? 'Energya (default)' : 'Candidate green'}
            </button>
          ))}
        </div>
        <div className="text-[13px]">
          {loading ? 'Loading your switch…' : state ? (
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={state.mine ?? state.default} onChange={(e) => void setMine(e.target.checked)} />
              My own UI_PILOT_R13 switch{state.default ? '' : ' (off for everyone right now)'}
            </label>
          ) : (
            'Your switch could not be loaded.'
          )}
        </div>
      </div>

      <PilotProvider enabled accent={accent}>
        <div className="p-4" style={{ background: 'var(--pilot-surface-sunken)' }}>
          <PageHeader title="Pilot component gallery" subtitle="R13-2 (D9): tokens and primitives only — no real screen uses this look yet." />
          <ReadOnlyBanner />

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 mt-4">
            <KpiHero label="Open quotations" value={24} trend={{ direction: 'up', label: '+3 this week' }} />
            <KpiChip label="Drafts" value={4} />
            <KpiChip label="Priced" value={9} />
            <KpiChip label="Late" value={2} />
          </div>

          <div className="flex flex-wrap items-center gap-4 mt-4">
            <Card>
              <p className="text-[13px] font-semibold mb-2">Trend</p>
              <AreaTrend values={[3, 5, 4, 7, 6, 9, 8]} />
            </Card>
            <Card>
              <p className="text-[13px] font-semibold mb-2">On time</p>
              <RingGauge percent={72} label="on time" />
            </Card>
            <Card>
              <p className="text-[13px] font-semibold mb-2">By stage</p>
              <Donut
                slices={[
                  { label: 'Sales', value: 5, tone: 'accent' },
                  { label: 'Technical Office', value: 3, tone: 'warning' },
                  { label: 'Costing', value: 2, tone: 'success' },
                ]}
              />
            </Card>
            <SolidCard>
              <p className="text-[13px] font-semibold mb-2">Status tones</p>
              <div className="flex flex-wrap gap-1.5">
                <StatusPill tone="neutral">Neutral</StatusPill>
                <StatusPill tone="info">Info</StatusPill>
                <StatusPill tone="success">On time</StatusPill>
                <StatusPill tone="warning">Near limit</StatusPill>
                <StatusPill tone="critical">Late</StatusPill>
              </div>
            </SolidCard>
          </div>

          <div className="mt-4">
            <PeriodSwitch<'week' | 'month'>
              options={[
                { value: 'week', label: 'Week' },
                { value: 'month', label: 'Month' },
              ]}
              value={period}
              onChange={setPeriod}
            />
          </div>

          <div className="mt-4">
            <DataTable
              rowKey={(r) => r.id}
              rows={SAMPLE_ROWS}
              columns={[
                { key: 'number', header: 'Quotation', render: (r) => r.number },
                { key: 'customer', header: 'Customer', render: (r) => r.customer },
                { key: 'status', header: 'Status', render: (r) => <StatusPill tone={r.status === 'Late' ? 'critical' : 'success'}>{r.status}</StatusPill>, align: 'right' },
              ]}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 mt-4">
            <SkeletonCard />
            <SkeletonCard lines={3} />
          </div>
        </div>
      </PilotProvider>
    </div>
  );
};
