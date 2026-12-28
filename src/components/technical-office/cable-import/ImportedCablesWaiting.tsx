/**
 * Cables of a Master Data import (the official files included) in the approval queue: they are in the Cable Master, but nobody offers or prices
 * them before a Technical Office manager or Section Head approves the file, or the cables picked in it. The server checks the same rule.
 */
import React, { useState } from 'react';
import type { ImportedCableBom, ImportedCablesBatch } from '../../../services/cableImportApiService';
import { cairoDateTime } from '../../../domain/cairoDateTime';
import { CableImportDecide } from './CableImportDecide';
import { QUIET_LINK } from './cableImportLabels';

export interface ImportedCableActions {
  readBom: (materialNumber: string) => Promise<ImportedCableBom>;
  onDecide: (b: ImportedCablesBatch, decision: 'APPROVE' | 'REJECT', reason: string, materialNumbers: string[]) => Promise<unknown>;
}

const PAGE = 50;
const figure = (value: number | null, unit: string) => (value === null || value === 0 ? 'Not given' : `${value} ${unit}`);

const Bom: React.FC<{ bom: ImportedCableBom | string | undefined }> = ({ bom }) => {
  if (bom === undefined) return <p className="text-[12px] text-slate-600">Loading the BOM…</p>;
  if (typeof bom === 'string') return <p role="alert" className="text-[12px] text-red-800">{bom}</p>;
  if (bom.lines.length === 0) return <p className="text-[12px] text-slate-600">It has no BOM.</p>;
  return (
    <table className="eq-table text-[12px]" aria-label={`BOM of ${bom.materialNumber}`}>
      <thead><tr><th>Raw material</th><th>Description</th><th>Stage</th><th className="eq-num">Quantity per km</th><th>Unit</th></tr></thead>
      <tbody>{bom.lines.map((l, i) => <tr key={`${l.rawMaterialCode}|${i}`}><td className="font-semibold">{l.rawMaterialCode}</td><td>{l.description ?? '—'}</td><td>{l.stage.toLowerCase()}</td><td className="eq-num">{l.consumption}</td><td>{l.uom}</td></tr>)}</tbody>
    </table>
  );
};

