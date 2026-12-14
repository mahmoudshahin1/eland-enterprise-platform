-- T13: Additive schema for InquiryLineCableMatch and DesignBom.sourceInquiryLineId provenance.
-- Non-destructive: creates new enums/table/indexes and adds one nullable column + FK on DesignBom.

CREATE TYPE "InquiryLineCableMatchSource" AS ENUM ('DESIGN_BOM_IMPORT', 'CABLE_MASTER', 'MANUAL_BUILD');

CREATE TYPE "InquiryLineCableMatchStatus" AS ENUM ('SUGGESTED', 'LINKED', 'REJECTED');

ALTER TABLE "DesignBom" ADD COLUMN "sourceInquiryLineId" TEXT;

CREATE INDEX "DesignBom_sourceInquiryLineId_idx" ON "DesignBom"("sourceInquiryLineId");

ALTER TABLE "DesignBom" ADD CONSTRAINT "DesignBom_sourceInquiryLineId_fkey"
  FOREIGN KEY ("sourceInquiryLineId") REFERENCES "CommercialInquiryLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "InquiryLineCableMatch" (
  "id" TEXT NOT NULL,
  "inquiryLineId" TEXT NOT NULL,
  "source" "InquiryLineCableMatchSource" NOT NULL,
  "designBomId" TEXT,
  "cableMasterMaterialNumber" TEXT,
  "matchScore" DOUBLE PRECISION,
  "matchedFields" JSONB,
  "status" "InquiryLineCableMatchStatus" NOT NULL DEFAULT 'SUGGESTED',
  "linkedByUserId" TEXT,
  "linkedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,

  CONSTRAINT "InquiryLineCableMatch_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "InquiryLineCableMatch_inquiryLineId_idx" ON "InquiryLineCableMatch"("inquiryLineId");

CREATE INDEX "InquiryLineCableMatch_designBomId_idx" ON "InquiryLineCableMatch"("designBomId");

CREATE INDEX "InquiryLineCableMatch_status_idx" ON "InquiryLineCableMatch"("status");

ALTER TABLE "InquiryLineCableMatch" ADD CONSTRAINT "InquiryLineCableMatch_inquiryLineId_fkey"
  FOREIGN KEY ("inquiryLineId") REFERENCES "CommercialInquiryLine"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "InquiryLineCableMatch" ADD CONSTRAINT "InquiryLineCableMatch_designBomId_fkey"
  FOREIGN KEY ("designBomId") REFERENCES "DesignBom"("id") ON DELETE SET NULL ON UPDATE CASCADE;
