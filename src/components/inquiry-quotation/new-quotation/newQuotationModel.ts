/**
 * New Quotation (Sales): the form state, its rules and the create steps, with no React and no network.
 * The screen (RfqIntakeWorkspace) and its data hook (useNewQuotation) use these; tests call them directly.
 */
import type { CommercialInquiryDto } from '../../../services/commercialInquiryApiService';
import {
  flowErrorMessage,
  type FlowActionInput,
  type MarketRegion,
  type QuotationPriority,
} from '../../../services/quotationFlowApiService';
import { acceptableAsExactMaterialNumber } from '../../../domain/cableLibrary/cableCandidates';
import type { IntakeCommitLine, IntakeCustomerOption, IntakeProposalDto } from '../../../services/rfqIntakeApiService';
import { CATALOG_LINE_SOURCE } from '../../../domain/rfqIntakeAgent';
import { regionAfterCustomerPick, regionChosenBySales, type QuotationRegionState } from '../../../domain/customerRegion';

/** What the New Quotation buttons do after the quotation is created. */
export type IntakeSubmitMode = 'draft' | 'technical_office' | 'costing';

export interface LineChoice {
  use: boolean;
  quantity: string;
  uom: 'KM' | 'M';
  materialNumber: string | null;
  requestDesign: boolean;
}

/* ------------------------------------------------------------------ form details */

export interface NewQuotationDetails {
  customer: IntakeCustomerOption | null;
  contact: string;
  enquiryRef: string;
  neededBy: string;
  project: string;
  notes: string;
  region: QuotationRegionState;
  priority: QuotationPriority;
}

export const EMPTY_DETAILS: NewQuotationDetails = {
  customer: null,
  contact: '',
  enquiryRef: '',
  neededBy: '',
  project: '',
  notes: '',
  region: { region: '', source: 'none' },
  priority: 'NORMAL',
};

export type DetailsTextField = 'contact' | 'enquiryRef' | 'neededBy' | 'project' | 'notes';

export type DetailsAction =
  | { type: 'pickCustomer'; customer: IntakeCustomerOption }
  | { type: 'clearCustomer' }
  | { type: 'setText'; field: DetailsTextField; value: string }
  | { type: 'setRegion'; region: MarketRegion | '' }
  | { type: 'setPriority'; priority: QuotationPriority };

/** The customer's primary contact, else the first one listed. */
export function defaultContactName(customer: IntakeCustomerOption): string {
  return customer.contacts.find((p) => p.isPrimary)?.name || customer.contacts[0]?.name || '';
}

/**
 * Picking a customer fills the contact and proposes the customer's region (unless Sales already chose a
 * region by hand). Clearing the customer drops a region that came from that customer.
 */
export function detailsReducer(state: NewQuotationDetails, action: DetailsAction): NewQuotationDetails {
  switch (action.type) {
    case 'pickCustomer':
      return {
        ...state,
        customer: action.customer,
        contact: defaultContactName(action.customer),
        region: regionAfterCustomerPick(state.region, action.customer.defaultMarketRegion ?? null),
      };
    case 'clearCustomer':
      return {
        ...state,
        customer: null,
        contact: '',
        region: state.region.source === 'customer' ? { region: '', source: 'none' } : state.region,
      };
    case 'setText':
      return { ...state, [action.field]: action.value };
    case 'setRegion':
      return { ...state, region: regionChosenBySales(action.region) };
    case 'setPriority':
      return { ...state, priority: action.priority };
    default:
      return state;
  }
}

/** Today's date as yyyy-mm-dd in the browser's time zone (the date input's format). */
export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** A plain warning under Needed by when the date has already passed; null otherwise. */
export function neededByWarning(neededBy: string, today: string = todayIso()): string | null {
  return neededBy && neededBy < today ? 'This date has already passed.' : null;
}

/* ------------------------------------------------------------------ lines and readiness */

/**
 * The starting choice for each line the agent proposes: nothing is chosen. A line is used, a cable is bound and a design is requested only
 * when Sales presses a button (R13-9: "Use this", or the one button that accepts every exact material-number match). Quantities the file
 * states are filled in, never guessed.
 */
