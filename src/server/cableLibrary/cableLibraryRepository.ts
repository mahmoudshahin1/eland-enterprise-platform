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
import { QUOTABLE_CABLE_APPROVAL_STATUSES, pendingCableOnLine } from '../../domain/cableLibrary/lineNewCable';
import { compareCableParams, type CableLibrarySourceKind, type LibraryCable } from '../../domain/cableLibrary/cableRematch';

export interface CableLibraryContext {
  /** Owner ids of customer-only Cable Master cables that may be offered (the quotation's or request's customer). */
  customerMasterIds?: string[];
  /** Quotation versions to leave out (the quotation being worked on). */
  excludeInquiryIds?: string[];
  /** Requests to leave out (the request being built). */
  excludeRequestIds?: string[];
  /**
   * Cable Master cables approved (or imported) only: a cable waiting for approval or rejected is not offered.
   * Set for the Technical Office quotation's own actions; the VIP build page leaves it unset (unchanged).
   */
  approvedCableMasterOnly?: boolean;
}

export interface CableLibrarySource {
  kind: CableLibrarySourceKind;
  load(ctx: CableLibraryContext): Promise<LibraryCable[]>;
  /** One cable by its id within the source (picking a rematch result); without it the source is loaded and searched. */
  findById?(id: string, ctx: CableLibraryContext): Promise<LibraryCable | null>;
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

function cableMasterLibraryCable(r: CableMasterRow): LibraryCable {
  return {
    source: 'CABLE_MASTER',
    id: r.materialNumber,
    materialNumber: r.materialNumber,
    description: r.description,
    params: cableMasterParams(r),
    reference: r.materialNumber,
    status: r.approvalStatus,
  };
}

function cableMasterWhere(ctx: CableLibraryContext): Prisma.CableMasterWhereInput {
  const owners = ctx.customerMasterIds ?? [];
  return {
    status: 'ACTIVE',
    ...(ctx.approvedCableMasterOnly ? { approvalStatus: { in: [...QUOTABLE_CABLE_APPROVAL_STATUSES] } } : {}),
    OR: [{ visibilityScope: 'GLOBAL' }, ...(owners.length ? [{ ownerCustomerId: { in: owners } }] : [])],
  };
}

const cableMasterSource: CableLibrarySource = {
  kind: 'CABLE_MASTER',
  async load(ctx) {
    const rows = await prisma().cableMaster.findMany({ where: cableMasterWhere(ctx), select: CABLE_MASTER_SELECT, take: 20000 });
    return rows.map(cableMasterLibraryCable);
  },
  async findById(id, ctx) {
    const row = await prisma().cableMaster.findFirst({ where: { AND: [{ materialNumber: id }, cableMasterWhere(ctx)] }, select: CABLE_MASTER_SELECT });
    return row ? cableMasterLibraryCable(row) : null;
  },
};

const DESIGN_BOM_SELECT = { id: true, materialNumber: true, designation: true, status: true, createdAt: true, importBatchId: true } satisfies Prisma.DesignBomSelect;
type DesignBomRow = Prisma.DesignBomGetPayload<{ select: typeof DESIGN_BOM_SELECT }>;

/** The newest C2 attribute set of each material number (one row per key, read in the database). */
async function latestC2Attributes(keys: string[]): Promise<Map<string, Record<string, unknown>>> {
  const out = new Map<string, Record<string, unknown>>();
  if (keys.length === 0) return out;
  const rows = await prisma().$queryRaw<Array<{ entityKey: string; attributesJson: unknown }>>`
    SELECT DISTINCT ON ("entityKey") "entityKey", "attributesJson"
    FROM "MasterSourceAttribute"
    WHERE "entityType" = 'CableMaster' AND "entityKey" = ANY(${keys})
    ORDER BY "entityKey", "createdAt" DESC`;
  for (const a of rows) {
    const root = (a.attributesJson && typeof a.attributesJson === 'object' ? a.attributesJson : {}) as Record<string, unknown>;
    out.set(a.entityKey, flatBag(root.mapped && typeof root.mapped === 'object' ? root.mapped : root));
  }
  return out;
}

function c2LibraryCable(b: DesignBomRow, attrs: Record<string, unknown> | null): LibraryCable {
  return {
    source: 'C2_LIBRARY',
    id: b.id,
    materialNumber: b.materialNumber,
    description: b.designation || b.materialNumber,
    params: cableParamsFromAttributes(attrs, b.designation),
    reference: b.materialNumber,
    at: iso(b.createdAt),
    status: b.status,
  };
}

const c2LibrarySource: CableLibrarySource = {
  kind: 'C2_LIBRARY',
  async load() {
    const boms = await prisma().designBom.findMany({
      where: { status: { not: 'REJECTED' } },
      orderBy: { createdAt: 'desc' },
      take: 2500,
      select: DESIGN_BOM_SELECT,
    });
    const attrByKey = await latestC2Attributes([...new Set(boms.map((b) => b.materialNumber))]);
    return boms.map((b) => c2LibraryCable(b, attrByKey.get(b.materialNumber) ?? null));
  },
  async findById(id) {
    const bom = await prisma().designBom.findFirst({ where: { id, status: { not: 'REJECTED' } }, select: DESIGN_BOM_SELECT });
    if (!bom) return null;
    const attrs = await latestC2Attributes([bom.materialNumber]);
    return c2LibraryCable(bom, attrs.get(bom.materialNumber) ?? null);
  },
};

const QUOTATION_LINE_SELECT = {
  id: true, materialNumber: true, cableDescription: true, configurationPayload: true, createdAt: true,
  inquiry: { select: { id: true, inquiryNumber: true, customerName: true, versionNo: true } },
} satisfies Prisma.CommercialInquiryLineSelect;
type QuotationLineRow = Prisma.CommercialInquiryLineGetPayload<{ select: typeof QUOTATION_LINE_SELECT }>;

function quotationLineWhere(ctx: CableLibraryContext): Prisma.CommercialInquiryLineWhereInput {
  return {
    inquiry: { isCurrent: true, status: { not: 'CANCELLED' }, ...(ctx.excludeInquiryIds?.length ? { id: { notIn: ctx.excludeInquiryIds } } : {}) },
    // A VIP request's line is counted once, as the request.
    technicalOfficeRequests: { none: {} },
    status: { not: 'CANCELLED' },
  };
}

async function quotationLibraryCables(lines: QuotationLineRow[]): Promise<LibraryCable[]> {
  const materials = [...new Set(lines.map((l) => l.materialNumber).filter((m): m is string => Boolean(m)))];
  const masters = materials.length ? await prisma().cableMaster.findMany({ where: { materialNumber: { in: materials } }, select: CABLE_MASTER_SELECT }) : [];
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
      // A cable not in the master yet is offered by its specs only: its number is used on its own quotation alone.
      materialNumber: pendingCableOnLine(l) ? null : l.materialNumber,
      description: l.cableDescription,
      params,
      customerName: l.inquiry.customerName,
      reference: `${l.inquiry.inquiryNumber} · V${l.inquiry.versionNo}`,
      referenceId: l.inquiry.id,
      at: iso(l.createdAt),
    };
  });
}

