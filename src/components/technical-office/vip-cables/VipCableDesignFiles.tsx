import React from 'react';
import { Upload } from 'lucide-react';
import type { VipUploadedDesign } from '../../../services/cableLibraryApiService';
import { formatDate } from '../../cable-build/cableBuildFormat';

export interface VipCableDesignFilesProps {
  designs: VipUploadedDesign[];
  canEdit: boolean;
  busy: boolean;
  onUpload: (file: File) => void;
  onUseDesign: (design: VipUploadedDesign) => void;
}

/** The C2 design workbooks uploaded for one cable; each can start the cable editor. */
export const VipCableDesignFiles: React.FC<VipCableDesignFilesProps> = ({ designs, canEdit, busy, onUpload, onUseDesign }) => (
  <div className="space-y-2 text-[12px]" data-testid="vip-design-files">
    {designs.length === 0 ? (
      <p className="text-slate-500">No design file uploaded for this cable yet.</p>
    ) : (
      <ul className="divide-y divide-[#e3ebf4] border border-[#ccdcec]">
        {designs.map((d) => (
          <li key={d.designBomId} className="flex flex-wrap items-center gap-3 px-3 py-2">
            <span className="font-semibold text-[#002f60]">{d.materialNumber}</span>
            <span className="flex-1 text-slate-600">
              {d.designation || ''} · {d.itemCount} BOM item{d.itemCount === 1 ? '' : 's'}
              {d.fileName ? ` · ${d.fileName}` : ''} · {formatDate(d.uploadedAt)}
              {d.uploadedBy ? ` · ${d.uploadedBy}` : ''}
            </span>
            {canEdit && (
              <button type="button" className="eq-btn2" disabled={busy} onClick={() => onUseDesign(d)}>
                Use this design
              </button>
            )}
          </li>
        ))}
      </ul>
    )}
    {canEdit && (
      <label className="eq-btn2 inline-flex cursor-pointer items-center gap-1">
        <Upload className="h-3.5 w-3.5" aria-hidden /> Upload design file (C2 workbook)
        <input
          type="file"
          accept=".xlsx,.csv"
          className="hidden"
          aria-label="Design file"
          data-testid="vip-design-upload"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) onUpload(file);
          }}
        />
      </label>
    )}
  </div>
);
