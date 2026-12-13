# Task 8.5 follow-up: C2 staged rows vs existing master data (APP DB)

Read-only investigation. Tags: [VERIFIED_DB] database query, [VERIFIED_SOURCE] read from the xlsx/repo files, [INFERENCE] my reading of the evidence, [PENDING_BUSINESS] needs a business decision.
Everything below is reproducible with `scripts/c2/review85/matching/analyze.ts` (statistics in `data/analysis_stats.json`). No DB or source file was modified.

## 0. Databases used

| Role | Container / DB | Use |
|---|---|---|
| APP DB (matching target) | `energya-quotation-db` / `energya_quotation` | CableMaster 432, DrumMaster 103, RawMaterial 80 [VERIFIED_DB] |
| DEV DB (staged review batch) | `eland-enterprise-platform-db` / `energya_dev` | batch `REVIEW-1797109604177` (status PREVIEWED), rawJson of Cables (14,531 rows) and Drums (1,639 rows) [VERIFIED_DB] |
| Context only | `eland-verify-db` / `eland_demo` | CableMaster 463, DrumMaster 122; not used as a target [VERIFIED_DB] |

[VERIFIED_SOURCE] Staged raw rows equal the xlsx rows (Material No. + C2 No. for Cables, Drum No. for Drums, row-by-row); staged `rowNumber` = Excel row (header = row 1). No numeric cell in the C2 Cables/Drums sheets carries a thousands separator.

## 1. Nature of the existing APP master data

- [VERIFIED_DB] All 432 CableMaster rows have `sourceBatch = IMP-20261210093848-HGH3`, `createdBy` NULL, `approvalStatus = APPROVED`, all `createdAt` within 3 seconds on 2026-12-10, and none has been edited since import (0 rows with `updatedAt` more than 1 minute after `createdAt`; no AuditEvent action other than IMPORT on CableMaster). No test-like codes (0 rows with "test" in material/item/customer code; all material numbers are 8-digit numeric).
- [VERIFIED_DB] The 4 ImportBatch rows in the APP DB are all COMMITTED by actor `master-data-import`, from `Raw Material List.xlsx` (74), `Energya Cable Master Data.xlsx (Cable List)` (432), `... (Cable Materials)` (4,986 BOM rows) and `Drum List.xlsx` (103).
- [VERIFIED_SOURCE] Those source files are in the repo (`data/official-source/`, described in `data/source/README.md` as "Official ENERGYA extracts"). Comparing the APP DB against them: CableMaster itemCode 432/432 equal, customerCode = "Specification Code" 432/432 equal, description 432/432, diameter 432/432, weight 432/432; DrumMaster flange/barrel/innerWidth/outerWidth/capacity 103/103 equal each.
- [VERIFIED_SOURCE] None of the repo seeds creates these rows: `prisma/seed.ts` has no cableMaster/drumMaster writes, and the sample materialNumber 10009500 / itemCode ICO606X101C0002 occur only in `src/domain/rfqIntakeAgent.test.ts` (a test fixture) and in the exported data. The DEV DB's 6 CableMaster rows are test fixtures (`TEST-MAT-*`, `I3-*`, ...), none present in the APP DB.
- Conclusion [INFERENCE, strongly supported]: the APP master is real business master data loaded from official Energya extracts through the master-data import path, not demo/seed data. Whether the business considers it final is [PENDING_BUSINESS].

## 2. Schema and entry points

CableMaster (`prisma/schema.prisma`, mirrored in the APP DB) [VERIFIED_DB]
- Unique key: `materialNumber` (also `id` pk).
- Required (NOT NULL, no default): `materialNumber`, `itemCode`, `customerCode`, `description`, `diameter`, `weight`.
- Required with default: `uom` (CONFIGURATION_REQUIRED), `status` (ACTIVE), `approvalStatus` (IMPORTED), `fulfillmentPolicy` (MTO), `visibilityScope` (GLOBAL), `createdAt`/`updatedAt`.
- Optional: elandItemNumber, family, voltage, conductor, conductorSize, cores, insulation, screen, armour, sheath, sheathColour, coreColour, standard, specialAdditives, ownerCustomerId, effectiveFrom/To, sourceBatch, createdBy, updatedBy.

DrumMaster [VERIFIED_DB]
- Unique key: `drumCode`.
- Required (NOT NULL, no default): `drumCode`, `flange`, `barrel`, `innerWidth`, `outerWidth`, `capacity`.
- Required with default: capacityUom, dimensionUnitNote, status.
- Optional: drumType, description, barrelWidth, usableWidth, maxWeight, clearanceMm, emptyDrumNetWeightKg, sourceBatch, unitPrice, priceCurrency.

