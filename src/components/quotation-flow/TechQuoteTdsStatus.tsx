/**
 * What one cable has as its TDS: the engineer's upload, the approved TDS of its cable version (R13-14.3, with Open, who and when),
 * the Cable Master's own sheet for a chosen cable with neither, or nothing. The server decides which counts; this only shows it.
 */
import React from 'react';
import { cairoDateTime } from '../../domain/cairoDateTime';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { masterSheetOf } from './TechQuoteHelpers';

const OK_BADGE = 'inline-flex items-center rounded-chip bg-success-50 px-2.5 py-0.5 text-[12px] font-semibold text-success-600';

export const TechQuoteTdsStatus: React.FC<{ line: TechnicalLine; onOpenApproved?: (line: TechnicalLine) => void; onOpenSheet?: (materialNumber: string) => void }> = ({ line, onOpenApproved, onOpenSheet }) => {
  const { technicalOffer: upload, approvedTds: approved, approvedTdsNote: note } = line;
  const sheetOf = masterSheetOf(line);
  return (
    <div className="space-y-1.5">
      {upload && (
        <div className="space-y-0.5">
          <span className={OK_BADGE}>TDS Uploaded</span>
          <div className="max-w-[140px] truncate text-[12px] text-slate-600" title={upload.fileName}>
            {upload.fileName}
          </div>
        </div>
      )}
      {approved && (
        <div className="max-w-[170px] space-y-0.5" data-testid="techquote-approved-tds">
          <span className={OK_BADGE}>TDS approved</span>
          <div className="truncate text-[12px] text-slate-600" title={approved.fileName}>
            {approved.fileName}
          </div>
          <div className="text-[12px] text-slate-600">
            by {approved.approvedByName ?? 'a Technical Office manager'} on {cairoDateTime(approved.approvedAt)}, version {approved.versionNo}
          </div>
          {onOpenApproved && (
            <button type="button" className="text-[12px] font-semibold text-brand-500 hover:underline" aria-label={`Open approved TDS of line ${line.lineNumber}`} onClick={() => onOpenApproved(line)}>
              Open
            </button>
          )}
          {upload && <div className="text-[12px] text-slate-500">The uploaded file is used.</div>}
        </div>
      )}
      {sheetOf && (
        <div className="max-w-[170px] space-y-0.5" data-testid="techquote-master-tds">
          <span className={OK_BADGE}>TDS from Cable Master</span>
          {onOpenSheet && (
            <button type="button" className="block text-[12px] font-semibold text-brand-500 hover:underline" aria-label={`Open the Cable Master TDS of line ${line.lineNumber}`} onClick={() => onOpenSheet(sheetOf)}>
              Open
            </button>
          )}
        </div>
      )}
      {!upload && !approved && !sheetOf && (
        <span className="inline-flex items-center rounded-chip bg-near-tint px-2.5 py-0.5 text-[12px] font-semibold text-near">TDS Missing</span>
      )}
      {!approved && note && (
        <div className="max-w-[170px] text-[12px] text-accent-700" data-testid="techquote-approved-tds-note">
          {note}
        </div>
      )}
    </div>
  );
};
