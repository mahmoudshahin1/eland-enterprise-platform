-- Same raw material in different process stages (decision D5, approved).
-- Existing rows get processStage = '' so no data is lost; the old unique index is replaced by one that includes the stage.
ALTER TABLE "public"."CableBomLine" ADD COLUMN     "processStage" TEXT NOT NULL DEFAULT '';

DROP INDEX "public"."CableBomLine_cableMaterialNumber_rawMaterialCode_bomVersion_key";

CREATE UNIQUE INDEX "CableBomLine_cableMaterialNumber_rawMaterialCode_bomVersion_processStage_key" ON "public"."CableBomLine"("cableMaterialNumber", "rawMaterialCode", "bomVersion", "processStage");
