/**
 * The cable library the Rematch and the cable history read: one list of cables from every source, each with
 * its parameters in the same shape.
 *
 *   CABLE_MASTER  released cables (shared ones, plus the quotation customer's own)
 *   C2_LIBRARY    C2 design BOMs uploaded to the cable library (Import Center or a ticket upload)
 *   QUOTATION     cables of earlier Sales quotations (current version of each)
 *   VIP_REQUEST   cables of earlier VIP custom cable requests
 *
 * A future live C2 link registers one more source with `registerCableLibrarySource`; the engineer's screens
 * and the matching do not change.
 */
import type { Prisma } from '@prisma/client';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { cableParamsFromAttributes, cleanCableParams, readCableParameters, type CableParams } from '../../domain/cableLibrary/cableParameters';
import { readLineCableSpec } from '../../domain/cableLibrary/lineCableSpec';
import type { CableLibrarySourceKind, LibraryCable } from '../../domain/cableLibrary/cableRematch';

export interface CableLibraryContext {
  /** Owner ids of customer-only Cable Master cables that may be offered (the quotation's or request's customer). */
  customerMasterIds?: string[];
  /** Quotation versions to leave out (the quotation being worked on). */
  excludeInquiryIds?: string[];
  /** Requests to leave out (the request being built). */
  excludeRequestIds?: string[];
}

export interface CableLibrarySource {
  kind: CableLibrarySourceKind;
  load(ctx: CableLibraryContext): Promise<LibraryCable[]>;
}

function prisma() {
  const db = getPrisma();
  if (!db) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return db;
}

const str = (v: unknown) => (v === null || v === undefined ? undefined : String(v));
const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Nested configurator selections flattened to one bag (first value of a key wins). */
function flatBag(source: unknown, out: Record<string, unknown> = {}, depth = 0): Record<string, unknown> {
  if (!source || typeof source !== 'object' || Array.isArray(source) || depth > 2) return out;
  for (const [k, v] of Object.entries(source as Record<string, unknown>)) {
    if (v === null || v === undefined || v === '') continue;
    if (typeof v === 'object') flatBag(v, out, depth + 1);
    else if (out[k] === undefined) out[k] = v;
  }
  return out;
}

export const CABLE_MASTER_SELECT = {
  materialNumber: true, description: true, conductor: true, cores: true, conductorSize: true, voltage: true, insulation: true,
  screen: true, armour: true, sheath: true, sheathColour: true, standard: true, diameter: true, weight: true, approvalStatus: true,
} satisfies Prisma.CableMasterSelect;

type CableMasterRow = Prisma.CableMasterGetPayload<{ select: typeof CABLE_MASTER_SELECT }>;

export function cableMasterParams(row: CableMasterRow): CableParams {
  return cableParamsFromAttributes(
    {
      conductor: row.conductor, cores: row.cores, conductorSize: row.conductorSize, voltage: row.voltage, insulation: row.insulation,
      screen: row.screen, armour: row.armour, sheath: row.sheath, sheathColour: row.sheathColour, standard: row.standard,
      diameter: Number(row.diameter) > 0 ? str(row.diameter) : undefined, weight: Number(row.weight) > 0 ? str(row.weight) : undefined,
    },
    row.description
  );
}

const cableMasterSource: CableLibrarySource = {
  kind: 'CABLE_MASTER',
  async load(ctx) {
    const owners = ctx.customerMasterIds ?? [];
    const rows = await prisma().cableMaster.findMany({
      where: {
        status: 'ACTIVE',
        OR: [{ visibilityScope: 'GLOBAL' }, ...(owners.length ? [{ ownerCustomerId: { in: owners } }] : [])],
      },
      select: CABLE_MASTER_SELECT,
      take: 20000,
    });
    return rows.map((r) => ({
      source: 'CABLE_MASTER' as const,
      id: r.materialNumber,
      materialNumber: r.materialNumber,
      description: r.description,
      params: cableMasterParams(r),
      reference: r.materialNumber,
      status: r.approvalStatus,
    }));
  },
};

const c2LibrarySource: CableLibrarySource = {
  kind: 'C2_LIBRARY',
  async load() {
    const db = prisma();
    const boms = await db.designBom.findMany({
      where: { status: { not: 'REJECTED' } },
      orderBy: { createdAt: 'desc' },
      take: 2500,
      select: { id: true, materialNumber: true, designation: true, status: true, createdAt: true, importBatchId: true },
    });
    const keys = [...new Set(boms.map((b) => b.materialNumber))];
    const attrs = keys.length
      ? await db.masterSourceAttribute.findMany({
          where: { entityType: 'CableMaster', entityKey: { in: keys } },
          orderBy: { createdAt: 'desc' },
          select: { entityKey: true, attributesJson: true },
        })
      : [];
    const attrByKey = new Map<string, Record<string, unknown>>();
    for (const a of attrs) {
      if (attrByKey.has(a.entityKey)) continue;
      const root = (a.attributesJson && typeof a.attributesJson === 'object' ? a.attributesJson : {}) as Record<string, unknown>;
      attrByKey.set(a.entityKey, flatBag(root.mapped && typeof root.mapped === 'object' ? root.mapped : root));
    }
    return boms.map((b) => ({
      source: 'C2_LIBRARY' as const,
      id: b.id,
      materialNumber: b.materialNumber,
      description: b.designation || b.materialNumber,
      params: cableParamsFromAttributes(attrByKey.get(b.materialNumber) ?? null, b.designation),
      reference: b.materialNumber,
      at: iso(b.createdAt),
      status: b.status,
    }));
  },
};

