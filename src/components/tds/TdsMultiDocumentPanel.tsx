import React, { useMemo, useState } from 'react';
import { ChevronRight, Download, Eye, Loader2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchTdsPdf } from '../../services/tdsApiService';
import { Badge, Button } from '../ui';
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
    <section data-testid="tds-documents-panel" className="vip-tds-panel eq-panel overflow-hidden">
      <TdsViewerModal isOpen={previewMaterial !== null} materialNumber={previewMaterial} onClose={() => setPreviewMaterial(null)} />
      <div className="flex flex-wrap items-center justify-between gap-3 px-[18px] py-3.5">
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          disabled={items.length === 0}
          className="flex min-h-10 flex-1 items-center gap-2 text-start text-[15px] font-semibold text-ink disabled:cursor-default"
        >
          <ChevronRight className={`h-4 w-4 transition-transform ${expanded ? 'rotate-90' : ''}`} />
          <span>Technical Data Sheet (TDS)</span>
          <Badge>
            {items.length} {items.length === 1 ? 'cable' : 'cables'}
          </Badge>
        </button>
        <Button
          size="sm"
          data-testid="tds-download-all"
          onClick={() => void downloadAll()}
          disabled={items.length === 0 || busy !== null}
          title={items.length === 0 ? 'Select a cable on the inquiry line first' : undefined}
        >
          {busy === 'ALL' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
          <span>{busy === 'ALL' ? 'Downloading…' : items.length > 1 ? `Download All TDS (${items.length})` : 'Download TDS (PDF)'}</span>
        </Button>
      </div>
      {error && (
        <p role="alert" className="px-[18px] pb-3 text-[13px] text-error-600">
          {error}
        </p>
      )}
      {expanded && items.length > 0 && (
        <ul className="divide-y divide-line border-t border-line">
          {items.map((item) => (
            <li key={item.materialNumber} data-testid="tds-document-item" className="flex flex-wrap items-center justify-between gap-2 px-[18px] py-3">
              <div className="min-w-0 flex-1">
                <p className="text-[14px] font-semibold text-ink">
                  {item.materialNumber}
                  <span className="ml-2 font-normal text-muted">Line {item.lineNumbers.join(', ')}</span>
                </p>
                <p className="break-words text-[13px] text-muted">{item.description || '—'}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => setPreviewMaterial(item.materialNumber)}
                >
                  <Eye className="h-3.5 w-3.5" />
                  View
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void downloadOne(item.materialNumber)}
                  disabled={busy !== null}
                >
                  {busy === item.materialNumber ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  Download PDF
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
