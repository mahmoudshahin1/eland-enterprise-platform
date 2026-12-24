import React, { useCallback, useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../../context/AuthContext';
import { FINANCE_TEMPLATE_HEADERS } from '../../../domain/crmModule';
import { crmApi, type FinanceImportResult, type FinanceView } from '../../../services/crmModuleApiService';
import { Btn, Card, Chip, Empty, ErrorLine, day, field, lbl, money, td, th } from './crmUi';

const CREDIT: Record<string, [string, string]> = {
  OK: ['#0050a2', '#fff'],
  NEAR_LIMIT: ['#fcddd7', '#000'],
  OVER_LIMIT: ['#b93a22', '#fff'],
  OVERDUE: ['#b93a22', '#fff'],
  UNKNOWN: ['#eef4fa', '#003d7c'],
};
const BLANK = { customerCode: '', asOfDate: new Date().toISOString().slice(0, 10), currency: 'USD', creditLimit: '', creditUsed: '', openInvoices: '', overdueAmount: '', paymentTerms: '', note: '' };

type Row = { id: string; code: string; name: string; status: string; latest: FinanceView | null };

/**
 * Credit and receivables per customer until D365 F&O is connected:
 * Finance types the figures in a form or uploads the Excel template. Every save is kept as a dated snapshot.
 */
export function CrmFinanceView() {
  const { jwtToken, hasPermission } = useAuth();
  // Finance enters and uploads the figures (the server checks the same permission); other roles only read them.
  const canEnter = hasPermission('financeCollections');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [form, setForm] = useState<typeof BLANK | null>(null);
  const [file, setFile] = useState<{ name: string; rows: Array<Record<string, unknown>> } | null>(null);
  const [check, setCheck] = useState<FinanceImportResult | null>(null);
  const [history, setHistory] = useState<{ name: string; rows: FinanceView[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    crmApi.finance(jwtToken, q || undefined).then((r) => setRows(r.customers)).catch((e) => setError(e instanceof Error ? e.message : 'Could not load finance data.'));
  }, [jwtToken, q]);
  useEffect(() => {
    const t = window.setTimeout(load, 200);
    return () => window.clearTimeout(t);
  }, [load]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    setMsg(null);
    try {
      await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Not saved.');
    } finally {
      setBusy(false);
    }
  };

  const template = () => {
    const ws = XLSX.utils.aoa_to_sheet([
      FINANCE_TEMPLATE_HEADERS,
      ...rows.slice(0, 200).map((r) => [r.code, new Date().toISOString().slice(0, 10), r.latest?.currency || 'USD', r.latest?.creditLimit ?? '', r.latest?.creditUsed ?? '', r.latest?.openInvoices ?? '', r.latest?.overdueAmount ?? '', r.latest?.paymentTerms ?? '', '']),
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Customer finance');
    XLSX.writeFile(wb, 'Customer finance template.xlsx');
  };

  const pick = async (f: File | undefined) => {
    setCheck(null);
    if (!f) return setFile(null);
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array', cellDates: true });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    const data = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '', raw: true });
    setFile({ name: f.name, rows: data });
    await run(async () => setCheck(await crmApi.importFinance(jwtToken, data, true)));
  };

  const commit = () =>
    run(async () => {
      if (!file) return;
      const r = await crmApi.importFinance(jwtToken, file.rows, false);
      setMsg(`${r.saved} customer figures saved from ${file.name}.${r.invalid ? ` ${r.invalid} rows skipped — fix them and upload again.` : ''}`);
      setFile(null);
      setCheck(null);
      load();
    });

  const saveForm = () =>
    run(async () => {
      if (!form) return;
      await crmApi.saveFinance(jwtToken, form);
      setMsg(`Figures saved for ${form.customerCode}.`);
      setForm(null);
      load();
    });

  const openHistory = (r: Row) =>
    run(async () => {
      const h = await crmApi.financeHistory(jwtToken, r.id);
      setHistory({ name: r.name, rows: h.history });
    });

  return (
    <div className="space-y-3">
      <div className="border-l-4 border-[#f05335] bg-white p-3 text-sm">
        <strong>Until D365 F&O is connected</strong>, Finance keeps credit limits and receivables here, by Excel upload or the form. Sales sees the credit status on each opportunity. Each save is a dated snapshot; nothing is overwritten. When D365 is connected it will write the same figures automatically.
      </div>
      <div className="flex flex-wrap items-end gap-2 border border-[#ccdcec] bg-white p-3">
        <label className={`${lbl} flex-1 min-w-[220px]`}>Search customers<input className={field} value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or code" /></label>
        {canEnter ? (
          <>
            <Btn kind="secondary" onClick={template}>Download Excel template</Btn>
            <label className="cursor-pointer border border-[#0050a2] bg-white px-3 py-2 text-sm font-semibold text-[#0050a2]">
              Upload Excel
              <input type="file" accept=".xlsx,.xls,.csv" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
            </label>
            <Btn onClick={() => setForm({ ...BLANK })}>+ Enter figures</Btn>
          </>
        ) : null}
      </div>
      <ErrorLine error={error} />
      {msg ? <p className="border border-[#ccdcec] bg-[#eef4fa] p-2 text-sm">{msg}</p> : null}

      {canEnter && file && check ? (
        <Card title={`Check · ${file.name}`} accent={check.invalid ? '#f05335' : '#0050a2'}>
          <div className="space-y-2 p-4 text-sm">
            <p><strong>{check.valid}</strong> rows ready · <strong>{check.invalid}</strong> rows with problems. Nothing is saved until you confirm.</p>
            {check.invalid ? (
              <div className="max-h-56 overflow-y-auto">
                <table className="w-full text-sm"><thead><tr><th className={th}>Line</th><th className={th}>Customer code</th><th className={th}>Problem</th></tr></thead>
                  <tbody>{check.results.filter((r) => !r.ok).map((r) => <tr key={r.line}><td className={td}>{r.line}</td><td className={td}>{r.customerCode || '—'}</td><td className={td}>{r.errors.join(' ')}</td></tr>)}</tbody></table>
              </div>
            ) : null}
            <div className="flex gap-2"><Btn disabled={busy || !check.valid} onClick={() => void commit()}>Save {check.valid} rows</Btn><Btn kind="secondary" onClick={() => { setFile(null); setCheck(null); }}>Cancel</Btn></div>
          </div>
        </Card>
      ) : null}

      {canEnter && form ? (
        <Card title="Enter figures" accent="#0050a2">
          <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 xl:grid-cols-5">
            <label className={lbl}>Customer *
              <select className={field} value={form.customerCode} onChange={(e) => setForm({ ...form, customerCode: e.target.value })}>
                <option value="">Choose…</option>
                {rows.map((r) => <option key={r.id} value={r.code}>{r.name} ({r.code})</option>)}
              </select>
            </label>
            <label className={lbl}>As of date *<input type="date" className={field} value={form.asOfDate} onChange={(e) => setForm({ ...form, asOfDate: e.target.value })} /></label>
            <label className={lbl}>Currency<input className={field} value={form.currency} maxLength={3} onChange={(e) => setForm({ ...form, currency: e.target.value.toUpperCase() })} /></label>
            <label className={lbl}>Credit limit<input className={field} inputMode="decimal" value={form.creditLimit} onChange={(e) => setForm({ ...form, creditLimit: e.target.value })} /></label>
            <label className={lbl}>Credit used<input className={field} inputMode="decimal" value={form.creditUsed} onChange={(e) => setForm({ ...form, creditUsed: e.target.value })} /></label>
            <label className={lbl}>Open invoices<input className={field} inputMode="decimal" value={form.openInvoices} onChange={(e) => setForm({ ...form, openInvoices: e.target.value })} /></label>
            <label className={lbl}>Overdue<input className={field} inputMode="decimal" value={form.overdueAmount} onChange={(e) => setForm({ ...form, overdueAmount: e.target.value })} /></label>
            <label className={lbl}>Payment terms<input className={field} value={form.paymentTerms} onChange={(e) => setForm({ ...form, paymentTerms: e.target.value })} placeholder="30% advance, 70% against B/L" /></label>
            <label className={`${lbl} xl:col-span-2`}>Note<input className={field} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>
            <div className="flex items-end gap-2 xl:col-span-5"><Btn disabled={busy || !form.customerCode} onClick={() => void saveForm()}>Save</Btn><Btn kind="secondary" onClick={() => setForm(null)}>Cancel</Btn></div>
          </div>
        </Card>
      ) : null}

      {history ? (
        <Card title={`History · ${history.name}`} actions={<Btn kind="link" onClick={() => setHistory(null)}>Close</Btn>}>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead><tr><th className={th}>As of</th><th className={th}>Limit</th><th className={th}>Used</th><th className={th}>Open invoices</th><th className={th}>Overdue</th><th className={th}>Terms</th><th className={th}>Source</th><th className={th}>By</th></tr></thead>
              <tbody>{history.rows.map((h) => <tr key={h.id}><td className={td}>{day(h.asOfDate)}</td><td className={td}>{money(h.creditLimit, h.currency)}</td><td className={td}>{money(h.creditUsed, h.currency)}</td><td className={td}>{money(h.openInvoices, h.currency)}</td><td className={td}>{money(h.overdueAmount, h.currency)}</td><td className={td}>{h.paymentTerms || '—'}</td><td className={td}>{h.source}</td><td className={td}>{h.createdBy || '—'}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
      ) : null}

      <Card>
        {rows.length === 0 ? <Empty>No customers found.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[900px] text-sm">
              <thead><tr><th className={th}>Customer</th><th className={th}>Credit status</th><th className={th}>Limit</th><th className={th}>Used</th><th className={th}>Headroom</th><th className={th}>Open invoices</th><th className={th}>Overdue</th><th className={th}>As of · source</th><th className={th} /></tr></thead>
              <tbody>
                {rows.map((r) => {
                  const l = r.latest;
                  return (
                    <tr key={r.id}>
                      <td className={td}><strong>{r.name}</strong><span className="block text-xs text-slate-500">{r.code}{r.status !== 'ACTIVE' ? ' · inactive' : ''}</span></td>
                      <td className={td}>{l ? <Chip bg={CREDIT[l.credit.status][0]} fg={CREDIT[l.credit.status][1]}>{l.credit.label}</Chip> : <span className="text-slate-500">No figures</span>}</td>
                      <td className={td}>{l ? money(l.creditLimit, l.currency) : '—'}</td>
                      <td className={td}>{l ? money(l.creditUsed, l.currency) : '—'}</td>
                      <td className={td}>{l && l.credit.headroom != null ? money(l.credit.headroom, l.currency) : '—'}</td>
                      <td className={td}>{l ? money(l.openInvoices, l.currency) : '—'}</td>
                      <td className={td} style={{ color: l?.overdueAmount ? '#b93a22' : undefined }}>{l ? money(l.overdueAmount, l.currency) : '—'}</td>
                      <td className={td}>{l ? `${day(l.asOfDate)} · ${l.source === 'EXCEL' ? 'Excel' : l.source === 'MANUAL' ? 'form' : l.source}` : '—'}</td>
                      <td className={td}>{canEnter ? <Btn kind="link" onClick={() => setForm({ ...BLANK, customerCode: r.code, currency: l?.currency || 'USD', paymentTerms: l?.paymentTerms || '' })}>Update</Btn> : null}{l ? <Btn kind="link" onClick={() => void openHistory(r)}>History</Btn> : null}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
