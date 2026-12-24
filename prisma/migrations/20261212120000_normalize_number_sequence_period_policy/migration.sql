UPDATE "NumberSequence"
SET "resetPolicy" = 'YEARLY'
WHERE "resetPolicy" = 'YEAR';

UPDATE "NumberSequence"
SET "resetPolicy" = 'MONTHLY'
WHERE "resetPolicy" = 'MONTH';

-- A non-periodic counter is not used after a sequence becomes yearly/monthly.
-- The first allocation recreates the correct period row and collision-skips any
-- historical issued values, preserving existing document numbers.
DELETE FROM "NumberSequenceCounter" c
USING "NumberSequence" s
WHERE c."sequenceCode" = s."code"
  AND c."periodKey" = 'ALL'
  AND s."resetPolicy" IN ('YEARLY', 'MONTHLY');
