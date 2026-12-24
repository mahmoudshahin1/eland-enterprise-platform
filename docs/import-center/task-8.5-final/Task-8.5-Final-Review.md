# Task 8.5 Final Review: Eland C2 Import Center

Status: review package for the Opus reviewer. Documentation only. Nothing was written to any database, `src/` and `prisma/` were not touched, Task 9 has NOT started.

Evidence tags used on every claim:

| Tag | Meaning |
|---|---|
| [VERIFIED_DB] | Result of a read-only query on a database |
| [VERIFIED_SOURCE] | Read directly from an xlsx file or repository file |
| [INFERENCE] | Our reading of the evidence; not a fact |
| [PENDING_BUSINESS] | Needs a business decision from a department |
| [UNVERIFIED] | Not checked, or could not be checked |

Companion files: `Task-8.5-Review-Workbook.xlsx` (all record-level evidence, 14 sheets), `department-summaries/*.md` (one page per department), `matching_findings.md`, `materials_findings.md`, `relations_findings.md` (investigator notes). Reproduction scripts: `scripts/c2/review85/**`.

---

## 1. Original baseline (historical, unchanged)

Source: `docs/import-center/canonical-mapping-review.md` and `canonical-mapping-review-data.json` (batch `REVIEW-1797109604177`). Reproduced here without edits. The old report stays in the repository as history.

### 1.1 Per-sheet counts

| Sheet | Data type | Source rows | Valid | Warning | Error | Duplicate |
|---|---|---:|---:|---:|---:|---:|
| Cables | `c2_cable` | 14,531 | 14,493 | 15 | 21 | 2 |
| Drums | `c2_drum` | 1,639 | 1,602 | 37 | 0 | 0 |
| Put-up to Drums | `c2_putup_drum` | 1,615 | 1,615 | 0 | 0 | 0 |
| Drums Used per Cable | `c2_drum_usage` | 17,979 | 17,979 | 0 | 0 | 0 |
| DBOM | `c2_dbom` | 21,184 | 21,038 | 133 | 8 | 5 |
| DBOM Items | `c2_dbom_item` | 164,156 | 163,659 | 395 | 76 | 26 |
| Routings | `c2_routing` | 16,931 | 16,658 | 104 | 7 | 162 |
| MBOM (Preferred Routing) | `c2_mbom` | 425,746 | 416,144 | 6,647 | 150 | 2,805 |
| Total | | 663,781 | | | | |

### 1.2 Validation issues

| Code | Severity | Count |
|---|---|---:|
| `NEGATIVE_VALUE` | WARNING | 7,092 |
| `DUPLICATE_KEY` | ERROR | 3,000 |
| `STATUS_REQUIRES_REVIEW` | WARNING | 331 |
| `MISSING_REQUIRED` | ERROR | 262 |
| `BLOCKED_IN_SOURCE` | WARNING | 3 |

### 1.3 Relations

| Relation | Total | Resolved | Baseline note |
|---|---:|---:|---|
| `CABLE_PUTUP` | 14,436 | 14,436 (100%) | |
| `PUTUP_DRUM` | 1,615 | 1,615 (100%) | |
| `CABLE_DRUM_USAGE` | 17,979 | 12,211 (68%) | 5,768 not resolved |
| `MATERIAL_DBOM` | 21,171 | 21,171 (100%) | structural |
| `DBOM_ITEM_COMPONENT` | 164,054 | 140,218 (85%) | structural |
| `MATERIAL_ROUTING` | 16,762 | 16,762 (100%) | structural |
| `ROUTING_MBOM` | 422,791 | 422,791 (100%) | |
| `MBOM_COMPONENT` | 422,791 | 422,695 (99.98%) | 96 lines without Component No. |
| `COMPONENT_RAW_MATERIAL` | 3,693 | 0 (0%) | "no RawMaterial rows exist in this test database" |

### 1.4 What Task 9 would have created (baseline, computed against the DEV database)

| | Staged (non-duplicate) | Already in master | New |
|---|---:|---:|---:|
| Cables | 14,529 | 0 | 14,508 |
| Drums | 1,639 | 0 | 1,639 |

| Data type | Missing field | Rows blocked |
|---|---|---:|
| Cable | `itemCode` | 14,508 |
| Cable | `customerCode` | 14,508 |
| Cable | `diameter` | 44 |
| Cable | `weight` | 38 |
| Drum | `barrel`, `outerWidth`, `innerWidth`, `capacity` | 1,639 each |

---

## 2. Reconciliation: baseline versus verified

Every difference, with the reason. The root cause of most differences is the same: the baseline compared against the wrong database (R-3).

