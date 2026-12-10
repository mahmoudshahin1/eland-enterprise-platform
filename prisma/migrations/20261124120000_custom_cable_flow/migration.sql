-- Custom cable flow (additive only): customer-only Cable Master visibility, TCR workflow state, SO revisions.
-- No DROP / no data rewrite. New columns are nullable or defaulted.

-- AlterEnum
ALTER TYPE "public"."EpcSalesOrderStatus" ADD VALUE 'SUPERSEDED';

-- AlterTable
ALTER TABLE "public"."CableMaster" ADD COLUMN     "ownerCustomerId" TEXT,
ADD COLUMN     "visibilityScope" TEXT NOT NULL DEFAULT 'GLOBAL';

-- AlterTable
ALTER TABLE "public"."TechnicalOfficeRequest" ADD COLUMN     "approvedAt" TIMESTAMP(3),
ADD COLUMN     "approvedByUserName" TEXT,
ADD COLUMN     "createdMaterialNumber" TEXT,
ADD COLUMN     "customCableState" TEXT,
ADD COLUMN     "lastReason" TEXT;

-- AlterTable
ALTER TABLE "public"."EpcSalesOrder" ADD COLUMN     "revisionNo" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "supersedesSalesOrderId" TEXT;

-- CreateIndex
CREATE INDEX "CableMaster_visibilityScope_ownerCustomerId_idx" ON "public"."CableMaster"("visibilityScope", "ownerCustomerId");

-- CreateIndex
CREATE INDEX "TechnicalOfficeRequest_customCableState_idx" ON "public"."TechnicalOfficeRequest"("customCableState");
