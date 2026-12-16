-- Technical Office path for Sales quotations (additive only).
-- Sales picks the market region and the priority, the Technical Office reviews the version,
-- and every step is kept as an event so the counters can be worked out later.

-- CreateEnum
CREATE TYPE "public"."QuotationMarketRegion" AS ENUM ('LOCAL', 'EXPORT_EUROPE', 'EXPORT_AFRICA');

-- CreateEnum
CREATE TYPE "public"."QuotationPriority" AS ENUM ('NORMAL', 'URGENT');

-- AlterTable
ALTER TABLE "public"."CommercialInquiry" ADD COLUMN "marketRegion" "public"."QuotationMarketRegion",
ADD COLUMN "priority" "public"."QuotationPriority" NOT NULL DEFAULT 'NORMAL';

-- AlterTable
ALTER TABLE "public"."CommercialInquiryLine" ADD COLUMN "description2" TEXT;

-- AlterTable
ALTER TABLE "public"."OrgTeam" ADD COLUMN "marketRegion" "public"."QuotationMarketRegion";

-- CreateTable
CREATE TABLE "public"."QuotationFlow" (
    "id" TEXT NOT NULL,
    "inquiryId" TEXT NOT NULL,
    "inquiryGroupKey" TEXT,
    "versionNo" INTEGER NOT NULL DEFAULT 1,
    "stage" TEXT NOT NULL DEFAULT 'SALES',
    "toStatus" TEXT NOT NULL DEFAULT 'NOT_SENT',
    "salesUserId" TEXT,
    "holderUserId" TEXT,
    "lastHolderUserId" TEXT,
    "assignedByUserId" TEXT,
    "takenAt" TIMESTAMP(3),
    "sentToTechnicalOfficeAt" TIMESTAMP(3),
    "releasedAt" TIMESTAMP(3),
    "stageEnteredAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastAction" TEXT,
    "lastComment" TEXT,
    "lastActionAt" TIMESTAMP(3),
    "roundNo" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "QuotationFlow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."QuotationFlowEvent" (
    "id" TEXT NOT NULL,
    "flowId" TEXT NOT NULL,
    "inquiryId" TEXT NOT NULL,
    "inquiryGroupKey" TEXT,
    "versionNo" INTEGER NOT NULL DEFAULT 1,
    "action" TEXT NOT NULL,
    "department" TEXT NOT NULL,
    "fromStage" TEXT,
    "toStage" TEXT NOT NULL,
    "fromStatus" TEXT,
    "toStatus" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorName" TEXT,
    "targetUserId" TEXT,
    "comment" TEXT,
    "answer" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "QuotationFlowEvent_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "QuotationFlow_inquiryId_key" ON "public"."QuotationFlow"("inquiryId");
CREATE INDEX "QuotationFlow_inquiryGroupKey_idx" ON "public"."QuotationFlow"("inquiryGroupKey");
CREATE INDEX "QuotationFlow_stage_toStatus_idx" ON "public"."QuotationFlow"("stage", "toStatus");
CREATE INDEX "QuotationFlow_holderUserId_idx" ON "public"."QuotationFlow"("holderUserId");
CREATE INDEX "QuotationFlow_salesUserId_idx" ON "public"."QuotationFlow"("salesUserId");
CREATE INDEX "QuotationFlowEvent_flowId_createdAt_idx" ON "public"."QuotationFlowEvent"("flowId", "createdAt");
CREATE INDEX "QuotationFlowEvent_inquiryGroupKey_createdAt_idx" ON "public"."QuotationFlowEvent"("inquiryGroupKey", "createdAt");
CREATE INDEX "QuotationFlowEvent_createdAt_idx" ON "public"."QuotationFlowEvent"("createdAt");
CREATE INDEX "CommercialInquiry_marketRegion_idx" ON "public"."CommercialInquiry"("marketRegion");

-- AddForeignKey
ALTER TABLE "public"."QuotationFlow" ADD CONSTRAINT "QuotationFlow_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "public"."CommercialInquiry"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "public"."QuotationFlowEvent" ADD CONSTRAINT "QuotationFlowEvent_flowId_fkey" FOREIGN KEY ("flowId") REFERENCES "public"."QuotationFlow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Procurement and Planning take part in the path, so they get departments like the others.
INSERT INTO "public"."OrgDepartment" ("id", "code", "name", "createdAt", "updatedAt")
VALUES
  ('org_dept_procurement', 'PROCUREMENT', 'Procurement', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('org_dept_planning', 'PLANNING', 'Planning', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
