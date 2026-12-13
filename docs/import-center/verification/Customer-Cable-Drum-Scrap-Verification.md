# Customer-specific Cable / Drum / Scrap - Verification Audit

Branch `feat/enterprise-admin`, HEAD `1787f96`. Audit only: no production code, schema or business data changed. New files: this document and
`scripts/audit/customer-isolation/customerCableDrumScrap.audit.test.ts` (not registered in `scripts/registered-tests.txt`; run on demand).
All results below were observed in this session against the DEV DB (`energya_dev`, port 5435). The audit test prints `current_database()` and aborts if it is not `energya_dev`.

## 1. Real-data check (application DB, read-only, counts only)

`energya_quotation`: Customer = 3; Customer.catalogPolicy=ASSIGNED_ONLY = 0; drumPolicy=ASSIGNED_ONLY = 0; CustomerCableAssignment = 0; CustomerDrumAssignment = 0;
CostingScrapRule = 0 rows; CableMaster.visibilityScope: GLOBAL 432, CUSTOMER_ONLY 0; ApprovedCustomCable = 0; DrumCompatibility = 0; CommercialPricingRule: GLOBAL 2.
Conclusion: no customer-specific configuration exists in real data today. Every capability below is therefore unexercised in production.

## 2. Capability table

Note on `CableMaster.customerCode` (prisma/schema.prisma:82): it holds a cable specification code (e.g. `N2XH`), not a customer. It is not globally unique and is not a customer key. `V2ConfigurationSnapshot.customerCode` (schema:1690) and `DrumCompatibility.customerCode` (schema:486) inherit the same meaning, so a "customer" match in drum compatibility is really a match on cable spec code (src/domain/drumCompatibility.ts:42-48, fed from `cuttingPlan.configurationSnapshot.customerCode`, src/server/v2DrumPlanRepository.ts:203,382).

