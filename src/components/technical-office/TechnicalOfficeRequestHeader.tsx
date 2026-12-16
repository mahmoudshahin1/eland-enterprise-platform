import React from 'react';
import { PageHeader } from '../ui/PageHeader';
import { VersionLabel } from '../ui/VersionLabel';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import type { InquiryVersionRow } from '../../domain/inquiryVersioning';
import { WorkSlaText, WorkStatusDot } from './TechnicalOfficeWorkTable';
import { technicalOfficeStateLabel, type WorkSla } from './technicalOfficeWorkPresentation';

/**
 * Item 16: the one header of the Technical Office request pages (S3 and the design workbench): inquiry
 * and request number, the inquiry version (the shared VersionLabel), customer, status, SLA and the
 * assignee ("Unassigned" when none).
 */
export interface TechnicalOfficeRequestHeaderProps {
  requestNumber: string;
  inquiryNumber?: string | null;
  inquiryVersion?: InquiryVersionRow | null;
  customerName?: string | null;
  state: string | null | undefined;
  sla?: WorkSla | null;
  assigneeName?: string | null;
  breadcrumbs?: Array<{ label: string; onClick?: () => void }>;
  /** Extra badges (e.g. Read-only, Escalated). */
  badges?: React.ReactNode;
  /** Right-aligned controls (the workbench's mode switch and ticket picker). */
  actions?: React.ReactNode;
}

export const TechnicalOfficeRequestHeader: React.FC<TechnicalOfficeRequestHeaderProps> = ({
  requestNumber,
  inquiryNumber,
  inquiryVersion,
  customerName,
  state,
  sla,
  assigneeName,
  breadcrumbs,
  badges,
  actions,
}) => {
  const status = technicalOfficeStateLabel(state);
  return (
    <PageHeader
      breadcrumbs={breadcrumbs}
      className="mb-0"
      actions={actions}
      title={
        <span className="flex flex-wrap items-center gap-2" data-testid="to-request-header">
          <span className="font-mono">{inquiryNumber || 'No inquiry'}</span>
          <span className="text-slate-400" aria-hidden>
            /
          </span>
          <span className="font-mono">{requestNumber}</span>
          {inquiryVersion && <VersionLabel version={inquiryVersion} />}
          {badges}
        </span>
      }
      description={
        <span className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-slate-600">
          <span>{safeCustomerDisplayName({ name: customerName || undefined })}</span>
          <WorkStatusDot tone={status.tone} label={status.label} />
          <WorkSlaText item={{ sla, state: state ?? null }} />
          <span data-testid="to-header-assignee">
            Assigned to: {assigneeName ? <strong className="text-slate-900">{assigneeName}</strong> : <span className="eq-muted">Unassigned</span>}
          </span>
        </span>
      }
    />
  );
};
