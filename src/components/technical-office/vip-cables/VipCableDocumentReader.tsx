import React, { useState } from 'react';
import { Upload } from 'lucide-react';
import { Badge } from '../../ui/Badge';
import { cableLibraryApi, filesToUpload, type ReadCableEntry, type VipBuildCable } from '../../../services/cableLibraryApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import type { CableParams } from '../../../domain/cableLibrary/cableParameters';
import type { RematchCandidate } from '../../../domain/cableLibrary/cableRematch';
import { pairEntryWithCable } from '../../../domain/cableLibrary/vipCableGroups';
import { RematchResults } from '../../cable-build/RematchResults';
import { matchTone, paramsSummary } from '../../cable-build/cableBuildFormat';

export interface VipCableDocumentReaderProps {
  token: string;
  inquiryId: string | null;
  cables: VipBuildCable[];
  busy: boolean;
  /** Request ids the engineer can build now (in design). */
  buildable: ReadonlySet<string>;
  onUse: (requestId: string, candidate: RematchCandidate) => void;
  onBuildNew: (requestId: string, params: CableParams, description: string) => void;
}

/**
 * Upload the customer's or a design document: a file with several cables is split into one entry per cable,
 * each entry's parameters are read and rematched, and it is paired with the page's cable it fits best. The
 * engineer then uses a match or builds the cable new from the parameters read.
 */
export const VipCableDocumentReader: React.FC<VipCableDocumentReaderProps> = ({ token, inquiryId, cables, busy, buildable, onUse, onBuildNew }) => {
  const [entries, setEntries] = useState<ReadCableEntry[]>([]);
  const [target, setTarget] = useState<string[]>([]);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pairable = cables.map((c) => ({ id: c.request.id, params: c.params }));

  const read = async (files: File[]) => {
    if (files.length === 0) return;
    setReading(true);
    setError(null);
    try {
      const res = await cableLibraryApi.read(token, await filesToUpload(files), {
        inquiryId: inquiryId ?? undefined,
        excludeRequestIds: cables.map((c) => c.request.id),
      });
      setEntries(res.entries);
      setWarnings(res.warnings);
      setTarget(res.entries.map((e) => pairEntryWithCable(e.params, pairable)?.id ?? cables[0]?.request.id ?? ''));
      setOpen(null);
    } catch (e) {
      setError(flowErrorMessage(e, 'The document could not be read.'));
    } finally {
      setReading(false);
    }
  };

  return (
    <div className="space-y-3 text-[12px]" data-testid="vip-document-reader">
      <label className="eq-btn2 inline-flex cursor-pointer items-center gap-1">
        <Upload className="h-3.5 w-3.5" aria-hidden /> {reading ? 'Reading…' : 'Upload cable documents (Excel or PDF)'}
        <input
          type="file"
          multiple
          accept=".xlsx,.xls,.xlsm,.csv,.pdf,.txt"
          className="hidden"
          aria-label="Cable documents"
          data-testid="vip-document-input"
          disabled={reading || busy}
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            void read(files);
          }}
        />
      </label>
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert">{error}</p>}
      {warnings.map((w) => (
        <p key={w} className="text-[#9a3412]">{w}</p>
      ))}
      {entries.length > 0 && (
        <ul className="divide-y divide-[#e3ebf4] border border-[#ccdcec]" data-testid="vip-document-entries">
          {entries.map((e, i) => {
            const best = e.candidates[0];
            const requestId = target[i] ?? '';
            const canBuild = buildable.has(requestId);
            return (
              <li key={`${e.fileName}-${e.index}`} className="space-y-2 px-3 py-2" data-testid="vip-document-entry">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="font-semibold text-[#002f60]">{e.description}</span>
                  <span className="text-slate-600">{paramsSummary(e.params)}</span>
                  {e.lengthMeters != null && <span className="text-slate-500">{e.lengthMeters.toLocaleString()} m</span>}
                  {best ? <Badge tone={matchTone(best.matchPercent)}>Best match {best.matchPercent}%</Badge> : <Badge tone="neutral">No match</Badge>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1">
                    For cable
                    <select className="eq-input py-1" value={requestId} aria-label={`Cable for entry ${i + 1}`} onChange={(ev) => setTarget((t) => t.map((v, j) => (j === i ? ev.target.value : v)))}>
                      {cables.map((c) => (
                        <option key={c.request.id} value={c.request.id}>
                          {c.request.requestNumber}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button type="button" className="eq-btn2" disabled={!canBuild || busy} onClick={() => onBuildNew(requestId, e.params, e.description)} data-testid={`vip-document-build-${i}`}>
                    Build new from this
                  </button>
                  <button type="button" className="eq-btn2" onClick={() => setOpen(open === i ? null : i)}>
                    {open === i ? 'Hide matches' : `Matches (${e.candidates.length})`}
                  </button>
                  {!canBuild && <span className="text-slate-500">Take the cable first to build it.</span>}
                </div>
                {open === i && <RematchResults candidates={e.candidates} busy={busy} onUse={canBuild ? (c) => onUse(requestId, c) : undefined} useLabel="Use this" />}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
};
