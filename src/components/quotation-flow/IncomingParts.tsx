/**
 * Pieces of the manager's Incoming page (R3): the Type / Status / Due controls of the filter row and
 * the row's buttons (Open, Take, Assign or Reassign, Delegate). Which buttons show is decided by
 * incomingRowActions (the server's own path rules); the server still has the final say.
 */
import React from 'react';
import { ExternalLink, Hand, Share2, UserPlus } from 'lucide-react';
import type { AssignDue, AssignReceived, AssignRow, AssignSource, AssignView } from '../../services/technicalOfficeDashboardApiService';
import { INCOMING_DUE, INCOMING_STATUSES, incomingDueApplies, type IncomingRowAction } from './AssignModel';

const SELECT = 'border border-[#ccdcec] bg-white px-2 py-1.5 text-[13px] text-slate-800';

const SOURCES: Array<{ value: AssignSource | ''; label: string }> = [
  { value: '', label: 'All' },
  { value: 'SALES', label: 'Sales quotations' },
  { value: 'VIP', label: 'VIP requests' },
];

/**
 * Type (Sales quotations / VIP requests), Status and Due, in the filter row. Due is off on finished
 * views; Status and Due are off while a "Received today" filter is set (it lists today's sends, done or not).
 */
export const IncomingControls: React.FC<{
  source: AssignSource | '';
  view: AssignView;
  due: AssignDue | '';
  received?: AssignReceived | '';
  onSource: (source: AssignSource | '') => void;
  onView: (view: AssignView) => void;
  onDue: (due: AssignDue | '') => void;
}> = ({ source, view, due, received = '', onSource, onView, onDue }) => {
  const dueOn = incomingDueApplies(view, received);
  return (
    <>
      <div className="inline-flex border border-[#ccdcec]" role="group" aria-label="Type">
        {SOURCES.map((s) => (
          <button
            key={s.value || 'all'}
            type="button"
            aria-pressed={source === s.value}
            onClick={() => onSource(s.value)}
            className={`px-3 py-1.5 text-[12px] font-semibold ${source === s.value ? 'bg-[#0050a2] text-white' : 'bg-white text-[#0050a2]'}`}
          >
            {s.label}
          </button>
        ))}
      </div>
      <label className="text-[12px] text-[#3373b5]">
        <span className="sr-only">Status</span>
        <select
          className={`${SELECT} disabled:bg-slate-50 disabled:text-slate-500`}
          value={view}
          onChange={(e) => onView(e.target.value as AssignView)}
          disabled={Boolean(received)}
          title={received ? 'Clear "Received today" to filter by status' : undefined}
          data-testid="incoming-status"
        >
          {INCOMING_STATUSES.map((s) => (
            <option key={s.view} value={s.view}>{s.label}</option>
          ))}
        </select>
      </label>
      <label className="text-[12px] text-[#3373b5]">
        <span className="sr-only">Due</span>
        <select
          className={`${SELECT} disabled:bg-slate-50 disabled:text-slate-500`}
          value={dueOn ? due : ''}
          onChange={(e) => onDue(e.target.value as AssignDue | '')}
          disabled={!dueOn}
          title={dueOn ? undefined : received ? 'Clear "Received today" to filter by due time' : 'Finished work has no due time'}
          data-testid="incoming-due"
        >
          {INCOMING_DUE.map((d) => (
            <option key={d.value || 'any'} value={d.value}>{d.label}</option>
          ))}
        </select>
      </label>
    </>
  );
};

export const IncomingRowActions: React.FC<{
  row: AssignRow;
  actions: IncomingRowAction[];
  canOpen: boolean;
  busy: boolean;
  onOpen: (row: AssignRow) => void;
  onTake: (row: AssignRow) => void;
  onAssign: (row: AssignRow) => void;
  onDelegate: (row: AssignRow) => void;
}> = ({ row, actions, canOpen, busy, onOpen, onTake, onAssign, onDelegate }) => (
  <div className="flex flex-wrap justify-end gap-1.5">
    {canOpen && (
      <button type="button" className="eq-btn2 whitespace-nowrap" onClick={() => onOpen(row)} aria-label={`Open ${row.number}`}>
        <ExternalLink className="h-3.5 w-3.5" aria-hidden /> Open
      </button>
    )}
    {actions.includes('take') && (
      <button type="button" className="eq-btn2 whitespace-nowrap" onClick={() => onTake(row)} disabled={busy} aria-label={`Take ${row.number}`}>
        <Hand className="h-3.5 w-3.5" aria-hidden /> {busy ? 'Taking…' : 'Take'}
      </button>
    )}
    {actions.includes('assign') && (
      <button type="button" className="eq-btn2 whitespace-nowrap" onClick={() => onAssign(row)} aria-label={`Assign ${row.number}`}>
        <UserPlus className="h-3.5 w-3.5" aria-hidden /> {row.assigneeId ? 'Reassign' : 'Assign'}
      </button>
    )}
    {actions.includes('delegate') && (
      <button type="button" className="eq-btn2 whitespace-nowrap" onClick={() => onDelegate(row)} aria-label={`Delegate ${row.number}`}>
        <Share2 className="h-3.5 w-3.5" aria-hidden /> Delegate
      </button>
    )}
  </div>
);
