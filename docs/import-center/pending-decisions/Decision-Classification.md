# Decision Classification (DR-01 to DR-21 and BD-C entries)

Date: 2026-12-13. Source: `docs/import-center/task-8.5-final/Task-8.5-Final-Review.md` section 10 and `docs/import-center/verification/Customer-Cable-Drum-Scrap-Verification.md`. No decision here has been approved by the business unless the table says so; "applied default" means a safe default that cannot corrupt data and can be revisited.

Classes: **TD** Technical Decision (resolved by plan or architecture), **SBD** Safe Business Default (deferred, a harmless default is applied), **BAR** Business Approval Required (stays pending).

## Technical status (R-1 to R-7)

| Finding | Status |
|---|---|
| R-1 sourceRowId NULL on relations | FIXED in DEV |
| R-2 per-row INFO issue `COMPONENT_NOT_IN_RAW_MATERIAL_MASTER` | FIXED in DEV |
| R-3 snapshot of the target DB recorded per batch | FIXED in DEV |
| R-4 relation renamed `MATERIAL_DRUM_USAGE` / `MaterialDrumUsage` | FIXED in DEV |
| R-5 least-privilege grants (SYSTEM_ADMINISTRATOR all; TECHNICAL_OFFICE_MANAGER batch VIEW/CREATE/APPROVE/EXECUTE + profile MANAGE; TECHNICAL_OFFICE_ENGINEER batch VIEW/CREATE; COSTING_MANAGER VIEW; rollback admin only) | FIXED in DEV |
| R-1..R-5 commits | 030e09f, d0f1b0a, 189fbaa, 7b5bff7, 5227bc8 |
| Deployment of migrations and permissions to the application DB | PENDING (phase E4) |
| R-6 test-fixture raw materials | Not touched (no instruction) |
| R-7 baseline "14,529" figure | Documentation only |

## Promotion policy applied (safe defaults)

| ID | Rule |
|---|---|
| P1 | No insert or update of CableMaster, DrumMaster, RawMaterial. Existing master rows are never modified |
| P4 | C2 values for the 432 matched cables and 102 matched drums are stored as source attributes next to the master record; differences are flagged; master unchanged |
| P5/P6 | DBOM and Routing/MBOM are promoted per BOM or routing, atomically. Any line with ERROR, DUPLICATE, NEGATIVE_VALUE or MISSING_REQUIRED holds the whole BOM/routing. STATUS_REQUIRES_REVIEW promotes with status REVIEW. COMPONENT_NOT_IN_RAW_MATERIAL_MASTER (INFO) does not block |
| P7 | Put-up/drum links and material drum usage only where the drum exists in DrumMaster and the cable exists in CableMaster |
| P8 | Everything else is held with a reason code |
| P10 | Mandatory dry run before approval |
| P11 | Rollback by batch, administrator only |

## Classification table

Totals for DR-01..DR-21: **TD 4, SBD 11, BAR 6** (21).

