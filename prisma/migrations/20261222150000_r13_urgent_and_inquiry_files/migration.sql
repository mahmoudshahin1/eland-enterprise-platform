-- R13-5: Urgent requests (D7) and inquiry-level file visibility.
-- Additive. ROLLBACK (manual; nothing reads these before this step's code):
--   DROP TABLE "InquiryUrgentRequest";
--   ALTER TABLE "CommercialInquiryAttachment" DROP COLUMN "visibility", DROP COLUMN "uploadedByDepartment";
--   ALTER TABLE "CommercialInquiryLineAttachment" DROP COLUMN "pageFrom", DROP COLUMN "pageTo";

CREATE TABLE "InquiryUrgentRequest" (
  "id" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "region" TEXT,
  "requestedByUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'PENDING',
  "decidedByUserId" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionBasis" TEXT,
  "rejectionReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "InquiryUrgentRequest_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "InquiryUrgentRequest_inquiryId_status_idx" ON "InquiryUrgentRequest"("inquiryId", "status");
CREATE INDEX "InquiryUrgentRequest_status_region_idx" ON "InquiryUrgentRequest"("status", "region");

ALTER TABLE "CommercialInquiryAttachment"
  ADD COLUMN "visibility" TEXT NOT NULL DEFAULT 'SALES_AND_CUSTOMER',
  ADD COLUMN "uploadedByDepartment" TEXT;

-- One combined Technical Offer PDF is stored once and linked to each chosen cable; these keep the cable's pages in it.
ALTER TABLE "CommercialInquiryLineAttachment"
  ADD COLUMN "pageFrom" INTEGER,
  ADD COLUMN "pageTo" INTEGER;
