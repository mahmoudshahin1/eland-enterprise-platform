-- Durable provenance links make imports reversible without overwriting later edits.
ALTER TYPE "ImportStatus" ADD VALUE IF NOT EXISTS 'ROLLED_BACK';

ALTER TABLE "ImportBatch"
  ADD COLUMN "rollbackSummary" JSONB,
  ADD COLUMN "rolledBackAt" TIMESTAMP(3);

CREATE TABLE "ImportRecordLink" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "entityType" TEXT NOT NULL,
  "entityId" TEXT NOT NULL,
  "sourceKey" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "beforeJson" JSONB,
  "afterSha256" TEXT NOT NULL,
  "rolledBackAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ImportRecordLink_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ImportRecordLink_batchId_entityType_sourceKey_key"
  ON "ImportRecordLink"("batchId", "entityType", "sourceKey");
CREATE INDEX "ImportRecordLink_entityType_entityId_idx"
  ON "ImportRecordLink"("entityType", "entityId");
ALTER TABLE "ImportRecordLink"
  ADD CONSTRAINT "ImportRecordLink_batchId_fkey"
  FOREIGN KEY ("batchId") REFERENCES "ImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
