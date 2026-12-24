// Import Center: batch rollback (Task 9, policy P11).
//
// Promotion tables are batch-scoped (importBatchId in every unique key), so rolling a batch back is
// exact: delete the rows this batch inserted, restore the SourceMaterial rows it updated from their
// before-images (ImportRecordLink), and re-point ImportDatasetVersion at the previous batch.
// CableMaster / DrumMaster / RawMaterial are never touched -- promotion never writes them (P1).

import { getPrisma } from '../db';
import { issue } from '../../platform/errors/domainError';
import type { RequestActor } from '../auth';
import { appendServerAuditTx } from '../serverAudit';
import { assertTransition } from './lifecycle';

export interface RollbackSummary {
  deleted: Record<string, number>;
  restoredSourceMaterials: number;
  datasetsRepointed: string[];
  datasetsRemoved: string[];
}

export async function rollbackBatch(batchId: string, actor: RequestActor): Promise<RollbackSummary> {
  const prisma = getPrisma();
  if (!prisma) throw issue('DATA_REQUIRED', 'PostgreSQL is not configured or not reachable.');
  const peek = await prisma.importBatch.findUnique({ where: { id: batchId }, select: { lifecycleStatus: true } });
  if (!peek || peek.lifecycleStatus === null) throw issue('NOT_FOUND', 'Import Center batch not found.');

  return prisma.$transaction(
    async (tx) => {
      // Concurrency guard: lock the batch row, then re-read its status under the lock. A second
      // rollback (worker retry, double click) blocks here until the first commits, then finds the
      // batch ROLLED_BACK and is refused by assertTransition -- it can never run twice.
      await tx.$queryRaw`SELECT id FROM "ImportBatch" WHERE id = ${batchId} FOR UPDATE`;
      const batch = (await tx.importBatch.findUnique({ where: { id: batchId } }))!;
      assertTransition(batch.lifecycleStatus as never, 'ROLLED_BACK');
      const deleted: Record<string, number> = {};
      // Children first (DesignBomItem also cascades from DesignBom, but counting it explicitly is clearer).
      deleted.DesignBomItem = (await tx.designBomItem.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.DesignBom = (await tx.designBom.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.ManufacturingBomLine = (await tx.manufacturingBomLine.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.Routing = (await tx.routing.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.PutUpDrum = (await tx.putUpDrum.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.MaterialDrumUsage = (await tx.materialDrumUsage.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.CablePutUp = (await tx.cablePutUp.deleteMany({ where: { importBatchId: batchId } })).count;
      deleted.MasterSourceAttribute = (await tx.masterSourceAttribute.deleteMany({ where: { importBatchId: batchId } })).count;

      // SourceMaterial rows this batch UPDATED: restore the before-image.
      const links = await tx.importRecordLink.findMany({
        where: { batchId, entityType: 'SourceMaterial', operation: 'UPDATE', rolledBackAt: null },
      });
      for (const link of links) {
        const before = link.beforeJson as { isCableMaster: boolean; kind: string } | null;
        if (before) {
          await tx.sourceMaterial.updateMany({ where: { materialNumber: link.entityId }, data: { isCableMaster: before.isCableMaster, kind: before.kind } });
        }
        await tx.importRecordLink.update({ where: { id: link.id }, data: { rolledBackAt: new Date() } });
      }

      // SourceMaterial rows first seen by this batch and not referenced by any other batch's rows.
      deleted.SourceMaterial = await tx.$executeRaw`
        DELETE FROM "SourceMaterial" sm
        WHERE sm."firstSeenBatchId" = ${batchId}
          AND NOT EXISTS (SELECT 1 FROM "DesignBom" x WHERE x."materialNumber" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "Routing" x WHERE x."materialNumber" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "ManufacturingBomLine" x WHERE x."materialNumber" = sm."materialNumber" OR x."componentNo" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "DesignBomItem" x WHERE x."componentNo" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "MaterialDrumUsage" x WHERE x."materialNumber" = sm."materialNumber")
          AND NOT EXISTS (SELECT 1 FROM "CablePutUp" x WHERE x."cableMaterialNumber" = sm."materialNumber")`;

      // Datasets this batch made active: point back at the previous batch (or drop the pointer).
      const datasetsRepointed: string[] = [];
      const datasetsRemoved: string[] = [];
      const active = await tx.importDatasetVersion.findMany({ where: { activeBatchId: batchId } });
      for (const d of active) {
        // A previous pointer that names a batch which has itself been rolled back is a dead end:
        // drop the dataset pointer instead of re-activating rolled-back data.
        const prev = d.previousBatchId
          ? await tx.importBatch.findUnique({ where: { id: d.previousBatchId }, select: { lifecycleStatus: true } })
          : null;
        if (d.previousBatchId && prev?.lifecycleStatus !== 'ROLLED_BACK') {
          await tx.importDatasetVersion.update({
            where: { dataType: d.dataType },
            data: { activeBatchId: d.previousBatchId, previousBatchId: null, activatedAt: new Date(), activatedById: actor.id || actor.email || null },
          });
          datasetsRepointed.push(d.dataType);
        } else {
          await tx.importDatasetVersion.delete({ where: { dataType: d.dataType } });
          datasetsRemoved.push(d.dataType);
        }
      }

      await tx.importSourceRow.updateMany({
        where: { batchId, promotionOutcome: { in: ['PROMOTED', 'UNCHANGED'] } },
        data: { promotionOutcome: 'ROLLED_BACK', committedAt: null },
      });

      const summary: RollbackSummary = { deleted, restoredSourceMaterials: links.length, datasetsRepointed, datasetsRemoved };
      const row = await tx.importBatch.update({
        where: { id: batchId },
        data: { lifecycleStatus: 'ROLLED_BACK', stageLabel: 'ROLLED_BACK', rolledBackAt: new Date(), rollbackSummary: summary as unknown as object },
      });
      await appendServerAuditTx(tx, {
        actorId: actor.id || actor.email || null,
        actorName: actor.name || actor.email || null,
        entity: 'ImportBatch',
        entityId: row.batchNumber,
        action: 'IMPORT_ROLLBACK',
        newValue: { lifecycleStatus: 'ROLLED_BACK', from: batch.lifecycleStatus, ...summary },
      });
      return summary;
    },
    { timeout: 600_000, maxWait: 30_000 }
  );
}
