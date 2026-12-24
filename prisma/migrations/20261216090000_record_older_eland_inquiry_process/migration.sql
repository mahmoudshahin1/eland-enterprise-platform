-- Owner decision 8 (16 Dec 2026): record the process on older Eland inquiries that have none.
-- Before the process was recorded on each inquiry, an Eland inquiry counted as VIP Fast Track by the
-- customer's name, and the offer PDF still decided it that way. This writes that same answer onto the
-- inquiry once, so the name rule can go and every screen reads the recorded process.
-- Only rows with no valid recorded process change; inquiries that have one (including sales-created
-- Eland inquiries on the Standard path) are untouched. Running it again changes nothing.
-- "Eland" must start a word (ELAND Cables, (ELAND Cables), Eland-UK), so names such as Zeeland or Cleland
-- never match. Before deploying, list the names it will match (read only):
--   SELECT DISTINCT "customerName" FROM "CommercialInquiry" WHERE "customerName" ~* '\meland'
--   UNION SELECT DISTINCT "customerName" FROM "CommercialQuotation" WHERE "customerName" ~* '\meland';
-- "\m" checks only the start of a word, so a name such as "Elandia" would match too: check the list.
UPDATE "CommercialInquiry" i
SET "commercialMetadata" =
  (CASE WHEN jsonb_typeof(i."commercialMetadata") = 'object' THEN i."commercialMetadata" ELSE '{}'::jsonb END)
  || jsonb_build_object(
       'inquiryProcessCode', 'VIP_FAST_TRACK',
       'inquiryProcessSource', 'SYSTEM_DEFAULT',
       'inquiryProcessAssignedAt', to_char(NOW() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
       'inquiryProcessRecordedBy', 'older-eland-inquiry-backfill'
     )
WHERE COALESCE(
        CASE WHEN jsonb_typeof(i."commercialMetadata") = 'object' THEN i."commercialMetadata"->>'inquiryProcessCode' END,
        ''
      ) NOT IN ('VIP_FAST_TRACK', 'STANDARD_WORKFLOW')
  AND (
    COALESCE(i."customerName", '') ~* '\meland'
    OR EXISTS (
      SELECT 1 FROM "CommercialQuotation" q
      WHERE q."inquiryId" = i."id" AND COALESCE(q."customerName", '') ~* '\meland'
    )
  );
