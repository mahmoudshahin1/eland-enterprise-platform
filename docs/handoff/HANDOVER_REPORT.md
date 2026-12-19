# Handover report: round 12, Energya Quotation (Eland Enterprise Platform)

- Repository: `mahmoudshahin1/eland-enterprise-platform`, branch **`technical-office`**
- Final commit: `<FINAL_SHA>`
- How to install, run and test: **`docs/handoff/TESTING_GUIDE.md`**. Environment variables: **`.env.example`**.
  Test accounts: `docs/handoff/TEST_ACCOUNTS.md`. Manifest: `npm run manifest` writes `MANIFEST.md` at
  the repository root (another file: `npm run manifest -- <file>`; TESTING_GUIDE section 8.6).

## Summary
Round 12 delivered the user's decisions D1-D5 and the follow-ups on top of the tested base 77504ee:
- **D2** pricing approval on Sales quotations: nobody approves the pricing of a quotation they own or priced; a Sales
  manager approves.
- **D3** Eland (VIP) customers follow "Where your request is" by department; no e-mail or notification to the customer
  when an engineer is assigned.
- **D4** market prices (CBE exchange rates, Westmetall LME) fetched as drafts, daily and on "Refresh from market".
- **D5** redesigns: one Sales quotation page, TO manager Dashboard and Incoming, cost preview before Costing done,
  one home page per user.
