-- Technical Office path: indexes for the Sales list (sorted by last action), the Planning list
-- (released), and reading a version's events when it has no inquiry group.
CREATE INDEX IF NOT EXISTS "QuotationFlow_lastActionAt_idx" ON "QuotationFlow"("lastActionAt");
CREATE INDEX IF NOT EXISTS "QuotationFlow_releasedAt_idx" ON "QuotationFlow"("releasedAt");
CREATE INDEX IF NOT EXISTS "QuotationFlowEvent_inquiryId_createdAt_idx" ON "QuotationFlowEvent"("inquiryId", "createdAt");
