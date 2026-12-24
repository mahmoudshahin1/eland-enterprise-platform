# Task 8.5 follow-up (Decision 5): All Materials vs RawMaterial Master

Read-only investigation. Nothing was written to either database, no C2 file was modified, no git state touched.

Tags: [VERIFIED_DB] = result of a SELECT I ran; [VERIFIED_SOURCE] = read from a workbook/code file I opened; [INFERENCE] = my reasoning from evidence; [PENDING_BUSINESS] = needs Technical Office (TO) / business confirmation.

Reproduce: `node node_modules/tsx/dist/cli.mjs scripts/c2/review85/materials/02_extract_db.ts` then `03_analyze.ts` (shared code in `lib.ts`, `signals.ts`). DB reads go through `docker exec ... PGOPTIONS='-c default_transaction_read_only=on' psql`; `current_database()` printed = `energya_dev` (DEV, container `eland-enterprise-platform-db`) and `energya_quotation` (APP, container `energya-quotation-db`). Counts below are also in `materials_stats.json`.

Files produced in the local `data/` folder (not tracked): `all_materials_types.json`, `suspected_raw_materials.json` (1,368 rows), `unresolved_component_raw_material.json` (3,693 rows), `materials_stats.json`.

## 1. The All Materials sheet

- [VERIFIED_SOURCE] `Energya_C2_Data_1_Cables_Drums.xlsx` / `All Materials`: header is row 1; 16 columns: Material No., C2 No., Designation, Designation 2, Kind, Type, Status, Blocked, Customer Group, Put-up, Family, Cores, Outer Diameter mm, Weight kg/km, Created, Changed. 29,628 data rows (Read Me says 29,628: matches). The sheet is the same 16-column layout as `Cables`.
- [VERIFIED_SOURCE] Identifier quality: 64 rows (sheet rows 29,566-29,629) have NO Material No. (only a `TPL-...` C2 No., Status `Defined`, no designation). 29,559 distinct Material No.; 5 Material No. appear twice (10001781, 10003688, AO206F, CS06, TSS1; 10 rows, different content, e.g. CS06 = "2.123 mm Copper Wire" and "0.73 mm Copper Wire"). 144 C2 No. values appear on two rows.
- [VERIFIED_SOURCE] Important column not in the user's brief: `Kind` is C2's own stock category: finished 16,933 | provision 5,594 | semi 4,362 | raw 2,739.
- [VERIFIED_SOURCE] Type (count): Cable 14,531 | Other materials 5,617 | Core 4,739 | Drum 1,639 | Conductor 952 | Wire 686 | Tape 528 | Solid Extruded Filler 425 | Compound 292 | Bunch 104 | Additive 80 | Yarn / Filler 35.
- [VERIFIED_SOURCE] Status: Valid 29,478 | Invalid 85 | Defined 65. Blocked: Yes 4, empty 29,624. Family: 7,390 empty; top Power 13,482, Building Wire CU 2,358, LV Core CU 983, LV Core AL 598, Control 589 ... (59 distinct values, full list in `all_materials_types.json` -> `distributions.family`).
- [VERIFIED_SOURCE] Kind x Type: finished|Cable 14,214, finished|Core 2,529, finished|Conductor 190; semi|Core 2,210, semi|Conductor 658, semi|Wire 648, semi|Solid Extruded Filler 425, semi|Cable 317, semi|Bunch 104; raw|Drum 1,639, raw|Tape 528, raw|Compound 292, raw|Conductor 104, raw|Additive 80, raw|Wire 38, raw|Yarn/Filler 35, raw|Other materials 23; provision|Other materials 5,594.
- [VERIFIED_SOURCE] Material 1000 = "3.14 mm Aluminum Wire - H12", Kind=semi, Type=Wire, Family Aluminum Wire, row 2. [VERIFIED_DB] it is a DBOM/Routing/MBOM parent (DBOM Items row 2: component AR01 "Aluminum rod 1350 H12 ASTM B233"), and it is itself used as a component (e.g. DBOM Items row 124,901, parent 10852). AR01 itself is Kind=raw, Type=Wire, never a parent => Type "Wire" contains both a purchased rod (AR01) and in-house drawn wire (1000).