- **C1** costing aligned with OneFlow (the user's five decisions), freight on top at cost, drum standard length and
  scrap choices.
- **B1** Sales list filters and Take ownership; **B2** customer reply recorded by Sales for offline customers, Close
  as lost, Add from catalog; **T1** the old failing tests fixed and one seed for every test account; **F1** test
  preparation for the user's machine (this report, the testing guide, `.env.example`, a portable e2e harness) and
  small follow-ups.

**How it was built.** Every block was built by **Opus 5.5 (Claude)** and reviewed by a **separate Opus 5.5 reviewer**
(a different instance, at higher effort) until it approved; findings were fixed by the builder and reviewed again.
**Sonnet was not available in this environment, so Opus did both the building and the fixing**, with a separate Opus
instance reviewing. Sonnet was not used for any block. Some r1 and r4 commits were restored from an earlier session's
backup bundle, then finished and reviewed in this session.

## Blocks in merge order
`git log --first-parent technical-office` (oldest first):

| # | Block | Merge commit | Title |
|---|---|---|---|
| 1 | r4 | 5bbdaa9 | Costing preview before Costing done |
| 2 | r3 | 6f66004 | TO manager Dashboard and Incoming pages |
| 3 | r1 | 25fdf82 | Sales pricing approval rule (D2) and Eland request stage (D3) |
| 4 | r2 | 26795e1 | One Sales quotation page and pricing-approval follow-ups |
| 5 | C1 | c14b0cf | Costing aligned with OneFlow and D4 market prices |
| 6 | R5 | cce5833 | One home page per user |
| 7 | R6 | 377e736 | Release finishing (e2e steps, docs, freight text, on-prem worker) |
| 8 | dist | 7239939 | Rebuild dist for round 12 |
| 9 | B1 | c0477a1 | Sales list filters and Take ownership |
| 10 | T1 | bc78f80 | Old failing tests fixed and one seed for all test accounts |
| 11 | B2 | 52e15cf | Customer reply on behalf, close as lost, add from catalog |
| 12 | F1 | `<F1 merge>` | Test preparation and follow-ups (this block) |

### 1. r4: cost preview before Costing done (5bbdaa9)
- What changed: in the Costing box, "Run preview" runs the Costing done checks and the V2 costing as a dry run and
  shows each cable's cost, the total, the rates used, what would stop Costing done and the warnings; nothing is saved.
  Costing done mirrors the server.
- Main files: `src/server/costingPreviewService.ts`, `src/server/quotationFlowCostingDone.ts`,
  `src/server/costingOrchestrationService.ts`, `src/components/quotation-flow/` (cost preview), `src/domain/costing/`
  (19 files, +1702 / -52).
- Migrations: none.
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer.

### 2. r3: TO manager Dashboard and Incoming (6f66004)
- What changed: Dashboard (cards that open filtered lists, Export vs Local, engineers' load and output, week/month,
  Today, follow-up pages) and Incoming (filters; Take, Assign, Delegate, Open); menu, landing and old-link redirects.
- Main files: `src/server/technicalOfficeManagerOverviewService.ts`, `technicalOfficeFollowUpService.ts`,
  `technicalOfficeAssignService.ts`, `src/components/quotation-flow/` (17 files), `src/components/dashboard/`.
  The whole block: 50 files, +3885 / -1082.
- Migrations: none.
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer.

### 3. r1: D2 pricing approval and D3 Eland request stage (25fdf82)
- What changed: D2 on every approve path (V2 approve, approve-commercial, legacy price/approve), Issue and approval
  under a row lock, no re-price after approval; Eland keeps its own approval. D3: "Where your request is" (Received,
  Technical review, Costing, Preparing your offer, Offer sent) from server data; engineer assignment notifies engineers
  only.
- Main files: `src/server/salesPricingApproval.ts`, `src/domain/salesPricingApproval.ts`,
  `src/server/v2QuotationRepository.ts`, `src/server/customerRequestStageService.ts`, `src/components/customer/`
  (32 files, +2455 / -197).
- Migrations: none. Some commits were restored from the earlier session's backup and finished here.
- Built by: Opus 5.5 (Claude). Reviewed by: a separate Opus 5.5 reviewer, approved after 4 rounds.

### 4. r2: one Sales quotation page (26795e1)
- What changed: one page per Sales quotation with a header (where it is now, facts, one next step) and the tabs
  Details, Lines, Technical Office & Costing, Offer, Drums & cutting, Versions, Workflow kept in the address; old links
  open it; a Sales representative never gets a line costing.
- Main files: `src/components/sales-quotation/`, `src/domain/salesQuotationPage.ts`,
  `src/server/commercialPricingRoutes.ts`, `src/server/legacyQuotationPriceErrors.ts` (37 files, +2906 / -598).
- Migrations: none.
- Built by: Opus 5.5 (Claude). Reviewed by: a separate Opus 5.5 reviewer, approved after 3 rounds.

### 5. C1: costing aligned with OneFlow, and D4 market prices (c14b0cf)
- What changed: sales price base = (materials + drums) × (1 + MOH + Fin + G&A) for CostSheet runs; a BOM line not in
  kg blocks Costing done; OneFlow material prices imported as DRAFT raw material prices; no conversion cost; approval
  as D2; freight the costing included goes on top at cost; drum standard production length and "Scrap from drums";
  scrap rule per BOM line; the CBE buy rate; staleness warnings. D4: CBE and Westmetall fetch, daily job, Refresh from
  market, drafts only. Eland screens show "Included in cable prices" where freight is already in the prices.
- Main files: `src/domain/costing/`, `src/server/costing/`, `src/server/market/`, `src/domain/market/`,
  `src/components/market/`, `scripts/costing/`, `src/server/jobs/` (103 files, +8568 / -319).
- Migrations: `20261219120000_c1_exchange_rate_buy_side`, `20261219130000_c1_drum_standard_length` (additive,
  nullable).
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer.

### 6. R5: one home page per user (cce5833)
- What changed: `/internal` puts each role's own work first; the old dashboards redirect; per-role landing kept.
- Main files: `src/components/home/`, `src/components/internal/`, `src/components/dashboard/`,
  `src/server/salesWorkbenchDetail.ts`, `src/server/lineCostingAccess.ts` (58 files, +2130 / -364).
- Migrations: none.
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer.

### 7. R6: release finishing (377e736)
- What changed: e2e steps for R4, C1, D4, D3, R2; "Incl. freight at cost" per Sales offer line, recorded at Price
  time; an issued Eland offer keeps its stored freight row; the on-prem stack gained a `worker` service; docs.
- Main files: `src/server/v2QuotationFreightAtCost.ts`, `src/server/v2QuotationRepository.ts`,
  `src/server/v2QuotationPdfService.ts`, `deploy/`, `docs/handoff/` (60 files, +1622 / -127).
- Migrations: `20261219140000_r6_pricing_snapshot_freight_at_cost` (additive, nullable).
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer.

### 8. dist: rebuild for round 12 (7239939)
- What changed: `npm run build` output (`dist/`, tracked) for the merged state; no source change (84 files).
- Migrations: none.

### 9. B1: Sales list filters and Take ownership (c0477a1)
- What changed: Sales list filters (Created from / to in Cairo days, customer, Sales owner, transaction type, Has
  attachments, rows per page) kept in the address; Take for a Sales representative on an unowned quotation of their
  own region; the region's Sales manager is told.
- Main files: `src/server/salesTakeOwnershipService.ts`, `src/domain/salesTakeOwnership.ts`,
  `src/server/quotationSalesOwnerRepository.ts`, `src/components/quotation-flow/` (34 files, +2361 / -449).
- Migrations: none.
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer.

### 10. T1: old failing tests and one seed for every test account (bc78f80)
- What changed: the user-approved fixes for the 50 old failures (blank comments refused, derived values ignored in
  cable authority, "Unarmoured" read as ARMOUR NONE, two stale expectations); `npm run seed:test-accounts` (one seed
  for every account) and `npm run test:full`, with the test-database guards.
- Main files: `scripts/seedAllTestAccounts.ts`, `scripts/runFullTests.mjs`, `scripts/lib/testDatabaseGuard.mjs`,
  `src/server/requestCommentRepository.ts`, `src/server/masterDataRepository.ts`, `src/services/engineeringMapping.ts`
  (30 files, +1159 / -199).
- Migrations: none.
- Built by: Opus 5.5 (Claude). Reviewed by: a separate Opus 5.5 reviewer, approved after 3 rounds.

### 11. B2: customer reply on behalf, close as lost, add from catalog (52e15cf)
- What changed: for a customer with no portal user, Sales records the customer's reply (Accepted with PO and date,
  Rejected, Clarification) on the customer's behalf, with an optional file; the PO goes onto the draft Sales Order;
  Close as lost; New Quotation adds cables from the catalog before saving (Type (armour) filter).