| ID | Decision | Class | Applied default or what stays pending | Decides | Blocks |
|---|---|---|---|---|---|
| DR-01 | Application master (432 / 103) is the final master | SBD | Application master treated as authoritative, never overwritten (P1). Written confirmation still wanted | Business owner | Nothing under the default |
| DR-02 | itemCode / customerCode for 14,099 cables | BAR | Nothing: rows held `CODES_REQUIRED` | Technical Office Manager | Promotion of those cables (none promoted under P1 anyway) and their BOM links |
| DR-03 | Engineer edit rights versus propose-and-approve | BAR | Pending. Batch rights for the Engineer are VIEW/CREATE only (R-5); no cable master rights granted | Technical Office / IT | Design of the code-entry workflow |
| DR-04 | C2 versus master for 123 cables with weight/diameter differences | SBD | Master values kept; C2 values stored as flagged source attributes (P4) | Technical Office | Nothing under the default |
| DR-05 | Semi cables (317) and blank-key rows (21) in CableMaster | SBD | Excluded from CableMaster (plan D8); kept in staging | Technical Office | Nothing under the default |
| DR-06 | Designation 2 head as customerCode proposal | SBD | Rule not adopted | Technical Office | Nothing |
| DR-07 | Drum barrel / innerWidth / outerWidth / capacity for 1,537 drums | BAR | Nothing: drums held `DIMENSIONS_REQUIRED` | Drum department | Drum creation, put-up/drum links and usage for those drums (P7) |
| DR-08 | Flange for drum "Air Coils" | BAR | Nothing: held | Drum department | That row and its usage (2,026 usage rows, 6,182 uses) |
| DR-09 | EWD2900-9 versus EWD2900-8 | SBD | Kept as two separate drums | Drum department | Nothing |
| DR-10 | Unresolved usage (5,768) | SBD | Left unresolved; not promoted (P7/P8) | Production | Nothing under the default |
| DR-11 | Relation type rename and scope (R-4) | TD | `MATERIAL_DRUM_USAGE` / `MaterialDrumUsage`; never a foreign key to CableMaster | Engineering | Done in DEV |
| DR-12 | `Kind` as raw/semi/finished authority | SBD | Kind not used as authority; no RawMaterial creation (P1) | Raw materials / Technical Office | Nothing under the default |
| DR-13 | 573 raw components: inclusion, UoM, price source | BAR | Nothing: no RawMaterial created; components stay INFO-flagged | Raw materials | RawMaterial creation only. BOM promotion not blocked (INFO) |
| DR-14 | 451 unused Kind=raw rows | SBD | Kept as source only | Raw materials | Nothing |
| DR-15 | Core/Conductor finished and unclear rows; 149 cables without DBOM | SBD | Not promoted to CableMaster | Technical Office | Nothing under the default |
| DR-16 | Negative values (7,092) | BAR | BOMs/routings containing a negative value are held (P5/P6) until decided | Costing, Production | Promotion of every BOM/routing with a negative value |
| DR-17 | 6 test-fixture RawMaterial rows | SBD | Left untouched (R-6) | Raw materials / IT | Nothing |
| DR-18 | Duplicate Material Nos, `TPL-*` rows, "Rewinding" | SBD | Duplicates and TPL rows excluded, kept raw | Technical Office | Nothing under the default |
| DR-19 | R-1 sourceRowId NULL | TD | Fixed in DEV | Engineering | Done in DEV |
| DR-20 | R-2 missing INFO issue | TD | Fixed in DEV | Engineering | Done in DEV |
| DR-21 | R-5 permission seed in application DB | TD | Grants fixed in DEV; deployment to application DB is phase E4 | Engineering / IT | Import into the application DB until deployed |

### Customer-specific gaps (new entries, source: Customer-Cable-Drum-Scrap-Verification.md)

| ID | Gap | Class | Technical work | Decides |
|---|---|---|---|---|
| BD-C1 | Per-customer drum configuration per cable (audit 2a, 2c) | BAR | New `CustomerCableDrumConfig` (customer, cable, drum, max length, tolerance, notes) | Technical Office, Production |
| BD-C2 | Customer-scope scrap (audit 3a, 3b) | BAR | Add `CUSTOMER` / `CUSTOMER_CABLE` scope or `customerId` on `CostingScrapRule`; thread customer into `CostingRequest` and `resolveScrapRate`; show rule source | Costing Manager |
| BD-C3 | Scrap snapshotting on `CostingLine`/`CostingRun` (audit 3d) | TD | Persist rule id, version, rate, source per run. Needs no business choice | Engineering |
| BD-C4 | Customer item code / reference per customer-cable (audit 1c) | BAR | Additive field on `CustomerCableAssignment`, unique per customer | Technical Office, Sales |
| BD-C5 | Staff-path enforcement of assignment policies (audit 1d, 2b) | BAR | Enforce `catalogPolicy`/`drumPolicy` for staff on a customer's inquiry, not only `userType==='customer'` | Sales, Technical Office |
| BD-C6 | `pinnedBomVersion` / `technicalNotes` stored but unused (audit 1d) | BAR | Consume in costing/quotation BOM resolution, or remove the fields | Technical Office, Costing |
| BD-C7 | Drum Schedule PDF uses live drum specs (audit 2d) | TD | Snapshot drum specs in the confirmed plan/PDF | Engineering |

BD-C totals: TD 2 (C3, C7), BAR 5 (C1, C2, C4, C5, C6). None of these block the C2 import; they block reliance on customer-specific configuration in production.

## Classification notes for the reviewer (expected classes kept)

1. DR-01: SBD is safe because P1 never writes masters, but the register asked for written confirmation by the business owner; the default does not replace it.
2. DR-16: BAR, but the default is far-reaching. 6,680 of the 7,092 issues are negative Scrap % spread over 2,845 parent materials, so a large share of MBOM stays held until Costing answers. Early answer from Costing is the highest-leverage item.
3. DR-15 and DR-12: SBD is safe only because P1 forbids all CableMaster/RawMaterial creation. If a later phase allows creation, both revert to BAR.
4. DR-21: classed TD, but until phase E4 is done the import cannot run on the application DB; treat as a hard gate.
5. DR-03: only the batch rights of the Engineer were settled (R-5). Editing cable master data remains a business decision.