## 2. Classification by evidence (all [INFERENCE], [PENDING_BUSINESS])

Evidence signals per row (all keyed on Material No.): in Cables sheet; Material No. = Drum No. in Drums sheet; in Drums Used per Cable; parent in staged DBOM / DBOM Items / Routings / MBOM ([VERIFIED_DB] non-DUPLICATE rows of the REVIEW batch: 21,041 / 21,038 / 16,763 / 16,276 distinct parents); used as component in DBOM Items or MBOM; exact in APP RawMaterial; exact in APP CableMaster. Rules are listed in `all_materials_types.json` -> `rules`.

Resulting rows per category (29,628): FINISHED_CABLE 16,741 | OTHER 5,594 | SEMI_FINISHED 4,287 | PACKAGING_OR_DRUM 1,638 | RAW_MATERIAL 1,098 | UNCLEAR 270.

| Type | Rows | Proposed category (majority) | Evidence summary |
|---|---|---|---|
| Cable | 14,531 | FINISHED_CABLE 14,045 / SEMI_FINISHED 311 / UNCLEAR 175 | 14,510 in Cables sheet; 14,356 produced in-house; Kind=finished never a component; Kind=semi (317): 261 used as component |
| Other materials | 5,617 | OTHER 5,594 (Kind=provision) / RAW_MATERIAL 21 / UNCLEAR 2 | provision rows: 0 produced, 0 used as component, in no other sheet (designations are stranding/drawing/extrusion dies, name hint only); raw rows (End Caps A-EC.., GR01 grease) used 18 distinct components |
| Core | 4,739 | FINISHED_CABLE 2,519 / SEMI_FINISHED 2,182 / UNCLEAR 38 | all produced in-house; semi cores used as components (1,499 distinct); finished cores (building wire, H07V-R/K) used as component only 2 |
| Drum | 1,639 | PACKAGING_OR_DRUM 1,638 / UNCLEAR 1 | 1,602 match a Drum No. in Drums sheet; Kind says `raw`; 18 are used as MBOM/DBOM components |
| Conductor | 952 | SEMI_FINISHED 648 / FINISHED_CABLE 177 / RAW_MATERIAL 104 / UNCLEAR 23 | Kind=raw (104): never produced; semi: produced; finished (190, e.g. AAAC overhead conductors): produced, 9 also used as components (conflict) |
| Wire | 686 | SEMI_FINISHED 634 / RAW_MATERIAL 38 / UNCLEAR 14 | raw (38, e.g. AR01 aluminium rod): never produced; semi (648): 634 produced |
| Tape | 528 | RAW_MATERIAL 528 | Kind=raw, 0 produced, 358 used as components |
| Solid Extruded Filler | 425 | SEMI_FINISHED 412 / UNCLEAR 13 | Kind=semi; 412 produced, 338 used as components |
| Compound | 292 | RAW_MATERIAL 292 | Kind=raw, 0 produced, 139 used |
| Bunch | 104 | SEMI_FINISHED 100 / UNCLEAR 4 | semi, 100 produced, 71 used |
| Additive | 80 | RAW_MATERIAL 80 | Kind=raw, 0 produced, 55 used |
| Yarn / Filler | 35 | RAW_MATERIAL 35 | Kind=raw, 0 produced, 12 used |

[INFERENCE] Type alone is NOT decisive for Cable, Core, Conductor, Wire, Other materials (`splitByKind=true` in the JSON); the split follows C2's `Kind` column and the production evidence. Cleanly single-category Types: Tape, Compound, Additive, Yarn / Filler (raw), Solid Extruded Filler/Bunch (semi), Drum, Other materials/provision.

RAW_MATERIAL rows: 1,098 (Tape 528, Compound 292, Conductor 104, Additive 80, Wire 38, Yarn/Filler 35, Other materials 21); 647 are consumed as components in staged BOMs (confidence high), 451 never appear in any staged DBOM/MBOM (confidence medium: Kind=raw, not produced, but unused).

