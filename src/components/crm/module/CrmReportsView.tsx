import React, { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PIPELINE_LABELS, quarterOf } from '../../../domain/crmModule';
import { crmApi, type ReportsDto } from '../../../services/crmModuleApiService';
import { Bar, Btn, Card, Empty, ErrorLine, Kpi, STAGE_COLOR, field, lbl, moneyK, td, th } from './crmUi';

function quarters(): string[] {
  const now = new Date();
  const out: string[] = [];
  for (let i = -4; i <= 2; i++) out.push(quarterOf(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + i * 3, 1))));
  return [...new Set(out)];
}

export function CrmReportsView() {
  const { jwtToken } = useAuth();
  const [period, setPeriod] = useState(quarterOf(new Date()));
  const [tab, setTab] = useState<'forecast' | 'winloss' | 'pipeline' | 'sources'>('forecast');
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

  if (!d) return <><ErrorLine error={error} />{!error ? <Empty>Loading…</Empty> : null}</>;
  const totals = d.forecast.reduce((a, r) => ({ quota: a.quota + (r.quota || 0), won: a.won + r.won, commit: a.commit + r.commit, best: a.best + r.best, pipeline: a.pipeline + r.pipeline, forecast: a.forecast + r.forecast }), { quota: 0, won: 0, commit: 0, best: 0, pipeline: 0, forecast: 0 });
  const reasons = (Object.entries(d.winLoss.byReason) as Array<[string, { count: number; value: number }]>).sort((a, b) => b[1].value - a[1].value);
  const maxReason = Math.max(1, ...reasons.map(([, v]) => v.value));
  const maxStage = Math.max(1, ...d.stages.map((s) => s.value));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 border border-[#ccdcec] bg-white p-3">
        <label className={lbl}>Quarter<select className={field} value={period} onChange={(e) => setPeriod(e.target.value)}>{quarters().map((q) => <option key={q}>{q}</option>)}</select></label>
        <div role="tablist" className="flex flex-wrap">
          {([['forecast', 'Forecast vs quota'], ['winloss', 'Win / loss'], ['pipeline', 'Pipeline'], ['sources', 'Lead sources']] as const).map(([k, l]) => (
            <Btn key={k} role="tab" aria-selected={tab === k} kind={tab === k ? 'primary' : 'secondary'} onClick={() => setTab(k)}>{l}</Btn>
          ))}
        </div>
        <Btn kind="secondary" className="ms-auto" onClick={exportExcel}>Export Excel</Btn>
      </div>
      <ErrorLine error={error} />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label={`Forecast ${d.period}`} value={moneyK(totals.forecast)} hint={totals.quota ? `${Math.round((100 * totals.forecast) / totals.quota)}% of quota` : 'set quotas in Settings'} />
        <Kpi label="Win rate (12 months)" value={d.winLoss.winRateByCount == null ? '—' : `${d.winLoss.winRateByCount}%`} hint={`${d.winLoss.wonCount} won · ${d.winLoss.lostCount} lost`} color="#3373b5" />
        <Kpi label="Win rate by value" value={d.winLoss.winRateByValue == null ? '—' : `${d.winLoss.winRateByValue}%`} color="#003d7c" />
        <Kpi label="Average days to win" value={d.cycle.averageDaysToWin ?? '—'} hint={`${d.cycle.wonDeals} won deals (12 months)`} color="#f05335" />
      </div>

      {tab === 'forecast' ? (
        <Card title={`Forecast by salesperson · ${d.period}`}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[860px] text-sm">
              <thead><tr><th className={th}>Salesperson</th><th className={th}>Quota</th><th className={th}>Won</th><th className={th}>Commit (≥90%)</th><th className={th}>Best case (50–89%)</th><th className={th}>Pipeline (&lt;50%)</th><th className={th}>Forecast</th><th className={th}>Attainment</th></tr></thead>
              <tbody>
                {d.forecast.map((r) => (
                  <tr key={r.owner}><td className={td}>{r.owner}</td><td className={td}>{moneyK(r.quota)}</td><td className={td}>{moneyK(r.won)}</td><td className={td}>{moneyK(r.commit)}</td><td className={td}>{moneyK(r.best)}</td><td className={td}>{moneyK(r.pipeline)}</td><td className={td}><strong>{moneyK(r.forecast)}</strong></td><td className={td}>{r.attainment == null ? '—' : <span className="flex items-center gap-2"><span className="w-20"><Bar pct={r.attainment} color={r.attainment >= 100 ? '#0050a2' : r.attainment >= 80 ? '#3373b5' : '#f05335'} /></span>{r.attainment}%</span>}</td></tr>
                ))}
                <tr className="bg-[#eef4fa] font-bold"><td className={td}>Total</td><td className={td}>{moneyK(totals.quota)}</td><td className={td}>{moneyK(totals.won)}</td><td className={td}>{moneyK(totals.commit)}</td><td className={td}>{moneyK(totals.best)}</td><td className={td}>{moneyK(totals.pipeline)}</td><td className={td}>{moneyK(totals.forecast)}</td><td className={td}>{totals.quota ? `${Math.round((100 * totals.forecast) / totals.quota)}%` : '—'}</td></tr>
              </tbody>
            </table>
          </div>
          <p className="p-3 text-xs text-slate-600">Forecast = won in the quarter + commit + half of best case. Open deals count when their expected close date is in the quarter or has passed. Values are not converted between currencies.</p>
        </Card>
      ) : null}

      {tab === 'winloss' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Lost reasons (12 months, by value)">
            <div className="space-y-2 p-4 text-sm">
              {reasons.length === 0 ? <p className="text-slate-600">No lost deals recorded.</p> : null}
              {reasons.map(([r, v]) => <div key={r} className="grid grid-cols-[170px_1fr_120px] items-center gap-2"><span>{r} ({v.count})</span><Bar pct={(100 * v.value) / maxReason} color="#f05335" /><span className="text-right">{moneyK(v.value)}</span></div>)}
            </div>
          </Card>
          <Card title="Against competitors">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead><tr><th className={th}>Competitor</th><th className={th}>Met</th><th className={th}>Won</th><th className={th}>Win rate</th></tr></thead>
                <tbody>{(Object.entries(d.winLoss.byCompetitor) as Array<[string, { met: number; won: number }]>).map(([c, v]) => <tr key={c}><td className={td}>{c}</td><td className={td}>{v.met}</td><td className={td}>{v.won}</td><td className={td}>{v.met ? `${Math.round((100 * v.won) / v.met)}%` : '—'}</td></tr>)}</tbody>
              </table>
              {Object.keys(d.winLoss.byCompetitor).length === 0 ? <Empty>Record the main competitor on opportunities to see this.</Empty> : null}
            </div>
          </Card>
        </div>
      ) : null}

      {tab === 'pipeline' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card title="Open pipeline by stage">
            <div className="space-y-2 p-4 text-sm">
              {d.stages.filter((s) => s.count).map((s) => <div key={s.stage} className="grid grid-cols-[140px_1fr_200px] items-center gap-2"><span>{s.label} ({s.count})</span><Bar pct={(100 * s.value) / maxStage} color={STAGE_COLOR[s.stage]} /><span className="text-right">{moneyK(s.value)} · weighted {moneyK(s.weighted)}</span></div>)}
            </div>
          </Card>
          <Card title="By pipeline">
            <table className="w-full text-sm"><thead><tr><th className={th}>Pipeline</th><th className={th}>Open</th><th className={th}>Won (12 months)</th></tr></thead>
              <tbody>{d.byPipeline.map((p) => <tr key={p.pipeline}><td className={td}>{CRM_PIPELINE_LABELS[p.pipeline as keyof typeof CRM_PIPELINE_LABELS] || p.pipeline}</td><td className={td}>{moneyK(p.open)}</td><td className={td}>{moneyK(p.won12m)}</td></tr>)}</tbody></table>
          </Card>
        </div>
      ) : null}

      {tab === 'sources' ? (
        <Card title="Lead sources">
          <table className="w-full text-sm"><thead><tr><th className={th}>Source</th><th className={th}>Leads</th><th className={th}>Converted</th><th className={th}>Conversion</th></tr></thead>
            <tbody>{d.leadSources.map((s) => <tr key={s.source}><td className={td}>{s.source}</td><td className={td}>{s.leads}</td><td className={td}>{s.converted}</td><td className={td}>{s.leads ? `${Math.round((100 * s.converted) / s.leads)}%` : '—'}</td></tr>)}</tbody></table>
          {d.leadSources.length === 0 ? <Empty>No leads yet.</Empty> : null}
        </Card>
      ) : null}
    </div>
  );
}
