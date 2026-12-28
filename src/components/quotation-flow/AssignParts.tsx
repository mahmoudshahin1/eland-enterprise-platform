/**
 * The Incoming page's table and its Assign dialog (items 1, 19, 34; R3). One row per Sales quotation
 * or VIP inquiry: a type badge, the customer, the cable count, who sent it, the timer, the status, the
 * engineer, and the row's buttons (IncomingRowActions). A click on the row opens it.
 */
import React, { useState } from 'react';
import { Modal } from '../ui/Modal';
import { NavIcon } from '../layout/navIcons';
import { REGION_LABEL } from '../../services/quotationFlowApiService';
import type { AssignRow } from '../../services/technicalOfficeDashboardApiService';
import { Pager } from './FlowBits';
import { shortDate } from './ToFlowModel';
import { LateBadge } from './LateBadge';
import { Badge, type BadgeTone } from '../ui/Badge';
import { rowTone, type RowTone } from '../ui/rowTone';
import type { EngineerChoice } from './AssignModel';

export const TypeBadge: React.FC<{ kind: AssignRow['kind'] }> = ({ kind }) =>
  kind === 'VIP' ? <Badge tone="info">VIP request</Badge> : <span className="text-ink">Sales quotation</span>;

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** The coloured left edge and tint of an Incoming row: late, close to the limit, urgent, VIP or waiting in the box. */
const incomingTone = (row: AssignRow): RowTone => {
  const tone = rowTone({ late: row.late || row.timer.tone === 'LATE', nearLimit: row.timer.tone === 'NEAR', urgent: row.priority === 'URGENT' });
  return tone === 'none' && (row.kind === 'VIP' || !row.assigneeId) ? 'info' : tone;
};

const TIMER_BADGE: Record<string, BadgeTone> = { LATE: 'late', DONE_LATE: 'late', NEAR: 'near', ON_TIME: 'success' };

export const AssignTable: React.FC<{
  rows: AssignRow[];
  loading: boolean;
  emptyText: string;
  /** The row's button and its "⋯" menu; a click on them does not open the row. */
  renderActions: (row: AssignRow) => React.ReactNode;
  onOpen: (row: AssignRow) => void;
  page?: { page: number; pageSize: number; total: number; onPage: (p: number) => void; maxPage?: number };
}> = ({ rows, loading, emptyText, renderActions, onOpen, page }) => (
  <div data-testid="assign-table">
    <div className="overflow-x-auto px-3 pb-2.5">
      <table className="eq-table eq-table-rows eq-wrap-narrow eq-stack-phone w-full">
        <caption className="sr-only">Sales quotations and VIP requests</caption>
        <thead>
          <tr>
            <th className="text-left">Type</th>
            <th className="text-left">Number</th>
            <th className="text-left">Customer / project</th>
            <th className="text-right">Cables</th>
            <th className="text-left">Sent by</th>
            <th className="text-left">Timer</th>
            <th className="text-left">Status</th>
            <th className="text-left">Engineer</th>
            <th className="text-left">Actions</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={9} className="py-6 text-center text-muted">
                {loading ? 'Loading…' : emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row.key}
                tabIndex={0}
                data-testid="assign-row"
                className="eq-row cursor-pointer"
                data-tone={incomingTone(row)}
                data-late={row.late ? 'true' : undefined}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('[data-row-click="ignore"]')) return;
                  onOpen(row);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(row);
                }}
              >
                <td data-label="Type" className="whitespace-nowrap">
                  <TypeBadge kind={row.kind} />
                  {row.priority === 'URGENT' && (
                    <span className="mt-1 block">
                      <Badge tone="late">Urgent</Badge>
                    </span>
                  )}
                </td>
                <td data-label="Number" className="whitespace-nowrap">
                  <span className={`eq-row-no font-semibold ${['late', 'near'].includes(incomingTone(row)) ? '' : 'text-brand-500'}`}>
                    {row.number}
                    {row.versionNo != null && ` V${row.versionNo}`}
                  </span>
                  {row.isUpdate && <span className="block text-[12px] text-muted">Update</span>}
                  {row.kind === 'VIP' && row.requestNumbers.length > 0 && <span className="block text-[12px] text-muted">{row.requestNumbers.join(', ')}</span>}
                </td>
                <td data-label="Customer / project" title={row.cables.join('; ') || undefined}>
                  <span className="block text-ink">{row.customerName || '—'}</span>
                  <span className="block text-[12px] text-muted">
                    {[row.projectName, row.marketRegion ? REGION_LABEL[row.marketRegion] : null].filter(Boolean).join(' · ')}
                  </span>
                </td>
                <td data-label="Cables" className="text-right tabular-nums">
                  {row.cableCount}
                  {row.attachmentCount > 0 && (
                    <span className="block text-[12px] text-muted">
                      {row.attachmentCount} {row.attachmentCount === 1 ? 'file' : 'files'}
                    </span>
                  )}
                </td>
                <td data-label="Sent by">
                  <span className="block">{row.sentByName || '—'}</span>
                  <span className="block whitespace-nowrap text-[12px] text-muted">{shortDate(row.sentAt)}</span>
                </td>
                <td data-label="Timer" className="whitespace-nowrap">
                  <Badge tone={TIMER_BADGE[row.timer.tone] ?? 'neutral'}>{row.timer.label}</Badge>
                </td>
                <td data-label="Status" className="whitespace-nowrap">
                  <span className="inline-flex items-center gap-1">
                    <Badge tone={row.statusLabel === 'On hold' ? 'near' : row.statusLabel === 'Waiting for an engineer' ? 'neutral' : 'info'}>{row.statusLabel}</Badge>
                    <LateBadge late={row.late} lateDepartment={row.lateDepartment} />
                  </span>
                </td>
                <td data-label="Engineer">
                  {row.assigneeName ? (
                    <span className="inline-flex items-center gap-2 whitespace-nowrap">
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500" aria-hidden>
                        {initials(row.assigneeName)}
                      </span>
                      {row.assigneeName}
                    </span>
                  ) : (
                    <span className="text-muted">Nobody yet</span>
                  )}
                </td>
                <td data-label="Actions" data-row-click="ignore">
                  {renderActions(row)}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
    {page && <Pager page={page.page} pageSize={page.pageSize} total={page.total} onPage={page.onPage} maxPage={page.maxPage} />}
  </div>
);