| # | Capability | Classification | Evidence |
|---|---|---|---|
| 1a | Customer <-> Cable association | **PARTIALLY IMPLEMENTED** (model + API, no UI, no real data, enforced only in portal/search) | Model `CustomerCableAssignment` (schema:131-149; `@@unique([customerId, cableMaterialNumber])`, flags available/preferred/approved, technicalNotes, pinnedBomVersion). Repository `src/server/customerCatalogAssignmentRepository.ts:12-80`. Routes `GET/PUT/DELETE /api/admin/customers/:id/catalog/cables[/:materialNumber]` (src/server/adminCustomerRoutes.ts:100-122, permission CATALOG:CUSTOMER_ASSIGNMENT:MANAGE). Filter honoured only when `Customer.catalogPolicy=ASSIGNED_ONLY` and actor is a customer: `catalogCustomerScope` (src/server/v2CableSearchRoutes.ts:50-60), `masterDataRepository.ts:186-187, 279-280, 390-393`. |
| 1b | Same cable for several customers with different configs | **PARTIALLY IMPLEMENTED** | One row per (customer, cable) holds independent approved/preferred/notes (audit test A1 PASS). Only those 5 attributes exist; no commercial/technical overrides. |
| 1c | Customer-specific item code / reference independent of internal id and Material No. | **NOT IMPLEMENTED** | No field on any customer x cable model (audit test "no per-customer(-cable) ... attributes" PASS = gap). `CommercialInquiry.customerReference` is per inquiry, `ApprovedCustomCable.customerCode/itemCode` (schema:1167-1198) belongs to bespoke approved cables only. `CustomerExternalMapping` (schema:2867) maps customer codes between systems, not cable codes. |
| 1d | General catalog vs customer-approved cable | **IMPLEMENTED BUT NOT PROPERLY INTEGRATED** | GLOBAL vs CUSTOMER_ONLY (`CableMaster.visibilityScope/ownerCustomerId`, schema:106-108; src/domain/cableVisibility.ts) works for TO custom cables; ASSIGNED_ONLY+approved filter works for portal catalog (audit D3 PASS using real `listCustomerCableProducts`). Staff quotation/costing paths never read assignments (audit D4 static check PASS = gap). `pinnedBomVersion` and `technicalNotes` are stored but consumed nowhere outside the repository (audit D2 static check PASS = gap; costing resolves BOM via `resolveEffectiveBomVersion(matNo, date, request.bomVersion)`, costingOrchestrationService.ts:301). |
| 1e | One customer's config cannot change another's | **IMPLEMENTED AND VERIFIED** (for assignment rows) | Audit B1 PASS: updating A leaves B's rows byte-identical. FKs `onDelete: Restrict`. Not true for shared global data (CableMaster, BOM, scrap rules, drum master), which are not customer-scoped by design. |
| 2a | Per-customer drum configuration per cable | **NOT IMPLEMENTED** | `CustomerDrumAssignment` (schema:563-577) is customer x drum only: no cable key, only `allowed`/`preferred` (audit A "per customer+drum only" PASS = gap). Companion plan A2 would add approved/technicalNotes, still no cable key. |
| 2b | Per-customer drum allow-list | **PARTIALLY IMPLEMENTED** | Persistence isolated (audit A3, C1, C2 PASS). Enforced only in `loadActiveDrums` for `actor.userType==='customer'` with `drumPolicy=ASSIGNED_ONLY` (src/server/v2DrumPlanRepository.ts:66-80); staff drum selection for the same customer is unfiltered (audit C4 static PASS = gap). |
| 2c | Drum attributes per customer/cable (max length, tolerance, lagging, labelling) | **NOT IMPLEMENTED** | Drum specs are global `DrumMaster` (schema:445-476). Tolerance is per drum plan (`V2DrumPlan.cableTolerancePercent`). `DrumCompatibility` rules have optional `customerCode` (really spec code) and are empty in real data. |
| 2d | Drum Schedule / PDF / quotation / orders use customer-specific config | **NOT IMPLEMENTED** (schedule is per inquiry line, not per customer config) | Drum Schedule PDF route `GET /:id/drum-schedule/pdf` (src/server/v2InquiryConfigurationRoutes.ts:739-) takes rows from the line's `V2DrumPlan` and specs from all ACTIVE `DrumMaster` rows, no customer filter and live (not snapshotted) specs (audit C3 static PASS = gap). The plan itself is a per-line, per-customer-inquiry record (V2DrumPlan, schema:1816), so one customer's plan is not applied to another, but that is inquiry isolation, not configuration. |
| 2e | A's config not applied to B | **IMPLEMENTED AND VERIFIED** only trivially (nothing customer-specific is applied at all) | See 2d. |
| 3a | Scrap scope | **GLOBAL / FAMILY / MATERIAL_CLASS / CABLE / BOM_LINE only** | enum `CostingScrapScopeType` (schema:2958), model `CostingScrapRule` (schema:3204), BOM scrap `CableBomLine.scrap` (schema:278), `GovernedBomLine.scrapPercentage` (schema:362), `ManufacturingBomLine.scrapPercent` (schema:951). No customer scope (audit A "scrap cannot be scoped" PASS = gap). Not stored per process (only `processStage` on BOM lines) or per customer-cable. Negative C2 Scrap % values are not customer scrap (excluded). |
| 3b | Costing reads customer-specific scrap | **NOT IMPLEMENTED** | `resolveScrapRate` (src/server/costingOrchestrationService.ts:206) has no customer parameter; loader is `costingScrapRule.findMany({isCurrent, ACTIVE})` (line ~325); `CostingRequest` (src/domain/costingEngine.ts:37) has no customer (audit D1 static PASS = gap). Precedence: BOM line %, then most specific rule (BOM_LINE>CABLE>FAMILY>MATERIAL_CLASS>GLOBAL), then lowest priority. |
| 3c | Source visible | **PARTIALLY IMPLEMENTED** | `scrapSource` (BOM_LINE / SCRAP_RULE / NONE) is in the material breakdown preview and in `calculationNotes` text (costingOrchestrationService.ts:545); it never says "customer rule vs default" because that distinction does not exist. `CostingRun.scrapCostStatus` is a status string only; `CostingLine` has no scrap-rate/source column (schema:1337). |
| 3d | Historical quotations keep original scrap | **PARTIALLY IMPLEMENTED** | `CostingRun` rows persist computed cost and notes text, pin `bomVersion`, `configurationVersionId`, `drumPlanId` (schema:1287-1335) but do not pin a scrap rule id/version; scrap rules are versioned (`versionNo`, `isCurrent`) yet a re-run reads current rules. Existing `costingLineageDurability` and `v2QuotationPersistence` tests cover run/quotation durability, not scrap re-resolution. Customer-specific commercial pricing does have scopes `CUSTOMER_SPECIFIC`, `CUSTOMER_CABLE_SPECIFIC` etc. (`PricingRuleScope`, schema:2309; src/domain/commercialPricingEngine.ts:357-408) - this is price/margin, not scrap. |

