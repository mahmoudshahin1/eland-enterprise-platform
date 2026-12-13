# Data Quality Issues

Date: 2026-12-13. Missing, conflicting and suspicious data found in the C2 export and the application master. Counts come from the Task 8.5 review (`docs/import-center/task-8.5-final/Task-8.5-Final-Review.md`). Examples are limited to a few codes; full lists are in `Unmatched-Records.xlsx` (confidential, not in git).

Evidence tags: [VERIFIED_DB] read-only DB query; [VERIFIED_SOURCE] read from xlsx or repository; [INFERENCE] our reading; [PENDING_BUSINESS] needs a department; [UNVERIFIED] not checked.

## A. Missing data

| # | Issue | Count | Example | Evidence | Source / sheet | Decision |
|---|---|---:|---|---|---|---|
| A1 | No itemCode or customerCode in any C2 column | 14,099 cables | all of "New Cables" | [VERIFIED_SOURCE] | Cables; workbook New Cables | DR-02 |
| A2 | Drum barrel, outerWidth, innerWidth, capacity not provided under those names | 1,537 drums | drums with no master row | [VERIFIED_SOURCE] | Drums; New Drums | DR-07 |
| A3 | Drum "Air Coils" with all dimensions 0 | 1 drum (2,026 usage rows) | `Air Coils` | [VERIFIED_SOURCE] | Drums | DR-08 |
| A4 | Blank Material No. in Cables | 21 rows | rows with empty key | [VERIFIED_SOURCE] | Cables | DR-05 |
| A5 | Blank Material No. in All Materials (`TPL-...` templates) | 64 rows | `TPL-` rows | [VERIFIED_SOURCE] | All Materials | DR-18 |
| A6 | Cables without a positive diameter / weight / designation among NEW rows | 60 / 54 / 15 (62 rows) | | [VERIFIED_SOURCE] | Cables | DR-02 |
| A7 | MBOM lines without Component No. | 96 | | [VERIFIED_DB] | MBOM | DR-16 |
| A8 | Unit of measure absent in MBOM, DBOM Items; unit not in file for drum dimensions | all rows | quantities with no unit column | [VERIFIED_SOURCE] | MBOM, DBOM Items, Drums | DR-13, DR-07 |
| A9 | Raw material UoM, price, supplier, copper/aluminium class not in C2 | 573 candidates | | [VERIFIED_DB] | All Materials | DR-13 |
| A10 | The meaning of column `Kind` is not documented in the workbook Read Me | all | raw / semi / finished / provision | [UNVERIFIED] | All Materials | DR-12 |

## B. Conflicting data

| # | Issue | Count | Example | Evidence | Source | Decision |
|---|---|---:|---|---|---|---|
| B1 | Cable weight differs between C2 and application master (rounding-only cases excluded) | 123 | 10009528: app 1886 kg/km, C2 1839.77 | [VERIFIED_DB] | Cables vs CableMaster | DR-04 |
| B2 | Cable diameter differs (all also have weight differences) | 103 (up to 3 mm) | 10009529: app 30.5 mm, C2 29.9 mm | [VERIFIED_DB] | same | DR-04 |
| B3 | Weight/diameter differences explained by rounding only (not flagged) | 307 weight cases | app stores integer kg/km | [VERIFIED_DB] | same | none |
| B4 | Duplicate keys across sheets (DUPLICATE_KEY, ERROR) | 3,000 | Cables 2, DBOM 5, DBOM Items 26, Routings 162, MBOM 2,805 | [VERIFIED_DB] | staged sheets | DR-18 |
| B5 | Material No. appearing twice in All Materials with different content | 5 | `10001781`, `10003688`, `AO206F`, `CS06`, `TSS1` | [VERIFIED_SOURCE] | All Materials | DR-18 |
| B6 | Description (Designation) is not a key: 6,158 distinct over 14,531 rows; app has 165 distinct descriptions over 432 cables | 617 weak potential matches | up to 4 candidates per row | [VERIFIED_DB] | Cables | DR-02 |
| B7 | Application drum with no C2 row; possible renamed twin | 1 | `EWD2900-9` vs `EWD2900-8` (same dimensions) | [VERIFIED_DB] [INFERENCE] | DrumMaster | DR-09 |
| B8 | Observed drum column conventions disagree on some drums | outerWidth 18 of 102, capacity 3, innerWidth 1 | `EWD2200-1`: 900 vs 1200 | [INFERENCE] | Drums vs DrumMaster | DR-07 |
| B9 | Both packaging spellings in the source: `Air  Coils` (two spaces) 5,203 cells versus `Air Coils` 9,255 | 5,203 | `Air  Coils` | [VERIFIED_SOURCE] | Drums Used per Cable | DR-10 |
| B10 | `STATUS_REQUIRES_REVIEW` rows | 331 | | [VERIFIED_DB] | staged sheets | promote as REVIEW |
| B11 | `BLOCKED_IN_SOURCE` rows | 3 | | [VERIFIED_DB] | staged sheets | P8 held |
| B12 | `MISSING_REQUIRED` rows | 262 | | [VERIFIED_DB] | staged sheets | P5/P6 hold |

