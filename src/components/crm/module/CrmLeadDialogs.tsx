import React, { useEffect, useState } from 'react';
import { BarChart3, TriangleAlert } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_LEAD_SOURCES, CRM_PIPELINE_LABELS, CRM_PIPELINES, CRM_SEGMENTS, scoreLead } from '../../../domain/crmModule';
import { listCrmAccounts, type CrmAccountRow } from '../../../services/crmApiService';
import { crmApi, type CrmLeadRow } from '../../../services/crmModuleApiService';
import { Button, ErrorState, Field, Input, FormGroup, FormModal, Select, Textarea } from '../../ui';
import { words } from './crmUi';

const BLANK = { company: '', contactName: '', email: '', phone: '', country: '', segment: 'EPC contractor', source: 'Website form', need: '', estimatedValue: '', ownerName: '', campaignId: '' };
type Duplicates = { customers: Array<{ id: string; name: string; code: string }>; leads: Array<{ id: string; number: string; company: string; status: string }> };

/** Runs one save: the button is off meanwhile and a refusal stays in the dialog. */
function useSave() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, run };
}

const Group: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <FormGroup title={title}>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
  </FormGroup>
);

export function NewLeadDialog({ onClose, onSaved }: { onClose: () => void; onSaved: (leadId: string) => void }) {
  const { jwtToken } = useAuth();
  const [form, setForm] = useState({ ...BLANK });
  const [dups, setDups] = useState<Duplicates | null>(null);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  const { busy, error, run } = useSave();
  const set = (key: keyof typeof BLANK) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });

  useEffect(() => {
    crmApi.campaigns(jwtToken).then((r) => setCampaigns(r.campaigns)).catch(() => setCampaigns([]));
  }, [jwtToken]);

  const save = (allowDuplicate = false) =>
    run(async () => {
      const r = await crmApi.createLead(jwtToken, { ...form, campaignId: form.campaignId || null, ownerName: form.ownerName === '' ? undefined : form.ownerName, allowDuplicate });
      if ('duplicates' in r) setDups(r.duplicates);
      else onSaved(r.lead.id);
    });
  const score = scoreLead({ ...form, estimatedValue: Number(form.estimatedValue.replace(/,/g, '')) || null });

  return (
    <FormModal
      open
      onClose={onClose}
      title="New lead"
      widthClassName="max-w-[720px]"
      footer={
        <>
          {dups ? <Button onClick={() => void save(true)} disabled={busy}>Save anyway</Button> : <Button disabled={busy || !form.company.trim() || !form.contactName.trim()} onClick={() => void save(false)}>Save lead</Button>}
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorState title={error} /> : null}
        {dups ? (
          <p role="alert" className="flex gap-2 rounded-field border border-warning-500 bg-warning-50 px-4 py-3 text-[14px] text-ink">
            <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning-600" aria-hidden />
            <span>
              <strong className="block">Possible duplicate.</strong>
              {dups.customers.map((c) => `account ${c.name} (${c.code})`).concat(dups.leads.map((l) => `lead ${l.number} ${l.company} (${words(l.status)})`)).join('; ')}.
            </span>
          </p>
        ) : null}
        <Group title="Company">
          <Field label="Company" required htmlFor="new-lead-company"><Input id="new-lead-company" value={form.company} onChange={set('company')} /></Field>
          <Field label="Country" htmlFor="new-lead-country"><Input id="new-lead-country" value={form.country} onChange={set('country')} /></Field>
          <Field label="Segment" htmlFor="new-lead-segment"><Select id="new-lead-segment" value={form.segment} onChange={set('segment')}>{CRM_SEGMENTS.map((s) => <option key={s}>{s}</option>)}</Select></Field>
        </Group>
        <Group title="Contact">
          <Field label="Contact name" required htmlFor="new-lead-contact"><Input id="new-lead-contact" value={form.contactName} onChange={set('contactName')} /></Field>
          <Field label="Email" htmlFor="new-lead-email"><Input id="new-lead-email" type="email" value={form.email} onChange={set('email')} /></Field>
          <Field label="Phone" htmlFor="new-lead-phone"><Input id="new-lead-phone" type="tel" value={form.phone} onChange={set('phone')} /></Field>
        </Group>
        <Group title="Request">
          <Field label="Source" htmlFor="new-lead-source"><Select id="new-lead-source" value={form.source} onChange={set('source')}>{CRM_LEAD_SOURCES.map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Estimated value (USD)" htmlFor="new-lead-value"><Input id="new-lead-value" inputMode="decimal" value={form.estimatedValue} onChange={set('estimatedValue')} /></Field>
          <Field label="Campaign" htmlFor="new-lead-campaign"><Select id="new-lead-campaign" value={form.campaignId} onChange={set('campaignId')}><option value="">—</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</Select></Field>
          <Field label="Need / interest" htmlFor="new-lead-need" className="sm:col-span-2"><Textarea id="new-lead-need" rows={2} value={form.need} onChange={set('need')} placeholder="e.g. 18/30 kV 1×400 mm² Al for a solar plant, ~40 km, Q2 2027" /></Field>
          <label className="flex items-center gap-2 text-[14px] sm:col-span-2"><input type="checkbox" checked={form.ownerName === ''} onChange={(e) => setForm({ ...form, ownerName: e.target.checked ? '' : 'unassigned' })} /> Assign to me (untick to leave it in the unassigned queue)</label>
        </Group>
        <p className="eq-panel eq-panel-pad flex items-center gap-2 text-[14px]"><BarChart3 className="h-4 w-4 text-brand-500" aria-hidden /> Score preview: <strong>{score}</strong> / 100</p>
      </div>
    </FormModal>
  );
}

