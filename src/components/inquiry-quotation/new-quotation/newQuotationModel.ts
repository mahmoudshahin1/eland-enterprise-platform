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
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { regionAfterCustomerPick, regionChosenBySales, type QuotationRegionState } from '../../../domain/customerRegion';

/** What the New Quotation buttons do after the quotation is created. */
export type IntakeSubmitMode = 'draft' | 'technical_office' | 'costing';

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

/* ------------------------------------------------------------------ readiness */

export interface ReadinessCheck {
  ok: boolean;
  text: string;
}

/**
 * What Sales must fill in: the customer, the date, and the request itself (at least one file, or the pasted text). Sales enters no
 * cable and no quantity: the Technical Office reads the request and adds the cables (owner decision, 26 Dec).
 */
export function readinessChecks(details: Pick<NewQuotationDetails, 'customer' | 'neededBy'>, requestFileCount: number): ReadinessCheck[] {
  return [
    { ok: !!details.customer, text: 'Customer chosen from Customer Master' },
    { ok: !!details.neededBy, text: 'Needed-by date set' },
    { ok: requestFileCount > 0, text: "The customer's request attached (a file or pasted text)" },
  ];
}

/** Every check is met. */
export function isReadyToSave(checks: ReadinessCheck[]): boolean {
  return checks.every((c) => c.ok);
}

/** The tooltip on a disabled button: what is still missing, or undefined when ready. */
export function stillNeededText(checks: ReadinessCheck[]): string | undefined {
  const missing = checks.filter((c) => !c.ok);
  return missing.length ? `Still needed: ${missing.map((c) => c.text).join('; ')}` : undefined;
}

/** Why a send button cannot run yet, or null. The server checks the same rules again. */
export function intakeSendBlocker(mode: IntakeSubmitMode, input: { marketRegion: MarketRegion | ''; question: string }): string | null {
  if (mode === 'technical_office' && !input.marketRegion) return 'Choose the region before sending to the Technical Office.';
  if (mode === 'costing' && !input.question.trim()) return 'Write the question for Costing.';
  return null;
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

/** The name the pasted text is kept under on the quotation, so the Technical Office opens and reads them like any file. */
export const PASTED_REQUEST_FILE = 'Pasted request.txt';

/** Every file the quotation keeps: the attached ones, and the pasted text as a text file. */
export function filesToKeep(files: File[], pasted: string): File[] {
  return pasted.trim() ? [...files, new File([pasted.trim()], PASTED_REQUEST_FILE, { type: 'text/plain' })] : files;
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
  setRouting: (inquiryId: string, input: { marketRegion?: MarketRegion; priority?: QuotationPriority }) => Promise<unknown>;
  upload: (inquiryId: string, file: File) => Promise<unknown>;
  runAction: (inquiryId: string, input: FlowActionInput) => Promise<unknown>;
}

export interface CreateQuotationInput {
  details: NewQuotationDetails;
  /** The customer's request: the attached files, and the pasted text as a file (filesToKeep). */
  files: File[];
  question: string;
}

/**
 * Creates the Sales quotation (the server marks it CREATED_BY_SALES, with no cable line), saves the region, priority and files,
 * then sends it on when Sales asked for that.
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
  const extras = await saveExtras(deps, inquiry.id, { marketRegion, priority: details.priority, files: input.files });
  // The files are the whole request: it is not sent while one of them is missing.
  if (mode !== 'draft' && extras.failedFiles > 0) {
    return { inquiry, sent: false, notice: `${extras.notice} It was saved as a draft and not sent.` };
  }
  const sent = await sendCreatedQuotation(deps, inquiry.id, mode, { marketRegion, priority: details.priority, question: input.question });
  const notice = [extras.notice, sent.notice].filter(Boolean).join(' ') || undefined;
  return { inquiry, sent: sent.sent, notice };
}
