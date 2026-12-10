-- Sales Order form fields entered by Sales, document approval, e-mail attachments.
-- Strictly additive: ADD COLUMN only. No data is changed or removed.

-- AlterTable
ALTER TABLE "public"."EpcSalesOrder" ADD COLUMN     "formDetails" JSONB,
ADD COLUMN     "documentApprovedAt" TIMESTAMP(3),
ADD COLUMN     "documentApprovedBy" TEXT;

-- AlterTable
ALTER TABLE "public"."EmailOutbox" ADD COLUMN     "attachments" JSONB;
