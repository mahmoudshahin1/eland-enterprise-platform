# Business Decisions Required

Date: 2026-12-13. Only decisions classed **Business Approval Required** appear here. Safe Business Defaults and Technical Decisions are in `Decision-Classification.md`. Record-level lists are in `Unmatched-Records.xlsx` (confidential, not in git). Evidence tags: [VERIFIED_DB], [VERIFIED_SOURCE], [INFERENCE], [PENDING_BUSINESS], [UNVERIFIED].

Until answered, the safe default is that the affected records are held with a reason code and nothing is written to CableMaster, DrumMaster or RawMaterial.

## Summary

| ID | Decision | Decides | Affected | Workbook sheet | Holds |
|---|---|---|---|---|---|
| DR-02 | itemCode / customerCode for cables | Technical Office Manager | 14,099 cables | New Cables, Potential Cable Matches | Cable creation and BOM links of those cables |
| DR-03 | Who enters codes: Engineer edit rights or propose-and-approve | Technical Office / IT | Workflow | none | Code-entry workflow design |
| DR-07 | Drum dimensions | Drum department | 1,537 drums | New Drums | Drum creation, put-up and usage links |
| DR-08 | Flange for "Air Coils" | Drum department | 1 drum, 2,026 usage rows | New Drums | That drum and its usage |
| DR-13 | 573 raw materials: inclusion, UoM, price source | Raw materials | 573 components | Components Not In RawMaterial | RawMaterial creation only |
| DR-16 | Negative values | Costing, Production | 7,092 issues, 2,845 parent materials | Negative Values | BOMs/routings containing them |
| BD-C1 | Customer drum configuration per cable | Technical Office, Production | 0 rows today | none | Customer-specific drum logic |
| BD-C2 | Customer-specific scrap | Costing Manager | 0 rules today | none | Customer-specific costing |
| BD-C4 | Customer item code per customer-cable | Technical Office, Sales | 0 rows today | none | Customer references |
| BD-C5 | Staff-path enforcement of customer policies | Sales, Technical Office | 0 customers on ASSIGNED_ONLY | none | Policy reliance |
| BD-C6 | `pinnedBomVersion` / `technicalNotes` | Technical Office, Costing | 0 rows today | none | Field semantics |

---

## DR-02 itemCode and customerCode for 14,099 cables

- **Problem.** Eland needs an `itemCode` and a `customerCode` (a cable specification code, for example `N2XH`) on every cable. The C2 files contain neither. [VERIFIED_SOURCE]
- **Affected data.** 14,099 cables: 13,482 with no master match (including 21 with no Material No. and 2 repeats) and 617 matched by description only. Sheets: New Cables, Potential Cable Matches.
- **Current value.** Blank. 432 matched cables already have both codes in the application master. [VERIFIED_DB]
- **Options.**
  1. Technical Office fills the two blank columns in the workbook (keyed by Material No.), then a second person approves. Impact: slowest, safest, no guessed codes.
  2. Technical Office enters codes first for cables that have a BOM and are quoted most; the rest wait. Impact: fastest useful coverage.
  3. Accept candidate codes for the 617 after review. Impact: quick, but one description maps to several code pairs (up to 4 candidates), so each needs a human check.
  4. Adopt the head of Designation 2 as customerCode (430 of 432 agree). Impact: quick for one of two codes only; see DR-06, not adopted.
- **Who decides.** Technical Office Manager.
- **Pending.** Entire entry. Nothing is invented. **Holds** cable creation for these rows and BOM/usage links that need the cable.

## DR-03 Who may enter or edit codes

- **Problem.** The department said the Manager or an authorised Engineer enters codes. Today the Engineer has no cable master edit right, and cable master edits have no approval step. [VERIFIED_DB]
- **Affected data.** Role model, not records.
- **Current value.** Engineer: import batch VIEW/CREATE only. Manager: batch VIEW/CREATE/APPROVE/EXECUTE and profile MANAGE.
- **Options.**
  1. Grant the Engineer edit rights on cable master. Impact: fast, but edits go live immediately with no second check.
  2. Engineer proposes, Manager approves (maker-checker). Impact: slower, controlled, needs the workflow built.
  3. Manager only. Impact: simplest, a bottleneck for 14,099 rows.
- **Who decides.** Technical Office with IT. **Holds** the design of the entry workflow.

## DR-07 Drum dimensions for 1,537 drums

- **Problem.** The system needs barrel, outer width, inner width and capacity per drum. C2 does not carry them under those names. [VERIFIED_SOURCE]
- **Affected data.** 1,537 drums with no master row; 1,530 of them are in use (put-up or usage lists). Sheet: New Drums.
- **Current value.** Missing. On the 102 matched drums, C2 columns Core Diameter, Usable Width, Total Width and Max Load looked equal to barrel 102/102, inner width 101/102, outer width 84/102, capacity 99/102. [INFERENCE] The unit is not stated in the file.
- **Options.**
  1. Drum department supplies the values (priority: the 1,530 in use). Impact: accurate, slow.
  2. Department confirms the observed C2 column mapping as a rule, with exceptions listed. Impact: fast; outer width disagrees in 18 of 102, so confirm per column.
  3. Confirm the mapping for barrel only (102/102) and request the others. Impact: partial, low risk.
