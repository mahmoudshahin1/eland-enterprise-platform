import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowRight, Check, RefreshCw, Upload } from 'lucide-react';
import { Button, Card, Field, Modal, Table, TBody, Tabs, Td, Textarea, Th, THead } from '../ui';
import { Failure, Note, SelectField, StateBadge } from './admin/AdminParts';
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

const SECTIONS = [
  { id: 'versions', label: 'Workflow versions' },
  { id: 'reasons', label: 'Reject reasons' },
  { id: 'notifications', label: 'Workflow notifications' },
];

/** The steps that ask for a comment first, with the words they ask in. */
const DECISIONS = {
  approve: { title: 'Approve', label: 'Approval comment (optional)', required: 0 },
  reject: { title: 'Reject', label: 'Rejection comment (required)', required: 1 },
  emergency: { title: 'Emergency publish', label: 'Emergency reason (minimum 20 characters)', required: 20 },
  retrospective: { title: 'Retrospective approve', label: 'Retrospective approval comment (optional)', required: 0 },
} as const;
type Decision = keyof typeof DECISIONS;

export const WorkflowAdministrationPanel: React.FC<{ token: string | null }> = ({ token }) => {
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [simulatorStep, setSimulatorStep] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [section, setSection] = useState('versions');
  const [decision, setDecision] = useState<Decision | null>(null);
  const [comment, setComment] = useState('');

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

  const post = (step: string, body?: unknown) =>
    void action(async () => {
      if (selected) await api(`/api/v2/workflows/templates/${selected.id}/${step}`, { method: 'POST', ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    });
  const open = (next: Decision) => {
    setComment('');
    setDecision(next);
  };
  const enough = decision !== null && comment.trim().length >= DECISIONS[decision].required;
  const confirm = () => {
    if (!decision || !enough) return;
    if (decision === 'approve') post('review', { decision: 'APPROVED', comment });
    if (decision === 'reject') post('review', { decision: 'REJECTED', comment });
    if (decision === 'emergency') post('publish', { emergency: true, reason: comment });
    if (decision === 'retrospective') post('retrospective-approve', { comment });
    setDecision(null);
  };

  if (!token) return <Note>Sign in to manage workflow templates.</Note>;

  const mayPropose = selected?.status === 'DRAFT' || selected?.status === 'REJECTED';
  const inReview = selected?.status === 'IN_REVIEW';
  const approved = selected?.status === 'APPROVED';
  const identity = selected ? `${selected.code} · version ${selected.version}` : '';

  return (
    <div className="space-y-4">
      <Tabs label="Workflow sections" items={SECTIONS} activeId={section} onChange={setSection} />

      {/* All three stay on the page, so what a reader typed or picked in one is still there when they come back to it. */}
      <div hidden={section !== 'versions'}>
        <div className="space-y-4">
          <Failure message={error} />
          <div className="grid items-start gap-4 lg:grid-cols-2">
            <div className="min-w-0 space-y-4">
              <Card
                title="Workflow versions"
                subtitle="Only published versions are executable."
                action={
                  <Button size="sm" variant="secondary" leadingIcon={RefreshCw} onClick={() => void load()} disabled={busy}>
                    Refresh
                  </Button>
                }
              >
                {templates.length === 0 && <p className="eq-muted">{busy ? 'Loading…' : 'No templates found.'}</p>}
                <ul className="divide-y divide-line">
                  {templates.map((template) => (
                    <li key={template.id} className="py-1">
                      <button
                        type="button"
                        aria-pressed={selectedId === template.id}
                        onClick={() => setSelectedId(template.id)}
                        className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-field px-3 py-2 text-left ${selectedId === template.id ? 'bg-tint' : 'hover:bg-brand-50'}`}
                      >
                        <span className="min-w-0">
                          <span className="block break-words text-[14px] font-semibold text-ink">
                            {template.code} · v{template.version}
                          </span>
                          <span className="eq-muted block">
                            {template.name} · {template.steps.length} steps · {template.transitions.length} transitions
                          </span>
                        </span>
                        <StateBadge state={template.status} />
                      </button>
                    </li>
                  ))}
                </ul>
              </Card>

              {selected && (
                <Card title="Transition simulator">
                  <div className="space-y-3">
                    <SelectField label="Step" value={simulatorStep} onChange={(e) => setSimulatorStep(e.target.value)}>
                      {selected.steps.map((step) => (
                        <option key={step.stepCode} value={step.stepCode}>
                          {step.stepCode}
                        </option>
                      ))}
                    </SelectField>
                    {outgoing.length === 0 && <p className="eq-muted">No outgoing transitions.</p>}
                    <ul className="divide-y divide-line text-[14px]">
                      {outgoing.map((transition) => (
                        <li key={transition.transitionCode} className="flex flex-wrap items-center gap-2 py-2">
                          <span className="font-semibold text-ink">{transition.transitionCode}</span>
                          <ArrowRight className="h-4 w-4 text-muted" aria-label="leads to" />
                          <span className="text-muted">{transition.toStepCode}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </Card>
              )}
            </div>

            <div className="min-w-0 space-y-4">
              {!selected && <p className="eq-muted">Select a workflow version to inspect it.</p>}
              {selected && (
                <>
                  {selected.retrospectiveApprovalRequired ? (
                    <Note tone="check">Emergency publication is active. Normal publication is blocked until a second administrator records retrospective approval.</Note>
                  ) : null}
                  <Card title={selected.name} subtitle={identity} action={<StateBadge state={selected.status} />}>
                    <div className="space-y-4">
                      <p className="eq-muted break-all">
                        Hash: <span className="font-semibold text-ink">{selected.contentHash || '—'}</span>
                      </p>
                      <div className="flex flex-wrap gap-2 empty:hidden">
                        {mayPropose && (
                          <Button leadingIcon={Check} disabled={busy} onClick={() => post('propose')}>
                            Propose
                          </Button>
                        )}
                        {inReview && (
                          <>
                            <Button leadingIcon={Check} disabled={busy} onClick={() => open('approve')}>
                              Approve
                            </Button>
                            <Button variant="secondary" disabled={busy} onClick={() => open('reject')}>
                              Reject
                            </Button>
                          </>
                        )}
                        {approved && (
                          <Button leadingIcon={Upload} disabled={busy} onClick={() => post('publish', { emergency: false })}>
                            Publish
                          </Button>
                        )}
                        {(inReview || approved) && (
                          <Button variant="secondary" disabled={busy} onClick={() => open('emergency')}>
                            Emergency publish
                          </Button>
                        )}
                        {selected.retrospectiveApprovalRequired ? (
                          <Button leadingIcon={Check} disabled={busy} onClick={() => open('retrospective')}>
                            Retrospective approve
                          </Button>
                        ) : null}
                      </div>
                    </div>
                  </Card>
                  <Card title="Steps and handlers" flushBody>
                    <Table className="mt-3 border-0 shadow-none">
                      <THead>
                        <tr>
                          <Th>Step</Th>
                          <Th>Handler</Th>
                        </tr>
                      </THead>
                      <TBody>
                        {selected.steps.map((step) => (
                          <tr key={step.stepCode}>
                            <Td>
                              <span className="block font-semibold">
                                {step.sortOrder}. {step.name}
                              </span>
                              <span className="block text-[12px] text-muted">{step.stepCode}</span>
                            </Td>
                            <Td className="text-[13px]">
                              {step.handlerCode || 'LEGACY_ORCHESTRATOR'}
                              {step.isTerminal ? ' · END' : ''}
                            </Td>
                          </tr>
                        ))}
                      </TBody>
                    </Table>
                  </Card>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <div hidden={section !== 'reasons'}>
        <WorkflowRejectReasonsAdmin token={token} />
      </div>
      <div hidden={section !== 'notifications'}>
        <WorkflowNotificationSwitches token={token} />
      </div>

      <Modal
        open={decision !== null}
        onClose={() => setDecision(null)}
        title={decision && DECISIONS[decision].title}
        widthClassName="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDecision(null)}>
              Cancel
            </Button>
            <Button leadingIcon={Check} disabled={busy || !enough} onClick={confirm}>
              {decision && DECISIONS[decision].title}
            </Button>
          </>
        }
      >
        {decision && selected && (
          <>
            <p className="eq-muted">
              {selected.name} · {identity}
            </p>
            <Field label={DECISIONS[decision].label} htmlFor="workflow-decision-comment">
              <Textarea id="workflow-decision-comment" rows={4} value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
          </>
        )}
      </Modal>
    </div>
  );
};
