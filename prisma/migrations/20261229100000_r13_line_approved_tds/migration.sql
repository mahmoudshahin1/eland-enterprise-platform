-- R13-14.3: the approved TDS of a cable version as the technical offer of a quotation line. Additive: one nullable column and one trigger.
--
--   "CommercialInquiryLineAttachment"."cableTdsId"   the approved TDS a line's file is (source APPROVED_CABLE_TDS; same stored file).
--   r13_drop_stale_approved_tds                      a line that moves to another cable or cable version, by any path, loses that file:
--                                                    a customer never receives the TDS of a version the line no longer uses.
--
-- Rollback (run in this order; the rows of source APPROVED_CABLE_TDS go first, the stored files stay with "CableTds"):
--   DROP TRIGGER "r13_line_drop_stale_approved_tds" ON "CommercialInquiryLine";
--   DROP FUNCTION r13_drop_stale_approved_tds();
--   DELETE FROM "CommercialInquiryLineAttachment" WHERE "source" = 'APPROVED_CABLE_TDS';
--   ALTER TABLE "CommercialInquiryLineAttachment" DROP COLUMN "cableTdsId";

ALTER TABLE "CommercialInquiryLineAttachment" ADD COLUMN "cableTdsId" TEXT;
CREATE INDEX "CommercialInquiryLineAttachment_cableTdsId_idx" ON "CommercialInquiryLineAttachment"("cableTdsId");
ALTER TABLE "CommercialInquiryLineAttachment" ADD CONSTRAINT "CommercialInquiryLineAttachment_cableTdsId_fkey" FOREIGN KEY ("cableTdsId") REFERENCES "CableTds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE FUNCTION r13_drop_stale_approved_tds() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM "CommercialInquiryLineAttachment" a
   WHERE a."inquiryLineId" = NEW."id" AND a."source" = 'APPROVED_CABLE_TDS'
     AND NOT EXISTS (SELECT 1 FROM "CableTds" t
                      WHERE t."id" = a."cableTdsId" AND t."cableVersionId" = NEW."cableVersionId" AND t."cableMaterialNumber" = NEW."materialNumber");
  RETURN NULL;
END $$;

-- AFTER, with the values the line ends with: the version of a line is chosen by an earlier (BEFORE) trigger.
CREATE TRIGGER "r13_line_drop_stale_approved_tds" AFTER UPDATE ON "CommercialInquiryLine" FOR EACH ROW
WHEN (OLD."materialNumber" IS DISTINCT FROM NEW."materialNumber" OR OLD."cableVersionId" IS DISTINCT FROM NEW."cableVersionId")
EXECUTE FUNCTION r13_drop_stale_approved_tds();
