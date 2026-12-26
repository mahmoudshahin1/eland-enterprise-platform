import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Coins, Download, PieChart } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PIPELINE_LABELS, quarterOf } from '../../../domain/crmModule';
import { crmApi, type ReportsDto } from '../../../services/crmModuleApiService';
import { Button, Card, EmptyState, ErrorState, LoadingState, Select, StatCard, Table, Tabs, TBody, Td, Th, THead, Tr } from '../../ui';
import { Bar, MoneyBars, TABLE_IN_CARD, moneyK } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';

function quarters(): string[] {
  const now = new Date();
  const out: string[] = [];
  for (let i = -4; i <= 2; i++) out.push(quarterOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i * 3, 1))));
  return [...new Set(out)];
}

const REPORTS = [['forecast', 'Forecast vs quota'], ['winloss', 'Win / loss'], ['pipeline', 'Pipeline'], ['sources', 'Lead sources']] as const;
type Report = (typeof REPORTS)[number][0];

export function CrmReportsView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [period, setPeriod] = useState(quarterOf(new Date()));
  const [tab, setTab] = useState<Report>('forecast');
  const [d, setD] = useState<ReportsDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    crmApi.reports(jwtToken, period).then(setD).catch((e) => setError(e instanceof Error ? e.message : 'Could not load reports.'));
  }, [jwtToken, period]);

  const exportExcel = () => {
    if (!d) return;
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.forecast.map((r) => ({ Owner: r.owner, Quota: r.quota, Won: r.won, Commit: r.commit, 'Best case': r.best, Pipeline: r.pipeline, Forecast: r.forecast, 'Attainment %': r.attainment }))), 'Forecast');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((Object.entries(d.winLoss.byReason) as Array<[string, { count: number; value: number }]>).map(([reason, v]) => ({ 'Lost reason': reason, Deals: v.count, Value: v.value }))), 'Lost reasons');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((Object.entries(d.winLoss.byCompetitor) as Array<[string, { met: number; won: number }]>).map(([c, v]) => ({ Competitor: c, Met: v.met, Won: v.won }))), 'Competitors');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.stages.map((s) => ({ Stage: s.label, Deals: s.count, Value: s.value, Weighted: s.weighted }))), 'Open by stage');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(d.leadSources.map((s) => ({ Source: s.source, Leads: s.leads, Converted: s.converted }))), 'Lead sources');
    XLSX.writeFile(wb, `CRM report ${d.period}.xlsx`);
  };

  return (
    <CrmPage
      nav={nav}
      section="reports"
      title="Reports"
      actions={
        <>
          <label className="flex items-center gap-2 text-[13px] font-semibold text-ink">
            Quarter
            <span className="block w-32"><Select value={period} onChange={(e) => setPeriod(e.target.value)}>{quarters().map((q) => <option key={q}>{q}</option>)}</Select></span>
          </label>
          <Button variant="secondary" leadingIcon={Download} disabled={!d} onClick={exportExcel}>Export Excel</Button>
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      {d ? (
        <>
          <Totals d={d} />
          <Tabs label="Report" items={REPORTS.map(([id, label]) => ({ id, label }))} activeId={tab} onChange={(id) => setTab(id as Report)} />
          {tab === 'forecast' ? <Forecast d={d} /> : null}
          {tab === 'winloss' ? <WinLoss d={d} /> : null}
          {tab === 'pipeline' ? <OpenPipeline d={d} /> : null}
          {tab === 'sources' ? <LeadSources d={d} /> : null}
        </>
      ) : error ? null : (
        <LoadingState text="Loading…" />
      )}
    </CrmPage>
  );
}

const sumForecast = (d: ReportsDto) =>
  d.forecast.reduce((a, r) => ({ quota: a.quota + (r.quota || 0), won: a.won + r.won, commit: a.commit + r.commit, best: a.best + r.best, pipeline: a.pipeline + r.pipeline, forecast: a.forecast + r.forecast }), { quota: 0, won: 0, commit: 0, best: 0, pipeline: 0, forecast: 0 });
const share = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '—');

function Totals({ d }: { d: ReportsDto }) {
  const totals = sumForecast(d);
  return (
    <div className="grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 xl:grid-cols-4">
      <StatCard icon={PieChart} turn={0} label={`Forecast ${d.period}`} value={moneyK(totals.forecast)} subtitle={totals.quota ? `${share(totals.forecast, totals.quota)} of quota` : 'set quotas in Settings'} />
      <StatCard icon={CheckCircle2} turn={1} label="Win rate (12 months)" value={d.winLoss.winRateByCount == null ? '—' : `${d.winLoss.winRateByCount}%`} subtitle={`${d.winLoss.wonCount} won · ${d.winLoss.lostCount} lost`} />
      <StatCard icon={Coins} turn={2} label="Win rate by value" value={d.winLoss.winRateByValue == null ? '—' : `${d.winLoss.winRateByValue}%`} />
      <StatCard icon={Clock} turn={3} label="Average days to win" value={d.cycle.averageDaysToWin ?? '—'} subtitle={`${d.cycle.wonDeals} won deals (12 months)`} />
    </div>
  );
}

