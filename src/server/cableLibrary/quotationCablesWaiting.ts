/**
 * The cables built on a quotation's line ("Save as new cable") in the one approval queue (Technical Office, Cable import), beside the uploads:
 * each with its quotation, its design and its BOM, decided there once. The quotation goes on meanwhile. The button on the line is a shortcut to
 * the same decision (approveQuotationLineCable). And how many cables wait for a person's decision, whatever door they came through.
 */
import type { PrismaClient } from '@prisma/client';
import { getPrisma } from '../db';
import type { RequestActor } from '../auth';
import { CABLE_ATTRIBUTE_KEYS } from '../../domain/cableWorkbook';
import { QUOTATION_CABLE_BATCH_PREFIX, parseQuotationCableBatch, pendingCableOnLine, type LineNewCable } from '../../domain/cableLibrary/lineNewCable';
import { cableMasterRightsOf, type CableMasterRights } from './cableMasterRights';
import { importedCablesToDecide } from './importedCablesWaiting';

export interface QuotationCableWaiting {
  materialNumber: string;
  description: string;
  inquiryId: string;
  inquiryNumber: string;
  customerName: string;
  lineId: string;
  lineNumber: number;
  builtBy: string | null;
  builtAt: string | null;
  /** The cable as it is now: sent back with the decision, so a cable saved again since is not decided unseen. */
  cableUpdatedAt: string;
  diameterMm: number;
  weightKgKm: number;
  attributes: Record<string, string>;
  bomLines: Array<{ rawMaterialCode: string; description: string | null; consumption: number; uom: string; stage: string }>;
  /** Whether the reader decides it; when not, why. */
  canDecide: boolean;
  cannotDecide: string | null;
}

/** Who built these cables, by material number: kept with the line since a Section Head decides for the own team, before that in the audit trail. */
export async function buildersOf(prisma: Pick<PrismaClient, 'auditEvent'>, records: readonly LineNewCable[]): Promise<Map<string, string | null>> {
  const out = new Map<string, string | null>(records.map((r) => [r.materialNumber, r.builtByUserId ?? null]));
  const unknown = [...out].filter(([, id]) => !id).map(([m]) => m);
  if (unknown.length === 0) return out;
  const events = await prisma.auditEvent.findMany({ where: { entity: 'CableMaster', entityId: { in: unknown }, action: { in: ['CREATE_QUOTATION_CABLE', 'UPDATE_QUOTATION_CABLE'] } }, orderBy: { at: 'asc' }, select: { entityId: true, actorId: true } });
  for (const e of events) out.set(e.entityId, e.actorId);
  return out;
}

async function waitingLines(prisma: PrismaClient) {
  const cables = await prisma.cableMaster.findMany({
    where: { approvalStatus: 'PENDING_TO_APPROVAL', sourceBatch: { startsWith: QUOTATION_CABLE_BATCH_PREFIX } },
    select: { materialNumber: true, description: true, sourceBatch: true, updatedAt: true, diameter: true, weight: true, ...(Object.fromEntries(CABLE_ATTRIBUTE_KEYS.map((k) => [k, true])) as Record<(typeof CABLE_ATTRIBUTE_KEYS)[number], true>) },
    orderBy: { createdAt: 'asc' },
  });
  const builtOn = new Map(cables.flatMap((c) => (parseQuotationCableBatch(c.sourceBatch) ? [[parseQuotationCableBatch(c.sourceBatch)!.lineId, c] as const] : [])));
  const lines = builtOn.size
    ? await prisma.commercialInquiryLine.findMany({
        where: { id: { in: [...builtOn.keys()] } },
        select: { id: true, lineNumber: true, materialNumber: true, configurationPayload: true, inquiry: { select: { id: true, inquiryNumber: true, customerName: true } } },
      })
    : [];
  return lines.flatMap((line) => {
    const cable = builtOn.get(line.id)!;
    const record = pendingCableOnLine(line);
    // A returned one is with its engineer until it is saved again.
    return record?.materialNumber === cable.materialNumber && !record.returned ? [{ line, cable, record }] : [];
  });
}

export async function cablesWaitingOnQuotations(prisma: PrismaClient, rights: CableMasterRights): Promise<QuotationCableWaiting[]> {
  const waiting = await waitingLines(prisma);
  if (waiting.length === 0) return [];
  const builders = await buildersOf(prisma, waiting.map((w) => w.record));
  const bom = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: { in: waiting.map((w) => w.cable.materialNumber) }, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, select: { cableMaterialNumber: true, rawMaterialCode: true, consumption: true, uom: true, processStage: true } });
  const materials = new Map((await prisma.rawMaterial.findMany({ where: { code: { in: [...new Set(bom.map((b) => b.rawMaterialCode))] } }, select: { code: true, description: true } })).map((m) => [m.code, m.description]));
  return waiting.map(({ line, cable, record }): QuotationCableWaiting => {
    const gate = rights.of(builders.get(cable.materialNumber) ?? null);
    return {
      materialNumber: cable.materialNumber, description: cable.description, inquiryId: line.inquiry.id, inquiryNumber: line.inquiry.inquiryNumber, customerName: line.inquiry.customerName, lineId: line.id, lineNumber: line.lineNumber,
      builtBy: record.builtBy, builtAt: record.builtAt, cableUpdatedAt: cable.updatedAt.toISOString(), diameterMm: Number(cable.diameter), weightKgKm: Number(cable.weight),
      attributes: Object.fromEntries(CABLE_ATTRIBUTE_KEYS.map((k) => [k, cable[k] ?? '']).filter(([, v]) => v)),
      bomLines: bom.filter((b) => b.cableMaterialNumber === cable.materialNumber).map((b) => ({ rawMaterialCode: b.rawMaterialCode, description: materials.get(b.rawMaterialCode) ?? null, consumption: Number(b.consumption), uom: b.uom, stage: b.processStage || 'OTHER' })),
      canDecide: gate.allowed, cannotDecide: gate.reason,
    };
  });
}

/** The cables waiting in the queue that this person may decide, each counted once. */
export async function countCablesToDecide(actor: RequestActor): Promise<number> {
  const prisma = getPrisma();
  if (!prisma) return 0;
  const rights = await cableMasterRightsOf(actor);
  // An administrator decides none, but sees on the manager's dashboard how many wait.
  const counts = (by: string | null) => rights.of(by).allowed || !rights.any.allowed;
  const [rows, built] = await Promise.all([prisma.cableImportRow.findMany({ where: { status: 'PENDING_APPROVAL' }, select: { materialNumber: true, batch: { select: { uploadedByUserId: true } } } }), waitingLines(prisma)]);
  const builders = await buildersOf(prisma, built.map((w) => w.record));
  return new Set([
    ...(await importedCablesToDecide(prisma, actor, rights)),
    ...rows.filter((r) => counts(r.batch.uploadedByUserId)).map((r) => r.materialNumber.toUpperCase()),
    ...built.filter((w) => counts(builders.get(w.cable.materialNumber) ?? null)).map((w) => w.cable.materialNumber.toUpperCase()),
  ]).size;
}
