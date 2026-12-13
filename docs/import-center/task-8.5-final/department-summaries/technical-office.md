# Technical Office: cable master review summary

Workbook: `Task-8.5-Review-Workbook.xlsx` (local file, not in git). Evidence tags: [VERIFIED_DB] checked in the database, [VERIFIED_SOURCE] read from the Excel files, [INFERENCE] our reading, [PENDING_BUSINESS] your decision.

## The issue

The new C2 export has 14,531 cable rows. The application already holds 432 cables (real data loaded from the official Energya cable master). Each cable in the application has an `itemCode` and a `customerCode` (header "Specification Code"). The C2 export has no column that contains either code, so every cable that is not already in the application needs these two codes entered by your department. Nothing is invented by the system.

## Evidence

| Finding | Number | Tag |
|---|---:|---|
| Application cables found in C2 by Material No. | 432 of 432 | [VERIFIED_DB] |
| C2 rows already in the application, same weight and diameter (allowing rounding) | 309 | [VERIFIED_DB] |
| Already in the application, but weight or diameter differ beyond rounding | 123 (103 also differ in diameter, up to 3 mm) | [VERIFIED_DB] |
| Possible match by Designation only (LOW confidence: 165 distinct descriptions across 432 cables) | 617 | [VERIFIED_DB] |
| New rows (includes 21 with no Material No. and 2 repeated rows) | 13,482 | [VERIFIED_DB] |
| Rows needing itemCode and customerCode from you | 14,099 | [VERIFIED_DB] |
| Semi-finished cables (Kind = semi) in the Cables sheet | 317 | [VERIFIED_SOURCE] |
| Rows where a C2 column could supply either code | 0 | [VERIFIED_SOURCE] |

Rounding rule used: the application stores weight as a whole number and diameter with one decimal; a C2 value that rounds to the application value is not counted as a difference. Without that rule only 2 rows are exact.

Material No. cannot fill the codes: it equals itemCode in 0 of 432 cables. The first part of "Designation 2" matches customerCode in 430 of 432 cables, but this is an observation, not a rule.

## Decisions required

1. Who enters itemCode and customerCode for the 14,099 rows: the Manager only, or also an authorized Engineer? Today the Engineer role can only view the cable master. Either grant edit rights, or let the Engineer prepare values and the Manager approve. [PENDING_BUSINESS]
2. For the 617 possible matches: confirm or reject each candidate. One design can map to several code pairs, so these are only hints.
3. For the 123 cables with differing weight or diameter: which source is correct, C2 or the existing master?
4. Should the 317 semi-finished cables and the 21 rows without Material No. be kept out of the cable master?
5. Are finished Core (2,529) and Conductor (190) materials cable master items, or semi-finished? Also review 149 finished cables with no design BOM and 37 semi rows with no production evidence.
6. May the first part of "Designation 2" be offered as a customerCode suggestion?
7. Confirm that the application master (432 cables) is the final master.
8. Which row is correct for duplicate Material Nos CS06, AO206F, TSS1, and what to do with the 64 `TPL-` template rows?

## Sheets to open

`1 CableMaster Matching`, `3 Missing Cable Codes`, `11 Material No Cross-Sheet`, `12 Technical Findings` (R-5), `13 Decision Register`.
