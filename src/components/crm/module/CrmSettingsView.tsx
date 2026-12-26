import React, { useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_STAGE_LABELS, quarterOf, type CrmSettings } from '../../../domain/crmModule';
import { isSalesManagement } from '../../../domain/accessPolicy';
import { crmApi } from '../../../services/crmModuleApiService';
import { Btn, Card, ErrorLine, field, lbl, td, th } from './crmUi';

const OPEN = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION'] as const;

function ListEditor({ label, values, onChange }: { label: string; values: string[]; onChange: (v: string[]) => void }) {
  const [add, setAdd] = useState('');
  return (
    <div className="space-y-2">
      <h3 className="text-[13px] font-bold text-brand-500">{label.toUpperCase()}</h3>
      <div className="flex flex-wrap gap-2">
        {values.map((v) => (
          <span key={v} className="inline-flex items-center gap-1 bg-brand-50 px-2 py-1 text-sm text-brand-700">
            {v}
            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))} className="text-accent-700">×</button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input className={field} value={add} onChange={(e) => setAdd(e.target.value)} aria-label={`Add to ${label}`} />
        <Btn kind="secondary" disabled={!add.trim() || values.includes(add.trim())} onClick={() => { onChange([...values, add.trim()]); setAdd(''); }}>Add</Btn>
      </div>
    </div>
  );
}

export function CrmSettingsView() {
  const { jwtToken, currentUser } = useAuth();
  // A representative reads them; the server refuses the change too.
  const mayChange = isSalesManagement(currentUser?.roles ?? []);
  const [s, setS] = useState<CrmSettings | null>(null);
  const [rules, setRules] = useState<Array<{ key: string; when: string; then: string }>>([]);
  const [period, setPeriod] = useState(quarterOf(new Date()));
  const [quotas, setQuotas] = useState<Array<{ ownerName: string; amount: string }>>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    crmApi.settings(jwtToken).then((r) => { setS(r.settings); setRules(r.automationRules); }).catch((e) => setError(e instanceof Error ? e.message : 'Could not load settings.'));
  }, [jwtToken]);
  useEffect(() => {
    crmApi.quotas(jwtToken, period).then((r) => setQuotas(r.quotas.map((q) => ({ ownerName: q.ownerName, amount: String(q.amount) })))).catch(() => setQuotas([]));
  }, [jwtToken, period]);

  if (!s) return <ErrorLine error={error} />;

  const save = async () => {
    try {
      const r = await crmApi.saveSettings(jwtToken, s);
      setS(r.settings);
      setMsg('Settings saved.');
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save settings.');
    }
  };
  const saveQuotas = async () => {
    try {
      const r = await crmApi.saveQuotas(jwtToken, period, quotas.filter((q) => q.ownerName.trim() && q.amount !== ''));
      setQuotas(r.quotas.map((q) => ({ ownerName: q.ownerName, amount: String(q.amount) })));
      setMsg(`Quotas for ${period} saved.`);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save quotas.');
    }
  };

  return (
    <div className="space-y-4">
      <ErrorLine error={error} />
      {mayChange ? null : <p className="border border-line bg-brand-50 p-2 text-sm">A Sales manager changes the settings and the quotas.</p>}
      {msg ? <p className="border border-line bg-brand-50 p-2 text-sm">{msg}</p> : null}
      <Card title="Stages" actions={mayChange ? <Btn onClick={() => void save()}>Save settings</Btn> : undefined}>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead><tr><th className={th}>Stage</th><th className={th}>Default probability %</th><th className={th}>Idle alert after (days)</th></tr></thead>
            <tbody>
              {OPEN.map((k) => (
                <tr key={k}>
                  <td className={td}>{CRM_STAGE_LABELS[k]}</td>
                  <td className={td}><input className={`${field} w-24`} inputMode="numeric" aria-label={`${CRM_STAGE_LABELS[k]} probability`} value={s.stages[k].probability} onChange={(e) => setS({ ...s, stages: { ...s.stages, [k]: { ...s.stages[k], probability: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } } })} /></td>
                  <td className={td}><input className={`${field} w-24`} inputMode="numeric" aria-label={`${CRM_STAGE_LABELS[k]} idle days`} value={s.stages[k].idleDays ?? ''} onChange={(e) => setS({ ...s, stages: { ...s.stages, [k]: { ...s.stages[k], idleDays: Number(e.target.value) > 0 ? Number(e.target.value) : null } } })} /></td>
                </tr>
              ))}
              <tr><td className={td}>Won / Lost</td><td className={td}>100 / 0 (fixed)</td><td className={td}>—</td></tr>
            </tbody>
          </table>
        </div>
      </Card>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card title="Lists">
          <div className="space-y-4 p-4">
            <ListEditor label="Lost reasons" values={s.lossReasons} onChange={(v) => setS({ ...s, lossReasons: v })} />
            <ListEditor label="Competitors" values={s.competitors} onChange={(v) => setS({ ...s, competitors: v })} />
            {mayChange ? <Btn onClick={() => void save()}>Save settings</Btn> : null}
          </div>
        </Card>
        <Card title="Automation">
          <div className="space-y-2 p-4 text-sm">
            {rules.map((r) => (
              <label key={r.key} className="flex items-start gap-2 border-t border-brand-50 pt-2">
                <input type="checkbox" checked={s.automation[r.key] !== false} onChange={(e) => setS({ ...s, automation: { ...s.automation, [r.key]: e.target.checked } })} />
                <span><strong>When</strong> {r.when} <strong>then</strong> {r.then}</span>
              </label>
            ))}
            <p className="text-xs text-slate-600">Rules run when someone presses “Update from inquiries & quotations” on the CRM dashboard. They only change CRM records.</p>
            {mayChange ? <Btn onClick={() => void save()}>Save settings</Btn> : null}
          </div>
        </Card>
      </div>
      <Card title="Quotas" actions={<label className={`${lbl} flex-row items-center gap-2`}>Quarter<input className={`${field} w-28`} value={period} onChange={(e) => setPeriod(e.target.value)} aria-label="Quarter" /></label>}>
        <div className="space-y-2 p-4">
          {quotas.map((q, i) => (
            <div key={i} className="flex gap-2">
              <input className={`${field} flex-1`} value={q.ownerName} placeholder="Salesperson (as shown as opportunity owner)" aria-label="Salesperson" onChange={(e) => setQuotas(quotas.map((x, j) => (j === i ? { ...x, ownerName: e.target.value } : x)))} />
              <input className={`${field} w-40`} value={q.amount} inputMode="decimal" placeholder="USD" aria-label="Quota" onChange={(e) => setQuotas(quotas.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
            </div>
          ))}
          {mayChange ? <div className="flex gap-2"><Btn kind="secondary" onClick={() => setQuotas([...quotas, { ownerName: '', amount: '' }])}>+ Add salesperson</Btn><Btn onClick={() => void saveQuotas()}>Save quotas</Btn></div> : null}
        </div>
      </Card>
      <Card title="Access and integrations">
        <div className="space-y-1 p-4 text-sm">
          <p>Who can use the CRM follows the existing role permission for commercial inquiries. Finance data can be entered only by users with the Finance permission.</p>
          <p>Microsoft 365 (mail and calendar) and D365 F&O are not connected yet: activities, campaign results and credit figures are entered here or uploaded from Excel until then.</p>
        </div>
      </Card>
    </div>
  );
}
