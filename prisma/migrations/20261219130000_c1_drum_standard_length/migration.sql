-- C1: the standard production length of a drum plan row (OneFlow drum schedule `cut`), entered by Costing; drum scrap
-- is (standard length - drum length) per drum. Additive and nullable: existing rows keep NULL (no drum scrap).
ALTER TABLE "V2DrumPlanLine" ADD COLUMN "standardProductionLengthM" DECIMAL(65,30);
