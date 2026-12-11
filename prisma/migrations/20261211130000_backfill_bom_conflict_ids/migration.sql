-- Preserve the existing official BOM conflict register while making each row
-- addressable by the governance workflow. IDs are deterministic for the
-- current legacy rows and only fill missing values.
WITH ranked AS (
  SELECT
    "id",
    'BOM-CONF-' || LPAD(ROW_NUMBER() OVER (ORDER BY "cableMaterialNumber", "rawMaterialCode", "id")::text, 3, '0') AS "nextConflictId"
  FROM "BomDuplicateObservation"
  WHERE "conflictId" IS NULL
)
UPDATE "BomDuplicateObservation" AS observation
SET "conflictId" = ranked."nextConflictId"
FROM ranked
WHERE observation."id" = ranked."id";
