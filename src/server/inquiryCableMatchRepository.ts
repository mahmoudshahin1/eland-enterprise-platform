/**
 * Option 1 & Uploaded Cables backend repository (T14, T16, T17):
 * - Builds CableSpec candidates from promoted DesignBom + DesignBomItem (+ MasterSourceAttribute enrichment)
 * - Suggests & persists top-N InquiryLineCableMatch rows with real similarity() scores & compareRows() evidence
 * - Links / rejects matches with TechnicalOfficeRequestEvent + AuditEvent trails
 * - Provides read-only Uploaded Cables query with reverse inquiry lookup for BOM:VIEW users
 */
import { Prisma } from '@prisma/client';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { issue } from '../platform/errors/domainError';
import { hasPermission } from '../domain/rbacEngine';
import { customCableActorFrom } from '../domain/customCableWorkflow';
import { assertCanProcessTechnicalOffice } from './rbac';
import { appendServerAudit } from './serverAudit';
import { resolveActorVisibility } from './orgStructureRepository';
import { assertRequestInScope } from './technicalOfficeVisibilityWhere';
import { attributesFromDescription, type ComparedAttribute } from '../domain/nearestCable';
import {
  buildCableSpecFromInquiryLine,
  designBomToCustomCablePrefill,
  rankDesignBomCandidates,
  type CustomCableMatchPrefill,
  type DesignBomSpecInput,
  type MatchedFieldsBreakdown,
} from '../domain/designBomCableMatch';

