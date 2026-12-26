import { DomainError } from '../platform/errors/domainError';
import {
  describeConfiguration,
  summarizeConfiguration,
  validateConfiguration,
} from '../domain/cableConfigurator/cableConfiguratorEngine';
import { catalogFilterOf, isCatalogSearchable, type ConfiguratorCatalogFilter } from '../domain/cableConfigurator/cableConfiguratorCatalog';
import type { ConfiguratorSelections } from '../domain/cableConfigurator/cableConfiguratorFields';
import type { WorkflowNotificationContext, WorkflowNotificationEvent } from '../domain/workflowNotificationPlan';
import type { RequestActor } from './auth';

/**
 * "Send to Technical Office": the customer (or Sales on the customer's behalf) sends a valid configured cable to the
 * Technical Office. Ported from the legacy OneFlow `cablereq.js` POST /api/portal/tcr: the configuration is re-checked on
 * the server, the requester fields are clipped to the legacy limits, at most 50 open requests per customer, and the
 * Technical Office is told (Event 1). Eland writes the custom inquiry line and the request in ONE transaction; the TCR
 * number is allocated before it (a gap after a rollback is acceptable). Notification runs after the commit and can
 * never undo the request.
 */

export const MAX_OPEN_CABLE_REQUESTS = 50;
export const REQUESTER_LIMITS = { name: 80, email: 120, company: 120, notes: 2000 } as const;
export const OPEN_REQUEST_STATES = ['SUBMITTED_TO_TO', 'TO_IN_REVIEW', 'CABLE_CREATED', 'RETURNED_TO_TO'] as const;

export interface TechnicalOfficeRequestInput {
  selections: ConfiguratorSelections;
  requesterName: string;
  requesterEmail: string;
  company: string;
  notes?: string;
  /** Requested quantity in km (default 1). Legacy: used only when totalLengthMeters is not sent. */
  quantity?: number;
  /** rc8: total length of this cable for the order, in metres. */
  totalLengthMeters?: number;
  /** rc8: number of drums the customer wants (optional — the Technical Office distributes when empty). */
  drums?: number;
  /** rc8: cutting length per drum in metres (optional, together with drums). */
  cuttingLengthMeters?: number;
  /** The configuration matches a catalog cable, but the customer still wants a custom one. */
  requestAnyway?: boolean;
}

export interface RequestInquiry {
  id: string;
  inquiryNumber: string;
  status: string;
  customerName: string;
  customerId: string;
  customerMasterId: string | null;
  /** Says which process the inquiry runs (who may add its cables). */
  commercialMetadata?: unknown;
}

export interface CatalogMatch {
  materialNumber: string;
  description: string | null;
}

export interface PersistRequestInput {
  inquiry: RequestInquiry;
  requestNumber: string;
  construction: string;
  selections: ConfiguratorSelections;
  specification: ReturnType<typeof summarizeConfiguration>;
  catalogFilter: ConfiguratorCatalogFilter;
  requester: { id: string | null; name: string; email: string };
  company: string;
  notes: string;
  quantityKm: number;
  /** rc8: total metres, drums and cutting as the customer entered them (drums/cutting null = TO distributes). */
  totalLengthMeters: number;
  drums: number | null;
  cuttingLengthMeters: number | null;
  requestAnyway: boolean;
  /** VIP_FAST_TRACK | STANDARD_WORKFLOW snapshot of the inquiry process (null when unknown). */
  processCode: string | null;
  /** Technical Office team responsible for the customer (null when the customer is not linked yet). */
  teamId: string | null;
}

/** Org facts resolved once at submission: process snapshot, owning Technical Office team, Sales owners. */
export interface RequestOrgContext {
  processCode: string | null;
  teamId: string | null;
  salesOwnerUserIds: string[];
}

export interface PersistedRequest {
  requestId: string;
  requestNumber: string;
  lineId: string;
  lineNumber: number;
}