| # | Item | Baseline | Verified now | Reason | Tag |
|---|---|---|---|---|---|
| 1 | Master data used for comparison | DEV DB: 6 test cables, 16 drums, 3 raw materials (the baseline report called the masters "empty") | Application DB `energya_quotation`: 432 cables, 103 drums, 80 raw materials | Methodology error in the baseline (R-3). The DEV database holds test fixtures only. The new figures supersede; the old report stays as history | [VERIFIED_DB] |
| 2 | Cables already in master | 0 | 432 exact key matches (2.97% of 14,531 rows) | Item 1 | [VERIFIED_DB] |
| 3 | Cables "new" | 14,508 | 13,482 NEW rows (13,459 distinct Material No. + 21 blank + 2 repeat rows) plus 617 POTENTIAL (weak, see 4.3) | Item 1; also the baseline "14,508" was a distinct-count of all Material Nos, not a count of non-matching rows | [VERIFIED_DB] [VERIFIED_SOURCE] |
| 4 | Cables "with Material No." | 14,529 staged non-duplicate | 14,510 non-blank rows, 14,508 distinct, 21 blank | The 14,529 figure does not reproduce (R-7). Verified: 14,531 rows minus 21 blank = 14,510; 2 Material Nos occur twice | [VERIFIED_SOURCE] |
| 5 | Drums already in master | 0 | 102 of 1,639 (flange equal in 102/102) | Item 1 | [VERIFIED_DB] |
| 6 | Drums "new" | 1,639 | 1,537 | Item 1 | [VERIFIED_DB] |
| 7 | App drums absent from C2 | not measured | 1 (EWD2900-9) | New measurement; possibly a renamed twin of EWD2900-8 [INFERENCE] | [VERIFIED_DB] |
| 8 | `COMPONENT_RAW_MATERIAL` resolved | 0 of 3,693 (0%) | Exact match against the application RawMaterial = 74 of 3,693 (2.0%); these 74 carry 60,751 of 140,257 DBOM item lines and 143,179 of 422,845 MBOM lines | The relation builder queried the DEV database (3 test rows), never the application database. The old "0%" was a lookup artefact, not a data-quality finding | [VERIFIED_DB] |
| 9 | Raw materials realistically purchasable | not measured | 647 components (74 in app + 573 Kind=raw not in app); about 3,000 are semi-finished and must not become RawMaterial | Kind and production evidence from the sheets | [INFERENCE] |
| 10 | `itemCode` / `customerCode` "missing for 14,508" | 14,508 | 432 are completable from the application master (not from C2); 0 from any C2 column; 14,099 need Technical Office input | No C2 column carries either code. Baseline was inflated by the empty DEV master | [VERIFIED_DB] [VERIFIED_SOURCE] |
| 11 | Drum `barrel/outerWidth/innerWidth/capacity` missing | 1,639 each | 1,537 each (102 already complete in app master) plus flange missing for 1 drum ("Air Coils", all dimensions 0) | Item 1 | [VERIFIED_DB] |
| 12 | Unresolved `CABLE_DRUM_USAGE` | 5,768 | 5,768 (matches) | 5,206 identifier mismatches (5,203 are the value `Air  Coils` with two spaces vs `Air Coils`), 397 other packaging words, 165 other | [VERIFIED_DB] |
| 13 | `NEGATIVE_VALUE` | 7,092 | 7,092 (matches): DBOM Items 396, MBOM 6,696 | | [VERIFIED_DB] |
| 14 | MBOM "6,647 warnings" | 6,647 | 6,647 is the number of MBOM rows with status WARNING. MBOM carries 6,696 NEGATIVE_VALUE issues on 6,688 distinct rows; 41 of those rows also have DUPLICATE_KEY and so show status DUPLICATE (6,688 - 41 = 6,647) | Two different units: rows versus issues | [VERIFIED_DB] |
| 15 | MBOM staged rows | 425,746 | 425,746 (matches) | | [VERIFIED_DB] |
| 16 | `CABLE_DRUM_USAGE` total / resolved | 17,979 / 12,211 | 17,979 / 12,211 (matches) | | [VERIFIED_DB] |
| 17 | Drums Used per Cable column A described as non-cable "noise" | not in baseline; first-round analysis | Column A (Material No.) is a historical drum-usage log for every material put on a drum (see section 6, Q4). Wording corrected | Reviewer opened the xlsx | [VERIFIED_SOURCE] |
| 18 | Test-fixture raw materials | not measured | 6 of the 80 application RawMaterial rows are test fixtures from `increment*.test.ts` | New finding (R-6); report only, not touched | [VERIFIED_DB] |

---

## 3. Business decisions received (this phase)

These are the decisions as given by the user for this phase. They define how the investigation was done. They are recorded as received; this document does not approve, extend, or interpret them beyond what was stated.

| # | Decision | Effect on this review |
|---|---|---|
| D1 | The existing CableMaster and DrumMaster are real application data. Re-match staged rows against them read-only | Matching done against `energya_quotation`; nothing written |
| D2 | The Technical Office Manager, or an authorized Technical Office Engineer, will enter `itemCode` and `customerCode`. Never invent them | No code was generated or proposed as a value; candidate codes are shown only as lookups for the department to confirm |
| D3 | The user will supply drum `barrel`, `outerWidth`, `innerWidth`, `capacity` later. Never guess | Observed C2 conventions are listed as observations only (section 7.3) |
| D4 | Leave unresolved cable/drum usage pending. Report for the department | 5,768 records listed; nothing assigned |
| D5 | Investigate All Materials as a RawMaterial source. Do not create or promote | Classification is a proposal only; no RawMaterial row created |
| D6 | Negative MBOM values go to the departments. Do not change | 7,092 records listed; nothing reclassified |

Note: the plan-level decision numbering (D1 to D8 in the import-center plan, for example "D8: semi-finished material is never a CableMaster row") is a separate series and is referred to as "plan D8" where needed.

---

## 4. Verified facts

### 4.1 Databases

| Role | Database | Content | Tag |
|---|---|---|---|
| Application DB (matching target) | `energya_quotation` | CableMaster 432, DrumMaster 103, RawMaterial 80 | [VERIFIED_DB] |
| DEV DB (staged review batch) | `energya_dev` | batch `REVIEW-1797109604177`, 6 test cables, 16 drums, 3 raw materials | [VERIFIED_DB] |
| Context only | `eland_demo` | 463 cables, 122 drums; counted, not used | [VERIFIED_DB] |

### 4.2 The application master is real data

