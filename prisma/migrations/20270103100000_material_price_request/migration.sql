-- Costing asks Procurement for a material's price from inside a quotation (owner decision D7). The answer is saved as a price typed in that
-- quotation, waiting for a Costing manager. Additive.
-- Rollback: DROP TABLE "MaterialPriceRequest"; the prices already answered stay in "RawMaterialPrice".
CREATE TABLE "MaterialPriceRequest" (
  "id" TEXT NOT NULL,
  "quotationKey" TEXT NOT NULL,
  "inquiryId" TEXT NOT NULL,
  "rawMaterialCode" TEXT NOT NULL,
  "note" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "requestedByUserId" TEXT NOT NULL,
  "requestedByName" TEXT NOT NULL,
  "requestedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "answeredByName" TEXT,
  "answeredAt" TIMESTAMP(3),
  "declineReason" TEXT,
  "priceId" TEXT,
  CONSTRAINT "MaterialPriceRequest_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "MaterialPriceRequest_status_check" CHECK ("status" IN ('OPEN', 'ANSWERED', 'DECLINED', 'CANCELLED')),
  CONSTRAINT "MaterialPriceRequest_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "CommercialInquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "MaterialPriceRequest_rawMaterialCode_fkey" FOREIGN KEY ("rawMaterialCode") REFERENCES "RawMaterial"("code") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "MaterialPriceRequest_status_requestedAt_idx" ON "MaterialPriceRequest"("status", "requestedAt");
CREATE INDEX "MaterialPriceRequest_quotationKey_idx" ON "MaterialPriceRequest"("quotationKey");
CREATE INDEX "MaterialPriceRequest_inquiryId_idx" ON "MaterialPriceRequest"("inquiryId");
-- One open request per material and quotation.
CREATE UNIQUE INDEX "MaterialPriceRequest_one_open" ON "MaterialPriceRequest"("quotationKey", "rawMaterialCode") WHERE "status" = 'OPEN';
