/**
 * The first check of every /api request, before any router: who is signed in, whether their department may call this part of the server
 * (src/domain/accessPolicy.ts), and for Sales whether the quotation it names is theirs to open or change (salesRecordScope.ts).
 * It only refuses. The checks of each route stay as they are behind it, so a route that forgets one is still closed.
 */
import type { NextFunction, Request, Response } from 'express';
import { decideAccess, isOpenPath, normalizeApiPath } from '../domain/accessPolicy';
import { seesQuantitiesOnly, withoutMoney } from '../domain/planningView';
import { resolveRequestActor, runWithRequestActor, type RequestActor } from './auth';
import { customerMay, customerRightFor } from './customerPortalPermissions';
import { getPrisma } from './db';
import { OTHER_SALES_OWNER_MESSAGE, isLimitedToSales, maySalesUseInquiry, type SalesScopeMode } from './salesRecordScope';
import { isLimitedToTechnicalOffice } from './technicalOfficeRegion';

type RecordKind =
  | 'inquiry' | 'line' | 'quotation' | 'order' | 'agreement' | 'commitment' | 'release' | 'study' | 'studyResult' | 'group' | 'shipmentCost' | 'financialOffer' | 'cableRequest' | 'thread' | 'case' | 'opportunity';
type NamedRecord = { kind: RecordKind; id: string };

/** The part of a path that names a quotation, or a record made from one. The group is the id. */
const RECORD_PATHS: ReadonlyArray<readonly [RegExp, NamedRecord['kind']]> = [
  [/^\/quotation-flow\/quotations\/([^/]+)/i, 'inquiry'],
  [/^\/(?:v2\/)?inquiries\/([^/]+)/i, 'inquiry'],
  [/^\/rfq-intake\/inquiries\/([^/]+)/i, 'inquiry'],
  [/^\/customer-service\/references\/inquiries\/([^/]+)/i, 'inquiry'],
  [/^\/sales-orders\/by-inquiry\/([^/]+)/i, 'inquiry'],
  [/^\/custom-cable-requests\/inquiry\/([^/]+)/i, 'inquiry'],
  [/^\/(?:inquiry-lifecycle|sales-workbench)\/([^/]+)/i, 'inquiry'],
  [/^\/sales-(?:orders|agreements)\/from-quotation\/([^/]+)/i, 'quotation'],
  [/^\/quotations\/([^/]+)/i, 'quotation'],
  [/^\/(?:sales-orders|order-release)\/([^/]+)/i, 'order'],
  [/^\/sales-agreements\/([^/]+)/i, 'agreement'],
  [/^\/commercial-commitments\/([^/]+)/i, 'commitment'],
  [/^\/agreement-releases\/([^/]+)/i, 'release'],
  [/^\/v2\/container-studies\/([^/]+)/i, 'study'],
  [/^\/v2\/shipment-groups\/([^/]+)/i, 'group'],
  [/^\/v2\/shipment-cost-snapshots\/([^/]+)/i, 'shipmentCost'],
  [/^\/v2\/container-study-results\/([^/]+)/i, 'studyResult'],
  [/^\/v2\/(?:financial-offer-snapshots|customer-financial-offers)\/([^/]+)/i, 'financialOffer'],
  [/^\/custom-cable-requests\/([^/]+)/i, 'cableRequest'],
  [/^\/commercial\/clarifications\/threads\/([^/]+)/i, 'thread'],
  [/^\/customer-service\/cases\/([^/]+)/i, 'case'],
  [/^\/crm\/opportunities\/([^/]+)/i, 'opportunity'],
];

/** The names under which a query or a body points at one of these records. */
const RECORD_FIELDS: ReadonlyArray<readonly [RegExp, RecordKind]> = [
  [/^(source|supersedes)?inquiryIds?$/i, 'inquiry'],
  [/^inquiryLineIds?$/i, 'line'],
  [/^(source|host)?quotation(Revision)?Ids?$/i, 'quotation'],
  [/^salesOrderIds?$/i, 'order'],
  [/^(sales)?agreementIds?$/i, 'agreement'],
  [/^commitmentIds?$/i, 'commitment'],
  [/^containerStudyIds?$/i, 'study'],
  [/^containerStudyResultIds?$/i, 'studyResult'],
  [/^shipmentGroupIds?$/i, 'group'],
  [/^shipmentCostSnapshotIds?$/i, 'shipmentCost'],
  [/^technicalOfficeRequestIds?$/i, 'cableRequest'],
];
/** One request names a handful of records. A request that names more than this is refused. */
const MOST_RECORDS = 200;

