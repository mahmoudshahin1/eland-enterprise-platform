ALTER TABLE "ImportBatch"
  ADD COLUMN IF NOT EXISTS "workbookSha256" TEXT,
  ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT,
  ADD COLUMN IF NOT EXISTS "jobId" TEXT,
  ADD COLUMN IF NOT EXISTS "executedAt" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "ImportBatch_idempotencyKey_key" ON "ImportBatch"("idempotencyKey") WHERE "idempotencyKey" IS NOT NULL;
CREATE INDEX IF NOT EXISTS "ImportBatch_workbookSha256_idx" ON "ImportBatch"("workbookSha256");
