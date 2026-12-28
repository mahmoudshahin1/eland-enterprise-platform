import React, { useEffect, useState } from 'react';
import { Check, Search } from 'lucide-react';
import { TechQuoteCableSection } from '../quotation-flow/TechQuoteCableSection';
import { cableLibraryApi, type BrowseCable } from '../../services/cableLibraryApiService';
import { flowErrorMessage } from '../../services/quotationFlowApiService';
import { paramPairs } from './cableBuildFormat';
import { WINDOW_PHONE_LIST } from '../ui/Modal';

const PAGE_SIZE = 25;

export interface CableMasterBrowserProps {
  token: string;
  /** The quotation, so the customer's own cables are listed too. */
  inquiryId?: string;
  /** The material numbers chosen so far; they stay chosen while the person filters and changes page. */
  chosen: readonly string[];
  onToggle: (cable: BrowseCable) => void;
}

/** Every Cable Master cable, a page at a time, with an optional filter (not a short search list). */
export const CableMasterBrowser: React.FC<CableMasterBrowserProps> = ({ token, inquiryId, chosen, onToggle }) => {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ total: number; cables: BrowseCable[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError(null);
      cableLibraryApi
        .browse(token, { q: q.trim(), page, pageSize: PAGE_SIZE, inquiryId, forQuotationLine: true })
        .then((res) => !cancelled && setData({ total: res.total, cables: res.cables }))
        .catch((e) => !cancelled && setError(flowErrorMessage(e, 'The Cable Master could not be loaded.')))
        .finally(() => !cancelled && setLoading(false));
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [token, inquiryId, q, page]);

  const pages = data ? Math.max(1, Math.ceil(data.total / PAGE_SIZE)) : 1;

  return (
    <div className="space-y-2" data-testid="cable-master-browser">
      <label className="flex max-w-[340px] items-center gap-2 rounded-btn border border-transparent bg-brand-50 px-4 py-2 focus-within:border-brand-500">
        <Search className="h-4 w-4 text-muted" aria-hidden />
        <input
          type="search"
          className="w-full bg-transparent text-[14px] outline-none"
          placeholder="Filter by material number, item code or description"
          aria-label="Filter cables"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            setPage(1);
          }}
        />
      </label>
      {error && <p className="text-[12px] text-red-700" role="alert">{error}</p>}
      <div className="overflow-auto max-sm:-mx-4 sm:max-h-[min(420px,38vh)]">
        <table className={`eq-table w-full text-[13px] sm:[&_td]:!h-auto sm:[&_td]:!py-1 ${WINDOW_PHONE_LIST}`}>
          <thead>
            <tr>
              <th className="text-left">Material</th>
              <th className="text-left">Item Code</th>
              <th className="text-left">Description</th>
              <th className="text-left">Construction</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {(data?.cables ?? []).map((c) => {
              const isChosen = chosen.includes(c.materialNumber);
              return (
                <tr key={c.materialNumber} className={isChosen ? 'bg-brand-surface' : undefined} data-testid="cable-master-row">
                  <td className="font-bold text-ink">
                    <span className="flex items-center gap-3">
                      <TechQuoteCableSection size={30} line={{ description: c.description, cores: null, conductorMaterial: null, voltage: null }} />
                      {c.materialNumber}
                    </span>
                  </td>
                  <td data-label="Item Code">{c.itemCode}</td>
                  <td data-label="Description" className="min-w-[200px]">{c.description}</td>
                  <td data-label="Construction" className="text-slate-600">{paramPairs(c.params).slice(0, 6).map(([k, v]) => `${k} ${v}`).join(' · ')}</td>
                  <td className="text-right max-sm:[&>button]:w-full max-sm:[&>button]:justify-center">
                    <button type="button" className={isChosen ? 'eq-btn inline-flex items-center gap-1' : 'eq-btn2 !border-transparent !bg-tint'} aria-pressed={isChosen} onClick={() => onToggle(c)}>
                      {isChosen && <Check className="h-4 w-4" aria-hidden />}
                      {isChosen ? 'Chosen' : 'Choose'}
                    </button>
                  </td>
                </tr>
              );
            })}
            {data && data.cables.length === 0 && (
              <tr>
                <td colSpan={5} className="text-center text-slate-500">No cable matches the filter.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="flex items-center justify-between text-[12px] text-slate-600">
        <span>{loading ? 'Loading…' : data ? `${data.total} cables` : ''}</span>
        <span className="flex items-center gap-2">
          <button type="button" className="eq-btn2" disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>Previous</button>
          Page {page} of {pages}
          <button type="button" className="eq-btn2" disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>Next</button>
        </span>
      </div>
    </div>
  );
};
