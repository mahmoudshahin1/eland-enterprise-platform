-- Inquiry versioning (item 1): one inquiry = the CommercialInquiry rows that share inquiryGroupKey;
-- each row is one version. At most one version of an inquiry may be in its working state
-- (current and DRAFT) at a time. Additive: no column, table or row is dropped.

-- 1. Backfill an empty parent key with the same fallback the application already uses
--    with the inquiry number (never the customer reference, which unrelated inquiries can share).
UPDATE "CommercialInquiry"
SET "inquiryGroupKey" = "inquiryNumber"
WHERE "inquiryGroupKey" IS NULL OR TRIM("inquiryGroupKey") = '';

-- 1b. Re-key every version chain to its first version's inquiry number. Older code keyed a new
--     inquiry by its customer reference, which is free text: unrelated inquiries (even of different
--     customers) could share it and would be read as versions of one inquiry. A chain is followed
--     through "supersedesInquiryId", which every older and current way of making a version sets.
--     Only the key column changes; no row is removed. Depth is capped as a guard against a loop.
WITH RECURSIVE chain AS (
  SELECT c."id", c."inquiryNumber" AS root_number, 1 AS depth
  FROM "CommercialInquiry" c
  WHERE c."supersedesInquiryId" IS NULL
     OR NOT EXISTS (SELECT 1 FROM "CommercialInquiry" p WHERE p."id" = c."supersedesInquiryId")
  UNION ALL
  SELECT c."id", chain.root_number, chain.depth + 1
  FROM "CommercialInquiry" c
  JOIN chain ON c."supersedesInquiryId" = chain."id"
  WHERE chain.depth < 200
)
UPDATE "CommercialInquiry" t
SET "inquiryGroupKey" = chain.root_number
FROM chain
WHERE t."id" = chain."id"
  AND t."inquiryGroupKey" IS DISTINCT FROM chain.root_number;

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
