import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { CRM_LEAD_STATUSES } from '../../../domain/crmModule';
import { crmApi, type CrmLeadRow } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Select, Table, Tabs, TBody, Td, Th, THead, Tr, type BadgeTone } from '../../ui';
import { Bar, TABLE_IN_CARD, day, words } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';
import { ConvertLeadDialog, NewLeadDialog } from './CrmLeadDialogs';
import { CrmLeadDetail } from './CrmLeadDetail';

const STATUS_TONE: Record<string, BadgeTone> = { NEW: 'info', CONTACTED: 'warning', QUALIFIED: 'success', UNQUALIFIED: 'neutral', CONVERTED: 'success' };
const ALL = 'all';

export function CrmLeadsView({ nav }: { nav: CrmNav }) {
  const { jwtToken } = useAuth();
  const [params] = useSearchParams();
  const [status, setStatus] = useState('');
  const [source, setSource] = useState('');
  const [owner, setOwner] = useState(params.get('owner') || '');
  const [q, setQ] = useState('');
  const [leads, setLeads] = useState<CrmLeadRow[]>([]);
  const [sources, setSources] = useState<Array<{ source: string; count: number }>>([]);
  const [selId, setSelId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(params.get('new') === '1');
  const [converting, setConverting] = useState<CrmLeadRow | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    crmApi
      .leads(jwtToken, { status: status || undefined, source: source || undefined, q: q || undefined, owner: owner || undefined })
      .then((r) => {
        setLeads(r.leads);
        setSources(r.sources);
        setSelId((cur) => (cur && r.leads.some((l) => l.id === cur) ? cur : r.leads[0]?.id || null));
        setError(null);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load leads.'));
  }, [jwtToken, status, source, q, owner]);
  useEffect(() => {
    const t = window.setTimeout(load, 200);
    return () => window.clearTimeout(t);
  }, [load]);

  const sel = leads.find((l) => l.id === selId) || null;
  const total = sources.reduce((a, s) => a + s.count, 0);

  const patch = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      await crmApi.updateLead(jwtToken, sel!.id, body);
      load();
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The change could not be saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <CrmPage nav={nav} section="leads" title="Leads" description={`${total} leads`} actions={<Button onClick={() => setAdding(true)}>+ New lead</Button>}>
      <Card>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Search" htmlFor="lead-search"><Input id="lead-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Company, contact, email, number" /></Field>
          <Field label="Status" htmlFor="lead-status">
            <Select id="lead-status" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{CRM_LEAD_STATUSES.map((s) => <option key={s} value={s}>{words(s)}</option>)}</Select>
          </Field>
          <Field label="Owner" htmlFor="lead-owner">
            <Select id="lead-owner" value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Anyone</option><option value="unassigned">Unassigned</option></Select>
          </Field>
        </div>
      </Card>
      {error ? <ErrorState title={error} /> : null}

      <Card title="Leads" flushBody>
        <Tabs
          label="Lead source"
          className="mt-1 px-2"
          items={[{ id: ALL, label: `All leads ${total}` }, ...sources.map((s) => ({ id: s.source, label: `${s.source} ${s.count}` }))]}
          activeId={source || ALL}
          onChange={(id) => setSource(id === ALL ? '' : id)}
        />
        {leads.length === 0 ? <EmptyState title="No leads in this view." className="m-4" /> : (
          <Table className={`${TABLE_IN_CARD} max-h-[600px]`} minWidth={860}>
            <THead><Tr><Th>Lead</Th><Th>Company · segment</Th><Th>Source</Th><Th>Score</Th><Th>Status</Th><Th>Owner</Th><Th>Created</Th></Tr></THead>
            <TBody>
              {leads.map((l) => (
                <Tr key={l.id} className={l.id === selId ? 'bg-tint' : ''} aria-current={l.id === selId ? 'true' : undefined}>
                  <Td><button type="button" onClick={() => setSelId(l.id)} className="eq-link">{l.contactName}</button><span className="block text-[12px] text-muted">{l.number}</span></Td>
                  <Td>{l.company}<span className="block text-[12px] text-muted">{[l.segment, l.country].filter(Boolean).join(' · ')}</span></Td>
                  <Td>{l.source}</Td>
                  <Td><span className="flex items-center gap-2 tabular-nums"><span className="block w-14"><Bar pct={l.score} /></span>{l.score}</span></Td>
                  <Td><Badge tone={STATUS_TONE[l.status]}>{words(l.status)}</Badge></Td>
                  <Td>
                    {l.ownerName || 'Unassigned'}
                    {l.convertedOpportunityId ? <button type="button" className="eq-link block text-[13px]" onClick={() => nav.openOpportunity(l.convertedOpportunityId!)}>Open opportunity</button> : null}
                  </Td>
                  <Td className="whitespace-nowrap">{day(l.createdAt)}</Td>
                </Tr>
              ))}
            </TBody>
          </Table>
        )}
      </Card>

      {sel ? (
        <CrmLeadDetail lead={sel} busy={busy} onPatch={patch} onConvert={() => setConverting(sel)} onOpenOpportunity={nav.openOpportunity} />
      ) : leads.length ? (
        <EmptyState title="Select a lead." />
      ) : null}

      {adding ? (
        <NewLeadDialog
          onClose={() => setAdding(false)}
          onSaved={(id) => {
            setAdding(false);
            setSelId(id);
            load();
          }}
        />
      ) : null}
      {converting ? <ConvertLeadDialog lead={converting} onClose={() => setConverting(null)} onConverted={nav.openOpportunity} /> : null}
    </CrmPage>
  );
}
