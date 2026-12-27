import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Eye, UserRound } from 'lucide-react';
import { ACTION_LABEL, type FlowAction, type FlowListRow } from '../../services/quotationFlowApiService';
import { Badge, type BadgeTone } from '../ui/Badge';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { rowTone } from '../ui/rowTone';
import { Pager, PriorityBadge } from './FlowBits';
import { shortDate } from './ToFlowModel';
import type { ToTakeColumn } from './ToFlowParts';
import { WorkflowModal } from './WorkflowButton';
import { FlowIcon } from './DesignIcons';

const STATUS_TONE: Record<string, BadgeTone> = { IN_BOX: 'info', IN_PROGRESS: 'info', ON_HOLD: 'near', AT_PROCUREMENT: 'info', RELEASED: 'success', RETURNED_TO_SALES: 'near', REJECTED: 'error' };
const ACTION_ICON: Partial<Record<FlowAction, React.ComponentType<{ className?: string }>>> = { assign: UserRound, delegate: ArrowRight, return_to_box: ArrowLeft };

const Two: React.FC<{ top: React.ReactNode; under?: React.ReactNode }> = ({ top, under }) => (
  <span>
    <span className="block">{top}</span>
    {under ? <span className="block text-[12px] text-muted">{under}</span> : null}
  </span>
);

/** Working days as the design writes them: "0.3 d". */
const days = (n: number) => `${n.toFixed(1)} d`;

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('');

/**
 * The engineer box's list, as the design draws it: files under the number, the region under Sales, the date under
 * the status, and one action on a row (Take, or Open) with everything else in its menu.
 */