export function initialChoices(proposals: IntakeProposalDto[]): Record<number, LineChoice> {
  const next: Record<number, LineChoice> = {};
  for (const p of proposals) {
    next[p.lineNo] = {
      use: false,
      quantity: p.quantity != null ? String(p.quantity) : '',
      uom: p.uom === 'M' ? 'M' : 'KM',
      materialNumber: null,
      requestDesign: false,
    };
  }
  return next;
}

/** The lines whose file names a material number of the library and states nothing against it: what the one "Accept all exact material-number matches" button takes. */
export function exactMaterialNumberLines(proposals: readonly IntakeProposalDto[]): IntakeProposalDto[] {
  return proposals.filter((p) => !isCatalogLine(p) && p.candidates[0] && acceptableAsExactMaterialNumber(p.candidates[0]));
}

/** The choices after that button: each such line is used with its named cable. Other lines, and every non-exact candidate, are left as they were. */
export function acceptExactMaterialNumbers(proposals: readonly IntakeProposalDto[], choices: Record<number, LineChoice>): Record<number, LineChoice> {
  const next = { ...choices };
  for (const p of exactMaterialNumberLines(proposals)) next[p.lineNo] = { ...next[p.lineNo], use: true, materialNumber: p.candidates[0].materialNumber, requestDesign: false };
  return next;
}

export function chosenProposals(proposals: IntakeProposalDto[], choices: Record<number, LineChoice>): IntakeProposalDto[] {
  return proposals.filter((p) => choices[p.lineNo]?.use);
}

export function hasConfirmedQuantity(choice: LineChoice | undefined): boolean {
  return Number(choice?.quantity) > 0;
}

export interface ReadinessCheck {
  ok: boolean;
  text: string;
  /** A warning: shown in the panel, never blocks saving. */
  warning?: boolean;
}

/**
 * The Cable Master number a chosen line is saved with, or null when it is saved as free text or a design request.
 * The commit route uses the same rule: a line with a chosen material number becomes a catalog line (after the server checks the cable).
 */
export function committedCableCode(_p: Pick<IntakeProposalDto, 'outcome'>, choice: LineChoice | undefined): string | null {
  // A line that asks for a design carries no cable.
  if (choice?.requestDesign) return null;
  const code = choice?.materialNumber?.trim();
  return code || null;
}

/** Cable Master numbers that two or more chosen lines point at, in the order they first appear. */
export function duplicateCableCodes(chosen: IntakeProposalDto[], choices: Record<number, LineChoice>): string[] {
  const seen = new Map<string, number>();
  for (const p of chosen) {
    const code = committedCableCode(p, choices[p.lineNo]);
    if (code) seen.set(code, (seen.get(code) ?? 0) + 1);
  }
  return [...seen].filter(([, n]) => n > 1).map(([code]) => code);
}

/**
 * What Sales must fill in: the customer, the date, and the request itself: at least one file (or pasted text), or a cable line.
 * Sales need not choose a cable; the Technical Office reads the file and adds the cables.
 */
export function readinessChecks(
  details: Pick<NewQuotationDetails, 'customer' | 'neededBy'>,
  chosen: IntakeProposalDto[],
  choices: Record<number, LineChoice>,
  attachmentCount = 0
): ReadinessCheck[] {
  const missingQty = chosen.filter((p) => !hasConfirmedQuantity(choices[p.lineNo]));
  const checks: ReadinessCheck[] = [
    { ok: !!details.customer, text: 'Customer chosen from Customer Master' },
    { ok: !!details.neededBy, text: 'Needed-by date set' },
    { ok: attachmentCount > 0 || chosen.length > 0, text: "The customer's request attached (a file or pasted lines)" },
  ];
  if (chosen.length > 0) checks.push({ ok: missingQty.length === 0, text: 'Every chosen line has a confirmed quantity' });
  // The server accepts the same cable on two lines (for example two lengths), so this only warns.
  const duplicates = duplicateCableCodes(chosen, choices);
  if (duplicates.length) {
    checks.push({
      ok: false,
      warning: true,
      text: `The same cable is on more than one chosen line: ${duplicates.join(', ')}. Check this is intended; you can still save.`,
    });
  }
  return checks;
}

