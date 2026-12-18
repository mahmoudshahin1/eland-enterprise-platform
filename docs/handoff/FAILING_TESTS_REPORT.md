# The 50 old failing tests: what they cover and why they fail (DRAFT)

Status: draft from the R0 investigation on 2026-12-18. The next agent confirms the two "check" items and finishes it.

## Facts
- Full registered suite (scripts/registered-tests.txt) on `technical-office` 77504ee: 4000 tests, 3743 pass, **50 fail**, in 37 files.
- The **same 50 fail on the older base 5f94d3a**, so none of them comes from the Technical Office / Costing work of Dec 16-18.
- The suite was run on an empty, migrated test database (no company data, no seed). When R0 ran `npx prisma db seed`, the official data imports and the demo accounts, the failing list fell from 37 failing groups to 10.

## Groups

| # | Group | Files (tests) | What the tests check | Why they fail | Verdict |
|---|---|---|---|---|---|
| 1 | Official company data not loaded | cableBomConflictGovernance (8), cableBomPersistenceRemediation (1), approvedMasterDataImport (1), cableAuthority.persistence (1), increment4.readiness (5), increment5.governance (3) | That the official Cable List (432 cables), Cable BOM lines (>= 4822) and the 81 BOM conflict groups are kept in Postgres, and that cable search finds an approved cable as EXISTING_CABLE | They count rows of the real company data; the test DB is empty (got 0 instead of 81, 2 instead of 432) | Environment, not a bug. Pass on a DB with the official imports |
| 2 | Parameter masters not seeded | increment6, 7, 8, 9, 10, 11, 12, 13.fx, 13.phaseE, 13.phaseD, 14.costingWorkspace | Engineering mapping and TO approval, batch approval, BOM governance, raw-material price gates, costing engine, commercial inquiry, pricing, FX costing | Fixtures use LV / 600/1000V / Copper, which must exist in the active FAMILY / VOLTAGE / CONDUCTOR parameter masters that only the seed creates | Environment. Most pass after `prisma db seed` |
| 3 | Demo accounts missing | customerServiceCase, iccIncotermMasterLoad, increment12b1.hardening, increment12b1.identity, increment12b2.customerMaster, increment12b2_1.securityHardening, v2InquiryConfigurationPersistence | Login, roles and RBAC, customer scope and session revocation, ICC Incoterms load, V2 inquiry API and IDOR | Their setup logs in with seeded demo accounts: "Invalid email or password credentials" (401) | Environment. Pass after seed |
| 4 | Guarded to one database name | importCenter: batchService.detection.http, promotion.crossChunk.persistence, promotion.persistence, rbac | Import Center upload detection, promotion dry run and rollback, RBAC seed path | They refuse on purpose to run unless the DB is named `energya_dev` | By design. Run them on an `energya_dev` DB |
| 5 | Data file not in the repo | importCenter/routes.http (1) | Upload without CREATE permission is 403, view still allowed | Needs data/c2-source/Energya_C2_Data_1_Cables_Drums.xlsx, which is not committed | Environment |
| 6 | Data-dependent flows | costingLineageDurability (2), decision5Issue (1), shippingCostMaster.e2e (1), t6AndT11BatchChecks (1), v2CuttingLengthPersistence (1) | Costing lineage, sign-off before issue, shipping cost freeze, TO notification for a new V2 config, cutting-length persistence | Depend on seeded masters (drum plan validation, V2 snapshot status) | Environment. Passed after seed in R0's run |
| 7 | Still failing after seed: fixture vs master | increment10.costing tests 3, 5-9 | Costing engine gates (BOM conflict blocks costing, unpriced or expired price, PCS vs kg, EUR to USD, valid cable totals) | Fixture cable uses armour "Unarmoured", not in the seeded ARMOUR master, so its BOM is never approved ("Gate 2 Failed: Cable has no approved BOM lines") | Stale fixture (likely). Fix the fixture value, not the engine |
| 8 | Still failing after seed: check | increment5.governance "does not match structured configurator fields against unmapped official cables"; importCenter/materialDrumUsage.schema "table is renamed ... indexes follow the new name" | Configurator never matches an unmapped official cable; MaterialDrumUsage table and index names | Returns a different code than CONFIGURATION_REQUIRED; index list differs from the expected four | **Check**: decide stale expectation or real regression |
| 9 | Stale after an intended change | technicalOfficeVisibilityWhere "own scope = held by me, plus the unassigned pool (rc7)" | Which TO requests an engineer sees | Engineers now see only what they hold (`{assignedToUserId}`); the shared box Take flow replaced the "unassigned pool" scope | Stale test. Update the expectation |
| 10 | **Real bug** | requestCommentRepository "content is required and capped at 2000 characters" | A comment must not be empty and at most 2000 characters | `validateCommentContent('   ')` returns "   " instead of refusing: blank comments are accepted (the 2000 cap works) | **Real bug.** Trim before the empty check |

## How to reproduce
1. Fresh migrated DB, `npx tsx --test --test-concurrency=1 $(cat scripts/registered-tests.txt)` gives the 50 failures.
2. Same DB after `npx prisma db seed` (plus the official imports) leaves groups 4, 5, 7, 8, 9, 10.

## Recommended next steps (each needs the user's yes before changing tests)
- Fix group 10 (one-line code fix plus the existing test).
- Update group 9 expectation and group 7 fixture.
- Decide group 8 after a short look.
- Add a `test:full` note or script that seeds before the DB-backed suites, so groups 1-3 and 6 stop showing as failures.
