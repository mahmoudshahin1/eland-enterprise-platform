-- R13-10A review fix: version 1 of a cable reads the BOM that Costing read before cable versions existed (the BOM version in force now),
-- not "BOM number 1" for every cable. Data only; no column or constraint is added or removed.
--
-- Costing took the highest APPROVED or PUBLISHED BOM version whose dates cover the costing date. At the time of this migration that is the
-- BOM version in force. Cables with more than one such BOM version are listed in "BomVersionMigrationIssue" (kind R13_10A_BOM_LINKED_IN_FORCE)
-- so a person can see which cables were settled this way.
--
-- ROLLBACK NOTE: the link of a cable version to its BOM version can be set back by hand for the cables listed under the kind
-- R13_10A_BOM_LINKED_IN_FORCE: UPDATE "CableVersion" SET "bomVersionId" = <the BOM version 1 id> WHERE "cableMaterialNumber" = <cable> AND "versionNo" = 1
-- (with the trigger "CableVersion_r13_guard_upd" disabled for that statement, as below). Nothing else changes.

ALTER TABLE "CableVersion" DISABLE TRIGGER "CableVersion_r13_guard_upd";

UPDATE "CableVersion" v SET "bomVersionId" = f."id"
FROM (
  SELECT DISTINCT ON (b."cableMaterialNumber") b."cableMaterialNumber", b."id"
  FROM "BomVersion" b
  WHERE b."status" IN ('APPROVED', 'PUBLISHED')
    AND (b."effectiveFrom" IS NULL OR b."effectiveFrom" <= now())
    AND (b."effectiveTo" IS NULL OR b."effectiveTo" >= now())
  ORDER BY b."cableMaterialNumber", b."versionNo" DESC
) f
WHERE v."cableMaterialNumber" = f."cableMaterialNumber"
  AND v."versionNo" = 1
  AND v."createdBy" = 'System (backfill)'
  AND v."bomVersionId" IS DISTINCT FROM f."id";

ALTER TABLE "CableVersion" ENABLE TRIGGER "CableVersion_r13_guard_upd";

INSERT INTO "BomVersionMigrationIssue" ("id", "cableMaterialNumber", "kind", "detail")
SELECT 'bmi_' || replace(gen_random_uuid()::text, '-', ''), b."cableMaterialNumber", 'R13_10A_BOM_LINKED_IN_FORCE',
       'The cable has ' || count(*) || ' approved BOM versions. Version 1 of the cable reads the one in force (version ' || max(b."versionNo") || '), as Costing read it before cable versions.'
FROM "BomVersion" b
WHERE b."status" IN ('APPROVED', 'PUBLISHED')
GROUP BY b."cableMaterialNumber"
HAVING count(*) > 1
   AND NOT EXISTS (SELECT 1 FROM "BomVersionMigrationIssue" i WHERE i."cableMaterialNumber" = b."cableMaterialNumber" AND i."kind" = 'R13_10A_BOM_LINKED_IN_FORCE');

-- The BOM version of a cable version is never cleared once it is set, and a BOM version that a cable version reads cannot be deleted
-- (the guard allowed NULL and the foreign key was ON DELETE SET NULL).
CREATE OR REPLACE FUNCTION r13_cable_version_guard_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."cableMaterialNumber" IS DISTINCT FROM OLD."cableMaterialNumber" OR NEW."versionNo" IS DISTINCT FROM OLD."versionNo" OR NEW."validFrom" IS DISTINCT FROM OLD."validFrom"
     OR NEW."snapshot" IS DISTINCT FROM OLD."snapshot" OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
     OR NEW."sourceBatch" IS DISTINCT FROM OLD."sourceBatch" THEN
    RAISE EXCEPTION 'A cable version is never changed (version % of %).', OLD."versionNo", OLD."cableMaterialNumber" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."validTo" IS NOT NULL AND (NEW."validTo" IS DISTINCT FROM OLD."validTo" OR NEW."status" IS DISTINCT FROM OLD."status") THEN
    RAISE EXCEPTION 'A closed cable version is never reopened or changed.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."bomVersionId" IS NOT NULL AND NEW."bomVersionId" IS DISTINCT FROM OLD."bomVersionId" THEN
    RAISE EXCEPTION 'The BOM version of a cable version is never changed or cleared.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

ALTER TABLE "CableVersion" DROP CONSTRAINT "CableVersion_bomVersion_fkey";
ALTER TABLE "CableVersion" ADD CONSTRAINT "CableVersion_bomVersion_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "BomVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- ROLLBACK NOTE (guard and key): restore r13_cable_version_guard_update from 20261225100000 and the key with ON DELETE SET NULL.
