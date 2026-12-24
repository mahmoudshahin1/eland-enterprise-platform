-- R13-10A review: a cable whose BOM versions are all DRAFT has no BOM in force, so version 1 of the cable reads no BOM. It was not listed.
-- Data only: the cable is listed in "BomVersionMigrationIssue" (kind R13_10A_ONLY_DRAFT_BOM) so a person can approve one of its BOM versions.
-- Nothing is linked or guessed for it.
--
-- ROLLBACK NOTE: DELETE FROM "BomVersionMigrationIssue" WHERE "kind" = 'R13_10A_ONLY_DRAFT_BOM'; (the rows are only a list; nothing else changed).

INSERT INTO "BomVersionMigrationIssue" ("id", "cableMaterialNumber", "kind", "detail")
SELECT 'bmi_' || replace(gen_random_uuid()::text, '-', ''), c."materialNumber", 'R13_10A_ONLY_DRAFT_BOM',
       'The cable has only DRAFT BOM versions, so version 1 of the cable reads no BOM. Approve one BOM version for it.'
FROM "CableMaster" c
WHERE EXISTS (SELECT 1 FROM "BomVersion" b WHERE b."cableMaterialNumber" = c."materialNumber")
  AND NOT EXISTS (SELECT 1 FROM "BomVersion" b WHERE b."cableMaterialNumber" = c."materialNumber" AND b."status" IN ('APPROVED', 'PUBLISHED'))
  AND EXISTS (SELECT 1 FROM "CableVersion" v WHERE v."cableMaterialNumber" = c."materialNumber" AND v."bomVersionId" IS NULL)
  AND NOT EXISTS (SELECT 1 FROM "BomVersionMigrationIssue" i WHERE i."cableMaterialNumber" = c."materialNumber" AND i."kind" = 'R13_10A_ONLY_DRAFT_BOM');
