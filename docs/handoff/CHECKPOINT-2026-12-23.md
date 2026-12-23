# Checkpoint, 23 December 2026

One branch that holds everything built and reviewed so far in Round 13, so work can go on in a new conversation from a single head.

- Branch: `wip/r13-checkpoint-20261223`. It starts from the head of `wip/r13-10b-sales-order-revisions` and merges three reviewed branches into it.
- Nothing is on `main` or `technical-office`. Nothing was force-pushed or deleted. Every database test ran on an isolated test database; no shared database was touched.
- The full test suite was run on this merged head on a fresh isolated database and compared with the start of the round; the result is in "Tests". The full click-through was not run on it; its last numbers are there too.

## Branch heads (stack, each contains the one before it)

| Step | Branch | Head |
|---|---|---|
| R13-0 | `wip/r13-00-review-fixes` | `da00708` |
| R13-1 and 2 | `wip/r13-01-02-overview-pilot-foundation` | `bbab67a` |
| R13-3 | `wip/r13-03-workflow-ownership` | `d378544` |
| R13-4 and 12 | `wip/r13-04-12-comments-dashboards` | `21ae222` |
| R13-5 | `wip/r13-05-urgent-technical-offer` | `0054063` |
| R13-6 and 11 | `wip/r13-06-11-inline-cutting-incoming` | `328330f` |
| R13-6L | `wip/r13-06l-late-rule` | `14326f4` |
| R13-7A | `wip/r13-07a-packing-drum-data` | `3857419` |
| R13-7B | `wip/r13-07b-lagging` | `8c2ef00` |
| R13-8A | `wip/r13-08a-container-engine` | `02f8702` |
| R13-8B | `wip/r13-08b-container-3d-arranging` | `1b1e321` |
| R13-9 | `wip/r13-09-cable-matching-import` | `76389da` |
| R13-10A | `wip/r13-10a-cable-versions` | `f6fe7c3` |
| R13-10B | `wip/r13-10b-sales-order-revisions` | `515ac5e` |
| Merged in here | `wip/r13-14c-access` | `a8fe9ae` |
| Merged in here | `wip/r13-14b-costing-in-quotation` (steps 14.4 and 14.5) | `703f48e` |
| Merged in here | `wip/r13-15-dashboards-look` | `f52fc20` |

Review: 10A (`f6fe7c3`) and 10B (`515ac5e`) passed review at these heads, and so did the three merged branches.

Open draft pull requests: #3 to #17 (#17 is this checkpoint) (one per step, stacked). Review comments are on #3.

## What is done, per step

- **R13-0 to R13-6L:** pricing guards and alarms, overview and pilot foundation, workflow ownership, comments and dashboards, urgent technical offer, inline cutting and incoming, the Late rule for every department. Each has a handoff file `docs/handoff/R13-0x.md` where one was written.
- **R13-7A and 7B:** packing choices, building wire packing, drum and container safety data, lagging.
- **R13-8A and 8B:** container study (calculated stacking, load units, PRELIMINARY and FINAL plans) and the 3D arranging with live checks and Undo.
- **R13-9:** cable matching and the import template with the approval queue. Handoff `R13-09.md`.
- **R13-10A:** cable versions and BOM versions. This round also made: the import rollback keeps the cable (inactive, version kept); scrap and governance edits of a used BOM write the next BOM version; a line pinned to an older cable version is costed with that version's family; a cable with only DRAFT BOM versions is listed in the migration issues; an edit of a used BOM is always based on the BOM in force, so a second edit keeps the first, and one reopened conflict makes one BOM version. Handoff `R13-10.md`.
- **R13-10B:** Sales Order revisions and the amendment approval. This round also made: one order per quotation family (group key and customer); no second order number on the customer-accept paths; a revised VIP offer updates its order directly; the Sales list uses the same region scope as the Sales dashboard; a Sales manager can take ownership and then approve; the document is approved again after an amendment. Handoff `R13-10.md`.
- **Merged in: access by role** (`R13-14c`), with its own tests.
- **Merged in: costing in the quotation, steps 14.4 and 14.5** (`R13-14b`): Costing opens the quotation already calculated, with both metals, the rates and each BOM's prices; a material with no price says it is counted as 0; Costing enters a missing price inside the quotation (one additive migration, `20261226150000_r13_price_typed_in_quotation`, rollback note in the file). Handoff `R13-14b.md`.
- **Merged in: new look of the Sales, Technical Office Manager and Engineer dashboards** (`R13-15`): looks and read-only counts only.

