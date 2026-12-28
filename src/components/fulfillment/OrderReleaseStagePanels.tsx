import React, { useEffect, useState } from 'react';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { Modal } from '../ui/Modal';
import { TechQuoteCableSection } from '../quotation-flow/TechQuoteCableSection';
import type { ReleaseCheck } from '../../domain/salesOrderRelease';
import { MIN_OVERRIDE_REASON, allPassed } from '../../domain/salesOrderRelease';
import type { PoForm, ReleaseDetail } from '../../services/orderReleaseApiService';

const TONE: Record<string, BadgeTone> = { PASS: 'success', FAIL: 'error', MISSING: 'near' };
const WORD: Record<string, string> = { PASS: 'Match', FAIL: 'Mismatch', MISSING: 'Missing' };
const money = (n: number | null | undefined, cur = '') =>
  n == null ? '—' : `${cur ? `${cur} ` : ''}${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;

const MARK: Record<string, string> = { PASS: 'bg-success-500', FAIL: 'bg-late', MISSING: 'bg-near' };

export function ChecksTable({ checks, expectedLabel = 'Order', actualLabel = 'Found' }: { checks: ReleaseCheck[]; expectedLabel?: string; actualLabel?: string }) {
  return (
    <div className="mt-3 overflow-x-auto">
      <table className="eq-table min-w-[520px]">
        <thead>
          <tr>
            <th>Check</th>
            <th>{expectedLabel}</th>
            <th>{actualLabel}</th>
            <th>Result</th>
          </tr>
        </thead>
        <tbody>
          {checks.map((c) => (
            <tr key={c.code}>
              <td className="relative !ps-[22px]">
                <span aria-hidden className={`absolute inset-y-2 start-2.5 w-[3px] rounded-full ${MARK[c.result]}`} />
                {c.label}
                {c.detail ? <div className="eq-muted">{c.detail}</div> : null}
              </td>
              <td className="tabular-nums">{c.expected ?? '—'}</td>
              <td className="tabular-nums">{c.actual ?? '—'}</td>
              <td>
                <Badge tone={TONE[c.result]}>{WORD[c.result]}</Badge>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The stage's decision: the override reason (only when a check is not passed), then the main button and the return. */
function AdvanceBar({
  checks,
  label,
  busy,
  canAct,
  onAdvance,
  onReturn,
  returnLabel,
  returnTitle,
}: {
  checks: ReleaseCheck[];
  label: string;
  busy: boolean;
  canAct: boolean;
  onAdvance: (reason?: string) => void;
  onReturn: (reason: string) => void;
  returnLabel: string;
  returnTitle: string;
}) {
  const [reason, setReason] = useState('');
  const [returning, setReturning] = useState(false);
  const [why, setWhy] = useState('');
  const ok = allPassed(checks);
  const reasonOk = reason.trim().length >= MIN_OVERRIDE_REASON;
  if (!canAct) return <p className="eq-muted">Your role can view this stage; its owner takes the decision.</p>;
  return (
    <section className="eq-card" aria-label="Decision">
      {!ok ? (
        <div className="px-[18px] pt-4 pb-3.5">
          <label className="eq-label">
            Reason to continue although a check is not passed (at least {MIN_OVERRIDE_REASON} characters, kept in the audit trail)
            <textarea className="eq-input min-h-[50px]" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        </div>
      ) : null}
      <div className={`flex flex-wrap justify-end gap-2 px-[18px] py-3 ${ok ? '' : 'border-t border-line'}`}>
        <button type="button" className="eq-btn" disabled={busy || (!ok && !reasonOk)} title={!ok && !reasonOk ? 'Write a reason first: a check is not passed' : undefined} onClick={() => onAdvance(ok ? undefined : reason)}>
          {label}
        </button>
        <button type="button" className="eq-btn2" disabled={busy} onClick={() => setReturning(true)}>
          {returnLabel}
        </button>
      </div>
      <Modal
        open={returning}
        onClose={() => setReturning(false)}
        keepOnOutsidePress={why.length > 0}
        title={returnTitle}
        widthClassName="max-w-[500px]"
        footer={
          <>
            <Button
              disabled={busy || why.trim().length < 10}
              onClick={() => {
                setReturning(false);
                onReturn(why);
              }}
            >
              Confirm return
            </Button>
            <Button variant="secondary" onClick={() => setReturning(false)}>
              Cancel
            </Button>
          </>
        }
      >
        <label className="eq-label">
          Reason for returning (at least 10 characters)
          <textarea className="eq-input min-h-[88px]" value={why} onChange={(e) => setWhy(e.target.value)} />
        </label>
      </Modal>
    </section>
  );
}

export function PoReviewPanel({
  detail,
  canAct,
  busy,
  onSave,
  onValidate,
  onReturn,
  showMoney = true,
}: {
  showMoney?: boolean;
  detail: ReleaseDetail;
  canAct: boolean;
  busy: boolean;
  onSave: (po: PoForm) => void;
  onValidate: (po: PoForm, reason?: string) => void;
  onReturn: (reason: string) => void;
}) {
  const p = detail.release.po;
  const f = detail.salesOrder.figures;
  const initial = (): PoForm => ({
    poNumber: p.poNumber || '',
    poDate: p.poDate ? p.poDate.slice(0, 10) : '',
    poCurrency: p.poCurrency || f.currency,
    poValue: p.poValue != null ? String(p.poValue) : '',
    poQuantityKm: p.poQuantityKm != null ? String(p.poQuantityKm) : '',
    poNote: p.poNote || '',
  });
  const [po, setPo] = useState<PoForm>(initial);
  useEffect(() => setPo(initial()), [detail.release.id, detail.release.events.length]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (k: keyof PoForm) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setPo((v) => ({ ...v, [k]: e.target.value }));
  return (
    <div className="grid gap-[18px] lg:grid-cols-2">
      <section className="eq-card flex flex-col">
        <h3 className="eq-h2 px-[18px] pt-4">Customer purchase order</h3>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2.5 px-[18px] pt-3 pb-4 sm:grid-cols-3">
          <label className="eq-label">PO number<input className="eq-input" value={po.poNumber} onChange={set('poNumber')} disabled={!canAct} /></label>
          <label className="eq-label">PO date<input type="date" className="eq-input" value={po.poDate} onChange={set('poDate')} disabled={!canAct} /></label>
          <label className="eq-label">Currency<input className="eq-input" value={po.poCurrency} onChange={set('poCurrency')} disabled={!canAct} /></label>
          {showMoney ? <label className="eq-label">PO value<input inputMode="decimal" className="eq-input tabular-nums" value={po.poValue} onChange={set('poValue')} disabled={!canAct} /></label> : null}
          <label className="eq-label">PO quantity (km)<input inputMode="decimal" className="eq-input tabular-nums" value={po.poQuantityKm} onChange={set('poQuantityKm')} disabled={!canAct} /></label>
          <label className="eq-label col-span-full">Notes<textarea className="eq-input min-h-[56px]" value={po.poNote} onChange={set('poNote')} disabled={!canAct} /></label>
        </div>
        {canAct ? (
          <div className="flex justify-end border-t border-line px-[18px] py-3">
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => onSave(po)}>
              Save PO details
            </button>
          </div>
        ) : null}
      </section>
      <div className="flex min-w-0 flex-col gap-[18px]">
        <Card flushBody title="PO vs. sales order" subtitle={<span className="tabular-nums">Order {showMoney ? `${money(f.totalValue, f.currency)} · ` : ''}{f.totalQuantityKm ?? '—'} km</span>}>
          <ChecksTable checks={showMoney ? detail.checks.po : detail.checks.po.filter((c) => c.code !== 'PO_VALUE')} expectedLabel="Sales order" actualLabel="Purchase order" />
          <p className="eq-muted px-[18px] py-3">{showMoney ? 'Value must be within 0.5 % and quantity' : 'Quantity must be'} within 1 % of the order. Save the PO to refresh the checks.</p>
        </Card>
        <AdvanceBar
          checks={detail.checks.po}
          label="Validate PO & send to Finance"
          busy={busy}
          canAct={canAct}
          onAdvance={(reason) => onValidate(po, reason)}
          onReturn={onReturn}
          returnLabel="Return to Sales with reason"
          returnTitle="Return to Sales"
        />
      </div>
    </div>
  );
}

export function FinanceReleasePanel({ detail, canAct, busy, onRelease, onReturn, showMoney = true }: { showMoney?: boolean; detail: ReleaseDetail; canAct: boolean; busy: boolean; onRelease: (reason?: string) => void; onReturn: (reason: string) => void }) {
  const fin = detail.finance;
  const f = detail.salesOrder.figures;
  // The server sends no credit figures to a reader who may not have them.
  if (fin === undefined) return <p className="eq-muted">This order is with Finance.</p>;
  return (
    <div className="grid items-start gap-[18px] lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-[18px]">
        <Card flushBody title="Release checks">
          <ChecksTable checks={detail.checks.finance} expectedLabel="Needed" actualLabel="On file" />
        </Card>
        <AdvanceBar checks={detail.checks.finance} label="Release financially" busy={busy} canAct={canAct} onAdvance={onRelease} onReturn={onReturn} returnLabel="Return to PO review" returnTitle="Return to PO review" />
      </div>
      {showMoney ? (
      <section className="eq-card p-4 flex flex-col gap-1.5 text-[14px]">
        <h3 className="eq-h2">Customer finance figures</h3>
        {fin ? (
          <>
            <div className="flex justify-between gap-2"><span>Credit limit</span><span className="tabular-nums">{money(fin.creditLimit, fin.currency || '')}</span></div>
            <div className="flex justify-between gap-2"><span>Used</span><span className="tabular-nums">{money(fin.creditUsed, fin.currency || '')}</span></div>
            <div className="flex justify-between gap-2"><span>Overdue</span><span className="tabular-nums">{money(fin.overdueAmount, fin.currency || '')}</span></div>
            <div className="flex justify-between gap-2"><span>This order</span><span className="tabular-nums">{money(f.totalValue, f.currency)}</span></div>
            <p className="eq-muted mt-1">
              As of {fin.asOfDate ? new Date(fin.asOfDate).toLocaleDateString() : '—'} · source {fin.source || 'manual'}. Until D365 is connected, Finance keeps these under Customer finance data on Order release.
            </p>
          </>
        ) : (
          <p className="eq-muted">No figures for this customer. Finance enters them under Customer finance data on Order release; then refresh.</p>
        )}
      </section>
      ) : null}
    </div>
  );
}

export function ProductionReleasePanel({
  detail,
  canAct,
  busy,
  onRelease,
  onReturn,
}: {
  detail: ReleaseDetail;
  canAct: boolean;
  busy: boolean;
  onRelease: (body: { overrideReason?: string; workOrders: Array<{ lineNumber: number; plannedFinish: string | null }> }) => void;
  onReturn: (reason: string) => void;
}) {
  const [dates, setDates] = useState<Record<number, string>>({});
  const lines = detail.salesOrder.lines;
  return (
    <div className="flex flex-col gap-[18px]">
      <Card flushBody title="Can every line be made?">
        <ChecksTable checks={detail.checks.technical} expectedLabel="Needed" actualLabel="Material no." />
      </Card>
      <Card flushBody title="Planning handoff">
        <div className="mt-3 overflow-x-auto">
          <table className="eq-table min-w-[640px]">
            <thead>
              <tr><th>Work order</th><th>Cable</th><th>Quantity</th><th>Drums</th><th>Planned finish</th></tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.lineNumber}>
                  <td className="tabular-nums">{`${detail.salesOrder.salesOrderNumber}-${String(l.lineNumber).padStart(2, '0')}`}</td>
                  <td>
                    <span className="flex items-center gap-3">
                      <TechQuoteCableSection line={{ description: l.description, cores: null, conductorMaterial: null, voltage: null }} />
                      <span className="min-w-0">
                        <b className="block font-semibold">{l.materialNumber || 'no material number'}</b>
                        <span className="eq-muted block">{l.description}</span>
                      </span>
                    </span>
                  </td>
                  <td className="tabular-nums whitespace-nowrap">{l.quantity ?? '—'} {l.quantityUom}</td>
                  <td>{l.drumType ? `${l.drumQuantity ?? ''} × ${l.drumType}` : '—'}</td>
                  <td>
                    <input type="date" className="eq-input" aria-label={`Planned finish line ${l.lineNumber}`} value={dates[l.lineNumber] || ''} disabled={!canAct}
                      onChange={(e) => setDates((d) => ({ ...d, [l.lineNumber]: e.target.value }))} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <AdvanceBar
        checks={detail.checks.technical}
        label="Confirm production release"
        busy={busy}
        canAct={canAct}
        onAdvance={(reason) => onRelease({ overrideReason: reason, workOrders: lines.map((l) => ({ lineNumber: l.lineNumber, plannedFinish: dates[l.lineNumber] || null })) })}
        onReturn={onReturn}
        returnLabel="Return to Finance"
        returnTitle="Return to Finance"
      />
    </div>
  );
}
