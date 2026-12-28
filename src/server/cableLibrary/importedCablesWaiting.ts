/**
 * Cables that came with a Master Data import (screen, worker or `npm run import:masters`) and wait in the Cable Master for the Technical
 * Office manager or a Section Head (owner decision, 28 Dec 2026): the list by file, and the one decision on a file or on picked cables.
 * An import has no engineer behind it, so any Section Head with a team may decide it; an engineer never. Every rule is checked here.
 */
import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import type { RequestActor } from '../auth';
import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import { CABLE_IMPORT_REFUSED, CABLE_WAITS_AFTER_IMPORT } from '../../domain/cableMasterApproval';
import { canSeeCableImports, type ImportDecisionGate } from '../../domain/cableLibrary/cableImport';
import { validateEnglishOnlyText } from '../../domain/englishOnlyValidation';
import { stampOfficialImportedMasterValidation } from '../governanceRepository';
import { appendServerAuditTx } from '../serverAudit';
import { createUserNotification } from '../userNotificationService';
import { activeCableApprovers, tellCableApprovers } from './cableApprovers';
import { cableMasterRightsOf, type CableMasterRights } from './cableMasterRights';

const LINK = '/internal/technical-office?tab=cable-import';

export interface ImportedCableWaiting {
  materialNumber: string;
  description: string;
  diameterMm: number | null;
  weightKgKm: number | null;
  bomLines: number;
}

export interface ImportedCablesBatch {
  batchId: string;
  fileName: string;
  importedBy: string;
  importedAt: string;
  cables: ImportedCableWaiting[];
  /** What the reader saw: sent back with the approval. */
  fingerprint: string;
  canDecide: boolean;
  cannotDecide: string | null;
}

function db(): PrismaClient {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  return prisma;
}

const rolesOf = (actor: RequestActor): string[] => [...(actor.roles ?? []), ...(actor.role ? [actor.role] : [])];

const gateFor = (rights: CableMasterRights, actor: RequestActor, importedByUserId: string | null): ImportDecisionGate =>
  importedByUserId && importedByUserId === actor.id ? rights.own : rights.any;

/** Who ran each import, by batch number (the import's own audit entry). */
async function importersOf(prisma: PrismaClient, batchNumbers: string[]): Promise<Map<string, string | null>> {
  const events = await prisma.auditEvent.findMany({ where: { entity: 'CableMaster', action: 'IMPORT', entityId: { in: batchNumbers } }, select: { entityId: true, actorId: true } });
  return new Map(events.map((e) => [e.entityId as string, e.actorId]));
}

export async function importedCablesWaiting(prisma: PrismaClient, actor: RequestActor, rights: CableMasterRights): Promise<ImportedCablesBatch[]> {
  const cables = await prisma.cableMaster.findMany({
    where: { approvalStatus: CABLE_WAITS_AFTER_IMPORT },
    orderBy: { materialNumber: 'asc' },
    select: { materialNumber: true, description: true, diameter: true, weight: true, updatedAt: true },
  });
  if (cables.length === 0) return [];
  const numbers = cables.map((c) => c.materialNumber);
  const [links, bom] = await Promise.all([
    prisma.importRecordLink.findMany({
      where: { entityType: 'CableMaster', operation: 'CREATE', rolledBackAt: null, entityId: { in: numbers } },
      orderBy: { createdAt: 'asc' },
      select: { entityId: true, batch: { select: { batchNumber: true, sourceFile: true, importedBy: true, importedDate: true } } },
    }),
    prisma.cableBomLine.findMany({ where: { cableMaterialNumber: { in: numbers }, status: 'ACTIVE' }, orderBy: { id: 'asc' }, select: { cableMaterialNumber: true, rawMaterialCode: true, consumption: true, uom: true } }),
  ]);
  const batchOf = new Map(links.map((l) => [l.entityId, l.batch]));
  const bomOf = new Map<string, string[]>();
  for (const l of bom) bomOf.set(l.cableMaterialNumber, [...(bomOf.get(l.cableMaterialNumber) ?? []), `${l.rawMaterialCode}:${l.consumption}:${l.uom}`]);
  const importers = await importersOf(prisma, [...new Set(links.map((l) => l.batch.batchNumber))]);
  const groups = new Map<string, typeof cables>();
  for (const c of cables) {
    const key = batchOf.get(c.materialNumber)?.batchNumber ?? 'UNKNOWN';
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups].map(([batchId, own]): ImportedCablesBatch => {
    const batch = batchOf.get(own[0].materialNumber);
    const gate = gateFor(rights, actor, importers.get(batchId) ?? null);
    const seen = createHash('sha256');
    for (const c of own) seen.update(`${c.materialNumber}|${c.updatedAt.getTime()}|${(bomOf.get(c.materialNumber) ?? []).join(',')}\n`);
    return {
      batchId,
      fileName: batch?.sourceFile ?? 'Master Data import',
      importedBy: batch?.importedBy ?? 'Not recorded',
      importedAt: (batch?.importedDate ?? own[0].updatedAt).toISOString(),
      cables: own.map((c) => ({
        materialNumber: c.materialNumber,
        description: c.description,
        diameterMm: c.diameter == null ? null : Number(c.diameter),
        weightKgKm: c.weight == null ? null : Number(c.weight),
        bomLines: (bomOf.get(c.materialNumber) ?? []).length,
      })),
      fingerprint: seen.digest('hex'),
      canDecide: gate.allowed,
      cannotDecide: gate.reason,
    };
  });
}

