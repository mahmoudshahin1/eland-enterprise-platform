-- R13-14.5: a raw material price typed by Costing inside a quotation. Additive: one nullable column and one index.
--
--   "RawMaterialPrice"."quotationKey"
--        The quotation family the price was typed in (its customer and its version group). Until the price is approved it counts in that
--        quotation only. Empty for every price there is today and for every price entered in Raw Material Prices: nothing changes for them.
--
-- Rollback (typed prices that are still waiting then count nowhere until they are approved, as before this step):
--   DROP INDEX "RawMaterialPrice_quotationKey_idx";
--   ALTER TABLE "RawMaterialPrice" DROP COLUMN "quotationKey";

ALTER TABLE "RawMaterialPrice" ADD COLUMN "quotationKey" TEXT;

CREATE INDEX "RawMaterialPrice_quotationKey_idx" ON "RawMaterialPrice"("quotationKey");
