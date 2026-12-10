-- Additive only: e-mail delivery with retry back-off and an Outlook bridge lease.
ALTER TYPE "EmailOutboxStatus" ADD VALUE IF NOT EXISTS 'SENDING';

ALTER TABLE "EmailOutbox"
  ADD COLUMN "bodyHtml" TEXT,
  ADD COLUMN "nextAttemptAt" TIMESTAMP(3),
  ADD COLUMN "leaseUntil" TIMESTAMP(3),
  ADD COLUMN "intendedAddress" TEXT,
  ADD COLUMN "transport" TEXT;

CREATE INDEX "EmailOutbox_status_nextAttemptAt_idx" ON "EmailOutbox"("status", "nextAttemptAt");