| Fact | Tag |
|---|---|
| All 432 CableMaster rows carry `sourceBatch IMP-20261210093848-HGH3`, created within 3 seconds on 2026-12-10, approvalStatus APPROVED, never edited since, no test-like codes | [VERIFIED_DB] |
| Application DB has 4 COMMITTED import batches by actor `master-data-import` from `Raw Material List.xlsx` (74), `Energya Cable Master Data.xlsx` Cable List (432), Cable Materials (4,986 BOM rows), `Drum List.xlsx` (103) | [VERIFIED_DB] |
| Cable itemCode, customerCode, description, diameter, weight equal the official file `data/official-source/Energya Cable Master Data.xlsx` in 432/432; drums equal `Drum List.xlsx` in 103/103 | [VERIFIED_SOURCE] |
| No repository seed creates these rows | [VERIFIED_SOURCE] |
| Conclusion: real business data from official Energya extracts. Whether the business treats it as final | [PENDING_BUSINESS] |

### 4.3 Source sheet facts

| Fact | Value | Tag |
|---|---|---|
| All Materials rows | 29,628; 29,559 distinct Material No.; 64 rows without Material No. (`TPL-...` templates); 5 Material Nos occur twice (10001781, 10003688, AO206F, CS06, TSS1) | [VERIFIED_SOURCE] |
| All Materials by Kind | finished 16,933, provision 5,594, semi 4,362, raw 2,739 | [VERIFIED_SOURCE] |
| Cables sheet | 14,531 rows, 21 blank Material No., 14,510 non-blank, 14,508 distinct, 82 non-numeric Material Nos; Kind/Type finished 14,214, semi 317 | [VERIFIED_SOURCE] |
| Cables sheet is a subset of All Materials | 14,508 of 14,508 | [VERIFIED_SOURCE] |
| All 432 application cables found in C2 Cables sheet by exact Material No. | 432 of 432; 0 application cables absent from C2 | [VERIFIED_DB] |
| Drums sheet | 1,639 distinct Drum No.; 940 start with EWD | [VERIFIED_SOURCE] |
| Staged raw rows equal the xlsx rows | row by row; staged `rowNumber` = Excel row (header = row 1) | [VERIFIED_SOURCE] |
| "Air  Coils" (two spaces) is in the xlsx itself: 5,203 cells, versus "Air Coils" (single space) 9,255 | Source data inconsistency | [VERIFIED_SOURCE] |
| Exact overlap of C2 component codes with application RawMaterial | 74 of 3,693 | [VERIFIED_DB] |
| Application RawMaterial | 80 rows: 74 from official `Raw Material List.xlsx`, 6 test fixtures; 74 of 74 equal an All Materials Material No. and Designation | [VERIFIED_DB] [VERIFIED_SOURCE] |
| Related application data | RawMaterialPrice 163 rows, CableBomLine 4,822, GovernedBomLine 3,897 | [VERIFIED_DB] |

### 4.4 Cable matching results (14,531 staged rows against 432 application cables)

Match key: trimmed `Material No.` equals `CableMaster.materialNumber`.

| Category | Rows | Tag |
|---|---:|---|
| EXACT_MATCH (with rounding tolerance, see below) | 309 | [VERIFIED_DB] |
| EXISTING_NEEDS_UPDATE (weight 123 rows; diameter 103 rows, all also weight rows) | 123 | [VERIFIED_DB] |
| POTENTIAL_MATCH (by Designation only; LOW CONFIDENCE) | 617 | [VERIFIED_DB] |
| NEW | 13,482 | [VERIFIED_DB] |
| Total | 14,531 | |

Tolerance stated explicitly (read from `scripts/c2/review85/matching/analyze.ts`): two numbers are equal when they differ by less than 0.005. In addition, a C2 weight that rounds to the nearest whole kg/km equal to the application weight, or a C2 diameter that rounds to one decimal equal to the application diameter, is counted as "rounding only", NOT as a difference. The application stores weight as an integer kg/km and diameter with one decimal [VERIFIED_DB].

Strict figures without any rounding tolerance: 2 exact, 430 differ in weight (307 of those are rounding only, 123 are real differences). 103 differ in diameter by up to 3 mm; these are real differences (for example 10009529: app 30.5 mm versus C2 29.9 mm, weight 2502 versus 2442.86) [VERIFIED_DB].

POTENTIAL_MATCH by Designation is weak evidence and must be treated as low confidence. The application has only 165 distinct descriptions across its 432 cables, so one description maps to several itemCode/customerCode pairs (many potential rows list up to 4 candidates). C2 has 6,158 distinct designations over 14,531 rows, 2,691 designations repeated. Designation is not a key [VERIFIED_DB] [VERIFIED_SOURCE]. Rules (a) normalized Material No. and (b) C2 No. equals itemCode matched 0 rows.

### 4.5 Drum matching results (1,639 staged drums against 103 application drums)

Match key: C2 `Drum No.` equals `DrumMaster.drumCode`. No other key exists (descriptions never equal) [VERIFIED_DB] [VERIFIED_SOURCE].

| Category | Drums | Tag |
|---|---:|---|
| EXACT_MATCH (code equal and flange equal) | 102 | [VERIFIED_DB] |
| EXISTING_NEEDS_UPDATE | 0 | [VERIFIED_DB] |
| POTENTIAL_MATCH | 0 | [VERIFIED_DB] |
| NEW | 1,537 | [VERIFIED_DB] |
| Application drum not in C2 (EWD2900-9) | 1 | [VERIFIED_DB] |

### 4.6 Roles and approval

