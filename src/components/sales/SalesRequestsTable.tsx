import React from 'react';
import { SALES_WORKBENCH_STATE_LABEL, type SalesWorkbenchState } from '../../domain/salesWorkbench';
import type { SalesRequestDto } from '../../services/salesWorkbenchApiService';
import { ProcessBadge } from '../technical-office/ProcessBadge';
import { Badge, type BadgeTone } from '../ui/Badge';
import { RowNumber } from '../ui/Row';
import { Table, TBody, Td, Th, THead, Tr } from '../ui/Table';
import { rowTone } from '../ui/rowTone';

const STATE_TONE: Record<SalesWorkbenchState, BadgeTone> = {
  READY_FOR_SALES: 'info',
  IN_PROGRESS: 'info',
  QUOTED: 'info',
  WON: 'success',
  LOST: 'neutral',
  RETURNED: 'returned',
  CANCELLED_BY_CUSTOMER: 'neutral',
};

/** The state of a request, and the customer's open ask to cancel it beside it. */
export const SalesRequestState: React.FC<{ request: Pick<SalesRequestDto, 'state' | 'cancelRequestPending' | 'customerCancelReason'> }> = ({ request: r }) => (
  <span className="flex flex-wrap items-center gap-1.5" data-testid={r.state === 'CANCELLED_BY_CUSTOMER' ? 'sales-row-cancelled-by-customer' : undefined}>
    <Badge tone={STATE_TONE[r.state]}>{SALES_WORKBENCH_STATE_LABEL[r.state]}</Badge>
    {r.cancelRequestPending ? (
      <span data-testid="sales-row-cancel-requested">
        <Badge tone="warning">Cancel requested</Badge>
      </span>
    ) : null}
    {r.state === 'CANCELLED_BY_CUSTOMER' && r.customerCancelReason ? (
      <span className="block w-full max-w-[240px] break-words text-[13px] text-muted">Reason: {r.customerCancelReason}</span>
    ) : null}
  </span>
);

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Every request that reached Sales, one raised row each; a row opens the request in its window. */
export const SalesRequestsTable: React.FC<{
  requests: SalesRequestDto[];
  openId: string | null;
  /** A click on a row (not on its own controls) opens the request in place; Enter does the same. */
  onRowClick: (event: React.MouseEvent<HTMLElement>, r: SalesRequestDto) => void;
  onOpen: (id: string) => void;
  valueOf: (r: SalesRequestDto) => string;
  ageOf: (iso: string) => string;
  actionsFor: (r: SalesRequestDto) => React.ReactNode;
}> = ({ requests, openId, onRowClick, onOpen, valueOf, ageOf, actionsFor }) => (
  <Table raised minWidth={940} className="eq-stack-phone !border-0 !p-0 !shadow-none max-sm:[&_table]:!block max-sm:[&_table]:!min-w-0 max-sm:[&_td]:!px-1 max-[1599px]:[&_td]:!px-2 max-[1599px]:[&_th]:!px-2 max-[1599px]:[&_td]:text-[13px]">
    <THead>
      <tr>
        <Th>INQ # · TCR #</Th>
        <Th>Customer</Th>
        <Th>Type</Th>
        <Th>Cable</Th>
        <Th numeric>Value</Th>
        <Th>Sales Rep</Th>
        <Th>Status</Th>
        <Th numeric>In Sales</Th>
        <Th>Actions</Th>
      </tr>
    </THead>
    <TBody>
      {requests.map((r) => (
        <Tr
          key={r.id}
          id={`sales-request-${r.id}`}
          tone={rowTone({
            returned: r.state === 'RETURNED',
            waiting: r.cancelRequestPending,
            done: r.state === 'WON',
            active: r.state === 'READY_FOR_SALES' || r.state === 'IN_PROGRESS' || r.state === 'QUOTED',
          })}
          tabIndex={0}
          onClick={(event) => onRowClick(event, r)}
          onKeyDown={(event) => {
            if (event.target === event.currentTarget && event.key === 'Enter') onOpen(r.id);
          }}
          className={`cursor-pointer ${openId === r.id ? '[&>td]:!bg-tint' : ''}`}
        >
          <Td data-label="INQ # · TCR #">
            <RowNumber className="!text-ink">{r.inquiryNumber}</RowNumber>
            <span className="block text-[13px] text-muted">{r.tcrNumbers.join(', ') || '—'}</span>
          </Td>
          <Td data-label="Customer" className="min-w-[110px] break-words">{r.customerName}</Td>
          <Td data-label="Type">
            <ProcessBadge processCode={r.vip ? 'VIP_FAST_TRACK' : 'STANDARD_WORKFLOW'} />
          </Td>
          <Td data-label="Cable" className="min-w-[150px] max-w-[280px] break-words">
            {r.cableSummary || '—'}
            {r.lineCount > 0 && <span className="block text-[13px] text-muted">{r.lineCount} cable line{r.lineCount === 1 ? '' : 's'}</span>}
          </Td>
          <Td data-label="Value" numeric className="whitespace-nowrap">{valueOf(r)}</Td>
          <Td data-label="Sales Rep" className="break-words">
            <span className="flex items-center gap-2 max-sm:justify-end">
              {r.assigneeName && (
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-tint text-[12px] font-semibold text-brand-500" aria-hidden>{initials(r.assigneeName)}</span>
              )}
              <span>{r.assigneeName ?? 'Unassigned'}</span>
            </span>
          </Td>
          <Td data-label="Status" className="max-sm:[&>span]:justify-end">
            <SalesRequestState request={r} />
          </Td>
          <Td data-label="In Sales" numeric className="whitespace-nowrap">{ageOf(r.receivedAt)}</Td>
          <Td data-label="Actions" className="max-sm:[&>div]:justify-end max-sm:[&:has(>div:empty)]:!hidden">{actionsFor(r)}</Td>
        </Tr>
      ))}
    </TBody>
  </Table>
);
