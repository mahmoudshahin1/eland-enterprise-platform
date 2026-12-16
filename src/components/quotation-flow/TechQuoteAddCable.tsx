import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Search, SlidersHorizontal, Upload } from 'lucide-react';
import { Modal } from '../ui/Modal';
import {
  flowErrorMessage,
  quotationFlowApi,
  type CableSearchResult,
  type TechnicalQuotation,
} from '../../services/quotationFlowApiService';
import type { CableRecordV2 } from '../cable-configurator/v2/types';
import { displayValue } from './TechQuoteHelpers';

type CableHit = CableSearchResult['cables'][number];

// The parameter configurator is large; it loads only when the engineer opens it.
const CableConfiguratorV2 = lazy(() =>
  import('../cable-configurator/v2/components/CableConfiguratorV2').then((m) => ({ default: m.CableConfiguratorV2 }))
);

/** A Cable Master cable the configurator matched, shown like a search hit. */
export function hitFromConfigurator(cable: Pick<CableRecordV2, 'materialNumber' | 'itemCode' | 'description' | 'voltage' | 'conductorMaterial' | 'conductorSize' | 'cores'> & {
  outerDiameterMm?: number | null;
  approxWeightKgKm?: number | null;
}): CableHit {
  return {
    materialNumber: cable.materialNumber,
    itemCode: cable.itemCode || null,
    description: cable.description || null,
    voltage: cable.voltage || null,
    conductor: cable.conductorMaterial || null,
    conductorSize: cable.conductorSize || null,
    cores: cable.cores || null,
    diameter: cable.outerDiameterMm ?? null,
    weight: cable.approxWeightKgKm ?? null,
  };
}

