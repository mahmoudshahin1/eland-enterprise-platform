-- R13-0: D12 pricing-alarm codes (src/domain/pricingAlarms.ts) stored with a line's costing result (Costing done)
-- and its pricing snapshot (Price), plus the D12 alarm-approval record on the quotation header, and the D8
-- Head of Sales flag. Every column is additive and nullable (or defaults false): existing rows are unaffected.

ALTER TABLE "CommercialInquiryLine" ADD COLUMN IF NOT EXISTS "alarmCodes" JSONB;

ALTER TABLE "CommercialQuotationLine" ADD COLUMN IF NOT EXISTS "alarmCodes" JSONB;

ALTER TABLE "CommercialPricingSnapshot" ADD COLUMN IF NOT EXISTS "alarmCodes" JSONB;

ALTER TABLE "CommercialQuotation"
  ADD COLUMN IF NOT EXISTS "pricingAlarmApprovalReason" TEXT,
  ADD COLUMN IF NOT EXISTS "pricingAlarmApprovedLineIds" JSONB,
  ADD COLUMN IF NOT EXISTS "pricingAlarmApprovedCodes" JSONB;

ALTER TABLE "UserAccount" ADD COLUMN IF NOT EXISTS "isHeadOfSales" BOOLEAN NOT NULL DEFAULT false;