| Fact | Tag |
|---|---|
| Cable and drum writes require CABLE:CABLE_MASTER CREATE or UPDATE. `assertNotTechnicalOfficeEngineer` refuses the role TECHNICAL_OFFICE_ENGINEER unless the user also holds TECHNICAL_OFFICE_MANAGER or SYSTEM_ADMINISTRATOR | [VERIFIED_SOURCE] |
| In the application DB TECHNICAL_OFFICE_MANAGER has CABLE_MASTER VIEW, CREATE, UPDATE, IMPORT, EXPORT; TECHNICAL_OFFICE_ENGINEER has VIEW only | [VERIFIED_DB] |
| Cable and drum master edits write immediately with an AuditEvent; there is no maker-checker on them. Only Import Center batches are maker-checker | [VERIFIED_SOURCE] |
| The application DB has 0 `MASTER_DATA` permissions: the Import Center permissions are not deployed there | [VERIFIED_DB] |

---

## 5. Technical findings

### 5.1 Findings R-1 to R-7

| ID | Finding | Evidence | Impact | Blocks Task 9? |
|---|---|---|---|---|
| R-1 | Defect (Task 6): `ImportRelation.sourceRowId` is NULL on all relations of all 9 types in the review batch (about 1.08M rows) | Reviewer verified per type [VERIFIED_DB]. The spec requires source-row traceability | Relations cannot be traced to the originating source row directly. Investigators had to join on (Material No., drum value). Fixing requires re-staging, which this phase forbids | Yes. Fix before Task 9 |
| R-2 | Plan deviation (Task 6): the plan's D4 per-row ValidationIssue `COMPONENT_NOT_IN_RAW_MATERIAL_MASTER` (INFO) is not implemented anywhere | Reviewer grepped `src` and `scripts`; DEV `ValidationIssue` has 0 such rows [VERIFIED_SOURCE] [VERIFIED_DB] | No per-row visibility of components that lack a RawMaterial. The only signal is one relation per distinct component | Yes. Fix before Task 9 |
| R-3 | Methodology correction to the baseline: staged data was compared with the DEV masters (6 cables, 16 drums, 3 raw materials), not the application DB (432 / 103 / 80). This produced "0 existing cables" and "0 of 3,693 raw material" | `getPrisma()` points at `DATABASE_URL` in `.env` = DEV `energya_dev` [VERIFIED_DB] [VERIFIED_SOURCE] | All baseline update-versus-create counts and the 0% raw-material resolution are superseded (section 2) | No. Already corrected in this review. Task 9 must resolve against the application DB, and the relation builder's lookup target must be made explicit |
| R-4 | Relation type `CABLE_DRUM_USAGE` is semantically wrong: the sheet is a drum-usage log for all materials (semi-finished wires, cores, legacy codes), not only cables | Column A has 12,028 distinct values; 3,993 are in All Materials, 2,650 in Cables. Row 2 is Material 1000 "3.14 mm Aluminum Wire - H12" on drum PWD620-1, Class DRUM [VERIFIED_SOURCE] | Task 9 must treat it as material-to-drum usage and must never foreign-key it to CableMaster (plan D8) | Yes (technical): rename or re-scope before Task 9 |
| R-5 | Deployment and role gaps: (a) Import Center permissions `MASTER_DATA:IMPORT_*` are not in the application DB, so deployment must run the migration and the permission seed. (b) Cable and drum master edits in the app have no maker-checker. (c) TECHNICAL_OFFICE_ENGINEER has VIEW only on cable master | [VERIFIED_DB] [VERIFIED_SOURCE] | Decision D2 ("authorized Technical Office Engineer") needs a business decision: grant edit rights, or the engineer proposes and the manager approves [PENDING_BUSINESS] | Yes for (a); (b)/(c) need a business decision before the entry workflow is built |
| R-6 | Data hygiene: 6 test-fixture RawMaterial rows (I8-RM-TEST-99, I11-RM-COPPER, I12-RM-COPPER-01, I13D-..., I13E-RM-CU, I13F-RM-CU, created by `increment*.test.ts`) sit in the application DB beside the 74 official rows | [VERIFIED_DB] [VERIFIED_SOURCE] | Could pollute costing lists and counts (80 versus 74). Reported only; not touched | No, but the user should decide whether to remove them before production |
| R-7 | The baseline figure "14,529 cables with Material No." does not reproduce | Verified: 14,510 non-blank, 14,508 distinct, 21 blank [VERIFIED_SOURCE] | The baseline number should not be quoted again | No |

### 5.2 Other technical observations

| # | Observation | Tag |
|---|---|---|
| T1 | Relations are built per distinct component code, not per BOM line. Component usage numbers in this report count staged lines, not unique cables | [VERIFIED_SOURCE] |
| T2 | The relation resolver compares drum values by exact, case- and whitespace-sensitive string match. 5,203 of the 5,768 unresolved rows differ from the Drums-sheet key only by a double space | [VERIFIED_SOURCE] [VERIFIED_DB] |
| T3 | Normalization of Material Nos (trim, upper-case, strip separators) is lossy for raw materials: 89 normalized keys collide across different Material Nos and normalization recovers 0 extra application matches. Do not use it for raw-material matching | [VERIFIED_SOURCE] |

---

## 6. Material No. across sheets

Full inventory and overlap matrix: workbook sheet "11 Material No Cross-Sheet". The eight items below are the user's original instructions, verbatim, each followed by the evidence-based answer.

