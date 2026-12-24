import React from 'react';
import { Badge, dateOnly } from './PackingFields';

/** R13-7A: the status of one safety-data version and its buttons: a draft is edited and verified, a verified version is never edited, any version is retired. */
export const SafetyVersionActions: React.FC<{
  label: string;
  versionNo: number;
  status: 'DRAFT' | 'VERIFIED' | 'RETIRED';
  verifiedBy: string | null;
  verifiedAt: string | null;
  canEdit: boolean;
  busy: boolean;
  onEdit: () => void;
  onVerify: () => void;
  onRetire: () => void;
}> = ({ label, versionNo, status, verifiedBy, verifiedAt, canEdit, busy, onEdit, onVerify, onRetire }) => (
  <div className="flex flex-wrap items-center gap-1">
    <Badge tone={status === 'VERIFIED' ? 'ok' : status === 'DRAFT' ? 'wait' : 'off'}>{status === 'VERIFIED' ? 'Verified' : status === 'DRAFT' ? 'Draft' : 'Retired'}</Badge>
    {status === 'VERIFIED' && verifiedBy && <span className="text-[11px] text-slate-600">by {verifiedBy} on {dateOnly(verifiedAt)}</span>}
    {canEdit && status === 'DRAFT' && (
      <>
        <button type="button" className="eq-btn2" disabled={busy} onClick={onEdit} aria-label={`Edit draft version ${versionNo} of ${label}`}>Edit draft</button>
        <button type="button" className="eq-btn2 font-semibold" disabled={busy} onClick={onVerify} aria-label={`Verify version ${versionNo} of ${label}`}>Verify</button>
      </>
    )}
    {canEdit && status !== 'RETIRED' && (
      <button type="button" className="eq-btn2" disabled={busy} onClick={onRetire} aria-label={`Retire version ${versionNo} of ${label}`}>Retire</button>
    )}
  </div>
);