interface CustomDraft {
  source: 'PARAMETERS' | 'DESIGN_FILE';
  description: string;
}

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
 * When nothing fits: Build via Parameters (the cable configurator; a matched Cable Master cable is picked,
 * otherwise the built construction is added as a custom cable) or Upload design file (a custom cable with
 * its design file). Only technical fields are shown.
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
  const [builderOpen, setBuilderOpen] = useState(false);
  const [custom, setCustom] = useState<CustomDraft | null>(null);
  const [designFile, setDesignFile] = useState<File | null>(null);
  const [customNote, setCustomNote] = useState('');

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

  const startCustom = (draft: CustomDraft) => {
    setPicked(null);
    setCustom(draft);
    setDesignFile(null);
    setCustomNote('');
    setError(null);
  };

  const customProblem = !custom
    ? null
    : !custom.description.trim()
      ? 'Describe the cable.'
      : custom.source === 'DESIGN_FILE' && !designFile
        ? 'Choose the design file.'
        : !lengthOk
          ? 'Enter the required length.'
          : null;

  const addCustom = async () => {
    if (!custom || customProblem) return;
    setAdding(true);
    setError(null);
    try {
      const next = await quotationFlowApi.addCustomLine(token, inquiryId, {
        description: custom.description.trim(),
        requestedLengthMeters: lengthNumber,
        source: custom.source,
        notes: customNote.trim(),
        designFile,
      });
      onAdded(next);
      setCustom(null);
      setDesignFile(null);
      setCustomNote('');
      setText('');
      setHits([]);
    } catch (e) {
      setError(flowErrorMessage(e, 'The cable was not added.'));
    } finally {
      setAdding(false);
    }
  };

  const noMatch = !searching && text.trim().length >= 2 && hits.length === 0 && !error;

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
      {noMatch && (
        <p className="text-[12px] text-slate-500" data-testid="techquote-no-match">
          No cable in the Cable Master matches “{text.trim()}”. Build it via parameters or upload its design file.
        </p>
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
                      <button
                        type="button"
                        className="eq-btn2"
                        onClick={() => {
                          setCustom(null);
                          setPicked(isPicked ? null : c);
                        }}
                        aria-pressed={isPicked}
                      >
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
      <div
        className={`flex flex-wrap items-center gap-2 text-[12px] ${noMatch ? 'border border-[#f05335] bg-orange-50 px-2 py-2' : ''}`}
        data-testid="techquote-not-in-master"
      >
        <span className="text-slate-600">Not in the Cable Master?</span>
        <button type="button" className={`${noMatch ? 'eq-btn' : 'eq-btn2'} inline-flex items-center gap-1`} onClick={() => setBuilderOpen(true)} disabled={adding}>
          <SlidersHorizontal className="h-3.5 w-3.5" /> Build via Parameters
        </button>
        <button
          type="button"
          className="eq-btn2 inline-flex items-center gap-1"
          onClick={() => startCustom({ source: 'DESIGN_FILE', description: text.trim() })}
          disabled={adding}
          data-testid="techquote-upload-design"
        >
          <Upload className="h-3.5 w-3.5" /> Upload design file
        </button>
      </div>
      {custom && (
        <div className="space-y-2 border-t border-[#ccdcec] pt-3 text-[13px]" data-testid="techquote-custom-cable">
          <div className="font-semibold text-[#002f60]">{custom.source === 'PARAMETERS' ? 'Custom cable built via parameters' : 'Custom cable from a design file'}</div>
          <label className="block">
            <span className="block text-[11px] uppercase text-slate-500">Description</span>
            <input
              type="text"
              maxLength={500}
              className="w-full border border-[#ccdcec] px-2 py-1 focus:border-[#0050a2] focus:outline-none"
              value={custom.description}
              onChange={(e) => setCustom({ ...custom, description: e.target.value })}
              aria-label="Custom cable description"
            />
          </label>
          <div className="flex flex-wrap items-end gap-3">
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
            <label className="eq-btn2 inline-flex cursor-pointer items-center gap-1">
              <Upload className="h-3.5 w-3.5" />
              {designFile ? designFile.name : custom.source === 'DESIGN_FILE' ? 'Choose design file' : 'Attach design file (optional)'}
              <input
                type="file"
                className="hidden"
                aria-label="Design file"
                onChange={(e) => {
                  const file = e.target.files?.[0] ?? null;
                  e.target.value = '';
                  setDesignFile(file);
                }}
              />
            </label>
          </div>
          <label className="block">
            <span className="block text-[11px] uppercase text-slate-500">Note (optional)</span>
            <input
              type="text"
              maxLength={1000}
              className="w-full border border-[#ccdcec] px-2 py-1 focus:border-[#0050a2] focus:outline-none"
              value={customNote}
              onChange={(e) => setCustomNote(e.target.value)}
              aria-label="Custom cable note"
            />
          </label>
          <div className="flex items-center gap-2">
            <button type="button" className="eq-btn" disabled={Boolean(customProblem) || adding} title={customProblem ?? undefined} onClick={() => void addCustom()} data-testid="techquote-add-custom-confirm">
              {adding ? 'Adding…' : 'Add custom cable'}
            </button>
            <button type="button" className="eq-btn2" onClick={() => setCustom(null)} disabled={adding}>Cancel</button>
            {customProblem && <span className="text-[12px] text-slate-500">{customProblem}</span>}
          </div>
        </div>
      )}
      {builderOpen && (
        <Modal open onClose={() => setBuilderOpen(false)} title="Build via Parameters" widthClassName="max-w-6xl">
          <Suspense fallback={<p className="text-[12px] text-slate-500">Loading the configurator…</p>}>
            <CableConfiguratorV2
              onCancel={() => setBuilderOpen(false)}
              onSelectResolvedCable={(cable) => {
                setCustom(null);
                setPicked(hitFromConfigurator(cable));
                setBuilderOpen(false);
              }}
              onAddToQueue={({ construction }) => {
                startCustom({ source: 'PARAMETERS', description: construction });
                setBuilderOpen(false);
              }}
              queueLabels={{ add: 'Use as custom cable', anyway: 'Use as custom cable anyway' }}
            />
          </Suspense>
        </Modal>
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
