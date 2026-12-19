-- C1: store the CBE buy side next to the sell side of an exchange rate (additive, nullable; existing rows keep NULL).
ALTER TABLE "CostingExchangeRate" ADD COLUMN "buyRate" DECIMAL(65,30);
