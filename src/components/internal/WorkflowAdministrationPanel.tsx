import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { WorkflowRejectReasonsAdmin } from './WorkflowRejectReasonsAdmin';
import { WorkflowNotificationSwitches } from './WorkflowNotificationSwitches';

type WorkflowStep = {
  stepCode: string;
  name: string;
  sortOrder: number;
  isTerminal: boolean;
  handlerCode?: string;
  approvalLevel?: string;
  approverRoleCodes?: string[];
};

type WorkflowTransition = {
  transitionCode: string;
  fromStepCode: string;
  toStepCode: string;
  label?: string | null;
};

type WorkflowTemplate = {
  id: string;
  code: string;
  version: number;
  name: string;
  status?: string;
  contentHash?: string | null;
  proposedById?: string | null;
  publishedById?: string | null;
  emergency?: boolean;
  emergencyReason?: string | null;
  retrospectiveApprovalRequired?: boolean;
  retrospectiveApprovedById?: string | null;
  steps: WorkflowStep[];
  transitions: WorkflowTransition[];
};

export const WorkflowAdministrationPanel: React.FC<{ token: string | null }> = ({ token }) => {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [simulatorStep, setSimulatorStep] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const api = useCallback(async (path: string, init?: RequestInit) => {
    const res = await fetch(path, {
      ...init,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(init?.headers || {}) },
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Workflow request failed (${res.status})`);
    return body;
  }, [token]);

  const load = useCallback(async () => {
    if (!token) return;
    setBusy(true);
    setError(null);
    try {
      const rows = await api('/api/v2/workflows/templates');
      setTemplates(rows);
      setSelectedId((current) => current && rows.some((row: WorkflowTemplate) => row.id === current) ? current : rows[0]?.id || null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }, [api, token]);

  useEffect(() => { void load(); }, [load]);

  const selected = templates.find((template) => template.id === selectedId) || null;
  const outgoing = useMemo(
    () => selected?.transitions.filter((transition) => transition.fromStepCode === simulatorStep) || [],
    [selected, simulatorStep]
  );

  useEffect(() => {
    if (selected && !selected.steps.some((step) => step.stepCode === simulatorStep)) setSimulatorStep(selected.steps[0]?.stepCode || '');
  }, [selected, simulatorStep]);

  const action = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try { await fn(); await load(); } catch (err) { setError(err instanceof Error ? err.message : String(err)); } finally { setBusy(false); }
  };

  const review = (decision: 'APPROVED' | 'REJECTED') => {
    if (!selected) return;
    const comment = window.prompt(decision === 'REJECTED' ? 'Rejection comment (required):' : 'Approval comment (optional):', '') ?? '';
    if (decision === 'REJECTED' && !comment.trim()) return;
    void action(async () => {
      await api(`/api/v2/workflows/templates/${selected.id}/review`, { method: 'POST', body: JSON.stringify({ decision, comment }) });
    });
  };

  const publish = (emergency: boolean) => {
    if (!selected) return;
    const reason = emergency ? window.prompt('Emergency reason (minimum 20 characters):', '') ?? '' : undefined;
    if (emergency && reason.trim().length < 20) return;
    void action(async () => {
      await api(`/api/v2/workflows/templates/${selected.id}/publish`, { method: 'POST', body: JSON.stringify({ emergency, reason }) });
    });
  };

  const retrospectiveApprove = () => {
    if (!selected) return;
    const comment = window.prompt('Retrospective approval comment (optional):', '') ?? '';
    void action(async () => {
      await api(`/api/v2/workflows/templates/${selected.id}/retrospective-approve`, { method: 'POST', body: JSON.stringify({ comment }) });
    });
  };

  if (!token) return <div className="bg-white border border-slate-200 p-4 text-sm text-slate-600">Sign in to manage workflow templates.</div>;

  return (
    <div className="space-y-4">
    <div className="grid lg:grid-cols-3 gap-4">
      <section className="bg-white border border-slate-200 p-4 lg:col-span-1">
        <div className="flex items-center justify-between mb-3">
          <div><h2 className="font-extrabold text-sm">Workflow versions</h2><p className="text-[11px] text-slate-500">Only published versions are executable.</p></div>
          <button type="button" className="text-xs underline" onClick={() => void load()} disabled={busy}>Refresh</button>
        </div>
        {templates.length === 0 && <p className="text-xs text-slate-500">{busy ? 'Loading…' : 'No templates found.'}</p>}
        <div className="space-y-2">
          {templates.map((template) => (
            <button type="button" key={template.id} onClick={() => setSelectedId(template.id)} className={`w-full text-left border p-3 ${selectedId === template.id ? 'border-blue-500 bg-blue-50' : 'border-slate-200'}`}>
              <div className="flex justify-between gap-2"><span className="font-bold text-xs">{template.code} · v{template.version}</span><span className="text-[10px] font-bold">{template.status}</span></div>
              <p className="text-xs mt-1">{template.name}</p>
              <p className="text-[10px] text-slate-500 mt-1">{template.steps.length} steps · {template.transitions.length} transitions</p>
            </button>
          ))}
        </div>
      </section>

      <section className="bg-white border border-slate-200 p-4 lg:col-span-2 space-y-4">
        {error && <div className="border border-red-200 bg-red-50 text-red-800 px-3 py-2 text-xs font-semibold">{error}</div>}
        {!selected && <p className="text-sm text-slate-500">Select a workflow version to inspect it.</p>}
        {selected && <>
          {selected.retrospectiveApprovalRequired ? <div className="border border-amber-300 bg-amber-50 text-amber-900 px-3 py-2 text-xs font-semibold">Emergency publication is active. Normal publication is blocked until a second administrator records retrospective approval.</div> : null}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div><h2 className="font-extrabold">{selected.name}</h2><p className="text-xs text-slate-500">{selected.code} · version {selected.version} · {selected.status}</p><p className="text-[10px] text-slate-400 break-all">Hash: {selected.contentHash || '—'}</p></div>
            <div className="flex flex-wrap gap-2 text-xs">
              {selected.status === 'DRAFT' || selected.status === 'REJECTED' ? <button className="eq-btn2" disabled={busy} onClick={() => void action(async () => { await api(`/api/v2/workflows/templates/${selected.id}/propose`, { method: 'POST' }); })}>Propose</button> : null}
              {selected.status === 'IN_REVIEW' ? <><button className="eq-btn2" disabled={busy} onClick={() => review('APPROVED')}>Approve</button><button className="eq-btn2" disabled={busy} onClick={() => review('REJECTED')}>Reject</button></> : null}
              {selected.status === 'APPROVED' ? <button className="eq-btn" disabled={busy} onClick={() => publish(false)}>Publish</button> : null}
              {selected.status === 'IN_REVIEW' || selected.status === 'APPROVED' ? <button className="eq-btn2" disabled={busy} onClick={() => publish(true)}>Emergency publish</button> : null}
              {selected.retrospectiveApprovalRequired ? <button className="eq-btn" disabled={busy} onClick={retrospectiveApprove}>Retrospective approve</button> : null}
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-3">
            <div className="border border-slate-200 p-3"><h3 className="text-xs font-extrabold mb-2">Steps and handlers</h3><div className="space-y-1">{selected.steps.map((step) => <div key={step.stepCode} className="flex justify-between gap-2 text-[11px] border-b border-slate-100 py-1"><span className="font-semibold">{step.sortOrder}. {step.name} <span className="text-slate-400">({step.stepCode})</span></span><span className="text-slate-500">{step.handlerCode || 'LEGACY_ORCHESTRATOR'}{step.isTerminal ? ' · END' : ''}</span></div>)}</div></div>
            <div className="border border-slate-200 p-3"><h3 className="text-xs font-extrabold mb-2">Transition simulator</h3><select value={simulatorStep} onChange={(e) => setSimulatorStep(e.target.value)} className="w-full border border-slate-300 px-2 py-1 text-xs mb-2">{selected.steps.map((step) => <option key={step.stepCode} value={step.stepCode}>{step.stepCode}</option>)}</select>{outgoing.length ? outgoing.map((transition) => <div key={transition.transitionCode} className="flex justify-between text-[11px] py-1"><span className="font-semibold">{transition.transitionCode}</span><span className="text-slate-600">→ {transition.toStepCode}</span></div>) : <p className="text-[11px] text-slate-500">No outgoing transitions.</p>}</div>
          </div>
        </>}
      </section>
    </div>
    <WorkflowRejectReasonsAdmin token={token} />
    <WorkflowNotificationSwitches token={token} />
    </div>
  );
};
