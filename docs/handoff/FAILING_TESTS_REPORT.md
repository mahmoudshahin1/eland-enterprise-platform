# The 50 old failing tests: what they cover and why they fail

Status: finished (R0, 2026-12-18; groups 7 and 8 confirmed in R6, 2026-12-19). No test and no code was changed: every
proposed change below is **awaiting the user's approval**.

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
| 7 | Still failing after seed: armour value | increment10.costing tests 3, 5-9 | Costing engine gates (BOM conflict blocks costing, unpriced or expired price, PCS vs kg, EUR to USD, valid cable totals) | Since 319ed96 ("Fill Cable Master construction from the description") the cable's armour is filled as 'Unarmoured', while the ARMOUR master code for no armour is NONE; the value fails validateEngineeringParameters, so the BOM is never approved ("Gate 2 Failed: Cable has no approved BOM lines") | Side effect of 319ed96. Proposed: fixture fix, add armour: 'NONE' to Test 3's engineering mapping draft; and product fix: treat 'Unarmoured' as a synonym of NONE in validateEngineeringParameters (src/services/engineeringMapping.ts). **Awaiting the user's approval** |
| 8a | **Real regression** | increment5.governance "does not match structured configurator fields against unmapped official cables" | The configurator never matches an official cable that has no approved engineering mapping | Side effect of 319ed96: the CableMaster construction fill gives unmapped official cables the derived construction fields, so they now count as mapped and the search returns another code than CONFIGURATION_REQUIRED | Real regression. Proposed fix in evaluatePersistedCable (src/server/masterDataRepository.ts): ignore the derived construction fields for a cable without an approved mapping. **Awaiting the user's approval** |
| 8b | Stale expectation | importCenter/materialDrumUsage.schema "table is renamed ... indexes follow the new name" | MaterialDrumUsage table and index names | A fifth index, MaterialDrumUsage_importBatchId_sourceRowId_key, was added on purpose in 431462b (migration 20261214090000_import_center_promotion_provenance); the test still expects four | Stale test. Proposed: add the fifth index to the expected list. **Awaiting the user's approval** |
| 9 | Stale after an intended change | technicalOfficeVisibilityWhere "own scope = held by me, plus the unassigned pool (rc7)" | Which TO requests an engineer sees | Engineers now see only what they hold; the shared box Take flow replaced the "unassigned pool" scope | Stale test. Proposed: expect `{ assignedToUserId: 'e1' }`. **Awaiting the user's approval** |
| 10 | **Real bug** | requestCommentRepository "content is required and capped at 2000 characters" | A comment must not be empty and at most 2000 characters | `validateCommentContent('   ')` returns "   " instead of refusing: blank comments are accepted (the 2000 cap works). The trim was lost in c129162 | **Real bug.** Proposed: add `.trim()` in validateCommentContent (src/server/requestCommentRepository.ts:47); the existing test then passes unchanged. **Awaiting the user's approval** |

## How to reproduce
1. Fresh migrated DB, `npx tsx --test --test-concurrency=1 $(cat scripts/registered-tests.txt)` gives the 50 failures.
2. Same DB after `npx prisma db seed` (plus the official imports) leaves groups 4, 5, 7, 8a, 8b, 9, 10.

## Proposed next steps (each one is **awaiting the user's approval**; no test or code was changed)
- Group 10: add `.trim()` in validateCommentContent (one-line code fix; the existing test then passes).
- Group 8a: in evaluatePersistedCable, ignore the derived construction fields for cables without an approved mapping.
- Group 7: add armour 'NONE' to the engineering mapping draft of increment10.costing Test 3, and 'Unarmoured' accepted as a synonym of NONE in
  validateEngineeringParameters.
- Group 8b: expect the fifth MaterialDrumUsage index (MaterialDrumUsage_importBatchId_sourceRowId_key).
- Group 9: expect `{ assignedToUserId: 'e1' }`.
- Groups 1-3 and 6: run the DB-backed suites on a seeded database (below), so they stop showing as failures.
- Groups 4 and 5: run on an `energya_dev` database with the C2 workbook in `data/c2-source/`.

## How to run the DB tests and the e2e button test
On a machine with PostgreSQL and the Prisma engines (they cannot be downloaded in the build sandboxes). Keep the
database URL and the test password in an env file outside git.
```
service postgresql start
createdb eland_test                                  # or: psql -c 'create database eland_test'
export DATABASE_URL=postgresql://<user>:<password>@localhost:5432/eland_test DATABASE_URL_UNPOOLED=$DATABASE_URL
npx prisma migrate deploy
npx prisma db seed
npm run import:masters                               # the official master workbooks (scripts/importAllMasters.ts)
export TEST_ACCOUNTS_PASSWORD=<the sample accounts' password>
SEED_QUOTATION_FLOW_ACCOUNTS=1 npx tsx scripts/seedQuotationFlowAccounts.ts
npx tsx --test --test-concurrency=1 $(cat scripts/registered-tests.txt)
```
The jsdom click tests (`*.dom.test.tsx`) need jsdom in `E2E_TOOLS` (default `/home/user/e2e-tools/node_modules`).
The e2e button test (every role, the real buttons) is in `docs/handoff/e2e/`: start the server on that database
(`server.sh`), then `bash fresh.sh`; its README lists the steps, the environment and the paths to change.