/** Every check that blocks saving is met (warnings do not block). */
export function isReadyToSave(checks: ReadinessCheck[]): boolean {
  return checks.every((c) => c.ok || c.warning);
}

/** The tooltip on a disabled button: what is still missing, or undefined when ready. Warnings are not listed. */
export function stillNeededText(checks: ReadinessCheck[]): string | undefined {
  const missing = checks.filter((c) => !c.ok && !c.warning);
  return missing.length ? `Still needed: ${missing.map((c) => c.text).join('; ')}` : undefined;
}

/** Why a send button cannot run yet, or null. The server checks the same rules again. */
export function intakeSendBlocker(mode: IntakeSubmitMode, input: { marketRegion: MarketRegion | ''; question: string }): string | null {
  if (mode === 'technical_office' && !input.marketRegion) return 'Choose the region before sending to the Technical Office.';
  if (mode === 'costing' && !input.question.trim()) return 'Write the question for Costing.';
  return null;
}

/* ------------------------------------------------------------------ lines picked from the catalog */

/** Where a line picked in the cable catalog (not read by the agent) came from; shown under the line. */
export { CATALOG_LINE_SOURCE };
/** Catalog lines are numbered from here, so they never share a number with the agent's lines (read again or not). */
export const CATALOG_LINE_START = 1001;

/** A cable picked in the catalog (CableSearchSelectModal's item). */
export interface CatalogPick {
  cableCode: string;
  itemDescription: string;
}

export function isCatalogLine(p: Pick<IntakeProposalDto, 'lineNo' | 'source'>): boolean {
  return p.lineNo >= CATALOG_LINE_START && p.source === CATALOG_LINE_SOURCE;
}

/** A picked cable as a line of the draft: an existing Cable Master record, its quantity still to confirm. */
export function catalogProposal(lineNo: number, pick: CatalogPick): IntakeProposalDto {
  const description = pick.itemDescription || pick.cableCode;
  return {
    lineNo,
    text: description,
    source: CATALOG_LINE_SOURCE,
    parsed: {},
    quantity: null,
    uom: null,
    outcome: 'EXISTS',
    confidence: 100,
    reason: `Cable Master ${pick.cableCode}, chosen by Sales.`,
    materialNumber: pick.cableCode,
    candidates: [
      {
        source: 'CABLE_MASTER', id: pick.cableCode, materialNumber: pick.cableCode, description, reference: pick.cableCode, exactMaterialNumber: true,
        matchPercent: 100, parameterScore: 100, textSimilarity: 100, exact: true, coreMatch: true, matched: [], differences: [], unknown: [], materialNumberConflict: false,
      },
    ],
    questions: [],
  };
}

/**
 * The Cable Master numbers already on the draft: every catalog line, and every line the agent matched to an existing
 * cable (the number Sales kept for it, else the agent's match). Only lines in use count: a line Sales unticked does
 * not stop the same cable being added.
 */
export function materialsOnList(lines: IntakeProposalDto[], choices: Record<number, LineChoice>): Set<string> {
  const have = new Set<string>();
  for (const l of lines) {
    if (choices[l.lineNo]?.use === false) continue;
    const code = isCatalogLine(l) ? l.candidates[0]?.materialNumber : choices[l.lineNo]?.materialNumber;
    if (code && code.trim()) have.add(code.trim());
  }
  return have;
}

/**
 * Adds the cables picked in the catalog to the draft's catalog lines: each new cable once (a cable already on the
 * list in use, a catalog line or an agent's line matched to it, is not added again), numbered after the last catalog
 * line, used, with the quantity left for Sales to enter. `onList` is materialsOnList of every current line. A catalog
 * line Sales unticked (`current` choices, use false) is ticked again instead of being added twice.
 */