export function ConvertLeadDialog({ lead, onClose, onConverted }: { lead: CrmLeadRow; onClose: () => void; onConverted: (opportunityId: string) => void }) {
  const { jwtToken } = useAuth();
  const [form, setForm] = useState(() => ({
    mode: 'new' as 'new' | 'existing',
    customerId: '',
    name: `${lead.company} — ${(lead.need || 'new opportunity').slice(0, 60)}`,
    pipeline: 'PROJECTS',
    value: lead.estimatedValue == null ? '' : String(lead.estimatedValue),
    close: '',
    role: 'Buyer',
  }));
  const [accounts, setAccounts] = useState<CrmAccountRow[]>([]);
  const { busy, error, run } = useSave();
  const existing = form.mode === 'existing';

  useEffect(() => {
    if (existing && !accounts.length) listCrmAccounts(jwtToken, '').then(setAccounts).catch(() => setAccounts([]));
  }, [existing, accounts.length, jwtToken]);

  const convert = () =>
    run(async () => {
      const r = await crmApi.convertLead(jwtToken, lead.id, {
        customerId: existing ? form.customerId : undefined,
        opportunityName: form.name,
        pipeline: form.pipeline,
        estimatedValue: form.value || null,
        expectedCloseDate: form.close || null,
        contactRole: form.role || null,
      });
      onClose();
      onConverted(r.opportunity.id);
    });

  return (
    <FormModal
      open
      onClose={onClose}
      title={`Convert ${lead.company}`}
      widthClassName="max-w-[720px]"
      footer={
        <>
          <Button disabled={busy || (existing && !form.customerId)} onClick={() => void convert()}>Convert</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      <div className="space-y-5">
        {error ? <ErrorState title={error} /> : null}
        <FormGroup title="Customer">
          <fieldset className="space-y-2 text-[14px]">
            <legend className="eq-label mb-1">Account</legend>
            <label className={`flex items-start gap-2 rounded-field border px-3 py-2 ${existing ? 'border-line' : 'border-brand-500 bg-tint'}`}><input type="radio" className="mt-1" checked={!existing} onChange={() => setForm({ ...form, mode: 'new' })} /> New account (created as an inactive prospect; Administration activates it before quoting)</label>
            <label className={`flex items-start gap-2 rounded-field border px-3 py-2 ${existing ? 'border-brand-500 bg-tint' : 'border-line'}`}><input type="radio" className="mt-1" checked={existing} onChange={() => setForm({ ...form, mode: 'existing' })} /> Existing account</label>
          </fieldset>
          {existing ? (
            <Field label="Choose account" htmlFor="convert-account">
              <Select id="convert-account" value={form.customerId} onChange={(e) => setForm({ ...form, customerId: e.target.value })}>
                <option value="">Choose account…</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.code})</option>)}
              </Select>
            </Field>
          ) : null}
        </FormGroup>
        <FormGroup title="Opportunity">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Opportunity name" htmlFor="convert-name" className="sm:col-span-2"><Input id="convert-name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></Field>
            <Field label="Pipeline" htmlFor="convert-pipeline"><Select id="convert-pipeline" value={form.pipeline} onChange={(e) => setForm({ ...form, pipeline: e.target.value })}>{CRM_PIPELINES.map((p) => <option key={p} value={p}>{CRM_PIPELINE_LABELS[p]}</option>)}</Select></Field>
            <Field label="Value (USD)" htmlFor="convert-value"><Input id="convert-value" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></Field>
            <Field label="Expected close" htmlFor="convert-close"><Input id="convert-close" type="date" value={form.close} onChange={(e) => setForm({ ...form, close: e.target.value })} /></Field>
            <Field label="Contact role" htmlFor="convert-role"><Select id="convert-role" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>{['Buyer', 'Decision maker', 'Technical approver', 'Payment approver', 'Influencer'].map((r) => <option key={r}>{r}</option>)}</Select></Field>
          </div>
        </FormGroup>
      </div>
    </FormModal>
  );
}
