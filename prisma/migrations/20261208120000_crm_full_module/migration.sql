-- Energya Quotation: full CRM module (leads, projects & tenders, campaigns, quotas, settings)
-- and customer finance figures entered manually or by Excel until D365 is connected.
-- Additive only: one enum value, new nullable/defaulted columns, new tables. No data is changed or removed.

ALTER TYPE "CrmOpportunityStage" ADD VALUE IF NOT EXISTS 'TECHNICAL_REVIEW' BEFORE 'QUOTING';

ALTER TABLE "CustomerContact" ADD COLUMN IF NOT EXISTS "crmRole" TEXT;

ALTER TABLE "CrmOpportunity"
  ADD COLUMN IF NOT EXISTS "pipeline" TEXT NOT NULL DEFAULT 'PROJECTS',
  ADD COLUMN IF NOT EXISTS "probability" INTEGER,
  ADD COLUMN IF NOT EXISTS "source" TEXT,
  ADD COLUMN IF NOT EXISTS "projectId" TEXT,
  ADD COLUMN IF NOT EXISTS "leadId" TEXT,
  ADD COLUMN IF NOT EXISTS "contactId" TEXT,
  ADD COLUMN IF NOT EXISTS "competitor" TEXT,
  ADD COLUMN IF NOT EXISTS "priceGapPct" DECIMAL(6,2);

CREATE TABLE "CrmCampaign" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'EMAIL',
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "startDate" TIMESTAMP(3),
    "budget" DECIMAL(18,2),
    "audience" TEXT,
    "sent" INTEGER NOT NULL DEFAULT 0,
    "opened" INTEGER NOT NULL DEFAULT 0,
    "clicked" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    CONSTRAINT "CrmCampaign_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CrmLead" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "company" TEXT NOT NULL,
    "contactName" TEXT NOT NULL,
    "email" TEXT,
    "phone" TEXT,
    "country" TEXT,
    "segment" TEXT,
    "source" TEXT NOT NULL,
    "need" TEXT,
    "estimatedValue" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "score" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "qualification" JSONB NOT NULL DEFAULT '{}',
    "log" JSONB NOT NULL DEFAULT '[]',
    "ownerId" TEXT,
    "ownerName" TEXT,
    "campaignId" TEXT,
    "convertedCustomerId" TEXT,
    "convertedOpportunityId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    CONSTRAINT "CrmLead_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CrmProject" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "country" TEXT,
    "endClient" TEXT,
    "consultant" TEXT,
    "epc" TEXT,
    "cableScope" TEXT,
    "phase" TEXT NOT NULL DEFAULT 'ANNOUNCED',
    "estimatedValue" DECIMAL(18,2),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "nextDeadline" TIMESTAMP(3),
    "nextDeadlineLabel" TEXT,
    "milestones" JSONB NOT NULL DEFAULT '[]',
    "requirements" JSONB NOT NULL DEFAULT '[]',
    "ownerName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    CONSTRAINT "CrmProject_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CrmQuota" (
    "id" TEXT NOT NULL,
    "ownerName" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "amount" DECIMAL(18,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "CrmQuota_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "CrmSetting" (
    "key" TEXT NOT NULL,
    "value" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,
    CONSTRAINT "CrmSetting_pkey" PRIMARY KEY ("key")
);

CREATE TABLE "CustomerFinanceSnapshot" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "asOfDate" TIMESTAMP(3) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "creditLimit" DECIMAL(18,2),
    "creditUsed" DECIMAL(18,2),
    "openInvoices" DECIMAL(18,2),
    "overdueAmount" DECIMAL(18,2),
    "paymentTerms" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdBy" TEXT,
    CONSTRAINT "CustomerFinanceSnapshot_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "CrmLead_number_key" ON "CrmLead"("number");
CREATE INDEX "CrmLead_status_idx" ON "CrmLead"("status");
CREATE INDEX "CrmLead_ownerName_idx" ON "CrmLead"("ownerName");
CREATE INDEX "CrmLead_campaignId_idx" ON "CrmLead"("campaignId");
CREATE UNIQUE INDEX "CrmProject_number_key" ON "CrmProject"("number");
CREATE INDEX "CrmProject_phase_idx" ON "CrmProject"("phase");
CREATE INDEX "CrmProject_nextDeadline_idx" ON "CrmProject"("nextDeadline");
CREATE UNIQUE INDEX "CrmQuota_ownerName_period_key" ON "CrmQuota"("ownerName", "period");
CREATE INDEX "CustomerFinanceSnapshot_customerId_asOfDate_idx" ON "CustomerFinanceSnapshot"("customerId", "asOfDate");

ALTER TABLE "CrmLead" ADD CONSTRAINT "CrmLead_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "CrmCampaign"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CrmOpportunity" ADD CONSTRAINT "CrmOpportunity_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "CrmProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "CustomerFinanceSnapshot" ADD CONSTRAINT "CustomerFinanceSnapshot_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;