export function addCatalogPicks(
  lines: IntakeProposalDto[],
  picks: CatalogPick[],
  onList: Iterable<string> = [],
  current: Record<number, LineChoice> = {}
): { lines: IntakeProposalDto[]; choices: Record<number, LineChoice>; skipped: string[] } {
  const have = new Set<string>(onList);
  const unticked = new Map<string, number>();
  for (const l of lines) {
    const code = (isCatalogLine(l) ? l.candidates[0]?.materialNumber : current[l.lineNo]?.materialNumber)?.trim();
    if (!code) continue;
    if (current[l.lineNo]?.use === false) {
      if (!unticked.has(code)) unticked.set(code, l.lineNo);
    } else have.add(code);
  }
  let next = lines.reduce((max, l) => Math.max(max, l.lineNo), CATALOG_LINE_START - 1);
  const added: IntakeProposalDto[] = [];
  const choices: Record<number, LineChoice> = {};
  const skipped: string[] = [];
  for (const pick of picks) {
    const code = String(pick.cableCode || '').trim();
    if (!code) continue;
    if (have.has(code)) {
      skipped.push(code);
      continue;
    }
    const again = unticked.get(code);
    if (again !== undefined) {
      have.add(code);
      choices[again] = { ...current[again], use: true };
      continue;
    }
    have.add(code);
    next += 1;
    added.push(catalogProposal(next, { ...pick, cableCode: code }));
    choices[next] = { use: true, quantity: '', uom: 'KM', materialNumber: code, requestDesign: false };
  }
  return { lines: [...lines, ...added], choices, skipped };
}

/* ------------------------------------------------------------------ create steps */

/**
 * After the quotation exists: send it on. If the send fails the quotation stays with Sales as a draft,
 * and the sentence returned says why, so Sales can send it from the Technical Office path tab.
 */
export async function sendCreatedQuotation(
  deps: { runAction: (inquiryId: string, input: FlowActionInput) => Promise<unknown> },
  inquiryId: string,
  mode: IntakeSubmitMode,
  input: { marketRegion: MarketRegion | ''; priority: QuotationPriority; question: string }
): Promise<{ sent: boolean; notice?: string }> {
  if (mode === 'draft') return { sent: false };
  const action: FlowActionInput =
    mode === 'technical_office'
      ? { action: 'send_to_technical_office', ...(input.marketRegion ? { marketRegion: input.marketRegion } : {}), priority: input.priority }
      : { action: 'send_to_costing', comment: input.question.trim() };
  try {
    await deps.runAction(inquiryId, action);
    return { sent: true };
  } catch (e) {
    const where = mode === 'technical_office' ? 'the Technical Office' : 'Costing';
    return { sent: false, notice: `Saved as a draft, not sent to ${where}: ${flowErrorMessage(e, 'unknown error')}` };
  }
}

/**
 * After the inquiry exists: save the region/priority for the Technical Office path and keep every attached
 * file on the quotation so the Technical Office can read it. Returns a plain sentence for what did not save.
 */
export async function saveIntakeExtras(deps: IntakeExtrasDeps, inquiryId: string, input: IntakeExtrasInput): Promise<string | undefined> {
  return (await saveExtras(deps, inquiryId, input)).notice;
}

interface IntakeExtrasDeps {
  setRouting: (inquiryId: string, input: { marketRegion?: MarketRegion; priority?: QuotationPriority }) => Promise<unknown>;
  upload: (inquiryId: string, file: File) => Promise<unknown>;
}
interface IntakeExtrasInput {
  marketRegion: MarketRegion | '';
  priority: QuotationPriority;
  files: File[];
}

/** The same, with how many files did not save (a request sent as files only waits for all of them). */
async function saveExtras(deps: IntakeExtrasDeps, inquiryId: string, input: IntakeExtrasInput): Promise<{ notice?: string; failedFiles: number }> {
  const problems: string[] = [];
  if (input.marketRegion || input.priority === 'URGENT') {
    try {
      await deps.setRouting(inquiryId, {
        ...(input.marketRegion ? { marketRegion: input.marketRegion } : {}),
        priority: input.priority,
      });
    } catch (e) {
      problems.push(`The region and priority were not saved (${flowErrorMessage(e, 'unknown error')}). Set them in the Technical Office path tab before sending.`);
    }
  }
  const failed: string[] = [];
  for (const file of input.files) {
    try {
      await deps.upload(inquiryId, file);
    } catch (e) {
      failed.push(`${file.name} (${flowErrorMessage(e, 'upload failed')})`);
    }
  }
  if (failed.length) {
    problems.push(`${failed.length === 1 ? 'This file was' : 'These files were'} not saved on the quotation: ${failed.join('; ')}. Attach ${failed.length === 1 ? 'it' : 'them'} again in Quotations & Inquiries.`);
  }
  return { notice: problems.length ? `The quotation was created, but: ${problems.join(' ')}` : undefined, failedFiles: failed.length };
}