| # | Instruction (verbatim) | Answer and evidence | Tag |
|---|---|---|---|
| 1 | Inspect the `Material No.` field across all C2 sheets. | Inspected in every sheet that has it. Distinct values: All Materials 29,559 (29,628 rows, 64 blank); Cables 14,508 (14,531 rows, 21 blank); Drums Used per Cable column A 12,028 (17,979 rows); DBOM 21,040; DBOM Items parents 21,037 and components 3,646; Routings 16,762; MBOM parents 16,275 and components 3,480. The Drums and Put-up to Drums sheets have no Material No.; they key on `Drum No.` | [VERIFIED_SOURCE] |
| 2 | Determine which sheets contain it and which business entity each occurrence identifies. | All Materials: any C2 material (finished, semi, raw, provision). Cables: cables, including 317 semi-finished (Kind semi). Drums Used per Cable column A: any material put on a drum, including semi-finished wires and legacy codes; it is a historical drum-usage log (row 2 is Material 1000 "3.14 mm Aluminum Wire - H12" on drum PWD620-1, Class DRUM; codes such as AR-20003823-AC3-B8-0A0, A-FIL001, 10004814 are not in the current All Materials export), read as historical/legacy [INFERENCE]. DBOM, Routings, MBOM parents: the produced material. DBOM Items and MBOM components: the consumed component (raw, semi, drum). Drums sheet: `Drum No.` is the drum entity; 1,602 Drum Nos equal an All Materials Material No. (1,638 All Materials rows are Kind raw, Type Drum) | [VERIFIED_SOURCE] [INFERENCE] |
| 3 | Compare Material No. values between: All Materials, Cables, Drums, Drums Used per Cable, Other relevant sheets. | Cables to All Materials 14,508 of 14,508. Cables to Drums 0 (Cables versus Drum No.). All Materials to Drums 1,602 of 1,639. Drums Used per Cable column A to All Materials 3,993 of 12,028, to Cables 2,650, to Drums 242. Cables to DBOM 14,354, Routings 13,993, MBOM parents 13,610, DBOM Items components 261, MBOM components 254. The 432 application cables: All Materials 432, Cables 432, DBOM 432, Routings 427, MBOM 425, Drums Used per Cable 2. Full matrix in the workbook | [VERIFIED_SOURCE] [VERIFIED_DB] |
| 4 | Determine whether Material No. can reliably identify a cable record across these sheets. | Yes within All Materials, Cables, DBOM, Routings and MBOM: one value space, every Cables value is in All Materials. Caveats: 21 blank in Cables (64 in All Materials), 2 duplicate Material Nos in Cables, 5 in All Materials (CS06, AO206F, TSS1 are components with different content per row). It does not by itself mean "cable": the same column carries cores, conductors, wires, drums and semi cables, so a cable must be identified by Kind/Type. Drums Used per Cable column A is NOT a cable key (only 2,650 of 12,028 values are cables) | [VERIFIED_SOURCE] [INFERENCE] |
| 5 | Compare Material No. with the existing Eland `itemCode` field and document whether a direct mapping is valid. | Compared on the 432 application cables against Material No. and against all 16 columns of both the Cables and All Materials rows (equal, case-insensitive equal, containment, 5-character prefix): 0 of 432 equal. C2 No. cannot be tested on these 432 (blank on all); on the 118 potential rows with both values, equal 0. A direct mapping is NOT valid | [VERIFIED_DB] [VERIFIED_SOURCE] |
| 6 | Do not assume Material No. and itemCode are equivalent without evidence. | Evidence-based outcome: 0 of 432 equal, so they are treated as distinct identifiers. No equivalence was assumed and none is used. The two codes appear to belong to related but different schemes (C2 No. versus itemCode: prefix equal in 87 of 118, exact equality 0) | [VERIFIED_DB] [INFERENCE] |
| 7 | Identify whether the missing itemCode issue reported for 14,508 cable records is actually caused by: Missing source Material No. / An incorrect mapping / A missing relationship between sheets / A different business requirement. | (a) Missing source Material No.: NO. Only 21 blank rows (0.14%). (b) Incorrect mapping: NO. No C2 column equals itemCode (0 of 432 in 32 column-sheet combinations) and the field catalog deliberately gives it no alias. (c) Missing relationship between sheets: NO. No C2 sheet in the three files has an item-code column. (d) A different business requirement: YES. itemCode and customerCode ("Specification Code") exist only in the Energya master extract, not in the C2 export. The baseline figure was also inflated by the near-empty DEV master | [VERIFIED_SOURCE] [VERIFIED_DB] [INFERENCE] |
| 8 | Identify which records can be completed from existing C2 source data and which still require Technical Office Manager/Engineer input. | Completable from C2 columns: 0 rows. Completable from existing application master (not C2): 432 rows (309 exact + 123 needing a weight/diameter decision). Requires Technical Office input: 14,099 rows (13,482 NEW including 21 without Material No. and 2 repeats, plus 617 POTENTIAL where candidate codes are hints only). Who may enter: see R-5 | [VERIFIED_DB] [PENDING_BUSINESS] |

Related findings:
- Drums: Material No. does not key the Drums sheet (`Drum No.` does) and supplies none of barrel, innerWidth, outerWidth, capacity [VERIFIED_SOURCE].
- customerCode: equals no C2 column (7 distinct values). Designation 2 starts with it for 430 of 432; observation only, no rule adopted [VERIFIED_DB] [INFERENCE].
- RawMaterial: Material No. is the only workable key; 74 of 74 official application raw materials equal an All Materials Material No. exactly (C2 No. 0). It gives identity only, not UoM, price or supplier [VERIFIED_DB] [VERIFIED_SOURCE].
- Conclusion: Material No. is a reliable join key across All Materials, Cables, DBOM, Routings and MBOM and can link to RawMaterial, but it cannot fill `itemCode`, `customerCode` or any drum dimension [INFERENCE].