UNCLEAR (270) breakdown [VERIFIED_DB+SOURCE]: 64 no Material No.; 149 finished Cable rows with no DBOM/Routing/MBOM parent (never produced in staged data); 37 semi rows with a Material No. but no production evidence (Core 15, Solid Extruded Filler 11, Wire 6, Cable 5); 8 finished Core/Conductor rows with no production evidence; 11 finished Core/Conductor rows also used as components; 1 pseudo-item "Rewinding" (Kind=raw, used 250 lines, Material No. equals its designation = a service, not a material). Exact per-reason table: `materials_stats.json` -> `unclearRowsByReason`.

## 3. RawMaterial in the application database

- [VERIFIED_SOURCE] `prisma/schema.prisma` model `RawMaterial`: PK `code` (String). Required without default: `code`, `description`, `uom`. Defaults: `pricingCategory` STANDARD_RAW_MATERIAL, `metalType` NONE, `priceStatus` PRICE_NOT_CONFIGURED, `status` ACTIVE. Optional: shortDescription, category, supplier, currency, notes, sourceBatch. Children (FK to code, RESTRICT): `RawMaterialPrice` (price nullable, "never persist a fake 0"), `RawMaterialCostParameter`, `CableBomLine`, `GovernedBomLine`.
- [VERIFIED_DB] APP: 80 rows, 80 distinct codes. Code format: short alphanumeric C2-style codes (AR01, CR01, XL02, AFD075..AFD205, WN03.., WS01.., MP02..MP07, A-EC01.., PT01.., SC01..). UoM kg 79, m2 1 (SV01). category empty on all 80; supplier empty on all 80; currency set on 38 (USD/LE/EURO). 74 rows have `sourceBatch = IMP-20261210093844-WJ0Y` and `priceStatus` PRICE_NOT_CONFIGURED; 6 rows have no sourceBatch and `CONFIGURED`.
- [VERIFIED_SOURCE] Provenance: the 74 equal the 74 rows of `data/official-source/Raw Material List.xlsx` (columns Raw Material Code, Description, Unit of Measurement, Price; price blank), 74/74 matched by code; all 80 are also in `database/costing_seed_ready.sql`. The 6 others (I8-RM-TEST-99, I11-RM-COPPER, I12-RM-COPPER-01, I13D-RM-i13d-..., I13E-RM-CU, I13F-RM-CU) are fixtures created by `src/server/increment*.test.ts`; `prisma/seed.ts` has no RawMaterial rows. So: 74 = real official list (not demo), 6 = test leftovers in the APP DB.
- [VERIFIED_DB] Related APP data: `RawMaterialPrice` 163 rows over 80 codes; `CableBomLine` 4,822 rows over 74 distinct raw codes; `GovernedBomLine` 3,897 rows over 73; `RawMaterialCostParameter` 0 rows; `CableMaster` 432.
- [VERIFIED_DB] DEV: `RawMaterial` 3 rows (I4-RM-1797101182681, I4-RM-1797101182681-BLANK, I13F-RM-CU), all test fixtures. DEV also has `DesignBom`, `DesignBomItem`, `ManufacturingBomLine`, `SourceMaterial` (29,643 rows, all kind UNKNOWN).
- [VERIFIED_SOURCE] What "RawMaterial Master" means in this app: the single PostgreSQL source of truth (`masterDataSoT.ts`: RawMaterial = POSTGRESQL_SOT, "Hub + Costing + Import share PostgreSQL RawMaterial") for purchased costing inputs. A cable's BOM (`CableBomLine`/`GovernedBomLine`) holds `rawMaterialCode` + consumption + uom + scrap; costing multiplies consumption by the governed price (`RawMaterialPrice`, `RawMaterialCostParameter`, market-metal copper/aluminium classification via `pricingCategory`/`metalType`). It is a price-bearing list of buyable materials, NOT a catalogue of every C2 material.
- [INFERENCE] Why the MBOM import needs it: MBOM/DBOM lines name a `componentNo`. For costing, each purchased component must resolve to a priced RawMaterial; semi-finished components (cores, conductors, drawn wires) must instead be costed by rolling up their own BOM. Without a RawMaterial master containing the raw codes, the 140,257 DBOM-item + 422,845 MBOM component lines cannot be tied to cost. D4 rightly keeps the link exact-match only, and D8 keeps semis out of CableMaster.
- [VERIFIED_SOURCE] Schema support for importing All Materials raw rows: the table and relations are fine (code/description/uom + optional category/shortDescription). Fields with no C2 source: `uom` (required!), price (`RawMaterialPrice`, Read Me: "Prices and costs are left out"), supplier, currency. `pricingCategory`/`metalType` can only be inferred (Family values such as Al, Aluminum Alloy, Aluminum Wire, Copper Wire appear on a small minority of the 1,098 raw candidates), not read.

