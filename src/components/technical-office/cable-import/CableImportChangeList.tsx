/** The changes a row brings to an existing cable, as a short list. */
import React from 'react';
import type { CableImportRowView } from '../../../services/cableImportApiService';
import { FIELD_NAMES } from './cableImportLabels';

export const CableImportChangeList: React.FC<{ row: CableImportRowView }> = ({ row }) =>
  row.proposedChange && Object.keys(row.proposedChange).length > 0 ? (
    <ul className="m-0 list-disc pl-4">
      {Object.entries(row.proposedChange).map(([field, c]) => (
        <li key={field}>
          {FIELD_NAMES[field] ?? field}: {c.from || '—'} → {c.to}
        </li>
      ))}
    </ul>
  ) : (
    // A row that cannot be approved has no change to promise.
    <span className="text-slate-500">{row.existingMaterial && !row.cannotApprove?.length ? 'The file changes nothing on it.' : '—'}</span>
  );
