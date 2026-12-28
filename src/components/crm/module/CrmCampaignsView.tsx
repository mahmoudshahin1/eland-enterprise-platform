import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { crmApi, type CrmCampaignRow } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, FormModal, Select, Table, TBody, Td, Th, THead, Tr, type BadgeTone } from '../../ui';
import { TABLE_IN_CARD, day, moneyK, words } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';

const TYPES = [['EMAIL', 'Email'], ['EVENT', 'Event / trade show'], ['PRICE_LIST', 'Price-list mailing'], ['WEBINAR', 'Webinar'], ['OTHER', 'Other']] as const;
const STATUSES = ['DRAFT', 'SCHEDULED', 'RUNNING', 'COMPLETED'];
const STATUS_TONE: Record<string, BadgeTone> = { DRAFT: 'neutral', SCHEDULED: 'warning', RUNNING: 'info', COMPLETED: 'success' };
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '—');
const statusOptions = STATUSES.map((s) => <option key={s} value={s}>{words(s)}</option>);

export function CrmCampaignsView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [rows, setRows] = useState<CrmCampaignRow[]>([]);
  const [adding, setAdding] = useState(false);
  const [edit, setEdit] = useState<CrmCampaignRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    crmApi
      .campaigns(jwtToken)
      .then((r) => {
        setRows(r.campaigns);
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load campaigns.'));
  }, [jwtToken]);
  useEffect(load, [load]);

  const saved = () => {
    setAdding(false);
    setEdit(null);
    load();
  };

  return (
    <CrmPage
      nav={nav}
      section="campaigns"
      title="Campaigns"
      description="Leads created with a campaign are counted here, with the pipeline and won value of the opportunities they became."
      actions={<Button onClick={() => setAdding(true)}>+ New campaign</Button>}
    >
      {error ? <ErrorState title={error} /> : null}
      {rows.length === 0 ? <EmptyState title="No campaigns yet." /> : (
        <Card title="Campaigns" flushBody>
          <Table className={TABLE_IN_CARD} minWidth={980}>
            <THead><Tr><Th>Campaign</Th><Th>Type</Th><Th>Status</Th><Th numeric>Sent</Th><Th numeric>Opened</Th><Th numeric>Clicked</Th><Th numeric>Leads</Th><Th numeric>Pipeline</Th><Th numeric>Won</Th><Th><span className="sr-only">Results</span></Th></Tr></THead>
            <TBody>
              {rows.map((c) => (
                <Tr key={c.id}>
                  <Td><strong className="font-semibold">{c.name}</strong><span className="block text-[12px] text-muted">{day(c.startDate)}{c.audience ? ` · ${c.audience}` : ''}</span></Td>
                  <Td>{TYPES.find(([k]) => k === c.type)?.[1] || c.type}</Td>
                  <Td><Badge tone={STATUS_TONE[c.status]}>{words(c.status)}</Badge></Td>
                  <Td numeric>{c.sent || '—'}</Td>
                  <Td numeric>{pct(c.opened, c.sent)}</Td>
                  <Td numeric>{pct(c.clicked, c.sent)}</Td>
                  <Td numeric>{c.leadCount}</Td>
                  <Td numeric>{moneyK(c.pipelineValue)}</Td>
                  <Td numeric>{moneyK(c.wonValue)}</Td>
                  <Td className="whitespace-nowrap"><button type="button" className="eq-link" onClick={() => setEdit(c)}>Update results</button></Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        </Card>
      )}
      {adding ? <NewCampaignDialog onClose={() => setAdding(false)} onSaved={saved} /> : null}
      {edit ? <CampaignResultsDialog campaign={edit} onClose={() => setEdit(null)} onSaved={saved} /> : null}
    </CrmPage>
  );
}

const BLANK = { name: '', type: 'EMAIL', status: 'DRAFT', startDate: '', budget: '', audience: '' };

function NewCampaignDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { jwtToken } = useAuth();
  const [form, setForm] = useState({ ...BLANK });
  const [error, setError] = useState<string | null>(null);
  const set = (key: keyof typeof BLANK) => (e: { target: { value: string } }) => setForm({ ...form, [key]: e.target.value });
  const save = () =>
    crmApi
      .createCampaign(jwtToken, { ...form, startDate: form.startDate || null, budget: form.budget || null })
      .then(onSaved)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not save.'));
  return (
    <FormModal
      open
      onClose={onClose}
      title="New campaign"
      widthClassName="max-w-[720px]"
      footer={
        <>
          <Button disabled={!form.name.trim()} onClick={() => void save()}>Save</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      <Field label="Name" required htmlFor="new-campaign-name"><Input id="new-campaign-name" value={form.name} onChange={set('name')} /></Field>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Type" htmlFor="new-campaign-type"><Select id="new-campaign-type" value={form.type} onChange={set('type')}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Status" htmlFor="new-campaign-status"><Select id="new-campaign-status" value={form.status} onChange={set('status')}>{statusOptions}</Select></Field>
        <Field label="Start date" htmlFor="new-campaign-start"><Input id="new-campaign-start" type="date" value={form.startDate} onChange={set('startDate')} /></Field>
        <Field label="Budget (USD)" htmlFor="new-campaign-budget"><Input id="new-campaign-budget" value={form.budget} onChange={set('budget')} /></Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Audience" htmlFor="new-campaign-audience"><Input id="new-campaign-audience" value={form.audience} onChange={set('audience')} placeholder="e.g. consultants in KSA, UAE and Qatar" /></Field>
      </div>
    </FormModal>
  );
}

function CampaignResultsDialog({ campaign, onClose, onSaved }: { campaign: CrmCampaignRow; onClose: () => void; onSaved: () => void }) {
  const { jwtToken } = useAuth();
  const [form, setForm] = useState({ status: campaign.status, sent: campaign.sent, opened: campaign.opened, clicked: campaign.clicked });
  const [error, setError] = useState<string | null>(null);
  const save = () =>
    crmApi
      .updateCampaign(jwtToken, campaign.id, form)
      .then(onSaved)
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not save.'));
  return (
    <FormModal
      open
      onClose={onClose}
      title={`Results · ${campaign.name}`}
      widthClassName="max-w-[500px]"
      footer={
        <>
          <Button onClick={() => void save()}>Save</Button>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
        </>
      }
    >
      {error ? <ErrorState title={error} /> : null}
      <Field label="Status" htmlFor="campaign-status"><Select id="campaign-status" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{statusOptions}</Select></Field>
      <div className="grid grid-cols-1 gap-3">
        {(['sent', 'opened', 'clicked'] as const).map((k) => (
          <Field key={k} label={words(k)} htmlFor={`campaign-${k}`}><Input id={`campaign-${k}`} inputMode="numeric" value={String(form[k])} onChange={(e) => setForm({ ...form, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></Field>
        ))}
      </div>
      <p className="eq-muted">Enter sent / opened / clicked from your mailing tool until Microsoft 365 is connected.</p>
    </FormModal>
  );
}
