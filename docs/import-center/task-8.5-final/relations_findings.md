# Task 8.5 follow-up: unresolved CABLE_DRUM_USAGE and NEGATIVE_VALUE findings

Read-only extraction. Dev DB `energya_dev` (container `eland-enterprise-platform-db`), batch `REVIEW-1797109604177` (exactly one `REVIEW-%` batch). Scripts: `scripts/c2/review85/relations/unresolvedDrumUsage.ts`, `scripts/c2/review85/relations/negativeValues.ts`. Nothing was written to the DB; source xlsx files were not re-read (values come from staged `rawJson`, which holds the original cell text). Tags: VERIFIED_DB = query result; VERIFIED_SOURCE = value verbatim from staged rawJson of the original file; INFERENCE; PENDING_BUSINESS.

## 0. Baseline reconciliation
| Metric | Baseline | Observed | Status |
|---|---|---|---|
| CABLE_DRUM_USAGE total / resolved / unresolved | 17,979 / 12,211 / 5,768 | 17,979 / 12,211 / 5,768 | matches [VERIFIED_DB] |
| NEGATIVE_VALUE warnings | 7,092 | 7,092 (DBOM Items 396, MBOM 6,696) | matches [VERIFIED_DB] |
| MBOM staged rows | 425,746 | 425,746 | matches [VERIFIED_DB] |
| MBOM "6,647 warnings" | 6,647 | 6,647 is the count of MBOM *rows with status WARNING*. MBOM carries 6,696 NEGATIVE_VALUE *issues* on 6,688 distinct rows; 41 of those rows also have DUPLICATE_KEY and so have status DUPLICATE, not WARNING (6,688 - 41 = 6,647) | reconciled [VERIFIED_DB] |

Similarly DBOM Items: 396 issues on 396 rows, 395 rows have status WARNING, 1 has status ERROR (also MISSING_REQUIRED) [VERIFIED_DB].

## A. Unresolved CABLE_DRUM_USAGE (Decision 4: leave pending; nothing assigned)

### A1. What resolution compares  [VERIFIED_SOURCE: src/server/importCenter/relations.ts]
- A CABLE_DRUM_USAGE draft is created for each non-DUPLICATE `Drums Used per Cable` row having both `materialNumber` and `drumCode` (mapped from header `Drum / LC Type`). fromKey = Material No., toKey = the `Drum / LC Type` value.
- It is `resolved` only if `toKey` is an **exact, case- and whitespace-sensitive string match** (no trim/collapse/normalisation in the comparison) to either (a) a `drumCode` (`Drum No.`) staged from the **Drums** sheet in the same batch (1,639 distinct codes), or (b) a `DrumMaster.drumCode` row already in the DB (16 rows in dev; none of them match any unresolved value).
- The `Put-up to Drums` sheet is NOT part of the CABLE_DRUM_USAGE reference set (it feeds PUTUP_DRUM). Its 1,615 distinct drum codes are all also in the Drums sheet [VERIFIED_DB], so using it would change nothing. Its 10 put-up codes (e.g. "Cartoon Spools") do not equal any unresolved value [VERIFIED_DB].
- Note: `ImportRelation.sourceRowId` is NULL for all 17,979 relations (buildRelations never sets it) [VERIFIED_DB]. The join to source rows was therefore done on (Material No., drum value) with multiplicity; all 5,768 unresolved relations were joined to exactly one source row each, 0 left unjoined [VERIFIED_DB]. All 17,979 usage rows have both material and drum values; there are 0 rows with an EMPTY/missing drum value [VERIFIED_DB].

### A2. Classification of the 5,768  [VERIFIED_DB; categories are script rules]
Rules tried in order, first hit with a unique drum key wins: trim; collapse inner whitespace; case-insensitive; strip punctuation/spaces; strip leading zeros; zero-pad numeric part; prefix/suffix contained drum key. Reference set = Drums sheet codes + DrumMaster.

| Category | Rows | Detail |
|---|---|---|
| POTENTIAL_IDENTIFIER_MISMATCH | 5,206 | rule `collapse_whitespace`: 5,203 (value `Air  Coils` with TWO spaces vs Drums-sheet key `Air Coils`); rule `strip_punctuation_and_spaces`: 3 (`EWD800 -2` vs `EWD800-2`). Other rules: 0 |
| OTHER_PACKAGING_WORD (air coils with length) | 397 | `Air coil 100 m` 392, `Air coil 90 m` 2, `Air coil 200 m` 2 (all class COIL, no Drums-sheet key); `Cartoon Spool 100m` 1 (class DRUM) |
| OTHER | 165 | all class DRUM, not matching after normalisation: `PSD3000` 118, `PWD09` 9, `LWD800 -1` 8, `D-بدون` 7 ("without"), `LWD2800-1..4`, `LWD2600-1/2`, `LWD3000-1/2`, `LWD630-1`, `LWD700-1`, `LWD2700-1` (a few rows each). Full list in the summary file |
| COIL (as standalone category) | 0 as primary; see note | the 5,203 + 392+2+2 = 5,599 rows with class COIL are accounted for in the two rows above; field `packagingKind` carries COIL for them |
| LC | 0 | no unresolved (or resolved) drum value contains an LC marker [VERIFIED_DB] |
| EMPTY / MISSING | 0 | |

Total 5,206 + 397 + 165 = 5,768. 21 distinct values; 5,391 distinct cables affected [VERIFIED_DB]. By source Class column: COIL 5,599 unresolved (2,026 resolved with exact `Air Coils`), DRUM 169 unresolved (10,185 resolved) [VERIFIED_DB].

