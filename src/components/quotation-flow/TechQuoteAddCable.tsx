import React, { Suspense, lazy, useState } from 'react';
import { ArrowLeft, ArrowUp, Check, Filter, Plus, Upload } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { flowErrorMessage, type CableSearchResult, type TechnicalQuotation } from '../../services/quotationFlowApiService';
import { cableLibraryApi, filesToUpload, type BulkCableInput, type UploadedCableFile } from '../../services/cableLibraryApiService';
import type { CableRecordV2 } from '../cable-configurator/v2/types';
import { readCableParameters } from '../../domain/cableLibrary/cableParameters';
import { CableMasterBrowser } from '../cable-build/CableMasterBrowser';
import { CableSpecRematchPanel } from '../cable-build/CableSpecRematchPanel';
import { CableFileImport } from '../cable-build/CableFileImport';
import { QuotationCableUpload } from './cable-upload/QuotationCableUpload';
import { specDraftFrom, type CableSpecDraft } from '../cable-build/CableSpecForm';

type CableHit = CableSearchResult['cables'][number];
/** The window opens on the cable list; uploading a file or building by specs is the other view. */
export type AddCableView = 'all' | 'upload';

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

export interface TechQuoteAddCableProps {
  token: string;
  inquiryId: string;
  /** From the technical view: false while the Adverse / C2 source is a placeholder. */
  adverseConnected: boolean;
  onAdded: (next: TechnicalQuotation) => void;
  onClose: () => void;
  /** Inside a dialog that has the title and the close button. */
  inWindow?: boolean;
  /** "Upload cable file" opens the window straight on the upload. */
  initialView?: AddCableView;
  /** The window's title follows the view. */
  onViewChange?: (view: AddCableView) => void;
}

/**
 * Add cable / Build cable. Choose from every Cable Master cable (the window opens on that list); or leave it to enter the specs (tolerance included),
 * Rematch against the whole library with match % and differences and use a match or keep it as a new cable;
 * or upload files, in bulk (each cable a line) or one design file per cable. C2 cables takes the BOM and TDS files C2 made, or cables of the
 * master by their numbers. Build via Parameters opens the
 * configurator. Only technical fields are shown.
 */