const OTHER_REGION_MESSAGE = 'This quotation belongs to another market region.';
/** Taking a quotation nobody owns, and naming its owner, have their own rule (region and role) in their service. */
const OWN_RULE = /^\/quotation-flow\/quotations\/[^/]+\/(take-ownership|sales-owner)$/i;
/** Requests that send data only to have it worked out: nothing is stored, so the rule for reading decides. */
const CALCULATES = /\/(preview|candidates|validate|context|check)$/i;
/** Customer service and the CRM are teamwork of a region: a colleague answers the case, or moves the opportunity, of a quotation that is not their own. */
const REGION_WORK = /^\/(customer-service|crm)(\/|$)/i;

function decoded(value: string): string | null {
  try {
    return decodeURIComponent(value).trim() || null;
  } catch {
    return null;
  }
}

async function inquiryOf(record: NamedRecord): Promise<string | null> {
  const prisma = getPrisma();
  if (!prisma) return null;
  const { id } = record;
  switch (record.kind) {
    case 'inquiry':
      return id;
    case 'quotation':
      return (await prisma.commercialQuotation.findFirst({ where: { OR: [{ id }, { quotationNumber: id }] }, orderBy: { versionNo: 'desc' }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'order':
      return (await prisma.epcSalesOrder.findFirst({ where: { OR: [{ id }, { salesOrderNumber: id }] }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'agreement':
      return (await prisma.salesAgreement.findFirst({ where: { id }, select: { quotation: { select: { inquiryId: true } } } }))?.quotation.inquiryId ?? null;
    case 'commitment':
      return (await prisma.commercialCommitment.findFirst({ where: { OR: [{ id }, { commitmentNumber: id }] }, select: { quotation: { select: { inquiryId: true } } } }))?.quotation.inquiryId ?? null;
    case 'release':
      return (await prisma.agreementRelease.findFirst({ where: { id }, select: { agreement: { select: { quotation: { select: { inquiryId: true } } } } } }))?.agreement.quotation.inquiryId ?? null;
    case 'study':
      return (await prisma.containerStudy.findUnique({ where: { id }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'group':
      return (await prisma.containerShipmentGroup.findUnique({ where: { id }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'shipmentCost':
      return (await prisma.shipmentCostSnapshot.findUnique({ where: { id }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'financialOffer':
      return (await prisma.financialOfferSnapshot.findUnique({ where: { id }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'studyResult':
      return (await prisma.containerStudyResult.findUnique({ where: { id }, select: { study: { select: { inquiryId: true } } } }))?.study.inquiryId ?? null;
    case 'line':
      return (await prisma.commercialInquiryLine.findUnique({ where: { id }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'cableRequest':
      return (await prisma.technicalOfficeRequest.findFirst({ where: { OR: [{ id }, { requestNumber: id }] }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'thread': {
      const thread = await prisma.technicalClarificationThread.findUnique({ where: { id }, select: { inquiryId: true, quotation: { select: { inquiryId: true } }, inquiryLine: { select: { inquiryId: true } } } });
      return thread?.inquiryId ?? thread?.quotation?.inquiryId ?? thread?.inquiryLine?.inquiryId ?? null;
    }
    case 'opportunity':
      return (await prisma.crmOpportunity.findFirst({ where: { OR: [{ id }, { number: id }] }, select: { inquiryId: true } }))?.inquiryId ?? null;
    case 'case': {
      const row = await prisma.customerServiceCase.findFirst({ where: { OR: [{ id }, { caseNumber: id }] }, select: { inquiryId: true, quotation: { select: { inquiryId: true } }, salesOrder: { select: { inquiryId: true } } } });
      return row?.inquiryId ?? row?.quotation?.inquiryId ?? row?.salesOrder?.inquiryId ?? null;
    }
  }
}

/** Every quotation a request names: in its path, and under the names of RECORD_FIELDS at the top of its query or body. */
export function recordsNamedBy(path: string, query: unknown, body: unknown): NamedRecord[] {
  const out = new Map<string, NamedRecord>();
  const add = (kind: RecordKind, value: unknown) => {
    for (const one of Array.isArray(value) ? value : [value]) {
      const id = typeof one === 'string' || typeof one === 'number' ? String(one).trim() : '';
      if (id) out.set(`${kind}|${id}`, { kind, id });
    }
  };
  const clean = path.replace(/\/{2,}/g, '/');
  const hit = RECORD_PATHS.find(([p]) => p.test(clean));
  if (hit) add(hit[1], decoded(hit[0].exec(clean)![1]));
  for (const source of [query, body]) {
    if (!source || typeof source !== 'object') continue;
    for (const [name, value] of Object.entries(source)) {
      const field = RECORD_FIELDS.find(([p]) => p.test(name));
      if (field) add(field[1], value);
    }
  }
  return [...out.values()];
}

async function salesMayUse(actor: RequestActor, records: NamedRecord[], mode: SalesScopeMode): Promise<boolean> {
  if (records.length > MOST_RECORDS) return false;
  for (const record of records) {
    const inquiryId = await inquiryOf(record);
    if (inquiryId && !(await maySalesUseInquiry(actor, inquiryId, mode))) return false;
  }
  return true;
}

export interface AccessGateOptions {
  resolveActor?: (authorization: string | undefined) => Promise<RequestActor>;
}

export function createAccessGate(options: AccessGateOptions = {}) {
  const resolveActor = options.resolveActor ?? resolveRequestActor;
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      if (req.method === 'OPTIONS' || isOpenPath(req.path)) return next();
      const actor = await resolveActor(req.headers.authorization);
      const signedIn = Boolean(actor.id);
      const answer = decideAccess({ signedIn, userType: actor.userType, roles: [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])] }, req.method, req.path);
      if (answer.allowed === false) {
        return res.status(answer.status).json({ error: answer.message, code: answer.status === 401 ? 'UNAUTHORIZED' : 'FORBIDDEN' });
      }
      const path = normalizeApiPath(req.path);
      // Planning sees quantities only: every JSON answer to it leaves with its money fields empty, whichever route wrote it.
      if (seesQuantitiesOnly([...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])])) {
        const send = res.json.bind(res);
        res.json = (body: unknown) => send(body === undefined ? body : withoutMoney(JSON.parse(JSON.stringify(body))));
      }
      if (actor.userType === 'customer') {
        const right = customerRightFor(req.method, path);
        if (right && !(await customerMay(actor, right))) return res.status(403).json({ error: `Customer portal permission required: ${right}`, code: 'FORBIDDEN' });
      }
      const sales = isLimitedToSales(actor);
      // The Technical Office passes the same gate: its own region only (technicalOfficeRegion.ts).
      if ((sales || isLimitedToTechnicalOffice(actor)) && !OWN_RULE.test(path)) {
        const reads = req.method === 'GET' || req.method === 'HEAD' || CALCULATES.test(path) || REGION_WORK.test(path);
        // The id is taken from the path as it was sent: ids and numbers are compared as they are written.
        const records = recordsNamedBy(req.path.replace(/\/+$/, ''), req.query, req.body);
        if (!(await salesMayUse(actor, records, reads ? 'read' : 'write'))) {
          return res.status(403).json({ error: sales ? OTHER_SALES_OWNER_MESSAGE : OTHER_REGION_MESSAGE, code: 'FORBIDDEN' });
        }
      }
      // The live stream stays open and checks the session again itself: it never reuses this answer.
      if (/^\/live(\/|$)/.test(path)) return next();
      return runWithRequestActor(req.headers.authorization, actor, next);
    } catch (err) {
      return next(err);
    }
  };
}
