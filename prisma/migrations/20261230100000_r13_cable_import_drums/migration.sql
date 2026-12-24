-- R13-14.6: drums in the cable import. Additive: three new tables; nothing existing is changed.
--
--   "CableImportDrumRow"        one row of the "Drums" sheet of an import (Drum Master data), waiting for approval. Used nowhere.
--   "CableImportCableDrumRow"   one row of the "Cable drums" sheet (which cable goes on which drum), waiting for approval. Used nowhere.
--   "CableDrum"                 the approved drum list of a cable, history kept (SUPERSEDED, never deleted while the cable exists). At most
--                               one CURRENT default per cable (partial unique index). Only a suggestion on a quotation.
--
-- Rollback (the staged rows and the approved drum lists are lost; drums written to "DrumMaster" stay; run in this order):
--   DROP TABLE "CableDrum";
--   DROP TABLE "CableImportCableDrumRow";
--   DROP TABLE "CableImportDrumRow";

CREATE TABLE "CableImportDrumRow" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "sheetRow" INTEGER NOT NULL,
  "drumCode" TEXT NOT NULL,
  "params" JSONB NOT NULL,
  "existingDrum" BOOLEAN NOT NULL DEFAULT false,
  "reviewAtUpload" JSONB NOT NULL,
  "status" "CableImportRowStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "decisionReason" TEXT,
  "decidedByUserId" TEXT,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "CableImportDrumRow_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CableImportDrumRow_batchId_sheetRow_key" ON "CableImportDrumRow"("batchId", "sheetRow");
CREATE INDEX "CableImportDrumRow_drumCode_idx" ON "CableImportDrumRow"("drumCode");
ALTER TABLE "CableImportDrumRow" ADD CONSTRAINT "CableImportDrumRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CableImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CableImportCableDrumRow" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "sheetRow" INTEGER NOT NULL,
  "materialNumber" TEXT NOT NULL,
  "drumCode" TEXT NOT NULL,
  "lengthM" DECIMAL(65,30) NOT NULL,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "listAtUpload" JSONB NOT NULL,
  "status" "CableImportRowStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "decisionReason" TEXT,
  "decidedByUserId" TEXT,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "CableImportCableDrumRow_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CableImportCableDrumRow_length_check" CHECK ("lengthM" > 0)
);
CREATE UNIQUE INDEX "CableImportCableDrumRow_batchId_sheetRow_key" ON "CableImportCableDrumRow"("batchId", "sheetRow");
CREATE INDEX "CableImportCableDrumRow_materialNumber_idx" ON "CableImportCableDrumRow"("materialNumber");
ALTER TABLE "CableImportCableDrumRow" ADD CONSTRAINT "CableImportCableDrumRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CableImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CableDrum" (
  "id" TEXT NOT NULL,
  "materialNumber" TEXT NOT NULL,
  "drumCode" TEXT NOT NULL,
  "lengthM" DECIMAL(65,30) NOT NULL,
  "isDefault" BOOLEAN NOT NULL DEFAULT false,
  "status" TEXT NOT NULL DEFAULT 'CURRENT',
  "supersededAt" TIMESTAMP(3),
  "uploadedByUserId" TEXT NOT NULL,
  "uploadedByName" TEXT,
  "approvedById" TEXT,
  "approvedByName" TEXT,
  "approvedAt" TIMESTAMP(3) NOT NULL,
  "sourceBatchId" TEXT NOT NULL,
  CONSTRAINT "CableDrum_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CableDrum_status_check" CHECK ("status" IN ('CURRENT', 'SUPERSEDED')),
  CONSTRAINT "CableDrum_length_check" CHECK ("lengthM" > 0)
);
CREATE UNIQUE INDEX "CableDrum_one_current_default" ON "CableDrum"("materialNumber") WHERE "status" = 'CURRENT' AND "isDefault";
CREATE INDEX "CableDrum_materialNumber_status_idx" ON "CableDrum"("materialNumber", "status");
CREATE INDEX "CableDrum_sourceBatchId_idx" ON "CableDrum"("sourceBatchId");
ALTER TABLE "CableDrum" ADD CONSTRAINT "CableDrum_materialNumber_fkey" FOREIGN KEY ("materialNumber") REFERENCES "CableMaster"("materialNumber") ON DELETE CASCADE ON UPDATE CASCADE;
