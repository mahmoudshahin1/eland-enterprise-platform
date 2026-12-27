import React, { useState } from 'react';
import { Search } from 'lucide-react';
import { cableLibraryApi, type CableSearchQuery, type CableSearchRow } from '../../services/cableLibraryApiService';
import { flowErrorMessage, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { formatParamValue } from '../../domain/cableLibrary/cableRematch';
import { WINDOW_PHONE_LIST } from '../ui/Modal';

// Widths on the design's grid of four.
const FIELDS: Array<{ key: keyof CableSearchQuery; label: string; placeholder?: string; wide?: boolean }> = [
  { key: 'conductor', label: 'Conductor', placeholder: 'CU or AL', wide: true },
  { key: 'cores', label: 'Cores', wide: true },
  { key: 'sizeMm2', label: 'Size mm²', wide: true },
  { key: 'voltage', label: 'Voltage', placeholder: '0.6/1' },
  { key: 'insulation', label: 'Insulation' },
  { key: 'armour', label: 'Armour' },
  { key: 'sheath', label: 'Sheath' },
];

const PAGE_SIZE = 10;

/**
 * R13-9: the manual cable search of a Technical Office quotation: by material number, item code, customer code or description, and by
 * parameters. Paged, active and approved cables of this quotation's scope only. Searching binds nothing: a line is added only when the
 * engineer presses Bind on a result (with the length), and the server looks the cable up again and works the match out itself.
 */
export const TechQuoteCableSearch: React.FC<{
  token: string;
  inquiryId: string;
  canEdit: boolean;
  onClose: () => void;
  /** Inside a dialog that has the title and the close button. */
  inWindow?: boolean;
  onBound: (technical: TechnicalQuotation, notice: string) => void;
}> = ({ token, inquiryId, canEdit, onClose, onBound, inWindow }) => {
  const [form, setForm] = useState<Record<string, string>>({});
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<{ total: number; page: number; pageSize: number; hits: CableSearchRow[] } | null>(null);
  const [lengths, setLengths] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const criteria = () => Object.fromEntries(Object.entries(form).filter(([, v]) => v.trim())) as Omit<CableSearchQuery, 'page' | 'pageSize' | 'inquiryId' | 'forQuotationLine'>;

  const search = async (nextPage: number) => {
    setBusy(true);
    setError(null);
    try {
      const r = await cableLibraryApi.search(token, { ...criteria(), page: nextPage, pageSize: PAGE_SIZE, inquiryId, forQuotationLine: true });
      setResult(r);
      setPage(r.page);
    } catch (e) {
      setError(flowErrorMessage(e, 'The search failed.'));
    } finally {
      setBusy(false);
    }
  };

  const lastPage = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  return (
    <section className={inWindow ? 'space-y-3' : 'border border-line bg-white p-3 space-y-3'} aria-label="Search the cable library" data-testid="techquote-cable-search">
      <div className={inWindow ? 'hidden' : 'flex items-center justify-between gap-2'}>
        <div>
          {!inWindow && <h3 className="font-bold text-ink">Search the cable library</h3>}
          {!inWindow && <p className="text-[12px] text-muted">By material number, item code, customer code or description, and by parameters. Searching adds nothing: press Bind on the cable you want.</p>}
        </div>
        {!inWindow && (
          <button type="button" className="eq-btn3" onClick={onClose}>
            Close
          </button>
        )}
      </div>
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          void search(1);
        }}
      >
        <label className="eq-label">
          <span>Material no., item code, customer code or words</span>
          <input className="eq-input w-full" aria-label="Search text" value={form.q ?? ''} onChange={(e) => setForm((f) => ({ ...f, q: e.target.value }))} />
        </label>
        <div className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          {FIELDS.map((f) => (
            <label key={f.key} className={`eq-label ${f.wide ? 'sm:col-span-2' : ''}`}>
              <span>{f.label}</span>
              <input className="eq-input w-full" aria-label={f.label} placeholder={f.placeholder} value={form[f.key] ?? ''} onChange={(e) => setForm((s) => ({ ...s, [f.key]: e.target.value }))} />
            </label>
          ))}
        </div>
        <div className="flex justify-end border-t border-line pt-3">
          <button type="submit" className="eq-btn inline-flex items-center gap-1.5" disabled={busy} data-testid="cable-search-run">
            <Search className="h-4 w-4" aria-hidden /> {busy ? 'Searching…' : 'Search'}
          </button>
        </div>
      </form>
      {error && <p className="text-[12px] text-red-700" role="alert">{error}</p>}
      {result && (
        <div className="space-y-2" data-testid="cable-search-results">
          <p className="text-[15px] font-semibold text-ink">
            {result.total === 0 ? 'No cable matches.' : `${result.total} cable${result.total === 1 ? '' : 's'}, page ${page} of ${lastPage}.`}
          </p>
          {result.hits.length > 0 && (
            <div className="-mx-[22px] overflow-x-auto">
              <table className={`eq-table text-[13px] ${WINDOW_PHONE_LIST}`}>
                <thead>
                  <tr>
                    <th>Material no.</th>
                    <th>Description</th>
                    <th>Cores × size</th>
                    <th className="!text-right">Parameters</th>
                    <th className="!text-right">Text</th>
                    {canEdit && <th>Bind</th>}
                  </tr>
                </thead>
                <tbody>
                  {result.hits.map((h) => (
                    <tr key={h.materialNumber} data-testid="cable-search-hit" data-material={h.materialNumber}>
                      <td data-label="Material no." className="font-semibold">{h.materialNumber}<div className="text-[12px] font-normal text-muted">{h.itemCode}</div></td>
                      <td data-label="Description">{h.description}</td>
                      <td data-label="Cores × size">{h.params.cores && h.params.sizeMm2 ? `${h.params.cores} × ${formatParamValue('sizeMm2', h.params.sizeMm2)}` : '—'}</td>
                      <td data-label="Parameters" className="eq-num">{h.parameterScore === null ? '—' : `${h.parameterScore}%`}</td>
                      <td data-label="Text" className="eq-num">{h.textSimilarity === null ? '—' : `${h.textSimilarity}%`}</td>
                      {canEdit && (
                        <td data-label="Bind">
                          <div className="flex items-center gap-1">
                            <input
                              className="eq-input !h-9 w-20 text-right"
                              inputMode="decimal"
                              placeholder="metres"
                              aria-label={`Length in metres for ${h.materialNumber}`}
                              value={lengths[h.materialNumber] ?? ''}
                              onChange={(e) => setLengths((l) => ({ ...l, [h.materialNumber]: e.target.value }))}
                            />
                            <button
                              type="button"
                              className="eq-btn2 !border-transparent !bg-tint"
                              disabled={busy || !(Number(lengths[h.materialNumber]) > 0)}
                              aria-label={`Bind ${h.materialNumber}`}
                              onClick={async () => {
                                setBusy(true);
                                setError(null);
                                try {
                                  const technical = await cableLibraryApi.bindSearched(token, inquiryId, { materialNumber: h.materialNumber, lengthMeters: Number(lengths[h.materialNumber]), criteria: criteria() });
                                  onBound(technical, `${h.materialNumber} was added to the quotation.`);
                                } catch (e) {
                                  setError(flowErrorMessage(e, 'The cable was not added.'));
                                } finally {
                                  setBusy(false);
                                }
                              }}
                            >
                              Bind
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {result.total > result.pageSize && (
            <div className="flex items-center justify-end gap-2 text-[13px] text-muted">
              <span className="mr-auto">{result.total} cables</span>
              <button type="button" className="eq-btn2" disabled={busy || page <= 1} onClick={() => void search(page - 1)}>
                Previous
              </button>
              <span>Page {page} of {lastPage}</span>
              <button type="button" className="eq-btn2" disabled={busy || page >= lastPage} onClick={() => void search(page + 1)}>
                Next
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
};
