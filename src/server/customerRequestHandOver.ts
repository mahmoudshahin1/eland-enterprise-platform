/**
 * An ordinary customer sends their request to Sales from the portal (owner decision, 26 Dec): a file alone is enough.
 *
 * With a file, the request reaches Sales as it is (a draft with the path's lock, at Sales, not sent): Sales sends it to the Technical
 * Office, which reads the file and adds the cables, exactly as with a quotation Sales made. With cable lines alone the earlier submit is
 * kept; where it stops for work that is not the customer's (costing, technical offer, metal prices, cable configuration), the request
 * reaches Sales as with a file. The VIP customer never comes here (commercialRepository.sendInquiryToSales).
 */
import { customerRequestMissing } from '../domain/customerRequest';
import { INQUIRY_ALUMINIUM_PRICE_REQUIRED, INQUIRY_COPPER_PRICE_REQUIRED } from '../domain/inquiryMetalPricing';
import { withPortalLifecycle } from '../domain/inquiryPortalLifecycle';
import { FLOW_LOCK_META_KEY, readFlowLockMeta, type FlowLockMeta } from '../domain/quotationFlow';
import type { RequestActor } from './auth';
import { countRequestFiles } from './customerRequestFiles';
import { getPrisma } from './db';

/** What the submit asks for that the customer cannot give: the Technical Office and Costing do it on the path. */
const NOT_THE_CUSTOMERS_WORK = new Set<string>([
  'CALCULATION_REQUIRED',
  'TECHNICAL_OFFER_REQUIRED',
  'CONFIGURATION_REQUIRED',
  'METAL_PRICE_REQUIRED',
  INQUIRY_COPPER_PRICE_REQUIRED,
  INQUIRY_ALUMINIUM_PRICE_REQUIRED,
]);

interface OrdinaryRequest {
  id: string;
  status: string;
  isCurrent: boolean;
  lines: readonly unknown[];
}

function refuse(message: string, code: string): never {
  throw Object.assign(new Error(message), { code });
}

/** Checks the request and submits it where that still applies. True when it goes to Sales on the Technical Office path. */
export async function ordinaryRequestGoesOnPath(request: OrdinaryRequest, submit: () => Promise<unknown>): Promise<boolean> {
  const requestFileCount = await countRequestFiles(getPrisma()!, request.id);
  const missing = customerRequestMissing({ lineCount: request.lines.length, requestFileCount });
  if (missing) refuse(missing, 'EMPTY_INQUIRY');
  if (!request.isCurrent) refuse('This is an earlier version. Open the current version to send it to Sales.', 'INVALID_STATE');
  if (request.status !== 'DRAFT' && request.status !== 'UNDER_REVIEW') return false;
  if (requestFileCount > 0 && request.status === 'DRAFT') return true;
  try {
    await submit();
    return false;
  } catch (err) {
    if (request.status === 'DRAFT' && NOT_THE_CUSTOMERS_WORK.has(String((err as { code?: unknown }).code))) return true;
    throw err;
  }
}

/**
 * The metadata of a request that starts on the path: with Sales, not sent to the Technical Office yet; "Sent to Sales" for the customer.
 * A version already on the path keeps its lock: the Technical Office may be working on it.
 */
export function onPathMetadata(metadata: Record<string, unknown>, inquiryId: string): Record<string, unknown> {
  const lock: FlowLockMeta = readFlowLockMeta(metadata, inquiryId) ?? { inquiryId, stage: 'SALES', toStatus: 'NOT_SENT', holderUserId: null, sentOnce: false };
  return { ...withPortalLifecycle(metadata, 'NOT_SUBMITTED'), [FLOW_LOCK_META_KEY]: lock };
}

/** The item lists among the customer's files get their cable proposals in the background, as a list Sales attached does. */
export async function readRequestFiles(inquiryId: string, actor: RequestActor): Promise<void> {
  const files = await getPrisma()!.commercialInquiryAttachment.findMany({ where: { inquiryId }, select: { id: true, fileName: true, uploadedByDepartment: true } });
  const { scheduleItemListProposals } = await import('./cableLibrary/cableProposalService');
  for (const file of files) scheduleItemListProposals(inquiryId, file.id, file.fileName, file.uploadedByDepartment, actor);
}
