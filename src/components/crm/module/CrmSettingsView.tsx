import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { CRM_STAGE_LABELS, quarterOf, type CrmSettings } from '../../../domain/crmModule';
import { isSalesManagement } from '../../../domain/accessPolicy';
import { crmApi } from '../../../services/crmModuleApiService';
import { Button, Card, ErrorState, Field, Input, LoadingState, Table, TBody, Td, Th, THead, Tr } from '../../ui';
import { TABLE_IN_CARD } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';

const OPEN = ['QUALIFYING', 'TECHNICAL_REVIEW', 'QUOTING', 'NEGOTIATION'] as const;

function ListEditor({ label, values, onChange, onSave }: { label: string; values: string[]; onChange: (v: string[]) => void; onSave?: () => void }) {
  const [add, setAdd] = useState('');
  const id = `add-${label.toLowerCase().replace(/\W+/g, '-')}`;
  return (
    <Card title={label} action={onSave ? <Button size="sm" variant="secondary" onClick={onSave}>Save settings</Button> : undefined}>
      <div className="flex flex-wrap items-end gap-2">
        <Field label={`Add to ${label}`} htmlFor={id} className="min-w-[180px] flex-1"><Input id={id} value={add} onChange={(e) => setAdd(e.target.value)} /></Field>
        <Button variant="secondary" disabled={!add.trim() || values.includes(add.trim())} onClick={() => { onChange([...values, add.trim()]); setAdd(''); }}>Add</Button>
      </div>
      <ul className="mt-3 divide-y divide-line text-[14px]">
        {values.map((v) => (
          <li key={v} className="flex items-center justify-between gap-3 py-1.5">
            <span className="font-medium">{v}</span>
            <Button size="sm" variant="tertiary" className="!px-2" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><X className="h-4 w-4" aria-hidden /></Button>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function CrmSettingsView({ nav }: { nav: CrmNav }) {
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


  const save = async () => {
    try {
      const r = await crmApi.saveSettings(jwtToken, s!);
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
    <CrmPage nav={nav} section="settings" title="Settings" description="Stages, lists, automation and quotas of the CRM">
      {error ? <ErrorState title={error} /> : null}
      {mayChange ? null : <p className="rounded-field border border-line bg-tint px-4 py-2.5 text-[14px] text-ink">A Sales manager changes the settings and the quotas.</p>}
      {msg ? <p role="status" className="rounded-field border border-line bg-tint px-4 py-2.5 text-[14px] text-ink">{msg}</p> : null}
      {!s ? (error ? null : <LoadingState text="Loading…" />) : (
        <>
          <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
            <Card title="Stages" action={mayChange ? <Button size="sm" onClick={() => void save()}>Save settings</Button> : undefined} flushBody>
              <Table className={TABLE_IN_CARD} minWidth={480}>
                <THead><Tr><Th>Stage</Th><Th>Default probability %</Th><Th>Idle alert after (days)</Th></Tr></THead>
                <TBody>
                  {OPEN.map((k) => (
                    <Tr key={k}>
                      <Td className="font-medium">{CRM_STAGE_LABELS[k]}</Td>
                      <Td><span className="block w-24"><Input inputMode="numeric" aria-label={`${CRM_STAGE_LABELS[k]} probability`} value={s.stages[k].probability} onChange={(e) => setS({ ...s, stages: { ...s.stages, [k]: { ...s.stages[k], probability: Math.max(0, Math.min(100, Number(e.target.value) || 0)) } } })} /></span></Td>
                      <Td><span className="block w-24"><Input inputMode="numeric" aria-label={`${CRM_STAGE_LABELS[k]} idle days`} value={s.stages[k].idleDays ?? ''} onChange={(e) => setS({ ...s, stages: { ...s.stages, [k]: { ...s.stages[k], idleDays: Number(e.target.value) > 0 ? Number(e.target.value) : null } } })} /></span></Td>
                    </Tr>
                  ))}
                  <Tr><Td>Won / Lost</Td><Td>100 / 0 (fixed)</Td><Td>—</Td></Tr>
                </TBody>
              </Table>
            </Card>
            <Card title="Quotas" action={mayChange ? <Button size="sm" variant="secondary" onClick={() => void saveQuotas()}>Save quotas</Button> : undefined}>
              <div className="flex flex-wrap items-end justify-between gap-3">
                <Field label="Quarter" htmlFor="quota-quarter" className="w-32"><Input id="quota-quarter" value={period} onChange={(e) => setPeriod(e.target.value)} /></Field>
                {mayChange ? <Button variant="secondary" onClick={() => setQuotas([...quotas, { ownerName: '', amount: '' }])}>+ Add salesperson</Button> : null}
              </div>
              {quotas.length ? (
                <div className="mt-4 space-y-2">
                  <p className="grid grid-cols-[minmax(0,1fr)_120px] gap-2 text-[13px] font-semibold text-muted sm:grid-cols-[minmax(0,1fr)_160px]" aria-hidden><span>Salesperson</span><span>USD</span></p>
                  {quotas.map((q, i) => (
                    <div key={i} className="grid grid-cols-[minmax(0,1fr)_120px] gap-2 sm:grid-cols-[minmax(0,1fr)_160px]">
                      <Input value={q.ownerName} placeholder="Salesperson (as shown as opportunity owner)" aria-label="Salesperson" onChange={(e) => setQuotas(quotas.map((x, j) => (j === i ? { ...x, ownerName: e.target.value } : x)))} />
                      <Input value={q.amount} inputMode="decimal" placeholder="USD" aria-label="Quota" onChange={(e) => setQuotas(quotas.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} />
                    </div>
                  ))}
                </div>
              ) : null}
            </Card>
          </div>

          <section aria-label="Lists" className="space-y-3">
            <h2 className="eq-h2">Lists</h2>
            <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-2">
              <ListEditor label="Lost reasons" values={s.lossReasons} onChange={(v) => setS({ ...s, lossReasons: v })} onSave={mayChange ? () => void save() : undefined} />
              <ListEditor label="Competitors" values={s.competitors} onChange={(v) => setS({ ...s, competitors: v })} onSave={mayChange ? () => void save() : undefined} />
            </div>
          </section>

          <Card title="Automation" action={mayChange ? <Button size="sm" variant="secondary" onClick={() => void save()}>Save settings</Button> : undefined}>
            <div className="divide-y divide-line text-[14px]">
              {rules.map((r) => (
                <label key={r.key} className="flex items-start gap-2.5 py-2.5 first:pt-0">
                  <input type="checkbox" className="mt-1" checked={s.automation[r.key] !== false} onChange={(e) => setS({ ...s, automation: { ...s.automation, [r.key]: e.target.checked } })} />
                  <span><strong>When</strong> {r.when} <strong>then</strong> {r.then}</span>
                </label>
              ))}
            </div>
            <p className="eq-muted mt-2">Rules run when someone presses “Update from inquiries & quotations” on the CRM dashboard. They only change CRM records.</p>
          </Card>
          <Card title="Access and integrations">
            <div className="space-y-1.5 text-[14px]">
              <p>Who can use the CRM follows the existing role permission for commercial inquiries. Finance data can be entered only by users with the Finance permission.</p>
              <p>Microsoft 365 (mail and calendar) and D365 F&O are not connected yet: activities, campaign results and credit figures are entered here or uploaded from Excel until then.</p>
            </div>
          </Card>
        </>
      )}
    </CrmPage>
  );
}
