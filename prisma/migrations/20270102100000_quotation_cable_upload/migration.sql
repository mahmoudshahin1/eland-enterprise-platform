-- Cables uploaded on a quotation: the import knows its quotation, and each line knows the import row that lets it use a cable (or a BOM)
-- that is not in the Cable Master yet. Additive.
-- Rollback: drop the two columns; lines that use a waiting cable then wait for the master again. The function may stay.
ALTER TABLE "CableImportBatch" ADD COLUMN "inquiryId" TEXT;
CREATE INDEX "CableImportBatch_inquiryId_idx" ON "CableImportBatch"("inquiryId");
ALTER TABLE "CableImportBatch" ADD CONSTRAINT "CableImportBatch_inquiryId_fkey" FOREIGN KEY ("inquiryId") REFERENCES "CommercialInquiry"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "CommercialInquiryLine" ADD COLUMN "cableImportRowId" TEXT;
CREATE INDEX "CommercialInquiryLine_cableImportRowId_idx" ON "CommercialInquiryLine"("cableImportRowId");
ALTER TABLE "CommercialInquiryLine" ADD CONSTRAINT "CommercialInquiryLine_cableImportRowId_fkey" FOREIGN KEY ("cableImportRowId") REFERENCES "CableImportRow"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A version a quotation uses and the master does not (status PROPOSED, never current) already holds a number: the next version is numbered
-- after every version of the cable, not after the current one.
CREATE OR REPLACE FUNCTION r13_open_next_cable_version(c "CableMaster") RETURNS text LANGUAGE plpgsql AS $$
DECLARE cur "CableVersion"%ROWTYPE; next_no integer; new_id text := 'cv_' || replace(gen_random_uuid()::text, '-', ''); now_ts timestamp(3) := date_trunc('milliseconds', now());
        bom_id text := nullif(current_setting('app.cable_version_bom', true), '');
BEGIN
  SELECT * INTO cur FROM "CableVersion" WHERE "cableMaterialNumber" = c."materialNumber" AND "validTo" IS NULL FOR NO KEY UPDATE;
  IF FOUND THEN
    UPDATE "CableVersion" SET "validTo" = now_ts, "status" = 'SUPERSEDED' WHERE "id" = cur."id";
  END IF;
  SELECT COALESCE(MAX("versionNo"), 0) + 1 INTO next_no FROM "CableVersion" WHERE "cableMaterialNumber" = c."materialNumber";
  INSERT INTO "CableVersion" ("id", "cableMaterialNumber", "versionNo", "validFrom", "status", "snapshot", "bomVersionId", "reason", "createdBy", "sourceBatch")
  VALUES (new_id, c."materialNumber", next_no, now_ts, 'CURRENT', r13_cable_snapshot(c), COALESCE(bom_id, cur."bomVersionId"),
          COALESCE(nullif(current_setting('app.cable_version_reason', true), ''), 'Changed in the Cable Master'),
          nullif(current_setting('app.cable_version_by', true), ''),
          nullif(current_setting('app.cable_version_batch', true), ''));
  RETURN new_id;
END $$;
