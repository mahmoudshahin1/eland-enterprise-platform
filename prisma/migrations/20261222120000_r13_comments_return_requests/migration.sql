-- R13-4: directed comments, return requests, internal chat on every inquiry.
-- Additive. ROLLBACK (manual, only if no chat row has a null customerId):
--   DROP TABLE "QuotationReturnRequest";
--   ALTER TABLE "TechnicalClarificationMessage" DROP COLUMN "toDepartment", DROP COLUMN "messageType";
--   ALTER TABLE "TechnicalClarificationThread" ALTER COLUMN "customerId" SET NOT NULL;

ALTER TABLE "TechnicalClarificationThread" ALTER COLUMN "customerId" DROP NOT NULL;

ALTER TABLE "TechnicalClarificationMessage"
  ADD COLUMN "toDepartment" TEXT,
  ADD COLUMN "messageType" TEXT NOT NULL DEFAULT 'COMMENT';

CREATE TABLE "QuotationReturnRequest" (
  "id" TEXT NOT NULL,
  "messageId" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "rootKey" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL DEFAULT 1,
  "requestedByUserId" TEXT NOT NULL,
  "requestedByDepartment" TEXT NOT NULL,
  "toDepartment" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "resolvedByUserId" TEXT,
  "resolvedAt" TIMESTAMP(3),
  "resolutionReason" TEXT,
  "linkedAction" TEXT,
  "linkedFlowEventId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuotationReturnRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QuotationReturnRequest_messageId_key" ON "QuotationReturnRequest"("messageId");
CREATE INDEX "QuotationReturnRequest_rootKey_status_idx" ON "QuotationReturnRequest"("rootKey", "status");
CREATE INDEX "QuotationReturnRequest_toDepartment_status_idx" ON "QuotationReturnRequest"("toDepartment", "status");
CREATE INDEX "QuotationReturnRequest_requestedByUserId_idx" ON "QuotationReturnRequest"("requestedByUserId");
CREATE INDEX "QuotationReturnRequest_inquiryId_idx" ON "QuotationReturnRequest"("inquiryId");
ALTER TABLE "QuotationReturnRequest" ADD CONSTRAINT "QuotationReturnRequest_messageId_fkey"
  FOREIGN KEY ("messageId") REFERENCES "TechnicalClarificationMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;