export const EngineerBoxTable: React.FC<{
  caption: string;
  testId: string;
  rows: FlowListRow[];
  loading?: boolean;
  emptyText: string;
  /** Off for the done list: nothing there can be taken. */
  withTake: boolean;
  take: ToTakeColumn;
  actionsOf: (row: FlowListRow) => FlowAction[];
  onOpen: (row: FlowListRow) => void;
  onAction: (row: FlowListRow, action: FlowAction) => void;
  page?: { page: number; pageSize: number; total: number; onPage: (p: number) => void };
}> = ({ caption, testId, rows, loading, emptyText, withTake, take, actionsOf, onOpen, onAction, page }) => {
  const [flowOf, setFlowOf] = useState<string | null>(null);
  const heads = ['Quotation · Files', 'Priority', 'Trx date', 'Customer / project', 'Sales · Region', 'Status · Status updated', 'Engineer', 'TO days / total', withTake ? 'Take · Actions' : 'Actions'];
  return (
    <div data-testid={testId}>
      <div className="overflow-x-auto px-3 pb-2.5">
        <table className="eq-table eq-table-rows eq-wrap-narrow eq-box-table w-full [&_th]:!whitespace-normal max-md:!block max-md:[&_tbody]:block max-md:[&_thead]:sr-only max-md:[&_tr]:!mb-2 max-md:[&_tr]:block max-md:[&_tbody_td]:!flex max-md:[&_tbody_td]:justify-between max-md:[&_tbody_td]:gap-3 max-md:[&_tbody_td]:!rounded-none max-md:[&_tbody_td]:!border-y-0 max-md:[&_tbody_td]:!border-r max-md:[&_tbody_td]:!h-auto max-md:[&_tbody_td]:!py-1 max-md:[&_tbody_td:first-child]:!border-t max-md:[&_tbody_td:last-child]:!border-b max-md:[&_tbody_td]:!pr-3 max-md:[&_tbody_td]:text-right max-md:[&_tbody_td]:!border-l-4 max-md:[&_tbody_td]:!border-l-[var(--row-colour)] max-md:[&_tbody_td]:!pl-3 max-md:[&_tbody_td:not([data-label])]:justify-center max-md:[&_td[data-label]]:before:text-left max-md:[&_td[data-label]]:before:text-muted max-md:[&_td[data-label]]:before:content-[attr(data-label)]">
          <caption className="sr-only">{caption}</caption>
          <thead>
            <tr>
              {heads.map((h, i) => (
                <th key={h} className="text-left">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr>
                <td colSpan={heads.length} className="py-6 text-center text-muted">{loading ? 'Loading…' : emptyText}</td>
              </tr>
            ) : (
              rows.map((row) => {
                const name = `${row.inquiryNumber} V${row.versionNo}`;
                const canTake = withTake && take.canTake(row);
                const files = row.attachmentCount ?? 0;
                const lines = `${row.lineCount} ${row.lineCount === 1 ? 'line' : 'lines'}`;
                return (
                  <tr
                    key={row.inquiryId}
                    tabIndex={0}
                    className="eq-row cursor-pointer"
                    data-tone={rowTone({ late: row.late, returned: row.toStatus === 'RETURNED_TO_SALES', stopped: row.toStatus === 'REJECTED', waiting: row.toStatus === 'ON_HOLD', urgent: row.priority === 'URGENT', done: row.toStatus === 'RELEASED', active: true })}
                    data-late={row.late ? 'true' : undefined}
                    onClick={(e) => {
                      if ((e.target as HTMLElement).closest('[data-row-click="ignore"]')) return;
                      onOpen(row);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && e.target === e.currentTarget) onOpen(row);
                    }}
                  >
                    <td data-label="Quotation · Files">
                      <Two
                        top={<span className="whitespace-nowrap font-bold text-ink">{name}</span>}
                        under={`${row.isUpdate ? 'Update · ' : ''}${lines} · ${files > 0 ? `${files} ${files === 1 ? 'file' : 'files'}` : 'No files'}`}
                      />
                    </td>
                    <td data-label="Priority">{row.priority === 'URGENT' ? <PriorityBadge priority={row.priority} /> : 'Normal'}</td>
                    <td data-label="Trx date">{shortDate(row.trxDate ?? null)}</td>
                    <td data-label="Customer / project">
                      <Two top={row.customerName || '—'} under={[row.projectName, row.customerReference].filter(Boolean).join(' · ')} />
                    </td>
                    <td data-label="Sales · Region">
                      <Two top={row.salesUserName || '—'} under={row.marketRegionLabel} />
                    </td>
                    <td data-label="Status · Status updated">
                      <span className="flex flex-col items-start gap-0.5">
                        <Badge tone={row.late ? 'late' : STATUS_TONE[row.toStatus] ?? 'info'} className="whitespace-nowrap">
                          <span data-status={row.toStatus}>{row.toStatusLabel}{row.late ? ' · Late' : ''}</span>
                        </Badge>
                        <span className="whitespace-nowrap text-[12px] text-muted">{shortDate(row.lastActionAt)}</span>
                      </span>
                    </td>
                    <td data-label="Engineer">
                      {row.engineerName ? (
                        <span className="flex items-center gap-2">
                          <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-tint text-[12.5px] font-semibold text-brand-500" aria-hidden>{initials(row.engineerName)}</span>
                          {row.engineerName}
                        </span>
                      ) : row.toStatus === 'IN_BOX' ? 'In the box' : '—'}
                    </td>
                    <td data-label="TO days / total" className="tabular-nums">
                      <Two top={days(row.counters.technicalOfficeWorkingDays)} under={`Total ${days(row.counters.totalWorkingDays)}`} />
                    </td>
                    <td className="text-left" data-row-click="ignore">
                      <span className="inline-flex items-center justify-end gap-1.5 max-md:w-full max-md:[&>button]:flex-1 max-md:[&>button]:justify-center">
                        {canTake ? (
                          <button type="button" className="eq-btn2 !min-h-[34px] max-md:!min-h-[44px] whitespace-nowrap !border-transparent !bg-tint" disabled={take.takingId !== null} title={`Take ${name}`} aria-label={`Take ${name}`} onClick={() => take.onTake(row)}>
                            <Check className="h-4 w-4" aria-hidden /> {take.takingId === row.inquiryId ? 'Taking…' : 'Take'}
                          </button>
                        ) : (
                          <button type="button" className="eq-btn2 whitespace-nowrap" aria-label={`Open ${name}`} onClick={() => onOpen(row)}>
                            <Eye className="h-4 w-4" aria-hidden /> Open
                          </button>
                        )}
                        <span className="[&_[aria-haspopup]]:!border-transparent [&_[aria-haspopup]]:!bg-transparent [&_[aria-haspopup]]:!shadow-none">
                          <RowMenu label={`More for ${name}`}>
                            {canTake && (
                              <button type="button" role="menuitem" className={ROW_MENU_ITEM} aria-label={`Open ${name}`} onClick={() => onOpen(row)}>
                                <Eye className="h-4 w-4" aria-hidden /> Open
                              </button>
                            )}
                            <button type="button" role="menuitem" className={ROW_MENU_ITEM} data-testid="workflow-button" onClick={() => setFlowOf(row.inquiryId)}>
                              <FlowIcon className="h-4 w-4" /> Workflow
                            </button>
                            {actionsOf(row).map((a) => {
                              const Icon = ACTION_ICON[a];
                              return (
                                <button key={a} type="button" role="menuitem" className={ROW_MENU_ITEM} aria-label={`${ACTION_LABEL[a]} ${name}`} onClick={() => onAction(row, a)}>
                                  {Icon && <Icon className="h-4 w-4" />} {ACTION_LABEL[a]}
                                </button>
                              );
                            })}
                            {withTake && !canTake && row.holderUserId && (
                              <button type="button" role="menuitem" className={ROW_MENU_ITEM} disabled title={`Held by ${row.holderName || 'someone'}`}>
                                <Check className="h-4 w-4" aria-hidden /> Take
                              </button>
                            )}
                          </RowMenu>
                        </span>
                      </span>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
      {page && <Pager page={page.page} pageSize={page.pageSize} total={page.total} onPage={page.onPage} />}
      {flowOf && <WorkflowModal inquiryId={flowOf} open onClose={() => setFlowOf(null)} />}
    </div>
  );
};
