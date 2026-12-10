import React, { useEffect, useMemo, useState } from 'react';
import { CableModel3D } from '../cable3d/CableModel3D';
import { cable3DInputFromTds } from '../../domain/cable3d/cableLayerModel';
import { FileDown, Loader2, Printer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchTdsCableInput } from '../../services/tdsApiService';
import { buildTdsSheet, type TdsSheet } from '../../domain/tds/tdsSheetModel';
import { TdsDocument, TDS_CSS } from './TdsDocument';
import { printTds } from './tdsPrint';
import { useTdsPdfDownload } from './useTdsPdfDownload';

/** Loads the cable's TDS data and builds the sheet model. */
export function useTdsSheet(materialNumber: string | null | undefined): { sheet: TdsSheet | null; loading: boolean; error: string | null } {
  const { jwtToken } = useAuth();
  const [state, setState] = useState<{ sheet: TdsSheet | null; loading: boolean; error: string | null }>({ sheet: null, loading: false, error: null });

  useEffect(() => {
    if (!materialNumber || !jwtToken) {
      setState({ sheet: null, loading: false, error: materialNumber ? 'Sign in to view the Technical Data Sheet.' : null });
      return;
    }
    let cancelled = false;
    setState({ sheet: null, loading: true, error: null });
    fetchTdsCableInput(jwtToken, materialNumber)
      .then((cable) => {
        if (!cancelled) setState({ sheet: buildTdsSheet(cable), loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) setState({ sheet: null, loading: false, error: err instanceof Error ? err.message : 'Could not load the Technical Data Sheet.' });
      });
    return () => {
      cancelled = true;
    };
  }, [materialNumber, jwtToken]);

  return state;
}

/** A4 sheet scaled to fit its container (preview only; printing always uses the full-size document). */
export const TdsSheetPreview: React.FC<{ sheet: TdsSheet; scale?: number }> = ({ sheet, scale = 0.62 }) => (
  <div className="overflow-auto rounded-none border border-slate-200 bg-slate-100 p-3">
    <style>{TDS_CSS.replace('@page { size: A4 portrait; margin: 0; }', '')}</style>
    <div style={{ width: `${210 * scale}mm`, height: `${296.5 * scale}mm`, margin: '0 auto' }}>
      <div style={{ transform: `scale(${scale})`, transformOrigin: 'top left', width: '210mm' }}>
        <TdsDocument sheet={sheet} />
      </div>
    </div>
  </div>
);

export const TdsViewerModal: React.FC<{ isOpen: boolean; materialNumber: string | null | undefined; onClose: () => void }> = ({
  isOpen,
  materialNumber,
  onClose,
}) => {
  const { sheet, loading, error } = useTdsSheet(isOpen ? materialNumber : null);
  const pdf = useTdsPdfDownload(isOpen ? materialNumber : null);
  const title = useMemo(() => (sheet ? `${sheet.documentNumber} · Rev. ${sheet.revision}` : 'Technical Data Sheet'), [sheet]);
  if (!isOpen) return null;
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-brand-900/70 p-3" role="dialog" aria-modal="true" aria-label="Technical Data Sheet">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-none bg-white">
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-bold text-slate-900">{title}</h2>
            <p className="text-[11px] text-slate-500">Read-only product document. The PDF is a full-colour A4 sheet.</p>
          </div>
          <div className="flex items-center gap-2" data-tds-actions>
            <button
              type="button"
              disabled={!sheet || pdf.busy}
              onClick={() => void pdf.download()}
              className="inline-flex h-8 items-center gap-1.5 rounded-none bg-brand-600 px-3 text-xs font-bold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {pdf.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileDown className="h-3.5 w-3.5" />}
              Download PDF
            </button>
            <button
              type="button"
              disabled={!sheet}
              onClick={() => sheet && printTds(sheet)}
              className="inline-flex h-8 items-center gap-1.5 rounded-none border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <Printer className="h-3.5 w-3.5" />
              Print
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-none p-1.5 text-slate-500 hover:bg-slate-100">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
        {pdf.error && (
          <p role="alert" className="border-b border-red-100 bg-red-50 px-4 py-2 text-xs text-red-700">
            {pdf.error}
          </p>
        )}
        <div className="overflow-auto p-3">
          {loading && (
            <p className="flex items-center gap-2 p-6 text-sm text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading Technical Data Sheet…
            </p>
          )}
          {error && (
            <p role="alert" className="p-4 text-sm text-red-700">
              {error}
            </p>
          )}
          {sheet && <Tds3DPanel sheet={sheet} />}
          {sheet && <TdsSheetPreview sheet={sheet} scale={0.7} />}
        </div>
      </div>
    </div>
  );
};

/** rc8: the cable of this sheet as an interactive 3D model (built from the same engineering values). */
const Tds3DPanel: React.FC<{ sheet: TdsSheet }> = ({ sheet }) => {
  const [open, setOpen] = React.useState(true);
  const input = React.useMemo(() => cable3DInputFromTds(sheet.payload), [sheet]);
  return (
    <section className="mb-3 border border-slate-200" data-testid="tds-3d">
      <header className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-1.5">
        <span className="text-xs font-bold text-slate-800">3D model · {sheet.designation}</span>
        <button type="button" className="text-[11px] font-semibold text-brand-700 underline" onClick={() => setOpen((v) => !v)}>
          {open ? 'Hide 3D' : 'Show 3D'}
        </button>
      </header>
      {open && (
        <CableModel3D
          selections={input}
          height={300}
          actual={{ outerDiameterMm: sheet.physical?.outer_diameter ?? null, weightKgKm: null }}
        />
      )}
    </section>
  );
};

/** Inline (page) preview of the sheet for a cable; shows a calm message while loading or when unavailable. */
export const InlineTdsPreview: React.FC<{ materialNumber: string | null | undefined }> = ({ materialNumber }) => {
  const { sheet, loading, error } = useTdsSheet(materialNumber);
  if (!materialNumber) return <p className="p-4 text-sm text-slate-500">Select a cable on the inquiry line to see its Technical Data Sheet.</p>;
  if (loading) {
    return (
      <p className="flex items-center gap-2 p-4 text-sm text-slate-500">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading Technical Data Sheet…
      </p>
    );
  }
  if (error) {
    return (
      <p role="alert" className="p-4 text-sm text-red-700">
        {error}
      </p>
    );
  }
  return sheet ? <TdsSheetPreview sheet={sheet} scale={0.8} /> : null;
};
