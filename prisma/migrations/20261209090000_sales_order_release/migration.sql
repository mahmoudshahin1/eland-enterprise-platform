-- rc5: sales order release (PO review -> finance release -> production release). Additive only.
CREATE TYPE "SalesOrderReleaseStage" AS ENUM ('PO_VALIDATION', 'FINANCIAL_RELEASE', 'TECHNICAL_RELEASE', 'RELEASED');

CREATE TABLE "SalesOrderRelease" (
    "id" TEXT NOT NULL,
    "salesOrderId" TEXT NOT NULL,
    "stage" "SalesOrderReleaseStage" NOT NULL DEFAULT 'PO_VALIDATION',
    "stageStartedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "poNumber" TEXT,
    "poDate" TIMESTAMP(3),
    "poValue" DECIMAL(18,2),
    "poCurrency" TEXT,
    "poQuantityKm" DECIMAL(18,3),
    "poNote" TEXT,
    "poCheckJson" JSONB,
    "financeCheckJson" JSONB,
    "technicalCheckJson" JSONB,
    "workOrdersJson" JSONB,
    "returnedReason" TEXT,
    "releasedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "createdBy" TEXT,
    CONSTRAINT "SalesOrderRelease_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "SalesOrderReleaseEvent" (
    "id" TEXT NOT NULL,
    "releaseId" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "fromStage" TEXT,
    "toStage" TEXT,
    "overridden" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "payloadJson" JSONB,
    "actorId" TEXT,
    "actorName" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "SalesOrderReleaseEvent_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SalesOrderRelease_salesOrderId_key" ON "SalesOrderRelease"("salesOrderId");
CREATE INDEX "SalesOrderRelease_stage_idx" ON "SalesOrderRelease"("stage");
CREATE INDEX "SalesOrderReleaseEvent_releaseId_createdAt_idx" ON "SalesOrderReleaseEvent"("releaseId", "createdAt");

ALTER TABLE "SalesOrderRelease" ADD CONSTRAINT "SalesOrderRelease_salesOrderId_fkey" FOREIGN KEY ("salesOrderId") REFERENCES "EpcSalesOrder"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SalesOrderReleaseEvent" ADD CONSTRAINT "SalesOrderReleaseEvent_releaseId_fkey" FOREIGN KEY ("releaseId") REFERENCES "SalesOrderRelease"("id") ON DELETE CASCADE ON UPDATE CASCADE;
