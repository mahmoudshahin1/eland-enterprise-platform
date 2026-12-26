import React, { useState } from 'react';
import { X } from 'lucide-react';
import { CRM_PROJECT_PHASE_LABELS, CRM_PROJECT_PHASES, CRM_STAGE_LABELS } from '../../../domain/crmModule';
import type { CrmProjectRow } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, Field, Input, Select } from '../../ui';
import { STAGE_TONE, day } from './crmUi';

/** The chosen project under the list: its phase and bidders, the tender calendar and the requirements. */
export function CrmProjectDetail({ project: p, busy, onUpdate, onOpenOpportunity }: {
  project: CrmProjectRow;
  busy: boolean;
  onUpdate: (body: Record<string, unknown>) => Promise<void>;
  onOpenOpportunity: (id: string) => void;
}) {
  const [requirement, setRequirement] = useState('');
  const [milestone, setMilestone] = useState({ date: '', label: '' });
  const milestones = p.milestones || [];
  const requirements = p.requirements || [];
  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-3">
      <div className="space-y-4">
        <Card title={p.name} subtitle={[p.number, p.endClient, p.country].filter(Boolean).join(' · ')}>
          <Field label="Phase" htmlFor="project-phase">
            <Select id="project-phase" value={p.phase} disabled={busy} onChange={(e) => void onUpdate({ phase: e.target.value })}>{CRM_PROJECT_PHASES.map((x) => <option key={x} value={x}>{CRM_PROJECT_PHASE_LABELS[x]}</option>)}</Select>
          </Field>
        </Card>
        <Card title="Opportunities (bidders we support)">
          {p.opportunities.length === 0 ? <p className="eq-muted">None linked. Open an opportunity and set its project, or create one per bidder from the pipeline.</p> : null}
          <ul className="divide-y divide-line text-[14px]">
            {p.opportunities.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                <button type="button" onClick={() => onOpenOpportunity(o.id)} className="eq-link min-w-0">{o.customer.name} · {o.name}</button>
                <Badge tone={STAGE_TONE[o.stage]}>{CRM_STAGE_LABELS[o.stage as keyof typeof CRM_STAGE_LABELS]}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card title="Tender calendar">
        <ol className="divide-y divide-line text-[14px]">
          {milestones.map((m, i) => (
            <li key={i} className="flex items-center justify-between gap-3 py-2 first:pt-0">
              <span className="min-w-0"><span className="block font-semibold">{m.label}</span><span className="block text-[13px] text-muted">{day(m.date)}</span></span>
              <Button size="sm" variant="tertiary" className="!px-2" aria-label={`Remove ${m.label}`} onClick={() => void onUpdate({ milestones: milestones.filter((_, j) => j !== i) })}><X className="h-4 w-4" aria-hidden /></Button>
            </li>
          ))}
        </ol>
        <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${milestones.length ? 'mt-3 border-t border-line pt-4' : ''}`}>
          <Field label="Milestone date" htmlFor="milestone-date"><Input id="milestone-date" type="date" value={milestone.date} onChange={(e) => setMilestone({ ...milestone, date: e.target.value })} /></Field>
          <Field label="Milestone" htmlFor="milestone-label"><Input id="milestone-label" value={milestone.label} onChange={(e) => setMilestone({ ...milestone, label: e.target.value })} placeholder="Bid due, clarification, award…" /></Field>
        </div>
        <div className="mt-3 flex justify-end">
          <Button variant="secondary" disabled={!milestone.date || !milestone.label.trim()} onClick={() => void onUpdate({ milestones: [...milestones, milestone].sort((a, b) => a.date.localeCompare(b.date)) }).then(() => setMilestone({ date: '', label: '' }))}>Add</Button>
        </div>
      </Card>

      <Card title="Requirements checklist">
        <div className="space-y-2.5 text-[14px]">
          {requirements.map((r, i) => (
            <label key={i} className="flex items-center gap-2"><input type="checkbox" checked={r.done} onChange={() => void onUpdate({ requirements: requirements.map((x, j) => (j === i ? { ...x, done: !x.done } : x)) })} /> {r.label}</label>
          ))}
        </div>
        <div className={requirements.length ? 'mt-3 border-t border-line pt-4' : ''}>
          <Field label="Requirement" htmlFor="new-requirement"><Input id="new-requirement" value={requirement} onChange={(e) => setRequirement(e.target.value)} placeholder="Type test certificate, bid bond, local content…" /></Field>
        </div>
        <div className="mt-3 flex justify-end">
          <Button variant="secondary" disabled={!requirement.trim()} onClick={() => void onUpdate({ requirements: [...requirements, { label: requirement.trim(), done: false }] }).then(() => setRequirement(''))}>Add</Button>
        </div>
      </Card>
    </div>
  );
}