/** The name the pasted lines are kept under on the quotation, so the Technical Office opens and reads them like any file. */
export const PASTED_REQUEST_FILE = 'Pasted request.txt';

/** Every file the quotation keeps: the attached ones, and the pasted lines as a text file. */
export function filesToKeep(files: File[], pasted: string): File[] {
  return pasted.trim() ? [...files, new File([pasted.trim()], PASTED_REQUEST_FILE, { type: 'text/plain' })] : files;
}

/** The lines Sales confirmed, as the commit call takes them. */
export function commitLines(chosen: IntakeProposalDto[], choices: Record<number, LineChoice>): IntakeCommitLine[] {
  return chosen.map((p) => {
    const c = choices[p.lineNo];
    return {
      lineNo: p.lineNo,
      text: p.text,
      quantity: Number(c.quantity),
      uom: c.uom,
      materialNumber: c.requestDesign ? null : c.materialNumber,
      requestDesign: c.requestDesign,
      source: p.source,
    };
  });
}

export interface CreateQuotationDeps {
  createInquiry: (input: {
    customerMasterId: string;
    contactPerson?: string;
    customerReference?: string;
    requestedDeliveryDate?: string;
    projectName?: string;
    notes?: string;
  }) => Promise<CommercialInquiryDto>;
  commit: (inquiryId: string, lines: IntakeCommitLine[]) => Promise<unknown>;
  setRouting: (inquiryId: string, input: { marketRegion?: MarketRegion; priority?: QuotationPriority }) => Promise<unknown>;
  upload: (inquiryId: string, file: File) => Promise<unknown>;
  runAction: (inquiryId: string, input: FlowActionInput) => Promise<unknown>;
}

export interface CreateQuotationInput {
  details: NewQuotationDetails;
  chosen: IntakeProposalDto[];
  choices: Record<number, LineChoice>;
  files: File[];
  question: string;
}

/**
 * Creates the Sales quotation (the server marks it CREATED_BY_SALES), adds the confirmed lines if there are any, saves
 * the region, priority and files, then sends it on when Sales asked for that.
 */
export async function createNewQuotation(
  deps: CreateQuotationDeps,
  mode: IntakeSubmitMode,
  input: CreateQuotationInput
): Promise<{ inquiry: CommercialInquiryDto; sent: boolean; notice?: string }> {
  const { details } = input;
  if (!details.customer) throw new Error('Choose the customer first.');
  const marketRegion = details.region.region;
  const inquiry = await deps.createInquiry({
    customerMasterId: details.customer.id,
    contactPerson: details.contact || undefined,
    customerReference: details.enquiryRef || undefined,
    requestedDeliveryDate: details.neededBy || undefined,
    projectName: details.project || undefined,
    notes: details.notes || undefined,
  });
  if (input.chosen.length > 0) await deps.commit(inquiry.id, commitLines(input.chosen, input.choices));
  const extras = await saveExtras(deps, inquiry.id, { marketRegion, priority: details.priority, files: input.files });
  // Without cable lines the files are the whole request: it is not sent while one of them is missing.
  if (mode !== 'draft' && input.chosen.length === 0 && extras.failedFiles > 0) {
    return { inquiry, sent: false, notice: `${extras.notice} It was saved as a draft and not sent.` };
  }
  const sent = await sendCreatedQuotation(deps, inquiry.id, mode, { marketRegion, priority: details.priority, question: input.question });
  const notice = [extras.notice, sent.notice].filter(Boolean).join(' ') || undefined;
  return { inquiry, sent: sent.sent, notice };
}
