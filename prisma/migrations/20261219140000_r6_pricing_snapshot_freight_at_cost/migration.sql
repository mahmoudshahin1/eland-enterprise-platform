-- R6: the freight at cost the Price step added on top of a line's price (withFreightOnTop), recorded at Price time so
-- the Sales offer's "Incl. freight at cost" shows exactly what the price carries. Additive and nullable: rows priced
-- before this keep NULL and show nothing.
ALTER TABLE "CommercialPricingSnapshot" ADD COLUMN "freightAtCost" DECIMAL(65,30);
