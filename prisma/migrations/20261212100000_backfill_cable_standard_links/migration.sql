INSERT INTO "CableStandard" ("id", "cableMaterialNumber", "standardCode", "role", "createdAt", "updatedAt")
SELECT
  md5("materialNumber" || ':' || trim("standard")),
  "materialNumber",
  trim("standard"),
  'PRIMARY',
  CURRENT_TIMESTAMP,
  CURRENT_TIMESTAMP
FROM "CableMaster"
WHERE "standard" IS NOT NULL AND trim("standard") <> ''
ON CONFLICT ("cableMaterialNumber", "standardCode") DO NOTHING;
