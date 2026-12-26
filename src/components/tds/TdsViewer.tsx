import React, { useEffect, useMemo, useState } from 'react';
import { CableModel3D } from '../cable3d/CableModel3D';
import { cable3DInputFromTds } from '../../domain/cable3d/cableLayerModel';
import { FileDown, Loader2, Printer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchTdsCableInput } from '../../services/tdsApiService';
import { buildTdsSheet, type TdsSheet } from '../../domain/tds/tdsSheetModel';
import { Button, LoadingState } from '../ui';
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
  <div className="overflow-auto rounded-panel border border-line bg-brand-surface p-3">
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
    <div className="fixed inset-0 z-[80] flex items-center justify-center bg-brand-900/50 p-3" role="dialog" aria-modal="true" aria-label="Technical Data Sheet">
      <div className="flex max-h-[94vh] w-full max-w-4xl flex-col overflow-hidden rounded-dialog bg-white shadow-overlay">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-line px-[22px] py-4">
          <div className="min-w-0">
            <h2 className="break-words text-[19px] font-semibold leading-snug text-ink">{title}</h2>
            <p className="eq-muted">Read-only product document. The PDF is a full-colour A4 sheet.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2" data-tds-actions>
            <Button size="sm" leadingIcon={pdf.busy ? undefined : FileDown} disabled={!sheet || pdf.busy} onClick={() => void pdf.download()}>
              {pdf.busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : null}
              Download PDF
            </Button>
            <Button variant="secondary" size="sm" leadingIcon={Printer} disabled={!sheet} onClick={() => sheet && printTds(sheet)}>
              Print
            </Button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="grid h-9 w-9 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
            >
              <X className="h-5 w-5" aria-hidden />
            </button>
          </div>
        </div>
        {pdf.error && (
          <p role="alert" className="border-b border-line bg-error-50 px-[22px] py-2 text-[13px] text-error-600">
            {pdf.error}
          </p>
        )}
        <div className="overflow-auto p-4">
          {loading && <LoadingState inline text="Loading Technical Data Sheet…" className="p-6" />}
          {error && (
            <p role="alert" className="p-4 text-[14px] text-error-600">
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
    <section className="mb-4" data-testid="tds-3d">
      <header className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[15px] font-semibold text-ink">3D model · {sheet.designation}</span>
        <button type="button" className="eq-link text-[13px]" onClick={() => setOpen((v) => !v)}>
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