## C. Suspicious data

| # | Issue | Count | Example | Evidence | Source | Decision |
|---|---|---:|---|---|---|---|
| C1 | Negative Scrap % in MBOM (range -85.934 to -0.016) | 6,680 | mostly Extrusion Insulation (4,835) and Bedding (821) | [VERIFIED_DB] | MBOM | DR-16 |
| C2 | Negative quantities (Compound/Additive; possible co-products) | 8 (+8 incl. scrap) | paired consecutive rows in 3 cases | [VERIFIED_DB] [INFERENCE] | MBOM | DR-16 |
| C3 | Negative element counts on Wire lines (-1: 392, -6: 4); 387 without Component No. | 396 | | [VERIFIED_DB] | DBOM Items | DR-16 |
| C4 | Pattern: quantity incl. scrap = quantity x (1 + scrap/100) in 6,679 of 6,680 negative-scrap rows | | | [INFERENCE] | MBOM | DR-16 |
| C5 | Unresolved drum values: `Air coil 100 m` 392 and other length-specific coils 5; `PSD3000` 118; `PWD09` 9; `LWD800 -1` 8; Arabic `D-بدون` 7; `EWD800 -2` 3 | 5,768 | | [VERIFIED_DB] | Drums Used per Cable | DR-10 |
| C6 | Legacy or non-current codes in Drums Used per Cable column A: only 3,993 of 12,028 distinct values exist in All Materials; 2,650 are cables | | `AR-20003823-AC3-B8-0A0`, `A-FIL001`, `10004814` | [VERIFIED_SOURCE] [INFERENCE] | Drums Used per Cable | DR-11 (renamed) |
| C7 | "?" where the degree sign is expected in some descriptions | not counted | | [UNVERIFIED] (not checked against the xlsx) | MBOM descriptions | none yet |
| C8 | Pseudo-item "Rewinding" used as a component | 250 lines | | [VERIFIED_SOURCE] | MBOM | DR-18 |
| C9 | 6 test-fixture RawMaterial rows beside 74 official ones | 6 | `I8-RM-TEST-99`, `I11-RM-COPPER` | [VERIFIED_DB] | application RawMaterial | DR-17 |
| C10 | Test-like Material No. in the C2 export | not counted | `10001587_Test` (finished cable, no BOM evidence) | [VERIFIED_SOURCE] | All Materials | DR-15 |
| C11 | 82 non-numeric Material Nos in Cables | 82 | | [VERIFIED_SOURCE] | Cables | info |
| C12 | 317 cables with Kind semi; 149 finished cables without DBOM; 37 semi rows without production evidence; finished Core 2,529 and Conductor 190 | | | [VERIFIED_SOURCE] | Cables, All Materials | DR-05, DR-15 |
| C13 | Normalising Material Nos is lossy: 89 collisions across different codes, 0 extra raw-material matches | 89 | | [VERIFIED_SOURCE] | All Materials | none (do not normalise) |
| C14 | 3,619 of 3,693 BOM components not in RawMaterial; about 3,000 are semi-finished produced in-house | 3,619 | | [VERIFIED_DB] [INFERENCE] | DBOM Items, MBOM | DR-12, DR-13 |
| C15 | Baseline figure "14,529 cables with Material No." does not reproduce (verified 14,510 non-blank) | | | [VERIFIED_SOURCE] | Cables | R-7 |
