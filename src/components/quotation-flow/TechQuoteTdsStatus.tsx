/**
 * What one cable has as its TDS: the engineer's upload, the approved TDS of its cable version (R13-14.3, with Open, who and when),
 * or neither. The server decides which counts; this only shows it.
 */
import React from 'react';
import { cairoDateTime } from '../../domain/cairoDateTime';
import type { TechnicalLine } from '../../services/quotationFlowApiService';

const OK_BADGE = 'inline-flex items-center border border-green-600 px-1.5 py-0.5 text-[11px] font-semibold text-green-700';

export const TechQuoteTdsStatus: React.FC<{ line: TechnicalLine; onOpenApproved?: (line: TechnicalLine) => void }> = ({ line, onOpenApproved }) => {
  const { technicalOffer: upload, approvedTds: approved, approvedTdsNote: note } = line;
  return (
    <div className="space-y-1.5">
      {upload && (
        <div className="space-y-0.5">
          <span className={OK_BADGE}>TDS Uploaded</span>
          <div className="max-w-[140px] truncate text-[11px] text-slate-600" title={upload.fileName}>
            {upload.fileName}
          </div>
        </div>
      )}
      {approved && (
        <div className="max-w-[170px] space-y-0.5" data-testid="techquote-approved-tds">
          <span className={OK_BADGE}>TDS approved</span>
          <div className="truncate text-[11px] text-slate-600" title={approved.fileName}>
            {approved.fileName}
          </div>
          <div className="text-[11px] text-slate-600">
            by {approved.approvedByName ?? 'a Technical Office manager'} on {cairoDateTime(approved.approvedAt)}, version {approved.versionNo}
          </div>
          {onOpenApproved && (
            <button type="button" className="text-[11px] font-semibold text-[#0050a2] hover:underline" aria-label={`Open approved TDS of line ${line.lineNumber}`} onClick={() => onOpenApproved(line)}>
              Open
            </button>
          )}
          {upload && <div className="text-[11px] text-slate-500">The uploaded file is used.</div>}
        </div>
      )}
      {!upload && !approved && (
        <span className="inline-flex items-center border border-[#f05335] px-1.5 py-0.5 text-[11px] font-semibold text-[#f05335]">TDS Missing</span>
      )}
      {!approved && note && (
        <div className="max-w-[170px] text-[11px] text-[#9a3412]" data-testid="techquote-approved-tds-note">
          {note}
        </div>
      )}
    </div>
  );
};
