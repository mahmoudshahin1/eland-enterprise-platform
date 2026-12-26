/** The TDS of one row of an import: its file by name with Open (and, while it waits, another cable or Remove), or "No TDS". R13-14.2. */
import React, { useState } from 'react';
import { cairoDateTime } from '../../../domain/cairoDateTime';
import type { CableImportRowView, CableImportTdsView } from '../../../services/cableImportApiService';
import { CableChoice } from './CableChoice';

export const QUIET_BUTTON = 'text-brand-500 hover:underline';

export interface TdsActions {
  open: (batchId: string, tdsId: string) => void;
  remove: (batchId: string, tdsId: string) => void;
  match: (batchId: string, tdsId: string, rowId: string) => void;
}

interface Props {
  batchId: string;
  files: CableImportTdsView[];
  /** The files an approval would take have not been read yet: the row does not say it has none. */
  unchecked: boolean;
  /** The other waiting rows a file may be moved to. */
  otherCables: CableImportRowView[];
  canChange: boolean;
  busy: boolean;
  actions: TdsActions;
}

export const CableImportRowTds: React.FC<Props> = ({ batchId, files, unchecked, otherCables, canChange, busy, actions }) => {
  const [moving, setMoving] = useState<string | null>(null);
  if (!files.length) return <div className="mt-1 text-slate-500" data-testid="cable-import-row-tds">{unchecked ? 'TDS not checked yet' : 'No TDS'}</div>;
  return (
    <ul className="m-0 mt-1 list-none p-0" data-testid="cable-import-row-tds">
      {files.map((t) => (
        <li key={t.id}>
          TDS: <span className="font-semibold">{t.fileName}</span>
          {t.status === 'REJECTED' && <span className="ml-1 text-slate-500">(rejected)</span>}
          <button type="button" className={`ml-2 ${QUIET_BUTTON}`} data-testid="cable-import-tds-open" aria-label={`Open ${t.fileName}`} onClick={() => actions.open(batchId, t.id)}>Open</button>
          {canChange && t.status === 'PENDING_APPROVAL' && (
            <>
              {otherCables.length > 0 && (
                <button type="button" className={`ml-2 ${QUIET_BUTTON}`} disabled={busy} data-testid="cable-import-tds-move" aria-expanded={moving === t.id} aria-label={`Change the cable of ${t.fileName}`} onClick={() => setMoving(moving === t.id ? null : t.id)}>Change cable</button>
              )}
              <button type="button" className={`ml-2 ${QUIET_BUTTON}`} disabled={busy} data-testid="cable-import-tds-remove" aria-label={`Remove ${t.fileName}`} onClick={() => actions.remove(batchId, t.id)}>Remove</button>
              {moving === t.id && <CableChoice fileName={t.fileName} cables={otherCables} busy={busy} onChoose={(rowId) => { setMoving(null); actions.match(batchId, t.id, rowId); }} />}
            </>
          )}
          {t.approved && (
            <div className="text-slate-600">TDS approved by {t.approved.byName ?? 'a Technical Office manager'} on {cairoDateTime(t.approved.at)} for version {t.approved.versionNo}</div>
          )}
        </li>
      ))}
    </ul>
  );
};