/** The waiting cables this person decides (an administrator, who decides none, sees how many wait). */
export async function importedCablesToDecide(prisma: PrismaClient, actor: RequestActor, rights: CableMasterRights): Promise<string[]> {
  return (await importedCablesWaiting(prisma, actor, rights)).filter((b) => b.canDecide || !rights.any.allowed).flatMap((b) => b.cables.map((c) => c.materialNumber.toUpperCase()));
}

/** The BOM of one waiting cable, for who looks before approving. */
export async function importedCableBom(materialNumber: string, actor: RequestActor) {
  if (!canSeeCableImports(rolesOf(actor))) throw issue('UNAUTHORIZED', 'Only the Technical Office uses the cable import.');
  const prisma = db();
  const cable = await prisma.cableMaster.findFirst({ where: { materialNumber, approvalStatus: CABLE_WAITS_AFTER_IMPORT }, select: { materialNumber: true } });
  if (!cable) throw issue('NOT_FOUND', `Cable ${materialNumber} does not wait for approval any more.`);
  const lines = await prisma.cableBomLine.findMany({ where: { cableMaterialNumber: materialNumber, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, select: { rawMaterialCode: true, consumption: true, uom: true, processStage: true } });
  const names = new Map((await prisma.rawMaterial.findMany({ where: { code: { in: lines.map((l) => l.rawMaterialCode) } }, select: { code: true, description: true } })).map((m) => [m.code, m.description]));
  return { materialNumber, lines: lines.map((l) => ({ rawMaterialCode: l.rawMaterialCode, description: names.get(l.rawMaterialCode) ?? null, consumption: Number(l.consumption), uom: l.uom, stage: l.processStage || 'OTHER' })) };
}

export interface ImportedCablesDecision {
  batchId: string;
  decision: 'APPROVE' | 'REJECT';
  cables: string[];
}

/** Approve or reject a file's waiting cables, or only the picked ones. An approval names what was seen; a rejection needs a reason. */
export async function decideImportedCables(
  batchId: string,
  body: { decision?: unknown; reason?: unknown; materialNumbers?: unknown; fingerprint?: unknown },
  actor: RequestActor
): Promise<ImportedCablesDecision> {
  if (!actor.id) throw issue('UNAUTHORIZED', 'Sign in is required.');
  const rights = await cableMasterRightsOf(actor);
  if (!rights.any.allowed) throw issue('UNAUTHORIZED', rights.any.reason ?? 'Only a Technical Office manager or Section Head approves a cable.');
  const decision = String(body.decision ?? '').toUpperCase();
  if (decision !== 'APPROVE' && decision !== 'REJECT') throw issue('VALIDATION_FAILED', 'Choose Approve or Reject.');
  const checked = validateEnglishOnlyText(body.reason ?? '', 'Reason');
  if (checked.ok === false) throw issue('VALIDATION_FAILED', checked.message);
  const reason = checked.value.trim().slice(0, 500);
  if (decision === 'REJECT' && !reason) throw issue('VALIDATION_FAILED', 'Write why these cables are rejected.');

  const prisma = db();
  const batch = (await importedCablesWaiting(prisma, actor, rights)).find((b) => b.batchId === batchId);
  if (!batch) throw issue('CONFLICT', 'These cables were decided a moment ago. Refresh the list.');
  if (!batch.canDecide) throw issue('UNAUTHORIZED', batch.cannotDecide ?? 'You cannot decide these cables.');
  if (decision === 'APPROVE' && body.fingerprint !== batch.fingerprint) throw issue('CONFLICT', 'These cables changed after you opened the list. Nothing was approved. Look at them again.');
  const waiting = new Set(batch.cables.map((c) => c.materialNumber));
  const picked = Array.isArray(body.materialNumbers) ? [...new Set(body.materialNumbers.map(String))] : null;
  if (picked && (picked.length === 0 || picked.some((m) => !waiting.has(m)))) throw issue('CONFLICT', 'A picked cable does not wait in this import any more. Nothing was changed. Refresh the list.');
  const cables = picked ?? [...waiting];

  await prisma.$transaction(async (tx) => {
    const { count } = await tx.cableMaster.updateMany({
      where: { materialNumber: { in: cables }, approvalStatus: CABLE_WAITS_AFTER_IMPORT },
      data: { approvalStatus: decision === 'APPROVE' ? 'APPROVED' : CABLE_IMPORT_REFUSED, updatedBy: actor.name || actor.email || null },
    });
    if (count !== cables.length) throw issue('CONFLICT', 'Somebody else decided some of these cables a moment ago. Nothing was changed. Refresh the list.');
    await appendServerAuditTx(tx, {
      actorId: actor.id,
      actorName: actor.name || actor.email,
      entity: 'ImportBatch',
      entityId: batchId,
      action: decision === 'APPROVE' ? 'IMPORTED_CABLES_APPROVED' : 'IMPORTED_CABLES_REJECTED',
      newValue: { fileName: batch.fileName, cables, reason: reason || null },
      message: `${cables.length} imported cable(s) ${decision === 'APPROVE' ? 'approved' : 'rejected'}`,
    });
  });
  // The engineering mapping and the governed BOM carry the approver's name. Safe to repeat: costing does the same for a cable that lacks it.
  if (decision === 'APPROVE') await stampOfficialImportedMasterValidation({ materialNumbers: cables, actor: { id: actor.id, name: actor.name, email: actor.email }, sourceFile: batch.fileName, batchNumber: batchId, approving: true });

  const importer = (await importersOf(prisma, [batchId])).get(batchId);
  if (importer && importer !== actor.id && (await prisma.userAccount.count({ where: { id: importer } }))) {
    await createUserNotification({
      userAccountId: importer,
      title: decision === 'APPROVE' ? 'Imported cables approved' : 'Imported cables rejected',
      message: `${batch.fileName}: ${cables.length} cable${cables.length === 1 ? '' : 's'} ${decision === 'APPROVE' ? 'approved' : 'rejected'}${reason ? `. Reason: ${reason}` : ''}.`,
      eventCode: decision === 'APPROVE' ? 'CABLE_IMPORT_APPROVED' : 'CABLE_IMPORT_REJECTED',
      entityType: 'ImportBatch',
      entityId: batchId,
    });
  }
  return { batchId, decision, cables };
}

/** After an import: the managers and the Section Heads hear that cables wait. A notice that fails never stops the import. */
export async function tellImportedCablesWait(actor: { id?: string; name?: string }, input: { batchId: string; fileName: string; cables: number }): Promise<void> {
  try {
    const prisma = db();
    const heads = await prisma.userAccount.findMany({
      where: { isTechnicalOfficeSectionHead: true, isActive: true, isLocked: false, status: 'ACTIVE', userType: 'internal' },
      select: { id: true, email: true },
    });
    const people = new Map([...(await activeCableApprovers()), ...heads].map((p) => [p.id, p]));
    await tellCableApprovers(actor as RequestActor, {
      title: 'Imported cables waiting for approval',
      message: `${actor.name || 'An administrator'} imported ${input.cables} new cable${input.cables === 1 ? '' : 's'} from ${input.fileName}. They cannot be used or priced before a Technical Office manager or Section Head approves them.`,
      eventCode: 'CABLE_IMPORT_PENDING',
      entityType: 'ImportBatch',
      entityId: input.batchId,
      link: LINK,
    }, [...people.values()]);
  } catch (err) {
    console.error('[cable approval] the approvers were not told of an import', err);
  }
}