const quotationSource: CableLibrarySource = {
  kind: 'QUOTATION',
  async load(ctx) {
    const lines = await prisma().commercialInquiryLine.findMany({ where: quotationLineWhere(ctx), orderBy: { createdAt: 'desc' }, take: 3000, select: QUOTATION_LINE_SELECT });
    return quotationLibraryCables(lines);
  },
  async findById(id, ctx) {
    const line = await prisma().commercialInquiryLine.findFirst({ where: { AND: [{ id }, quotationLineWhere(ctx)] }, select: QUOTATION_LINE_SELECT });
    return line ? (await quotationLibraryCables([line]))[0] : null;
  },
};

/** The cable a VIP request asks for: the customer's configurator selections, then the line's own specs. */
export function vipRequestCableParams(configuration: unknown, description: string, lineConfigurationPayload?: unknown): CableParams {
  const spec = readLineCableSpec(lineConfigurationPayload);
  return cleanCableParams({ ...cableParamsFromAttributes(flatBag(configuration), description), ...(spec?.params ?? {}) });
}

const VIP_REQUEST_SELECT = {
  id: true, requestNumber: true, configuration: true, freeTextSpecification: true, reason: true, customer: true, createdAt: true,
  customCableState: true, createdMaterialNumber: true,
  inquiry: { select: { customerName: true } },
  inquiryLine: { select: { cableDescription: true, configurationPayload: true } },
} satisfies Prisma.TechnicalOfficeRequestSelect;
type VipRequestRow = Prisma.TechnicalOfficeRequestGetPayload<{ select: typeof VIP_REQUEST_SELECT }>;