## 4. Identifier comparison

Normalization documented in `lib.ts`: trim, upper-case, strip whitespace and `- _ . /`.

- [VERIFIED_DB+SOURCE] APP RawMaterial (80) vs All Materials: exact on Material No. 74; exact on C2 No. 0; normalized-only (not already exact) 0. The 6 non-matches are the test fixtures. All 74 matches are Kind=raw (Tape 44, Other materials 9, Additive 9, Compound 8, Wire 2, Yarn/Filler 2) and the description equals the All Materials Designation in 74/74. The 74 official-list codes are all in All Materials.
- [VERIFIED_DB+SOURCE] DEV RawMaterial (3): exact 0, C2 No. 0, normalized 0.
- [VERIFIED_SOURCE] Normalization is lossy and adds nothing: 89 normalized keys collide across different Material Nos in All Materials, and it recovers 0 extra APP matches. Do not use it for D4.
- [VERIFIED_SOURCE] APP RawMaterial codes are Material No. values, not C2 No. values (raw rows have an empty C2 No. in 1,097 of 1,098 rows).

## 5. Why 0 of 3,693 COMPONENT_RAW_MATERIAL relations resolved

- [VERIFIED_SOURCE] `src/server/importCenter/relations.ts` `buildRelations`: collects distinct non-empty `componentNo` (normalized JSON) from the non-DUPLICATE staged rows of `c2_dbom_item` and `c2_mbom`; runs `prisma.rawMaterial.findMany({ where: { code: { in: [...] } } })` via `getPrisma()`; a relation is `resolved` iff the string is in that result (exact, case-sensitive). One relation per distinct component code, not per BOM line.
- [VERIFIED_DB] `getPrisma()` points to `DATABASE_URL` in the repo `.env` = 127.0.0.1:5435 = DEV `energya_dev`. DEV `ImportRelation` holds 3,693 COMPONENT_RAW_MATERIAL rows, 0 resolved (`sourceRowId` empty on all). I recomputed the distinct component set from the staged rows: exactly 3,693, matching.
- [VERIFIED_DB] The lookup table, DEV `"RawMaterial"`, has 3 test rows, none equal to any component code. So 0 resolved is purely because the lookup hit the dev database whose RawMaterial is empty of real data, not because C2 codes are wrong. The APP database (`energya_quotation`, 80 rows) was never consulted.
- [VERIFIED_SOURCE/DB] The D4 row-level INFO issue `COMPONENT_NOT_IN_RAW_MATERIAL_MASTER` (plan D4) is not emitted anywhere (`grep` of `src`/`scripts`: no hit; DEV `ValidationIssue` has 0 such rows). `canonical-mapping-review.md` says no RawMaterial rows exist in the test DB; today DEV has 3 (none relevant).

Per-component outcomes (the 3,693; full records in `unresolved_component_raw_material.json`):

| Outcome | Components | DBOM item lines | MBOM lines |
|---|---|---|---|
| RAW_RESOLVABLE_AGAINST_APP_EXACT (Kind=raw, not produced, exact code in APP RawMaterial) | 74 | 60,751 | 143,179 |
| RAW_CANDIDATE_NOT_IN_APP_RAWMATERIAL (Kind=raw, not produced, no APP row) | 573 | 46,803 | 153,112 |
| SEMI_FINISHED_PRODUCED_IN_HOUSE (core/conductor/wire/filler/bunch, own DBOM/MBOM) | 2,747 | 30,439 | 124,378 |
| SEMI_FINISHED_CABLE_TYPE_COMPONENT (Type=Cable, Kind=semi) | 261 | 311 | 297 |
| PACKAGING_OR_DRUM (Type=Drum used as component) | 18 | 1,781 | 1,775 |
| UNCLEAR | 20 | 172 | 104 |