export const TechQuoteAddCable: React.FC<TechQuoteAddCableProps> = ({ token, inquiryId, adverseConnected, onAdded, onClose, inWindow, initialView = 'all', onViewChange }) => {
  const [tab, setTabState] = useState<AddCableView>(initialView);
  const setTab = (next: AddCableView) => {
    setTabState(next);
    onViewChange?.(next);
  };
  const [picked, setPicked] = useState<{ materialNumber: string; description: string } | null>(null);
  const [draft, setDraft] = useState<CableSpecDraft>({});
  const [description, setDescription] = useState('');
  const [designFile, setDesignFile] = useState<File | null>(null);
  const [length, setLength] = useState('1000');
  const [tolerance, setTolerance] = useState('');
  const [builderOpen, setBuilderOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const lengthNumber = Number(length);
  const lengthOk = Number.isFinite(lengthNumber) && lengthNumber > 0;
  const toleranceValue = tolerance.trim() === '' ? null : Number(tolerance);

  /** Every way in ends here: the server adds each cable as a Cable Master line or a custom line with its specs. */
  const addCables = async (cables: BulkCableInput[], files: UploadedCableFile[]) => {
    setAdding(true);
    setError(null);
    setNotice(null);
    try {
      const res = await cableLibraryApi.addInBulk(token, inquiryId, cables, files);
      onAdded(res.technical);
      if (res.failed.length > 0) setError(res.failed.map((f) => `Cable ${f.position} (${f.description}): ${f.reason}`).join(' '));
      else setNotice(`${res.added} cable${res.added === 1 ? '' : 's'} added.`);
      return res.failed.length === 0;
    } catch (e) {
      setError(flowErrorMessage(e, 'The cable was not added.'));
      return false;
    } finally {
      setAdding(false);
    }
  };

  const addPicked = async () => {
    if (!picked || !lengthOk) return;
    const ok = await addCables(
      [{ description: picked.description, lengthMeters: lengthNumber, tolerancePercent: toleranceValue, params: {}, use: { source: 'CABLE_MASTER', id: picked.materialNumber, materialNumber: picked.materialNumber } }],
      []
    );
    if (ok) setPicked(null);
  };

  const addNew = async (params: BulkCableInput['params'], matchedFrom?: BulkCableInput['use']) => {
    if (!lengthOk) return setError('Enter the required length.');
    const files = designFile ? await filesToUpload([designFile]) : [];
    const ok = await addCables(
      [{ description: description.trim(), lengthMeters: lengthNumber, tolerancePercent: toleranceValue, params, fileIndex: files.length ? 0 : undefined, use: matchedFrom ?? null }],
      files
    );
    if (ok) {
      setDraft({});
      setDescription('');
      setDesignFile(null);
    }
  };

  const adverseNotConnected = !adverseConnected;

  return (
    <div className={inWindow ? 'space-y-3' : 'eq-panel space-y-3 border border-line bg-white p-3'} data-testid="techquote-add-cable">
      {!inWindow && (
        <div className="flex items-center justify-between gap-2">
          <h3 className="font-bold text-ink">Add or build a cable</h3>
          <button type="button" className="eq-btn2" onClick={onClose} disabled={adding}>Close</button>
        </div>
      )}
      {tab === 'upload' && (
        <>
          <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setTab('all')} data-testid="techquote-back-to-list">
            <ArrowLeft className="h-4 w-4" aria-hidden /> Back to the cable list
          </button>
          {/* The complete file (cables with their BOMs and TDS) comes first: it is what an engineer usually has. */}
          <QuotationCableUpload token={token} inquiryId={inquiryId} onAdded={onAdded} />
          <section className="space-y-2 border-t border-line pt-3" aria-label="Design files">
            <h4 className="text-[14px] font-bold text-ink">Design files or a cable list</h4>
            <CableFileImport token={token} inquiryId={inquiryId} busy={adding} onAdd={async (cables, files) => void (await addCables(cables, files))} />
          </section>
          <h4 className="border-t border-line pt-3 text-[14px] font-bold text-ink">By specs</h4>
        </>
      )}
      <div className="flex flex-wrap items-end gap-3 text-[13px]">
        <label>
          <span className="block font-semibold text-ink">Required length (m)<b className="text-late" aria-hidden> *</b></span>
          <input type="number" min={1} aria-label="Required length" className="eq-input mt-1.5 w-64 tabular-nums" value={length} onChange={(e) => setLength(e.target.value)} />
        </label>
        <label>
          <span className="block font-semibold text-ink">Tolerance (%)</span>
          <input type="number" min={0} max={100} aria-label="Length tolerance" className="eq-input mt-1.5 w-64 tabular-nums" value={tolerance} onChange={(e) => setTolerance(e.target.value)} />
        </label>
      </div>

      {tab === 'all' && (
        <>
          <div className="eq-panel p-4">
            <CableMasterBrowser token={token} inquiryId={inquiryId} chosen={picked?.materialNumber ?? null} onChoose={(c) => setPicked(c ? { materialNumber: c.materialNumber, description: c.description } : null)} />
          </div>
          {picked && (
            <p className="flex items-center gap-3 rounded-panel bg-success-50 px-5 py-4 text-[13px] text-ink" role="status">
              <Check className="h-4 w-4 flex-none text-success-600" aria-hidden />
              {picked.materialNumber} · {picked.description}
            </p>
          )}
        </>
      )}

      {tab === 'upload' && (
        <div className="space-y-2" data-testid="techquote-custom-cable">
          <div className="flex flex-wrap items-end gap-3 text-[13px]">
            <label className="min-w-[280px] flex-1">
              <span className="block text-[12px] text-slate-500">Description (optional)</span>
              <input type="text" maxLength={500} aria-label="Custom cable description" className="w-full border border-line px-2 py-1" value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label className="eq-btn2 inline-flex cursor-pointer items-center gap-1">
              <Upload className="h-3.5 w-3.5" aria-hidden /> {designFile ? designFile.name : 'Attach design file (optional)'}
              <input type="file" className="hidden" aria-label="Design file" onChange={(e) => { setDesignFile(e.target.files?.[0] ?? null); e.target.value = ''; }} />
            </label>
          </div>
          <CableSpecRematchPanel
            token={token}
            draft={draft}
            onDraftChange={setDraft}
            context={{ inquiryId, forQuotationLine: true }}
            busy={adding}
            newLabel="Keep as new cable"
            onNew={(params) => void addNew(params)}
            onUse={(c, params) => {
              if (c.source === 'CABLE_MASTER' && c.materialNumber) {
                setPicked({ materialNumber: c.materialNumber, description: c.description });
                setTab('all');
                setNotice(`${c.materialNumber} chosen from the rematch. Add it with the length above.`);
                return;
              }
              void addNew({ ...params, ...c.params }, { source: c.source, id: c.id, materialNumber: null });
            }}
          />
        </div>
      )}

      {/* On a phone the window's buttons stay at its foot while the cable list scrolls under them. */}
      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3 max-sm:contents" data-testid="techquote-not-in-master">
        <p className="m-0 mr-auto max-w-[360px] text-[13px] text-muted">
          Not in the Cable Master? Build it via parameters or upload its cable and BOM file.
          {adverseNotConnected && <span data-testid="techquote-adverse-note"> Adverse cable source is not connected yet.</span>}
        </p>
        <div
          className={`contents max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5 max-sm:border-t max-sm:border-line max-sm:[&>p]:col-span-2 max-sm:[&>button]:min-h-11 max-sm:[&>button]:!h-auto max-sm:[&>button]:!whitespace-normal max-sm:[&>button]:text-center max-sm:[&>button]:justify-center max-sm:[&>button:last-of-type:nth-of-type(odd)]:col-span-2 ${
            inWindow && tab === 'all' ? 'max-sm:sticky max-sm:-bottom-5 max-sm:z-10 max-sm:-mx-[22px] max-sm:bg-white max-sm:px-[22px] max-sm:py-3' : 'max-sm:pt-3'
          }`}
        >
          {tab === 'all' && picked && (
            <button type="button" className="eq-btn inline-flex items-center gap-1" disabled={!lengthOk || adding} onClick={() => void addPicked()} data-testid="techquote-add-cable-confirm">
              <Plus className="h-4 w-4" aria-hidden /> {adding ? 'Adding…' : 'Add cable'}
            </button>
          )}
          <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setBuilderOpen(true)} disabled={adding}>
            <Filter className="h-4 w-4" aria-hidden /> Build via Parameters
          </button>
          {tab === 'all' && (
            <button type="button" className="eq-btn2 inline-flex items-center gap-1.5 !border-brand-500 !bg-tint font-bold" onClick={() => setTab('upload')} disabled={adding} data-testid="techquote-upload-design">
              <ArrowUp className="h-4 w-4" aria-hidden /> Upload cables and BOM file
            </button>
          )}
          {inWindow && (
            <button type="button" className="eq-btn2" onClick={onClose} disabled={adding}>
              Close
            </button>
          )}
          {notice && <p className="w-full border border-line bg-brand-surface px-3 py-2 text-[12px] text-brand-500" role="status">{notice}</p>}
          {error && <p className="w-full border border-red-200 bg-red-50 px-3 py-2 text-[12px] text-red-700" role="alert">{error}</p>}
        </div>
      </div>

      {builderOpen && (
        <Modal open onClose={() => setBuilderOpen(false)} title="Build via Parameters" widthClassName="max-w-6xl">
          <Suspense fallback={<p className="text-[12px] text-slate-500">Loading the configurator…</p>}>
            <CableConfiguratorV2
              onCancel={() => setBuilderOpen(false)}
              onSelectResolvedCable={(cable) => {
                const hit = hitFromConfigurator(cable);
                setPicked({ materialNumber: hit.materialNumber, description: hit.description || hit.materialNumber });
                setTab('all');
                setBuilderOpen(false);
              }}
              onAddToQueue={({ construction }) => {
                setDescription(construction);
                setDraft(specDraftFrom(readCableParameters(construction)));
                setTab('upload');
                setBuilderOpen(false);
              }}
              queueLabels={{ add: 'Use as custom cable', anyway: 'Use as custom cable anyway' }}
            />
          </Suspense>
        </Modal>
      )}
    </div>
  );
};
