import React, { useEffect, useState } from 'react';
import { Search } from 'lucide-react';
import {
  flowErrorMessage,
  quotationFlowApi,
  type CableSearchResult,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import { displayValue } from './TechQuoteHelpers';

type CableHit = CableSearchResult['cables'][number];

export interface TechQuoteAddCableProps {
  token: string;
  inquiryId: string;
  /** From the technical view: false while the Adverse / C2 source is a placeholder. */
  adverseConnected: boolean;
  onAdded: (next: TechnicalQuotation) => void;
  onClose: () => void;
}

/**
 * Add Cable: search the Cable Master (two letters or more), pick a cable, give the required length.
 * Only technical fields are shown.
 */
export const TechQuoteAddCable: React.FC<TechQuoteAddCableProps> = ({ token, inquiryId, adverseConnected, onAdded, onClose }) => {
  const [text, setText] = useState('');
  const [hits, setHits] = useState<CableHit[]>([]);
  const [adverseStatus, setAdverseStatus] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [picked, setPicked] = useState<CableHit | null>(null);
  const [length, setLength] = useState('1000');
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) {
      setHits([]);
      return undefined;
    }
    let cancelled = false;
    const timer = window.setTimeout(() => {
      setSearching(true);
      setError(null);
      quotationFlowApi
        .searchCables(token, q)
        .then((res) => {
          if (cancelled) return;
          setHits(res.cables);
          setAdverseStatus(typeof res.adverse?.status === 'string' ? res.adverse.status : null);
        })
        .catch((e) => {
          if (!cancelled) setError(flowErrorMessage(e, 'The cable search did not go through.'));
        })
        .finally(() => {
          if (!cancelled) setSearching(false);
        });
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [text, token]);

  const lengthNumber = Number(length);
  const lengthOk = Number.isFinite(lengthNumber) && lengthNumber > 0;

  const add = async () => {
    if (!picked || !lengthOk) return;
    setAdding(true);
    setError(null);
    try {
      const next = await quotationFlowApi.addLine(token, inquiryId, { materialNumber: picked.materialNumber, requestedLengthMeters: lengthNumber });
      onAdded(next);
      setPicked(null);
      setText('');
      setHits([]);
    } catch (e) {
      setError(flowErrorMessage(e, 'The cable was not added.'));
    } finally {
      setAdding(false);
    }
  };

  const adverseNotConnected = !adverseConnected || adverseStatus === 'not_connected';
  const tooShort = text.trim().length > 0 && text.trim().length < 2;

  return (
    <div className="eq-panel space-y-3 border border-[#ccdcec] bg-white p-3" data-testid="techquote-add-cable">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-bold text-[#002f60]">Add cable</h3>
        <button type="button" className="eq-btn2" onClick={onClose} disabled={adding}>Close</button>
      </div>
      <label className="flex items-center gap-2 border border-[#ccdcec] px-2 py-1.5 focus-within:border-[#0050a2]">
        <Search className="h-4 w-4 text-slate-400" />
        <input
          type="search"
          className="w-full text-[13px] outline-none"
          placeholder="Search the Cable Master by material number, item code or description"
          aria-label="Search cables"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setPicked(null);
          }}
          autoFocus
        />
      </label>
      {tooShort && <p className="text-[12px] text-slate-500">Type at least two letters.</p>}
      {adverseNotConnected && (
        <p className="text-[12px] text-slate-500" data-testid="techquote-adverse-note">Adverse cable source is not connected yet.</p>
      )}
      {searching && <p className="text-[12px] text-slate-500">Searching…</p>}
      {!searching && text.trim().length >= 2 && hits.length === 0 && !error && (
        <p className="text-[12px] text-slate-500">No cable in the Cable Master matches “{text.trim()}”.</p>
      )}
      {hits.length > 0 && (
        <div className="max-h-72 overflow-auto border border-[#ccdcec]">
          <table className="eq-table w-full text-[12px]">
            <thead>
              <tr>
                <th className="text-left">Material</th>
                <th className="text-left">Item Code</th>
                <th className="text-left">Description</th>
                <th className="text-left">Voltage</th>
                <th className="text-left">Conductor</th>
                <th className="text-left">Size</th>
                <th className="text-left">Cores</th>
                <th className="text-left">Diameter</th>
                <th className="text-left">Weight</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {hits.map((c) => {
                const isPicked = picked?.materialNumber === c.materialNumber;
                return (
                  <tr key={c.materialNumber} className={isPicked ? 'bg-[#f2f6fb]' : undefined}>
                    <td className="font-semibold text-[#002f60]">{c.materialNumber}</td>
                    <td>{displayValue(c.itemCode)}</td>
                    <td className="min-w-[220px]">{displayValue(c.description)}</td>
                    <td>{displayValue(c.voltage)}</td>
                    <td>{displayValue(c.conductor)}</td>
                    <td>{displayValue(c.conductorSize)}</td>
                    <td>{displayValue(c.cores)}</td>
                    <td>{displayValue(c.diameter)}</td>
                    <td>{displayValue(c.weight)}</td>
                    <td className="text-right">
                      <button type="button" className="eq-btn2" onClick={() => setPicked(isPicked ? null : c)} aria-pressed={isPicked}>
                        {isPicked ? 'Chosen' : 'Choose'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {picked && (
        <div className="flex flex-wrap items-end gap-3 border-t border-[#ccdcec] pt-3 text-[13px]">
          <div>
            <div className="text-[11px] uppercase text-slate-500">Cable</div>
            <div className="font-semibold text-[#002f60]">
              {picked.materialNumber} · {displayValue(picked.description)}
            </div>
          </div>
          <label>
            <span className="block text-[11px] uppercase text-slate-500">Required length (m)</span>
            <input
              type="number"
              min={1}
              className="w-32 border border-[#ccdcec] px-2 py-1 text-right tabular-nums focus:border-[#0050a2] focus:outline-none"
              value={length}
              onChange={(e) => setLength(e.target.value)}
            />
          </label>
          <button type="button" className="eq-btn" disabled={!lengthOk || adding} onClick={() => void add()} data-testid="techquote-add-cable-confirm">
            {adding ? 'Adding…' : 'Add cable'}
          </button>
        </div>
      )}
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">{error}</p>}
    </div>
  );
};
