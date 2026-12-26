/** Approve and Reject under one import: what is waiting, or what is picked. R13-9, R13-14.6. */
import React, { useState } from 'react';
import { importCounts } from './cableImportLabels';

export interface ImportAmount {
  cables: number;
  drums: number;
  lists: number;
}

const total = (a: ImportAmount) => a.cables + a.drums + a.lists;

interface Props {
  busy: boolean;
  /** Nothing is approved before the review is on the screen. */
  reviewed: boolean;
  reviewFailed: boolean;
  /** Everything that waits, and what of it is picked. */
  waiting: ImportAmount;
  picked: ImportAmount;
  /** Whether anything at all was picked (also rows somebody else has decided since). */
  anyPicked: boolean;
  opened: number;
  openAllUpTo: number;
  paged: boolean;
  /** The import has drum rows or cable drum lists waiting: the buttons then say what they take. */
  hasDrums: boolean;
  /** Uploaded on a quotation: the buttons say Add to master and Return to engineer. */
  ofQuotation?: boolean;
  onApprove: () => void;
  onReject: (reason: string) => Promise<void>;
  children?: React.ReactNode;
}

export const CableImportDecide: React.FC<Props> = ({ busy, reviewed, reviewFailed, waiting, picked, anyPicked, opened, openAllUpTo, paged, hasDrums, ofQuotation, onApprove, onReject, children }) => {
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const label = (verb: 'Approve' | 'Reject') => {
    if (ofQuotation) return `${verb === 'Approve' ? 'Add to master' : 'Return to engineer'} (${anyPicked ? total(picked) : `all ${total(waiting)}`})`;
    if (!hasDrums) return anyPicked ? `${verb} the ${total(picked)} picked` : `${verb} all ${total(waiting)}`;
    const amount = anyPicked ? picked : waiting;
    return `${verb} ${anyPicked ? 'the picked' : 'all'}: ${importCounts(amount.cables, amount.drums, amount.lists) || 'none waiting'}`;
  };
  const close = () => {
    setRejecting(false);
    setReason('');
  };
  return (
    <div className="space-y-2">
      {children}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className="eq-btn2" disabled={busy || !reviewed} data-testid="cable-import-approve" onClick={onApprove}>
          {label('Approve')}
        </button>
        {!rejecting && (
          <button type="button" className="eq-btn3" disabled={busy} data-testid="cable-import-reject" onClick={() => setRejecting(true)}>
            {label('Reject')}
          </button>
        )}
        {!reviewed && (
          <span className="text-[12px] text-slate-600" data-testid="cable-import-approve-why">
            {reviewFailed ? 'Approve is off: the fields and the BOM could not be loaded. Press Retry.' : 'Approve is off until the fields and the BOM are loaded.'}
          </span>
        )}
        {total(waiting) > openAllUpTo && (
          <span className="text-[12px] text-slate-600" data-testid="cable-import-opened">
            {opened} of {total(waiting)} rows opened
          </span>
        )}
      </div>
      {paged && !anyPicked && (
        <p className="text-[12px] text-slate-600">
          {hasDrums ? '"Approve all" means every waiting cable row, drum row and cable drum list, on every page.' : `"Approve all ${total(waiting)}" means every waiting row, on every page.`}
        </p>
      )}
      {rejecting && (
        <div className="space-y-1" data-testid="cable-import-reject-form">
          <label className="block text-[12px] font-semibold">
            {ofQuotation ? 'Why do you return it?' : 'Why do you reject it?'} (needed, in English)
            <textarea className="eq-input mt-1" rows={2} aria-label="Reason for rejecting" value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button type="button" className="eq-btn2" disabled={busy || !reason.trim()} data-testid="cable-import-reject-confirm" onClick={() => void onReject(reason.trim()).then(close)}>
              {ofQuotation ? 'Return to engineer' : 'Reject'}
            </button>
            <button type="button" className="eq-btn3" onClick={close}>
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