/** Pick the engineer. The list shows each one's open work and late items; the least loaded comes first. */
export const AssignDialog: React.FC<{
  row: AssignRow;
  choices: EngineerChoice[];
  onClose: () => void;
  onConfirm: (engineerId: string, comment: string) => Promise<void>;
}> = ({ row, choices, onClose, onConfirm }) => {
  const [picked, setPicked] = useState(choices.find((c) => c.suggested)?.id ?? '');
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const go = async () => {
    if (!picked) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm(picked, comment.trim());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Assign did not go through.');
      setBusy(false);
    }
  };
  return (
    <Modal
      open
      onClose={busy ? () => undefined : onClose}
      title={
        <>
          Assign {row.number}
          <span className="block text-[15px] font-normal text-muted">
            {row.kind === 'VIP' ? `${row.requestIds.length} VIP cable ${row.requestIds.length === 1 ? 'request' : 'requests'} of ${row.customerName}` : `Sales quotation of ${row.customerName}`}
          </span>
        </>
      }
      widthClassName="max-w-[45rem]"
      footer={
        <>
          <button type="button" className="eq-btn" onClick={() => void go()} disabled={busy || !picked} data-testid="assign-confirm">
            <NavIcon name="user" className="h-[18px] w-[18px]" /> {busy ? 'Assigning…' : 'Assign'}
          </button>
          <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>
            Cancel
          </button>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        {choices.length === 0 ? (
          <p className="text-slate-600">No other engineer to pick.</p>
        ) : (
          <fieldset className="max-h-[22rem] space-y-2 overflow-y-auto">
            <legend className="mb-2 text-[16px] font-semibold text-ink">Engineer (open work now)</legend>
            {choices.map((c, i) => (
              <React.Fragment key={c.id}>
                {c.group === 'team' && i === 0 && <p className="font-semibold text-ink">{row.marketRegion ? `${REGION_LABEL[row.marketRegion]} team` : 'Teams'}</p>}
                {c.group === 'other' && i > 0 && choices[i - 1].group === 'team' && (
                  <p className="pt-1 font-semibold text-ink" data-testid="assign-other-engineers">
                    Other engineers
                  </p>
                )}
                <label className={`flex cursor-pointer items-start gap-3 rounded-panel border px-3 py-2.5 ${picked === c.id ? 'border-brand-500 bg-tint' : 'border-line'}`} data-testid="assign-engineer-choice">
                  <input type="radio" name="assign-engineer" className="mt-0.5 h-4 w-4" value={c.id} checked={picked === c.id} onChange={() => setPicked(c.id)} />
                  <span className="flex-1">
                    <span className="block text-[15px] font-semibold text-ink">
                      {c.name}
                      {c.teamName && ` · ${c.teamName.replace(/^Technical Office:\s*/, '')}`}
                    </span>
                    <span className="block text-[12px] tabular-nums text-muted">
                      {c.suggested && 'Suggested: least open work · '}
                      {c.open} open
                      {c.late > 0 && ` · ${c.late} late`}
                    </span>
                  </span>
                </label>
              </React.Fragment>
            ))}
          </fieldset>
        )}
        {row.kind === 'SALES' && (
          <label className="block font-semibold text-ink">
            Note to the engineer (optional)
            <textarea className="mt-1 w-full rounded-panel border border-line-strong p-2.5 text-[15px] font-normal text-ink" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
        )}
      </div>
    </Modal>
  );
};
