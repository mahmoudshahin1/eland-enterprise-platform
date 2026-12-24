-- R13-8A: the four container types get their specification from the values the code already holds, approved by the business
-- owner on 2026-12-21 (the owner's answer O10: "the sizes and payload are in the code"). Data only, no table changes.
--
--   internal width 2350 mm and payload 26000 kg for all four types (company container-study macro, the stricter payload);
--   usable length 5900 mm for 20STD and 12000 mm for 40STD, 40HQ and 40OT (the same macro);
--   internal height 2390 mm for 20STD, 40STD and 40OT and 2700 mm for 40HQ (the container specs of the Eland catalogue).
--
-- Door size, loading clearance and the floor ratings are NOT in the code: they stay empty, and every plan lists them as
-- missing data (a plan with them missing is PRELIMINARY, never FINAL). 40OT keeps its own row; nothing is borrowed from 40STD.
-- A type that already has a version (entered by hand before this step) is left exactly as it is.
--
-- Rollback (only the rows this migration added, found by their source text; versions someone entered by hand are untouched):
--   DELETE FROM "ContainerSafetySpecVersion" WHERE "sourceRef" = 'values in code, approved by the business owner 2026-12-21';
--   DELETE FROM "ContainerSafetySpec" s WHERE s."id" LIKE 'r13-container-spec-%' AND NOT EXISTS (SELECT 1 FROM "ContainerSafetySpecVersion" v WHERE v."specId" = s."id");

INSERT INTO "ContainerSafetySpec" ("id", "typeCode") VALUES
  ('r13-container-spec-20STD', '20STD'),
  ('r13-container-spec-40STD', '40STD'),
  ('r13-container-spec-40HQ', '40HQ'),
  ('r13-container-spec-40OT', '40OT')
ON CONFLICT ("typeCode") DO NOTHING;

INSERT INTO "ContainerSafetySpecVersion"
  ("id", "specId", "versionNo", "payloadKg", "internalLengthMm", "internalWidthMm", "internalHeightMm", "sourceRef", "status", "verifiedBy", "verifiedAt")
SELECT 'r13-container-ver-' || s."typeCode" || '-1', s."id", 1, 26000, v."len", 2350, v."height",
       'values in code, approved by the business owner 2026-12-21', 'VERIFIED'::"SafetyDataStatus",
       'Business owner (values in the code, approved 2026-12-21)', TIMESTAMP '2026-12-21 21:07:00'
FROM "ContainerSafetySpec" s
JOIN (VALUES ('20STD', 5900, 2390), ('40STD', 12000, 2390), ('40HQ', 12000, 2700), ('40OT', 12000, 2390)) AS v("typeCode", "len", "height")
  ON v."typeCode" = s."typeCode"
WHERE NOT EXISTS (SELECT 1 FROM "ContainerSafetySpecVersion" x WHERE x."specId" = s."id");