## What is left

- **R13-14, cable group upload:** step 14.1 (read the Excel right, the approver sees every field and BOM line), 14.2 (TDS PDFs in the same group, matched by file name, stored with who approved and when and the cable version), 14.3 (the approved TDS counts on the quotation; there is no branch for it yet, so it is not started) and 14.6 (drums sheet in the same Excel). None of 14.1, 14.2 and 14.6 is started. The branch for them is `wip/r13-14-cable-group-upload`, to start from this checkpoint. Steps 14.4 and 14.5 are done and passed review (`wip/r13-14b-costing-in-quotation` at `703f48e`).
- **R13-10B, not done:** region rules for revisions and Change owner are in the permissions package; the Approve button hidden on the screen for a superseded order (the server already refuses); the side effects of releasing a revised version on the internal path (partial line plan, several direct orders, the commitment); Planning's page showing the revision; foreign keys of the history tables as RESTRICT.
- **R13-10A, not done:** the import rollback still deletes the raw materials, drums and BOM lines the import created (only the cable is kept), and a kept inactive cable can have a BOM version with no lines; readers that still mix BOM versions in displays and suggestions; data of old lines read from the current cable; `cableVersionId` in the costing run snapshot; the costing lineage lists governed rows of every version; closing a current version without opening the next; the version author stored as a name.
- **R13-9, not done:** blank diameter and weight stored as 0 on the approval row (shown as "not given" is open); `matchedFrom` for a Cable Master line; the import queue reads only the newest 50 batches; the import tab for Admin.
- **Gate:** done on this head: the schema of a new database is identical to the schema of an upgraded one, and the full suite ran on a fresh isolated database against the same run of `deb26c1` (see "Tests"). Run both again on the final head before the production-readiness review, never by resetting a shared database.
- **Three old tests to bring up to date** (named in "Tests"), and the full click-through on this head.

## How to run the app and the tests

Read `docs/handoff/TESTING_GUIDE.md` first. In short, on an isolated database only:

1. Node 22, PostgreSQL 16, `npm ci`.
2. Make a new empty database for the run and point `DATABASE_URL` and `DATABASE_URL_UNPOOLED` at it. Apply every migration in `prisma/migrations` in order (`npx prisma migrate deploy`), then `npx prisma generate`.
3. `npx prisma db seed` and `npm run seed:test-accounts` (set the seed and test-account passwords in your shell, never in a file).
4. App: `npm run dev` (development) or `npm run build` then `npm start`.
5. One test file: `npx tsx --test <file>`; DOM tests need the jsdom tools described in the guide (`E2E_TOOLS`). The registered list is `scripts/registered-tests.txt`; `npm test` runs it.
6. Checks before a push: `npm run lint` (`tsc --noEmit`), `npm run check:secrets`, `npm run check:design`, then `npm run build` as a last separate commit.
7. Button test harness: `docs/handoff/e2e` (needs the e2e server on its own port and its own database; run one at a time).

## Known old failing tests

`npm run lint` shows 41 known type errors on this round's code (the baseline had 42; one was fixed). The list is in `docs/handoff/tsc-known-errors.txt`; compare by file and message, not by line number.

