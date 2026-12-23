/** The TDS of one row of an import: its file by name with Open (and Remove while it waits), or "No TDS". R13-14.2. */
import React from 'react';
import { cairoDateTime } from '../../../domain/cairoDateTime';
import type { CableImportRowView } from '../../../services/cableImportApiService';

export const QUIET_BUTTON = 'text-[#0050a2] hover:underline';

export interface TdsActions {
  open: (batchId: string, tdsId: string) => void;
  remove: (batchId: string, tdsId: string) => void;
  match: (batchId: string, tdsId: string, rowId: string) => void;
}

interface Props {
  batchId: string;
  row: CableImportRowView;
  canChange: boolean;
  busy: boolean;
  actions: TdsActions;
}

export const CableImportRowTds: React.FC<Props> = ({ batchId, row, canChange, busy, actions }) => {
  if (!row.tds?.length) return <div className="mt-1 text-slate-500" data-testid="cable-import-row-tds">No TDS</div>;
  return (
    <ul className="m-0 mt-1 list-none p-0" data-testid="cable-import-row-tds">
      {row.tds.map((t) => (
        <li key={t.id}>
          TDS: <span className="font-semibold">{t.fileName}</span>
          {t.status === 'REJECTED' && <span className="ml-1 text-slate-500">(rejected)</span>}
          <button type="button" className={`ml-2 ${QUIET_BUTTON}`} data-testid="cable-import-tds-open" aria-label={`Open ${t.fileName}`} onClick={() => actions.open(batchId, t.id)}>Open</button>
          {canChange && t.status === 'PENDING_APPROVAL' && (
            <button type="button" className={`ml-2 ${QUIET_BUTTON}`} disabled={busy} data-testid="cable-import-tds-remove" aria-label={`Remove ${t.fileName}`} onClick={() => actions.remove(batchId, t.id)}>Remove</button>
          )}
          {t.approved && (
            <div className="text-slate-600">TDS approved by {t.approved.byName ?? 'a Technical Office manager'} on {cairoDateTime(t.approved.at)} for version {t.approved.versionNo}</div>
          )}
        </li>
      ))}
    </ul>
  );
};