function vipRequestWhere(ctx: CableLibraryContext): Prisma.TechnicalOfficeRequestWhereInput {
  return { customCableState: { not: null }, ...(ctx.excludeRequestIds?.length ? { id: { notIn: ctx.excludeRequestIds } } : {}) };
}

function vipLibraryCable(r: VipRequestRow): LibraryCable {
  const description = r.inquiryLine?.cableDescription || r.freeTextSpecification || r.reason || '';
  return {
    source: 'VIP_REQUEST',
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
}

const vipRequestSource: CableLibrarySource = {
  kind: 'VIP_REQUEST',
  async load(ctx) {
    const rows = await prisma().technicalOfficeRequest.findMany({ where: vipRequestWhere(ctx), orderBy: { createdAt: 'desc' }, take: 2000, select: VIP_REQUEST_SELECT });
    return rows.map(vipLibraryCable);
  },
  async findById(id, ctx) {
    const row = await prisma().technicalOfficeRequest.findFirst({ where: { AND: [{ id }, vipRequestWhere(ctx)] }, select: VIP_REQUEST_SELECT });
    return row ? vipLibraryCable(row) : null;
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

/** One cable of the library, looked up by id in each source of that kind (not the whole library). */
export async function findLibraryCable(kind: CableLibrarySourceKind, id: string, ctx: CableLibraryContext): Promise<LibraryCable | null> {
  for (const source of sources.filter((s) => s.kind === kind)) {
    const found = source.findById ? await source.findById(id, ctx) : (await source.load(ctx)).find((c) => c.id === id) ?? null;
    if (found) return found;
  }
  return null;
}

export async function loadCableLibrary(ctx: CableLibraryContext, kinds?: readonly CableLibrarySourceKind[]): Promise<LibraryCable[]> {
  const wanted = kinds ? sources.filter((s) => kinds.includes(s.kind)) : sources;
  const parts = await Promise.all(wanted.map((s) => s.load(ctx)));
  return parts.flat();
}

/**
 * The library kept for a short time, for the jobs that read many item lists in a row (an upload's proposals, the rematch after an
 * approved import). Choosing a cable never uses it: the server works that match out from a fresh read. Cleared when an import adds cables.
 */
const LIBRARY_CACHE_MS = 30_000;
const libraryCache = new Map<string, { at: number; library: Promise<LibraryCable[]> }>();

export function clearCableLibraryCache(): void {
  libraryCache.clear();
}

export function loadCableLibraryCached(ctx: CableLibraryContext, kinds?: readonly CableLibrarySourceKind[], nowMs: number = Date.now()): Promise<LibraryCable[]> {
  const key = JSON.stringify([ctx, kinds ?? null]);
  const hit = libraryCache.get(key);
  if (hit && nowMs - hit.at < LIBRARY_CACHE_MS) return hit.library;
  const library = loadCableLibrary(ctx, kinds);
  libraryCache.set(key, { at: nowMs, library });
  // A failed read is not kept.
  library.catch(() => libraryCache.delete(key));
  if (libraryCache.size > 50) libraryCache.delete(libraryCache.keys().next().value as string);
  return library;
}

/** Every Cable Master cable, a page at a time, for Add cable's "choose from all cables". */
export async function browseCableMaster(
  q: string,
  page: number,
  pageSize: number,
  customerMasterIds: string[],
  approvedOnly = false
): Promise<{ total: number; page: number; pageSize: number; cables: Array<{ materialNumber: string; itemCode: string; description: string; params: CableParams }> }> {
  const text = q.trim();
  const where: Prisma.CableMasterWhereInput = {
    status: 'ACTIVE',
    ...(approvedOnly ? { approvalStatus: { in: [...QUOTABLE_CABLE_APPROVAL_STATUSES] } } : {}),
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

export interface CableSearchCriteria {
  /** Material number, item code, customer code or a word of the description. */
  q?: string;
  /** Parameter filters; every one given must be met. */
  params?: CableParams;
}

export interface CableSearchHit {
  materialNumber: string;
  itemCode: string;
  customerCode: string;
  description: string;
  params: CableParams;
}

/**
 * Manual search (R13-9, rule 3): Cable Master cables by material number, item code, customer code or parameters, ACTIVE and in the
 * quotation's scope (shared cables plus the customer's own; approved ones only when `approvedOnly`). The text part is filtered in the
 * database; the parameter filters are applied to the parameters the one parser and the cable's columns give, so "4x240 Cu" finds a cable
 * however its columns are written. Results are paged and come in material number order. Nothing here binds anything.
 */
export async function searchCableMaster(
  criteria: CableSearchCriteria,
  page: number,
  pageSize: number,
  customerMasterIds: string[],
  approvedOnly: boolean
): Promise<{ total: number; page: number; pageSize: number; hits: CableSearchHit[] }> {
  const text = (criteria.q ?? '').trim();
  const where: Prisma.CableMasterWhereInput = {
    status: 'ACTIVE',
    ...(approvedOnly ? { approvalStatus: { in: [...QUOTABLE_CABLE_APPROVAL_STATUSES] } } : {}),
    AND: [
      { OR: [{ visibilityScope: 'GLOBAL' }, ...(customerMasterIds.length ? [{ ownerCustomerId: { in: customerMasterIds } }] : [])] },
      ...(text
        ? [{ OR: [{ materialNumber: { contains: text, mode: 'insensitive' as const } }, { itemCode: { contains: text, mode: 'insensitive' as const } }, { customerCode: { contains: text, mode: 'insensitive' as const } }, { description: { contains: text, mode: 'insensitive' as const } }] }]
        : []),
    ],
  };
  const filters = cleanCableParams(criteria.params);
  const db = prisma();
  if (Object.keys(filters).length === 0) {
    const [total, rows] = await Promise.all([
      db.cableMaster.count({ where }),
      db.cableMaster.findMany({ where, orderBy: { materialNumber: 'asc' }, skip: (page - 1) * pageSize, take: pageSize, select: { ...CABLE_MASTER_SELECT, itemCode: true, customerCode: true } }),
    ]);
    return { total, page, pageSize, hits: rows.map((r) => ({ materialNumber: r.materialNumber, itemCode: r.itemCode, customerCode: r.customerCode, description: r.description, params: cableMasterParams(r) })) };
  }
  // With parameter filters the candidates (at most 5000 after the text filter) are read and filtered here, then paged.
  const rows = await db.cableMaster.findMany({ where, orderBy: { materialNumber: 'asc' }, take: 5000, select: { ...CABLE_MASTER_SELECT, itemCode: true, customerCode: true } });
  const hits = rows
    .map((r) => ({ r, params: cableMasterParams(r) }))
    .filter(({ params }) => {
      const c = compareCableParams(filters, params);
      // Every stated filter must be met: nothing differs and nothing is unknown.
      return c.differences.length === 0 && c.unknown.length === 0;
    })
    .map(({ r, params }) => ({ materialNumber: r.materialNumber, itemCode: r.itemCode, customerCode: r.customerCode, description: r.description, params }));
  return { total: hits.length, page, pageSize, hits: hits.slice((page - 1) * pageSize, page * pageSize) };
}