Other counts [VERIFIED_DB+SOURCE]: all 3,693 exist in All Materials by Material No. (0 absent); 688 also equal some row's C2 No.; 3 components hit a duplicated Material No. (CS06, AO206F, TSS1); 3,019 are produced in-house (parent in DBOM/Routing/MBOM); 261 are cable-type materials (in Cables sheet); in DEV RawMaterial exact: 0; in APP RawMaterial exact: 74, normalized-only: 0.

Answer: resolution by exact match against the APP RawMaterial table would resolve 74 of 3,693 distinct components (2.0 %), but they carry 60,751 of 140,257 DBOM item lines and 143,179 of 422,845 MBOM lines (43 % / 34 %). Another 573 raw-looking components (Kind=raw, never produced) have no APP RawMaterial row; 3,008+ are semi-finished, which by D8 must never become RawMaterial/CableMaster rows. [INFERENCE] The "right" ceiling is therefore ~647 purchasable components (74 + 573), not 3,693; the other ~3,000 should be modelled as SourceMaterial/semi-finished BOM nodes.

## 6. Can C2 feed RawMaterial Master?

[INFERENCE] Partly. C2 gives the identity list but not the commercial data.

- Available from All Materials (raw candidates, n = 1,098): code (Material No.), description (Designation: 1,098/1,098), short description (Designation 2: only 74), type/category (Type, Family: 1,002/1,098), physical attributes (Weight kg/km 1,062, Outer Diameter 154 - not RawMaterial fields), status (Valid 1,046 / Invalid 39 / Defined 13; Blocked=Yes 1). Evidence for "is purchased": Kind=raw + no in-house production.
- Missing: UoM (required by schema, no UoM column in any C2 sheet or in MBOM; the official Raw Material List supplies it for 74), price/currency/supplier (deliberately excluded in the C2 export), market-metal classification (copper/aluminium) and any density.
- [VERIFIED_DB] Of 1,098 candidates, only 74 exist in APP. The other 1,024 (573 used in BOMs, 451 unused) would need TO confirmation plus UoM/price from procurement before any RawMaterial row is created, and D7 forbids auto-creation from All Materials.

## 7. Decisions the Technical Office must confirm [PENDING_BUSINESS]

1. Is C2 `Kind` the authority: raw = purchased, semi = produced, finished = sold, provision = tooling/non-material?
2. The 573 Kind=raw components used in BOMs but absent from APP RawMaterial (Tapes, Compounds, Additives, raw Conductors, raw Wires such as AR01-like rods): should they join RawMaterial Master, and with which UoM/price source?
3. The 451 Kind=raw rows never used in any staged BOM: keep, ignore, or mark inactive?
4. Finished Core (2,529) / Conductor (190) rows (building wire, overhead conductors): are they finished products to be CableMaster-eligible, or semis? Which of the 11 that are also used as components?
5. 149 finished Cable rows with no DBOM and 37 semi rows with no production evidence: are they incomplete masters?
6. 5,594 `provision` rows (dies/tooling): confirm out of scope for RawMaterial.
7. Pseudo-items such as "Rewinding" (used in 250 lines): service/operation, not material?
8. 1,639 Drum-type rows with Kind=raw: confirm they stay with DrumMaster; 18 used as BOM components (spool consumption) - what to do with them?
9. 64 rows without Material No. (TPL-* templates): out of scope?
10. Duplicate Material No. (CS06, AO206F, TSS1 are components): which row is authoritative?
11. UoM per raw material and who supplies prices; copper/aluminium market-metal classification.
12. The 6 test-fixture RawMaterial rows in the APP DB: remove before production?

## 8. What was not verified

- C2 `Kind` meaning and the Core/Conductor "finished" semantics are inferred, not documented in the workbook Read Me.
- MBOM/DBOM evidence uses staged rows in the DEV REVIEW batch (non-DUPLICATE; ERROR/WARNING rows included, as `relations.ts` does); the 425k-row MBOM workbook was not re-read.
- The statement that the original relation build ran against DEV is inferred from `.env`, `getPrisma()` and the relation rows living in DEV; I did not re-run `buildRelations`.
- Component-usage numbers count staged lines, not unique cables.