- **Who decides.** Drum department. **Holds** drum creation and the put-up/drum links and usage for those drums.

## DR-08 Flange for drum "Air Coils"

- **Problem.** "Air Coils" is a packaging type with every dimension 0, not a physical drum. [VERIFIED_SOURCE]
- **Affected data.** 1 drum row; 2,026 usage rows (6,182 uses in total). Sheet: New Drums.
- **Current value.** Flange 0 (the API requires more than 0).
- **Options.** 1. Treat as a packaging type outside DrumMaster (no flange needed). 2. Give it a nominal flange agreed by the department. 3. Exclude it from drum records and keep usage as text.
- **Who decides.** Drum department. **Holds** that row and its usage links.

## DR-13 573 raw materials not in the application RawMaterial

- **Problem.** 573 BOM components are marked raw in C2 but are not in RawMaterial. The system needs a unit of measure and a price source for each. [VERIFIED_DB]
- **Affected data.** 573 components, 46,803 DBOM item lines, 153,112 MBOM lines. Sheet: Components Not In RawMaterial (outcome `RAW_CANDIDATE_NOT_IN_APP_RAWMATERIAL`).
- **Current value.** Not in RawMaterial; unit not in C2. About 3,000 other components are semi-finished and must never become RawMaterial.
- **Options.**
  1. Create all 573 once Raw materials supplies UoM and price source. Impact: complete costing.
  2. Create only those with positive usage and a known price. Impact: smaller scope.
  3. Keep as BOM components without a master. Impact: costing shows price gaps for those lines.
- **Who decides.** Raw materials with Costing. **Holds** RawMaterial creation only; the BOM promotion is not blocked (INFO issue).

## DR-16 Negative values (7,092)

- **Problem.** Quantities, scrap percentages and element counts below zero. [VERIFIED_DB]
- **Affected data.** 7,092 issues: Scrap % 6,680, element counts 396, quantity 8, quantity incl. scrap 8; 2,845 parent materials. Sheet: Negative Values.
- **Current value.** Scrap % ranges from -85.934 to -0.016 and is consistent with yield (quantity incl. scrap = quantity x (1 + scrap/100)) in 6,679 cases. [INFERENCE] There is no unit column.
- **Options.**
  1. Declare negative Scrap % a valid yield factor and release those BOMs. Impact: fastest; costing must read the sign correctly.
  2. Correct the source and re-extract. Impact: cleanest, slow.
  3. Release per pattern: scrap (6,680) legitimate, element counts (396) and the 8 quantities reviewed. Impact: balanced.
- **Who decides.** Costing and Production. **Holds** every BOM/routing containing a negative value.

## BD-C1 Customer drum configuration per cable

- **Problem.** A customer cannot have its own drum choices per cable. Only a per-customer drum allow-list exists. [VERIFIED_SOURCE]
- **Affected data.** None today (0 assignments in the application DB).
- **Options.** 1. Add customer x cable x drum configuration (max length, tolerance, notes). 2. Keep the allow-list only. 3. Defer until a customer asks.
- **Who decides.** Technical Office, Production. **Technical work.** New model and UI, Drum Schedule use. Holds only customer-specific drum logic.

## BD-C2 Customer-specific scrap

- **Problem.** Scrap rules are global/family/material/cable/BOM line. Changing one customer's scrap changes everyone's (demonstrated in the audit). [VERIFIED_DB]
- **Affected data.** None today (0 scrap rules).
- **Options.** 1. Add a customer scope and customer-cable override. 2. Keep global scrap and handle customer differences through pricing margin. 3. Defer.
- **Who decides.** Costing Manager. **Technical work.** Scope enum or `customerId`, resolution input, visible rule source. Related technical item BD-C3 (snapshot scrap per costing run) does not need a business choice.

## BD-C4 Customer item code per customer-cable

- **Problem.** There is no field for a customer's own code for a cable. Eland `itemCode` is internal.
- **Options.** 1. Add a unique-per-customer reference on the assignment. 2. Use per-inquiry reference only (today). 3. Map codes through the external mapping table.
- **Who decides.** Technical Office, Sales. **Technical work.** Additive field plus UI.

## BD-C5 Staff-path enforcement of customer policies

- **Problem.** `ASSIGNED_ONLY` catalogue and drum policies apply only to customer-portal users. Staff quoting for the same customer see everything. [VERIFIED_SOURCE]
- **Affected data.** No customer uses ASSIGNED_ONLY today.
- **Options.** 1. Enforce for staff by default with an override right. 2. Warn only. 3. Keep as is.
- **Who decides.** Sales, Technical Office. **Technical work.** Policy check in the staff quotation and drum plan paths.

## BD-C6 `pinnedBomVersion` and `technicalNotes`

- **Problem.** Both are stored per customer-cable assignment but used nowhere. [VERIFIED_SOURCE]
- **Options.** 1. Make costing/quotation use the pinned BOM version. 2. Show notes in the quotation only. 3. Remove the fields.
- **Who decides.** Technical Office, Costing. **Technical work.** BOM resolution change or schema removal.
