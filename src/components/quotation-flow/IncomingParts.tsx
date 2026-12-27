/**
 * Pieces of the manager's Incoming page (R3): the Type / Status / Due controls of the filter row and
 * the row's button and "⋯" menu (Assign or Reassign, Take, Open, Delegate). Which ones show is decided by
 * incomingRowActions (the server's own path rules); the server still has the final say.
 */
import React from 'react';
import { ExternalLink, Hand, Share2, UserPlus } from 'lucide-react';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { PillSelect } from './ToFlowFilters';
import type { AssignDue, AssignReceived, AssignRow, AssignSource, AssignView } from '../../services/technicalOfficeDashboardApiService';
import { INCOMING_DUE, INCOMING_STATUSES, incomingDueApplies, type IncomingRowAction } from './AssignModel';

const SELECT = 'border border-line bg-white px-2 py-1.5 text-[13px] text-slate-800';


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
  /** Fields with their names above them (a list a dashboard card filtered) instead of pills. */
  labelled?: boolean;
}> = ({ labelled, source, view, due, received = '', onSource, onView, onDue }) => {
  const dueOn = incomingDueApplies(view, received);
  const status = {
    value: view === 'open' ? '' : view,
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onView((e.target.value || 'open') as AssignView),
    disabled: Boolean(received),
    title: received ? 'Clear "Received today" to filter by status' : undefined,
    'data-testid': 'incoming-status',
  };
  const statusOptions = INCOMING_STATUSES.map((s) => ({ value: s.view === 'open' ? '' : s.view, label: s.view === 'open' ? 'Status' : s.label }));
  const dueProps = {
    value: dueOn ? due : '',
    onChange: (e: React.ChangeEvent<HTMLSelectElement>) => onDue(e.target.value as AssignDue | ''),
    disabled: !dueOn,
    title: dueOn ? undefined : received ? 'Clear "Received today" to filter by due time' : 'Finished work has no due time',
    'data-testid': 'incoming-due',
  };
  const dueOptions = INCOMING_DUE.map((d) => ({ value: d.value, label: d.value ? d.label : 'Due' }));
  return (
    <>
      {labelled ? (
        <>
          <label className="text-[12px] text-muted">
            <span className="sr-only">Status</span>
            <select className={`${SELECT} disabled:bg-slate-50 disabled:text-slate-500`} {...status}>
              {statusOptions.map((s) => (
                <option key={s.value} value={s.value}>{s.label}</option>
              ))}
            </select>
          </label>
          <label className="text-[12px] text-muted">
            <span className="sr-only">Due</span>
            <select className={`${SELECT} disabled:bg-slate-50 disabled:text-slate-500`} {...dueProps}>
              {dueOptions.map((d) => (
                <option key={d.value || 'any'} value={d.value}>{d.label}</option>
              ))}
            </select>
          </label>
        </>
      ) : (
        <>
          {/* "All open" is the unfiltered list: the pill then reads the filter's name. */}
          <PillSelect name="Status" {...status} options={statusOptions} />
          <PillSelect name="Due" {...dueProps} options={dueOptions} />
        </>
      )}
      <div className="inline-flex overflow-hidden rounded-btn border border-line bg-brand-surface p-0.5" role="group" aria-label="Type">
        {SOURCES.map((s) => (
          <button
            key={s.value || 'all'}
            type="button"
            aria-pressed={source === s.value}
            onClick={() => onSource(s.value)}
            className={`rounded-btn px-3 py-1 text-[13px] font-semibold ${source === s.value ? 'bg-white text-ink shadow-sm' : 'text-brand-500'}`}
          >
            {s.label}
          </button>
        ))}
      </div>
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
}> = ({ row, actions, canOpen, busy, onOpen, onTake, onAssign, onDelegate }) => {
  const choices = [
    actions.includes('assign') && { key: 'assign', label: row.assigneeId ? 'Reassign' : 'Assign', name: `Assign ${row.number}`, Icon: UserPlus, run: onAssign, off: false },
    actions.includes('take') && { key: 'take', label: busy ? 'Taking…' : 'Take', name: `Take ${row.number}`, Icon: Hand, run: onTake, off: busy },
    canOpen && { key: 'open', label: 'Open', name: `Open ${row.number}`, Icon: ExternalLink, run: onOpen, off: false },
    actions.includes('delegate') && { key: 'delegate', label: 'Delegate', name: `Delegate ${row.number}`, Icon: Share2, run: onDelegate, off: false },
  ].filter((c): c is Exclude<typeof c, false> => Boolean(c));
  // One button on the row (the first the reader may use), the rest in the "⋯" menu.
  const [main, ...rest] = choices;
  if (!main) return null;
  return (
    <div className="flex items-center justify-end gap-1.5">
      <button type="button" className={`eq-btn2 whitespace-nowrap ${row.assigneeId ? '' : '!bg-tint'}`} onClick={() => main.run(row)} disabled={main.off} aria-label={main.name}>
        <main.Icon className="h-3.5 w-3.5" aria-hidden /> {main.label}
      </button>
      {rest.length > 0 && (
        <RowMenu label={`More for ${row.number}`}>
          {rest.map((c) => (
            <button key={c.key} type="button" role="menuitem" className={ROW_MENU_ITEM} onClick={() => c.run(row)} disabled={c.off} aria-label={c.name}>
              <c.Icon className="h-3.5 w-3.5" aria-hidden /> {c.label}
            </button>
          ))}
        </RowMenu>
      )}
    </div>
  );
};
