import React, { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { crmApi, type CrmCampaignRow } from '../../../services/crmModuleApiService';
import { Btn, Card, Chip, Empty, ErrorLine, day, field, lbl, moneyK, td, th } from './crmUi';

const TYPES = [['EMAIL', 'Email'], ['EVENT', 'Event / trade show'], ['PRICE_LIST', 'Price-list mailing'], ['WEBINAR', 'Webinar'], ['OTHER', 'Other']] as const;
const STATUSES = ['DRAFT', 'SCHEDULED', 'RUNNING', 'COMPLETED'];
const STATUS_CHIP: Record<string, [string, string]> = { DRAFT: ['#eef4fa', '#003d7c'], SCHEDULED: ['#fcddd7', '#000'], RUNNING: ['#0050a2', '#fff'], COMPLETED: ['#ccdcec', '#000'] };
const BLANK = { name: '', type: 'EMAIL', status: 'DRAFT', startDate: '', budget: '', audience: '' };
const pct = (a: number, b: number) => (b ? `${Math.round((100 * a) / b)}%` : '—');

export function CrmCampaignsView() {
  const { jwtToken } = useAuth();
  const [rows, setRows] = useState<CrmCampaignRow[]>([]);
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [edit, setEdit] = useState<CrmCampaignRow | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    crmApi.campaigns(jwtToken).then((r) => setRows(r.campaigns)).catch((e) => setError(e instanceof Error ? e.message : 'Could not load campaigns.'));
  }, [jwtToken]);
  useEffect(load, [load]);

  const run = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
      setError(null);
      load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 border border-[#ccdcec] bg-white p-3">
        <p className="text-sm">Leads created with a campaign are counted here, with the pipeline and won value of the opportunities they became.</p>
        <Btn className="ms-auto" onClick={() => setForm({ ...BLANK })}>+ New campaign</Btn>
      </div>
      <ErrorLine error={error} />
      {form ? (
        <Card title="New campaign" accent="#0050a2">
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-6">
            <label className={`${lbl} xl:col-span-2`}>Name *<input className={field} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label className={lbl}>Type<select className={field} value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })}>{TYPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></label>
            <label className={lbl}>Status<select className={field} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
            <label className={lbl}>Start date<input type="date" className={field} value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></label>
            <label className={lbl}>Budget (USD)<input className={field} value={form.budget} onChange={(e) => setForm({ ...form, budget: e.target.value })} /></label>
            <label className={`${lbl} xl:col-span-5`}>Audience<input className={field} value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })} placeholder="e.g. consultants in KSA, UAE and Qatar" /></label>
            <div className="flex items-end gap-2"><Btn disabled={!form.name.trim()} onClick={() => void run(async () => { await crmApi.createCampaign(jwtToken, { ...form, startDate: form.startDate || null, budget: form.budget || null }); setForm(null); })}>Save</Btn><Btn kind="secondary" onClick={() => setForm(null)}>Cancel</Btn></div>
          </div>
        </Card>
      ) : null}
      {edit ? (
        <Card title={`Results · ${edit.name}`} accent="#f05335">
          <div className="flex flex-wrap items-end gap-3 p-4">
            <label className={lbl}>Status<select className={field} value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>{STATUSES.map((s) => <option key={s}>{s}</option>)}</select></label>
            {(['sent', 'opened', 'clicked'] as const).map((k) => (
              <label key={k} className={lbl}>{k[0].toUpperCase() + k.slice(1)}<input className={`${field} w-28`} inputMode="numeric" value={String(edit[k])} onChange={(e) => setEdit({ ...edit, [k]: Number(e.target.value.replace(/\D/g, '')) || 0 })} /></label>
            ))}
            <Btn onClick={() => void run(async () => { await crmApi.updateCampaign(jwtToken, edit.id, { status: edit.status, sent: edit.sent, opened: edit.opened, clicked: edit.clicked }); setEdit(null); })}>Save</Btn>
            <Btn kind="secondary" onClick={() => setEdit(null)}>Cancel</Btn>
            <p className="w-full text-xs text-slate-600">Enter sent / opened / clicked from your mailing tool until Microsoft 365 is connected.</p>
          </div>
        </Card>
      ) : null}
      <Card>
        {rows.length === 0 ? <Empty>No campaigns yet.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead><tr><th className={th}>Campaign</th><th className={th}>Type</th><th className={th}>Status</th><th className={th}>Sent</th><th className={th}>Opened</th><th className={th}>Clicked</th><th className={th}>Leads</th><th className={th}>Pipeline</th><th className={th}>Won</th><th className={th} /></tr></thead>
              <tbody>
                {rows.map((c) => (
                  <tr key={c.id}>
                    <td className={td}><strong>{c.name}</strong><span className="block text-xs text-slate-500">{day(c.startDate)}{c.audience ? ` · ${c.audience}` : ''}</span></td>
                    <td className={td}>{TYPES.find(([k]) => k === c.type)?.[1] || c.type}</td>
                    <td className={td}><Chip bg={STATUS_CHIP[c.status]?.[0]} fg={STATUS_CHIP[c.status]?.[1]}>{c.status}</Chip></td>
                    <td className={td}>{c.sent || '—'}</td>
                    <td className={td}>{pct(c.opened, c.sent)}</td>
                    <td className={td}>{pct(c.clicked, c.sent)}</td>
                    <td className={td}>{c.leadCount}</td>
                    <td className={td}>{moneyK(c.pipelineValue)}</td>
                    <td className={td}>{moneyK(c.wonValue)}</td>
                    <td className={td}><Btn kind="link" onClick={() => setEdit(c)}>Update results</Btn></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