## 7. Per-decision findings

### 7.1 Decision 1: existing masters (real data), read-only re-match

See 4.2, 4.4 and 4.5. Result: cables 309 exact (tolerance) + 123 need update + 617 weak potential + 13,482 new; drums 102 exact + 1,537 new + 1 application-only. No application master row was changed.

For the 123 EXISTING_NEEDS_UPDATE cables, the 307 rounding-only cases are excluded; what remains are real differences in weight (123) and diameter (103 rows, up to 3 mm). Which source wins (C2 or the existing master) is [PENDING_BUSINESS].

### 7.2 Decision 2: `itemCode` and `customerCode` entered by Technical Office

| Group | Rows | Source for codes | Tag |
|---|---:|---|---|
| Existing in application master (EXACT + NEEDS_UPDATE) | 432 | Copy from the application master; C2 supplies neither code | [VERIFIED_DB] |
| Completable from a C2 column | 0 | None | [VERIFIED_SOURCE] |
| Needs Technical Office input | 14,099 (13,482 NEW including 21 without Material No. and 2 repeats, plus 617 POTENTIAL) | Entry by Technical Office. For the 617, candidate codes from the same-designation application cable are shown only as a lookup, to be confirmed because one design maps to several code pairs | [VERIFIED_DB] [PENDING_BUSINESS] |

Root cause of "missing itemCode" [INFERENCE, supported by counts]: a different business requirement. itemCode and customerCode exist only in the Energya master extract, not in the C2 export. Not a mapping error, not a Material No. gap.

Other usable data on the 14,099 rows: 62 NEW rows lack a Designation, a positive diameter, or a positive weight (15 / 60 / 54 respectively); 0 of the 617 potential rows. 13,144 NEW rows are finished and Valid; 312 NEW rows are `semi` [VERIFIED_SOURCE].

Who may enter the codes needs a role decision (R-5). Proposal only [INFERENCE] [PENDING_BUSINESS]: rows stay in staging with a DATA_REQUIRED issue; the Manager fills the codes (or a completion sheet keyed by Material No.); a second user approves before promotion.

### 7.3 Decision 3: drum `barrel`, `outerWidth`, `innerWidth`, `capacity` (user supplies later)

| Fact | Value | Tag |
|---|---|---|
| Staging maps only flange among the five required dimensions | all 1,639 lack the other four | [VERIFIED_SOURCE] |
| Matched drums (102) missing attributes after using the application master | none | [VERIFIED_DB] |
| Not matched (1,537) | all four missing; flange also missing for "Air Coils" (all dimensions 0) | [VERIFIED_SOURCE] |
| In use: of the 1,537 new drums, 935 appear in Drums Used per Cable, 1,513 in Put-up to Drums, 1,530 in either | priority list | [VERIFIED_SOURCE] |

Observed conventions on the 102 matched drums, for the drum department to confirm. They are observations, NOT rules; D3 stands and nothing was adopted:

| Application field | Looks like C2 column | Agreement | Tag |
|---|---|---|---|
| barrel | Core Diameter | 102/102 | [INFERENCE] |
| innerWidth | Usable Width | 101/102 (exception EWD2200-1: 900 versus 1200) | [INFERENCE] |
| outerWidth | Total Width | 84/102 (18 differ, e.g. EWD1100-11: 1030 versus 1000) | [INFERENCE] |
| capacity | Max Load | 99/102 (exceptions EWD2300-11, EWD2400-3, EWD2400-71) | [INFERENCE] |

### 7.4 Decision 4: unresolved cable/drum usage (left pending)

5,768 of 17,979 records unresolved, affecting 5,391 distinct materials, 21 distinct drum values [VERIFIED_DB].

| Category | Rows | Detail | Tag |
|---|---:|---|---|
| POTENTIAL_IDENTIFIER_MISMATCH | 5,206 | `Air  Coils` (two spaces) 5,203 versus `Air Coils`; `EWD800 -2` versus `EWD800-2` 3 | [VERIFIED_DB] |
| OTHER_PACKAGING_WORD | 397 | `Air coil 100 m` 392, `Air coil 90 m` 2, `Air coil 200 m` 2, `Cartoon Spool 100m` 1 | [VERIFIED_DB] |
| OTHER | 165 | `PSD3000` 118, `PWD09` 9, `LWD800 -1` 8, `D-بدون` 7, various LWD codes | [VERIFIED_DB] |
| Total | 5,768 | | |

The double space is in the xlsx itself [VERIFIED_SOURCE]. Whether `Air  Coils` and `Air Coils` are the same packaging, and whether length-specific coils such as `Air coil 100 m` are distinct packaging types missing from Drums master, is [PENDING_BUSINESS]. Near-key suggestions (for example `PSD3000` versus `PSD3000-1`) are listed in the workbook as "similar keys, not matched". Nothing was assigned. Relation type scope: see R-4.

### 7.5 Decision 5: All Materials as a RawMaterial source (no creation)

| Category (proposal, [INFERENCE]) | Rows |
|---|---:|
| FINISHED_CABLE | 16,741 |
| OTHER (Kind provision: dies and tooling) | 5,594 |
| SEMI_FINISHED | 4,287 |
| PACKAGING_OR_DRUM | 1,638 |
| RAW_MATERIAL | 1,098 (647 used in BOMs, high confidence; 451 never used in a staged BOM, medium) |
| UNCLEAR | 270 |
| Total | 29,628 |

Resolution of the 3,693 BOM component codes [VERIFIED_DB] [INFERENCE]:

