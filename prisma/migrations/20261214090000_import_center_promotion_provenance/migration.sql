-- Import Center Task 9: promotion outcome per staged row, component raw-material link, and
-- (importBatchId, sourceRowId) uniqueness so a retried/resumed promotion can never duplicate rows.
-- Additive only: nullable columns and new unique indexes (NULL sourceRowId values stay distinct).

ALTER TABLE "ImportSourceRow" ADD COLUMN "promotionOutcome" TEXT;
ALTER TABLE "ImportSourceRow" ADD COLUMN "promotionReason" TEXT;
CREATE INDEX "ImportSourceRow_batchId_promotionOutcome_idx" ON "ImportSourceRow"("batchId", "promotionOutcome");

ALTER TABLE "DesignBomItem" ADD COLUMN "rawMaterialCode" TEXT;
ALTER TABLE "ManufacturingBomLine" ADD COLUMN "rawMaterialCode" TEXT;

CREATE UNIQUE INDEX "PutUpDrum_importBatchId_sourceRowId_key" ON "PutUpDrum"("importBatchId", "sourceRowId");
CREATE UNIQUE INDEX "MaterialDrumUsage_importBatchId_sourceRowId_key" ON "MaterialDrumUsage"("importBatchId", "sourceRowId");
CREATE UNIQUE INDEX "DesignBomItem_importBatchId_sourceRowId_key" ON "DesignBomItem"("importBatchId", "sourceRowId");
CREATE UNIQUE INDEX "ManufacturingBomLine_importBatchId_sourceRowId_key" ON "ManufacturingBomLine"("importBatchId", "sourceRowId");
