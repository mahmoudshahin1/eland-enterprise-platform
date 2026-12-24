/** Beside Approve: the TDS files that approving these rows takes, by name, from what was read for the review. R13-14.2. */
import React from 'react';
import type { CableImportRowView, ImportRowReview } from '../../../services/cableImportApiService';

export const CableImportApproveTds: React.FC<{ rows: CableImportRowView[]; review: Map<string, ImportRowReview> }> = ({ rows, review }) => {
  const files = rows.flatMap((r) => (review.get(r.id)?.tds ?? []).map((t) => ({ ...t, material: r.materialNumber })));
  return (
    <div className="text-[12px]" data-testid="cable-import-approve-tds">
      {files.length === 0 ? (
        <span className="text-slate-600">No TDS file will be approved.</span>
      ) : (
        <>
          <p className="font-semibold text-[#002f60]">TDS files that will be approved: {files.length}</p>
          <ul className="m-0 max-h-32 list-none overflow-y-auto p-0">
            {files.map((f) => <li key={f.id}>{f.material}: {f.fileName}</li>)}
          </ul>
        </>
      )}
    </div>
  );
};