## 3. Tests observed

Audit test (new): `node node_modules/tsx/dist/cli.mjs --test scripts/audit/customer-isolation/customerCableDrumScrap.audit.test.ts` -> printed `current_database() = energya_dev`, **tests 17, pass 17, fail 0**, cleanup leftovers `{"cust":0,"cab":0,"drum":0,"rule":0}`. Tests labelled `CAPABILITY GAP` / `LEAKAGE EVIDENCE` pass because the gap exists; they are evidence of absence, not of a working feature.

Existing tests run (same runner, DEV DB):

| File | Result |
|---|---|
| src/server/costingScrapResolution.test.ts | 6/6 pass |
| src/server/increment13.bomScrap.test.ts | 8/8 pass |
| src/server/customerPolicies.test.ts | 1/1 pass |
| src/server/customerCableCatalog.test.ts | 6/6 pass |
| src/domain/customerCableCatalog.test.ts | 7/7 pass |
| src/server/drumSchedulePdfRenderer.test.ts | 4/4 pass |
| src/services/drumSelectionService.test.ts | 7/7 pass |
| src/platform/v2DrumPlanPersistence.test.ts | 8/8 pass |
| src/domain/drumCompatibility.test.ts | 2/2 pass |
| src/domain/inquiryDrumSchedule.test.ts | 8/8 pass |
| src/platform/v2QuotationPersistence.test.ts | 6/6 pass |
| src/server/costingLineageDurability.test.ts | 1 pass, 1 FAIL: `SETTINGS_MISSING: No ACTIVE Costing Estimate Setting` (DEV DB fixture gap, unrelated to this audit) |
| src/server/increment12.pricing.test.ts | 21 cancelled, 0 pass: `before` hook fails because DEV lacks FAMILY/VOLTAGE/CONDUCTOR/INSULATION/STANDARD parameter masters (environment, not run result) |

No existing test covers `CustomerCableAssignment` / `CustomerDrumAssignment` persistence or `drumPolicy=ASSIGNED_ONLY` drum filtering; the audit test adds the first coverage (assignment repository, catalog filter). `loadActiveDrums` is not exported and needs a full inquiry/cutting-plan chain, so its customer gating is verified by static source assertions only (C4), not by execution.

## 4. Scenarios A-D

Command (all four): `node node_modules/tsx/dist/cli.mjs --test scripts/audit/customer-isolation/customerCableDrumScrap.audit.test.ts`

| Scenario | Result |
|---|---|
| A. Same cable, customers A and B, different drum requirements and scrap | Cable config differs per customer: works (PASS). Drum allow-list D1 for A, D2 for B: works. "Different drum per cable" and "different scrap" are not representable; A and B resolve to the identical scrap (0.02, source SCRAP_RULE) and a `customerId` supplied to `createCostingScrapRule` is silently dropped. |
| B. Update A's scrap -> B unchanged | Assignment config: B unchanged (PASS). Scrap: the only editable scrap is global; changing "A's" rule 0.02 -> 0.05 changed B's resolved scrap to 0.05. This is **leakage by design**, demonstrated, not a pass. |
| C. Change A's drum config -> B's drum schedule unchanged | Assignment rows: B unchanged after A revokes D1 / adds D3 / removes D3 (PASS). Drum Schedule/PDF is not driven by these rows (static evidence), so the claim "B's drum schedule unchanged" holds trivially. |
| D. Costing/quotation for both use each customer's settings | Portal catalog honours per-customer approved cables (PASS: A sees only CAB, B only CAB2). Costing, quotation, drum selection for staff, and PDF do not take customer settings; none can differ per customer. |

