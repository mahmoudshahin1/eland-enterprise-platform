import React from 'react';
import type { CustomCableRequestDto } from '../../services/customCableRequestApiService';
import { ProcessBadge } from '../technical-office/ProcessBadge';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Button } from '../ui/Button';
import { RowNumber } from '../ui/Row';
import { rowTone, type RowTone } from '../ui/rowTone';

/** Sales has the next step on a costed cable; the customer has it once notified; an approved one is done here. */
export const salesCableTone = (state: string): RowTone =>
  rowTone({ waiting: state === 'SALES_READY', done: state === 'CUSTOMER_APPROVED', active: state === 'CUSTOMER_NOTIFIED' });

const BADGE: Record<string, BadgeTone> = { SALES_READY: 'near', CUSTOMER_APPROVED: 'success', CUSTOMER_NOTIFIED: 'info' };

/** One custom cable back from Costing, as Sales reads it: which request, which cable, where it stands, and Open. */
export const SalesCableRow: React.FC<{ request: CustomCableRequestDto; statusLabel: string; onOpen: () => void }> = ({ request, statusLabel, onOpen }) => (
  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[14px]">
    <div className="min-w-0 flex-1 basis-[280px]">
      <RowNumber>
        {request.inquiryNumber || '—'} · line {request.lineNumber ?? '—'} · {request.requestNumber}
      </RowNumber>
      <p className="break-words text-ink">{request.description}</p>
      <p className="break-words text-[13px] text-muted">
        {request.customerName || 'Customer'}
        {request.requestedLengthMeters ? ` · ${request.requestedLengthMeters.toLocaleString()} m requested` : ''}
        {request.createdMaterialNumber ? ` · cable ${request.createdMaterialNumber}` : ''}
      </p>
      {request.lastReason && <p className="break-words text-[13px] text-near">Note: {request.lastReason}</p>}
      {request.state === 'CUSTOMER_APPROVED' && <p className="text-[13px] text-success-500">Customer approved — create a Sales Order in ERP to fulfil this cable.</p>}
    </div>
    <span className="flex flex-wrap items-center gap-1.5">
      <ProcessBadge processCode={request.processCode} />
      <Badge tone={BADGE[request.state] ?? 'neutral'}>{statusLabel}</Badge>
    </span>
    <Button variant="secondary" size="sm" onClick={onOpen} aria-label={`Open ${request.requestNumber}`}>
      Open
    </Button>
  </div>
);
