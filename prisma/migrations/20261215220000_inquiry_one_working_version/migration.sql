-- Inquiry versioning (item 1): one inquiry = the CommercialInquiry rows that share inquiryGroupKey;
-- each row is one version. At most one version of an inquiry may be in its working state
-- (current and DRAFT) at a time. Additive: no column, table or row is dropped.

-- 1. Backfill an empty parent key with the same fallback the application already uses
--    (listInquiryVersions / createInquiryRevision): customer reference, else inquiry number.
UPDATE "CommercialInquiry"
SET "inquiryGroupKey" = COALESCE(NULLIF(TRIM("customerReference"), ''), "inquiryNumber")
WHERE "inquiryGroupKey" IS NULL OR TRIM("inquiryGroupKey") = '';

-- 2. Database-level guard, following the partial-index pattern of
--    20260911220000_financial_offer_snapshot_b4d. The server checks the same rule inside a
--    transaction that locks the inquiry's rows and answers 409; this index backs it up.
--    If existing data already holds two current drafts under one key (older inquiries that
--    shared a customer reference), the index is not created and a warning is logged instead,
--    so the deploy never fails on old data. The server-side guard still applies.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM "CommercialInquiry"
    WHERE "isCurrent" = true AND "status" = 'DRAFT'
    GROUP BY "inquiryGroupKey"
    HAVING COUNT(*) > 1
  ) THEN
    RAISE WARNING 'commercial_inquiry_one_working_version_per_group not created: existing rows already hold more than one current DRAFT per inquiryGroupKey. Resolve them and re-run the CREATE UNIQUE INDEX in this migration.';
  ELSE
    CREATE UNIQUE INDEX IF NOT EXISTS "commercial_inquiry_one_working_version_per_group"
      ON "CommercialInquiry"("inquiryGroupKey")
      WHERE "isCurrent" = true AND "status" = 'DRAFT';
  END IF;
END $$;
