-- R13-7B: drum lagging (the timber or board cover fixed round a drum over the wound cable).
-- Additive only: three nullable columns on "DrumMaster" for the drum with its lagging (empty weight, outer diameter, outer
-- width; null = not entered, nothing is estimated) and two columns on "V2DrumPlanLine" (the row was lagged when the plan was
-- saved, and what was missing). The lagging choices themselves (quotation, cable, drum) are kept in the existing JSON of the
-- quotation header and of the cable line, so no other table changes.
--
-- Rollback (nothing else reads these columns before this step's code is deployed):
--   ALTER TABLE "V2DrumPlanLine" DROP COLUMN "laggingIssues", DROP COLUMN "lagged";
--   ALTER TABLE "DrumMaster" DROP COLUMN "laggedOuterWidthMm", DROP COLUMN "laggedOuterDiameterMm", DROP COLUMN "laggedEmptyDrumNetWeightKg";

ALTER TABLE "DrumMaster"
  ADD COLUMN "laggedEmptyDrumNetWeightKg" DECIMAL(65,30),
  ADD COLUMN "laggedOuterDiameterMm" DECIMAL(65,30),
  ADD COLUMN "laggedOuterWidthMm" DECIMAL(65,30);

ALTER TABLE "V2DrumPlanLine"
  ADD COLUMN "lagged" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "laggingIssues" JSONB;