## 5. Answers

1. **Associate cables with individual customers?** Partly. `CustomerCableAssignment` + admin API exist and are isolated, but there is no admin UI (grep of src/components and src/services finds no caller of `catalog/cables`), zero real rows, and the allow-list is enforced only for customer-portal actors whose `catalogPolicy=ASSIGNED_ONLY` (default is OPEN).
2. **Own drum configuration per cable per customer?** No. Only a per-customer drum allow-list (customer x drum, allowed/preferred); no cable key, no drum attributes, ignored by staff selection and the Drum Schedule PDF.
3. **Independent scrap per customer?** No. Scrap is global/family/material-class/cable/BOM-line. Changing it for one customer necessarily changes all (Scenario B).
4. **Used in quotation and costing?** Cable/drum assignments are not consulted by costing or quotation. Scrap is read from global rules only. Customer-specific pricing (margin/markup) is the only customer-scoped input to commercial calculation and is outside this audit.
5. **Preserved through order and Drum Schedule workflows?** Not applicable/unverified: no customer config enters these workflows. The V2 drum plan, once confirmed, is a per-line record and the PDF uses live DrumMaster specs (not snapshotted). Orders were not traced end to end (not verified).
6. **Missing before production reliance:** customer-cable-scoped drum configuration model; customer scrap scope (or customer-cable override) plus resolution input and visible "source"; costing/quotation/drum-selection consumption of assignments for staff; persisted scrap rule id/rate/source on CostingLine for snapshotting; customer item code/reference field; consumption of `pinnedBomVersion`; admin UI and bulk tools; real data and drum Schedule snapshot of drum specs; execution-level tests for staff drum selection and costing.

## 6. Technical work to add to the roadmap

1. Customer-cable drum configuration: new `CustomerCableDrumConfig` (customer, cable, drum, max length, tolerance, notes); what/why: 2a/2c gap. Belongs to the companion customer-assignment plan (docs/superpowers/plans/2026-12-12-customer-assignment-ui.md), extending Task 1 (schema) and Task 4 (UI); that plan's A2 only adds drum `approved`/`technicalNotes`.
2. Enforce `drumPolicy`/`catalogPolicy` for staff on a customer's inquiry/quotation (not only `userType==='customer'`): why: 1d/2b leakage. Companion plan, Task 3 (policies API) plus drum plan repository change.
3. Customer scrap scope: add `CUSTOMER` / `CUSTOMER_CABLE` to `CostingScrapScopeType` or a `customerId` on `CostingScrapRule`; thread `customerId` into `CostingRequest` and `resolveScrapRate`; expose source "CUSTOMER_RULE/DEFAULT". Belongs to the costing configuration plan tasks (scrap rule governance); needs a business decision first.
4. Snapshot scrap on `CostingLine`/`CostingRun` (rule id, version, rate, source). Belongs to the costing lineage/durability work (existing costingLineageDurability area).
5. Customer item code / customer reference on `CustomerCableAssignment` (unique per customer). Companion plan Task 1 (additive field) and Task 4 (UI).
6. Consume or remove `pinnedBomVersion`/`technicalNotes` in costing/quotation BOM resolution. Costing plan.
7. Snapshot drum specs in the Drum Schedule PDF/confirmed plan. Drum plan workstream.
8. Promote the audit test to registered tests once items 1-3 land, replacing `CAPABILITY GAP` assertions by positive isolation tests; add a test that exercises `loadActiveDrums` for staff vs customer actors.