Screens/API that create or edit [VERIFIED_SOURCE]
- Cable: `POST /api/master/cables` and `PUT /api/master/cables/:materialNumber` in `src/server/masterDataRoutes.ts` (the POST requires cableCode, itemCode, customerCode, description, outerDiameterMm, approxWeightKgKm); repository `src/server/masterDataRepository.ts` (`createCable`, `updateCable`, writes an AuditEvent). Client wrappers `createCableViaApi`/`updateCableViaApi` in `src/services/masterDataApiService.ts`; the only UI caller found by grep is `src/components/cable-configurator/v2/services/technicalOfficeServiceV2.ts` (Technical Office flow). `src/components/internal/MasterDataHub.tsx` lists and exports cables (no inline edit found).
- Drum: `POST/PUT/DELETE /api/master/drums[/:drumCode]` and `/drums/excel-preview|excel-commit` in `src/server/masterDataCutoverRoutes.ts` (create requires flange, barrel, innerWidth, outerWidth, capacity all > 0); UI `src/components/internal/DrumMasterAdminPanel.tsx`, service `src/services/masterDataApiService.ts`.
- Import Center promotion into these tables is Task 9 (not yet built per `fieldCatalog.ts` comment).

## 3. Cable matching (staged Cables sheet, 14,531 rows, vs APP CableMaster 432)

Source facts [VERIFIED_SOURCE]: 21 rows have a blank Material No. (rows 14512-14532 of the sheet); 14,510 non-blank; 14,508 distinct (2 Material Nos occur twice); 82 non-numeric Material Nos (e.g. TPL-...); Kind/Type: finished|Cable 14,214, semi|Cable 317. 

