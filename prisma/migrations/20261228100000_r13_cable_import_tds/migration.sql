-- R13-14.2: TDS PDFs uploaded with a cable import, and the approved TDS of a cable version. Additive: two new tables; one function replaced.
--
--   "CableImportTds"   one PDF of an import batch, waiting with its row (no row = not matched). Never hard-deleted: REMOVED is a status.
--   "CableTds"         the approved TDS of a cable version, history kept. At most one CURRENT per cable version (partial unique index);
--                      a row is never changed except to be superseded.
--   r13_open_next_cable_version  locks the current version row FOR NO KEY UPDATE instead of FOR UPDATE (nothing else in it changes), so a
--                      new enquiry or quotation line on the cable (a foreign-key check, KEY SHARE) no longer waits for a running approval.
--
-- Rollback (the TDS records are lost; the stored files stay; run in this order):
--   DROP TABLE "CableTds";
--   DROP TABLE "CableImportTds";
--   and put the earlier function back:
--   CREATE OR REPLACE FUNCTION r13_open_next_cable_version(c "CableMaster") RETURNS text LANGUAGE plpgsql AS $$
--   DECLARE cur "CableVersion"%ROWTYPE; next_no integer; new_id text := 'cv_' || replace(gen_random_uuid()::text, '-', ''); now_ts timestamp(3) := date_trunc('milliseconds', now());
--           bom_id text := nullif(current_setting('app.cable_version_bom', true), '');
--   BEGIN
--     SELECT * INTO cur FROM "CableVersion" WHERE "cableMaterialNumber" = c."materialNumber" AND "validTo" IS NULL FOR UPDATE;
--     IF FOUND THEN
--       UPDATE "CableVersion" SET "validTo" = now_ts, "status" = 'SUPERSEDED' WHERE "id" = cur."id";
--       next_no := cur."versionNo" + 1;
--     ELSE
--       SELECT COALESCE(MAX("versionNo"), 0) + 1 INTO next_no FROM "CableVersion" WHERE "cableMaterialNumber" = c."materialNumber";
--     END IF;
--     INSERT INTO "CableVersion" ("id", "cableMaterialNumber", "versionNo", "validFrom", "status", "snapshot", "bomVersionId", "reason", "createdBy", "sourceBatch")
--     VALUES (new_id, c."materialNumber", next_no, now_ts, 'CURRENT', r13_cable_snapshot(c), COALESCE(bom_id, cur."bomVersionId"),
--             COALESCE(nullif(current_setting('app.cable_version_reason', true), ''), 'Changed in the Cable Master'),
--             nullif(current_setting('app.cable_version_by', true), ''),
--             nullif(current_setting('app.cable_version_batch', true), ''));
--     RETURN new_id;
--   END $$;

CREATE TABLE "CableImportTds" (
  "id" TEXT NOT NULL,
  "batchId" TEXT NOT NULL,
  "storedFileId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "sha256" TEXT NOT NULL,
  "rowId" TEXT,
  "matchedBy" TEXT,
  "unmatchedReason" TEXT,
  "uploadedByUserId" TEXT NOT NULL,
  "uploadedByName" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "status" TEXT NOT NULL DEFAULT 'PENDING_APPROVAL',
  "decidedByUserId" TEXT,
  "decidedByName" TEXT,
  "decidedAt" TIMESTAMP(3),
  "decisionReason" TEXT,
  CONSTRAINT "CableImportTds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CableImportTds_status_check" CHECK ("status" IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'REMOVED')),
  CONSTRAINT "CableImportTds_matchedBy_check" CHECK ("matchedBy" IS NULL OR "matchedBy" IN ('FILE_NAME', 'PERSON'))
);
CREATE INDEX "CableImportTds_batchId_idx" ON "CableImportTds"("batchId");
CREATE INDEX "CableImportTds_rowId_idx" ON "CableImportTds"("rowId");
CREATE INDEX "CableImportTds_storedFileId_idx" ON "CableImportTds"("storedFileId");
ALTER TABLE "CableImportTds" ADD CONSTRAINT "CableImportTds_batchId_fkey" FOREIGN KEY ("batchId") REFERENCES "CableImportBatch"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CableImportTds" ADD CONSTRAINT "CableImportTds_rowId_fkey" FOREIGN KEY ("rowId") REFERENCES "CableImportRow"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "CableImportTds" ADD CONSTRAINT "CableImportTds_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "CableTds" (
  "id" TEXT NOT NULL,
  "cableMaterialNumber" TEXT NOT NULL,
  "cableVersionId" TEXT NOT NULL,
  "storedFileId" TEXT NOT NULL,
  "fileName" TEXT NOT NULL,
  "uploadedByUserId" TEXT NOT NULL,
  "uploadedByName" TEXT,
  "approvedById" TEXT,
  "approvedByName" TEXT,
  "approvedAt" TIMESTAMP(3) NOT NULL,
  "sourceBatchId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'CURRENT',
  "supersededAt" TIMESTAMP(3),
  CONSTRAINT "CableTds_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "CableTds_status_check" CHECK ("status" IN ('CURRENT', 'SUPERSEDED'))
);
CREATE UNIQUE INDEX "CableTds_one_current_per_version" ON "CableTds"("cableVersionId") WHERE "status" = 'CURRENT';
CREATE INDEX "CableTds_cableVersionId_idx" ON "CableTds"("cableVersionId");
CREATE INDEX "CableTds_cableMaterialNumber_idx" ON "CableTds"("cableMaterialNumber");
CREATE INDEX "CableTds_sourceBatchId_idx" ON "CableTds"("sourceBatchId");
CREATE INDEX "CableTds_storedFileId_idx" ON "CableTds"("storedFileId");
ALTER TABLE "CableTds" ADD CONSTRAINT "CableTds_cableVersionId_fkey" FOREIGN KEY ("cableVersionId") REFERENCES "CableVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "CableTds" ADD CONSTRAINT "CableTds_storedFileId_fkey" FOREIGN KEY ("storedFileId") REFERENCES "StoredFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE OR REPLACE FUNCTION r13_open_next_cable_version(c "CableMaster") RETURNS text LANGUAGE plpgsql AS $$
DECLARE cur "CableVersion"%ROWTYPE; next_no integer; new_id text := 'cv_' || replace(gen_random_uuid()::text, '-', ''); now_ts timestamp(3) := date_trunc('milliseconds', now());
        bom_id text := nullif(current_setting('app.cable_version_bom', true), '');
BEGIN
  SELECT * INTO cur FROM "CableVersion" WHERE "cableMaterialNumber" = c."materialNumber" AND "validTo" IS NULL FOR NO KEY UPDATE;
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