- Main files: `src/server/customerReplyOnBehalfService.ts`, `src/domain/customerDecisionOnBehalf.ts`,
  `src/components/sales-quotation/`, `src/components/inquiry-quotation/new-quotation/`, `src/server/rfqIntakeRoutes.ts`
  (32 files, +2653 / -62).
- Migrations: none.
- Built by: Opus 5.5 (Claude). Reviewed by: a separate Opus 5.5 reviewer, approved after 3 rounds.

### 12. F1: test preparation and follow-ups (this block, `<F1 merge>`)
- What changed:
  - New Quotation: a non-blocking warning when two chosen lines use the same cable (the server accepts duplicates);
    a jsdom test that an unticked catalog cable added again comes back once.
  - Sales quotation Offer: one line saying why there is no "Record customer reply" (customer on the portal, or not
    linked to a customer record).
  - Times on the Sales list, the Sales quotation page, the flow tracker, the Workflow panel, the quotation chat and
    the Activity list in Cairo time (`src/domain/cairoDateTime.ts`). The tracker, Workflow panel, chat and Activity
    are shared, so the Technical Office and Costing pages show their times in Cairo time too (internal pages only; the
    Eland VIP customer pages are not changed).
  - The e2e harness runs only against the server it started: `server.sh` and `cleanInstall.sh` refuse when anything
    already answers on the port (for example `npm run dev`) and fail unless their server stays up and answers;
    `fresh.sh`, `run.mjs` and the ad-hoc helpers refuse without that server, or when it was started on another
    address than their `E2E_BASE` (`server.base`; export the same `E2E_PORT`); `stop.sh` stops it.
    `E2E_ENV_FILE` / `E2E_PW_FILE` are refused inside the repository unless under `E2E_WORK` (default `.e2e-work/`).
  - The jsdom click tests look for jsdom in `<repo>/.e2e-work/tools/node_modules` by default
    (`src/testSupport/jsdomTools.ts`; `E2E_TOOLS` / `JSDOM_PATH` still override it).
  - The e2e button harness made portable (`docs/handoff/e2e/env.sh`, `e2eEnv.mjs`, `checkDb.mjs`; no machine paths;
    refuses any database whose name does not end in `_e2e`).
  - `.env.example` at the root; `.gitignore` covers `.env*` and `.e2e-work/`.
  - `docs/handoff/TESTING_GUIDE.md`, this report, `scripts/writeManifest.mjs` (`npm run manifest`),
    `scripts/compareTscErrors.mjs` with `docs/handoff/tsc-known-errors.txt`.
