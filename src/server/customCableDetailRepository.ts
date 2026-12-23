/**
 * Read model for the Technical Office request drawer: request, cable specs, BOM, comments, engineer
 * history and elapsed-time summary. Visibility is delegated to getCustomCableRequest (404 outside scope).
 */

import { bomLinesCostingReads } from './bomVersionRepository';
import { cableVersionIdOfLine, loadPinnedCableVersion } from './cableVersions/cableVersionService';
import { getPrisma } from './db';
import type { RequestActor } from './auth';
import { getCustomCableRequest, type CustomCableRequestView } from './customCableRequestRepository';
import { listRequestComments, type RequestCommentView } from './requestCommentRepository';
import { computeRequestSlaTimeline, stampsFromEvents, type RequestSlaTimeline } from '../domain/requestSlaTimeline';
import { customCableActorFrom } from '../domain/customCableWorkflow';
import { inquiryCostingDefaults, type CostingInputDefaults } from './costing/costingInputOverrides';

export interface CustomCableDetailBomLine {
  rawMaterialCode: string;
  rawMaterialName: string | null;
  quantity: number;
  unit: string;
  processStage: string;
  bomVersion: number;
}

export interface CustomCableEngineerHistoryEntry {
  at: string;
  action: string;
  byName: string | null;
  holderUserId: string | null;
  holderName: string | null;
}

export interface CustomCableDetail {
  request: CustomCableRequestView & { vip: boolean };
  cable: {
    materialNumber: string;
    outerDiameterMm: number;
    weightKgKm: number;
    approvalStatus: string;
    attributes: Record<string, string | null>;
    description: string;
    itemCode: string;
    specificationCode: string;
    parameters: Record<string, string>;
  } | null;
  bom: CustomCableDetailBomLine[];
  /**
   * What `bom` shows: the line's own BOM version (its cable version's), the one in force, or the cable's only version when none is written
   * (ONLY); NONE_IN_FORCE: several or unapproved versions and none in force, so these are all its lines. Null without a cable or lines.
   */
  bomVersion: { versionNo: number; basis: 'LINE' | 'IN_FORCE' | 'ONLY' } | { versionNo: null; basis: 'NONE_IN_FORCE' } | null;
  comments: RequestCommentView[];
  engineer: { userId: string | null; name: string | null };
  engineerHistory: CustomCableEngineerHistoryEntry[];
  timestamps: { openedAt: string; assignedAt: string | null; submittedForApprovalAt: string | null; approvedAt: string | null };
  sla: RequestSlaTimeline;
  /** Prefill of the costing form (Costing and administrators only): inquiry currency, date, LME and the active currencies. */
  costingInputs: (CostingInputDefaults & { currencies: string[] }) | null;
}

async function loadCostingInputs(inquiryId: string | null): Promise<CostingInputDefaults & { currencies: string[] }> {
  const prisma = getPrisma();
  const [inquiry, currencies] = await Promise.all([
    inquiryId
      ? prisma?.commercialInquiry.findUnique({ where: { id: inquiryId }, select: { currency: true, inquiryDate: true, commercialMetadata: true } })
      : Promise.resolve(null),
    prisma?.costingCurrency.findMany({ where: { status: 'ACTIVE' }, orderBy: { code: 'asc' }, select: { code: true } }) ?? Promise.resolve([]),
  ]);
  const defaults = inquiryCostingDefaults(inquiry ?? { currency: 'USD', inquiryDate: null, commercialMetadata: null });
  const codes = currencies.map((c) => c.code);
  return { ...defaults, currencies: codes.includes(defaults.currency) ? codes : [defaults.currency, ...codes] };
}

const HISTORY_ACTIONS = ['assign', 'take', 'release', 'return_to_engineer', 'mark_cable_created'];
const iso = (value: Date | string | null | undefined) => (value == null ? null : new Date(value).toISOString());

/** A quotation line reads the BOM of its own cable version; without one, what Costing reads (bomVersionRepository decides and says which). */
async function bomShown<T extends { cableMaterialNumber: string; bomVersion: number }>(
  lines: T[],
  materialNumber: string | null,
  lineId: string | null
): Promise<{ rows: T[]; bomVersion: CustomCableDetail['bomVersion'] }> {
  if (!materialNumber) return { rows: [], bomVersion: null };
  const own = await loadPinnedCableVersion(materialNumber, await cableVersionIdOfLine(lineId, materialNumber));
  if (own?.bomVersionNo != null) return { rows: lines.filter((l) => l.bomVersion === own.bomVersionNo), bomVersion: { versionNo: own.bomVersionNo, basis: 'LINE' } };
  const rows = await bomLinesCostingReads(lines, [materialNumber]);
  const first = rows[0];
  if (!first) return { rows, bomVersion: null };
  if (first.noVersionInForce) return { rows, bomVersion: { versionNo: null, basis: 'NONE_IN_FORCE' } };
  return { rows, bomVersion: { versionNo: first.bomVersion, basis: first.versionInForce == null ? 'ONLY' : 'IN_FORCE' } };
}

