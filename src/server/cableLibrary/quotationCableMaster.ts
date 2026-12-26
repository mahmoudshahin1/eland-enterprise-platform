/**
 * Cables uploaded on a quotation, on their way to the Cable Master. The quotation uses them at once; the master takes them only when a
 * Technical Office manager or Section Head adds them.
 *
 *   a new cable          is written as a cable waiting for approval, seen by no customer, and becomes a shared cable when it is added;
 *   another BOM or weight of a cable that is there   is written as a PROPOSED version only that quotation reads; adding it makes it the
 *                        next version of the cable, and the lines that used it follow it. The master's own version is never touched before.
 */
import { Prisma } from '@prisma/client';
import type { RequestActor } from '../auth';
import { issue } from '../../platform/errors/domainError';
import { normalizeBomStage } from '../../domain/customCableBom';
import { CABLE_VISIBILITY_GLOBAL } from '../../domain/cableVisibility';
import { ensureFirstBomVersion, nextBomVersionNo } from '../cableVersions/bomVersionEnsure';
import { followPublishedDraft } from '../cableVersions/cableVersionService';
import { IMPORT_BATCH_PREFIX } from './cableImportApply';

type Tx = Prisma.TransactionClient;
type Row = { batchId: string; materialNumber: string; existingMaterial: boolean };

const upper = (s: string) => s.toUpperCase();

/** Which of these import rows are of cables that are still waiting themselves, and what that means for approving each. */
export async function pendingMasters(db: Pick<Tx, 'cableMaster'>, rows: readonly Row[]) {
  const cables = rows.length
    ? await db.cableMaster.findMany({ where: { materialNumber: { in: [...new Set(rows.map((r) => r.materialNumber))] }, approvalStatus: 'PENDING_TO_APPROVAL' }, select: { materialNumber: true, sourceBatch: true } })
    : [];
  const batchOf = new Map(cables.map((c) => [upper(c.materialNumber), c.sourceBatch]));
  /** The waiting cable is the one this very row brought. */
  const isOwn = (r: Row) => !r.existingMaterial && batchOf.get(upper(r.materialNumber)) === `${IMPORT_BATCH_PREFIX}${r.batchId}`;
  return {
    isOwn,
    /** The cable the row meets in the master: none, when what is there is the row's own waiting cable. */
    masterFor: (r: Row, master: string | null) => (isOwn(r) ? null : master),
    blockers: (r: Row): string[] => (r.existingMaterial && batchOf.has(upper(r.materialNumber)) ? [`Cable ${r.materialNumber} came with another upload and is not in the Cable Master yet. Add that one first.`] : []),
  };
}

/** The waiting cables of these rows become shared cables of the master. Uploads of the same cable on other quotations, changing nothing, are settled with them. */
export async function publishQuotationCables(tx: Tx, rows: ReadonlyArray<Row & { id: string }>, actor: RequestActor): Promise<void> {
  if (rows.length === 0) return;
  const numbers = rows.map((r) => r.materialNumber);
  const by = actor.name || actor.email || null;
  const { count } = await tx.cableMaster.updateMany({ where: { materialNumber: { in: numbers }, approvalStatus: 'PENDING_TO_APPROVAL' }, data: { approvalStatus: 'APPROVED', visibilityScope: CABLE_VISIBILITY_GLOBAL, ownerCustomerId: null, updatedBy: by } });
  if (count !== rows.length) throw issue('CONFLICT', 'A cable was added to the master by someone else a moment ago. Look at it again.');
  const same = (await tx.cableImportRow.findMany({ where: { materialNumber: { in: numbers }, status: 'PENDING_APPROVAL', existingMaterial: true, batch: { inquiryId: { not: null } }, tds: { none: { status: 'PENDING_APPROVAL' } } }, select: { id: true, batchId: true, proposedChange: true } }))
    .filter((r) => Object.keys((r.proposedChange as object | null) ?? {}).length === 0);
  if (same.length === 0) return;
  const stamp = { decidedByUserId: actor.id ?? null, decidedByName: by, decidedAt: new Date() };
  await tx.cableImportRow.updateMany({ where: { id: { in: same.map((r) => r.id) } }, data: { status: 'APPROVED_APPLIED', ...stamp } });
  await tx.cableImportBatch.updateMany({ where: { id: { in: same.map((r) => r.batchId) }, rows: { none: { status: 'PENDING_APPROVAL' } } }, data: { status: 'APPROVED', ...stamp } });
}

