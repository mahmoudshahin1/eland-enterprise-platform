import React, { useCallback, useEffect, useRef, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type CombinedOfferInfo, type CombinedOfferPlan, type TechnicalQuotation } from '../../services/quotationFlowApiService';

interface Props {
  token: string;
  inquiryId: string;
  lines: Array<{ id: string; lineNumber: number }>;
  /** The Technical Office owner, or Costing while an approved Urgent request deferred the technical offer. */
  canWrite: boolean;
  /** Bumped by the page when the technical offers changed, so the panel reads the combined file again. */
  reloadKey?: number;
  onSaved?: (next: TechnicalQuotation) => void;
}

const MAX_BYTES = 25 * 1024 * 1024;

/**
 * R13-5: one combined Technical Offer PDF for several cables. Choose the PDF, check the proposed pages (two per cable, in
 * line order; edit them if a cable has more or fewer), press Save: the file is stored once and each cable points at its pages.
 * A cable's own Upload TDS still replaces just that cable.
 */
export const CombinedOfferPanel: React.FC<Props> = ({ token, inquiryId, lines, canWrite, reloadKey, onSaved }) => {
  const [combined, setCombined] = useState<CombinedOfferInfo | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [plan, setPlan] = useState<CombinedOfferPlan | null>(null);
  const [ranges, setRanges] = useState<Array<{ lineId: string; lineNumber: number; from: string; to: string }>>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const load = useCallback(() => {
    quotationFlowApi.combinedOffer(token, inquiryId).then(setCombined).catch(() => setCombined(null));
  }, [token, inquiryId]);
  useEffect(load, [load, reloadKey]);

  const reset = () => {
    setFile(null);
    setPlan(null);
    setRanges([]);
    if (input.current) input.current.value = '';
  };

  const choose = async (picked: File | null) => {
    setError(null);
    setPlan(null);
    setFile(picked);
    if (!picked) return;
    if (picked.size > MAX_BYTES) {
      setError('The PDF is larger than 25 MB.');
      setFile(null);
      return;
    }
    setBusy(true);
    try {
      const next = await quotationFlowApi.previewCombinedOffer(token, inquiryId, picked);
      setPlan(next);
      setRanges(next.ranges.map((r) => ({ lineId: r.lineId, lineNumber: r.lineNumber, from: String(r.from), to: String(r.to) })));
    } catch (e) {
      setError(flowErrorMessage(e, 'The PDF could not be read.'));
      setFile(null);
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const next = await quotationFlowApi.uploadCombinedOffer(
        token,
        inquiryId,
        file,
        ranges.map((r) => ({ lineId: r.lineId, from: Number(r.from), to: Number(r.to) }))
      );
      reset();
      load();
      onSaved?.(next);
    } catch (e) {
      setError(flowErrorMessage(e, 'The combined technical offer was not saved.'));
    } finally {
      setBusy(false);
    }
  };

  if (!canWrite && !combined) return null;
  return (
    <section className="eq-card space-y-2 p-3 text-[13px]" aria-label="Combined technical offer" data-testid="combined-offer-panel">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold text-brand-900">Combined technical offer (one PDF for several cables)</h3>
        {combined && (
          <button type="button" className="eq-btn2 ml-auto" onClick={() => void quotationFlowApi.downloadCombinedOffer(token, inquiryId, combined).catch((e) => setError(flowErrorMessage(e, 'The file could not be downloaded.')))} data-testid="combined-offer-download">
            Download {combined.fileName}
          </button>
        )}
      </div>
      {combined && (
        <p className="text-slate-700" data-testid="combined-offer-summary">
          {combined.fileName} covers {combined.lines.map((l) => `line ${l.lineNumber}${l.pageFrom ? ` (pages ${l.pageFrom}-${l.pageTo})` : ''}`).join(', ')}.
        </p>
      )}
      {canWrite && lines.length > 0 && (
        <div className="space-y-2">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <span className="eq-btn2" role="button">{combined ? 'Replace the combined PDF' : 'Choose the combined PDF'}</span>
            <input ref={input} type="file" accept="application/pdf,.pdf" className="sr-only" aria-label="Combined technical offer PDF" data-testid="combined-offer-file" disabled={busy} onChange={(e) => void choose(e.target.files?.[0] ?? null)} />
          </label>
          {plan && (
            <div className="space-y-2" data-testid="combined-offer-plan">
              <p>{plan.pageCount ? `The PDF has ${plan.pageCount} pages. ` : 'The page count could not be read; check the pages yourself. '}Two pages per cable, in line order. Change a range if a cable has more or fewer pages.</p>
              <table className="text-left">
                <thead>
                  <tr><th className="pr-4">Line</th><th className="pr-4">From page</th><th>To page</th></tr>
                </thead>
                <tbody>
                  {ranges.map((r, i) => (
                    <tr key={r.lineId} data-testid="combined-offer-range">
                      <td className="pr-4 font-semibold">{r.lineNumber}</td>
                      <td className="pr-4"><input aria-label={`Line ${r.lineNumber} from page`} className="h-7 w-16 rounded border border-brand-200 px-1" inputMode="numeric" value={r.from} onChange={(e) => setRanges(ranges.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} /></td>
                      <td><input aria-label={`Line ${r.lineNumber} to page`} className="h-7 w-16 rounded border border-brand-200 px-1" inputMode="numeric" value={r.to} onChange={(e) => setRanges(ranges.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex gap-2">
                <button type="button" className="eq-btn" disabled={busy} onClick={() => void save()} data-testid="combined-offer-save">Save combined technical offer</button>
                <button type="button" className="eq-btn2" onClick={reset}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}
      {error && <p className="text-red-700" role="alert" data-testid="combined-offer-error">{error}</p>}
    </section>
  );
};
