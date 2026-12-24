-- R13-10A: cable versions with Valid From / Valid To. Additive: one new table, one new nullable column on CommercialInquiryLine, functions and
-- triggers, and a backfill. Nothing is dropped, rewritten or deleted.
--
--   "CableVersion"   one row per version of a cable: its design and weight as they were (snapshot), the BOM version it used, who and why.
--                    At most one CURRENT row per cable (partial unique index). A version is never changed or deleted while its cable exists,
--                    except that the CURRENT one is closed (validTo set, SUPERSEDED) when the next one opens.
--   Triggers         every INSERT of a cable opens version 1 and every UPDATE that changes its design or weight closes the current version and
--                    opens the next, whichever code path made the change (the cable columns stay as the cache of the current values).
--                    Who and why come from the transaction settings app.cable_version_by / _reason / _batch when the code sets them.
--   Line pin         "CommercialInquiryLine"."cableVersionId" and "CommercialQuotationLine"."cableVersionId": set when a Cable Master cable is bound to a line (the current version, unless a
--                    version of that cable is given: a copied line keeps its version), so a quotation keeps costing with the version it used.
--   Backfill         version 1 per existing cable (valid from its creation); each existing line is pinned to it; a BOM version 1 is created
--                    only where the cable's BOM lines all say version 1 and no BomVersion exists yet (any other case is written to
--                    "BomVersionMigrationIssue" for a person to settle: nothing is guessed).
--
-- Rollback (nothing else changes; run in this order):
--   DROP TRIGGER IF EXISTS "CommercialQuotationLine_r13_cable_version" ON "CommercialQuotationLine";
--   DROP TRIGGER IF EXISTS "CommercialInquiryLine_r13_cable_version" ON "CommercialInquiryLine";
--   DROP TRIGGER IF EXISTS "CableMaster_r13_version_ins" ON "CableMaster";
--   DROP TRIGGER IF EXISTS "CableMaster_r13_version_upd" ON "CableMaster";
--   DROP TRIGGER IF EXISTS "CableVersion_r13_guard_upd" ON "CableVersion";
--   DROP TRIGGER IF EXISTS "CableVersion_r13_guard_del" ON "CableVersion";
--   ALTER TABLE "CommercialQuotationLine" DROP COLUMN "cableVersionId";
--   ALTER TABLE "CommercialInquiryLine" DROP COLUMN "cableVersionId";
--   DROP TABLE "CableVersion";
--   DROP FUNCTION r13_quotation_line_cable_version(); DROP FUNCTION r13_line_cable_version(); DROP FUNCTION r13_cable_version_on_insert(); DROP FUNCTION r13_cable_version_on_update(); DROP FUNCTION r13_open_next_cable_version("CableMaster");
--   DROP FUNCTION r13_cable_version_guard_update(); DROP FUNCTION r13_cable_version_guard_delete(); DROP FUNCTION r13_cable_snapshot("CableMaster");
--   DELETE FROM "BomVersionMigrationIssue" WHERE "kind" = 'R13_10A_MULTIPLE_BOM_VERSIONS';
--   DELETE FROM "BomVersion" WHERE "source" = 'R13_10A_BACKFILL';

