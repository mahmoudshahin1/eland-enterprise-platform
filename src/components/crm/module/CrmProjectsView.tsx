import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PROJECT_PHASE_LABELS, CRM_PROJECT_PHASES, CRM_STAGE_LABELS } from '../../../domain/crmModule';
import { crmApi, type CrmProjectRow } from '../../../services/crmModuleApiService';
import { Btn, Card, Chip, Empty, ErrorLine, day, field, lbl, money, td, th } from './crmUi';
import type { CrmNav } from './CrmModule';

const PHASE_COLOR: Record<string, [string, string]> = {
  ANNOUNCED: ['#eef4fa', '#003d7c'],
  DESIGN: ['#99b9da', '#000'],
  TENDER_OPEN: ['#f05335', '#000'],
  EVALUATION: ['#3373b5', '#fff'],
  AWARDED: ['#0050a2', '#fff'],
  LOST: ['#ccdcec', '#000'],
  CANCELLED: ['#ccdcec', '#000'],
};
const BLANK = { name: '', country: '', endClient: '', consultant: '', epc: '', cableScope: '', phase: 'ANNOUNCED', estimatedValue: '', nextDeadline: '', nextDeadlineLabel: '' };

export function CrmProjectsView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [phase, setPhase] = useState('');
  const [rows, setRows] = useState<CrmProjectRow[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [newReq, setNewReq] = useState('');
  const [newMs, setNewMs] = useState({ date: '', label: '' });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    crmApi
      .projects(jwtToken, phase || undefined)
      .then((r) => {
        setRows(r.projects);
        setSelId((c) => (c && r.projects.some((p) => p.id === c) ? c : r.projects[0]?.id || null));
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load projects.'));
  }, [jwtToken, phase]);
  useEffect(load, [load]);

  const sel = rows.find((p) => p.id === selId) || null;
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };
  const upd = (body: Record<string, unknown>) => run(() => crmApi.updateProject(jwtToken, sel!.id, body));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 border border-[#ccdcec] bg-white p-3">
        <Btn kind={!phase ? 'primary' : 'secondary'} onClick={() => setPhase('')}>All</Btn>
        {CRM_PROJECT_PHASES.slice(0, 5).map((p) => <Btn key={p} kind={phase === p ? 'primary' : 'secondary'} onClick={() => setPhase(p)}>{CRM_PROJECT_PHASE_LABELS[p]}</Btn>)}
        <Btn className="ms-auto" onClick={() => setForm({ ...BLANK })}>+ New project</Btn>
      </div>
      <ErrorLine error={error} />
      {form ? (
        <Card title="New project or tender" accent="#0050a2">
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-5">
            <label className={`${lbl} xl:col-span-2`}>Project name *<input className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className={lbl}>Country<input className={field} value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} /></label>
            <label className={lbl}>Owner / end client<input className={field} value={form.endClient} onChange={(e) => setForm({ ...form, endClient: e.target.value })} /></label>
            <label className={lbl}>Consultant<input className={field} value={form.consultant} onChange={(e) => setForm({ ...form, consultant: e.target.value })} /></label>
            <label className={lbl}>EPC / bidders<input className={field} value={form.epc} onChange={(e) => setForm({ ...form, epc: e.target.value })} /></label>
            <label className={lbl}>Cable scope<input className={field} value={form.cableScope} onChange={(e) => setForm({ ...form, cableScope: e.target.value })} placeholder="MV 33 kV, LV, control…" /></label>
            <label className={lbl}>Phase<select className={field} value={form.phase} onChange={(e) => setForm({ ...form, phase: e.target.value })}>{CRM_PROJECT_PHASES.map((p) => <option key={p} value={p}>{CRM_PROJECT_PHASE_LABELS[p]}</option>)}</select></label>
            <label className={lbl}>Est. cable value (USD)<input className={field} value={form.estimatedValue} onChange={(e) => setForm({ ...form, estimatedValue: e.target.value })} /></label>
            <label className={lbl}>Next deadline<input type="date" className={field} value={form.nextDeadline} onChange={(e) => setForm({ ...form, nextDeadline: e.target.value })} /></label>
            <label className={lbl}>Deadline is for<input className={field} value={form.nextDeadlineLabel} onChange={(e) => setForm({ ...form, nextDeadlineLabel: e.target.value })} placeholder="Bid submission" /></label>
            <div className="flex items-end gap-2"><Btn disabled={busy || !form.name.trim()} onClick={() => void run(async () => { await crmApi.createProject(jwtToken, { ...form, estimatedValue: form.estimatedValue || null, nextDeadline: form.nextDeadline || null }); setForm(null); })}>Save</Btn><Btn kind="secondary" onClick={() => setForm(null)}>Cancel</Btn></div>
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          {rows.length === 0 ? <Empty>No projects yet. Add the projects and tenders the team is following.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead><tr><th className={th}>Project</th><th className={th}>End client</th><th className={th}>Consultant · EPC</th><th className={th}>Scope</th><th className={th}>Phase</th><th className={th}>Next deadline</th></tr></thead>
                <tbody>
                  {rows.map((p) => {
                    const soon = p.nextDeadline && new Date(p.nextDeadline).getTime() - Date.now() < 14 * 86_400_000;
                    return (
                      <tr key={p.id} style={{ background: p.id === selId ? '#eef4fa' : undefined }}>
                        <td className={td}><button type="button" onClick={() => setSelId(p.id)} className="text-left font-semibold text-[#0050a2] hover:underline">{p.name}</button><span className="block text-xs text-slate-500">{[p.country, money(p.estimatedValue, p.currency)].join(' · ')}</span></td>
                        <td className={td}>{p.endClient || '—'}</td>
                        <td className={td}>{p.consultant || '—'}<span className="block text-xs text-slate-500">{p.epc}</span></td>
                        <td className={td}>{p.cableScope || '—'}</td>
                        <td className={td}><Chip bg={PHASE_COLOR[p.phase]?.[0]} fg={PHASE_COLOR[p.phase]?.[1]}>{CRM_PROJECT_PHASE_LABELS[p.phase as keyof typeof CRM_PROJECT_PHASE_LABELS] || p.phase}</Chip></td>
                        <td className={td} style={{ color: soon ? '#b93a22' : undefined, fontWeight: soon ? 700 : 400 }}>{p.nextDeadline ? `${day(p.nextDeadline)}${p.nextDeadlineLabel ? ` · ${p.nextDeadlineLabel}` : ''}` : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
        <aside className="xl:col-span-2 min-w-0">
          {sel ? (
            <Card title={sel.name} accent="#f05335">
              <div className="space-y-3 p-4 text-sm">
                <p className="text-xs text-slate-600">{sel.number} · {[sel.endClient, sel.country].filter(Boolean).join(' · ')}</p>
                <label className={lbl}>Phase<select className={field} value={sel.phase} disabled={busy} onChange={(e) => void upd({ phase: e.target.value })}>{CRM_PROJECT_PHASES.map((p) => <option key={p} value={p}>{CRM_PROJECT_PHASE_LABELS[p]}</option>)}</select></label>
                <h3 className="text-[13px] font-bold tracking-[0.1em] text-[#0050a2]">TENDER CALENDAR</h3>
                <ol className="space-y-1">
                  {(sel.milestones || []).map((m, i) => (
                    <li key={i} className="grid grid-cols-[100px_1fr_auto] gap-2 border-t border-[#eef4fa] pt-1"><span className="font-semibold text-[#003d7c]">{day(m.date)}</span><span>{m.label}</span><button type="button" aria-label={`Remove ${m.label}`} className="text-[#b93a22]" onClick={() => void upd({ milestones: sel.milestones.filter((_, j) => j !== i) })}>×</button></li>
                  ))}
                </ol>
                <div className="flex gap-2"><input type="date" className={field} value={newMs.date} onChange={(e) => setNewMs({ ...newMs, date: e.target.value })} aria-label="Milestone date" /><input className={`${field} flex-1`} value={newMs.label} onChange={(e) => setNewMs({ ...newMs, label: e.target.value })} placeholder="Bid due, clarification, award…" aria-label="Milestone" /><Btn kind="secondary" disabled={!newMs.date || !newMs.label.trim()} onClick={() => void upd({ milestones: [...(sel.milestones || []), newMs].sort((a, b) => a.date.localeCompare(b.date)) }).then(() => setNewMs({ date: '', label: '' }))}>Add</Btn></div>
                <h3 className="text-[13px] font-bold tracking-[0.1em] text-[#0050a2]">REQUIREMENTS CHECKLIST</h3>
                {(sel.requirements || []).map((r, i) => (
                  <label key={i} className="flex items-center gap-2"><input type="checkbox" checked={r.done} onChange={() => void upd({ requirements: sel.requirements.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })} /> {r.label}</label>
                ))}
                <div className="flex gap-2"><input className={`${field} flex-1`} value={newReq} onChange={(e) => setNewReq(e.target.value)} placeholder="Type test certificate, bid bond, local content…" aria-label="Requirement" /><Btn kind="secondary" disabled={!newReq.trim()} onClick={() => void upd({ requirements: [...(sel.requirements || []), { label: newReq.trim(), done: false }] }).then(() => setNewReq(''))}>Add</Btn></div>
                <h3 className="text-[13px] font-bold tracking-[0.1em] text-[#0050a2]">OPPORTUNITIES (BIDDERS WE SUPPORT)</h3>
                {sel.opportunities.length === 0 ? <p className="text-slate-600">None linked. Open an opportunity and set its project, or create one per bidder from the pipeline.</p> : null}
                {sel.opportunities.map((o) => (
                  <button key={o.id} type="button" onClick={() => nav.openOpportunity(o.id)} className="flex w-full justify-between gap-2 border-t border-[#eef4fa] pt-1 text-left">
                    <span>{o.customer.name} · {o.name}</span><span className="text-xs text-slate-600">{CRM_STAGE_LABELS[o.stage as keyof typeof CRM_STAGE_LABELS]}</span>
                  </button>
                ))}
              </div>
            </Card>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
