-- Standard flow (24 Dec): the margin and the discount Sales enters on a quotation, for all its cables (header) or for one
-- cable (line; a line value wins over the header). Additive: four nullable columns, percent (20 = 20%); null = not entered,
-- so every existing quotation is priced exactly as before. VIP (Eland) quotations never use them.
--
-- Rollback (the entered percentages are lost; prices already saved stay):
--   ALTER TABLE "CommercialQuotationLine" DROP COLUMN "salesDiscountPercent", DROP COLUMN "salesMarginPercent";
--   ALTER TABLE "CommercialQuotation" DROP COLUMN "salesDiscountPercent", DROP COLUMN "salesMarginPercent";

ALTER TABLE "CommercialQuotation" ADD COLUMN "salesMarginPercent" DECIMAL(7,4), ADD COLUMN "salesDiscountPercent" DECIMAL(7,4);
ALTER TABLE "CommercialQuotationLine" ADD COLUMN "salesMarginPercent" DECIMAL(7,4), ADD COLUMN "salesDiscountPercent" DECIMAL(7,4);
