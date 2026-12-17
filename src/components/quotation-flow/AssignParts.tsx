/**
 * The Assign screen's table and its Assign dialog (items 1, 19, 34). One row per Sales quotation or
 * VIP inquiry: a type badge, the customer, the cable count, who sent it, the timer, the status, the
 * engineer, and Assign on the row. A click on the row opens it.
 */
import React, { useState } from 'react';
import { Paperclip, UserPlus } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { REGION_LABEL } from '../../services/quotationFlowApiService';
import type { AssignRow } from '../../services/technicalOfficeDashboardApiService';
import { Pager, PriorityBadge } from './FlowBits';
import { shortDate } from './ToFlowModel';
import { timerToneClass, type EngineerChoice } from './AssignModel';

export const TypeBadge: React.FC<{ kind: AssignRow['kind'] }> = ({ kind }) =>
  kind === 'VIP' ? (
    <span className="inline-block border border-[#f47230] bg-[#fff3ec] px-1.5 text-[11px] font-semibold uppercase text-[#a3400c]">VIP request</span>
  ) : (
    <span className="inline-block border border-[#0050a2] bg-[#eef4fa] px-1.5 text-[11px] font-semibold uppercase text-[#0050a2]">Sales quotation</span>
  );

export const AssignTable: React.FC<{
  rows: AssignRow[];
  loading: boolean;
  emptyText: string;
  canAssign: (row: AssignRow) => boolean;
  onAssign: (row: AssignRow) => void;
  onOpen: (row: AssignRow) => void;
  page?: { page: number; pageSize: number; total: number; onPage: (p: number) => void; maxPage?: number };
}> = ({ rows, loading, emptyText, canAssign, onAssign, onOpen, page }) => (
  <div data-testid="assign-table">
    <div className="overflow-x-auto">
      <table className="eq-table w-full">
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
            <th className="text-right">Assign</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={9} className="py-6 text-center text-slate-500">
                {loading ? 'Loading…' : emptyText}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={row.key}
                tabIndex={0}
                data-testid="assign-row"
                className={`cursor-pointer hover:bg-[#f4f8fc] ${row.priority === 'URGENT' ? 'border-l-4 border-l-[#f05335]' : ''}`}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('[data-row-click="ignore"]')) return;
                  onOpen(row);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(row);
                }}
              >
                <td className="align-top">
                  <TypeBadge kind={row.kind} />
                  {row.priority === 'URGENT' && (
                    <span className="mt-1 block">
                      <PriorityBadge priority={row.priority} />
                    </span>
                  )}
                </td>
                <td className="whitespace-nowrap align-top">
                  <span className="font-semibold text-[#002f60]">{row.number}</span>
                  {row.versionNo != null && <span className="ml-1 text-slate-500">V{row.versionNo}</span>}
                  {row.isUpdate && <span className="ml-1 border border-[#ccdcec] px-1 text-[10px] uppercase text-[#3373b5]">Update</span>}
                  {row.kind === 'VIP' && row.requestNumbers.length > 0 && <span className="block text-[11px] text-slate-500">{row.requestNumbers.join(', ')}</span>}
                </td>
                <td className="align-top">
                  <span className="block">{row.customerName || '—'}</span>
                  <span className="block text-[11px] text-slate-500">
                    {[row.projectName, row.marketRegion ? REGION_LABEL[row.marketRegion] : null].filter(Boolean).join(' · ')}
                  </span>
                  {row.cables.length > 0 && <span className="block max-w-[20rem] truncate text-[11px] text-slate-500" title={row.cables.join('; ')}>{row.cables.join('; ')}</span>}
                </td>
                <td className="text-right align-top tabular-nums">
                  {row.cableCount}
                  {row.attachmentCount > 0 && (
                    <span className="ml-1 inline-flex items-center text-[11px] text-slate-600" title={`${row.attachmentCount} files`}>
                      <Paperclip className="h-3 w-3" aria-hidden />
                      {row.attachmentCount}
                    </span>
                  )}
                </td>
                <td className="align-top">
                  <span className="block">{row.sentByName || '—'}</span>
                  <span className="block whitespace-nowrap text-[11px] text-slate-500">{shortDate(row.sentAt)}</span>
                </td>
                <td className={`whitespace-nowrap align-top text-[12px] ${timerToneClass(row.timer.tone)}`}>{row.timer.label}</td>
                <td className="align-top text-[12px]">{row.statusLabel}</td>
                <td className="align-top">{row.assigneeName || <span className="text-slate-500">Nobody yet</span>}</td>
                <td className="text-right align-top" data-row-click="ignore">
                  {canAssign(row) ? (
                    <button type="button" className="eq-btn2 whitespace-nowrap" onClick={() => onAssign(row)} aria-label={`Assign ${row.number}`}>
                      <UserPlus className="h-3.5 w-3.5" aria-hidden /> {row.assigneeId ? 'Reassign' : 'Assign'}
                    </button>
                  ) : (
                    <span className="text-[12px] text-slate-400">—</span>
                  )}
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
      title={`Assign ${row.number}`}
      footer={
        <>
          <button type="button" className="eq-btn2" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="eq-btn" onClick={() => void go()} disabled={busy || !picked} data-testid="assign-confirm">
            {busy ? 'Assigning…' : 'Assign'}
          </button>
        </>
      }
    >
      <div className="space-y-3 text-[13px]">
        <p className="text-slate-700">
          {row.kind === 'VIP' ? `${row.requestIds.length} VIP cable ${row.requestIds.length === 1 ? 'request' : 'requests'} of ${row.customerName}` : `Sales quotation of ${row.customerName}`}
        </p>
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}
        {choices.length === 0 ? (
          <p className="text-slate-600">No other engineer to pick.</p>
        ) : (
          <fieldset className="max-h-72 space-y-1 overflow-y-auto">
            <legend className="mb-1 text-[12px] text-[#3373b5]">Engineer (open work now)</legend>
            {choices.map((c, i) => (
              <React.Fragment key={c.id}>
                {c.group === 'other' && i > 0 && choices[i - 1].group === 'team' && (
                  <p className="pt-1 text-[12px] text-[#3373b5]" data-testid="assign-other-engineers">
                    Other engineers
                  </p>
                )}
                <label className={`flex items-center gap-2 border px-2 py-1.5 ${picked === c.id ? 'border-[#0050a2] bg-[#eef4fa]' : 'border-[#ccdcec]'}`} data-testid="assign-engineer-choice">
                  <input type="radio" name="assign-engineer" value={c.id} checked={picked === c.id} onChange={() => setPicked(c.id)} />
                  <span className="flex-1">
                    {c.name}
                    {c.teamName && <span className="ml-1 text-[11px] text-slate-500">{c.teamName}</span>}
                    {c.suggested && <span className="ml-2 text-[11px] font-semibold text-[#00805f]">Suggested: least open work</span>}
                  </span>
                  <span className="tabular-nums text-slate-700">{c.open} open</span>
                  {c.late > 0 && <span className="tabular-nums text-red-700">{c.late} late</span>}
                </label>
              </React.Fragment>
            ))}
          </fieldset>
        )}
        {row.kind === 'SALES' && (
          <label className="block text-[12px] text-[#3373b5]">
            Note to the engineer (optional)
            <textarea className="mt-1 w-full border border-[#ccdcec] p-2 text-[13px] text-slate-800" rows={2} value={comment} onChange={(e) => setComment(e.target.value)} />
          </label>
        )}
      </div>
    </Modal>
  );
};