export interface CustomCableRequestDeps {
  loadInquiry(inquiryId: string): Promise<RequestInquiry | null>;
  /** Throws DomainError('UNAUTHORIZED') when the actor may not work on this inquiry or may not add a cable to it. */
  assertCanAccess(actor: RequestActor, inquiry: RequestInquiry): void;
  findCatalogMatches(filter: ConfiguratorCatalogFilter, actor: RequestActor): Promise<CatalogMatch[]>;
  countOpenRequests(inquiry: RequestInquiry): Promise<number>;
  allocateRequestNumber(actor: RequestActor): Promise<string>;
  resolveOrgContext(inquiry: RequestInquiry): Promise<RequestOrgContext>;
  /** Creates the custom line, the request and its first event in ONE transaction. */
  persist(input: PersistRequestInput): Promise<PersistedRequest>;
  audit(entry: { actor: RequestActor; inquiry: RequestInquiry; request: PersistedRequest; construction: string }): Promise<void>;
  notify(event: WorkflowNotificationEvent, context: WorkflowNotificationContext): Promise<unknown>;
}

/** What the caller (customer included) gets back: no BOM, cost, holder or internal note. */
export interface TechnicalOfficeRequestResult {
  requestNumber: string;
  status: 'Submitted';
  construction: string;
  inquiryId: string;
  lineId: string;
  lineNumber: number;
  warnings: string[];
}