| Outcome | Components | DBOM item lines | MBOM lines |
|---|---:|---:|---:|
| Raw, exact code exists in application RawMaterial | 74 | 60,751 | 143,179 |
| Raw (Kind=raw, never produced) but no application RawMaterial | 573 | 46,803 | 153,112 |
| Semi-finished produced in-house | 2,747 | 30,439 | 124,378 |
| Semi-finished, Type Cable | 261 | 311 | 297 |
| Packaging or drum | 18 | 1,781 | 1,775 |
| Unclear | 20 | 172 | 104 |

C2 can supply the identity list (code, description, type) but not UoM (required by the schema), price, supplier or copper/aluminium classification. Type alone is not decisive for Cable, Core, Conductor, Wire and Other materials; C2's `Kind` column and production evidence drive the split. The meaning of `Kind` is inferred, not documented in the workbook Read Me [UNVERIFIED]. No RawMaterial row was created.

### 7.5a Why the old result was 0%

The relation builder looked up component codes in the DEV `RawMaterial` table (3 test rows). The application DB was never consulted (R-3). See reconciliation item 8.

### 7.6 Decision 6: negative MBOM values (to the departments, unchanged)

7,092 NEGATIVE_VALUE warnings on 7,084 distinct rows; 138 distinct components; 2,845 distinct parents; no unit column in either sheet [VERIFIED_DB].

| Sheet | Column | Issues | Tag |
|---|---|---:|---|
| DBOM Items | No. of Elements | 396 | [VERIFIED_DB] |
| MBOM | Scrap % | 6,680 | [VERIFIED_DB] |
| MBOM | Quantity | 8 | [VERIFIED_DB] |
| MBOM | Quantity incl. Scrap | 8 | [VERIFIED_DB] |

Patterns [INFERENCE, all [PENDING_BUSINESS]]: Scrap % ranges from -85.934 to -0.016; Quantity is positive in all 6,680 and in 6,679 the quantity-including-scrap equals Quantity x (1 + Scrap/100), so the values are internally consistent as a yield factor, but unusual. 8 negative quantities (all Compound/Additive; paired consecutive rows in three cases) may be co-products. 396 negative element counts (-1: 392, -6: 4) are on Wire lines, 387 with no Component No. Concentrated in Extrusion Insulation (4,835) and Bedding (821). Some descriptions contain "?" where "°" is expected; not checked against the xlsx [UNVERIFIED]. Nothing was changed or reclassified.

---

## 8. Outstanding department decisions

| # | Department | Decision needed | Tag |
|---|---|---|---|
| 1 | Business owner | Confirm the application master (432 cables, 103 drums) as the final business master | [PENDING_BUSINESS] |
| 2 | Technical Office | Who enters itemCode and customerCode for 14,099 rows; confirm the 617 candidate codes; whether the 317 semi cables and 21 blank-key rows are excluded | [PENDING_BUSINESS] |
| 3 | Technical Office / IT | Role model for D2: grant the Engineer edit rights, or engineer proposes and manager approves (R-5) | [PENDING_BUSINESS] |
| 4 | Technical Office | For the 123 cables whose weight/diameter differ: does C2 or the existing master win | [PENDING_BUSINESS] |
| 5 | Technical Office | May the head of Designation 2 serve as a customerCode proposal (430 of 432 agree) | [PENDING_BUSINESS] |
| 6 | Drum department | Provide barrel, innerWidth, outerWidth, capacity (and flange for "Air Coils"), prioritising 1,530 drums in use; confirm or reject the observed conventions in 7.3 | [PENDING_BUSINESS] |
| 7 | Drum department | Is EWD2900-9 a renamed twin of EWD2900-8 | [PENDING_BUSINESS] |
| 8 | Production | Resolve 5,768 usage records: `Air  Coils` versus `Air Coils`, length-specific coils, PSD3000 / LWD codes | [PENDING_BUSINESS] |
| 9 | Raw materials / Technical Office | Confirm C2 `Kind` as authority (raw = purchased, semi = produced, finished = sold, provision = tooling) | [PENDING_BUSINESS] |
| 10 | Raw materials | Whether the 573 Kind=raw components used in BOMs join RawMaterial Master; UoM and price source; copper/aluminium classification | [PENDING_BUSINESS] |
| 11 | Raw materials | 451 Kind=raw rows never used in a staged BOM: keep, ignore, or mark inactive | [PENDING_BUSINESS] |
| 12 | Technical Office | Finished Core (2,529) and Conductor (190) rows: CableMaster-eligible or semi; 149 finished cables with no DBOM and 37 semi rows with no production evidence | [PENDING_BUSINESS] |
| 13 | Raw materials / IT | Remove the 6 test-fixture RawMaterial rows from the application DB before production | [PENDING_BUSINESS] |
| 14 | Costing | Review 7,092 negative values: scrap yield factor, negative quantities, negative element counts | [PENDING_BUSINESS] |
| 15 | Technical Office | Which row is authoritative for duplicate Material Nos CS06, AO206F, TSS1; scope of 64 `TPL-*` rows; pseudo-item "Rewinding" (used in 250 lines) | [PENDING_BUSINESS] |

---

## 9. Risks and dependencies

