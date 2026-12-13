-- R-4: the "Drums Used per Cable" sheet is keyed by SAP material number (a cable OR a
-- semi-finished material), so the promotion table is named for materials, not cables. It has no FK
-- to CableMaster (plan D8). Data-preserving rename; the table was never deployed to the
-- application database.
ALTER TABLE "CableDrumUsage" RENAME TO "MaterialDrumUsage";
ALTER INDEX "CableDrumUsage_pkey" RENAME TO "MaterialDrumUsage_pkey";
ALTER INDEX "CableDrumUsage_importBatchId_idx" RENAME TO "MaterialDrumUsage_importBatchId_idx";
ALTER INDEX "CableDrumUsage_materialNumber_idx" RENAME TO "MaterialDrumUsage_materialNumber_idx";
ALTER INDEX "CableDrumUsage_drumCode_idx" RENAME TO "MaterialDrumUsage_drumCode_idx";
