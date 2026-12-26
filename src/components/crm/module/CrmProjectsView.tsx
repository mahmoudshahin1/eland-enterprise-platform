import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PROJECT_PHASE_LABELS, CRM_PROJECT_PHASES } from '../../../domain/crmModule';
import { crmApi, type CrmProjectRow } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, FormModal, Select, Table, Tabs, TBody, Td, Th, THead, Tr, type BadgeTone } from '../../ui';
import { TABLE_IN_CARD, day, money } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';
import { CrmProjectDetail } from './CrmProjectDetail';

const PHASE_TONE: Record<string, BadgeTone> = { ANNOUNCED: 'info', DESIGN: 'info', TENDER_OPEN: 'warning', EVALUATION: 'info', AWARDED: 'success', LOST: 'neutral', CANCELLED: 'neutral' };
const phaseLabel = (p: string) => CRM_PROJECT_PHASE_LABELS[p as keyof typeof CRM_PROJECT_PHASE_LABELS] || p;
const ALL = 'all';

/** Red once the day of the deadline has passed, amber in its last 14 days and on the day itself. */
function deadlineTone(date: string | null): BadgeTone | null {
  if (!date) return null;
  const deadline = new Date(date);
  const left = deadline.getTime() - Date.now();
  if (left < 0) return deadline.toDateString() === new Date().toDateString() ? 'near' : 'late';
  return left < 14 * 86_400_000 ? 'near' : null;
}

export function CrmProjectsView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [phase, setPhase] = useState('');
  const [rows, setRows] = useState<CrmProjectRow[]>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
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
  const update = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await crmApi.updateProject(jwtToken, sel!.id, body);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <CrmPage nav={nav} section="projects" title="Projects & tenders" actions={<Button onClick={() => setAdding(true)}>+ New project</Button>}>
      {error ? <ErrorState title={error} /> : null}
      <Card title="Projects" flushBody>
        <Tabs
          label="Phase"
          className="mt-1 px-2"
          items={[{ id: ALL, label: 'All' }, ...CRM_PROJECT_PHASES.slice(0, 5).map((p) => ({ id: p, label: CRM_PROJECT_PHASE_LABELS[p] }))]}
          activeId={phase || ALL}
          onChange={(id) => setPhase(id === ALL ? '' : id)}
        />
        {rows.length === 0 ? <EmptyState title="No projects yet." hint="Add the projects and tenders the team is following." className="m-4" /> : (
          <Table className={`${TABLE_IN_CARD} max-h-[600px]`} minWidth={860}>
            <THead><Tr><Th>Project</Th><Th>End client</Th><Th>Consultant · EPC</Th><Th>Scope</Th><Th>Phase</Th><Th>Next deadline</Th></Tr></THead>
            <TBody>
              {rows.map((p) => {
                const tone = deadlineTone(p.nextDeadline);
                const deadline = p.nextDeadline ? `${day(p.nextDeadline)}${p.nextDeadlineLabel ? ` · ${p.nextDeadlineLabel}` : ''}` : '—';
                return (
                  <Tr key={p.id} className={p.id === selId ? 'bg-tint' : ''} aria-current={p.id === selId ? 'true' : undefined}>
                    <Td><button type="button" onClick={() => setSelId(p.id)} className="eq-link">{p.name}</button><span className="block text-[12px] text-muted">{[p.country, money(p.estimatedValue, p.currency)].filter(Boolean).join(' · ')}</span></Td>
                    <Td>{p.endClient || '—'}</Td>
                    <Td>{p.consultant || '—'}<span className="block text-[12px] text-muted">{p.epc}</span></Td>
                    <Td>{p.cableScope || '—'}</Td>
                    <Td><Badge tone={PHASE_TONE[p.phase]}>{phaseLabel(p.phase)}</Badge></Td>
                    <Td>{tone ? <Badge tone={tone}>{deadline}</Badge> : deadline}</Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        )}
      </Card>
      {sel ? <CrmProjectDetail project={sel} busy={busy} onUpdate={update} onOpenOpportunity={nav.openOpportunity} /> : null}
      {adding ? (
        <NewProjectDialog
          onClose={() => setAdding(false)}
          onSaved={() => {
            setAdding(false);
            load();
          }}
        />
      ) : null}
    </CrmPage>
  );
}

const BLANK = { name: '', country: '', endClient: '', consultant: '', epc: '', cableScope: '', phase: 'ANNOUNCED', estimatedValue: '', nextDeadline: '', nextDeadlineLabel: '' };

function NewProjectDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { jwtToken } = useAuth();
  const [form, setForm] = useState({ ...BLANK });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof BLANK) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  const save = async () => {
    setBusy(true);
    try {
      await crmApi.createProject(jwtToken, { ...form, estimatedValue: form.estimatedValue || null, nextDeadline: form.nextDeadline || null });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
      setBusy(false);
    }
  };
  const text = (key: keyof typeof BLANK, label: string, rest: { required?: boolean; placeholder?: string; type?: string; className?: string } = {}) => (
    <Field label={label} required={rest.required} htmlFor={`new-project-${key}`} className={rest.className}>
      <Input id={`new-project-${key}`} type={rest.type} value={form[key]} onChange={set(key)} placeholder={rest.placeholder} />
    </Field>
  );

  return (
    <FormModal
      open
      onClose={onClose}
      title="New project or tender"
      widthClassName="max-w-3xl"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button disabled={busy || !form.name.trim()} onClick={() => void save()}>Save</Button>
        </>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorState title={error} /> : null}
        <section aria-label="Project" className="space-y-2.5">
          <h3 className="eq-h2">Project</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {text('name', 'Project name', { required: true, className: 'sm:col-span-2' })}
            {text('country', 'Country')}
            <Field label="Phase" htmlFor="new-project-phase"><Select id="new-project-phase" value={form.phase} onChange={set('phase')}>{CRM_PROJECT_PHASES.map((p) => <option key={p} value={p}>{CRM_PROJECT_PHASE_LABELS[p]}</option>)}</Select></Field>
            {text('estimatedValue', 'Est. cable value (USD)')}
            {text('cableScope', 'Cable scope', { placeholder: 'MV 33 kV, LV, control…' })}
          </div>
        </section>
        <section aria-label="Parties" className="space-y-2.5">
          <h3 className="eq-h2">Parties</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {text('endClient', 'Owner / end client')}
            {text('consultant', 'Consultant')}
            {text('epc', 'EPC / bidders')}
          </div>
        </section>
        <section aria-label="Deadline" className="space-y-2.5">
          <h3 className="eq-h2">Deadline</h3>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {text('nextDeadline', 'Next deadline', { type: 'date' })}
            {text('nextDeadlineLabel', 'Deadline is for', { placeholder: 'Bid submission' })}
          </div>
        </section>
      </div>
    </FormModal>
  );
}