Rules (documented in each record's `matchRule`):
- EXACT_MATCH: trimmed Material No. equals `materialNumber` and compared fields agree. Compared only fields with a clear counterpart: Designation = description, Outer Diameter mm = diameter, Weight kg/km = weight. The app stores weight as integer kg/km and diameter at 1 decimal, so a C2 weight that rounds to the app integer is NOT counted as a difference (noted in `notes`).
- EXISTING_NEEDS_UPDATE: key equal, but a compared field differs beyond rounding.
- POTENTIAL_MATCH (only when there is no exact key): (a) Material No. equal after normalization (upper-case, remove whitespace - _ ., strip leading zeros); (b) C2 No. equals app itemCode (normalized); (c) Designation equals app description (case/whitespace-insensitive) while Material No. differs.
- NEW: none of the above (also the 21 blank-key rows).

Results (rows) [VERIFIED_DB + VERIFIED_SOURCE]

| Category | Rows |
|---|---|
| EXACT_MATCH | 309 |
| EXISTING_NEEDS_UPDATE | 123 (weight 123 rows; diameter 103 rows, all of which are also weight rows) |
| POTENTIAL_MATCH | 617 (all by rule (c); rules (a) and (b) matched 0) |
| NEW | 13,482 (13,459 distinct Material Nos + 21 blank + 2 duplicate-row repeats) |
| total | 14,531 |

- All 432 app cables are found in the C2 Cables sheet by exact Material No. (432/432); app cables NOT in C2 = 0 (also 0 absent from All Materials). Hence 14,508 distinct C2 Material Nos - 432 = 14,076 distinct not in the app master (13,459 NEW + 617 design-twin candidates).
- Strict view without the rounding tolerance: 2 exact and 430 with differing weight (307 of those are rounding only); 103 differ in diameter by up to 3 mm (real differences, e.g. 10009529 app 30.5 vs C2 29.9; weight 2502 vs 2442.86). [VERIFIED_DB]
- Descriptions of all 432 equal C2 Designation. The app cables all have C2 Customer Group = Eland, Family = Power, Status = Valid, and a blank C2 No. [VERIFIED_DB/SOURCE]. Customer Group "Eland" appears on 432 + 225 (NEW) + 36 (POTENTIAL) = 693 staged rows, so Eland group membership alone does not identify the 432. [VERIFIED_SOURCE]
- Potential matches by designation are weak evidence: the app has 165 distinct descriptions across 432 cables (so one description maps to several itemCode/customerCode pairs; many potential rows list up to 4 candidates), and C2 has 6,158 distinct designations over 14,531 rows with 2,691 designations repeated. Designation is not a key. [VERIFIED_DB/SOURCE]
- Of the 14,099 NEW + POTENTIAL rows, other CableMaster-required fields from C2 are usable for almost all: 62 NEW rows lack a Designation, or a positive diameter, or a positive weight (15 / 60 / 54 respectively); 0 of the 617 potential rows. 13,144 NEW rows are finished + Valid; 312 NEW rows are `semi` kind. [VERIFIED_SOURCE]

Baseline differences: the earlier report said 0 existing cables (computed against dev DB with 6 rows); against the APP DB it is 432 existing (2.97% of rows). The earlier "14,529 with Material No." does not reproduce: I count 14,510 non-blank (21 blank) and 14,508 distinct. [VERIFIED_SOURCE]

## 4. Drum matching (staged Drums sheet, 1,639 rows, vs APP DrumMaster 103)

Key chosen: C2 `Drum No.` == DrumMaster `drumCode` (trim). Evidence [VERIFIED_DB/SOURCE]:
- 102 of 103 app drumCodes equal a C2 Drum No. exactly; the 103 app codes are all `EWD*`, and the official `Drum List.xlsx` column is "Drum Code". C2 Drum Nos are unique (1,639 distinct); 940 of them start with EWD.
- No other candidate key exists: app `description` ("Wooden Drum F630 x B300 x 600 x 760") equals no C2 Designation text (0 of 102 app drums, even for code-matched ones) and no Extra Info text of the code-matched rows (0/102), so description cannot be used. DrumMaster has no other identifier column.
- Per-row evidence for the 102: flange equals Flange Diameter mm in 102/102.

Results [VERIFIED_DB/SOURCE]

| Category | Drums |
|---|---|
| EXACT_MATCH (code equal, flange equal) | 102 |
| EXISTING_NEEDS_UPDATE | 0 |
| POTENTIAL_MATCH (normalized code or designation) | 0 |
| NEW | 1,537 |
| App drums not in C2 | 1: EWD2900-9 (flange 2900, barrel 1500, inner 1700, outer 1900, capacity 6500). [INFERENCE] C2 has EWD2900-8 with identical Flange / Core / Usable / Total / Max Load values, so this may be a renamed twin; not used for matching. |

Notes: description naming differs for 102/102 (app label is a generated "Wooden Drum F.. x B.. x ..", C2 Designation differs); recorded in each record's `notes`, not counted as an update. Reliability of the key: reliable inside C2 and for EWD codes; no checksum-style evidence beyond exact string equality. Baseline difference: 102 of 1,639 drums already exist in the app master (previous report: 0).

## 5. Material No. across sheets

Full inventory and matrix: `data/material_no_crosssheet.json`. Distinct counts [VERIFIED_SOURCE + MBOM staged rows in DEV DB]: All Materials 29,559; Cables 14,508; Drums Used per Cable (Material No.) 12,028; DBOM 21,040; DBOM Items parents 21,037, component 3,646; Routings 16,762; MBOM parents 16,275, component 3,480; app CableMaster 432.

Key overlaps (distinct values):
- Cables sheet is a subset of All Materials (14,508/14,508); with DBOM 14,354, Routings 13,993, MBOM parents 13,610, Drums Used per Cable 2,650. Cables Material Nos that are components elsewhere (DBOM Items components): 261, MBOM components 254 (semi cables are consumed as components).
- The 432 app cables: DBOM 432, Routings 427, MBOM 425, Drums Used per Cable 2.
- All Materials contains drum records too: 1,638 materials are `raw|Drum`; 1,602 Drums-sheet Drum Nos equal an All Materials Material No. Cables vs Drums Material No. overlap = 0.
- Drums Used per Cable "Material No." is not a clean cable key: of its 12,028 distinct values only 3,993 are in All Materials (2,650 finished cables), 8,035 are not (production-style codes such as AR-2000..., "AL", wires).
- Material No. kinds: All Materials mixes finished (14,192 cable, 2,528 core, 187 conductor), semi, raw, provision (5,594); 8-digit numeric 17,538 vs non-numeric 11,829.
- Answer [INFERENCE]: Material No. identifies a material consistently across All Materials, Cables, DBOM, Routings and MBOM (same value space, cables 100% in All Materials), so it is a reliable join key for those sheets. It does not by itself say "this is a cable": the Cables sheet includes 317 `semi` cables, and the same column in other sheets also carries cores, conductors, wires and drums. Cables must be identified by Kind/Type within All Materials or the Cables sheet. Drums Used per Cable column A needs a filter (only 3,993/12,028 values exist in All Materials).

## 6. itemCode / customerCode versus C2 columns

Compared for the 432 exact-key cables against every column (16) of the Cables row and of the All Materials row (equal, case-insensitive equal, containment, 5-character prefix): [VERIFIED_SOURCE/DB]
- itemCode: 0/432 matches in every column of both sheets. Material No. == itemCode: 0/432. C2 No. == itemCode: not testable on these rows (C2 No. is blank for all 432); on the 118 POTENTIAL rows that have both a C2 No. and a candidate itemCode, equal = 0.
- customerCode: 0/432 equal to any column. Distinct values: 7 (N2XH 63, N2XS2Y 44, N2XS(F)2Y 48, N2XS(FL)2Y 91, NA2XS(F)2Y 51, NA2XS(FL)2Y 91, NA2XS2Y 44).
- customerCode is not a customer: the official header is "Specification Code" (432/432) and `governanceRepository.ts` states "Specification Code is stored as customerCode". It looks like a cable type/standard code. [INFERENCE]
- Partial pattern, [INFERENCE] with counts only (no rule adopted): after removing parentheses, `Designation 2` starts with the customerCode for 430/432 (e.g. "(N)2XH-O - ..." for N2XH); the 2 exceptions are "N2XS2Y" with "(N)2XS(FL)2Y ..." and "NA2XS(FL)2Y" with "(N)A2XS2Y ...". Validated on Eland-group cables only; the 1.4% exceptions show it is not deterministic, and no itemCode-side equivalent exists.
- Structural similarity of C2 No. and itemCode (e.g. IAO1610X501C0UA10-00 vs IAO161X501C0UA3): of 118 potential matches with both values, prefix equal 87, X-segment equal 86, all four structural checks 66, exact equality 0. [INFERENCE] The two codes belong to a related coding scheme but are not the same code.

## 7. Root cause of "14,508 missing itemCode"

- Not a missing Material No. problem: 21 blank rows only (0.14%).
- Not an incorrect mapping: no C2 column equals itemCode (0/432 in 32 column-sheet combinations) and D1 deliberately gives it no alias (`fieldCatalog.ts`).
- Not a sheet-relationship gap: no C2 sheet in files 1-3 has an item-code column (header lists in section 5 inventory).
- Root cause [INFERENCE, supported by the counts above]: different business requirement. itemCode and customerCode(Specification Code) are Eland-internal identifiers that exist only in the Energya master extract (`Energya Cable Master Data.xlsx`) and are absent from the C2 export. The earlier "all missing" result was also inflated because it was measured against the near-empty dev master; 432 distinct cables already carry both codes in the APP master.

Split of the 14,531 staged rows (`data/cable_missing_codes.json`):
- Completable from existing data, not from C2: 432 rows (309 + 123): keep/copy itemCode + customerCode from the APP master (EXACT / NEEDS_UPDATE; the 123 also need a decision on weight/diameter differences). C2 itself supplies neither code.
- Completable from C2 columns: 0 rows. 
- Requires Technical Office input: 14,099 rows: 13,482 NEW (incl. 21 without Material No. and 2 repeats) and 617 POTENTIAL (candidate codes offered from the same-designation app cable; to be confirmed, since the same design maps to several code pairs).

## 8. Roles and approval

- [VERIFIED_SOURCE] Code: `assertCanWriteCableMaster` (`src/server/rbac.ts`) requires CABLE:CABLE_MASTER:CREATE or UPDATE, blocks customer users, and `assertNotTechnicalOfficeEngineer` refuses role TECHNICAL_OFFICE_ENGINEER unless the user also holds TECHNICAL_OFFICE_MANAGER or SYSTEM_ADMINISTRATOR. The same guard protects drum writes (`requireCableWrite`). The POST/PUT cable routes write immediately (no approval step) and record an AuditEvent; the PUT/POST data path does not change `approvalStatus`.
- [VERIFIED_DB] In the APP DB: `TECHNICAL_OFFICE_MANAGER` has CABLE_MASTER VIEW, CREATE, UPDATE, IMPORT, EXPORT; `TECHNICAL_OFFICE_ENGINEER` has CABLE_MASTER VIEW only (17 permissions total, none for master writes); `SYSTEM_ADMINISTRATOR` has all five. Only these two roles hold CABLE_MASTER UPDATE.
- So today: Technical Office Manager (and System Administrator) can edit itemCode/customerCode; the Engineer cannot. [VERIFIED_DB/SOURCE]
- Maker-checker: none on cable/drum master edits. Import Center batches are maker-checker (permission text: approver must differ from uploader, `IMPORT_BATCH:APPROVE`). [VERIFIED_SOURCE] The APP DB has 0 `MASTER_DATA` permissions (the Import Center permissions in `permissionCatalog.ts` are not present in that DB). [VERIFIED_DB] The catalog gives TECHNICAL_OFFICE_MANAGER IMPORT_BATCH VIEW/CREATE/APPROVE and the Engineer none. [VERIFIED_SOURCE]
- Proposal [INFERENCE, not a decision; [PENDING_BUSINESS]]: keep rows lacking itemCode/customerCode in staging with a ValidationIssue DATA_REQUIRED (already the D1 behaviour); let the Technical Office Manager fill the two codes in a staged-row correction step (or via a completion sheet keyed by Material No.), then the checker (different user) approves before promotion. Engineers would at most prepare values. 432 exact rows can be pre-filled from the app master without input.

## 9. Drum missing attributes (`data/drum_missing_attributes.json`)

- [VERIFIED_SOURCE] Staging (D2) maps only flange among the four required dimensions. For all 1,639 staged drums, barrel, outerWidth, innerWidth and capacity are missing in staging; 1 drum (Drum No. "Air Coils", all dimensions 0) also has no usable flange.
- Matched (102): missing attributes after using the APP master = none (app already holds all four plus maxWeight, clearanceMm 50). Not matched (1,537): all four missing (and flange for "Air Coils").
- Raw related-but-not-equivalent C2 values are shown side by side per drum: Flange Diameter mm, Core Diameter mm, Total Width mm, Usable Width mm, Max Load kg, Edge mm, Drum Weight kg, Extra Info. Among the 1,537 NEW drums: Core Diameter > 0 for 1,536, Usable Width > 0 for 1,536, Total Width > 0 for 1,511, Max Load > 0 for 1,536, "Cap.=" text in Extra Info for 1,003. 935 NEW drum codes are used in "Drums Used per Cable", 1,513 appear in "Put-up to Drums", 1,530 in either.
- Conventions seen in the 102 matched drums (counts, [INFERENCE] only; D2 forbids auto-equating, nothing was adopted): app barrel = Core Diameter 102/102; innerWidth = Usable Width 101/102 (EWD2200-1: 900 vs 1200); outerWidth = Total Width 84/102 (18 differ, e.g. EWD1100-11 app 1030 vs C2 1000); capacity = Max Load 99/102 (EWD2300-11, EWD2400-3, EWD2400-71 differ); maxWeight = Max Load 99/102; innerWidth = Total Width 0/102. The 103 app rows equal the official Drum List values exactly.
- What the user must provide later [PENDING_BUSINESS]: for the 1,537 new drums, a confirmed rule (or a sheet) giving barrel, innerWidth, outerWidth and capacity (and flange for "Air Coils"); at least the 1,530 drums actually in use should be prioritized. The drum department also decides whether Core Diameter, Usable Width, Total Width and Max Load may be used for barrel/innerWidth/outerWidth/capacity, given the exceptions above, and what to do with the 1 app drum (EWD2900-9) absent from C2.

## 10. Open questions

1. Is the APP master (432 cables / 103 drums) the final business master, so that C2 rows should be matched against it? [PENDING_BUSINESS]
2. For the 123 EXISTING_NEEDS_UPDATE cables (weight/diameter differ): does C2 or the existing master win? [PENDING_BUSINESS]
3. Who supplies itemCode and customerCode for the 14,099 rows without them, and should semi-finished cables (317 rows) and blank-key rows (21) be excluded from the Cable Master at all? [PENDING_BUSINESS]
4. May Designation 2 head (type code) be used as a customerCode proposal? 430/432 agreement on Eland-group cables only. [PENDING_BUSINESS]
5. Is EWD2900-9 a renamed duplicate of EWD2900-8? [PENDING_BUSINESS]
6. Could not verify: how the APP DB users actually use the master editing UI (no UI session run); MBOM material numbers were taken from the staged DEV DB rows, not by re-reading the 425k-row workbook; `eland-verify-db` was only counted.

## Files

Data: `data/cable_matching.json`, `data/drum_matching.json`, `data/cable_missing_codes.json`, `data/drum_missing_attributes.json`, `data/material_no_crosssheet.json`, `data/analysis_stats.json`; inputs exported read-only: `data/app_CableMaster.json`, `data/app_DrumMaster.json`, `data/app_RawMaterial.json`, `data/inputs/*`.
Scripts: `scripts/c2/review85/matching/analyze.ts` (main), `q.sh` (read-only psql helper), `inspectOfficial.ts`, `show.ts`, `show2.ts`.
