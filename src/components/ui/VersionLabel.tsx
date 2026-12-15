import React from 'react';
import { Badge, type BadgeTone } from './Badge';
import { inquiryVersionLabel, type InquiryVersionRow, type VersionLabelTone } from '../../domain/inquiryVersioning';

/**
 * Item 10.3: the one version label. Renders "V3 · Current", "V2 · Superseded" or "V3 · Approved"
 * in the header, the version list, the offer and every document. No screen writes its own version text.
 */
const TONE: Record<VersionLabelTone, BadgeTone> = {
  current: 'brand',
  approved: 'approved',
  superseded: 'neutral',
  canceled: 'error',
};

export interface VersionLabelProps {
  /** The inquiry version row (versionNo, isCurrent, status, commercialMetadata). */
  version: InquiryVersionRow;
  className?: string;
}

export const VersionLabel: React.FC<VersionLabelProps> = ({ version, className = '' }) => {
  const label = inquiryVersionLabel(version);
  return (
    <Badge tone={TONE[label.tone]} className={`font-mono tabular-nums ${className}`.trim()}>
      <span data-testid="version-label">{label.text}</span>
    </Badge>
  );
};

/** A quotation carries its inquiry version's number; it shows the same label as that version. */
export const QuotationVersionLabel: React.FC<{
  quotation: { versionNo?: number | null; isCurrent?: boolean | null; status?: string | null };
  className?: string;
}> = ({ quotation, className = '' }) => {
  const status = String(quotation.status || '').toUpperCase();
  const row: InquiryVersionRow = {
    versionNo: quotation.versionNo,
    isCurrent: quotation.isCurrent !== false && status !== 'SUPERSEDED',
    status: status === 'CANCELLED' ? 'CANCELLED' : 'DRAFT',
    commercialMetadata: status === 'ACCEPTED' ? { portalLifecycle: 'ACCEPTED' } : {},
  };
  return <VersionLabel version={row} className={className} />;
};