- Migrations: none. No change to the Eland (VIP) customer pages.
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer after `<n>` rounds.

## Migration status
Three migrations were added in round 12, all additive (one nullable column each):
`20261219120000_c1_exchange_rate_buy_side`, `20261219130000_c1_drum_standard_length`,
`20261219140000_r6_pricing_snapshot_freight_at_cost`. The repository has 121 migrations. They were **not applied to
any database in the build environment** (no Prisma engine there). On your machine: `npx prisma migrate deploy`, then
`npx prisma generate`, then `npx prisma migrate status` (TESTING_GUIDE section 5).

## Test results

### Verified in the cloud build environment
- Typecheck: **45 errors, none new** against the round baseline (before F1). After F1: **39 errors, none new** (F1
  removed the 6 errors caused by machine-specific paths in the e2e scripts); the list is
  `docs/handoff/tsc-known-errors.txt`.
- Non-DB tests (pure and jsdom): the changed-tests run of the round: **590 / 590 pass**. The latest Sales and customer
  set (after B2): **177 pass, 0 fail, 3 cancelled** (the 3 need a database).
- The earlier full registered run without a database: **4098 tests, 3264 pass, 12 fail, 784 cancelled**; every
  failure and every cancellation needs a database.
- `npm run build`: **passed at 7239939**.
- F1: `<F1 test results>`
- Final build: `<build result>`

### Must be run on Ehab's machine
- `npm run test:full` on a local PostgreSQL test database (migrations, seed, official masters, every test account,
  then the registered suite).
- `npx prisma migrate deploy` and `npx prisma migrate status` (the three new migrations).
- `npm run seed:test-accounts`.
- The e2e button harness for every role (`docs/handoff/e2e/fresh.sh`).
- Manual checks in the browser per role (TESTING_GUIDE section 10).
- The first live "Refresh from market" (CBE and Westmetall were blocked in every build environment).
- All of the above again on the **final commit**: the first run on Ehab's machine (below) was on 7239939, before T1,
  B1, B2 and F1.

### Results from the first test run on Ehab's machine (commit 7239939, before T1/B1/B2/F1)
A Claude Code test session ran on Ehab's machine on commit **7239939** (the dist rebuild, before the blocks T1, B1, B2
and F1), with PostgreSQL 16, Node 22 and npm 10.9. These are its numbers and findings, as it reported them; they are
not a run of the final commit.
- Migrations: **121 applied**. Standard seed: ok. **21 flow accounts** seeded.
- DB suite: **4266 of 4467 tests pass, 65 fail, 93 cancelled, 43 skipped**.
- e2e button harness: **226 of 238 checks pass**.