const ImportedFile: React.FC<{ b: ImportedCablesBatch; busy: boolean; actions: ImportedCableActions }> = ({ b, busy, actions }) => {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [boms, setBoms] = useState<Record<string, ImportedCableBom | string>>({});
  const [find, setFind] = useState('');
  const [page, setPage] = useState(0);
  const words = find.trim().toLowerCase();
  const found = b.cables.filter((c) => !words || `${c.materialNumber} ${c.description}`.toLowerCase().includes(words));
  const shown = found.slice(page * PAGE, (page + 1) * PAGE);
  const noBom = b.cables.filter((c) => c.bomLines === 0).length;

  const flip = (set: ReadonlySet<string>, m: string) => {
    const next = new Set(set);
    if (!next.delete(m)) next.add(m);
    return next;
  };
  const show = (m: string) => {
    setOpen(flip(open, m));
    if (open.has(m) || (boms[m] && typeof boms[m] !== 'string')) return;
    actions.readBom(m).then(
      (bom) => setBoms((was) => ({ ...was, [m]: bom })),
      (e: unknown) => setBoms((was) => ({ ...was, [m]: e instanceof Error ? e.message : 'The BOM could not be loaded.' }))
    );
  };
  const decide = (decision: 'APPROVE' | 'REJECT', reason: string) => actions.onDecide(b, decision, reason, [...picked]);

  return (
    <article className="border border-line bg-white p-3 space-y-2" data-testid="imported-cables" data-batch={b.batchId}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-semibold">{b.fileName}</span>
          <span className="ml-2 text-[12px] text-slate-600">imported by {b.importedBy} · {cairoDateTime(b.importedAt)}</span>
        </div>
        <span className="border border-line px-2 py-0.5 text-[12px] font-semibold">Waiting for the Technical Office manager or Section Head</span>
      </div>
      <p className="text-[12px] text-slate-600">
        {b.cables.length} new cable{b.cables.length === 1 ? '' : 's'}. Nobody can use or price {b.cables.length === 1 ? 'it' : 'them'} before the approval.
        {noBom > 0 && <span className="font-semibold"> {noBom} without a BOM.</span>}
      </p>
      {b.cables.length > PAGE && (
        <input type="search" className="eq-input w-full max-w-sm" aria-label="Find a cable in this import" placeholder="Material number or description" value={find} onChange={(e) => { setFind(e.target.value); setPage(0); }} />
      )}
      <div className="overflow-x-auto">
        <table className="eq-table text-[12px]" aria-label={`Cables of ${b.fileName}`}>
          <thead><tr>{b.canDecide && <th>Pick</th>}<th>Material</th><th>Description</th><th className="eq-num">Outer diameter</th><th className="eq-num">Weight</th><th>BOM</th></tr></thead>
          <tbody>
            {shown.map((c) => (
              <React.Fragment key={c.materialNumber}>
                <tr>
                  {b.canDecide && <td><input type="checkbox" aria-label={`Pick ${c.materialNumber}`} checked={picked.has(c.materialNumber)} onChange={() => setPicked(flip(picked, c.materialNumber))} /></td>}
                  <td className="font-semibold">{c.materialNumber}</td>
                  <td>{c.description}</td>
                  <td className="eq-num">{figure(c.diameterMm, 'mm')}</td>
                  <td className="eq-num">{figure(c.weightKgKm, 'kg/km')}</td>
                  <td>{c.bomLines === 0 ? 'No BOM' : <button type="button" className={QUIET_LINK} aria-expanded={open.has(c.materialNumber)} aria-label={`${open.has(c.materialNumber) ? 'Hide' : 'Show'} the BOM of ${c.materialNumber}`} onClick={() => show(c.materialNumber)}>{open.has(c.materialNumber) ? 'Hide' : 'Show'} {c.bomLines} line{c.bomLines === 1 ? '' : 's'}</button>}</td>
                </tr>
                {open.has(c.materialNumber) && <tr><td colSpan={b.canDecide ? 6 : 5}><Bom bom={boms[c.materialNumber]} /></td></tr>}
              </React.Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {found.length > PAGE && (
        <div className="flex items-center gap-2 text-[12px]">
          <button type="button" className="eq-btn3" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <span>{page * PAGE + 1} to {Math.min((page + 1) * PAGE, found.length)} of {found.length}</span>
          <button type="button" className="eq-btn3" disabled={(page + 1) * PAGE >= found.length} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
      {b.canDecide ? (
        <CableImportDecide busy={busy} reviewed reviewFailed={false} waiting={{ cables: b.cables.length, drums: 0, lists: 0 }} picked={{ cables: picked.size, drums: 0, lists: 0 }} anyPicked={picked.size > 0} opened={0} openAllUpTo={Number.POSITIVE_INFINITY} paged={found.length > PAGE} hasDrums={false}
          onApprove={() => void decide('APPROVE', '')} onReject={async (reason) => { await decide('REJECT', reason); }} />
      ) : (
        <p className="text-[12px] text-slate-600" data-testid="imported-cables-cannot-decide">{b.cannotDecide ?? 'Waiting for a Technical Office manager or Section Head.'}</p>
      )}
    </article>
  );
};

export const ImportedCablesWaiting: React.FC<{ batches: ImportedCablesBatch[]; busy: boolean; actions: ImportedCableActions }> = ({ batches, busy, actions }) => (
  <div className="space-y-3" data-testid="imported-cables-waiting">
    <h4 className="font-semibold text-ink">Imported to the Cable Master, waiting for approval ({batches.reduce((n, b) => n + b.cables.length, 0)})</h4>
    {/* What was seen is part of the key: a list that changed starts without old picks. */}
    {batches.map((b) => <ImportedFile key={`${b.batchId}|${b.fingerprint}`} b={b} busy={busy} actions={actions} />)}
  </div>
);