const EDITABLE_INQUIRY_STATUSES = new Set(['DRAFT', 'UNDER_REVIEW']);
const EMAIL_PATTERN = /^[^\s@<>()",;:]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** Legacy `clip`: strip control characters, trim, cut to the limit. */
export function clipText(value: unknown, limit: number): string {
  return String(value ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
    .trim()
    .slice(0, limit);
}

function requesterFields(input: TechnicalOfficeRequestInput) {
  const name = clipText(input.requesterName, REQUESTER_LIMITS.name);
  const email = clipText(input.requesterEmail, REQUESTER_LIMITS.email);
  const company = clipText(input.company, REQUESTER_LIMITS.company);
  const notes = clipText(input.notes, REQUESTER_LIMITS.notes);
  const errors: Record<string, string> = {};
  if (!name) errors.requesterName = 'Requester Name is required.';
  if (!email || !EMAIL_PATTERN.test(email)) errors.requesterEmail = 'Requester Email must be a valid e-mail address.';
  if (!company) errors.company = 'Client / Company Name is required.';
  return { name, email, company, notes, errors };
}

export async function sendToTechnicalOffice(
  actor: RequestActor,
  inquiryId: string,
  input: TechnicalOfficeRequestInput,
  deps: CustomCableRequestDeps
): Promise<TechnicalOfficeRequestResult> {
  const inquiry = await deps.loadInquiry(inquiryId);
  if (!inquiry) throw new DomainError('NOT_FOUND', 'Inquiry not found.');
  deps.assertCanAccess(actor, inquiry);
  if (!EDITABLE_INQUIRY_STATUSES.has(inquiry.status)) {
    throw new DomainError('CONFLICT', `Inquiry ${inquiry.inquiryNumber} is ${inquiry.status}; cable requests can only be added while it is a draft.`, {
      reason: 'INVALID_STATE',
    });
  }

  const validation = validateConfiguration(input?.selections);
  const requester = requesterFields(input ?? ({} as TechnicalOfficeRequestInput));
  if (!validation.ok || Object.keys(requester.errors).length > 0) {
    const fieldErrors = { ...validation.errors, ...requester.errors };
    throw new DomainError('VALIDATION_FAILED', `The request is not valid: ${Object.values(fieldErrors)[0]}`, {
      fieldErrors,
      warnings: validation.warnings,
    });
  }

  const catalogFilter = catalogFilterOf(validation.clean);
  if (!input.requestAnyway && isCatalogSearchable(catalogFilter)) {
    const matches = await deps.findCatalogMatches(catalogFilter, actor);
    if (matches.length > 0) {
      throw new DomainError('CONFLICT', 'An approved catalog cable already matches this configuration. Select it, or request a custom cable anyway.', {
        reason: 'CATALOG_MATCH_EXISTS',
        matches: matches.slice(0, 20),
      });
    }
  }

  if ((await deps.countOpenRequests(inquiry)) >= MAX_OPEN_CABLE_REQUESTS) {
    throw new DomainError('CONFLICT', `At most ${MAX_OPEN_CABLE_REQUESTS} open cable requests. Wait for the Technical Office.`, {
      reason: 'TOO_MANY_OPEN_REQUESTS',
    });
  }

  const quantity = Number(input.quantity);
  const positive = (v: unknown) => {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const drums = positive(input.drums);
  const cuttingLengthMeters = positive(input.cuttingLengthMeters);
  const explicitTotal = positive(input.totalLengthMeters);
  const legacyKm = Number.isFinite(quantity) && quantity > 0 ? quantity : null;
  const totalLengthMeters =
    explicitTotal ?? (drums && cuttingLengthMeters ? drums * cuttingLengthMeters : legacyKm != null ? legacyKm * 1000 : 1000);
  if ((drums == null) !== (cuttingLengthMeters == null)) {
    throw new DomainError('VALIDATION_FAILED', 'Enter both the number of drums and the cutting length, or leave both empty for the Technical Office to plan the drums.', {
      fieldErrors: { drums: 'Drums and cutting length go together.' },
    });
  }
  if (drums != null && cuttingLengthMeters != null && Math.abs(drums * cuttingLengthMeters - totalLengthMeters) > 0.5) {
    throw new DomainError(
      'VALIDATION_FAILED',
      `${drums} drums × ${cuttingLengthMeters} m = ${drums * cuttingLengthMeters} m, which does not match the total length of ${totalLengthMeters} m.`,
      { fieldErrors: { drums: 'Drums × cutting length must equal the total length.' } }
    );
  }
  const quantityKm = totalLengthMeters / 1000;
  const construction = describeConfiguration(validation.clean);
  const specification = summarizeConfiguration(validation.clean);
  const requestNumber = await deps.allocateRequestNumber(actor);
  const org = await deps.resolveOrgContext(inquiry);
  const request = await deps.persist({
    inquiry,
    requestNumber,
    construction,
    selections: validation.clean,
    specification,
    catalogFilter,
    requester: { id: actor.id ?? null, name: requester.name, email: requester.email },
    company: requester.company,
    notes: requester.notes,
    quantityKm,
    totalLengthMeters,
    drums,
    cuttingLengthMeters,
    requestAnyway: Boolean(input.requestAnyway),
    processCode: org.processCode,
    teamId: org.teamId,
  });

  const warnings: string[] = [];
  try {
    await deps.audit({ actor, inquiry, request, construction });
  } catch (err) {
    warnings.push(`audit failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  const notifyContext: WorkflowNotificationContext = {
    inquiryId: inquiry.id,
    inquiryNumber: inquiry.inquiryNumber,
    customerName: inquiry.customerName,
    customerMasterId: inquiry.customerMasterId,
    lineNumber: request.lineNumber,
    requestId: request.requestId,
    requestNumber: request.requestNumber,
    constructionDescription: construction,
    requesterLabel: `${requester.name} <${requester.email}>, ${requester.company}`,
    specificationLines: [
      ...specification.map((line) => `${line.no ? `${line.no}. ` : ''}${line.label}: ${line.value}`),
      `Quantity: ${quantityKm} km${drums && cuttingLengthMeters ? ` (${drums} × ${cuttingLengthMeters} m)` : ' (drums to be planned by the Technical Office)'}`,
      ...(requester.notes ? [`Notes: ${requester.notes}`] : []),
    ],
  };
  try {
    await deps.notify('CUSTOMER_TO_TO', notifyContext);
  } catch (err) {
    warnings.push(`notification failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  // The customer's Sales owners hear about it from the first step, in parallel with the Technical Office.
  if (org.salesOwnerUserIds.length > 0) {
    try {
      await deps.notify('CUSTOMER_TO_TO_SALES_OWNER', { ...notifyContext, salesOwnerUserIds: org.salesOwnerUserIds });
    } catch (err) {
      warnings.push(`sales owner notification failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  return {
    requestNumber: request.requestNumber,
    status: 'Submitted',
    construction,
    inquiryId: inquiry.id,
    lineId: request.lineId,
    lineNumber: request.lineNumber,
    warnings,
  };
}
