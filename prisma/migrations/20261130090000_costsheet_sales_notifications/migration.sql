-- CostSheet estimate master tables, Sales workbench columns, notification deep link.
-- Strictly additive: ADD COLUMN / CREATE TABLE / CREATE INDEX / ADD FOREIGN KEY only. No data is changed or removed.

-- AlterTable
ALTER TABLE "public"."UserNotification" ADD COLUMN     "link" TEXT;

-- AlterTable
ALTER TABLE "public"."TechnicalOfficeRequest" ADD COLUMN     "autoCostedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."CommercialInquiry" ADD COLUMN     "quotedAt" TIMESTAMP(3),
ADD COLUMN     "salesAssignedAt" TIMESTAMP(3),
ADD COLUMN     "salesAssigneeUserId" TEXT,
ADD COLUMN     "salesClosedAt" TIMESTAMP(3),
ADD COLUMN     "salesOutcome" TEXT,
ADD COLUMN     "salesOutcomeReason" TEXT,
ADD COLUMN     "salesReceivedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "public"."CostingScrapRule" ADD COLUMN     "ruleName" TEXT;

-- AlterTable
ALTER TABLE "public"."DrumMaster" ADD COLUMN     "priceCurrency" TEXT,
ADD COLUMN     "unitPrice" DECIMAL(65,30);

-- AlterTable
ALTER TABLE "public"."Incoterm" ADD COLUMN     "insuranceCharged" BOOLEAN;

-- CreateTable
CREATE TABLE "public"."RawMaterialCostParameter" (
    "id" TEXT NOT NULL,
    "rawMaterialCode" TEXT NOT NULL,
    "addon" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "addonCurrency" TEXT,
    "clearance" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "clearancePct" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "factor" DECIMAL(65,30) NOT NULL DEFAULT 1,
    "status" "public"."RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "workflowStatus" "public"."CostingConfigStatus" NOT NULL DEFAULT 'DRAFT',
    "versionNo" INTEGER NOT NULL DEFAULT 1,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "sourceReference" TEXT,
    "changeNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "submittedBy" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),

    CONSTRAINT "RawMaterialCostParameter_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CostingScrapRulePart" (
    "id" TEXT NOT NULL,
    "scrapRuleId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "value" DECIMAL(65,30) NOT NULL,
    "materialGroup" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CostingScrapRulePart_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CostingVolumeTier" (
    "id" TEXT NOT NULL,
    "minMeters" DECIMAL(65,30) NOT NULL,
    "adjFraction" DECIMAL(65,30) NOT NULL,
    "status" "public"."RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "workflowStatus" "public"."CostingConfigStatus" NOT NULL DEFAULT 'DRAFT',
    "versionNo" INTEGER NOT NULL DEFAULT 1,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "sourceReference" TEXT,
    "changeNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "submittedBy" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),

    CONSTRAINT "CostingVolumeTier_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "public"."CostingEstimateSetting" (
    "id" TEXT NOT NULL,
    "mohPct" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "finPct" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "gaPct" DECIMAL(65,30) NOT NULL DEFAULT 0,
    "insuranceRate" DECIMAL(65,30) NOT NULL DEFAULT 0.003,
    "fxBasis" TEXT NOT NULL DEFAULT 'SELL',
    "marginMode" TEXT NOT NULL DEFAULT 'MARGIN_ON_PRICE',
    "defaultMarginPct" DECIMAL(65,30),
    "status" "public"."RecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "workflowStatus" "public"."CostingConfigStatus" NOT NULL DEFAULT 'DRAFT',
    "versionNo" INTEGER NOT NULL DEFAULT 1,
    "isCurrent" BOOLEAN NOT NULL DEFAULT true,
    "effectiveFrom" TIMESTAMP(3),
    "effectiveTo" TIMESTAMP(3),
    "sourceReference" TEXT,
    "changeNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    "updatedBy" TEXT,
    "submittedBy" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "activatedAt" TIMESTAMP(3),

    CONSTRAINT "CostingEstimateSetting_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CostingScrapRulePart_scrapRuleId_idx" ON "public"."CostingScrapRulePart"("scrapRuleId");

-- CreateIndex
CREATE INDEX "RawMaterialCostParameter_rawMaterialCode_idx" ON "public"."RawMaterialCostParameter"("rawMaterialCode");

-- CreateIndex
CREATE INDEX "RawMaterialCostParameter_workflowStatus_idx" ON "public"."RawMaterialCostParameter"("workflowStatus");

-- CreateIndex
CREATE INDEX "RawMaterialCostParameter_status_idx" ON "public"."RawMaterialCostParameter"("status");

-- CreateIndex
CREATE INDEX "RawMaterialCostParameter_isCurrent_idx" ON "public"."RawMaterialCostParameter"("isCurrent");

-- CreateIndex
CREATE INDEX "CostingVolumeTier_minMeters_idx" ON "public"."CostingVolumeTier"("minMeters");

-- CreateIndex
CREATE INDEX "CostingVolumeTier_workflowStatus_idx" ON "public"."CostingVolumeTier"("workflowStatus");

-- CreateIndex
CREATE INDEX "CostingVolumeTier_status_idx" ON "public"."CostingVolumeTier"("status");

-- CreateIndex
CREATE INDEX "CostingVolumeTier_isCurrent_idx" ON "public"."CostingVolumeTier"("isCurrent");

-- CreateIndex
CREATE INDEX "CostingEstimateSetting_workflowStatus_idx" ON "public"."CostingEstimateSetting"("workflowStatus");

-- CreateIndex
CREATE INDEX "CostingEstimateSetting_status_idx" ON "public"."CostingEstimateSetting"("status");

-- CreateIndex
CREATE INDEX "CostingEstimateSetting_isCurrent_idx" ON "public"."CostingEstimateSetting"("isCurrent");

-- CreateIndex
CREATE INDEX "CommercialInquiry_salesAssigneeUserId_idx" ON "public"."CommercialInquiry"("salesAssigneeUserId");

-- AddForeignKey
ALTER TABLE "public"."RawMaterialCostParameter" ADD CONSTRAINT "RawMaterialCostParameter_rawMaterialCode_fkey" FOREIGN KEY ("rawMaterialCode") REFERENCES "public"."RawMaterial"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "public"."CostingScrapRulePart" ADD CONSTRAINT "CostingScrapRulePart_scrapRuleId_fkey" FOREIGN KEY ("scrapRuleId") REFERENCES "public"."CostingScrapRule"("id") ON DELETE CASCADE ON UPDATE CASCADE;