| # | Finding | Status |
|---|---|---|
| 1 | `npm run import:masters` fails on a fresh database with Prisma P2002 (unique `ImportRecordLink` (`batchId`, `entityType`, `sourceKey`)) in the BOM import: 0 BOM lines, and the Drums step never runs. Cause: in `src/server/masterDataRepository.ts` (`persistImportTransaction`, BOM branch, around line 1636) the `findMany` and `createImportRecordLink` loop sit inside the 500-row chunk loop instead of after it. The session named commit e0dc93e as the origin; that id is not in this repository's history (`git log -S importedBomLines` points to 48aac04). Many failures follow from it: `cableBomConflictGovernance` (0 vs 81), the increment 4/5/11/12 tests, costing-run foreign-key errors, `TechQuotePageButtons` time-outs, and (as the session linked them) the e2e steps `costingPreview` and `costingScrap` | **Not fixed, waiting for Ehab's decision.** Documented now as a warning (TESTING_GUIDE section 6, step 2; section 8.3 says how to run `test:full` meanwhile) |
| 2 | About 35 DB tests get 401: the seed creates `admin@energya.com` only when `ADMIN_SEED_PASSWORD` is set, and that was not documented | **Documented now** (TESTING_GUIDE section 6, step 1, section 8.3 and the variable table; `.env.example`). No code change |
| 3 | `SETTINGS_MISSING` (no ACTIVE Costing Estimate Setting): only `scripts/importCostSheetMasters.ts --apply` creates it, and that was not documented | **Documented now** (TESTING_GUIDE section 6, step 3: dry run, `--apply`, inputs, what it writes, no guard of its own). No code change |
| 4 | 9 e2e checks and `WorkflowButton.db.test.tsx` wait for `data-testid="sales-path-detail"`, removed in 98527b4 (r2, one Sales page); those scripts are stale, so the full Sales-to-Issue path was not really exercised | **Not fixed, waiting for Ehab's decision.** Documented now (TESTING_GUIDE section 8.4, e2e README: the steps and files) |
| 5 | Eland D3 e2e (`elandStageTrack`): the request list showed 0 requests | **Cause found (X3): test order, not the app.** `resetFlow.mts` removes every quotation, the Sales steps before it use the Standard and Offline test customers, and `r2Customer`, the only step that makes an Eland request, ran after it (not in the 7239939 order at all). `fresh.sh` now runs it after `r2Customer` and `r2VipInternal`; `scripts/e2eStepOrder.test.ts` guards the order; the step notes the HTTP status and the requests it read. No app change |
| 6 | Setup gaps: the e2e scripts refuse other database names than `eland_e2e`; `fresh.sh` does not run `seedRoleAccounts.mts` / `seedContainers.mts`; 198 `registry.npmmirror.com` URLs in the lockfile; jsdom installed by hand; hard-coded `/home/user` paths needed symlinks | **Documented now / done in F1**: the e2e guard accepts any name ending in `_e2e` (TESTING_GUIDE sections 4 and 8.4); the one-time e2e preparation and `cleanInstall.sh` are described (section 8.4, README); the registry note and command (section 2); jsdom into `.e2e-work/tools`, found by default (section 2); F1 removed the machine paths, no symlink is needed. The lockfile itself is unchanged |

## Outstanding issues
- **Not fixed, waiting for Ehab's decision (found by the first run on Ehab's machine, finding 1)**: `npm run
  import:masters` fails at the BOM import on a fresh database (Prisma P2002 on `ImportRecordLink`; the link loop is
  inside the 500-row chunk loop in `src/server/masterDataRepository.ts`); no BOM lines, the Drums step never runs,
  and `npm run test:full` stops at its step 3. Many costing and BOM tests fail as a result.
- **Updated in round 12 (X2), to be confirmed by a run on Ehab's machine (finding 4)**: the Sales e2e checks
  (`salesSendTO`, `salesBack`, `salesVersions`, `r2SalesManager`, `salesOfferHeader`, `r2ManagerApprovePricing`, the
  Sales offer of `fullPathApproved` and `fullPathNewCable`) and the Sales cases of `WorkflowButton.db.test.tsx` now
  drive the one Sales quotation page up to Issue (TESTING_GUIDE section 8.4).
- **Product bug, fix waits for Ehab's decision; two checks expected to fail until then**: after Copy to new version
  on the Sales quotation page no notice confirms the copy. `SalesQuotationPage` is mounted with `key={inquiryId}`
  (`src/components/internal/SalesQuotationsView.tsx`), so opening the new version mounts it again and the notice the
  copy sets ("V<n> created. It is with you as a draft.", `CommercialInquiryDetail.tsx` `handleCreateRevision`) is
  lost. The e2e check SM10b ("A notice confirms the copy") and the DB click test "a notice on the page confirms the
  copy" (`WorkflowButton.db.test.tsx`) assert it and stay red, not skipped, until the product decides.
