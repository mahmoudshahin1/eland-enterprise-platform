ALTER TABLE "ImportBatch"
  ADD COLUMN "approvedById" TEXT,
  ADD COLUMN "approvedBy" TEXT,
  ADD COLUMN "approvedAt" TIMESTAMP(3),
  ADD COLUMN "approvalReason" TEXT;
