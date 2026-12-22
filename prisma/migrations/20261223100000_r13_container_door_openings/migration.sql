-- R13-8A (owner decision O32): the door openings of the four container types, from a shipping line's published specification
-- (width x height, mm): 20STD and 40STD 2340 x 2292, 40HQ 2340 x 2597, 40OT 2340 x 2276. They are example values that Energya has not
-- verified, so they are NOT put on the VERIFIED version: each type gets a second version, a DRAFT, that copies the verified size and
-- payload and adds the door. The plan checks use a draft's door as a limit and list "not verified" as missing data (a plan stays
-- PRELIMINARY); a Technical Office manager verifies the draft (after adding the loading clearance and the floor ratings it needs).
-- Data only, no table changes. A type that already has a second version (entered by hand) is left exactly as it is.
--
-- Rollback (only the rows this migration added, found by their source text and draft status):
--   DELETE FROM "ContainerSafetySpecVersion" WHERE "sourceRef" = 'Hapag-Lloyd published specification, example values, not verified by Energya' AND "status" = 'DRAFT';

INSERT INTO "ContainerSafetySpecVersion"
  ("id", "specId", "versionNo", "payloadKg", "internalLengthMm", "internalWidthMm", "internalHeightMm", "doorWidthMm", "doorHeightMm", "sourceRef", "status", "createdBy")
SELECT 'r13-container-ver-' || s."typeCode" || '-2', s."id", 2, v1."payloadKg", v1."internalLengthMm", v1."internalWidthMm", v1."internalHeightMm",
       d."doorWidth", d."doorHeight",
       'Hapag-Lloyd published specification, example values, not verified by Energya', 'DRAFT'::"SafetyDataStatus",
       'System (published example values, not verified)'
FROM "ContainerSafetySpec" s
JOIN "ContainerSafetySpecVersion" v1 ON v1."specId" = s."id" AND v1."versionNo" = 1 AND v1."sourceRef" = 'values in code, approved by the business owner 2026-12-21'
JOIN (VALUES ('20STD', 2340, 2292), ('40STD', 2340, 2292), ('40HQ', 2340, 2597), ('40OT', 2340, 2276)) AS d("typeCode", "doorWidth", "doorHeight")
  ON d."typeCode" = s."typeCode"
WHERE NOT EXISTS (SELECT 1 FROM "ContainerSafetySpecVersion" x WHERE x."specId" = s."id" AND x."versionNo" = 2);