function requirePrisma() {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

/**
 * RBAC check for Uploaded Cables / Matching screen (plan §9):
 * Gated by BOM / ENGINEERING VIEW permissions (never masterData), denying customers and unauthenticated callers.
 */
export function assertCanViewUploadedCables(actor: RequestActor): void {
  if (!actor.id && !actor.email && !actor.name) {
    throw issue('UNAUTHORIZED', 'Sign in is required to view uploaded cables.');
  }
  if (actor.userType === 'customer') {
    throw issue('UNAUTHORIZED', 'Customer users cannot view Technical Office uploaded cables.');
  }
  if (actor.permissionCodes && actor.permissionCodes.length > 0) {
    const allowed =
      hasPermission(actor, 'BOM', 'BOM_CONFLICT', 'VIEW') ||
      hasPermission(actor, 'ENGINEERING', 'MAPPING', 'VIEW');
    if (!allowed) throw issue('UNAUTHORIZED', 'BOM:VIEW or ENGINEERING:VIEW permission is required.');
    return;
  }
  const caps = customCableActorFrom(actor);
  if (!caps.canWorkTechnicalOffice) {
    throw issue('UNAUTHORIZED', 'Your role cannot view Technical Office uploaded cables.');
  }
}

export function assertCanManageInquiryCableMatch(actor: RequestActor): void {
  assertCanProcessTechnicalOffice(actor);
}

function extractMasterAttributes(rawAttrJson: unknown): {
  overrides: Partial<Record<ComparedAttribute, string | null>>;
  diameterMm: number | null;
  weightKgKm: number | null;
} {
  const root = rawAttrJson && typeof rawAttrJson === 'object' ? (rawAttrJson as Record<string, unknown>) : null;
  const mapped =
    root?.mapped && typeof root.mapped === 'object' ? (root.mapped as Record<string, unknown>) : root;
  if (!mapped) return { overrides: {}, diameterMm: null, weightKgKm: null };
  const overrides: Partial<Record<ComparedAttribute, string | null>> = {};
  for (const k of ['voltage', 'standard', 'cores', 'conductor', 'conductorSize', 'insulation', 'screen', 'armour', 'sheath', 'sheathColour'] as ComparedAttribute[]) {
    if (mapped[k] != null && String(mapped[k]).trim()) overrides[k] = String(mapped[k]).trim();
  }
  const d = Number(mapped.diameter);
  const w = Number(mapped.weight);
  return {
    overrides,
    diameterMm: Number.isFinite(d) && d > 0 ? d : null,
    weightKgKm: Number.isFinite(w) && w > 0 ? w : null,
  };
}

async function loadEnrichmentByMaterial(materialNumbers: string[]) {
  const prisma = requirePrisma();
  const unique = [...new Set(materialNumbers.filter(Boolean))];
  if (unique.length === 0) return new Map<string, ReturnType<typeof extractMasterAttributes>>();
  const attrs = await prisma.masterSourceAttribute.findMany({
    where: { entityType: 'CableMaster', entityKey: { in: unique } },
    orderBy: { createdAt: 'desc' },
    select: { entityKey: true, attributesJson: true },
  });
  const map = new Map<string, ReturnType<typeof extractMasterAttributes>>();
  for (const row of attrs) {
    if (!map.has(row.entityKey)) map.set(row.entityKey, extractMasterAttributes(row.attributesJson));
  }
  return map;
}

async function loadScopedRequest(requestId: string, actor: RequestActor) {
  const prisma = requirePrisma();
  const row = await prisma.technicalOfficeRequest.findFirst({
    where: { OR: [{ id: requestId }, { requestNumber: requestId }] },
    include: {
      inquiryLine: {
        select: {
          id: true,
          inquiryId: true,
          lineNumber: true,
          materialNumber: true,
          cableDescription: true,
          configurationPayload: true,
        },
      },
      inquiry: { select: { id: true, inquiryNumber: true, customerName: true } },
    },
  });
  if (!row) throw issue('NOT_FOUND', `Technical Office request ${requestId} not found.`);
  assertRequestInScope(await resolveActorVisibility(actor), row);
  return row;
}

export interface UploadedCableRowDto {
  id: string;
  importBatchId: string;
  materialNumber: string;
  variant: string;
  designation: string | null;
  type: string | null;
  status: string | null;
  sourceInquiryLineId: string | null;
  createdAt: string;
  itemCount: number;
  attributes: Partial<Record<ComparedAttribute, string>>;
  statusChip: 'approved' | 'matched' | 'pending' | 'rejected' | 'unresolved';
  linkedInquiries: Array<{
    matchId: string;
    matchStatus: string;
    matchScore: number | null;
    inquiryLineId: string;
    inquiryId: string | null;
    inquiryNumber: string | null;
    lineNumber: number | null;
    customerName: string | null;
    requestId: string | null;
    requestNumber: string | null;
  }>;
}

export async function listUploadedDesignBoms(
  actor: RequestActor,
  query: { q?: string; status?: string; from?: string; to?: string; page?: number; pageSize?: number } = {}
): Promise<{ rows: UploadedCableRowDto[]; total: number; page: number; pageSize: number }> {
  assertCanViewUploadedCables(actor);
  const prisma = requirePrisma();
  const page = Math.max(1, Number(query.page) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
  const q = (query.q || '').trim();
  const statusFilter = (query.status || 'all').trim().toLowerCase();

  const whereAnd: Prisma.DesignBomWhereInput[] = [];
  if (q) {
    whereAnd.push({
      OR: [
        { materialNumber: { contains: q, mode: 'insensitive' } },
        { designation: { contains: q, mode: 'insensitive' } },
      ],
    });
  }
  if (query.from || query.to) {
    const createdAt: Prisma.DateTimeFilter = {};
    if (query.from && !Number.isNaN(Date.parse(query.from))) createdAt.gte = new Date(query.from);
    if (query.to && !Number.isNaN(Date.parse(query.to))) createdAt.lte = new Date(query.to);
    if (createdAt.gte || createdAt.lte) whereAnd.push({ createdAt });
  }
  if (statusFilter === 'unlinked') {
    whereAnd.push({
      status: { not: 'REJECTED' },
      cableMatches: { none: { status: 'LINKED' } },
    });
  } else if (statusFilter === 'matched') {
    whereAnd.push({ cableMatches: { some: { status: 'LINKED' } } });
  } else if (statusFilter === 'approved') {
    whereAnd.push({ status: 'APPROVED' });
  } else if (statusFilter === 'rejected') {
    whereAnd.push({ status: 'REJECTED' });
  } else if (statusFilter === 'pending') {
    whereAnd.push({
      status: { notIn: ['APPROVED', 'REJECTED'] },
      cableMatches: { none: { status: 'LINKED' }, some: { status: 'SUGGESTED' } },
    });
  }

  const where: Prisma.DesignBomWhereInput = whereAnd.length ? { AND: whereAnd } : {};
  const [total, boms] = await Promise.all([
    prisma.designBom.count({ where }),
    prisma.designBom.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { materialNumber: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: {
        _count: { select: { items: true } },
        cableMatches: {
          orderBy: { updatedAt: 'desc' },
          include: {
            inquiryLine: {
              select: {
                id: true,
                lineNumber: true,
                inquiry: { select: { id: true, inquiryNumber: true, customerName: true } },
                technicalOfficeRequests: { select: { id: true, requestNumber: true }, take: 1, orderBy: { createdAt: 'desc' } },
              },
            },
          },
        },
      },
    }),
  ]);

  const rows: UploadedCableRowDto[] = boms.map((bom) => {
    const upperStatus = String(bom.status || '').toUpperCase();
    const hasLinked = bom.cableMatches.some((m) => m.status === 'LINKED');
    const hasSuggested = bom.cableMatches.some((m) => m.status === 'SUGGESTED');
    const statusChip: UploadedCableRowDto['statusChip'] =
      upperStatus === 'REJECTED'
        ? 'rejected'
        : upperStatus === 'APPROVED'
          ? 'approved'
          : hasLinked
            ? 'matched'
            : hasSuggested
              ? 'pending'
              : 'unresolved';

    return {
      id: bom.id,
      importBatchId: bom.importBatchId,
      materialNumber: bom.materialNumber,
      variant: bom.variant,
      designation: bom.designation,
      type: bom.type,
      status: bom.status,
      sourceInquiryLineId: bom.sourceInquiryLineId,
      createdAt: bom.createdAt.toISOString(),
      itemCount: bom._count.items,
      attributes: attributesFromDescription(bom.designation || ''),
      statusChip,
      linkedInquiries: bom.cableMatches.map((m) => ({
        matchId: m.id,
        matchStatus: m.status,
        matchScore: m.matchScore,
        inquiryLineId: m.inquiryLineId,
        inquiryId: m.inquiryLine.inquiry?.id ?? null,
        inquiryNumber: m.inquiryLine.inquiry?.inquiryNumber ?? null,
        lineNumber: m.inquiryLine.lineNumber ?? null,
        customerName: m.inquiryLine.inquiry?.customerName ?? null,
        requestId: m.inquiryLine.technicalOfficeRequests[0]?.id ?? null,
        requestNumber: m.inquiryLine.technicalOfficeRequests[0]?.requestNumber ?? null,
      })),
    };
  });

  return { rows, total, page, pageSize };
}

export interface RequestCableMatchDto {
  id: string;
  inquiryLineId: string;
  source: string;
  designBomId: string | null;
  cableMasterMaterialNumber: string | null;
  materialNumber: string | null;
  designation: string | null;
  variant: string | null;
  designBomStatus: string | null;
  matchScore: number | null;
  matchPercent: number | null;
  matchedFields: MatchedFieldsBreakdown | null;
  status: string;
  linkedByUserId: string | null;
  linkedAt: string | null;
  bomItemCount: number;
  prefill: CustomCableMatchPrefill | null;
}

function presentMatchRow(
  m: {
    id: string;
    inquiryLineId: string;
    source: string;
    designBomId: string | null;
    cableMasterMaterialNumber: string | null;
    matchScore: number | null;
    matchedFields: unknown;
    status: string;
    linkedByUserId: string | null;
    linkedAt: Date | null;
    designBom: {
      id: string;
      materialNumber: string;
      designation: string | null;
      variant: string;
      status: string | null;
      sourceInquiryLineId: string | null;
      items: Array<{
        position: string;
        rawMaterialCode: string | null;
        componentNo: string | null;
        componentDesignation: string | null;
        componentType: string | null;
        layerPart: string | null;
        elementCount: unknown;
      }>;
    } | null;
  },
  enrichment?: ReturnType<typeof extractMasterAttributes>
): RequestCableMatchDto {
  const mf = (m.matchedFields && typeof m.matchedFields === 'object' ? m.matchedFields : null) as MatchedFieldsBreakdown | null;
  const prefill = m.designBom
    ? designBomToCustomCablePrefill({
        id: m.designBom.id,
        materialNumber: m.designBom.materialNumber,
        designation: m.designBom.designation,
        variant: m.designBom.variant,
        status: m.designBom.status,
        sourceInquiryLineId: m.designBom.sourceInquiryLineId,
        items: m.designBom.items,
        attributeOverrides: enrichment?.overrides,
        diameterMm: enrichment?.diameterMm,
        weightKgKm: enrichment?.weightKgKm,
      })
    : null;
  return {
    id: m.id,
    inquiryLineId: m.inquiryLineId,
    source: m.source,
    designBomId: m.designBomId,
    cableMasterMaterialNumber: m.cableMasterMaterialNumber,
    materialNumber: m.designBom?.materialNumber ?? m.cableMasterMaterialNumber ?? null,
    designation: m.designBom?.designation ?? null,
    variant: m.designBom?.variant ?? null,
    designBomStatus: m.designBom?.status ?? null,
    matchScore: m.matchScore,
    matchPercent: m.matchScore != null ? Math.round(m.matchScore * 100) : null,
    matchedFields: mf,
    status: m.status,
    linkedByUserId: m.linkedByUserId,
    linkedAt: m.linkedAt ? m.linkedAt.toISOString() : null,
    bomItemCount: m.designBom?.items.length ?? 0,
    prefill,
  };
}

export async function getMatchesForRequest(requestId: string, actor: RequestActor): Promise<RequestCableMatchDto[]> {
  assertCanViewUploadedCables(actor);
  const req = await loadScopedRequest(requestId, actor);
  if (!req.inquiryLineId) return [];
  const prisma = requirePrisma();
  const rows = await prisma.inquiryLineCableMatch.findMany({
    where: { inquiryLineId: req.inquiryLineId },
    orderBy: [{ status: 'asc' }, { matchScore: 'desc' }, { updatedAt: 'desc' }],
    include: { designBom: { include: { items: { orderBy: { position: 'asc' } } } } },
  });
  const mats = rows.map((r) => r.designBom?.materialNumber || '').filter(Boolean);
  const enrich = await loadEnrichmentByMaterial(mats);
  return rows.map((r) => presentMatchRow(r, r.designBom ? enrich.get(r.designBom.materialNumber) : undefined));
}

export async function suggestMatchesForRequest(
  requestId: string,
  actor: RequestActor,
  opts: { limit?: number } = {}
): Promise<{ inquiryLineId: string; matches: RequestCableMatchDto[] }> {
  assertCanManageInquiryCableMatch(actor);
  const req = await loadScopedRequest(requestId, actor);
  if (!req.inquiryLineId || !req.inquiryLine) {
    throw issue('VALIDATION_FAILED', 'This request is not linked to an inquiry line.');
  }
  const prisma = requirePrisma();
  const existingMatches = await prisma.inquiryLineCableMatch.findMany({
    where: { inquiryLineId: req.inquiryLineId },
    select: { id: true, designBomId: true, status: true },
  });
  const rejectedBomIds = new Set(existingMatches.filter((m) => m.status === 'REJECTED' && m.designBomId).map((m) => m.designBomId!));
  const linkedBomIds = new Set(existingMatches.filter((m) => m.status === 'LINKED' && m.designBomId).map((m) => m.designBomId!));

  const candidates = await prisma.designBom.findMany({
    where: { status: { not: 'REJECTED' } },
    take: 2500,
    orderBy: { createdAt: 'desc' },
    include: { items: true },
  });
  const enrich = await loadEnrichmentByMaterial(candidates.map((c) => c.materialNumber));
  const targetSpec = buildCableSpecFromInquiryLine({
    cableDescription: req.inquiryLine.cableDescription,
    configurationPayload: req.inquiryLine.configurationPayload,
    requestConfiguration: req.configuration,
  });

  const specInputs: DesignBomSpecInput[] = candidates
    .filter((c) => !rejectedBomIds.has(c.id))
    .map((c) => {
      const e = enrich.get(c.materialNumber);
      return {
        id: c.id,
        materialNumber: c.materialNumber,
        designation: c.designation,
        variant: c.variant,
        status: c.status,
        sourceInquiryLineId: c.sourceInquiryLineId,
        items: c.items,
        attributeOverrides: e?.overrides,
        diameterMm: e?.diameterMm,
        weightKgKm: e?.weightKgKm,
      };
    });

  const ranked = rankDesignBomCandidates(targetSpec, specInputs, { limit: opts.limit ?? 10 });
  await prisma.$transaction(async (tx) => {
    await tx.inquiryLineCableMatch.deleteMany({
      where: { inquiryLineId: req.inquiryLineId!, status: 'SUGGESTED' },
    });
    for (const r of ranked) {
      if (linkedBomIds.has(r.designBomId)) {
        await tx.inquiryLineCableMatch.updateMany({
          where: { inquiryLineId: req.inquiryLineId!, designBomId: r.designBomId, status: 'LINKED' },
          data: {
            matchScore: r.matchScore,
            matchedFields: r.matchedFields as unknown as Prisma.InputJsonValue,
          },
        });
        continue;
      }
      await tx.inquiryLineCableMatch.create({
        data: {
          inquiryLineId: req.inquiryLineId!,
          source: 'DESIGN_BOM_IMPORT',
          designBomId: r.designBomId,
          cableMasterMaterialNumber: r.materialNumber,
          matchScore: r.matchScore,
          matchedFields: r.matchedFields as unknown as Prisma.InputJsonValue,
          status: 'SUGGESTED',
        },
      });
    }
  });

  return {
    inquiryLineId: req.inquiryLineId,
    matches: await getMatchesForRequest(requestId, actor),
  };
}

export async function linkMatchToRequest(
  requestId: string,
  matchId: string,
  actor: RequestActor
): Promise<RequestCableMatchDto> {
  assertCanManageInquiryCableMatch(actor);
  const req = await loadScopedRequest(requestId, actor);
  if (!req.inquiryLineId) {
    throw issue('VALIDATION_FAILED', 'This request is not linked to an inquiry line.');
  }
  const prisma = requirePrisma();
  const match = await prisma.inquiryLineCableMatch.findUnique({
    where: { id: matchId },
    include: { designBom: { include: { items: { orderBy: { position: 'asc' } } } } },
  });
  if (!match || match.inquiryLineId !== req.inquiryLineId) {
    throw issue('NOT_FOUND', `Match ${matchId} not found for request ${requestId}.`);
  }
  if (match.status === 'REJECTED' || String(match.designBom?.status || '').toUpperCase() === 'REJECTED') {
    throw issue('CONFLICT', 'Rejected cable candidates cannot be linked.');
  }

  const actorName = actor.name || actor.email || null;
  const now = new Date();
  const updated = await prisma.$transaction(async (tx) => {
    await tx.inquiryLineCableMatch.updateMany({
      where: { inquiryLineId: req.inquiryLineId!, status: 'LINKED', id: { not: match.id } },
      data: { status: 'SUGGESTED', linkedByUserId: null, linkedAt: null },
    });
    const row = await tx.inquiryLineCableMatch.update({
      where: { id: match.id },
      data: { status: 'LINKED', linkedByUserId: actor.id, linkedAt: now },
      include: { designBom: { include: { items: { orderBy: { position: 'asc' } } } } },
    });
    const label = row.designBom?.materialNumber || row.cableMasterMaterialNumber || row.id;
    const scorePct = row.matchScore != null ? ` (${Math.round(row.matchScore * 100)}% match)` : '';
    await tx.technicalOfficeRequestEvent.create({
      data: {
        requestId: req.id,
        fromCanonicalStatus: req.canonicalStatus,
        toCanonicalStatus: req.canonicalStatus,
        fromDisplayStatus: req.displayStatus,
        toDisplayStatus: req.displayStatus,
        changedByUserId: actor.id,
        changedByUserName: actorName,
        notes: `Linked cable candidate ${label}${scorePct}`,
        metadata: {
          action: 'link_match',
          matchId: row.id,
          designBomId: row.designBomId,
          materialNumber: row.designBom?.materialNumber ?? row.cableMasterMaterialNumber ?? null,
          matchScore: row.matchScore,
        },
      },
    });
    return row;
  });

  await appendServerAudit({
    actorId: actor.id,
    actorName,
    entity: 'InquiryLineCableMatch',
    entityId: updated.id,
    action: 'INQUIRY_LINE_CABLE_MATCH_LINKED',
    newValue: {
      requestNumber: req.requestNumber,
      inquiryLineId: req.inquiryLineId,
      designBomId: updated.designBomId,
      materialNumber: updated.designBom?.materialNumber ?? updated.cableMasterMaterialNumber,
      matchScore: updated.matchScore,
    },
    message: `Linked cable match ${updated.designBom?.materialNumber ?? updated.id} to ${req.requestNumber}`,
  });

  const mats = updated.designBom ? [updated.designBom.materialNumber] : [];
  const enrich = await loadEnrichmentByMaterial(mats);
  return presentMatchRow(updated, updated.designBom ? enrich.get(updated.designBom.materialNumber) : undefined);
}

export async function rejectMatchForRequest(
  requestId: string,
  matchId: string,
  actor: RequestActor
): Promise<RequestCableMatchDto> {
  assertCanManageInquiryCableMatch(actor);
  const req = await loadScopedRequest(requestId, actor);
  if (!req.inquiryLineId) {
    throw issue('VALIDATION_FAILED', 'This request is not linked to an inquiry line.');
  }
  const prisma = requirePrisma();
  const match = await prisma.inquiryLineCableMatch.findUnique({
    where: { id: matchId },
    include: { designBom: { include: { items: { orderBy: { position: 'asc' } } } } },
  });
  if (!match || match.inquiryLineId !== req.inquiryLineId) {
    throw issue('NOT_FOUND', `Match ${matchId} not found for request ${requestId}.`);
  }
  const updated = await prisma.inquiryLineCableMatch.update({
    where: { id: match.id },
    data: { status: 'REJECTED' },
    include: { designBom: { include: { items: { orderBy: { position: 'asc' } } } } },
  });
  return presentMatchRow(updated);
}
