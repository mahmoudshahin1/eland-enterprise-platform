import React, { useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { VersionLabel } from '../ui/VersionLabel';
import { Badge, type BadgeTone } from '../ui/Badge';
import { CableFace } from '../ui/art3d/CableFace';
import { shouldOpenOnRowClick } from '../ui/rowClick';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import {
  formatWorkDateTime,
  groupWorkByInquiry,
  inquiryRowClickAction,
  technicalOfficeSlaLabel,
  technicalOfficeStateLabel,
  type TechnicalOfficeInquiryGroup,
  type TechnicalOfficeWorkItem,
  type WorkTone,
} from './technicalOfficeWorkPresentation';

/**
 * Items 12 and 13: the one Technical Office work table. One row per inquiry with its requests nested
 * under it (the item 5 expander), a count of requests on the row, who sent it and when, its status,
 * SLA and assignee. A click anywhere on a row opens it; controls on the row keep their own action.
 * The manager dashboard (S1) and the engineer's My work (S6) both use it.
 */
const BADGE: Record<WorkTone, BadgeTone> = { error: 'late', warning: 'near', success: 'success', brand: 'info', neutral: 'neutral' };

export const WorkStatusDot: React.FC<{ tone: WorkTone; label: string }> = ({ tone, label }) => (
  <Badge tone={BADGE[tone]}>
    <span className="eq-status-dot" data-tone={tone} aria-hidden="true" />
    {label}
  </Badge>
);

/** The colour of a row's edge: its time limit first, then its status. */
function rowToneOf(item: Pick<TechnicalOfficeWorkItem, 'sla' | 'state'>): string {
  const sla = technicalOfficeSlaLabel(item.sla, item.state).tone;
  if (sla === 'error') return 'late';
  // Back from Costing has its own colour, as drawn.
  if (item.state === 'RETURNED_TO_TO') return 'returned';
  const status = technicalOfficeStateLabel(item.state).tone;
  if (status === 'error') return 'late';
  if (sla === 'warning') return 'near';
  return status === 'success' ? 'ok' : status === 'warning' ? 'warn' : 'info';
}

/** The engineer's initials beside the name, as drawn. */
const Person: React.FC<{ name: string }> = ({ name }) => (
  <span className="inline-flex items-center gap-2">
    <span className="grid h-8 w-8 flex-none place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500" aria-hidden>
      {name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
    </span>
    {name}
  </span>
);

export const WorkSlaText: React.FC<{ item: Pick<TechnicalOfficeWorkItem, 'sla' | 'state'> }> = ({ item }) => {
  const sla = technicalOfficeSlaLabel(item.sla, item.state);
  return <span className="whitespace-nowrap tabular-nums"><Badge tone={BADGE[sla.tone]}>{sla.label}</Badge></span>;
};

export interface TechnicalOfficeWorkTableProps {
  items: TechnicalOfficeWorkItem[];
  /** Opens a request's details (S3) or design. */
  onOpenRequest: (item: TechnicalOfficeWorkItem) => void;
  /**
   * Opens the inquiry's own details (staff inquiry screen). When given, the inquiry number is a link to the
   * inquiry and the request number (TCR) under it a link to the request; a user who may not open
   * inquiries gets plain text.
   */
  onOpenInquiry?: (inquiryId: string) => void;
  /** Opens the request details page from the TCR link. Defaults to onOpenRequest. */
  onOpenRequestDetails?: (item: TechnicalOfficeWorkItem) => void;
  /** Row actions for one request (Assign, Escalate, the next step…); rendered on the row itself. */
  renderActions?: (item: TechnicalOfficeWorkItem) => React.ReactNode;
  /** "newest" (manager dashboard) or "urgent" (My work). */
  order?: 'newest' | 'urgent';
  emptyText: string;
  /** Show the "Assigned to" column (hidden on My work, where everything is the viewer's). */
  showAssignee?: boolean;
  caption?: string;
  /** Open every multi-request inquiry from the start (used by tests and printing). */
  defaultExpanded?: boolean;
}

/** The inquiry number and the request number (TCR) read as links: underlined on hover, focusable. */
const WORK_LINK =
  'font-semibold text-brand-700 hover:underline focus-visible:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 text-left';

const COLUMNS = ['Inquiry', 'Customer', 'Sent by', 'Sent', 'Status', 'SLA'];

export const TechnicalOfficeWorkTable: React.FC<TechnicalOfficeWorkTableProps> = ({
  items,
  onOpenRequest,
  onOpenInquiry,
  onOpenRequestDetails,
  renderActions,
  order = 'newest',
  emptyText,
  showAssignee = true,
  caption,
  defaultExpanded = false,
}) => {
  const openRequestDetails = onOpenRequestDetails ?? onOpenRequest;
  const groups = groupWorkByInquiry(items, order);
  // An inquiry the user has not toggled follows `defaultExpanded`, so groups that appear after a refresh
  // open the same way (My work opens them all, so any request is one click away).
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const isExpanded = (key: string) => expanded[key] ?? defaultExpanded;
  const columns = [...COLUMNS, ...(showAssignee ? ['Assigned to'] : []), ...(renderActions ? ['Actions'] : [])];

  const toggle = (key: string) => setExpanded((prev) => ({ ...prev, [key]: !(prev[key] ?? defaultExpanded) }));

  const openGroup = (group: TechnicalOfficeInquiryGroup) => {
    if (inquiryRowClickAction(group) === 'open-request') onOpenRequest(group.lead);
    else toggle(group.key);
  };

  /** Rows open from the keyboard too (Enter or Space on the focused row). */
  const keyOpen = (event: React.KeyboardEvent, open: () => void) => {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open();
    }
  };

  return (
    <div className="overflow-x-auto px-3 pb-2.5">
      <table className="eq-table eq-table-rows w-full" data-testid="to-work-table">
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {groups.length === 0 && (
            <tr>
              <td colSpan={columns.length} className="py-6 text-center eq-muted">
                {emptyText}
              </td>
            </tr>
          )}
          {groups.map((group) => {
            const isOpen = isExpanded(group.key);
            // A multi-request inquiry shows its most urgent request's status and SLA (the lead).
            const status = technicalOfficeStateLabel(group.lead.state);
            const single = group.requestCount === 1;
            return (
              <React.Fragment key={group.key}>
                <tr
                  className="eq-row cursor-pointer"
                  data-tone={rowToneOf(group.lead)}
                  data-testid="to-inquiry-row"
                  tabIndex={0}
                  onKeyDown={(event) => keyOpen(event, () => openGroup(group))}
                  onClick={(event) => {
                    if (shouldOpenOnRowClick(event)) openGroup(group);
                  }}
                >
                  <td className="py-3">
                    <div className="flex items-center gap-2">
                      {!single && (
                        <button
                          type="button"
                          aria-expanded={isOpen}
                          aria-label={`${isOpen ? 'Hide' : 'Show'} the ${group.requestCount} requests of ${group.inquiryNumber || 'this inquiry'}`}
                          onClick={() => toggle(group.key)}
                          className="inline-flex h-7 w-7 items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {onOpenInquiry && group.inquiryId && group.inquiryNumber ? (
                            <button
                              type="button"
                              data-testid="to-open-inquiry"
                              className={WORK_LINK}
                              title={`Open inquiry ${group.inquiryNumber}`}
                              onClick={() => onOpenInquiry(group.inquiryId as string)}
                            >
                              {group.inquiryNumber}
                            </button>
                          ) : (
                            <span className="font-semibold text-brand-700">{group.inquiryNumber || group.lead.requestNumber}</span>
                          )}
                          {group.inquiryVersion && <VersionLabel version={group.inquiryVersion} />}
                        </div>
                        <span className="text-[12px] text-slate-500" data-testid="to-request-count">
                          {single ? (
                            <>
                              <button
                                type="button"
                                data-testid="to-open-request"
                                className={`${WORK_LINK} text-[12px] font-normal`}
                                title={`Open request ${group.lead.requestNumber}`}
                                onClick={() => openRequestDetails(group.lead)}
                              >
                                {group.lead.requestNumber}
                              </button>
                              {group.lead.description ? ` · ${group.lead.description}` : ''}
                            </>
                          ) : (
                            `${group.requestCount} requests`
                          )}
                        </span>
                      </div>
                    </div>
                  </td>
                  <td>{safeCustomerDisplayName({ name: group.customerName || undefined })}</td>
                  <td>{group.sentByName || <span className="eq-muted">Not recorded</span>}</td>
                  <td className="whitespace-nowrap tabular-nums">{formatWorkDateTime(group.sentAt)}</td>
                  <td>
                    <WorkStatusDot tone={status.tone} label={status.label} />
                  </td>
                  <td>
                    <WorkSlaText item={group.lead} />
                  </td>
                  {showAssignee && (
                    <td>{group.assigneeSummary === 'Unassigned' ? <span className="eq-muted">Unassigned</span> : /,|Unassigned/.test(group.assigneeSummary) ? group.assigneeSummary : <Person name={group.assigneeSummary} />}</td>
                  )}
                  {renderActions && <td>{single ? renderActions(group.lead) : null}</td>}
                </tr>
                {!single &&
                  isOpen &&
                  group.requests.map((item) => {
                    const st = technicalOfficeStateLabel(item.state);
                    return (
                      <tr
                        key={item.id}
                        className="eq-row cursor-pointer"
                        data-tone={rowToneOf(item)}
                        data-testid="to-request-row"
                        tabIndex={0}
                        onKeyDown={(event) => keyOpen(event, () => onOpenRequest(item))}
                        onClick={(event) => {
                          if (shouldOpenOnRowClick(event)) onOpenRequest(item);
                        }}
                      >
                        <td className="py-3 ps-6">
                          <div className="flex items-center gap-3">
                          <CableFace description={item.description} />
                          <div className="min-w-0">
                          <button
                            type="button"
                            data-testid="to-open-request"
                            className={WORK_LINK}
                            title={`Open request ${item.requestNumber}`}
                            onClick={() => openRequestDetails(item)}
                          >
                            {item.requestNumber}
                          </button>
                          {item.description && <span className="block text-[12px] text-slate-500">{item.description}</span>}
                          </div>
                          </div>
                        </td>
                        <td>{safeCustomerDisplayName({ name: item.customerName || undefined })}</td>
                        <td>{item.sentByName || <span className="eq-muted">Not recorded</span>}</td>
                        <td className="whitespace-nowrap tabular-nums">{formatWorkDateTime(item.sentAt ?? item.createdAt)}</td>
                        <td>
                          <WorkStatusDot tone={st.tone} label={st.label} />
                        </td>
                        <td>
                          <WorkSlaText item={item} />
                        </td>
                        {showAssignee && <td>{item.assignedToName ? <Person name={item.assignedToName} /> : <span className="eq-muted">Unassigned</span>}</td>}
                        {renderActions && <td>{renderActions(item)}</td>}
                      </tr>
                    );
                  })}
              </React.Fragment>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