CREATE TABLE "CableVersion" (
  "id" TEXT NOT NULL,
  "cableMaterialNumber" TEXT NOT NULL,
  "versionNo" INTEGER NOT NULL,
  "validFrom" TIMESTAMP(3) NOT NULL,
  "validTo" TIMESTAMP(3),
  "status" TEXT NOT NULL DEFAULT 'CURRENT',
  "snapshot" JSONB NOT NULL,
  "bomVersionId" TEXT,
  "reason" TEXT NOT NULL,
  "createdBy" TEXT,
  "sourceBatch" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "CableVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "CableVersion_cableMaterialNumber_versionNo_key" ON "CableVersion"("cableMaterialNumber", "versionNo");
CREATE UNIQUE INDEX "CableVersion_one_current_per_cable" ON "CableVersion"("cableMaterialNumber") WHERE "validTo" IS NULL;
CREATE INDEX "CableVersion_cableMaterialNumber_status_idx" ON "CableVersion"("cableMaterialNumber", "status");
ALTER TABLE "CableVersion" ADD CONSTRAINT "CableVersion_cable_fkey" FOREIGN KEY ("cableMaterialNumber") REFERENCES "CableMaster"("materialNumber") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CableVersion" ADD CONSTRAINT "CableVersion_bomVersion_fkey" FOREIGN KEY ("bomVersionId") REFERENCES "BomVersion"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CommercialInquiryLine" ADD COLUMN "cableVersionId" TEXT;
CREATE INDEX "CommercialInquiryLine_cableVersionId_idx" ON "CommercialInquiryLine"("cableVersionId");
ALTER TABLE "CommercialInquiryLine" ADD CONSTRAINT "CommercialInquiryLine_cableVersion_fkey" FOREIGN KEY ("cableVersionId") REFERENCES "CableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "CommercialQuotationLine" ADD COLUMN "cableVersionId" TEXT;
CREATE INDEX "CommercialQuotationLine_cableVersionId_idx" ON "CommercialQuotationLine"("cableVersionId");
ALTER TABLE "CommercialQuotationLine" ADD CONSTRAINT "CommercialQuotationLine_cableVersion_fkey" FOREIGN KEY ("cableVersionId") REFERENCES "CableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- The design and weight of a cable (what a version keeps). Status, approval and visibility are not design: changing them opens no version.
CREATE FUNCTION r13_cable_snapshot(c "CableMaster") RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT jsonb_build_object(
    'description', c."description", 'family', c."family", 'voltage', c."voltage", 'conductor', c."conductor", 'conductorSize', c."conductorSize",
    'cores', c."cores", 'insulation', c."insulation", 'screen', c."screen", 'armour', c."armour", 'sheath', c."sheath", 'sheathColour', c."sheathColour",
    'coreColour', c."coreColour", 'standard', c."standard", 'specialAdditives', c."specialAdditives", 'diameter', c."diameter", 'weight', c."weight", 'uom', c."uom")
$$;

CREATE FUNCTION r13_cable_version_on_insert() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO "CableVersion" ("id", "cableMaterialNumber", "versionNo", "validFrom", "status", "snapshot", "bomVersionId", "reason", "createdBy", "sourceBatch")
  VALUES ('cv_' || replace(gen_random_uuid()::text, '-', ''), NEW."materialNumber", 1, COALESCE(NEW."createdAt", now()), 'CURRENT', r13_cable_snapshot(NEW), NULL,
          COALESCE(nullif(current_setting('app.cable_version_reason', true), ''), 'Cable created'),
          nullif(current_setting('app.cable_version_by', true), ''),
          COALESCE(nullif(current_setting('app.cable_version_batch', true), ''), NEW."sourceBatch"));
  RETURN NEW;
END $$;

-- Closes the current version of the cable and opens the next with the cable's design as it is now. Used by the update trigger and, directly, when
-- a new version is needed without a change of the cable's own columns (a new BOM version, for example). Context settings (all optional):
-- app.cable_version_reason / _by / _batch / _bom (the BomVersion id the new version uses; otherwise the previous version's).
CREATE FUNCTION r13_open_next_cable_version(c "CableMaster") RETURNS text LANGUAGE plpgsql AS $$
DECLARE cur "CableVersion"%ROWTYPE; next_no integer; new_id text := 'cv_' || replace(gen_random_uuid()::text, '-', ''); now_ts timestamp(3) := date_trunc('milliseconds', now());
        bom_id text := nullif(current_setting('app.cable_version_bom', true), '');
BEGIN
  SELECT * INTO cur FROM "CableVersion" WHERE "cableMaterialNumber" = c."materialNumber" AND "validTo" IS NULL FOR UPDATE;
  IF FOUND THEN
    UPDATE "CableVersion" SET "validTo" = now_ts, "status" = 'SUPERSEDED' WHERE "id" = cur."id";
    next_no := cur."versionNo" + 1;
  ELSE
    SELECT COALESCE(MAX("versionNo"), 0) + 1 INTO next_no FROM "CableVersion" WHERE "cableMaterialNumber" = c."materialNumber";
  END IF;
  INSERT INTO "CableVersion" ("id", "cableMaterialNumber", "versionNo", "validFrom", "status", "snapshot", "bomVersionId", "reason", "createdBy", "sourceBatch")
  VALUES (new_id, c."materialNumber", next_no, now_ts, 'CURRENT', r13_cable_snapshot(c), COALESCE(bom_id, cur."bomVersionId"),
          COALESCE(nullif(current_setting('app.cable_version_reason', true), ''), 'Changed in the Cable Master'),
          nullif(current_setting('app.cable_version_by', true), ''),
          nullif(current_setting('app.cable_version_batch', true), ''));
  RETURN new_id;
END $$;

CREATE FUNCTION r13_cable_version_on_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF r13_cable_snapshot(NEW) IS DISTINCT FROM r13_cable_snapshot(OLD) THEN PERFORM r13_open_next_cable_version(NEW); END IF;
  RETURN NEW;
END $$;

-- A version is history: its design, number, start, reason and author never change. Only the CURRENT one is closed, and a BOM version can be linked once.
CREATE FUNCTION r13_cable_version_guard_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."cableMaterialNumber" IS DISTINCT FROM OLD."cableMaterialNumber" OR NEW."versionNo" IS DISTINCT FROM OLD."versionNo" OR NEW."validFrom" IS DISTINCT FROM OLD."validFrom"
     OR NEW."snapshot" IS DISTINCT FROM OLD."snapshot" OR NEW."reason" IS DISTINCT FROM OLD."reason" OR NEW."createdBy" IS DISTINCT FROM OLD."createdBy"
     OR NEW."sourceBatch" IS DISTINCT FROM OLD."sourceBatch" THEN
    RAISE EXCEPTION 'A cable version is never changed (version % of %).', OLD."versionNo", OLD."cableMaterialNumber" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."validTo" IS NOT NULL AND (NEW."validTo" IS DISTINCT FROM OLD."validTo" OR NEW."status" IS DISTINCT FROM OLD."status") THEN
    RAISE EXCEPTION 'A closed cable version is never reopened or changed.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF OLD."bomVersionId" IS NOT NULL AND NEW."bomVersionId" IS DISTINCT FROM OLD."bomVersionId" AND NEW."bomVersionId" IS NOT NULL THEN
    RAISE EXCEPTION 'The BOM version of a cable version is never changed.' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN NEW;
END $$;

-- No version is deleted while its cable exists (a version only goes with a cable that is itself deleted, which a used version blocks).
CREATE FUNCTION r13_cable_version_guard_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "CableMaster" WHERE "materialNumber" = OLD."cableMaterialNumber") THEN
    RAISE EXCEPTION 'A cable version is never deleted (version % of %).', OLD."versionNo", OLD."cableMaterialNumber" USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN OLD;
END $$;

-- A line bound to a Cable Master cable is pinned to a version of THAT cable: the current one unless a version of that cable is given.
CREATE FUNCTION r13_line_cable_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."materialNumber" IS NULL THEN
    NEW."cableVersionId" := NULL;
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."materialNumber" IS DISTINCT FROM OLD."materialNumber" AND NEW."cableVersionId" IS NOT DISTINCT FROM OLD."cableVersionId" THEN
    NEW."cableVersionId" := NULL;
  END IF;
  IF NEW."cableVersionId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "CableVersion" WHERE "id" = NEW."cableVersionId" AND "cableMaterialNumber" = NEW."materialNumber") THEN
    IF TG_OP = 'UPDATE' AND NEW."cableVersionId" IS DISTINCT FROM OLD."cableVersionId" THEN
      RAISE EXCEPTION 'That version belongs to another cable.' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    NEW."cableVersionId" := NULL;
  END IF;
  IF NEW."cableVersionId" IS NULL THEN
    SELECT "id" INTO NEW."cableVersionId" FROM "CableVersion" WHERE "cableMaterialNumber" = NEW."materialNumber" AND "validTo" IS NULL;
  END IF;
  RETURN NEW;
END $$;

-- A quotation line keeps the version its inquiry line used when the quotation was made: copied from the inquiry line when it names the same cable,
-- else the current version of its cable. Code that copies a previous quotation line passes the version explicitly and it is kept.
CREATE FUNCTION r13_quotation_line_cable_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."materialNumber" IS NULL THEN
    NEW."cableVersionId" := NULL;
    RETURN NEW;
  END IF;
  IF NEW."cableVersionId" IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM "CableVersion" WHERE "id" = NEW."cableVersionId" AND "cableMaterialNumber" = NEW."materialNumber") THEN
    NEW."cableVersionId" := NULL;
  END IF;
  IF NEW."cableVersionId" IS NULL AND NEW."inquiryLineId" IS NOT NULL THEN
    SELECT l."cableVersionId" INTO NEW."cableVersionId" FROM "CommercialInquiryLine" l
    WHERE l."id" = NEW."inquiryLineId" AND l."materialNumber" = NEW."materialNumber";
  END IF;
  IF NEW."cableVersionId" IS NULL THEN
    SELECT "id" INTO NEW."cableVersionId" FROM "CableVersion" WHERE "cableMaterialNumber" = NEW."materialNumber" AND "validTo" IS NULL;
  END IF;
  RETURN NEW;
