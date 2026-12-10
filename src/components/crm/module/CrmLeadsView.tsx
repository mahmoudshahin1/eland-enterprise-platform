import React, { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { CRM_LEAD_SOURCES, CRM_PIPELINE_LABELS, CRM_PIPELINES, CRM_SEGMENTS, scoreLead } from '../../../domain/crmModule';
import { crmApi, type CrmLeadRow } from '../../../services/crmModuleApiService';
import { listCrmAccounts, type CrmAccountRow } from '../../../services/crmApiService';
import { Bar, Btn, Card, Chip, Empty, ErrorLine, day, dayTime, field, lbl, money, td, th } from './crmUi';
import type { CrmNav } from './CrmModule';

const STATUS_CHIP: Record<string, [string, string]> = {
  NEW: ['#eef4fa', '#0050a2'],
  CONTACTED: ['#fcddd7', '#000'],
  QUALIFIED: ['#0050a2', '#fff'],
  UNQUALIFIED: ['#ccdcec', '#000'],
  CONVERTED: ['#003d7c', '#fff'],
};
const BLANK = { company: '', contactName: '', email: '', phone: '', country: '', segment: 'EPC contractor', source: 'Website form', need: '', estimatedValue: '', ownerName: '', campaignId: '' };
const QUAL = [
  ['budget', 'Budget', 'Funded project or budget line?'],
  ['authority', 'Authority', 'Talking to the buyer or decision maker?'],
  ['need', 'Need', 'Cables, quantities and standard known?'],
  ['timing', 'Timing', 'Order or tender date within 6 months?'],
] as const;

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
  const [form, setForm] = useState<typeof BLANK | null>(params.get('new') === '1' ? { ...BLANK } : null);
  const [dups, setDups] = useState<{ customers: Array<{ id: string; name: string; code: string }>; leads: Array<{ id: string; number: string; company: string; status: string }> } | null>(null);
  const [convert, setConvert] = useState<{ mode: 'new' | 'existing'; customerId: string; name: string; pipeline: string; value: string; close: string; role: string } | null>(null);
  const [accounts, setAccounts] = useState<CrmAccountRow[]>([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [campaigns, setCampaigns] = useState<Array<{ id: string; name: string }>>([]);
  useEffect(() => {
    if (form && !campaigns.length) crmApi.campaigns(jwtToken).then((r) => setCampaigns(r.campaigns)).catch(() => setCampaigns([]));
  }, [form, campaigns.length, jwtToken]);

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
  useEffect(() => {
    if (convert?.mode === 'existing' && !accounts.length) listCrmAccounts(jwtToken, '').then(setAccounts).catch(() => setAccounts([]));
  }, [convert, accounts.length, jwtToken]);

  const sel = leads.find((l) => l.id === selId) || null;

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

  const save = (allowDuplicate = false) =>
    run(async () => {
      if (!form) return;
      const r = await crmApi.createLead(jwtToken, { ...form, campaignId: form.campaignId || null, ownerName: form.ownerName === '' ? undefined : form.ownerName, allowDuplicate });
      if ('duplicates' in r) {
        setDups(r.duplicates);
        return;
      }
      setForm(null);
      setDups(null);
      setSelId(r.lead.id);
      load();
    });

  const patch = (body: Record<string, unknown>) => run(async () => { await crmApi.updateLead(jwtToken, sel!.id, body); load(); });

  const doConvert = () =>
    run(async () => {
      if (!sel || !convert) return;
      const r = await crmApi.convertLead(jwtToken, sel.id, {
        customerId: convert.mode === 'existing' ? convert.customerId : undefined,
        opportunityName: convert.name,
        pipeline: convert.pipeline,
        estimatedValue: convert.value || null,
        expectedCloseDate: convert.close || null,
        contactRole: convert.role || null,
      });
      setConvert(null);
      nav.openOpportunity(r.opportunity.id);
    });

  const previewScore = form ? scoreLead({ ...form, estimatedValue: Number(form.estimatedValue.replace(/,/g, '')) || null }) : 0;

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:grid-cols-8">
        <button type="button" onClick={() => setSource('')} aria-pressed={!source} className="border border-[#ccdcec] border-t-4 border-t-[#0050a2] bg-white p-2 text-left text-xs">
          All leads<span className="block text-xl">{sources.reduce((a, s) => a + s.count, 0)}</span>
        </button>
        {sources.map((s) => (
          <button key={s.source} type="button" onClick={() => setSource(s.source)} aria-pressed={source === s.source} className={`border border-[#ccdcec] border-t-4 p-2 text-left text-xs ${source === s.source ? 'border-t-[#f05335] bg-[#eef4fa]' : 'border-t-[#99b9da] bg-white'}`}>
            {s.source}<span className="block text-xl">{s.count}</span>
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-2 border border-[#ccdcec] bg-white p-3">
        <label className={`${lbl} flex-1 min-w-[200px]`}>Search<input className={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Company, contact, email, number" /></label>
        <label className={lbl}>Status<select className={field} value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option>{Object.keys(STATUS_CHIP).map((s) => <option key={s}>{s}</option>)}</select></label>
        <label className={lbl}>Owner<select className={field} value={owner} onChange={(e) => setOwner(e.target.value)}><option value="">Anyone</option><option value="unassigned">Unassigned</option></select></label>
        <Btn className="ms-auto" onClick={() => { setForm({ ...BLANK }); setDups(null); }}>+ New lead</Btn>
      </div>
      <ErrorLine error={error} />

      {form ? (
        <Card title="New lead" accent="#0050a2">
          <div className="space-y-3 p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
              <label className={lbl}>Company *<input className={field} value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></label>
              <label className={lbl}>Contact name *<input className={field} value={form.contactName} onChange={(e) => setForm({ ...form, contactName: e.target.value })} /></label>
              <label className={lbl}>Email<input type="email" className={field} value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
              <label className={lbl}>Phone<input type="tel" className={field} value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
              <label className={lbl}>Country<input className={field} value={form.country} onChange={(e) => setForm({ ...form, country: e.target.value })} /></label>
              <label className={lbl}>Segment<select className={field} value={form.segment} onChange={(e) => setForm({ ...form, segment: e.target.value })}>{CRM_SEGMENTS.map((s) => <option key={s}>{s}</option>)}</select></label>
              <label className={lbl}>Source<select className={field} value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>{CRM_LEAD_SOURCES.map((s) => <option key={s}>{s}</option>)}</select></label>
              <label className={lbl}>Estimated value (USD)<input className={field} inputMode="decimal" value={form.estimatedValue} onChange={(e) => setForm({ ...form, estimatedValue: e.target.value })} /></label>
              <label className={lbl}>Campaign<select className={field} value={form.campaignId} onChange={(e) => setForm({ ...form, campaignId: e.target.value })}><option value="">—</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
            </div>
            <label className={lbl}>Need / interest<textarea className={field} rows={2} value={form.need} onChange={(e) => setForm({ ...form, need: e.target.value })} placeholder="e.g. 18/30 kV 1×400 mm² Al for a solar plant, ~40 km, Q2 2027" /></label>
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.ownerName === ''} onChange={(e) => setForm({ ...form, ownerName: e.target.checked ? '' : 'unassigned' })} /> Assign to me (untick to leave it in the unassigned queue)</label>
            <p className="text-sm">Score preview: <strong>{previewScore}</strong> / 100</p>
            {dups ? (
              <div className="border border-[#f05335] bg-[#fcddd7] p-3 text-sm">
                <strong>Possible duplicate.</strong>{' '}
                {dups.customers.map((c) => `account ${c.name} (${c.code})`).concat(dups.leads.map((l) => `lead ${l.number} ${l.company} (${l.status})`)).join('; ')}.
                <div className="mt-2 flex gap-2"><Btn onClick={() => void save(true)} disabled={busy}>Save anyway</Btn><Btn kind="secondary" onClick={() => setForm(null)}>Cancel</Btn></div>
              </div>
            ) : (
              <div className="flex justify-end gap-2"><Btn kind="secondary" onClick={() => setForm(null)}>Cancel</Btn><Btn disabled={busy || !form.company.trim() || !form.contactName.trim()} onClick={() => void save(false)}>Save lead</Btn></div>
            )}
          </div>
        </Card>
      ) : null}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          {leads.length === 0 ? <Empty>No leads in this view.</Empty> : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[720px] text-sm">
                <thead><tr><th className={th}>Lead</th><th className={th}>Company · segment</th><th className={th}>Source</th><th className={th}>Score</th><th className={th}>Status</th><th className={th}>Owner</th><th className={th}>Created</th></tr></thead>
                <tbody>
                  {leads.map((l) => (
                    <tr key={l.id} style={{ background: l.id === selId ? '#eef4fa' : undefined }}>
                      <td className={td}><button type="button" onClick={() => { setSelId(l.id); setConvert(null); }} className="text-left font-semibold text-[#0050a2] hover:underline">{l.contactName}</button><span className="block text-xs text-slate-500">{l.number}</span></td>
                      <td className={td}>{l.company}<span className="block text-xs text-slate-500">{[l.segment, l.country].filter(Boolean).join(' · ')}</span></td>
                      <td className={td}>{l.source}</td>
                      <td className={td}><span className="flex items-center gap-2"><span className="w-12"><Bar pct={l.score} color={l.score > 70 ? '#0050a2' : l.score > 45 ? '#3373b5' : '#99b9da'} /></span>{l.score}</span></td>
                      <td className={td}><Chip bg={STATUS_CHIP[l.status]?.[0]} fg={STATUS_CHIP[l.status]?.[1]}>{l.status}</Chip></td>
                      <td className={td}>{l.ownerName || 'Unassigned'}</td>
                      <td className={td}>{day(l.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <aside className="xl:col-span-2 min-w-0">
          {sel ? (
            <Card accent="#f05335" title={`${sel.company} · ${sel.number}`}>
              <div className="space-y-3 p-4 text-sm">
                <p>{sel.contactName}{sel.email ? ` · ${sel.email}` : ''}{sel.phone ? ` · ${sel.phone}` : ''}</p>
                <p className="text-xs text-slate-600">{[sel.segment, sel.country, `source ${sel.source}`, sel.campaign ? `campaign ${sel.campaign.name}` : ''].filter(Boolean).join(' · ')}</p>
                {sel.need ? <p className="bg-[#eef4fa] p-2">{sel.need}</p> : null}
                <p>Estimated value {money(sel.estimatedValue, sel.currency)} · score <strong>{sel.score}</strong></p>
                {sel.status === 'CONVERTED' ? (
                  <Btn onClick={() => sel.convertedOpportunityId && nav.openOpportunity(sel.convertedOpportunityId)}>Open opportunity</Btn>
                ) : (
                  <>
                    <h3 className="text-[13px] font-bold tracking-[0.1em] text-[#0050a2]">QUALIFICATION</h3>
                    {QUAL.map(([k, label, question]) => (
                      <label key={k} className="flex items-center justify-between gap-2 border-t border-[#eef4fa] pt-1">
                        <span><strong>{label}</strong> · {question}</span>
                        <select className={field} value={sel.qualification?.[k] === true ? 'yes' : sel.qualification?.[k] === false ? 'no' : 'unknown'} onChange={(e) => void patch({ qualification: { ...sel.qualification, [k]: e.target.value === 'yes' ? true : e.target.value === 'no' ? false : null } })}>
                          <option value="unknown">Unknown</option><option value="yes">Yes</option><option value="no">No</option>
                        </select>
                      </label>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      <Btn disabled={busy} onClick={() => setConvert({ mode: 'new', customerId: '', name: `${sel.company} — ${(sel.need || 'new opportunity').slice(0, 60)}`, pipeline: 'PROJECTS', value: sel.estimatedValue == null ? '' : String(sel.estimatedValue), close: '', role: 'Buyer' })}>Convert Lead → Customer &amp; Opportunity</Btn>
                      {sel.status === 'NEW' ? <Btn kind="secondary" disabled={busy} onClick={() => void patch({ status: 'CONTACTED' })}>Mark contacted</Btn> : null}
                      {sel.status !== 'QUALIFIED' ? <Btn kind="secondary" disabled={busy} onClick={() => void patch({ status: 'QUALIFIED' })}>Qualified</Btn> : null}
                      <Btn kind="secondary" disabled={busy} onClick={() => void patch({ status: 'UNQUALIFIED' })}>Unqualified</Btn>
                      {!sel.ownerName ? <Btn kind="secondary" disabled={busy} onClick={() => void patch({ ownerName: 'me' })}>Assign to me</Btn> : null}
                    </div>
                    {convert ? (
                      <div className="space-y-2 border-2 border-[#0050a2] p-3">
                        <strong>Convert {sel.company}</strong>
                        <label className="flex gap-2"><input type="radio" checked={convert.mode === 'new'} onChange={() => setConvert({ ...convert, mode: 'new' })} /> New account (created as an inactive prospect; Administration activates it before quoting)</label>
                        <label className="flex gap-2"><input type="radio" checked={convert.mode === 'existing'} onChange={() => setConvert({ ...convert, mode: 'existing' })} /> Existing account</label>
                        {convert.mode === 'existing' ? (
                          <select className={`${field} w-full`} value={convert.customerId} onChange={(e) => setConvert({ ...convert, customerId: e.target.value })}>
                            <option value="">Choose account…</option>
                            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name} ({a.code})</option>)}
                          </select>
                        ) : null}
                        <label className={lbl}>Opportunity name<input className={field} value={convert.name} onChange={(e) => setConvert({ ...convert, name: e.target.value })} /></label>
                        <div className="grid grid-cols-2 gap-2">
                          <label className={lbl}>Pipeline<select className={field} value={convert.pipeline} onChange={(e) => setConvert({ ...convert, pipeline: e.target.value })}>{CRM_PIPELINES.map((p) => <option key={p} value={p}>{CRM_PIPELINE_LABELS[p]}</option>)}</select></label>
                          <label className={lbl}>Value (USD)<input className={field} value={convert.value} onChange={(e) => setConvert({ ...convert, value: e.target.value })} /></label>
                          <label className={lbl}>Expected close<input type="date" className={field} value={convert.close} onChange={(e) => setConvert({ ...convert, close: e.target.value })} /></label>
                          <label className={lbl}>Contact role<select className={field} value={convert.role} onChange={(e) => setConvert({ ...convert, role: e.target.value })}>{['Buyer', 'Decision maker', 'Technical approver', 'Payment approver', 'Influencer'].map((r) => <option key={r}>{r}</option>)}</select></label>
                        </div>
                        <div className="flex justify-end gap-2"><Btn kind="secondary" onClick={() => setConvert(null)}>Cancel</Btn><Btn disabled={busy || (convert.mode === 'existing' && !convert.customerId)} onClick={() => void doConvert()}>Convert</Btn></div>
                      </div>
                    ) : null}
                    <label className={lbl}>Add a note<textarea className={field} rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></label>
                    <Btn kind="secondary" disabled={busy || !note.trim()} onClick={() => void patch({ logText: note.trim() }).then(() => setNote(''))}>Save note</Btn>
                  </>
                )}
                <h3 className="text-[13px] font-bold tracking-[0.1em] text-[#0050a2]">HISTORY</h3>
                <ol className="space-y-1">
                  {(sel.log || []).map((e, i) => <li key={i} className="border-t border-[#eef4fa] pt-1"><span className="text-xs text-slate-500">{dayTime(e.at)} · {e.by}</span><span className="block">{e.text}</span></li>)}
                </ol>
              </div>
            </Card>
          ) : <Card><Empty>Select a lead.</Empty></Card>}
        </aside>
      </div>
    </div>
  );
}
