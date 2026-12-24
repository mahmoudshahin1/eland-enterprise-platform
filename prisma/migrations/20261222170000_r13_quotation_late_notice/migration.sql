-- R13 step 6L: one notice per stay of a quotation that is late in a department.
-- Additive. ROLLBACK (manual; only the late scan reads and writes it):
--   DROP TABLE "QuotationLateNotice";

CREATE TABLE "QuotationLateNotice" (
  "id" TEXT NOT NULL,
  "stayKey" TEXT NOT NULL,
  "inquiryKey" TEXT NOT NULL,
  "department" TEXT NOT NULL,
  "kind" TEXT NOT NULL DEFAULT 'NOTICE',
  "sentAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "QuotationLateNotice_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "QuotationLateNotice_stayKey_key" ON "QuotationLateNotice"("stayKey");
CREATE INDEX "QuotationLateNotice_inquiryKey_idx" ON "QuotationLateNotice"("inquiryKey");
