-- CreateTable
CREATE TABLE "TechnicalClarificationThread" (
    "id" TEXT NOT NULL,
    "inquiryId" TEXT,
    "inquiryLineId" TEXT,
    "quotationId" TEXT,
    "customerId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TechnicalClarificationThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TechnicalClarificationMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "authorUserId" TEXT NOT NULL,
    "authorRole" TEXT NOT NULL DEFAULT 'CUSTOMER',
    "content" TEXT NOT NULL,
    "attachments" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TechnicalClarificationMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TechnicalClarificationThread_inquiryId_idx" ON "TechnicalClarificationThread"("inquiryId");

-- CreateIndex
CREATE INDEX "TechnicalClarificationThread_quotationId_idx" ON "TechnicalClarificationThread"("quotationId");

-- CreateIndex
CREATE INDEX "TechnicalClarificationThread_customerId_idx" ON "TechnicalClarificationThread"("customerId");

-- CreateIndex
CREATE INDEX "TechnicalClarificationThread_status_idx" ON "TechnicalClarificationThread"("status");

-- CreateIndex
CREATE INDEX "TechnicalClarificationMessage_threadId_idx" ON "TechnicalClarificationMessage"("threadId");

-- CreateIndex
CREATE INDEX "TechnicalClarificationMessage_authorUserId_idx" ON "TechnicalClarificationMessage"("authorUserId");

-- CreateIndex
CREATE INDEX "TechnicalClarificationMessage_createdAt_idx" ON "TechnicalClarificationMessage"("createdAt");

-- AddForeignKey
ALTER TABLE "TechnicalClarificationThread" ADD CONSTRAINT "TechnicalClarificationThread_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalClarificationThread" ADD CONSTRAINT "TechnicalClarificationThread_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "CommercialInquiry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalClarificationThread" ADD CONSTRAINT "TechnicalClarificationThread_inquiryLineId_fkey" FOREIGN KEY ("inquiryLineId") REFERENCES "CommercialInquiryLine"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalClarificationThread" ADD CONSTRAINT "TechnicalClarificationThread_quotationId_fkey" FOREIGN KEY ("quotationId") REFERENCES "CommercialQuotation"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalClarificationThread" ADD CONSTRAINT "TechnicalClarificationThread_createdByUserId_fkey" FOREIGN KEY ("createdByUserId") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalClarificationMessage" ADD CONSTRAINT "TechnicalClarificationMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "TechnicalClarificationThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TechnicalClarificationMessage" ADD CONSTRAINT "TechnicalClarificationMessage_authorUserId_fkey" FOREIGN KEY ("authorUserId") REFERENCES "UserAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
