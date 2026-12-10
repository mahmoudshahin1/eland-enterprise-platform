-- Energya Conductor: lean CRM (opportunities + activities per Customer Master).
-- Additive only: two enums, two tables, indexes and foreign keys. No existing table or column changes.

CREATE TYPE "CrmOpportunityStage" AS ENUM ('QUALIFYING', 'QUOTING', 'NEGOTIATION', 'WON', 'LOST');

CREATE TYPE "CrmActivityType" AS ENUM ('CALL', 'EMAIL', 'MEETING', 'VISIT', 'TASK', 'NOTE');

CREATE TABLE "CrmOpportunity" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "stage" "CrmOpportunityStage" NOT NULL DEFAULT 'QUALIFYING',
    "estimatedValue" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "expectedCloseDate" TIMESTAMP(3),
    "ownerId" TEXT,
    "ownerName" TEXT,
    "inquiryId" TEXT,
    "quotationNumber" TEXT,
    "lossReason" TEXT,
    "lossNote" TEXT,
    "closedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,

    CONSTRAINT "CrmOpportunity_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CrmActivity" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "opportunityId" TEXT,
    "type" "CrmActivityType" NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT,
    "dueAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "ownerId" TEXT,
    "ownerName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,

    CONSTRAINT "CrmActivity_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CrmOpportunity_number_key" ON "CrmOpportunity"("number");
CREATE INDEX "CrmOpportunity_customerId_idx" ON "CrmOpportunity"("customerId");
CREATE INDEX "CrmOpportunity_stage_idx" ON "CrmOpportunity"("stage");
CREATE INDEX "CrmOpportunity_inquiryId_idx" ON "CrmOpportunity"("inquiryId");
CREATE INDEX "CrmActivity_customerId_idx" ON "CrmActivity"("customerId");
CREATE INDEX "CrmActivity_opportunityId_idx" ON "CrmActivity"("opportunityId");
CREATE INDEX "CrmActivity_dueAt_idx" ON "CrmActivity"("dueAt");

ALTER TABLE "CrmOpportunity" ADD CONSTRAINT "CrmOpportunity_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CrmActivity" ADD CONSTRAINT "CrmActivity_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CrmActivity" ADD CONSTRAINT "CrmActivity_opportunityId_fkey" FOREIGN KEY ("opportunityId") REFERENCES "CrmOpportunity"("id") ON DELETE SET NULL ON UPDATE CASCADE;
