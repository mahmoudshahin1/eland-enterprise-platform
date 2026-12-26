import React, { useCallback, useEffect, useState } from 'react';
import { Download, Upload } from 'lucide-react';
import * as XLSX from 'xlsx';
import { useAuth } from '../../../context/AuthContext';
import { FINANCE_TEMPLATE_HEADERS } from '../../../domain/crmModule';
import { crmApi, type FinanceImportResult, type FinanceView } from '../../../services/crmModuleApiService';
import { Badge, Button, Card, EmptyState, ErrorState, Field, Input, Table, TBody, Td, Th, THead, Tr } from '../../ui';
import { CREDIT_TONE, TABLE_IN_CARD, day, money } from './crmUi';
import { CrmPage, type CrmNav } from './CrmPage';
import { CheckUploadDialog, EnterFiguresDialog, FinanceHistoryDialog, blankFigures, type Figures } from './CrmFinanceDialogs';

type Row = { id: string; code: string; name: string; status: string; latest: FinanceView | null };

/**
 * Credit and receivables per customer until D365 F&O is connected:
 * Finance types the figures in a form or uploads the Excel template. Every save is kept as a dated snapshot.
 * In the CRM it is the Finance data page; Order Release shows the same panel to Finance inside its own frame (no `nav`).
 */
export function CrmFinanceView({ nav }: { nav?: CrmNav }) {
  const { jwtToken, hasPermission } = useAuth();
  // Finance enters and uploads the figures (the server checks the same permission); other roles only read them.
  const canEnter = hasPermission('financeCollections');
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<Row[]>([]);
  const [form, setForm] = useState<Figures | null>(null);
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

  const openForm = (figures: Figures) => {
    setError(null);
    setForm(figures);
  };

  const actions = canEnter ? (
    <>
      <Button onClick={() => openForm(blankFigures())}>+ Enter figures</Button>
      <label className="eq-btn2 cursor-pointer focus-within:ring-2 focus-within:ring-brand-300">
        <Upload className="h-4 w-4" aria-hidden /> Upload Excel
        <input type="file" accept=".xlsx,.xls,.csv" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} />
      </label>
      <Button variant="secondary" leadingIcon={Download} onClick={template}>Download Excel template</Button>
    </>
  ) : null;

  const body = (
    <>
      <div className="rounded-panel border border-line bg-tint px-4 py-3 text-[14px] text-ink">
        <strong className="block font-semibold">Until D365 F&O is connected</strong>
        Finance keeps credit limits and receivables here, by Excel upload or the form. Sales sees the credit status on each opportunity. Each save is a dated snapshot; nothing is overwritten. When D365 is connected it will write the same figures automatically.
      </div>
      <Card>
        <Field label="Search customers" htmlFor="finance-search"><Input id="finance-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name or code" /></Field>
      </Card>
      {error && !form && !(file && check) ? <ErrorState title={error} /> : null}
      {msg ? <p role="status" className="rounded-field border border-line bg-tint px-4 py-2.5 text-[14px] text-ink">{msg}</p> : null}

      {rows.length === 0 ? <EmptyState title="No customers found." /> : (
        <Card title="Customers" flushBody>
          <Table className={TABLE_IN_CARD} minWidth={1040}>
            <THead><Tr><Th>Customer</Th><Th>Credit status</Th><Th numeric>Limit</Th><Th numeric>Used</Th><Th numeric>Headroom</Th><Th numeric>Open invoices</Th><Th numeric>Overdue</Th><Th>As of · source</Th><Th><span className="sr-only">Actions</span></Th></Tr></THead>
            <TBody>
              {rows.map((r) => {
                const l = r.latest;
                return (
                  <Tr key={r.id}>
                    <Td><strong className="font-semibold">{r.name}</strong><span className="block text-[12px] text-muted">{r.code}{r.status !== 'ACTIVE' ? ' · inactive' : ''}</span></Td>
                    <Td>{l ? <Badge tone={CREDIT_TONE[l.credit.status]}>{l.credit.label}</Badge> : <span className="text-muted">No figures</span>}</Td>
                    <Td numeric>{l ? money(l.creditLimit, l.currency) : '—'}</Td>
                    <Td numeric>{l ? money(l.creditUsed, l.currency) : '—'}</Td>
                    <Td numeric>{l && l.credit.headroom != null ? money(l.credit.headroom, l.currency) : '—'}</Td>
                    <Td numeric>{l ? money(l.openInvoices, l.currency) : '—'}</Td>
                    <Td numeric>{l ? <span className={l.overdueAmount ? 'font-semibold text-late' : ''}>{money(l.overdueAmount, l.currency)}</span> : '—'}</Td>
                    <Td>{l ? `${day(l.asOfDate)} · ${l.source === 'EXCEL' ? 'Excel' : l.source === 'MANUAL' ? 'form' : l.source}` : '—'}</Td>
                    <Td>
                      <span className="flex justify-end gap-3">
                        {canEnter ? <button type="button" className="eq-link" onClick={() => openForm({ ...blankFigures(), customerCode: r.code, currency: l?.currency || 'USD', paymentTerms: l?.paymentTerms || '' })}>Update</button> : null}
                        {l ? <button type="button" className="eq-link" onClick={() => void openHistory(r)}>History</button> : null}
                      </span>
                    </Td>
                  </Tr>
                );
              })}
            </TBody>
          </Table>
        </Card>
      )}

      {canEnter && file && check ? <CheckUploadDialog fileName={file.name} check={check} busy={busy} error={error} onSave={() => void commit()} onClose={() => { setFile(null); setCheck(null); }} /> : null}
      {canEnter && form ? <EnterFiguresDialog form={form} customers={rows} busy={busy} error={error} onChange={setForm} onSave={() => void saveForm()} onClose={() => setForm(null)} /> : null}
      {history ? <FinanceHistoryDialog name={history.name} rows={history.rows} onClose={() => setHistory(null)} /> : null}
    </>
  );

  return nav ? (
    <CrmPage nav={nav} section="finance" title="Finance data" actions={actions}>{body}</CrmPage>
  ) : (
    <div className="space-y-4">
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      {body}
    </div>
  );
}
