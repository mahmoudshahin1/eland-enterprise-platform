import React, { useMemo, useState } from 'react';
import { ChevronRight, Cpu, Download, Eye, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchTdsPdf } from '../../services/tdsApiService';
import { TdsViewerModal } from './TdsViewer';

export interface TdsDocumentLine {
  materialNumber?: string | null;
  cableDescription?: string | null;
  lineNumber?: number | null;
}

interface TdsDocumentItem {
  materialNumber: string;
  description: string;
  lineNumbers: number[];
}

/** One TDS per distinct cable on the inquiry, in line order. Lines without a cable code are skipped. */
export function tdsDocumentItems(lines: ReadonlyArray<TdsDocumentLine>): TdsDocumentItem[] {
  const byMaterial = new Map<string, TdsDocumentItem>();
  lines.forEach((line, index) => {
    const materialNumber = String(line.materialNumber ?? '').trim();
    if (!materialNumber) return;
    const lineNumber = Number(line.lineNumber) || index + 1;
    const existing = byMaterial.get(materialNumber);
    if (existing) existing.lineNumbers.push(lineNumber);
    else byMaterial.set(materialNumber, { materialNumber, description: String(line.cableDescription ?? ''), lineNumbers: [lineNumber] });
  });
  return [...byMaterial.values()];
}

const fileName = (materialNumber: string) => `TDS-${materialNumber.replace(/[^A-Za-z0-9._-]/g, '_')}.pdf`;

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

const pause = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/**
 * Documents tab: Technical Data Sheets for every cable on the inquiry. Collapsed by default; the header button
 * downloads all sheets, and the expanded list downloads or previews one cable at a time.
 */
export const TdsMultiDocumentPanel: React.FC<{ lines: ReadonlyArray<TdsDocumentLine> }> = ({ lines }) => {
  const { jwtToken } = useAuth();
  const items = useMemo(() => tdsDocumentItems(lines), [lines]);
  const [expanded, setExpanded] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewMaterial, setPreviewMaterial] = useState<string | null>(null);

  const downloadOne = async (materialNumber: string) => {
    if (!jwtToken) return;
    setBusy(materialNumber);
    setError(null);
    try {
      saveBlob(await fetchTdsPdf(jwtToken, materialNumber), fileName(materialNumber));
    } catch (err) {
      setError(err instanceof Error ? err.message : `The TDS for ${materialNumber} could not be downloaded.`);
    } finally {
      setBusy(null);
    }
  };

  const downloadAll = async () => {
    if (!jwtToken || items.length === 0) return;
    setBusy('ALL');
    setError(null);
    const failed: string[] = [];
    for (const item of items) {
      try {
        saveBlob(await fetchTdsPdf(jwtToken, item.materialNumber), fileName(item.materialNumber));
      } catch {
        failed.push(item.materialNumber);
      }
      await pause(400);
    }
    if (failed.length) setError(`Could not download the TDS for: ${failed.join(', ')}.`);
    setBusy(null);
  };

  return (
    <section data-testid="tds-documents-panel" className="vip-tds-panel overflow-hidden rounded-none border border-slate-200 bg-white shadow-sm">
      <TdsViewerModal isOpen={previewMaterial !== null} materialNumber={previewMaterial} onClose={() => setPreviewMaterial(null)} />
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          disabled={items.length === 0}
          className="flex min-h-10 flex-1 items-center gap-2 text-left text-sm font-bold text-slate-800 disabled:cursor-default"
        >
          <ChevronRight className={`h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
          <Cpu className="h-4 w-4 text-blue-600" />
          <span>Technical Data Sheet (TDS)</span>
          <span className=" bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600">
            {items.length} {items.length === 1 ? 'cable' : 'cables'}
          </span>
        </button>
        <button
          type="button"
          data-testid="tds-download-all"
          onClick={() => void downloadAll()}
          disabled={items.length === 0 || busy !== null}
          title={items.length === 0 ? 'Select a cable on the inquiry line first' : undefined}
          className="inline-flex items-center gap-1.5 rounded-none bg-emerald-600 px-4 py-1.5 text-xs font-bold text-white shadow-sm transition-all disabled:opacity-50"
        >
          {busy === 'ALL' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          <span>{busy === 'ALL' ? 'Downloading…' : items.length > 1 ? `Download All TDS (${items.length})` : 'Download TDS (PDF)'}</span>
        </button>
      </div>
      {error && (
        <p role="alert" className="px-3.5 pb-3 text-xs text-red-700">
          {error}
        </p>
      )}
      {expanded && items.length > 0 && (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {items.map((item) => (
            <li key={item.materialNumber} data-testid="tds-document-item" className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-slate-800">
                  {item.materialNumber}
                  <span className="ml-2 font-normal text-slate-500">Line {item.lineNumbers.join(', ')}</span>
                </p>
                <p className="truncate text-[11px] text-slate-500">{item.description || '—'}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewMaterial(item.materialNumber)}
                  className="inline-flex items-center gap-1 rounded-none border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Eye className="h-3.5 w-3.5" />
                  View
                </button>
                <button
                  type="button"
                  onClick={() => void downloadOne(item.materialNumber)}
                  disabled={busy !== null}
                  className="inline-flex items-center gap-1 rounded-none border border-slate-200 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  {busy === item.materialNumber ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Download PDF
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
