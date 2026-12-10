-- rc8: lines created by "Send to Technical Office" stored the length in km inside requestedQuantity (the drums
-- column). Once a cutting length was entered, drums x cutting multiplied the km figure (15 km -> 15 drums x 2000 m).
-- Lines that still have no cutting length and no drum schedule are normalised: drums = 1 (to be planned), length in m.
UPDATE "CommercialInquiryLine"
SET "requestedQuantity" = 1,
    "quantityUom" = 'M'
WHERE "technicalOfficeRequestId" IS NOT NULL
  AND "cuttingLengthMeters" IS NULL
  AND "drumSchedule" IS NULL
  AND "quantityUom" = 'KM'
  AND "requestedLengthMeters" = "requestedQuantity" * 1000;