export async function getCustomCableDetail(requestId: string, actor: RequestActor): Promise<CustomCableDetail> {
  const prisma = getPrisma();
  if (!prisma) throw Object.assign(new Error('Database is not configured.'), { code: 'DB_UNAVAILABLE' });
  const request = await getCustomCableRequest(requestId, actor);

  const [events, comments, cable, allBomRows, mapping] = await Promise.all([
    prisma.technicalOfficeRequestEvent.findMany({
      where: { requestId: request.id },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true, metadata: true, changedByUserName: true },
    }),
    listRequestComments(request.id, actor).catch(() => [] as RequestCommentView[]),
    request.createdMaterialNumber
      ? prisma.cableMaster.findUnique({
          where: { materialNumber: request.createdMaterialNumber },
          select: { materialNumber: true, diameter: true, weight: true, approvalStatus: true, description: true, itemCode: true },
        })
      : Promise.resolve(null),
    request.createdMaterialNumber
      ? prisma.cableBomLine.findMany({
          where: { cableMaterialNumber: request.createdMaterialNumber },
          orderBy: { createdAt: 'asc' },
          include: { rawMaterial: { select: { description: true } } },
        })
      : Promise.resolve([]),
    request.createdMaterialNumber
      ? prisma.cableEngineeringMapping.findFirst({ where: { materialNumber: request.createdMaterialNumber, isCurrent: true } })
      : Promise.resolve(null),
  ]);

  const { rows: bomRows, bomVersion } = await bomShown(allBomRows, request.createdMaterialNumber, request.lineId);

  // Holder names for the reassignment history (older events without metadata simply have no entries).
  const history = events.flatMap((e) => {
    const meta = (e.metadata && typeof e.metadata === 'object' ? e.metadata : null) as { action?: string; holderUserId?: string | null } | null;
    return meta?.action && HISTORY_ACTIONS.includes(meta.action)
      ? [{ at: e.createdAt, action: meta.action, byName: e.changedByUserName, holderUserId: meta.holderUserId ?? null }]
      : [];
  });
  const holderIds = [...new Set(history.map((h) => h.holderUserId).filter((id): id is string => Boolean(id)))];
  const users = holderIds.length
    ? await prisma.userAccount.findMany({ where: { id: { in: holderIds } }, select: { id: true, fullName: true } })
    : [];
  const nameOf = new Map(users.map((u) => [u.id, u.fullName]));

  const imported = ((request.configuration as { importedCable?: { specificationCode?: string; parameters?: Record<string, string> } } | null)
    ?.importedCable ?? {}) as { specificationCode?: string; parameters?: Record<string, string> };

  const capabilities = customCableActorFrom(actor);
  const costingCapable = capabilities.canWorkCosting || capabilities.canApproveCosting;
  const stamps = stampsFromEvents(events, { openedAt: request.createdAt, approvedAt: request.approvedAt });
  const attributes: Record<string, string | null> = mapping
    ? {
        family: mapping.family, voltage: mapping.voltage, standard: mapping.standard, conductor: mapping.conductor,
        conductorSize: mapping.conductorSize, cores: mapping.cores, insulation: mapping.insulation, screen: mapping.screen,
        armour: mapping.armour, sheath: mapping.sheath, sheathColour: mapping.sheathColour, coreColour: mapping.coreColour,
      }
    : {};

  return {
    request: { ...request, vip: request.processCode === 'VIP_FAST_TRACK' },
    cable: cable
      ? {
          materialNumber: cable.materialNumber,
          outerDiameterMm: Number(cable.diameter),
          weightKgKm: Number(cable.weight),
          approvalStatus: cable.approvalStatus,
          attributes,
          description: cable.description,
          itemCode: cable.itemCode,
          specificationCode: imported.specificationCode ?? '',
          parameters: imported.parameters ?? {},
        }
      : null,
    bom: bomRows.map((b) => ({
      rawMaterialCode: b.rawMaterialCode,
      rawMaterialName: b.rawMaterial?.description ?? null,
      quantity: Number(b.consumption),
      unit: b.uom,
      processStage: b.processStage,
      bomVersion: b.bomVersion,
    })),
    bomVersion,
    comments,
    engineer: { userId: request.holderUserId, name: request.holderName },
    engineerHistory: history.map((h) => ({
      at: h.at.toISOString(),
      action: h.action,
      byName: h.byName,
      holderUserId: h.holderUserId,
      holderName: h.holderUserId ? nameOf.get(h.holderUserId) ?? null : null,
    })),
    timestamps: {
      openedAt: request.createdAt,
      assignedAt: iso(stamps.assignedAt),
      submittedForApprovalAt: iso(stamps.submittedForApprovalAt),
      approvedAt: request.approvedAt,
    },
    sla: computeRequestSlaTimeline(stamps),
    costingInputs: costingCapable ? await loadCostingInputs(request.inquiryId) : null,
  };
}