const quotationSource: CableLibrarySource = {
  kind: 'QUOTATION',
  async load(ctx) {
    const db = prisma();
    const lines = await db.commercialInquiryLine.findMany({
      where: {
        inquiry: { isCurrent: true, status: { not: 'CANCELLED' }, ...(ctx.excludeInquiryIds?.length ? { id: { notIn: ctx.excludeInquiryIds } } : {}) },
        // A VIP request's line is counted once, as the request.
        technicalOfficeRequests: { none: {} },
        status: { not: 'CANCELLED' },
      },
      orderBy: { createdAt: 'desc' },
      take: 3000,
      select: {
        id: true, materialNumber: true, cableDescription: true, configurationPayload: true, createdAt: true,
        inquiry: { select: { id: true, inquiryNumber: true, customerName: true, versionNo: true } },
      },
    });
    const materials = [...new Set(lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m)))];
    const masters = materials.length ? await db.cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: CABLE_MASTER_SELECT }) : [];
    const masterParams = new Map(masters.map((m) => [m.materialNumber, cableMasterParams(m)]));
    return lines.map((l) => {
      const spec = readLineCableSpec(l.configurationPayload);
      const params = cleanCableParams({
        ...readCableParameters(l.cableDescription),
        ...(l.materialNumber ? masterParams.get(l.materialNumber) ?? {} : {}),
        ...(spec?.params ?? {}),
      });
      return {
        source: 'QUOTATION' as const,
        id: l.id,
        materialNumber: l.materialNumber,
        description: l.cableDescription,
        params,
        customerName: l.inquiry.customerName,
        reference: `${l.inquiry.inquiryNumber} · V${l.inquiry.versionNo}`,
        referenceId: l.inquiry.id,
        at: iso(l.createdAt),
      };
    });
  },
};

/** The cable a VIP request asks for: the customer's configurator selections, then the line's own specs. */
export function vipRequestCableParams(configuration: unknown, description: string, lineConfigurationPayload?: unknown): CableParams {
  const spec = readLineCableSpec(lineConfigurationPayload);
  return cleanCableParams({ ...cableParamsFromAttributes(flatBag(configuration), description), ...(spec?.params ?? {}) });
}

const vipRequestSource: CableLibrarySource = {
  kind: 'VIP_REQUEST',
  async load(ctx) {
    const rows = await prisma().technicalOfficeRequest.findMany({
      where: { customCableState: { not: null }, ...(ctx.excludeRequestIds?.length ? { id: { notIn: ctx.excludeRequestIds } } : {}) },
      orderBy: { createdAt: 'desc' },
      take: 2000,
      select: {
        id: true, requestNumber: true, configuration: true, freeTextSpecification: true, reason: true, customer: true, createdAt: true,
        customCableState: true, createdMaterialNumber: true,
        inquiry: { select: { customerName: true } },
        inquiryLine: { select: { cableDescription: true, configurationPayload: true } },
      },
    });
    return rows.map((r) => {
      const description = r.inquiryLine?.cableDescription || r.freeTextSpecification || r.reason || '';
      return {
        source: 'VIP_REQUEST' as const,
        id: r.id,
        materialNumber: r.createdMaterialNumber,
        description,
        params: vipRequestCableParams(r.configuration, description, r.inquiryLine?.configurationPayload),
        customerName: r.inquiry?.customerName ?? r.customer ?? null,
        reference: r.requestNumber,
        referenceId: r.id,
        at: iso(r.createdAt),
        status: r.customCableState,
      };
    });
  },
};

const sources: CableLibrarySource[] = [cableMasterSource, c2LibrarySource, quotationSource, vipRequestSource];

/**
 * The hook for the live C2 link: a source registered here is read with the others (kind C2_LIBRARY), so its
 * cables show in every Rematch and nothing changes for the engineer.
 */
export function registerCableLibrarySource(source: CableLibrarySource): () => void {
  sources.push(source);
  return () => {
    const i = sources.indexOf(source);
    if (i >= 0) sources.splice(i, 1);
  };
}

export async function loadCableLibrary(ctx: CableLibraryContext, kinds?: readonly CableLibrarySourceKind[]): Promise<LibraryCable[]> {
  const wanted = kinds ? sources.filter((s) => kinds.includes(s.kind)) : sources;
  const parts = await Promise.all(wanted.map((s) => s.load(ctx)));
  return parts.flat();
}

/** Every Cable Master cable, a page at a time, for Add cable's "choose from all cables". */
export async function browseCableMaster(
  q: string,
  page: number,
  pageSize: number,
  customerMasterIds: string[]
): Promise<{ total: number; page: number; pageSize: number; cables: Array<{ materialNumber: string; itemCode: string; description: string; params: CableParams }> }> {
  const text = q.trim();
  const where: Prisma.CableMasterWhereInput = {
    status: 'ACTIVE',
    AND: [
      { OR: [{ visibilityScope: 'GLOBAL' }, ...(customerMasterIds.length ? [{ ownerCustomerId: { in: customerMasterIds } }] : [])] },
      ...(text
        ? [{ OR: [{ materialNumber: { contains: text, mode: 'insensitive' as const } }, { itemCode: { contains: text, mode: 'insensitive' as const } }, { description: { contains: text, mode: 'insensitive' as const } }] }]
        : []),
    ],
  };
  const db = prisma();
  const [total, rows] = await Promise.all([
    db.cableMaster.count({ where }),
    db.cableMaster.findMany({ where, orderBy: { materialNumber: 'asc' }, skip: (page - 1) * pageSize, take: pageSize, select: { ...CABLE_MASTER_SELECT, itemCode: true } }),
  ]);
  return { total, page, pageSize, cables: rows.map((r) => ({ materialNumber: r.materialNumber, itemCode: r.itemCode, description: r.description, params: cableMasterParams(r) })) };
}