function Forecast({ d }: { d: ReportsDto }) {
  const totals = sumForecast(d);
  return (
    <Card
      title={`Forecast by salesperson · ${d.period}`}
      flushBody
      footer={<p className="eq-muted">Forecast = won in the quarter + commit + half of best case. Open deals count when their expected close date is in the quarter or has passed. Values are not converted between currencies.</p>}
    >
      <Table className={TABLE_IN_CARD} minWidth={920}>
        <THead><Tr><Th>Salesperson</Th><Th numeric>Quota</Th><Th numeric>Won</Th><Th numeric>Commit (≥90%)</Th><Th numeric>Best case (50–89%)</Th><Th numeric>Pipeline (&lt;50%)</Th><Th numeric>Forecast</Th><Th>Attainment</Th></Tr></THead>
        <TBody>
          {d.forecast.map((r) => (
            <Tr key={r.owner}>
              <Td className="font-medium">{r.owner}</Td>
              <Td numeric>{moneyK(r.quota)}</Td>
              <Td numeric>{moneyK(r.won)}</Td>
              <Td numeric>{moneyK(r.commit)}</Td>
              <Td numeric>{moneyK(r.best)}</Td>
              <Td numeric>{moneyK(r.pipeline)}</Td>
              <Td numeric className="font-semibold">{moneyK(r.forecast)}</Td>
              <Td>{r.attainment == null ? '—' : <span className="flex items-center gap-2 tabular-nums"><span className="block w-20"><Bar pct={r.attainment} colour={r.attainment >= 100 ? 'won' : 'brand'} /></span>{r.attainment}%</span>}</Td>
            </Tr>
          ))}
          <Tr className="bg-brand-50 font-semibold">
            <Td>Total</Td>
            <Td numeric>{moneyK(totals.quota)}</Td>
            <Td numeric>{moneyK(totals.won)}</Td>
            <Td numeric>{moneyK(totals.commit)}</Td>
            <Td numeric>{moneyK(totals.best)}</Td>
            <Td numeric>{moneyK(totals.pipeline)}</Td>
            <Td numeric>{moneyK(totals.forecast)}</Td>
            <Td>{share(totals.forecast, totals.quota)}</Td>
          </Tr>
        </TBody>
      </Table>
    </Card>
  );
}

function WinLoss({ d }: { d: ReportsDto }) {
  const reasons = (Object.entries(d.winLoss.byReason) as Array<[string, { count: number; value: number }]>).sort((a, b) => b[1].value - a[1].value);
  const rivals = Object.entries(d.winLoss.byCompetitor) as Array<[string, { met: number; won: number }]>;
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <Card title="Lost reasons (12 months, by value)">
        {reasons.length === 0 ? <p className="eq-muted">No lost deals recorded.</p> : <MoneyBars rows={reasons.map(([r, v]) => ({ key: r, label: `${r} (${v.count})`, value: v.value }))} />}
      </Card>
      <Card title="Against competitors" flushBody>
        {rivals.length === 0 ? <EmptyState title="Record the main competitor on opportunities to see this." className="m-4" /> : (
          <Table className={TABLE_IN_CARD}>
            <THead><Tr><Th>Competitor</Th><Th numeric>Met</Th><Th numeric>Won</Th><Th numeric>Win rate</Th></Tr></THead>
            <TBody>{rivals.map(([c, v]) => <Tr key={c}><Td>{c}</Td><Td numeric>{v.met}</Td><Td numeric>{v.won}</Td><Td numeric>{share(v.won, v.met)}</Td></Tr>)}</TBody>
          </Table>
        )}
      </Card>
    </div>
  );
}

function OpenPipeline({ d }: { d: ReportsDto }) {
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
      <Card title="Open pipeline by stage">
        <MoneyBars rows={d.stages.filter((s) => s.count).map((s) => ({ key: s.stage, label: `${s.label} (${s.count})`, value: s.value, text: `${moneyK(s.value)} · weighted ${moneyK(s.weighted)}` }))} />
      </Card>
      <Card title="By pipeline" flushBody>
        <Table className={TABLE_IN_CARD}>
          <THead><Tr><Th>Pipeline</Th><Th numeric>Open</Th><Th numeric>Won (12 months)</Th></Tr></THead>
          <TBody>{d.byPipeline.map((p) => <Tr key={p.pipeline}><Td>{CRM_PIPELINE_LABELS[p.pipeline as keyof typeof CRM_PIPELINE_LABELS] || p.pipeline}</Td><Td numeric>{moneyK(p.open)}</Td><Td numeric>{moneyK(p.won12m)}</Td></Tr>)}</TBody>
        </Table>
      </Card>
    </div>
  );
}

function LeadSources({ d }: { d: ReportsDto }) {
  return (
    <Card title="Lead sources" flushBody>
      {d.leadSources.length === 0 ? <EmptyState title="No leads yet." className="m-4" /> : (
        <Table className={TABLE_IN_CARD}>
          <THead><Tr><Th>Source</Th><Th numeric>Leads</Th><Th numeric>Converted</Th><Th numeric>Conversion</Th></Tr></THead>
          <TBody>{d.leadSources.map((s) => <Tr key={s.source}><Td>{s.source}</Td><Td numeric>{s.leads}</Td><Td numeric>{s.converted}</Td><Td numeric>{share(s.converted, s.leads)}</Td></Tr>)}</TBody>
        </Table>
      )}
    </Card>
  );
}
