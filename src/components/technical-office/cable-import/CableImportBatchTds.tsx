/** The TDS files of one import as a whole: Add TDS files, the sending progress, and the PDFs no cable was chosen for. R13-14.2. */
import React from 'react';
import type { CableImportBatchView } from '../../../services/cableImportApiService';
import { QUIET_BUTTON, type TdsActions } from './CableImportRowTds';
import type { TdsUploads } from './useTdsUploads';

interface Props {
  b: CableImportBatchView;
  busy: boolean;
  actions: TdsActions;
  uploads: TdsUploads;
}

export const CableImportBatchTds: React.FC<Props> = ({ b, busy, actions, uploads }) => {
  const sending = uploads.state?.batchId === b.id ? uploads.state : null;
  const waiting = b.rows.filter((r) => r.status === 'PENDING_APPROVAL');
  return (
    <div className="space-y-2 text-[12px]">
      {b.canChangeTds && (
        <label className="eq-btn2 inline-flex cursor-pointer items-center">
          <input
            type="file" accept=".pdf" multiple className="sr-only" aria-label={`TDS files for ${b.fileName}`} data-testid="cable-import-add-tds" disabled={busy}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              void uploads.send(b.id, files);
            }}
          />
          Add TDS files
        </label>
      )}
      {sending?.running && <p role="status" data-testid="cable-import-tds-progress">Sending TDS files: {sending.done} of {sending.total}</p>}
      {sending && !sending.running && sending.failed.length > 0 && (
        <div role="alert" data-testid="cable-import-tds-failed">
          <p className="text-red-700">{sending.failed.length} of {sending.total} TDS file{sending.total === 1 ? '' : 's'} not sent:</p>
          <ul className="m-0 list-disc pl-5 text-red-700">
            {sending.failed.map((f, i) => <li key={`${f.file.name}-${i}`}>{f.file.name}: {f.why}</li>)}
          </ul>
          <button type="button" className="eq-btn2 mt-1" disabled={busy} data-testid="cable-import-tds-retry" onClick={() => void uploads.retry()}>Send again</button>
        </div>
      )}
      {b.unmatchedTds?.length ? (
        <div className="border border-[#ccdcec] p-2" data-testid="cable-import-unmatched">
          <p className="font-semibold text-[#002f60]">PDFs not matched</p>
          <p className="text-slate-600">These are not used by any approval.</p>
          <ul className="m-0 list-none space-y-1 p-0">
            {b.unmatchedTds.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center gap-2" data-testid="cable-import-unmatched-file">
                <span className="font-semibold">{t.fileName}</span>
                <span className="text-slate-600">{t.why}</span>
                <button type="button" className={QUIET_BUTTON} data-testid="cable-import-tds-open" aria-label={`Open ${t.fileName}`} onClick={() => actions.open(b.id, t.id)}>Open</button>
                {b.canChangeTds && (
                  <>
                    <select className="eq-input w-auto" aria-label={`Cable for ${t.fileName}`} value="" disabled={busy} onChange={(e) => e.target.value && actions.match(b.id, t.id, e.target.value)}>
                      <option value="">Choose its cable</option>
                      {waiting.map((r) => <option key={r.id} value={r.id}>{r.materialNumber}{r.c2No ? ` (C2 ${r.c2No})` : ''}</option>)}
                    </select>
                    <button type="button" className={QUIET_BUTTON} disabled={busy} data-testid="cable-import-tds-remove" aria-label={`Remove ${t.fileName}`} onClick={() => actions.remove(b.id, t.id)}>Remove</button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
};
