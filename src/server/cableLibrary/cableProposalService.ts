/**
 * Proposals for the items of an item list attached to a quotation, by Sales or by the Technical Office (R13-9, rule 2).
 *
 * When Sales attaches an Excel, CSV or text-PDF item list to a quotation, a job reads the items and stores, for each, up to three cable
 * candidates from the one matcher: the exact material number (100%), the parameter score and the text similarity as separate figures, and
 * what matched, differs and is unknown. The job is idempotent per attachment (running it again changes nothing unless a rematch finds
 * different candidates). NOTHING is bound by the job: a line is added only when the engineer presses Use this, and the server then looks
 * the cable up with the quotation's rules and works the match out again. A cable that is on a line already updates that line, or is added as a
 * line of its own, as the engineer chooses (quotationLineUpdate): it is never doubled in silence.
 */
import { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { getPrisma } from '../db';
import { readStoredFile } from '../fileStorage';
import { addTechnicalOfficeLineTo, assertWritable, loadWritableInquiry, recordTechnicalActivity, requireEngineer, getTechnicalOfficeQuotation } from '../quotationFlowTechnicalRepository';
import { acceptableAsExactMaterialNumber, proposeCableCandidates, type CableCandidateView } from '../../domain/cableLibrary/cableCandidates';
import { cleanCableParams, describeCableParams, readCableParameters, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { lengthMetersOf, normaliseUom, type IntakeLineInput } from '../../domain/rfqIntakeAgent';
import { aiCableParseEnabled, aiParseDescription } from './cableAiParse';
import { readItemListLines } from './cableDocumentReader';
import { assertCanUseCableLibrary } from './cableLibraryAccess';
import { clearCableLibraryCache, loadCableLibrary, loadCableLibraryCached } from './cableLibraryRepository';
import { recomputeCableMatch } from './matchRecompute';
import { chosenLine, lineOfCableView, linesOfCables, readLineChoice, updateLineInTx, updatedLineWords, type LineChoice, type LineOfCable, type LineOfCableView } from './quotationLineUpdate';
import { alreadyOnLineMessage } from '../../domain/cableLibrary/cableUploadReview';
import { quotationLibraryContext } from './technicalQuotationCableService';

const LIST_EXTENSIONS = ['xlsx', 'xlsm', 'xls', 'csv', 'txt', 'pdf'];
const MAX_ITEMS = 500;

export const isItemListFile = (fileName: string) => LIST_EXTENSIONS.includes(String(fileName).toLowerCase().split('.').pop() || '');

function db() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

/** Jobs started by an upload that have not finished (a test waits for them). */
export const pendingProposalJobs = new Set<Promise<unknown>>();

/**
 * After a Sales upload, or when an ordinary customer's request reaches Sales (their file names no department): read the item list in the
 * background. A failure is logged and never blocks the upload or the request.
 */
export function scheduleItemListProposals(inquiryId: string, attachmentId: string, fileName: string, uploaderDepartment: string | null | undefined, actor: RequestActor): void {
  if ((uploaderDepartment && uploaderDepartment !== 'SALES') || !isItemListFile(fileName)) return;
  const job = proposeForAttachment(inquiryId, attachmentId, actor, { sharedLibraryRead: true }).catch((err) => {
    console.error('[cableProposals] the item list could not be read', err instanceof Error ? err.message : err);
  });
  pendingProposalJobs.add(job);
  void job.finally(() => pendingProposalJobs.delete(job));
}

const signature = (candidates: ReadonlyArray<{ source: string; id: string }>) => candidates.map((c) => `${c.source}:${c.id}`).join('|');
const label = (c: CableCandidateView | undefined) => (c ? c.materialNumber ?? c.reference ?? c.id : 'nothing');

export interface ProposalRunResult {
  items: number;
  created: number;
  changed: number;
  unchanged: number;
  warnings: string[];
}

/**
 * Reads one attached item list and stores the proposals. Idempotent: a second run with the same list and library changes nothing; with
 * `refresh` (after a new cable entered the library) an item whose candidates changed is updated and marked changed. A bound item is not touched.
 */
export async function proposeForAttachment(inquiryId: string, attachmentId: string, actor: RequestActor, opts: { refresh?: boolean; sharedLibraryRead?: boolean } = {}): Promise<ProposalRunResult> {
  const prisma = db();
  const attachment = await prisma.commercialInquiryAttachment.findFirst({ where: { id: attachmentId, inquiryId }, select: { id: true, fileName: true, storedFileId: true, content: true } });
  if (!attachment) throw issue('NOT_FOUND', 'That file is not on this quotation.');
  if (!isItemListFile(attachment.fileName)) throw issue('VALIDATION_FAILED', `${attachment.fileName} is not an item list (Excel, CSV, PDF or text).`);
  const warnings: string[] = [];
  const bytes = attachment.storedFileId ? (await readStoredFile(actor, attachment.storedFileId)).content : attachment.content ? Buffer.from(attachment.content) : Buffer.alloc(0);
  const read = await readItemListLines({ name: attachment.fileName, bytes }, warnings);
  // More items than the limit are cut, and that is said (never silently).
  if (read.length > MAX_ITEMS) warnings.push(`${attachment.fileName}: the list has ${read.length} items; only the first ${MAX_ITEMS} were read. Split the list to read the rest.`);
  const items = read.slice(0, MAX_ITEMS);
  const existing = new Map((await prisma.cableItemProposal.findMany({ where: { attachmentId } })).map((p) => [p.itemNo, p]));
  const result: ProposalRunResult = { items: items.length, created: 0, changed: 0, unchanged: 0, warnings };
  if (items.length === 0) return result;
  // A rerun with nothing new to say reads no library at all.
  if (!opts.refresh && items.every((_, i) => existing.has(i + 1))) {
    result.unchanged = items.length;
    return result;
  }
  const ctx = await quotationLibraryContext(inquiryId, { approvedCableMasterOnly: true });
  // The background jobs that read many lists in a row share one short-lived read of the library (the rematch after an import clears it
  // first). What a person asks for (Read this list, Rematch) always reads the library afresh.
  const library = opts.sharedLibraryRead ? await loadCableLibraryCached(ctx) : await loadCableLibrary(ctx);
  for (const [i, item] of items.entries()) {
    const itemNo = i + 1;
    const prior = existing.get(itemNo);
    if (prior && (!opts.refresh || prior.status === 'BOUND')) {
      result.unchanged += 1;
      continue;
    }
    const proposal = await proposeOne(item, library);
    const candidates = proposal.candidates as unknown as Prisma.InputJsonValue;
    if (!prior) {
      // Two runs at once (the upload's job and the engineer's Read this list) must not fail on each other: the second finds the row there.
      const made = await prisma.cableItemProposal.createMany({
        data: [{
          inquiryId, attachmentId, itemNo, sourceRef: item.source ?? null, itemText: item.text.slice(0, 500), materialNumber: item.materialNumber?.trim() || null,
          quantity: item.quantity ?? null, uom: normaliseUom(item.uom), params: proposal.params as Prisma.InputJsonValue, candidates,
        }],
        skipDuplicates: true,
      });
      result[made.count ? 'created' : 'unchanged'] += 1;
      continue;
    }
    const before = (prior.candidates as unknown as CableCandidateView[]) ?? [];
    const differs = signature(before) !== signature(proposal.candidates);
    await prisma.cableItemProposal.update({
      where: { id: prior.id },
      data: { candidates, params: proposal.params as Prisma.InputJsonValue, ...(differs ? { changedAt: new Date(), changeNote: `The proposals changed after the library changed: the first was ${label(before[0])}, now ${label(proposal.candidates[0])}.` } : {}) },
    });
    result[differs ? 'changed' : 'unchanged'] += 1;
  }
  return result;
}

async function proposeOne(item: IntakeLineInput, library: Awaited<ReturnType<typeof loadCableLibrary>>) {
  const base = proposeCableCandidates({ text: item.text, materialNumber: item.materialNumber }, library);
  // The AI step (off unless switched on) is asked only about an item the text parser could not read; its answer is more parameters for the
  // same matcher (the text parser's own readings win), never a choice.
  if (aiCableParseEnabled() && !(base.params.cores && base.params.sizeMm2)) {
    const ai = await aiParseDescription(item.text);
    if (ai) return proposeCableCandidates({ text: item.text, materialNumber: item.materialNumber }, library, { params: cleanCableParams({ ...ai, ...readCableParameters(item.text) }) });
  }
  return base;
}

export interface ItemProposalView {
  id: string;
  attachmentId: string;
  itemNo: number;
  sourceRef: string | null;
  text: string;
  materialNumber: string | null;
  quantity: number | null;
  uom: string | null;
  status: string;
  boundLineId: string | null;
  changedAt: string | null;
  changeNote: string | null;
  candidates: CableCandidateView[];
}

export interface ItemListView {
  id: string;
  fileName: string;
  items: number;
  /** Who put the list on the quotation: Sales or the customer, or the Technical Office or Costing. */
  addedBy: 'SALES' | 'TECHNICAL_OFFICE' | 'COSTING' | 'ADMIN' | 'CUSTOMER';
}

/** `onLines`: the lines that have a proposed cable already, by material number. */
export async function listItemProposals(inquiryId: string, actor: RequestActor): Promise<{ proposals: ItemProposalView[]; itemLists: ItemListView[]; onLines: Record<string, LineOfCableView[]> }> {
  assertCanUseCableLibrary(actor);
  const prisma = db();
  const ctx = await quotationLibraryContext(inquiryId);
  const [rows, files] = await Promise.all([
    prisma.cableItemProposal.findMany({ where: { inquiryId: ctx.inquiryId }, orderBy: [{ attachmentId: 'asc' }, { itemNo: 'asc' }] }),
    prisma.commercialInquiryAttachment.findMany({ where: { inquiryId: ctx.inquiryId }, select: { id: true, fileName: true, uploadedByDepartment: true }, orderBy: { createdAt: 'asc' } }),
  ]);
  const proposed = rows.filter((r) => r.status === 'OPEN').flatMap((r) => ((r.candidates as unknown as CableCandidateView[]) ?? []).flatMap((c) => (c.source === 'CABLE_MASTER' && c.materialNumber ? [c.materialNumber] : [])));
  const onLines: Record<string, LineOfCableView[]> = {};
  for (const l of await linesOfCables(prisma, ctx.inquiryId, proposed)) (onLines[l.materialNumber] ??= []).push(lineOfCableView(l));
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(r.attachmentId, (counts.get(r.attachmentId) ?? 0) + 1);
  return {
    onLines,
    proposals: rows.map((r) => ({
      id: r.id, attachmentId: r.attachmentId, itemNo: r.itemNo, sourceRef: r.sourceRef, text: r.itemText, materialNumber: r.materialNumber, quantity: r.quantity, uom: r.uom, status: r.status,
      boundLineId: r.boundLineId, changedAt: r.changedAt ? r.changedAt.toISOString() : null, changeNote: r.changeNote, candidates: (r.candidates as unknown as CableCandidateView[]) ?? [],
    })),
    itemLists: files.filter((f) => isItemListFile(f.fileName)).map((f) => ({ id: f.id, fileName: f.fileName, items: counts.get(f.id) ?? 0, addedBy: (f.uploadedByDepartment as ItemListView['addedBy'] | null) ?? 'CUSTOMER' })),
  };
}

/** The engineer reads one attached item list now (a list attached before this step, or one the job could not read). */
export async function readItemListNow(inquiryId: string, attachmentId: string, actor: RequestActor) {
  // Follows the engineer rule of the other item list actions.
  requireEngineer(actor);
  await loadWritableInquiry(inquiryId, actor);
  const ctx = await quotationLibraryContext(inquiryId);
  return { ...(await proposeForAttachment(ctx.inquiryId, attachmentId, actor)), ...(await listItemProposals(ctx.inquiryId, actor)) };
}

/** Rematch all item lists of one quotation (the engineer's button): open items are worked out again and the ones that changed are marked. */
export async function refreshItemProposals(inquiryId: string, actor: RequestActor) {
  requireEngineer(actor);
  await loadWritableInquiry(inquiryId, actor);
  const ctx = await quotationLibraryContext(inquiryId);
  const lists = await db().cableItemProposal.findMany({ where: { inquiryId: ctx.inquiryId }, select: { attachmentId: true }, distinct: ['attachmentId'] });
  let changed = 0;
  for (const l of lists) changed += (await proposeForAttachment(ctx.inquiryId, l.attachmentId, actor, { refresh: true })).changed;
  return { changed, ...(await listItemProposals(ctx.inquiryId, actor)) };
}

/** After an approved import added cables: every quotation with open proposals is rematched; what changed is marked. */
export async function afterCableImportApproved(actor: RequestActor, opts: { inquiryIds?: readonly string[] } = {}): Promise<{ quotations: number; changed: number }> {
  const prisma = db();
  clearCableLibraryCache();
  const open = await prisma.cableItemProposal.findMany({ where: { status: 'OPEN', ...(opts.inquiryIds ? { inquiryId: { in: [...opts.inquiryIds] } } : {}), inquiry: { isCurrent: true, status: { not: 'CANCELLED' } } }, select: { inquiryId: true, attachmentId: true }, distinct: ['inquiryId', 'attachmentId'] });
  let changed = 0;
  for (const o of open) {
    try {
      changed += (await proposeForAttachment(o.inquiryId, o.attachmentId, actor, { refresh: true, sharedLibraryRead: true })).changed;
    } catch (err) {
      console.error('[cableProposals] rematch after import failed', err instanceof Error ? err.message : err);
    }
  }
  return { quotations: new Set(open.map((o) => o.inquiryId)).size, changed };
}

/**
 * The rematch after an approved import runs after the approval has answered, never inside it: the approver does not wait for every open
 * item list of the company to be read again. A failure is logged and never undoes the approval. (A test waits on `pendingProposalJobs`.)
 */
export function scheduleRematchAfterImport(actor: RequestActor, opts: { inquiryIds?: readonly string[] } = {}): void {
  clearCableLibraryCache();
  const job = new Promise<void>((resolve) => setImmediate(resolve))
    .then(() => afterCableImportApproved(actor, opts))
    .then(() => undefined)
    .catch((err) => {
      console.error('[cableProposals] the rematch after an import failed', err instanceof Error ? err.message : err);
    });
  pendingProposalJobs.add(job);
  void job.finally(() => pendingProposalJobs.delete(job));
}

/* ----------------------------------------------------------------- binding */

/** The request body as the browser sends it: only source, id and the length are read; anything else (a percent, an outcome) is ignored. */
interface BindBody {
  source?: unknown;
  id?: unknown;
  lengthMeters?: unknown;
  [ignored: string]: unknown;
}

/** The line is added by the same path as "Add cable": a Cable Master cable becomes a Cable Master line; another source gives its specs to a custom line. */
async function addBoundLine(inquiry: { id: string; customerMasterId: string | null }, item: { itemText: string; params: CableParams }, chosen: Awaited<ReturnType<typeof recomputeCableMatch>>, lengthMeters: number, actor: RequestActor) {
  if (chosen.cable.source === 'CABLE_MASTER' && chosen.cable.materialNumber) {
    return addTechnicalOfficeLineTo(inquiry, { materialNumber: chosen.cable.materialNumber, requestedLengthMeters: lengthMeters }, actor);
  }
  const params = cleanCableParams(chosen.cable.params);
  return addTechnicalOfficeLineTo(
    inquiry,
    {
      custom: true,
      description: item.itemText || describeCableParams(params),
      requestedLengthMeters: lengthMeters,
      source: 'PARAMETERS',
      notes: `Specs from ${String(chosen.cable.reference ?? '')}`.trim(),
      spec: params,
      specOrigin: 'MATCH',
      matchedFrom: { source: chosen.cable.source, id: chosen.cable.id, reference: chosen.cable.reference ?? null, matchPercent: chosen.view.matchPercent },
    },
    actor
  );
}

function lengthOf(row: { quantity: number | null; uom: string | null; itemNo: number }, body: BindBody): number {
  const typed = Number(body.lengthMeters);
  if (typed > 0) return typed;
  // A quantity with no unit is not read as kilometres (or metres): the length is typed, never guessed.
  const stated = row.quantity ? lengthMetersOf(row.quantity, row.uom) : null;
  if (stated) return stated;
  throw issue('VALIDATION_FAILED', row.quantity && row.quantity > 0
    ? `Enter the length in metres for item ${row.itemNo}: the list gives the number ${row.quantity} but no unit (km or m).`
    : `Enter the length in metres for item ${row.itemNo}: the list does not state it.`);
}

/** "Use this" on one proposed cable of one item. Only the engineer holding the quotation; the server works the match out again. */
export async function bindItemProposal(inquiryId: string, proposalId: string, body: BindBody, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const prisma = db();
  const row = await prisma.cableItemProposal.findFirst({ where: { id: proposalId, inquiryId: inquiry.id } });
  if (!row) throw issue('NOT_FOUND', 'That item is not on this quotation.');
  if (row.status !== 'OPEN') throw issue('INVALID_STATE', `Item ${row.itemNo} already has its cable.`);
  const length = lengthOf(row, body);
  const ctx = await quotationLibraryContext(inquiry.id, { approvedCableMasterOnly: true });
  const chosen = await recomputeCableMatch({ source: body.source, id: body.id }, { text: row.itemText, materialNumber: row.materialNumber }, ctx, row.params as CableParams);
  const onLine = chosen.cable.source === 'CABLE_MASTER' ? chosen.cable.materialNumber : null;
  if (onLine) {
    const line = chosenLine(onLine, readLineChoice(body), await linesOfCables(prisma, inquiry.id, [onLine]));
    if (line) {
      await updateLineFromItem(inquiry.id, row, line, readLineChoice(body), length, actor);
      return { technical: await getTechnicalOfficeQuotation(inquiry.id, actor), ...(await listItemProposals(inquiry.id, actor)) };
    }
  }
  // The item is claimed first, so two clicks (or two engineers) cannot add two lines.
  const claimed = await prisma.cableItemProposal.updateMany({ where: { id: row.id, status: 'OPEN' }, data: { status: 'BOUND', boundByUserId: actor.id ?? null, boundAt: new Date() } });
  if (claimed.count !== 1) throw issue('INVALID_STATE', `Item ${row.itemNo} was just given its cable.`);
  try {
    const line = await addBoundLine(inquiry, { itemText: row.itemText, params: row.params as CableParams }, chosen, length, actor);
    await prisma.cableItemProposal.update({ where: { id: row.id }, data: { boundLineId: line.id } });
    await recordTechnicalActivity(inquiry.id, actor, 'CABLE_MATCHED', `Item ${row.itemNo} of the item list: cable ${chosen.cable.materialNumber ?? chosen.cable.reference ?? chosen.cable.id} used (${chosen.view.matchPercent}% match).`);
  } catch (err) {
    await prisma.cableItemProposal.update({ where: { id: row.id }, data: { status: 'OPEN', boundByUserId: null, boundAt: null } });
    throw err;
  }
  return { technical: await getTechnicalOfficeQuotation(inquiry.id, actor), ...(await listItemProposals(inquiry.id, actor)) };
}

/** The item gives its length to the line that has its cable; the line keeps everything else. The item and the line together, or neither. */
async function updateLineFromItem(inquiryId: string, item: { id: string; itemNo: number }, seen: LineOfCable, choice: LineChoice, lengthMeters: number, actor: RequestActor) {
  const updated = await db().$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "CommercialInquiry" WHERE id = ${inquiryId} FOR UPDATE`;
    assertWritable(await tx.commercialInquiry.findUniqueOrThrow({ where: { id: inquiryId }, select: { id: true, isCurrent: true, status: true, commercialMetadata: true } }), actor);
    const line = chosenLine(seen.materialNumber, choice, await linesOfCables(tx, inquiryId, [seen.materialNumber]))!;
    const claimed = await tx.cableItemProposal.updateMany({ where: { id: item.id, status: 'OPEN' }, data: { status: 'BOUND', boundByUserId: actor.id ?? null, boundAt: new Date(), boundLineId: line.lineId } });
    if (claimed.count !== 1) throw issue('INVALID_STATE', `Item ${item.itemNo} was just given its cable.`);
    return updateLineInTx(tx, line, { lengthMeters });
  });
  await recordTechnicalActivity(inquiryId, actor, 'LINE_CHANGED', updatedLineWords(updated, `item ${item.itemNo} of the item list`));
}

export interface AcceptExactResult {
  accepted: number;
  skipped: Array<{ itemNo: number; reason: string }>;
}

/**
 * The one explicit button: every open item whose text or Material No. names a material number of the library and states nothing against it.
 * The server decides which items those are from the library and the item, not from the candidates it stored earlier.
 */
export async function acceptExactItemProposals(inquiryId: string, actor: RequestActor) {
  requireEngineer(actor);
  const inquiry = await loadWritableInquiry(inquiryId, actor);
  const prisma = db();
  const rows = await prisma.cableItemProposal.findMany({ where: { inquiryId: inquiry.id, status: 'OPEN' }, orderBy: [{ attachmentId: 'asc' }, { itemNo: 'asc' }] });
  const ctx = await quotationLibraryContext(inquiry.id, { approvedCableMasterOnly: true });
  const result: AcceptExactResult = { accepted: 0, skipped: [] };
  // The cables that are on a line before the button: it never doubles those, the engineer chooses on the item. Two items of the list that
  // name the same cable are two lines, as the list has them.
  const having = new Map<string, number[]>();
  for (const l of await prisma.commercialInquiryLine.findMany({ where: { inquiryId: inquiry.id, materialNumber: { not: null } }, select: { materialNumber: true, lineNumber: true }, orderBy: { lineNumber: 'asc' } })) having.set(l.materialNumber!, [...(having.get(l.materialNumber!) ?? []), l.lineNumber]);
  for (const row of rows) {
    const stored = ((row.candidates as unknown as CableCandidateView[]) ?? [])[0];
    if (!stored || !stored.exactMaterialNumber) continue;
    try {
      const chosen = await recomputeCableMatch({ source: stored.source, id: stored.id }, { text: row.itemText, materialNumber: row.materialNumber }, ctx, row.params as CableParams);
      if (!acceptableAsExactMaterialNumber(chosen.view)) {
        result.skipped.push({ itemNo: row.itemNo, reason: 'The material number is named but the description states something else for the core.' });
        continue;
      }
      const onLines = having.get(chosen.cable.materialNumber ?? '');
      if (onLines) {
        result.skipped.push({ itemNo: row.itemNo, reason: alreadyOnLineMessage(chosen.cable.materialNumber!, onLines) });
        continue;
      }
      const length = lengthOf(row, {});
      const claimed = await prisma.cableItemProposal.updateMany({ where: { id: row.id, status: 'OPEN' }, data: { status: 'BOUND', boundByUserId: actor.id ?? null, boundAt: new Date() } });
      if (claimed.count !== 1) continue;
      try {
        const line = await addBoundLine(inquiry, { itemText: row.itemText, params: row.params as CableParams }, chosen, length, actor);
        await prisma.cableItemProposal.update({ where: { id: row.id }, data: { boundLineId: line.id } });
        result.accepted += 1;
      } catch (err) {
        await prisma.cableItemProposal.update({ where: { id: row.id }, data: { status: 'OPEN', boundByUserId: null, boundAt: null } });
        throw err;
      }
    } catch (err) {
      result.skipped.push({ itemNo: row.itemNo, reason: err instanceof Error ? err.message : 'It could not be added.' });
    }
  }
  if (result.accepted) await recordTechnicalActivity(inquiry.id, actor, 'CABLE_MATCHED', `${result.accepted} item${result.accepted === 1 ? '' : 's'} of the item list took the cable named by their material number.`);
  return { ...result, technical: await getTechnicalOfficeQuotation(inquiry.id, actor), ...(await listItemProposals(inquiry.id, actor)) };
}
