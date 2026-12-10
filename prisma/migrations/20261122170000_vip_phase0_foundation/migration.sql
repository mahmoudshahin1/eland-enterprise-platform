-- =============================================================================
-- Migration: 20261122170000_vip_phase0_foundation
-- Author: Antigravity VIP Fast-Track
-- Target: PostgreSQL (Neon Dev)
-- Status: APPROVED BY USER (GATE A)
-- =============================================================================

-- 1. Create TechnicalOfficeCustomerAssignment
CREATE TABLE "TechnicalOfficeCustomerAssignment" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'PRIMARY',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "assignedBy" TEXT,
    "assignedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TechnicalOfficeCustomerAssignment_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TechnicalOfficeCustomerAssignment_customerId_userId_key" UNIQUE ("customerId", "userId"),
    CONSTRAINT "TechnicalOfficeCustomerAssignment_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TechnicalOfficeCustomerAssignment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "UserAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TechnicalOfficeCustomerAssignment_customerId_idx" ON "TechnicalOfficeCustomerAssignment"("customerId");
CREATE INDEX "TechnicalOfficeCustomerAssignment_userId_idx" ON "TechnicalOfficeCustomerAssignment"("userId");
CREATE INDEX "TechnicalOfficeCustomerAssignment_status_idx" ON "TechnicalOfficeCustomerAssignment"("status");

-- 2. Add additive nullable columns to TechnicalOfficeRequest
ALTER TABLE "TechnicalOfficeRequest"
    ADD COLUMN "customerId" TEXT,
    ADD COLUMN "inquiryId" TEXT,
    ADD COLUMN "inquiryLineId" TEXT,
    ADD COLUMN "assignedToUserId" TEXT,
    ADD COLUMN "source" TEXT,
    ADD COLUMN "freeTextSpecification" TEXT,
    ADD COLUMN "codedMaterialNumber" TEXT,
    ADD COLUMN "advarisReference" TEXT;

ALTER TABLE "TechnicalOfficeRequest"
    ADD CONSTRAINT "TechnicalOfficeRequest_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "TechnicalOfficeRequest_assignedToUserId_fkey" FOREIGN KEY ("assignedToUserId") REFERENCES "UserAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "TechnicalOfficeRequest_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "CommercialInquiry"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    ADD CONSTRAINT "TechnicalOfficeRequest_inquiryLineId_fkey" FOREIGN KEY ("inquiryLineId") REFERENCES "CommercialInquiryLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE INDEX "TechnicalOfficeRequest_customerId_idx" ON "TechnicalOfficeRequest"("customerId");
CREATE INDEX "TechnicalOfficeRequest_inquiryId_idx" ON "TechnicalOfficeRequest"("inquiryId");
CREATE INDEX "TechnicalOfficeRequest_assignedToUserId_idx" ON "TechnicalOfficeRequest"("assignedToUserId");

-- 3. Create ApprovedCustomCable (Standalone Approved Cable Registry)
CREATE TABLE "ApprovedCustomCable" (
    "id" TEXT NOT NULL,
    "technicalOfficeRequestId" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "inquiryId" TEXT,
    "inquiryLineId" TEXT,
    "advarisCode" TEXT NOT NULL,
    "customerCode" TEXT,
    "itemCode" TEXT,
    "description" TEXT NOT NULL,
    "designParameters" JSONB NOT NULL,
    "bomStructure" JSONB,
    "outerDiameter" DECIMAL(65,30) NOT NULL,
    "weightKgKm" DECIMAL(65,30) NOT NULL,
    "conductorWeightKgKm" DECIMAL(65,30),
    "status" TEXT NOT NULL DEFAULT 'APPROVED_CUSTOM',
    "visibility" TEXT NOT NULL DEFAULT 'CUSTOMER_ONLY',
    "approvedByUserId" TEXT NOT NULL,
    "approvedByUserName" TEXT,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApprovedCustomCable_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ApprovedCustomCable_technicalOfficeRequestId_key" UNIQUE ("technicalOfficeRequestId"),
    CONSTRAINT "ApprovedCustomCable_technicalOfficeRequestId_fkey" FOREIGN KEY ("technicalOfficeRequestId") REFERENCES "TechnicalOfficeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ApprovedCustomCable_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "ApprovedCustomCable_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "CommercialInquiry"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ApprovedCustomCable_inquiryLineId_fkey" FOREIGN KEY ("inquiryLineId") REFERENCES "CommercialInquiryLine"("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "ApprovedCustomCable_approvedByUserId_fkey" FOREIGN KEY ("approvedByUserId") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE INDEX "ApprovedCustomCable_customerId_idx" ON "ApprovedCustomCable"("customerId");
CREATE INDEX "ApprovedCustomCable_advarisCode_idx" ON "ApprovedCustomCable"("advarisCode");
CREATE INDEX "ApprovedCustomCable_status_idx" ON "ApprovedCustomCable"("status");
CREATE INDEX "ApprovedCustomCable_visibility_idx" ON "ApprovedCustomCable"("visibility");

-- 4. Create TechnicalOfficeRequestEvent (Status History)
CREATE TABLE "TechnicalOfficeRequestEvent" (
    "id" TEXT NOT NULL,
    "requestId" TEXT NOT NULL,
    "fromCanonicalStatus" TEXT,
    "toCanonicalStatus" TEXT NOT NULL,
    "fromDisplayStatus" TEXT,
    "toDisplayStatus" TEXT NOT NULL,
    "changedByUserId" TEXT,
    "changedByUserName" TEXT,
    "notes" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicalOfficeRequestEvent_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TechnicalOfficeRequestEvent_requestId_fkey" FOREIGN KEY ("requestId") REFERENCES "TechnicalOfficeRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "TechnicalOfficeRequestEvent_requestId_idx" ON "TechnicalOfficeRequestEvent"("requestId");
CREATE INDEX "TechnicalOfficeRequestEvent_toCanonicalStatus_idx" ON "TechnicalOfficeRequestEvent"("toCanonicalStatus");
CREATE INDEX "TechnicalOfficeRequestEvent_createdAt_idx" ON "TechnicalOfficeRequestEvent"("createdAt");