These test files already fail on the commit the round started from (`deb26c1`), with the same failing files. They are not caused by Round 13: `CostPreviewPanel.test.tsx`, `TechQuoteHelpers.test.tsx`, `TechQuotePageButtons.db.test.tsx`, `costSheetBomScrap.test.ts`, `costSheetFreightPolicy.test.ts`, `costSheetStaleness.test.ts`, `defaultDrumPlan.test.ts`, `costingV2CommercialPricing.test.ts`, `cableBomConflictGovernance.test.ts`, `cableBomPersistenceRemediation.test.ts`, `v2CostingRunPersistence.test.ts`, `approvedMasterDataImport.test.ts`, `cableCatalogAccess.db.test.ts`, `costSheetC1.db.test.ts`, `costSheetC1FollowUps.db.test.ts`, `costingPreview.db.test.ts`, `customerScopeGuard.test.ts`, `demoMode.test.ts`, `importCenter/routes.http.test.ts`, `inactiveCompanyAccess.routes.db.test.ts`, `increment10.costing.test.ts`, `increment11.commercial.test.ts`, `increment12.pricing.test.ts`, `increment13.phaseE.test.ts`, `increment14.costingWorkspace.test.ts`, `increment4.readiness.test.ts`, `increment5.governance.test.ts`, `lineCostingAccess.db.test.ts`, `salesPricingApproval.db.test.ts`, `salesTakeOwnership.db.test.ts`, `shippingCostMaster.e2e.test.ts`, `technicalOfficeManagerOverview.db.test.ts`.

Three of them fail on a different number of cases than at the start (`increment12.pricing`, `costingPreview.db`, `TechQuotePageButtons.db`): the first two already differ on the first step of the round (the zero-cost and zero-price rules changed what the old tests expect), and a clean isolated database may give fewer failures than a database that has been used for many test runs. Use a fresh isolated database for the final run.

## Tests

Full suite on this head (`f173159`; the commit after it changes this note only) against `deb26c1`: same computer, a new isolated database for each, the registered list and the test files that are not in it.

| | Test files | Files that fail |
|---|---|---|
| `deb26c1` | 635 (590 registered, 45 not registered) | 49 |
| This head | 745 (702 registered, 43 not registered) | 49 |

- 47 files fail on both. `CostPreview.dom.test.tsx` and `quotationFlowCostingDone.db.test.ts` failed at the start and pass now.
- The six test files of steps 14.4 and 14.5 ran and pass.
- Three files have a failure that `deb26c1` does not have. In each one the test is out of date; no fault was found in the application:
  - `WorkflowScreens.dom.test.tsx` (1 of 25, since step 14.4): its pretend server answers the cost preview with an empty object, and Costing now opens already calculated. Give it a real preview answer.
  - `increment13.bomScrap.test.ts` (its 8 tests pass, its cleanup fails; the same on `1ee43ee`): a scrap edit now writes a BOM version, and the cleanup deletes the cable first. Delete the test's BOM versions before the cable.
  - `TechQuotePageButtons.db.test.tsx` (2 of 8, 1 of 7 at the start; the same on `1ee43ee`): the container test expects 2600 mm drums, but with the full Drum Master of a fresh database the automatic choice is smaller and a 20 ft container fits. Give the test its own drum, and compare `Boolean(element)`: when it compares the page element itself and fails, it uses all the memory of the computer. The colour test is the old failure.
- Not covered on this computer: the Import Center tests that need a database named `energya_dev` or a workbook that is not in the repository, and 44 tests that skip themselves. The client ran with the `pg` driver adapter instead of the native engine, the same for both runs.
- Full click-through, last run on the 10B head `1ee43ee`: 991 of 991 checks. Not run on this head.

## The rules the work follows

- Implement on `wip/r13-*` branches only. Never push to `main` or `technical-office`. Never force-push or rewrite pushed history. Never merge pull requests.
- No shared or production database, and never reset one. Database tests run on isolated databases, one file at a time. Nothing is deleted in a shared database.
- Migrations are additive only, each with a rollback note in its file. Every rule is enforced on the server and has a positive and a negative test; every screen rule also has a button test and a click-through step.
- Costing always computes and records an alarm for what is missing; it never refuses for a missing price. Structural checks still refuse.
- The VIP flow and the customer screens stay as they are; the screens are in English.
- The repository is public: commit messages, pull request text and handoff files carry no access details, passwords, prices or customer names.
- Business rules live in `src/domain` or in a server service, not in a screen.
- Do not invent accounts, ratings or business values; ask the owner.
