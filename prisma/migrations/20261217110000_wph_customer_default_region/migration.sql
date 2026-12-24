-- WP-H: a customer's default market region (Local, Export Europe, Export Africa). Additive and nullable.
-- New Quotation fills the quotation's region from it; Sales can still change it per quotation.
ALTER TABLE "public"."Customer" ADD COLUMN IF NOT EXISTS "defaultMarketRegion" "public"."QuotationMarketRegion";