/** After a proposed version was added to the master: the lines that used it read the same design and BOM as the cable's own version. */
export async function followApprovedProposal(tx: Tx, rowId: string, materialNumber: string): Promise<void> {
  const lines = await tx.commercialInquiryLine.findMany({ where: { cableImportRowId: rowId, materialNumber, cableVersion: { status: 'PROPOSED' } }, select: { cableVersionId: true }, distinct: ['cableVersionId'] });
  for (const l of lines) await followPublishedDraft(tx, materialNumber, l.cableVersionId!);
}

export interface ProposedDesign {
  materialNumber: string;
  weightKgKm: number | null;
  diameterMm: number | null;
  /** Null: the BOM is the master's, only the figures differ. */
  bom: ReadonlyArray<{ rawMaterialCode: string; consumption: number; uom: string }> | null;
  batchId: string;
}

/** The version one quotation uses while the master keeps its own: never current, never read by another quotation. Returns its id. */
export async function writeProposedVersion(tx: Tx, design: ProposedDesign, actor: RequestActor): Promise<string> {
  const { materialNumber, batchId } = design;
  const by = actor.name || actor.email || null;
  await tx.$queryRaw`SELECT "materialNumber" FROM "CableMaster" WHERE "materialNumber" = ${materialNumber} FOR NO KEY UPDATE`;
  // The master's own BOM is written down as a version first, so nothing reads the proposed lines by mistake.
  const own = await ensureFirstBomVersion(tx, materialNumber);
  let bomVersionId = own?.id ?? null;
  if (design.bom) {
    if (!own && (await tx.cableBomLine.count({ where: { cableMaterialNumber: materialNumber } })) > 0) {
      throw issue('INVALID_STATE', `The BOM versions of cable ${materialNumber} are not settled in the Cable Master, so another BOM cannot be kept beside them. Use the master's BOM.`);
    }
    const versionNo = await nextBomVersionNo(tx, materialNumber);
    const created = await tx.bomVersion.create({ data: { cableMaterialNumber: materialNumber, versionNo, label: 'Uploaded on a quotation', status: 'DRAFT', source: 'CABLE_IMPORT', sourceJobId: batchId }, select: { id: true } });
    await tx.cableBomLine.createMany({
      data: design.bom.map((l) => ({ cableMaterialNumber: materialNumber, rawMaterialCode: l.rawMaterialCode, consumption: new Prisma.Decimal(l.consumption), uom: l.uom.toLowerCase(), bomVersion: versionNo, processStage: normalizeBomStage(''), sourceBatch: `${IMPORT_BATCH_PREFIX}${batchId}` })),
    });
    bomVersionId = created.id;
  }
  const figures = JSON.stringify({ ...(design.weightKgKm ? { weight: design.weightKgKm } : {}), ...(design.diameterMm ? { diameter: design.diameterMm } : {}) });
  const [version] = await tx.$queryRaw<Array<{ id: string }>>`
    INSERT INTO "CableVersion" ("id", "cableMaterialNumber", "versionNo", "validFrom", "validTo", "status", "snapshot", "bomVersionId", "reason", "createdBy", "sourceBatch")
    SELECT 'cv_' || replace(gen_random_uuid()::text, '-', ''), c."materialNumber", (SELECT COALESCE(MAX(v."versionNo"), 0) + 1 FROM "CableVersion" v WHERE v."cableMaterialNumber" = c."materialNumber"),
           date_trunc('milliseconds', now()), date_trunc('milliseconds', now()), 'PROPOSED', r13_cable_snapshot(c) || ${figures}::jsonb, ${bomVersionId}, 'Uploaded on a quotation, not in the Cable Master yet', ${by}, ${`${IMPORT_BATCH_PREFIX}${batchId}`}
    FROM "CableMaster" c WHERE c."materialNumber" = ${materialNumber}
    RETURNING "id"`;
  if (!version) throw issue('CONFLICT', `Cable ${materialNumber} is no longer in the Cable Master.`);
  return version.id;
}