END $$;

-- Backfill: version 1 of every existing cable (valid from its creation), before the triggers exist so the backfill is not run through them.
INSERT INTO "CableVersion" ("id", "cableMaterialNumber", "versionNo", "validFrom", "status", "snapshot", "reason", "createdBy", "sourceBatch")
SELECT 'cv_' || replace(gen_random_uuid()::text, '-', ''), c."materialNumber", 1, c."createdAt", 'CURRENT', r13_cable_snapshot(c),
       'Version 1: the cable as it was when versions were introduced', 'System (backfill)', c."sourceBatch"
FROM "CableMaster" c;

-- BOM version 1 only where it is clear: the cable has BOM lines, every line (source and governed) says version 1, and no BOM version exists yet.
INSERT INTO "BomVersion" ("id", "cableMaterialNumber", "versionNo", "label", "status", "source", "updatedAt")
SELECT 'bv_' || replace(gen_random_uuid()::text, '-', ''), c."materialNumber", 1, 'Version 1 (introduced with cable versions)', 'APPROVED', 'R13_10A_BACKFILL', now()
FROM "CableMaster" c
WHERE EXISTS (SELECT 1 FROM "CableBomLine" l WHERE l."cableMaterialNumber" = c."materialNumber")
  AND NOT EXISTS (SELECT 1 FROM "CableBomLine" l WHERE l."cableMaterialNumber" = c."materialNumber" AND l."bomVersion" <> 1)
  AND NOT EXISTS (SELECT 1 FROM "GovernedBomLine" g WHERE g."cableMaterialNumber" = c."materialNumber" AND g."bomVersion" <> 1)
  AND NOT EXISTS (SELECT 1 FROM "BomVersion" b WHERE b."cableMaterialNumber" = c."materialNumber");

