-- Governed lines are keyed per process stage so the same raw material in two stages no longer overwrites.
-- Existing rows get processStage = '' (legacy, no stage).
ALTER TABLE "public"."GovernedBomLine" ADD COLUMN     "processStage" TEXT NOT NULL DEFAULT '';

DROP INDEX "public"."GovernedBomLine_cableMaterialNumber_rawMaterialCode_bomVersion_key";

CREATE UNIQUE INDEX "GovernedBomLine_cableMaterialNumber_rawMaterialCode_bomVersion_processStage_key" ON "public"."GovernedBomLine"("cableMaterialNumber", "rawMaterialCode", "bomVersion", "processStage");
