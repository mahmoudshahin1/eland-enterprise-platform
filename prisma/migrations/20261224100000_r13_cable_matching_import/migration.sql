-- R13-9: one cable matcher, proposals for an attached item list, Excel import with approval.
-- Additive only: three new tables, two new enums and one new boolean column on UserAccount (default false for everyone).
--   CableItemProposal   the proposals (up to three candidates, separate scores) for each item of an item list Sales attached
--   CableImportBatch    an uploaded import workbook, waiting for a Technical Office manager's decision
--   CableImportRow      one cable of that workbook, staged (never usable in a quotation or in costing until approved)
--   UserAccount.isTechnicalOfficeSectionHead   a label Admin sets (audited); it carries no permission
--
-- Rollback (nothing else in the database changes; run in this order):
--   DROP TABLE "CableItemProposal";
--   DROP TABLE "CableImportRow";
--   DROP TABLE "CableImportBatch";
--   DROP TYPE "CableImportRowStatus";
--   DROP TYPE "CableImportBatchStatus";
--   ALTER TABLE "UserAccount" DROP COLUMN "isTechnicalOfficeSectionHead";

CREATE TYPE "CableImportBatchStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED', 'REJECTED');
CREATE TYPE "CableImportRowStatus" AS ENUM ('PENDING_APPROVAL', 'APPROVED_APPLIED', 'APPROVED_NOT_APPLIED', 'REJECTED');

ALTER TABLE "UserAccount" ADD COLUMN "isTechnicalOfficeSectionHead" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "CableImportBatch" (
  "id" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "fileHash" TEXT NOT NULL,
  "uploadedByUserId" TEXT NOT NULL,
  "uploadedByName" TEXT,
  "status" "CableImportBatchStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "rowCount" INTEGER NOT NULL,
  "decidedByUserId" TEXT,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CableImportBatch_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "CableImportBatch_status_idx" ON "CableImportBatch"("status");
CREATE INDEX "CableImportBatch_uploadedByUserId_idx" ON "CableImportBatch"("uploadedByUserId");

CREATE TABLE "CableImportRow" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "sheetRow" INTEGER NOT NULL,
  "c2No" TEXT,
  "materialNumber" TEXT NOT NULL,
  "designation" TEXT NOT NULL,
  "params" JSONB NOT NULL,
  "bom" JSONB,
  "existingMaterial" BOOLEAN NOT NULL DEFAULT false,
  "proposedChange" JSONB,
  "status" "CableImportRowStatus" NOT NULL DEFAULT 'PENDING_APPROVAL',
  "appliedMaterialNumber" TEXT,
  "decisionReason" TEXT,
  "decidedByUserId" TEXT,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  CONSTRAINT "CableImportRow_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CableImportRow_batchId_sheetRow_key" ON "CableImportRow"("batchId", "sheetRow");
CREATE INDEX "CableImportRow_materialNumber_idx" ON "CableImportRow"("materialNumber");
CREATE INDEX "CableImportRow_status_idx" ON "CableImportRow"("status");
ALTER TABLE "CableImportRow" ADD CONSTRAINT "CableImportRow_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CableImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "CableItemProposal" (
  "id" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "attachmentId" TEXT NOT NULL,
  "itemNo" INTEGER NOT NULL,
  "sourceRef" TEXT,
  "itemText" TEXT NOT NULL,
  "materialNumber" TEXT,
  "quantity" DOUBLE PRECISION,
  "uom" TEXT,
  "params" JSONB NOT NULL,
  "candidates" JSONB NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "boundLineId" TEXT,
  "boundByUserId" TEXT,
  "boundAt" TIMESTAMP(3),
  "changedAt" TIMESTAMP(3),
  "changeNote" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CableItemProposal_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CableItemProposal_attachmentId_itemNo_key" ON "CableItemProposal"("attachmentId", "itemNo");
CREATE INDEX "CableItemProposal_inquiryId_idx" ON "CableItemProposal"("inquiryId");
ALTER TABLE "CableItemProposal" ADD CONSTRAINT "CableItemProposal_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "CommercialInquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CableItemProposal" ADD CONSTRAINT "CableItemProposal_attachmentId_fkey" FOREIGN KEY ("attachmentId") REFERENCES "CommercialInquiryAttachment"("id") ON DELETE CASCADE ON UPDATE CASCADE;