INSERT INTO "BomVersionMigrationIssue" ("id", "cableMaterialNumber", "kind", "detail")
SELECT 'bmi_' || replace(gen_random_uuid()::text, '-', ''), c."materialNumber", 'R13_10A_MULTIPLE_BOM_VERSIONS',
       'The cable has BOM lines of more than one version number or governed lines that are not version 1; no BOM version was created and its cable version has none. A person settles which BOM version each cable version uses.'
FROM "CableMaster" c
WHERE (EXISTS (SELECT 1 FROM "CableBomLine" l WHERE l."cableMaterialNumber" = c."materialNumber" AND l."bomVersion" <> 1)
       OR EXISTS (SELECT 1 FROM "GovernedBomLine" g WHERE g."cableMaterialNumber" = c."materialNumber" AND g."bomVersion" <> 1))
  AND NOT EXISTS (SELECT 1 FROM "BomVersion" b WHERE b."cableMaterialNumber" = c."materialNumber");

UPDATE "CableVersion" v SET "bomVersionId" = b."id"
FROM "BomVersion" b
WHERE b."cableMaterialNumber" = v."cableMaterialNumber" AND b."versionNo" = 1 AND b."status" IN ('APPROVED', 'PUBLISHED') AND v."versionNo" = 1 AND v."bomVersionId" IS NULL;

UPDATE "CommercialInquiryLine" l SET "cableVersionId" = v."id"
FROM "CableVersion" v
WHERE v."cableMaterialNumber" = l."materialNumber" AND v."validTo" IS NULL AND l."cableVersionId" IS NULL;

UPDATE "CommercialQuotationLine" q SET "cableVersionId" = COALESCE(
  (SELECT l."cableVersionId" FROM "CommercialInquiryLine" l WHERE l."id" = q."inquiryLineId" AND l."materialNumber" = q."materialNumber"),
  (SELECT v."id" FROM "CableVersion" v WHERE v."cableMaterialNumber" = q."materialNumber" AND v."validTo" IS NULL))
WHERE q."materialNumber" IS NOT NULL AND q."cableVersionId" IS NULL;

CREATE TRIGGER "CableMaster_r13_version_ins" AFTER INSERT ON "CableMaster" FOR EACH ROW EXECUTE FUNCTION r13_cable_version_on_insert();
CREATE TRIGGER "CableMaster_r13_version_upd" AFTER UPDATE ON "CableMaster" FOR EACH ROW EXECUTE FUNCTION r13_cable_version_on_update();
CREATE TRIGGER "CableVersion_r13_guard_upd" BEFORE UPDATE ON "CableVersion" FOR EACH ROW EXECUTE FUNCTION r13_cable_version_guard_update();
CREATE TRIGGER "CableVersion_r13_guard_del" BEFORE DELETE ON "CableVersion" FOR EACH ROW EXECUTE FUNCTION r13_cable_version_guard_delete();
CREATE TRIGGER "CommercialInquiryLine_r13_cable_version" BEFORE INSERT OR UPDATE OF "materialNumber", "cableVersionId" ON "CommercialInquiryLine" FOR EACH ROW EXECUTE FUNCTION r13_line_cable_version();
CREATE TRIGGER "CommercialQuotationLine_r13_cable_version" BEFORE INSERT ON "CommercialQuotationLine" FOR EACH ROW EXECUTE FUNCTION r13_quotation_line_cable_version();