| # | Risk or dependency | Mitigation | Tag |
|---|---|---|---|
| 1 | Task 9 would write against a master it has not been verified against (R-3). Resolution must target the application DB | Make the lookup target explicit and add a pre-flight check | [VERIFIED_SOURCE] |
| 2 | Missing source-row traceability on relations (R-1) | Fix in the builder and re-stage in a later, approved phase | [VERIFIED_DB] |
| 3 | Missing per-row component-versus-RawMaterial issue (R-2) | Implement the INFO issue | [VERIFIED_SOURCE] |
| 4 | Semi-finished materials could be mistaken for cables or raw materials (plan D8) | Never foreign-key material-to-drum usage or semi-finished rows to CableMaster/RawMaterial | [INFERENCE] |
| 5 | Import Center permissions missing in the application DB | Migration plus permission seed at deployment | [VERIFIED_DB] |
| 6 | No maker-checker on cable/drum master edits; Engineer cannot edit | Business decision on role model (decision 3 above) | [VERIFIED_DB] |
| 7 | 14,099 cables and 1,537 drums need manual input and will remain in staging for a long time | Prioritise: 1,530 drums in use; cables with BOM evidence | [INFERENCE] |
| 8 | Test fixtures in the application RawMaterial table | Cleanup decision | [VERIFIED_DB] |
| 9 | Review used staged data in DEV; the 425k-row MBOM workbook was not re-read for the investigations | Accept, or re-verify later | [UNVERIFIED] |

---

## 10. Final decision register

No business decision in this table is marked approved. "Current status" describes the state of evidence and inputs only.

| Decision / issue | Current status | Evidence available | Responsible department | Required action | Blocks promotion |
|---|---|---|---|---|---|
| DR-01 Application master (432 / 103) is the final business master | Received as working assumption for this phase (D1); final business confirmation open | 4.2 | Business owner | Confirm in writing | Yes |
| DR-02 itemCode and customerCode for 14,099 cables | Open; entry by Technical Office (D2) | 7.2; sheets "Missing Cable Codes", "CableMaster Matching" | Technical Office Manager | Enter or supply a completion sheet; confirm 617 candidates | Yes |
| DR-03 Role model for code entry (Engineer edit rights or propose-and-approve) | Open | 4.6, R-5 | Technical Office / IT | Decide model | Yes |
| DR-04 C2 versus master for the 123 cables with weight/diameter differences | Open | 4.4; sheet "CableMaster Matching" | Technical Office | Decide the winning source | Yes (for those 123) |
| DR-05 Semi cables (317) and blank-key rows (21) in CableMaster | Open | 4.3 | Technical Office | Include or exclude | Yes (for those rows) |
| DR-06 Use Designation 2 head as customerCode proposal | Open; not adopted | 6 Q6 | Technical Office | Accept or reject | No |
| DR-07 Drum barrel / innerWidth / outerWidth / capacity for 1,537 drums | Open; user supplies later (D3) | 7.3; sheet "Missing Drum Attributes" | Drum department | Supply values or confirmed rule | Yes |
| DR-08 Flange for drum "Air Coils" (all dimensions 0) | Open | 7.3 | Drum department | Provide or exclude | Yes (that row) |
| DR-09 EWD2900-9 versus EWD2900-8 | Open | 4.5 | Drum department | Confirm twin or distinct | No |
| DR-10 Unresolved usage: `Air  Coils`, length coils, PSD/LWD codes (5,768) | Pending by decision D4 | 7.4; sheet "Unresolved Cable-Drum Usage" | Production | Decide the mapping per value | No (usage is not promoted) |
| DR-11 Relation type CABLE_DRUM_USAGE rename and scope | Technical finding (R-4) | 5.1 | Engineering | Fix before Task 9 | Yes |
| DR-12 `Kind` as the raw/semi/finished authority | Open | 7.5 | Raw materials / Technical Office | Confirm | Yes (for any RawMaterial promotion) |
| DR-13 573 raw components not in application RawMaterial; UoM and price source | Open; no creation (D5) | 7.5; sheets "Suspected RawMaterials", "Unresolved Component-RawMat" | Raw materials | Decide inclusion, UoM, price source | Yes (for those) |
| DR-14 451 unused Kind=raw rows | Open | 7.5 | Raw materials | Keep, ignore or inactive | No |
| DR-15 Core/Conductor finished and unclear rows; 149 cables without DBOM | Open | 7.5 | Technical Office | Classify | Yes (for those) |
| DR-16 Negative values (7,092) | Pending by decision D6 | 7.6; sheet "Negative MBOM Values" | Costing, Production | Review and answer per pattern | Yes until confirmed whether they are legitimate |
| DR-17 6 test-fixture RawMaterial rows | Open | R-6 | Raw materials / IT | Decide removal | No |
| DR-18 Duplicate Material Nos, `TPL-*` rows, "Rewinding" pseudo-item | Open | 8 | Technical Office | Decide authority and scope | No |
| DR-19 R-1 sourceRowId NULL | Defect | 5.1 | Engineering | Fix and re-stage later | Yes |
| DR-20 R-2 missing INFO issue | Plan deviation | 5.1 | Engineering | Implement | Yes |
| DR-21 R-5 permission seed in the application DB | Deployment dependency | 4.6 | Engineering / IT | Run migration and seed | Yes |

---

## 11. Final status and next steps

| Item | Status |
|---|---|
| Task 8.5 review package | Delivered for reviewer inspection (this report, the workbook, the five department summaries) |
| Databases | Read-only; no writes. `src/` and `prisma/` not changed |
| Task 9 | NOT started. Awaiting explicit approval from the user |
| Business decisions | None approved by this document |
| Git | Nothing committed. The data folder and workbook are excluded from git via `.gitignore` |

Next steps:
1. Reviewer reviews this package.
2. Send the department summaries to Technical Office, Production, Costing, Drum department and Raw materials.
3. Collect answers (section 8 and the register in section 10).
4. Fix R-1, R-2, R-4 and R-5(a) before any Task 9 work.
5. Task 9 starts only on explicit user approval.
