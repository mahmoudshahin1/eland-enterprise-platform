import React from 'react';
import { Badge, type BadgeTone } from '../ui/Badge';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { rowTone, type RowTone } from '../ui/rowTone';
import {
  formatQty,
  integrationIsFutureOnly,
  integrationStatusLabel,
  operationalStatusLabel,
  orderFulfillmentModeLabel,
  orderOriginLabel,
  type TraceabilityStep,
} from '../../services/commercialFulfillmentWorkflow';
import type { FulfillmentExceptionKind } from '../../services/commercialFulfillmentWorkflow';

export function OperationalStatusBadge({ status }: { status?: string | null }) {
  const s = (status || '').toUpperCase();
  let tone: BadgeTone = 'neutral';
  if (s === 'DRAFT') tone = 'warning';
  else if (s === 'CONFIRMED' || s === 'ACTIVE') tone = 'info';
  else if (s === 'COMPLETED') tone = 'success';
  else if (s === 'EXPIRED') tone = 'late';
  return <Badge tone={tone}>{operationalStatusLabel(status)}</Badge>;
}

/** The colour of an order's or agreement's row: what it says about the record, and nothing about its integration. */
export function fulfillmentRowTone(status?: string | null): RowTone {
  const s = (status || '').toUpperCase();
  return rowTone({
    stopped: s === 'EXPIRED',
    waiting: s === 'DRAFT',
    done: s === 'COMPLETED',
    active: s === 'CONFIRMED' || s === 'ACTIVE',
  });
}

/** D365 / integration — always labelled as future; never implies live sync. */
export function IntegrationFutureBadge({ status }: { status?: string | null }) {
  return (
    <Badge tone="neutral">
      {integrationStatusLabel(status)}
      {integrationIsFutureOnly(status) ? ' · future' : ''}
    </Badge>
  );
}

export function OriginModeBadges({
  origin,
  mode,
}: {
  origin?: string | null;
  mode?: string | null;
}) {
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone="brand">{orderOriginLabel(origin)}</Badge>
      <Badge tone="neutral">{orderFulfillmentModeLabel(mode)}</Badge>
    </span>
  );
}

export function FulfillmentExceptionAlert({
  title,
  message,
  kind,
}: {
  title: string;
  message: string;
  kind?: FulfillmentExceptionKind;
}) {
  return (
    <div
      role="alert"
      data-exception-kind={kind || 'generic'}
      className="rounded-panel border border-error-100 bg-error-50 px-4 py-3 text-sm text-error-600 space-y-0.5"
    >
      <p className="font-bold">{title}</p>
      <p className="text-error-600/90">{message}</p>
    </div>
  );
}

export function TraceabilityRail({ steps, title = 'Traceability' }: { steps: TraceabilityStep[]; title?: string }) {
  if (!steps.length) return null;
  return (
    <Card title={title}>
      <dl className="m-0 divide-y divide-line text-[13px]">
        {steps.map((step) => (
          <div key={step.key} className="flex items-baseline justify-between gap-3 py-2 first:pt-0">
            <dt className="shrink-0 text-muted">{step.label}</dt>
            <dd className={`m-0 min-w-0 break-words text-end font-semibold ${step.muted ? 'text-muted' : 'text-ink'}`}>
              {step.href ? (
                <a href={step.href} data-testid={`trace-link-${step.key}`} className="eq-link hover:underline">
                  {step.value}
                </a>
              ) : (
                step.value
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 text-[12px] text-muted">Configuration, engineering, BOM and costing are read-only, as saved with the document.</p>
    </Card>
  );
}

export function QtyCell({
  value,
  uom,
}: {
  value: number | string | null | undefined;
  uom?: string | null;
}) {
  return <span className="whitespace-nowrap tabular-nums">{formatQty(value, uom)}</span>;
}

interface ConfirmCreateDialogProps {
  open: boolean;
  title: string;
  summary: React.ReactNode;
  confirmLabel: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmCreateDialog({
  open,
  title,
  summary,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
}: ConfirmCreateDialogProps) {
  return (
    <Modal
      open={open}
      onClose={busy ? () => undefined : onCancel}
      title={title}
      widthClassName="max-w-[500px]"
      footer={
        <>
          <Button variant="primary" onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </Button>
          <Button variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </>
      }
    >
      <div className="space-y-2 text-sm text-ink">{summary}</div>
      <p className="text-[13px] text-muted">Creates an EPC document only. It is not posted to D365 yet.</p>
    </Modal>
  );
}

export function DrumCuttingSummary({
  cuttingLengthMeters,
  numberOfCuts,
  drumType,
  drumQuantity,
  availableStockQuantity,
}: {
  cuttingLengthMeters?: number | string | null;
  numberOfCuts?: number | null;
  drumType?: string | null;
  drumQuantity?: number | string | null;
  availableStockQuantity?: number | string | null;
}) {
  const parts = [
    cuttingLengthMeters != null && cuttingLengthMeters !== '' ? `Cut ${cuttingLengthMeters} m` : null,
    numberOfCuts != null ? `${numberOfCuts} cuts` : null,
    drumType ? `Drum ${drumType}` : null,
    drumQuantity != null && drumQuantity !== '' ? `×${drumQuantity}` : null,
    availableStockQuantity != null && availableStockQuantity !== ''
      ? `Stock snap ${availableStockQuantity}`
      : null,
  ].filter(Boolean);
  if (!parts.length) return <span className="text-muted">—</span>;
  return <span>{parts.join(' · ')}</span>;
}

/** What a step just did, in one line on the page. */
export function DoneNote({ children }: { children: React.ReactNode }) {
  return (
    <p role="status" className="rounded-field border border-success-100 bg-success-50 px-4 py-2.5 text-sm text-success-600">
      {children}
    </p>
  );
}

/** Inline reason when an action is unavailable — never silently disable without this. */
export function DisabledActionHint({ children }: { children: React.ReactNode }) {
  return (
    <p className="rounded-field border border-line bg-brand-surface px-3 py-2 text-[13px] text-muted">
      {children}
    </p>
  );
}
