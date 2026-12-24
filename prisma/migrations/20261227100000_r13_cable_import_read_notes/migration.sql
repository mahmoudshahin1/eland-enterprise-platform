-- R13-14.1: what an upload of the cable import did not read, kept for the approver. Additive: one nullable column.
--
--   "CableImportBatch"."readNotes"
--        A list of sentences (columns the template does not know). Empty for every batch there is today.
--
-- Rollback (the notes of uploads made since are lost; nothing else changes):
--   ALTER TABLE "CableImportBatch" DROP COLUMN "readNotes";

ALTER TABLE "CableImportBatch" ADD COLUMN "readNotes" JSONB;
