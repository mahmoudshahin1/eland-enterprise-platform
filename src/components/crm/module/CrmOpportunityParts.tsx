import React, { useEffect, useState } from 'react';
import { CheckSquare, MapPin, Mail, PencilLine, Phone, Users } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_PIPELINE_LABELS, CRM_PIPELINES } from '../../../domain/crmModule';
import { crmApi, type CrmActivityRow, type CrmOpp, type OpportunityDetailDto } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, KeyFacts, FormModal, Select, Table, Tabs, TBody, Td, Textarea, Th, THead, Tr, rowTone, type BadgeTone } from '../../ui';
import { CREDIT_TONE, NARROW_FACTS, TABLE_IN_CARD, day, dayTime, money, words } from './crmUi';

const COMPOSERS = [
  ['NOTE', 'Log note'],
  ['CALL', 'Log call'],
  ['EMAIL', 'Log email'],
  ['MEETING', 'Schedule meeting'],
  ['VISIT', 'Schedule site visit'],
  ['TASK', 'Schedule follow-up'],
] as const;
const ACTIVITY_ICON: Record<string, React.ComponentType<{ className?: string }>> = { NOTE: PencilLine, CALL: Phone, EMAIL: Mail, MEETING: Users, VISIT: MapPin, TASK: CheckSquare };

const quotationTone = (status: string): BadgeTone =>
  /REJECT|EXPIRED|CANCEL/.test(status) ? 'error' : /ACCEPTED|APPROVED|ISSUED/.test(status) ? 'success' : /DRAFT|PENDING|REVIEW/.test(status) ? 'warning' : 'neutral';

export function OpportunityQuotations({ detail: d }: { detail: OpportunityDetailDto }) {
  return (
    <Card title="Quotations" flushBody>
      {d.quotations.length === 0 ? (
        <EmptyState title={d.inquiry ? 'No quotation yet for this inquiry.' : 'Link an inquiry to see its quotations.'} className="m-4" />
      ) : (
        <Table raised className={TABLE_IN_CARD} minWidth={560}>
          <THead><Tr><Th>Quotation</Th><Th>Revision</Th><Th>Date</Th><Th numeric>Value</Th><Th>Status</Th></Tr></THead>
          <TBody>
            {d.quotations.map((q) => {
              const tone = quotationTone(q.status);
              return (
                <Tr key={q.id} tone={rowTone({ stopped: tone === 'error', done: tone === 'success', waiting: tone === 'warning' })}>
                  <Td className="font-semibold">{q.quotationNumber}</Td>
                  <Td>Rev {q.versionNo}</Td>
                  <Td>{day(q.createdAt)}</Td>
                  <Td numeric>{money(q.sellingPrice, q.currency)}</Td>
                  <Td><Badge tone={tone}>{words(q.status)}</Badge></Td>
                </Tr>
              );
            })}
          </TBody>
        </Table>
      )}
    </Card>
  );
}

export function LogOrSchedule({ opportunity: o, busy, act }: { opportunity: CrmOpp; busy: boolean; act: (fn: () => Promise<unknown>) => Promise<void> }) {
  const { jwtToken } = useAuth();
  const [composer, setComposer] = useState<(typeof COMPOSERS)[number][0]>('NOTE');
  const [text, setText] = useState('');
  const [due, setDue] = useState('');
  const scheduling = ['MEETING', 'VISIT', 'TASK'].includes(composer);

  const save = () =>
    act(async () => {
      const first = text.trim().split('\n')[0].slice(0, 200);
      // Logged notes, calls and emails are already done; scheduled items stay open until marked done.
      await crmApi.createActivity(jwtToken, { customerId: o.customerId, opportunityId: o.id, type: composer, subject: first, body: text.trim(), dueAt: scheduling ? due || null : null, completed: !scheduling });
      setText('');
      setDue('');
    });

  return (
    <Card title="Log or schedule" subtitle="Emails are logged here by hand until Microsoft 365 is connected.">
      <div className="space-y-3">
        <Tabs label="Log or schedule" items={COMPOSERS.map(([id, label]) => ({ id, label }))} activeId={composer} onChange={(id) => setComposer(id as typeof composer)} />
        <Field label="Text" htmlFor="activity-text">
          <Textarea id="activity-text" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder={composer === 'NOTE' ? 'Internal note for the sales team' : scheduling ? 'What needs to happen?' : 'What was discussed? Outcome?'} />
        </Field>
        <div className="flex flex-wrap items-end justify-between gap-3">
          {scheduling ? <Field label="Due" htmlFor="activity-due"><Input id="activity-due" type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} /></Field> : <span />}
          <Button variant="secondary" disabled={busy || !text.trim() || (scheduling && !due)} onClick={() => void save()}>{scheduling ? 'Schedule' : 'Save'}</Button>
        </div>
      </div>
    </Card>
  );
}

