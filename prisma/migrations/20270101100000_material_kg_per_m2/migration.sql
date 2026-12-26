-- Tapes are bought by the kg and used by the square metre: the weight of one m2 turns the BOM quantity into kg for the cost.
-- Additive. Empty means not entered: the material is then named as left out of the cost, never estimated.
-- Rollback: ALTER TABLE "RawMaterial" DROP COLUMN "kgPerM2"; (the entered weights are lost, costed quotations keep their cost).
ALTER TABLE "RawMaterial" ADD COLUMN "kgPerM2" DECIMAL(65,30);
ALTER TABLE "RawMaterial" ADD CONSTRAINT "RawMaterial_kgPerM2_positive" CHECK ("kgPerM2" IS NULL OR "kgPerM2" > 0);
