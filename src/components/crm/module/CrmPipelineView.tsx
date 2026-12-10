import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { quotationRef } from '../../../domain/documentNumbers';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PIPELINE_LABELS, CRM_STAGE_LABELS, CRM_PIPELINES } from '../../../domain/crmModule';
import { crmApi, type CrmOpp, type CrmStageCode } from '../../../services/crmModuleApiService';
import { listCrmAccounts, type CrmAccountRow } from '../../../services/crmApiService';
import { Btn, Card, ErrorLine, STAGE_COLOR, day, field, lbl, moneyK } from './crmUi';
import type { CrmNav } from './CrmModule';

const STAGES: CrmStageCode[] = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION', 'WON', 'LOST'];

export function CrmPipelineView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [pipeline, setPipeline] = useState('PROJECTS');
  const [q, setQ] = useState('');
  const [owner, setOwner] = useState('');
  const [onlyIdle, setOnlyIdle] = useState(false);
  const [rows, setRows] = useState<CrmOpp[]>([]);
  const [lossReasons, setLossReasons] = useState<string[]>([]);
  const [competitors, setCompetitors] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [losing, setLosing] = useState<{ opp: CrmOpp; reason: string; competitor: string; gap: string; note: string } | null>(null);
  const [creating, setCreating] = useState<{ customerId: string; name: string; value: string; close: string } | null>(null);
  const [accounts, setAccounts] = useState<CrmAccountRow[]>([]);

  const load = useCallback(() => {
    crmApi
      .opportunities(jwtToken, { pipeline, q: q || undefined, owner: owner || undefined })
      .then((r) => {
        setRows(r.opportunities);
        setLossReasons(r.settings.lossReasons);
        setCompetitors(r.settings.competitors);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the pipeline.'));
  }, [jwtToken, pipeline, q, owner]);
  useEffect(() => {
    const t = window.setTimeout(load, 200);
    return () => window.clearTimeout(t);
  }, [load]);

  useEffect(() => {
    if (creating && !accounts.length) listCrmAccounts(jwtToken, '').then(setAccounts).catch(() => setAccounts([]));
  }, [creating, accounts.length, jwtToken]);

  const owners = useMemo(() => [...new Set(rows.map((r) => r.ownerName).filter(Boolean))] as string[], [rows]);
  const shown = rows.filter((r) => !onlyIdle || r.idle);

  const move = async (o: CrmOpp, stage: CrmStageCode) => {
    if (stage === 'LOST') {
      setLosing({ opp: o, reason: lossReasons[0] || '', competitor: '', gap: '', note: '' });
      return;
    }
    try {
      await crmApi.updateOpportunity(jwtToken, o.id, { stage });
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The stage could not be changed.');
    }
  };

  const confirmLost = async () => {
    if (!losing) return;
    try {
      await crmApi.updateOpportunity(jwtToken, losing.opp.id, { stage: 'LOST', lossReason: losing.reason, lossNote: losing.note || undefined, competitor: losing.competitor || null, priceGapPct: losing.gap || null });
      setLosing(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not mark it lost.');
    }
  };

  const create = async () => {
    if (!creating) return;
    try {
      const r = await crmApi.createOpportunity(jwtToken, { customerId: creating.customerId, name: creating.name, estimatedValue: creating.value || null, expectedCloseDate: creating.close || null, pipeline });
      setCreating(null);
      nav.openOpportunity(r.opportunity.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the opportunity.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-2 border border-[#ccdcec] bg-white p-3">
        <label className={lbl}>Pipeline
          <select className={field} value={pipeline} onChange={(e) => setPipeline(e.target.value)}>
            {CRM_PIPELINES.map((p) => <option key={p} value={p}>{CRM_PIPELINE_LABELS[p]}</option>)}
          </select>
        </label>
        <label className={`${lbl} flex-1 min-w-[200px]`}>Search
          <input className={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Opportunity, number, account, quotation" />
        </label>
        <label className={lbl}>Owner
          <select className={field} value={owner} onChange={(e) => setOwner(e.target.value)}>
            <option value="">All owners</option>
            {owners.map((o) => <option key={o}>{o}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2 text-sm"><input type="checkbox" checked={onlyIdle} onChange={(e) => setOnlyIdle(e.target.checked)} /> Only idle deals</label>
        <Btn className="ms-auto" onClick={() => setCreating({ customerId: '', name: '', value: '', close: '' })}>+ New opportunity</Btn>
      </div>
      <ErrorLine error={error} />

      {creating ? (
        <Card title="New opportunity" accent="#0050a2">
          <div className="flex flex-wrap items-end gap-3 p-4">
            <label className={lbl}>Account *
              <select className={field} value={creating.customerId} onChange={(e) => setCreating({ ...creating, customerId: e.target.value })}>
                <option value="">Choose…</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.code})</option>)}
              </select>
            </label>
            <label className={`${lbl} flex-1 min-w-[220px]`}>Name *<input className={field} value={creating.name} onChange={(e) => setCreating({ ...creating, name: e.target.value })} /></label>
            <label className={lbl}>Estimated value (USD)<input className={field} inputMode="decimal" value={creating.value} onChange={(e) => setCreating({ ...creating, value: e.target.value })} /></label>
            <label className={lbl}>Expected close<input type="date" className={field} value={creating.close} onChange={(e) => setCreating({ ...creating, close: e.target.value })} /></label>
            <Btn disabled={!creating.customerId || !creating.name.trim()} onClick={() => void create()}>Create</Btn>
            <Btn kind="secondary" onClick={() => setCreating(null)}>Cancel</Btn>
          </div>
        </Card>
      ) : null}

      {losing ? (
        <Card title={`Mark ${losing.opp.number} lost`} accent="#b93a22">
          <div className="flex flex-wrap items-end gap-3 p-4">
            <label className={lbl}>Lost reason *
              <select className={field} value={losing.reason} onChange={(e) => setLosing({ ...losing, reason: e.target.value })}>
                {lossReasons.map((r) => <option key={r}>{r}</option>)}
              </select>
            </label>
            <label className={lbl}>Competitor
              <select className={field} value={losing.competitor} onChange={(e) => setLosing({ ...losing, competitor: e.target.value })}>
                <option value="">—</option>
                {competitors.map((c) => <option key={c}>{c}</option>)}
              </select>
            </label>
            <label className={lbl}>Price gap %<input className={`${field} w-24`} inputMode="decimal" value={losing.gap} onChange={(e) => setLosing({ ...losing, gap: e.target.value })} /></label>
            <label className={`${lbl} flex-1 min-w-[220px]`}>Note<input className={field} value={losing.note} onChange={(e) => setLosing({ ...losing, note: e.target.value })} /></label>
            <Btn onClick={() => void confirmLost()}>Confirm lost</Btn>
            <Btn kind="secondary" onClick={() => setLosing(null)}>Cancel</Btn>
          </div>
        </Card>
      ) : null}

      <div className="grid grid-flow-col auto-cols-[minmax(220px,1fr)] gap-3 overflow-x-auto pb-2">
        {STAGES.map((s, si) => {
          const list = shown.filter((o) => o.stage === s);
          const total = list.reduce((a, o) => a + (o.estimatedValue ?? 0), 0);
          return (
            <section key={s} aria-label={CRM_STAGE_LABELS[s]} className="flex min-h-[420px] flex-col gap-2 border border-[#ccdcec] bg-[#f8fbfe] p-2" style={{ borderTop: `4px solid ${STAGE_COLOR[s]}` }}>
              <div>
                <strong className="text-sm">{CRM_STAGE_LABELS[s]}</strong>
                <div className="text-xs">{list.length} · {moneyK(total)}</div>
              </div>
              {list.map((o) => (
                <article key={o.id} className="flex flex-col gap-1 border border-[#ccdcec] bg-white p-2 text-xs" style={{ borderLeft: `4px solid ${o.idle ? '#b93a22' : '#ccdcec'}` }}>
                  <button type="button" onClick={() => nav.openOpportunity(o.id)} className="text-left text-[13px] font-bold text-[#0050a2] hover:underline">{o.name}</button>
                  <span>{o.customer?.name} · {o.number}</span>
                  <span className="flex justify-between"><strong>{moneyK(o.estimatedValue)}</strong><span className="text-slate-500">{o.effectiveProbability}% · {day(o.expectedCloseDate)}</span></span>
                  {o.quotationNumber ? <span className="text-slate-600">{quotationRef(o as never)}</span> : null}
                  <span className="flex justify-between gap-1">
                    <span className="bg-[#eef4fa] px-1.5 text-[#003d7c]">{o.ownerName || 'Unassigned'}</span>
                    <span style={{ color: o.idle ? '#b93a22' : '#003d7c' }}>{o.nextActivity ? o.nextActivity.subject.slice(0, 24) : o.idle ? 'Idle' : 'No next step'}</span>
                  </span>
                  {si < 4 ? (
                    <span className="flex gap-1">
                      {si > 0 ? <button type="button" aria-label="Move back a stage" onClick={() => void move(o, STAGES[si - 1])} className="border border-[#99b9da] px-1.5">◀</button> : null}
                      <button type="button" onClick={() => void move(o, STAGES[si + 1])} className="flex-1 border border-[#0050a2] px-1.5 text-[#0050a2]">{CRM_STAGE_LABELS[STAGES[si + 1]]} ▶</button>
                      <button type="button" onClick={() => void move(o, 'LOST')} className="border border-[#b93a22] px-1.5 text-[#b93a22]">Lost</button>
                    </span>
                  ) : null}
                </article>
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}
