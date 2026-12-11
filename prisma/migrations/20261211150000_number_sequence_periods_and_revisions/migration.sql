ALTER TABLE "NumberSequence"
  ADD COLUMN IF NOT EXISTS "resetPolicy" TEXT NOT NULL DEFAULT 'NEVER',
  ADD COLUMN IF NOT EXISTS "periodTimeZone" TEXT NOT NULL DEFAULT 'Africa/Cairo',
  ADD COLUMN IF NOT EXISTS "branchCode" TEXT,
  ADD COLUMN IF NOT EXISTS "departmentCode" TEXT,
  ADD COLUMN IF NOT EXISTS "startingNumber" INTEGER NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS "NumberSequenceCounter" (
  "id" TEXT NOT NULL,
  "sequenceCode" TEXT NOT NULL,
  "periodKey" TEXT NOT NULL,
  "nextSerial" INTEGER NOT NULL DEFAULT 1,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "NumberSequenceCounter_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NumberSequenceCounter_sequenceCode_fkey" FOREIGN KEY ("sequenceCode") REFERENCES "NumberSequence"("code") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "NumberSequenceCounter_sequenceCode_periodKey_key" ON "NumberSequenceCounter"("sequenceCode", "periodKey");
CREATE INDEX IF NOT EXISTS "NumberSequenceCounter_sequenceCode_periodKey_idx" ON "NumberSequenceCounter"("sequenceCode", "periodKey");

CREATE TABLE IF NOT EXISTS "NumberSequenceRevision" (
  "id" TEXT NOT NULL,
  "sequenceCode" TEXT NOT NULL,
  "snapshot" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "changedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "NumberSequenceRevision_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "NumberSequenceRevision_sequenceCode_fkey" FOREIGN KEY ("sequenceCode") REFERENCES "NumberSequence"("code") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "NumberSequenceRevision_sequenceCode_createdAt_idx" ON "NumberSequenceRevision"("sequenceCode", "createdAt");

UPDATE "NumberSequence"
SET "resetPolicy" = 'YEAR'
WHERE "code" IN ('INQ_COMMERCIAL', 'QUO_COMMERCIAL')
  AND "resetPolicy" = 'NEVER';
