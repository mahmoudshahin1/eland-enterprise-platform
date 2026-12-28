/**
 * Add cable, "C2 cables": every BOM and TDS file C2 made at once, or the numbers of cables that are in the master. The cables are read and
 * reviewed here first; the ready ones are added together and the quotation goes on. A cable that is not in the Cable Master yet waits there by
 * itself.
 */
import React, { useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Upload } from 'lucide-react';
import { cableLibraryApi, filesToUpload, type CableUploadReview } from '../../../services/cableLibraryApiService';
import { flowErrorMessage, quotationFlowApi, type TechnicalQuotation } from '../../../services/quotationFlowApiService';
import { Badge } from '../../ui/Badge';
import { CableReviewBom } from './CableReviewBom';
import { CableOnLineChoice } from './CableOnLineChoice';
import { STATE_LABEL, draftOf, inputOf, lineOf, stillNeeded, withItem, type CableDraft } from './cableUploadModel';

const isWorkbook = (f: File) => /\.(xlsx|xlsm|xls)$/i.test(f.name);
const isPdf = (f: File) => /\.pdf$/i.test(f.name);
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const QuotationCableUpload: React.FC<{ token: string; inquiryId: string; onAdded: (next: TechnicalQuotation) => void }> = ({ token, inquiryId, onAdded }) => {
  const [numbers, setNumbers] = useState('');
  const [drafts, setDrafts] = useState<CableDraft[]>([]);
  const [items, setItems] = useState<CableUploadReview['items']>([]);
  const [unused, setUnused] = useState<CableUploadReview['unusedFiles']>([]);
  const [bare, setBare] = useState<NonNullable<CableUploadReview['linesWithoutCable']>>([]);
  const [pdfs, setPdfs] = useState<File[]>([]);
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const run = async (doing: string, work: () => Promise<void>, fallback: string) => {
    setBusy(doing);
    setError(null);
    setNotice(null);
    try {
      await work();
    } catch (e) {
      setError(flowErrorMessage(e, fallback));
    } finally {
      setBusy(null);
    }
  };

  /** What was read joins the list; a cable read again takes its place. */
  const take = (r: CableUploadReview) => {
    const read = new Set(r.cables.map((c) => c.materialNumber));
    setDrafts((all) => {
      const kept = all.filter((d) => !read.has(d.cable.materialNumber));
      const used = new Set(kept.map((d) => d.itemId).filter(Boolean));
      return [...kept, ...r.cables.map((c) => draftOf(used.has(c.itemId ?? '') ? { ...c, itemId: null, lengthMeters: null } : c))];
    });
    setItems(r.items);
    setUnused(r.unusedFiles);
    setBare(r.linesWithoutCable ?? []);
    // What needs a decision is open at once.
    setOpen((was) => new Set([...was, ...r.cables.filter((c) => c.state === 'CHECK' || c.state === 'IN_MASTER_DIFFERS').map((c) => c.materialNumber)]));
  };

  const readFiles = (files: File[]) => {
    if (input.current) input.current.value = '';
    const books = files.filter(isWorkbook);
    const sheets = files.filter(isPdf);
    if (books.length === 0) {
      setNotice(null);
      setError(sheets.length ? 'Choose the BOM Excel files too. A TDS alone is uploaded on its line.' : 'Choose Excel and PDF files.');
      return;
    }
    void run('Reading the files…', async () => {
      const r = await cableLibraryApi.readCables(token, inquiryId, await filesToUpload(books), sheets.map((f) => f.name));
      setPdfs((all) => [...all.filter((f) => !sheets.some((s) => s.name === f.name)), ...sheets]);
      const others = files.filter((f) => !isWorkbook(f) && !isPdf(f)).map((f) => ({ fileName: f.name, reason: 'It is not an Excel or PDF file.' }));
      const byPage = r.unusedFiles.map((u) => (sheets.some((s) => s.name === u.fileName) ? { ...u, reason: `${u.reason} If it holds the TDS of several cables, each cable takes the pages with its number when it is added.` } : u));
      take({ ...r, unusedFiles: [...byPage, ...others] });
    }, 'The files could not be read.');
  };
  const find = () => void run('Looking for the cables…', async () => {
    take(await cableLibraryApi.findCables(token, inquiryId, numbers));
    setNumbers('');
  }, 'The cables could not be found.');

  const change = (next: CableDraft) => setDrafts((all) => all.map((d) => (d.cable.materialNumber === next.cable.materialNumber ? next : d)));
  const chosen = drafts.filter((d) => d.include);
  const ready = chosen.filter((d) => stillNeeded(d).length === 0);
  const updates = ready.filter((d) => lineOf(d)).length;
  const fromSales = items.every((i) => i.fromSales !== false);
  const takenItems = useMemo(() => new Set(drafts.map((d) => d.itemId).filter(Boolean)), [drafts]);
  const takenPdfs = useMemo(() => new Set(drafts.map((d) => d.tdsFileName).filter(Boolean)), [drafts]);

  const add = () => void run('Adding…', async () => {
    const r = await cableLibraryApi.addCables(token, inquiryId, ready.map(inputOf));
    let technical = r.technical;
    const failed: string[] = [];
    const saved = [...r.added, ...(r.updated ?? [])];
    for (const a of saved) {
      const file = pdfs.find((f) => f.name === ready.find((d) => d.cable.materialNumber === a.materialNumber)?.tdsFileName);
      if (!file) continue;
      try {
        const [sent] = await filesToUpload([file]);
        technical = (await cableLibraryApi.addCableTds(token, inquiryId, a.lineId, sent)).technical;
      } catch (e) {
        failed.push(`${file.name}: ${flowErrorMessage(e, 'it was not sent.')}`);
      }
    }
    // A PDF no cable took by its name may be the combined TDS: each added cable takes the pages that name it. Never by order.
    const needing = new Map(saved.filter((a) => !ready.find((d) => d.cable.materialNumber === a.materialNumber)?.tdsFileName).map((a) => [a.lineId, a]));
    const byPage: string[] = [];
    for (const file of pdfs.filter((f) => !takenPdfs.has(f.name))) {
      if (needing.size === 0) break;
      try {
        const plan = await quotationFlowApi.previewCombinedOffer(token, inquiryId, file);
        const mine = plan.basis === 'TEXT' ? plan.ranges.filter((x) => needing.has(x.lineId)) : [];
        if (mine.length === 0) {
          failed.push(`${file.name}: no page names a cable added now.`);
          continue;
        }
        technical = await quotationFlowApi.uploadCombinedOffer(token, inquiryId, file, mine.map(({ lineId, from, to }) => ({ lineId, from, to })));
        for (const x of mine) needing.delete(x.lineId);
        byPage.push(`${file.name}: ${mine.map((x) => `line ${x.lineNumber} (pages ${x.from}-${x.to})`).join(', ')}.`);
        if (needing.size) failed.push(`${file.name}: no pages were found for ${[...needing.values()].map((a) => a.materialNumber).join(', ')}.`);
        const stray = (plan.otherPages ?? []).filter((o) => o.number);
        if (stray.length) byPage.push(`Not used in ${file.name}: ${stray.map((o) => `page ${o.page} is of ${o.number}, not on this quotation`).join('; ')}.`);
      } catch (e) {
        failed.push(`${file.name}: ${flowErrorMessage(e, 'it was not read.')}`);
      }
    }
    const waits = saved.filter((a) => a.waits).length;
    const redo = (r.updated ?? []).filter((u) => u.drumsToRedo).map((u) => u.lineNumber);
    const done = new Set(saved.map((a) => a.materialNumber));
    setDrafts((all) => all.filter((d) => !done.has(d.cable.materialNumber)));
    setItems((all) => all.filter((i) => !ready.some((d) => d.itemId === i.id)));
    setUnused([]);
    setNotice(`${[r.added.length || !r.updated?.length ? `${plural(r.added.length, 'cable')} added.` : '', r.updated?.length ? `${plural(r.updated.length, 'line')} updated.` : ''].filter(Boolean).join(' ')}${redo.length ? ` Save the Cutting & Drums of line ${redo.join(' and line ')} again.` : ''}${waits ? ` ${waits} not in the Cable Master yet: the quotation goes on, and a manager or Section Head adds ${waits === 1 ? 'it' : 'them'} later.` : ''}${byPage.length ? ` TDS by page: ${byPage.join(' ')}` : ''}${drafts.length === done.size ? ' Next: close this window, do Cutting & Drums on each line, then Release.' : ''}`);
    if (failed.length) setError(`The cables were saved, but not every TDS. Upload it on the cable's line, or in Combined technical offer. ${failed.join(' ')}`);
    onAdded(technical);
  }, 'The cables were not added.');

  return (
    <div className="space-y-3 text-[12px]" data-testid="quotation-cable-upload">
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-2 rounded-panel border border-dashed border-line-strong p-3" data-testid="quotation-cable-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); if (!busy) readFiles(Array.from(e.dataTransfer.files)); }}>
          <p className="font-semibold text-ink">BOM and TDS files from C2</p>
          <p className="text-slate-600">Drop them here all together: the BOM Excel files C2 made (not the import template). Name each TDS by its material number, or add one PDF with the TDS of all cables. Next you check the cables and give each its length.</p>
          <label className="eq-btn2 inline-flex cursor-pointer items-center gap-1">
            <Upload className="h-3.5 w-3.5" aria-hidden /> Choose files
            <input ref={input} type="file" multiple accept=".xlsx,.xlsm,.xls,.pdf" className="sr-only" aria-label="BOM and TDS files" disabled={busy !== null} onChange={(e) => readFiles(Array.from(e.target.files ?? []))} />
          </label>
        </div>
        <div className="space-y-2 rounded-panel border border-line p-3">
          <label className="block font-semibold text-ink" htmlFor="cable-numbers">Cables already in the master</label>
          <textarea id="cable-numbers" className="eq-input w-full" rows={2} placeholder="Paste the material numbers" value={numbers} disabled={busy !== null} onChange={(e) => setNumbers(e.target.value)} data-testid="quotation-cable-numbers" />
          <button type="button" className="eq-btn2" disabled={busy !== null || !numbers.trim()} onClick={find} data-testid="quotation-cable-find">Find</button>
        </div>
      </div>
      {busy && <p className="text-slate-600" role="status">{busy}</p>}
      {error && <p className="border border-red-200 bg-red-50 px-3 py-2 text-red-700" role="alert" data-testid="quotation-cable-error">{error}</p>}
      {notice && <p className="border border-line bg-brand-surface px-3 py-2 text-brand-500" role="status" data-testid="quotation-cable-notice">{notice}</p>}
      {bare.length > 0 && drafts.some((d) => !(d.cable.onLines ?? []).length) && (
        <div className="rounded-field bg-near-tint px-3 py-2 text-near" role="status" data-testid="quotation-cable-unnumbered">
          <p className="font-semibold">{bare.length === 1 ? 'One line has' : `${bare.length} lines have`} no material number, so no file can update {bare.length === 1 ? 'it' : 'them'}</p>
          <ul className="m-0 list-disc pl-5">{bare.map((l) => <li key={l.lineNumber}>Line {l.lineNumber}: {l.description}</li>)}</ul>
          <p>A cable added here becomes a new line. If it is for one of these lines, remove that line after saving, or the release stops on it.</p>
        </div>
      )}
      {unused.length > 0 && (
        <div className="border border-line px-3 py-2" data-testid="quotation-cable-unused">
          {/* A PDF may still be used: a combined TDS is split by its pages when the cables are added. */}
          <p className="font-semibold text-ink">{unused.every((u) => pdfs.some((f) => f.name === u.fileName)) ? 'PDF not matched by its name' : 'Not used'} ({unused.length})</p>
          <ul className="m-0 list-disc pl-5">{unused.map((u) => <li key={u.fileName}><span className="font-semibold">{u.fileName}</span>: {u.reason}</li>)}</ul>
        </div>
      )}
      {drafts.length > 0 && (
        <>
          <div className="overflow-x-auto border border-line">
            <table className="eq-table text-[12px]" data-testid="quotation-cable-review">
              <thead><tr><th className="w-8"><span className="sr-only">Add</span></th><th>Cable</th><th>{items.length > 0 ? `${fromSales ? 'Sales' : 'List'} item and TDS` : 'TDS'}</th><th>Length and tolerance</th></tr></thead>
              <tbody>
                {drafts.map((d) => {
                  const no = d.cable.materialNumber;
                  const need = stillNeeded(d);
                  const label = d.cable.waiting && d.cable.state === 'IN_MASTER' ? { text: 'Waiting for approval', tone: 'info' as const } : STATE_LABEL[d.cable.state];
                  const shown = open.has(no);
                  return (
                    <React.Fragment key={no}>
                      <tr data-testid={`cable-review-${no}`}>
                        <td><input type="checkbox" checked={d.include} onChange={(e) => change({ ...d, include: e.target.checked })} aria-label={`Add ${no}`} /></td>
                        <td>
                          <div className="flex flex-wrap items-center gap-2">
                            <button type="button" className="inline-flex items-center gap-1 font-semibold text-brand-500" aria-expanded={shown} onClick={() => setOpen((was) => { const next = new Set(was); if (!next.delete(no)) next.add(no); return next; })} data-testid={`cable-review-toggle-${no}`}>
                              {shown ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />} {no}
                            </button>
                            <Badge tone={label.tone}>{label.text}</Badge>
                          </div>
                          <div>{d.description || '—'}</div>
                          <div className="text-slate-500">{plural(d.lines.length, 'material')}{d.lines.some((l) => l.isNew) ? ` (${d.lines.filter((l) => l.isNew).length} new)` : ''}{d.weight ? ` · ${d.weight} kg/km` : ''}{d.cable.fileName ? ` · ${d.cable.fileName}` : ''}</div>
                          <div className={`font-semibold ${need.length ? 'text-accent-700' : 'text-green-700'}`} data-testid={`cable-review-need-${no}`}>{need.length ? need.join('. ') : 'Ready'}</div>
                        </td>
                        <td className="w-[220px]">
                          <div className="space-y-1">
                            {items.length > 0 && (
                              <select className="eq-input h-8 w-[200px] py-0 text-[12px]" value={d.itemId} aria-label={`${fromSales ? 'Sales' : 'List'} item of ${no}`} onChange={(e) => change(withItem(d, e.target.value, items))}>
                                <option value="">No item</option>
                                {items.filter((i) => i.id === d.itemId || !takenItems.has(i.id)).map((i) => <option key={i.id} value={i.id}>{i.itemNo}. {i.text}</option>)}
                              </select>
                            )}
                            {pdfs.length > 0 ? (
                              <select className="eq-input h-8 w-[200px] py-0 text-[12px]" value={d.tdsFileName} aria-label={`TDS of ${no}`} onChange={(e) => change({ ...d, tdsFileName: e.target.value })}>
                                <option value="">No TDS</option>
                                {pdfs.filter((f) => f.name === d.tdsFileName || !takenPdfs.has(f.name)).map((f) => <option key={f.name}>{f.name}</option>)}
                              </select>
                            ) : <div className="text-slate-500">No TDS</div>}
                          </div>
                        </td>
                        <td className="w-[150px]">
                          <div className="space-y-1">
                            <span className="flex items-center gap-1"><input className="eq-input h-8 w-24 py-0 text-right text-[12px]" inputMode="decimal" value={d.length} aria-label={`Length of ${no}`} onChange={(e) => change({ ...d, length: e.target.value })} /> m</span>
                            <span className="flex items-center gap-1"><input className="eq-input h-8 w-24 py-0 text-right text-[12px]" inputMode="decimal" value={d.tolerance} aria-label={`Tolerance of ${no}`} onChange={(e) => change({ ...d, tolerance: e.target.value })} /> ± %</span>
                          </div>
                        </td>
                      </tr>
                      {(d.cable.onLines ?? []).length > 0 && <tr><td /><td colSpan={3}><CableOnLineChoice d={d} onChange={change} /></td></tr>}
                      {shown && <tr><td colSpan={4} className="p-0"><CableReviewBom d={d} onChange={change} /></td></tr>}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          {ready.length === 0 && chosen.length > 0 && <p className="m-0 font-semibold text-ink" data-testid="quotation-cable-next">Next: give each cable what it still needs (its length), then press Add.</p>}
          <div className="flex flex-wrap items-center gap-3 max-sm:sticky max-sm:-bottom-5 max-sm:z-10 max-sm:bg-white max-sm:py-2.5">
            <button type="button" className="eq-btn" disabled={busy !== null || ready.length === 0} onClick={add} data-testid="quotation-cable-add">{updates === 0 ? `Add ${plural(ready.length, 'ready cable')}` : [ready.length > updates ? `Add ${plural(ready.length - updates, 'ready cable')}` : '', `${ready.length > updates ? 'update' : 'Update'} ${plural(updates, 'line')}`].filter(Boolean).join(' and ')}</button>
            {chosen.length > ready.length && <span className="text-slate-600">{plural(chosen.length - ready.length, 'cable')} still {chosen.length - ready.length === 1 ? 'needs' : 'need'} something. {chosen.length - ready.length === 1 ? 'It stays' : 'They stay'} in the list.</span>}
          </div>
        </>
      )}
    </div>
  );
};
