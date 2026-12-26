/**
 * The first check of every /api request, before any router: who is signed in, whether their department may call this part of the server
 * (src/domain/accessPolicy.ts), and for Sales whether the quotation it names is theirs to open or change (salesRecordScope.ts).
 * It only refuses. The checks of each route stay as they are behind it, so a route that forgets one is still closed.
 */
import type { NextFunction, Request, Response } from 'express';
import { decideAccess, isOpenPath, normalizeApiPath } from '../domain/accessPolicy';
import { resolveRequestActor, runWithRequestActor, type RequestActor } from './auth';
import { getPrisma } from './db';
import { OTHER_SALES_OWNER_MESSAGE, isLimitedToSales, maySalesUseInquiry, type SalesScopeMode } from './salesRecordScope';

type NamedRecord = { kind: 'inquiry' | 'quotation' | 'order' | 'agreement' | 'commitment' | 'release' | 'study' | 'group' | 'shipmentCost' | 'financialOffer'; id: string };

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
  [/^\/v2\/financial-offer-snapshots\/([^/]+)/i, 'financialOffer'],
];

/** Taking a quotation nobody owns, and naming its owner, have their own rule (region and role) in their service. */
const OWN_RULE = /^\/quotation-flow\/quotations\/[^/]+\/(take-ownership|sales-owner)$/i;
/** Requests that send data only to have it worked out: nothing is stored, so the rule for reading decides. */
const CALCULATES = /\/(preview|candidates|validate|context|check)$/i;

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
  }
}

/** Every quotation a request names: in its path, and as inquiryId / quotationId in its query or body. */
export function recordsNamedBy(path: string, query: unknown, body: unknown): NamedRecord[] {
  const out: NamedRecord[] = [];
  const add = (kind: NamedRecord['kind'], value: unknown) => {
    if (typeof value === 'string' && value.trim()) out.push({ kind, id: value.trim() });
  };
  const hit = RECORD_PATHS.find(([p]) => p.test(path));
  if (hit) add(hit[1], decoded(hit[0].exec(path)![1]));
  for (const source of [query, body]) {
    if (!source || typeof source !== 'object') continue;
    const values = source as Record<string, unknown>;
    add('inquiry', values.inquiryId);
    add('quotation', values.quotationId);
  }
  return out;
}

async function salesMayUse(actor: RequestActor, records: NamedRecord[], mode: SalesScopeMode): Promise<boolean> {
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
      if (isLimitedToSales(actor) && !OWN_RULE.test(path)) {
        const reads = req.method === 'GET' || req.method === 'HEAD' || CALCULATES.test(path);
        // The id is taken from the path as it was sent: ids and numbers are compared as they are written.
        const records = recordsNamedBy(req.path.replace(/\/+$/, ''), req.query, req.body);
        if (!(await salesMayUse(actor, records, reads ? 'read' : 'write'))) {
          return res.status(403).json({ error: OTHER_SALES_OWNER_MESSAGE, code: 'FORBIDDEN' });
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
