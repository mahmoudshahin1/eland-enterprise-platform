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
  WHERE (c."supersedesInquiryId" IS NULL
     OR NOT EXISTS (SELECT 1 FROM "CommercialInquiry" p WHERE p."id" = c."supersedesInquiryId"))
    AND COALESCE(c."commercialMetadata"->>'portalSnapshot', 'false') <> 'true'
  UNION ALL
  SELECT c."id", chain.root_number, chain.depth + 1
  FROM "CommercialInquiry" c
  JOIN chain ON c."supersedesInquiryId" = chain."id"
  WHERE chain.depth < 200
    AND COALESCE(c."commercialMetadata"->>'portalSnapshot', 'false') <> 'true'
)
UPDATE "CommercialInquiry" t
SET "inquiryGroupKey" = chain.root_number
FROM chain
WHERE t."id" = chain."id"
  AND t."inquiryGroupKey" IS DISTINCT FROM chain.root_number;

-- 1c. History snapshots (commercialMetadata.portalSnapshot = true) are copies of an inquiry's row with
--     no supersedes link. They join the inquiry they were copied from: same customer and the same
--     displayed inquiry number, preferring its current row. A snapshot with no match keeps its key.
UPDATE "CommercialInquiry" snap
SET "inquiryGroupKey" = src."inquiryGroupKey"
FROM (
  SELECT DISTINCT ON (s."id") s."id" AS snap_id, o."inquiryGroupKey"
  FROM "CommercialInquiry" s
  JOIN "CommercialInquiry" o
    ON o."customerId" = s."customerId"
   AND o."id" <> s."id"
   AND COALESCE(o."commercialMetadata"->>'portalSnapshot', 'false') <> 'true'
   AND COALESCE(NULLIF(TRIM(o."commercialMetadata"->>'displayInquiryNumber'), ''), o."inquiryNumber")
       = COALESCE(NULLIF(TRIM(s."commercialMetadata"->>'displayInquiryNumber'), ''), s."inquiryNumber")
  WHERE COALESCE(s."commercialMetadata"->>'portalSnapshot', 'false') = 'true'
  ORDER BY s."id", o."isCurrent" DESC, o."versionNo" DESC, o."createdAt" DESC
) src
WHERE snap."id" = src.snap_id
  AND snap."inquiryGroupKey" IS DISTINCT FROM src."inquiryGroupKey";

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