- **Finding 5, cause found (X3), to be confirmed on Ehab's machine**: in the e2e step `elandStageTrack` the Eland
  request list showed 0 requests because no step had made an Eland request before it (test order). `fresh.sh` now
  runs it after `r2Customer`; a run of `fresh.sh` confirms it.
- **Pre-existing, not fixed in this round, needs the user's decision**: a customer's
  `GET /api/commercial/quotations/:id` returns the raw `pricingSnapshot` of each line, including cost, margin and
  `freightAtCost` (`src/server/commercialRoutes.ts` ~1161-1194, `src/server/commercialRepository.ts` ~2716-2725).
- The DB-backed tests, the server, the migrations, the seeds and the e2e harness were written and typechecked but not
  run in the build environment (Prisma engine download host blocked).
- Conductor-type filter not built (no such field on the Cable Master).
- `src/components/internalScreenBytePreservation.test.tsx` fails on the base commit too and is not registered.
- e2e check VIP9 (`r2VipInternal`) expects a customer notification on engineer assignment, which D3 removed; if it
  fails for that reason the check is out of date.
- Import Center tests run only on a database named `energya_dev`; one Import Center test needs a workbook that is not
  in the repository.

## Steps for Ehab in Claude Code (paste into Claude Code on your PC)
1. Clone the repository (or unzip the delivered zip) and open a terminal in it:
   `git clone https://github.com/mahmoudshahin1/eland-enterprise-platform.git && cd eland-enterprise-platform`
2. `git checkout technical-office` and `git log -1` (expect `<FINAL_SHA>`).
3. Check the software: `node -v` (22.x), `npm -v`, `psql --version` (16), `git --version`
   (TESTING_GUIDE section 1).
4. `npm ci` (if `registry.npmmirror.com` is slow or blocked:
   `npm ci --registry=https://registry.npmjs.org/ --replace-registry-host=registry.npmmirror.com`).
5. Install jsdom: `npm i --prefix .e2e-work/tools jsdom@31.3.0` (no variable needed; TESTING_GUIDE section 2).
6. Copy `.env.example` to `.env` and fill the placeholders for the **local development database** only; never commit
   `.env` (section 3).
7. Create the local databases `energya_dev` and `eland_e2e` and their user with `psql`, typing the password at the
   prompt (section 4).
8. Set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` (same value, `energya_dev`) in the shell, then
   `npx prisma migrate deploy`, `npx prisma generate`, `npx prisma migrate status` (section 5).
9. Set `TEST_ACCOUNTS_PASSWORD` and `ADMIN_SEED_PASSWORD` in the shell at hidden prompts (never in a file), then
   `npx prisma db seed`, `npm run import:masters` (known BOM import bug on a fresh database: read the warning in
   section 6), `npx tsx scripts/importCostSheetMasters.ts` (dry run) and the same with `--apply`, then
   `npm run seed:test-accounts` (section 6). The order of a first full setup is the checklist at the top of the
   guide.
10. Typecheck: `npx tsc --noEmit -p . > tsc-now.txt` then `node scripts/compareTscErrors.mjs tsc-now.txt`; expect
    "No new errors" (section 8.1).
11. `npm run test:full` on `energya_dev`, with `ADMIN_SEED_PASSWORD` still set, and keep the log (section 8.3; until
    the import bug is fixed, run it with `TEST_FULL_SKIP_PREPARE=1` on the database prepared in step 9).
12. Switch `DATABASE_URL` / `DATABASE_URL_UNPOOLED` to `eland_e2e`, prepare it, start `docs/handoff/e2e/server.sh` and
    run `docs/handoff/e2e/fresh.sh` in Git Bash or WSL; keep `.e2e-work/logs/last-report.json` (section 8.4).
13. `npm run build` (section 8.5).
14. Start the app with `npm run dev` on `energya_dev`, open http://localhost:3847 and follow section 10 for each
    role.
15. Report back: the outputs of steps 10-13 (pass/fail counts and every failing file or check), anything from
    step 14 that differs from the expected result, and `npm run manifest -- MANIFEST.md --build "<result of step 13>"`.

This project is not declared fully tested or production-ready until the database tests and the role-based button tests have been run and passed on a real database.