export function OpportunityTimeline({ activities }: { activities: CrmActivityRow[] }) {
  return (
    <Card title="Timeline">
      {activities.length === 0 ? <p className="eq-muted">No activity yet.</p> : (
        <ol className="divide-y divide-line">
          {activities.map((a) => {
            const Icon = ACTIVITY_ICON[a.type] ?? PencilLine;
            return (
              <li key={a.id} className="flex items-start gap-3 py-2.5 text-[14px] first:pt-0 last:pb-0">
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-field bg-tint text-brand-500" aria-hidden><Icon className="h-4 w-4" /></span>
                <span className="min-w-0 flex-1">
                  <strong className="font-semibold">{a.subject}</strong>
                  {a.body && a.body !== a.subject ? <span className="block whitespace-pre-line">{a.body}</span> : null}
                  <span className="block text-[13px] text-muted">{a.ownerName || a.createdBy} · {dayTime(a.createdAt)}{a.dueAt ? ` · due ${dayTime(a.dueAt)}` : ''}{a.completedAt ? ' · done' : ''}</span>
                </span>
                <Badge tone="info">{words(a.type)}</Badge>
              </li>
            );
          })}
        </ol>
      )}
    </Card>
  );
}

export function NextActivities({ activities, busy, onDone }: { activities: CrmActivityRow[]; busy: boolean; onDone: (id: string) => void }) {
  const open = activities.filter((a) => !a.completedAt && a.dueAt).sort((a, b) => String(a.dueAt).localeCompare(String(b.dueAt)));
  return (
    <Card title="Next activities">
      {open.length === 0 ? <p className="eq-muted">Nothing scheduled. Plan the next step.</p> : null}
      <ul className="divide-y divide-line">
        {open.map((a) => (
          <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-[14px] first:pt-0 last:pb-0">
            <span className="min-w-0"><strong className="font-semibold">{words(a.type)}</strong> · {a.subject}<span className="block text-[13px] text-muted">{dayTime(a.dueAt)}</span></span>
            <Button size="sm" variant="secondary" disabled={busy} onClick={() => onDone(a.id)}>Done</Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** The three cards beside the work: what the opportunity is linked to, the customer's credit and its people. */
export function OpportunityFacts({ detail: d, onOpenProjects }: { detail: OpportunityDetailDto; onOpenProjects: () => void }) {
  const o = d.opportunity;
  const f = d.finance;
  const contacts = o.customer?.contacts || [];
  return (
    <>
      <Card title="Details">
        <KeyFacts
          className={NARROW_FACTS}
          facts={[
            { label: 'Inquiry', value: d.inquiry ? `${d.inquiry.inquiryNumber} · ${words(d.inquiry.status)}` : '—' },
            { label: 'Quotation', value: o.quotationNumber || '—' },
            { label: 'Project', value: o.project ? <button type="button" className="eq-link" onClick={onOpenProjects}>{o.project.name}</button> : '—' },
            { label: 'Source', value: o.source || '—' },
            { label: 'Competitor', value: o.competitor || '—' },
            { label: 'Created', value: day(o.createdAt) },
          ]}
        />
      </Card>
      <Card title="Credit (Finance)">
        {f ? (
          <>
            <KeyFacts
              className={NARROW_FACTS}
              facts={[
                { label: 'Status', value: <Badge tone={CREDIT_TONE[f.credit.status]}>{f.credit.label}</Badge> },
                { label: 'Limit', value: money(f.creditLimit, f.currency) },
                { label: 'Used', value: money(f.creditUsed, f.currency) },
                { label: 'Overdue', value: money(f.overdueAmount, f.currency) },
              ]}
            />
            <p className="eq-muted mt-3">As of {day(f.asOfDate)} · source {f.source === 'EXCEL' ? 'Excel upload' : f.source === 'MANUAL' ? 'entered by Finance' : 'D365'}</p>
          </>
        ) : (
          <p className="eq-muted">No credit figures on file. Finance can add them under Finance data.</p>
        )}
      </Card>
      <Card title="Contacts">
        {contacts.length === 0 ? <p className="eq-muted">No contacts on the account.</p> : null}
        <ul className="divide-y divide-line text-[14px]">
          {contacts.map((c) => (
            <li key={c.id} className="py-2.5 first:pt-0 last:pb-0">
              <strong className="font-semibold">{c.name}</strong>{c.isPrimary ? ' · primary' : ''}{c.crmRole ? ` · ${c.crmRole}` : ''}
              <span className="block break-words text-[13px] text-muted">{[c.jobTitle, c.email, c.phone].filter(Boolean).join(' · ')}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}

export function EditOpportunityDialog({ opportunity: o, competitors, onClose, onSaved }: { opportunity: CrmOpp; competitors: string[]; onClose: () => void; onSaved: () => void }) {
  const { jwtToken } = useAuth();
  const [form, setForm] = useState(() => ({
    name: o.name,
    value: o.estimatedValue == null ? '' : String(o.estimatedValue),
    close: o.expectedCloseDate ? o.expectedCloseDate.slice(0, 10) : '',
    probability: o.probability == null ? '' : String(o.probability),
    pipeline: o.pipeline,
    competitor: o.competitor || '',
    projectId: o.projectId || '',
  }));
  const [projects, setProjects] = useState<Array<{ id: string; name: string }>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  useEffect(() => {
    crmApi.projects(jwtToken).then((r) => setProjects(r.projects)).catch(() => setProjects([]));
  }, [jwtToken]);

  const save = async () => {
    setBusy(true);
    try {
      await crmApi.updateOpportunity(jwtToken, o.id, { name: form.name, estimatedValue: form.value || null, expectedCloseDate: form.close || null, probability: form.probability === '' ? null : Number(form.probability), pipeline: form.pipeline, competitor: form.competitor || null, projectId: form.projectId || null });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
      setBusy(false);
    }
  };

  return (
    <FormModal
      open
      onClose={onClose}
      title={<>Edit details<span className="block font-normal text-muted">{o.number}</span></>}
      widthClassName="max-w-[720px]"
      footer={
        <>
          <Button disabled={busy} onClick={() => void save()}>Save</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Name" htmlFor="edit-opp-name" className="sm:col-span-2"><Input id="edit-opp-name" value={form.name} onChange={set('name')} /></Field>
        <Field label={`Value (${o.currency})`} htmlFor="edit-opp-value"><Input id="edit-opp-value" value={form.value} onChange={set('value')} /></Field>
        <Field label="Expected close" htmlFor="edit-opp-close"><Input id="edit-opp-close" type="date" value={form.close} onChange={set('close')} /></Field>
        <Field label="Probability % (blank = stage default)" htmlFor="edit-opp-probability"><Input id="edit-opp-probability" value={form.probability} onChange={set('probability')} /></Field>
        <Field label="Pipeline" htmlFor="edit-opp-pipeline"><Select id="edit-opp-pipeline" value={form.pipeline} onChange={set('pipeline')}>{CRM_PIPELINES.map((p) => <option key={p} value={p}>{CRM_PIPELINE_LABELS[p]}</option>)}</Select></Field>
        <Field label="Project / tender" htmlFor="edit-opp-project"><Select id="edit-opp-project" value={form.projectId} onChange={set('projectId')}><option value="">—</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</Select></Field>
        <Field label="Main competitor" htmlFor="edit-opp-competitor"><Select id="edit-opp-competitor" value={form.competitor} onChange={set('competitor')}><option value="">—</option>{competitors.map((c) => <option key={c}>{c}</option>)}</Select></Field>
      </div>
    </FormModal>
  );
}
