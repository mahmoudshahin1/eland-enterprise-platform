/** Choosing which waiting cable of an import a TDS file belongs to. R13-14.2. */
import React from 'react';
import type { CableImportRowView } from '../../../services/cableImportApiService';

interface Props {
  fileName: string;
  cables: CableImportRowView[];
  busy: boolean;
  onChoose: (rowId: string) => void;
}

export const CableChoice: React.FC<Props> = ({ fileName, cables, busy, onChoose }) => (
  <select className="eq-input w-auto" aria-label={`Cable for ${fileName}`} value="" disabled={busy} onChange={(e) => e.target.value && onChoose(e.target.value)}>
    <option value="">Choose its cable</option>
    {cables.map((r) => <option key={r.id} value={r.id}>{r.materialNumber}{r.c2No ? ` (C2 ${r.c2No})` : ''}</option>)}
  </select>
);
