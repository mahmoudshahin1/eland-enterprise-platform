-- Data only (no schema change): a Sales manager's Change owner made before this fix left the quotation's path rows
-- naming the earlier owner. Every version's QuotationFlow row now names the owner of the newest change on the
-- quotation (same customer, same version group), as quotationSalesOwnerService does from now on. Idempotent.
WITH changes AS (
  SELECT DISTINCT ON (COALESCE(ci."inquiryGroupKey", ci."inquiryNumber"), ci."customerId")
    COALESCE(ci."inquiryGroupKey", ci."inquiryNumber") AS group_key,
    ci."customerId" AS customer_id,
    ci."commercialMetadata" -> 'salesOwnerChange' ->> 'userId' AS owner_id
  FROM "CommercialInquiry" ci
  WHERE ci."commercialMetadata" -> 'salesOwnerChange' ->> 'userId' IS NOT NULL
    AND ci."commercialMetadata" -> 'salesOwnerChange' ->> 'at' IS NOT NULL
  ORDER BY COALESCE(ci."inquiryGroupKey", ci."inquiryNumber"), ci."customerId", ci."commercialMetadata" -> 'salesOwnerChange' ->> 'at' DESC
)
UPDATE "QuotationFlow" f
SET "salesUserId" = changes.owner_id
FROM "CommercialInquiry" v, changes
WHERE f."inquiryId" = v.id
  AND v."customerId" = changes.customer_id
  AND (v."inquiryGroupKey" = changes.group_key OR v."inquiryNumber" = changes.group_key)
  AND f."salesUserId" IS DISTINCT FROM changes.owner_id;