Observations:
- 5,203 of 5,768 (90.2%) are caused solely by a double space in the original text `Air  Coils` vs `Air Coils` [VERIFIED_SOURCE via staged rawJson]. The same row's `LC Type Name` column holds single-spaced `Air Coils` [VERIFIED_DB]. Whether the double space is in the xlsx cell or was introduced at read time was not re-checked against the xlsx [UNVERIFIED, staged rawJson is documented as verbatim].
- `Air coil 100 m` etc. have no Drums-sheet row; `Air Coils` (length-less) exists [VERIFIED_DB]. Mapping a length-specific coil to the generic `Air Coils` drum would discard the length. [INFERENCE] these may be legitimate distinct packaging types missing from Drums master. [PENDING_BUSINESS]
- For `PSD3000`, `LWD800 -1` etc. the Drums sheet has near keys with a different suffix (`PSD3000-1`, `LWD800 -2`, `LWD800-0`); these are listed as `similarDrumKeysNotMatched` only, NOT matches. [PENDING_BUSINESS] whether they are the same drum.
- Nothing was assigned or changed; all remain unresolved per Decision 4.

Files (local `data/` folder, not tracked): `unresolved_cable_drum_usage.json` (5,768 records with `rawColumns`), `unresolved_cable_drum_usage_summary.json` (counts, rules, frequency table, class cross-tab).

## B. NEGATIVE_VALUE (Decision 6: report only, no reclassification)

Rule: validation.ts emits WARNING `NEGATIVE_VALUE` for any decimal/integer-typed mapped field with value < 0 [VERIFIED_SOURCE]. All 7,092 are severity WARNING; all have a rowId [VERIFIED_DB].

### B1. Breakdown  [VERIFIED_DB]
| Sheet | Original header (mapped field) | Issues |
|---|---|---|
| DBOM Items | No. of Elements (elementCount) | 396 |
| MBOM (Preferred Routing) | Scrap % (scrapPercent) | 6,680 |
| MBOM (Preferred Routing) | Quantity (quantity) | 8 |
| MBOM (Preferred Routing) | Quantity incl. Scrap (quantityInclScrap) | 8 |
| Total | | 7,092 on 7,084 distinct rows (the 8 quantity rows each have both quantity and quantityInclScrap issues) |

Unit of measurement: neither the MBOM nor the DBOM Items sheet has a unit column, so every record says "not in source" [VERIFIED_DB: rawJson headers]. Other rows context (base quantity = `For Quantity`, scrap %, operation, machine, variant) is in each record.
Other issues on same row: 58 rows flagged by `rowHasOtherIssues`: 16 are only the sibling negative issue on the 8 quantity rows; 41 MBOM rows also have DUPLICATE_KEY (ERROR); 1 DBOM Items row has MISSING_REQUIRED (ERROR). So 42 rows carry a non-negative-value issue; 7,042 have only the negative warning [VERIFIED_DB].

### B2. Patterns
- MBOM Scrap %: 6,680 negative values, range -85.934 to -0.016; in all 6,680 the Quantity is positive [VERIFIED_DB]. In 6,679, Quantity incl. Scrap is lower than Quantity and equals Quantity x (1 + Scrap%/100) within 0.5% (1 case equal: tiny scrap) [VERIFIED_DB]. [INFERENCE] a negative scrap % in these rows is internally consistent as a yield/gain factor (net requirement is below the gross), not a sign/typing error, but it is unusual; whether it is intended is [PENDING_BUSINESS]. Buckets: (-1,0) 193; (-5,-1] 3,621; (-20,-5] 107; <= -20: 2,759 [VERIFIED_DB]. Concentrated in Extrusion Insulation (4,835) and Bedding (821) operations; component types Compound 2,702, Additive 2,179, Conductor 1,500, Wire 286.
- MBOM Quantity <0 (8 rows, rows 32525, 40459, 66777, 66778, 77749, 77750, 95511, 95512): all component type Compound/Additive materials (VS02, SC01, XL08, CX05, XL08, CX08, ML04, HF30), quantityInclScrap also negative with the same sign [VERIFIED_DB]. [INFERENCE] SAP-style BOMs use negative quantities for co-products/by-products/returned material; consecutive row pairs (66777/66778, 77749/77750, 95511/95512) in the same operation of the same parent point that way but this is not confirmable from data. [PENDING_BUSINESS]
- DBOM Items No. of Elements: values -1 (392) and -6 (4), all component type Wire; 387 of 396 have no Component No. (blank), 9 have CR02 [VERIFIED_DB]; layer/part Wire 392, Filler 4. [INFERENCE] negative element counts on blank-component wire lines may be a marker for removal/deduction lines or a convention for a replacement; unconfirmed. [PENDING_BUSINESS]
- Concentration: 138 distinct components, 2,845 distinct parent materials. Top components: HF04 1,480; XL08 570; CX05 564; blank component (DBOM) 387; MV04 352; CX01 342; XL01 342; CR01 284. Top parent 10005828 with 48. Full top-50 lists are in the summary [VERIFIED_DB].
- Some component descriptions contain `?` where `°` is expected (e.g. "90 ?C"); this is in the staged rawJson; not checked against the xlsx [UNVERIFIED].

Files (local `data/` folder, not tracked): `negative_values.json` (7,092 rows, `rawColumns` included), `negative_values_summary.json`.
