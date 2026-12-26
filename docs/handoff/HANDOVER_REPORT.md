# Handover report: round 12, Energya Quotation (Eland Enterprise Platform)

- Repository: `mahmoudshahin1/eland-enterprise-platform`, branch **`technical-office`**
- Final commit: the commit named in `MANIFEST.md` (the latest commit of `technical-office`; the code and `dist` are at f1cb065, the docs commit after it only fills these values)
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
- **X1, X2, X3**: the three fixes Ehab approved after the first test run on his machine (commit 7239939):
  **X1** `npm run import:masters` no longer stops at the BOM step on a fresh database; **X2** the stale Sales e2e
  checks and the Sales cases of `WorkflowButton.db.test.tsx` drive the one Sales quotation page up to Issue;
  **X3** the empty Eland (VIP) request list in the e2e run was the test order, not the app.

**How it was built.** Every block was built by **Opus 5.5 (Claude)** and reviewed by a **separate Opus 5.5 reviewer**
(a different instance, at higher effort) until it approved; findings were fixed by the builder and reviewed again.
**Sonnet was not available in this environment, so Opus did both the building and the fixing**, with a separate Opus
instance reviewing. Sonnet was not used for any block. Some r1 and r4 commits were restored from an earlier session's
backup bundle, then finished and reviewed in this session.

**X1, X2, X3 and the final documents (D1), as they were actually run:** each was planned by the coordinating
**Opus 5.5** thread (in its brief to the builder), built by **Opus 5.5**, and reviewed by a **separate Opus 5.5
reviewer**; findings were fixed by the builder and reviewed again. X1 was approved in review round 2 (plus a
re-check of its two small test-cleanup fixes), X2 in round 3, X3 in round 1; F1 in round 3. **Sonnet was not
available and was not used** for any of them.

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
| 12 | F1 | 7e85c3a | Test preparation and follow-ups |
| 13 | X1 | 7e85c3a | `import:masters` no longer stops at the BOM step (b0a9777, 965909e, 0defd7e) |
| 14 | X3 | 7e85c3a | Eland D3 e2e: the empty request list was the test order (59c797a) |
| 15 | X2 | 7e85c3a | e2e Sales checks drive the one Sales quotation page up to Issue (943c4a9, 4758eee, bf90326) |
| 16 | D1 | 7e85c3a | Final docs: test-run findings, accounts and test-count reconciliation (e57adec, e684725) |

F1, X1, X3, X2 and D1 reach `technical-office` together in one final merge (7e85c3a), in that order.

After that, on the local branch `round12-local` only (not pushed; Ehab ordered local only), each one approved by the separate Opus reviewer:

| # | Block | Local merge commit | Title |
|---|---|---|---|
| 17 | S1 | 2a37596 | Password cleanup: passwords from environment variables only, random test passwords, `npm run check:secrets` |
| 18 | P4 | f1baafd | Second guard: a customer without exactly one company gets 403 on every customer path |
| 19 | P1/P2 | 25a7746 | Copy to new version notice with the real version number; Workflow facts on the Sales page |
| 20 | P3 | 9881531 | BOM rows (kg per km) for the e2e cables, e2e database only |
| 21 | X1b | d8ecf25 | Re-run import links are per-batch provenance (docs and DB test only) |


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

### 12. F1: test preparation and follow-ups (7e85c3a)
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
- Built by: Opus 5.5 (Claude). Approved by the separate Opus 5.5 reviewer after 3 rounds.

### 13. X1: `import:masters` no longer stops at the BOM step (b0a9777, 965909e, 0defd7e; 7e85c3a)
- The bug (finding 1 of the first run on Ehab's machine): on a fresh database `npm run import:masters` failed at the
  BOM step with Prisma **P2002** on `ImportRecordLink` (`batchId`, `entityType`, `sourceKey`). Root cause: in
  `persistImportTransaction` (`src/server/masterDataRepository.ts`, BOM branch) the `findMany` of the batch's lines
  and the `createImportRecordLink` loop sat **inside** the 500-row `createMany` chunk loop, so the second chunk linked
  the first chunk's lines again. P2002 rolled back the whole BOM transaction (0 BOM lines) and the script exited
  before the Drums step. The code has been that way since the repository's root commit 48aac04 (the earlier note
  that named e0dc93e as the origin was wrong: that id is not in this repository).
- The fix: `src/server/bomImportLines.ts` (`writeImportedBomLines`) writes every chunk first, then links each line
  this batch created once, in the same transaction (same line fields, same `sourceKey`, same `skipDuplicates`). The
  `import:masters` steps moved unchanged into `src/server/masterImportSequence.ts` (`runMasterImportSequence`, with a
  `rootDir` option so a DB test can run it on fixture workbooks); `scripts/importAllMasters.ts` calls it.
- A re-run is safe: it gets a new batch number, existing lines are skipped (`skipDuplicates`) and get no new link.
  **Not changed (existing behaviour):** a re-run does not update an existing BOM line's consumption.
- Checked on a real database (X1b, `energya_dev`, `import:masters` run twice on 7c01f16): BOM lines 0 → 4822, each linked once
  (4822 links, unchanged by the second run), BOM duplicate observations 81, drums 30 → 133. The `ImportRecordLink`
  rows of raw materials, cables and drums grew by **+74 / +432 / +103** per run. This is intended provenance, not
  duplicate data: every run is a new `ImportBatch`; the link is unique per batch and row (`batchId`, `entityType`,
  `sourceKey`); a re-run writes each raw material, cable and drum again in place, and because the row already exists
  its batch records one `UPDATE` link per row (`existing ? 'UPDATE' : 'CREATE'` in `src/server/masterDataRepository.ts`
  lines 1529, 1581, 1712) holding the row before it (`beforeJson`). The new batch number the re-run writes in
  `sourceBatch` only explains why that before image differs from the row after it. `rollbackImportBatch` needs these
  links to undo that batch (without them it answers `IMPORT_ROLLBACK_UNAVAILABLE` and could not restore the previous
  `sourceBatch`); it restores only the rows whose newest change is that batch, and rows changed since (a later batch,
  the cost-sheet import, the family overlay or the construction backfill) are reported as conflicts and left
  untouched. The import report lists the links as that batch's applied rows; no readiness count reads them. No code
  change. TESTING_GUIDE section 8.7 (part 4) now lists the expected link counts, and
  `masterImportSequence.db.test.ts` checks the second run's links.
- **Where the 30 drums before the first run came from.** Nothing in the repository seeds `DrumMaster`, `RawMaterial`,
  `CableMaster` or `CableBomLine`: `prisma/seed.ts`, the migrations, `seed:demo-masters` (`scripts/seed/demoMasters.ts`)
  and `scripts/seedAllTestAccounts.ts` write none of them, and `scripts/importCostSheetMasters.ts` only updates the
  price of drums that already exist (line 327). So the 30 drums on `energya_dev` are leftovers of earlier work on that
  database: DB tests that create a drum and do not delete it (`src/server/increment11.commercial.test.ts:57`
  `I11-DRM-WOOD220`, `increment12.pricing.test.ts:136` `I12-DRM`, `increment13.fx.test.ts:70` `I13F-DRM`,
  `increment13.phaseE.test.ts:105` `I13E-DRM`, the `src/platform/containerStudy*` tests with `EWD-<id>-<suffix>`
  codes such as `containerStudyB1.test.ts:80` and `containerStudyVersionACompatibility.test.ts:48-50,115`), the e2e
  seed `docs/handoff/e2e/seedMasters.mts` (`E2E-D1000` … `E2E-D2200`, lines 17-20) if it was run there, or drums
  added by hand or by an Excel upload. None of these codes is a workbook drum code (the 103 codes in
  `data/source/Drum List.xlsx` are `EWD<size>-…`, none starts `EWD-`, `I1` or `E2E`), so all 103 first-run drum
  links were `CREATE` and 133 = 30 + 103 is expected. The same leftover sources (the same tests and the e2e seed)
  explain any extra rows in `CableMaster` and `RawMaterial` there. On a fresh isolated database the counts are
  exactly 74 / 432 / 4822 / 103. Read-only check of the leftovers (import batches are numbered `IMP-…`,
  `nextBatchNumber` in `src/services/excelFieldUtils.ts:48`):
  ```sql
  SELECT "drumCode", "sourceBatch", "createdAt" FROM "DrumMaster"
    WHERE "sourceBatch" IS NULL OR "sourceBatch" NOT LIKE 'IMP-%' ORDER BY 1;
  SELECT "materialNumber", "sourceBatch", "createdAt" FROM "CableMaster"
    WHERE "sourceBatch" IS NULL OR "sourceBatch" NOT LIKE 'IMP-%' ORDER BY 1;
  SELECT "code", "sourceBatch", "createdAt" FROM "RawMaterial"
    WHERE "sourceBatch" IS NULL OR "sourceBatch" NOT LIKE 'IMP-%' ORDER BY 1;
  ```
  A row added through the admin Excel upload also gets an `IMP-…` batch, so it is not in that list; to see every row
  the last `import:masters` run did not write, group by batch (after the run, the batch of its Drums step holds 103
  rows, of its Cables step 432, of its Raw Materials step 74):
  `SELECT "sourceBatch", count(*) FROM "DrumMaster" GROUP BY 1 ORDER BY 2 DESC;` (and the same for `CableMaster`
  and `RawMaterial`).
- Expected on a fresh database (the step lines `import:masters` prints): Raw Materials **74**, Cables **432**, BOM
  **4822** (164 skipped, 81 duplicate observations), Drums **103**. Run `scripts/importCostSheetMasters.ts --apply`
  after it (TESTING_GUIDE section 6, step 3).
- Tests: `src/server/bomImportLines.test.ts` (pure; fails with P2002 on the old placement),
  `src/testSupport/masterImportFixture.test.ts` (pure), `src/server/masterImportSequence.db.test.ts` (DB: 1100 BOM
  lines over three chunks, drums, a conflict observation, then a re-run with no duplicates and unchanged rows;
  written, not run in the build environment).
- Files changed (against 1f70f7b): `scripts/importAllMasters.ts`, `scripts/registered-tests.txt`,
  `src/server/bomImportLines.ts` (new), `src/server/bomImportLines.test.ts` (new), `src/server/masterDataRepository.ts`,
  `src/server/masterImportSequence.ts` (new), `src/server/masterImportSequence.db.test.ts` (new),
  `src/testSupport/masterImportFixture.ts` (new), `src/testSupport/masterImportFixture.test.ts` (new)
  (9 files, +713 / -142).
- Migrations: none. Built by: Opus 5.5. Approved by the separate Opus 5.5 reviewer in round 2 (and a re-check of the
  two test-cleanup fixes 965909e, 0defd7e).

### 14. X3: Eland D3 e2e request list (59c797a; 7e85c3a)
- Finding 5 of the first run: in `elandStageTrack` the Eland customer's request list showed 0 requests. Cause: the
  test order, not the app. The step only reads the Eland customer's own requests; `resetFlow.mts` removes every
  quotation before a run; every Sales step before it uses the Standard or the Offline test customer; and `r2Customer`
  is the only step that makes an Eland request. `r2Customer` was not in 7239939's `ORDER_DEFAULT`; if that session ran
  the r2 steps, they ran after `elandStageTrack`.
- The change: `fresh.sh` runs `elandStageTrack` after `r2Customer` and `r2VipInternal`;
  `scripts/e2eStepOrder.test.ts` (registered) guards that order, that both steps exist and that no step is listed
  twice; `steps/eland.mjs` (read only) notes the HTTP status and the requests it read when the list is empty, and
  checks that the inquiry `r2Customer` opened is in the customer's list. Existing checks unchanged. **No app code
  changed**; the Eland (VIP) pages are not touched.
- Files changed (against 1f70f7b): `docs/handoff/HANDOVER_REPORT.md`, `docs/handoff/TESTING_GUIDE.md`,
  `docs/handoff/e2e/README.md`, `docs/handoff/e2e/fresh.sh`, `docs/handoff/e2e/steps/eland.mjs`,
  `scripts/e2eStepOrder.test.ts` (new), `scripts/registered-tests.txt` (7 files, +84 / -14).
- Migrations: none. Built by: Opus 5.5. Approved by the separate Opus 5.5 reviewer in round 1.

### 15. X2: e2e Sales checks on the one Sales quotation page, up to Issue (943c4a9, 4758eee, bf90326; 7e85c3a)
- Finding 4 of the first run: 9 e2e checks and `WorkflowButton.db.test.tsx` waited for
  `data-testid="sales-path-detail"` (the old Sales list detail) or the register's Overview / Quotation tabs, gone
  since the one Sales quotation page (r2, 98527b4, a5e0dcd). They now open the quotation's own page from its list row
  and assert the same business facts there: `salesSendTO`, `salesBack` (with `salesOwnerChange`), `salesVersions`,
  `r2SalesManager`, `salesOfferHeader`, `r2ManagerApprovePricing`, and the Sales offer of `fullPathApproved` and
  `fullPathNewCable`. The offer is pressed in the page header: the owner presses Create draft and Price, is not
  offered Approve pricing (D2), a Sales manager approves the pricing, the owner presses Issue ("Issued on ...", no
  offer step left). List cells are read by column heading. Shared helpers: `docs/handoff/e2e/salesPage.mjs`.
- `WorkflowButton.db.test.tsx`: the Sales cases read the Sales quotation page. The page has had no Workflow button
  since R2 (the same facts are on Technical Office & Costing); Ehab decided to keep it off the Sales page (P2, below).
  The older version is copied from the header's Copy to new version.
- `src/components/sales-quotation/salesPageE2eHelpers.dom.test.tsx` (registered) drives the harness helpers on the
  real list and page in jsdom (mocked server), so the harness cannot drift from the page unnoticed again.
- e2e **SM10b** and the DB click test "a notice on the page confirms the copy" were red on purpose until Ehab's
  decision on the copy notice; P1 (below) fixed the notice, so both are expected green now, to be confirmed by a run.
- Files changed (against 1f70f7b): `docs/handoff/HANDOVER_REPORT.md`, `docs/handoff/TESTING_GUIDE.md`,
  `docs/handoff/e2e/README.md`, `docs/handoff/e2e/salesPage.mjs` (new), `docs/handoff/e2e/steps/fullPath.mjs`,
  `steps/offer.mjs`, `steps/roles2.mjs`, `steps/sales.mjs`, `steps/salesBack.mjs`, `scripts/registered-tests.txt`,
  `src/components/quotation-flow/WorkflowButton.db.test.tsx`,
  `src/components/sales-quotation/salesPageE2eHelpers.dom.test.tsx` (new) (12 files, +811 / -311).
- Migrations: none. No app code changed. Built by: Opus 5.5. Approved by the separate Opus 5.5 reviewer in round 3.

### 16. P1: the copy notice on the Sales page (Ehab's approval)
- After Copy to new version on the Sales quotation page, the new version opens as its own page (the page is mounted
  with `key={editing.inquiryId}`), which dropped the notice the copy set. The detail now hands the notice to the page
  instead (`salesPage.onOpenVersion(id, notice)`, `CommercialInquiryDetail.tsx` `handleCreateRevision`);
  `SalesQuotationsView` keeps it for that version only and the new page shows it in its notice line (`role="status"`):
  "V<n> created. It is with you as a draft.", `<n>` being the version number in the server's answer (never a fixed V2).
  The notice is gone once another version or the list is opened. Other users of the detail (the register editor, the
  TO page, the customer pages) are unchanged.
- Test: `src/components/sales-quotation/SalesQuotationCopyNotice.dom.test.tsx` (registered; jsdom, mocked server): the
  copy opens V3 (and, in a second case, V5) with that notice; it fails on the code before P1. e2e **SM10b** and the DB
  click test "a notice on the page confirms the copy" (`WorkflowButton.db.test.tsx`), unchanged, are expected green.

### 17. P2 Workflow facts on the Sales page
Ehab's decision: the Workflow button stays off the Sales quotation page, provided Sales can see what it showed on an
authorized screen. Checked: every fact of the Workflow window (`WorkflowPanel`, `src/components/quotation-flow/`) is on
the Sales quotation page for both Sales roles (`SALES_REPRESENTATIVE`, `SALES_MANAGER`), so no code was changed.
**The server check is the same for both screens**: the Workflow window and the Sales page read the one endpoint
`GET /api/quotation-flow/quotations/:id` (`WorkflowButton.tsx:20` and `useSalesQuotationPage.ts:55`, both through
`quotationFlowApi.detail`, `quotationFlowApiService.ts:642`). The route (`quotationFlowRoutes.ts:143`) needs a
signed-in internal user (`actorOf`, `quotationFlowRoutes.ts:95-106`; a customer gets 403), and `getQuotationFlow`
(`quotationFlowService.ts:699-701`) lets in any role on the path; `flowActorRoles` counts `SALES_REPRESENTATIVE` and
`SALES_MANAGER` as Sales (`src/domain/quotationFlow.ts:152`). The page itself opens for those two roles
(`isSalesStaff`, `src/domain/salesQuotationPage.ts:75-78`), and its Technical Office & Costing tab has no further role
condition (`SalesQuotationPage.tsx:180`).

| Fact in the Workflow window | Where Sales sees it on the Sales quotation page |
|---|---|
| Came from: "Created by Sales", by whom, when | Technical Office & Costing, Progress: the first step "Created", department Sales, the person and the time (`FlowTracker.tsx:86-95`) |
| Who has it now (department, the engineer holding it), where now | Header, where now (`SalesQuotationHeader.tsx:39`): the department, and while the Technical Office has it the engineer too ("Technical Office: <name>", "On hold with <name>", `whereNowLabel` in `src/domain/quotationFlow.ts`); also on top of the tracker (`FlowTracker.tsx:25`) and in Results (`SalesTechnicalCostingSection.tsx:70`). One nuance: while Procurement answers the engineer's question the engineer still holds it; the window wrote "Procurement · <engineer>", the page says "Procurement" and names the engineer on the last step, "Sent to Procurement", Technical Office → Procurement (`FlowTracker.tsx:95, 102`) |
| How long it has been there (working time) and since when | Progress, last step: "There <time> so far" and its time (`FlowTracker.tsx:90, 107`) |
| Total working time; "Sunday to Thursday" | Tracker counters: "Since created" and per department (`FlowTracker.tsx:33`, `FlowBits.tsx:49`); "working time, Sunday to Thursday" (`FlowTracker.tsx:76`) |
| Number of steps | The Progress list itself (every step, oldest first) |
| Route: the departments in order | Progress, each move "<from> → <to>" (`FlowTracker.tsx:102`), in order |
| Every step: name, version, status, answer, time, department, who, to whom, comment, how long it stayed | The same `FlowTracker` component (`FlowTracker.tsx:86-112`) on Technical Office & Costing (`SalesTechnicalCostingSection.tsx:132`) |
| Last comment | Top of the tracker (`FlowTracker.tsx:27`) and Answers (`SalesTechnicalCostingSection.tsx`) |
| Versions, with Open | Tracker, Versions table (`FlowTracker.tsx:36-64`); Open opens that version's page |

What differs is only the layout: the window put origin, holder, total and route in a summary row above the same
tracker; on the page they are read from the header and the tracker. The Workflow button stays where it was for the
Technical Office, Costing, and roles without the Sales page (the register's Where-now bar).

## Password cleanup (S1)
Approved by Ehab before the final ZIP: no development or test password, secret or credential is written in the
repository any more. Git history was **not** rewritten (that needs a separately reviewed plan), so the old values are
still in earlier commits: treat them as public and rotate them (below).

**What was removed, by file group**
- **App code** (`src/server/identityService.ts`, `src/server/auth.ts`, `src/auth/loginRoutes.ts`; new
  `src/server/seedPasswordPolicy.ts`): the fixed passwords of the development seed, the demo seed and the
  no-database demo personas; the fixed development JWT signing key; the passwords in the login page's portal settings
  (they reached the built page `dist/assets/index-*.js`); the list of literal default passwords the seeds refused.
  Now every persona reads its password from the environment (`PERSONA_PASSWORD_ENV`: `ADMIN_SEED_PASSWORD` for the
  two administrators; `DEMO_SALES_PASSWORD`, `DEMO_TECH_PASSWORD`, `DEMO_COSTING_PASSWORD`, `DEMO_PROCUREMENT_PASSWORD`,
  `DEMO_CUSTOMER_PASSWORD`, else `TEST_ACCOUNTS_PASSWORD`, for the others). A persona whose variable is unset (or
  shorter than 8 characters, or trivial) is **not created** by the development or demo seed and cannot
  sign in in the no-database demo; the seed prints one line naming the variable, never a value. An existing account's
  password is never changed by a re-seed (as before). Without `JWT_SECRET` a development server now makes a random key
  at each start; production still requires `JWT_SECRET` (unchanged). No retired value, and no fingerprint of one, is
  kept in the code: the production checks refuse **shapes** (`src/server/seedPasswordPolicy.ts`). The production
  administrator password (`ADMIN_SEED_PASSWORD` with `NODE_ENV=production`) is refused when empty or trivial, when it
  carries the development-key marker ("super secret" / "dev secret", any case and separator, any length), and, when
  shorter than 20 characters, when it is a weak Word + year / Word + short number shape (every retired password was 16
  characters or fewer and had one of these shapes; the former development JWT key had the marker, so together the
  rules cover the shape of every retired fixed default). The production
  `JWT_SECRET` is refused when empty, shorter than 32 characters, or carrying a development marker ("super secret" /
  "dev secret", any case and separator; the former development key had it). Development, demo and test seeds
  (`TEST_ACCOUNTS_PASSWORD`, `DEMO_*_PASSWORD`) refuse only values shorter than their minimum or trivial. The scripts
  and the e2e harness read the persona variables with the same rule as the seed (`src/server/personaPasswordRules.mjs`,
  shared), so a value the seed skipped is skipped by them too and the next variable is read.
- **Tests** (42 files changed, 2 added): every user a test creates gets a random password per run (`randomTestPassword`,
  `src/server/testCredentials.ts`); the tests that sign in as a seeded persona read the same variable as the seed
  (`seededPersonaCredentials`) and are **skipped with the variable named** when it is unset (before, they fell back
  to the fixed value). The 6 assertion lines that named a fixed value (`increment12b1.hardening.test.ts`,
  `increment12b1.identity.test.ts`) now check the same rule with a generated or environment value: "the password never
  appears in the login answer / the audit log" uses the administrator's environment password and the passwords the
  suite itself resets with; the production administrator and JWT checks are proven with values of the refused shapes
  built at run time (`seedPasswordPolicy.test.ts`, `increment12b1.hardening.test.ts`).
- **Scripts and the e2e harness**: `scripts/smokeTestPages.ts`, `scripts/e2e_verify_customer_portal.ts`,
  `scripts/e2e_final_verification.mjs`, `scripts/e2e_full_verification.mjs` (new helper `scripts/lib/envPassword.mjs`);
  `docs/handoff/e2e/harness.mjs` (`elandPassword()`), `steps/eland.mjs`, `steps/roles2.mjs`, `probe.mjs`,
  `explore.mjs`; `scripts/parity/*` (new helper `scripts/parity/parityEnv.mjs`): the parity personas' password is
  `PARITY_PASSWORD` (random per run in the two runners when unset), a bcrypt hash of a known password is gone, and
  the local parity database connection strings with a user and password are replaced by `DATABASE_URL_LEGACY`,
  `DATABASE_URL_TARGET`, `DATABASE_URL_SOURCE` (required, no default). `scripts/users/users.example.csv` holds a
  placeholder instead of an example password. `scripts/users/createUsers.ts` (`npm run users:create`) creates real
  accounts and overwrites an existing account's password, so it refuses the placeholder and every value the production
  administrator check refuses (same rule, `isWeakProductionAdminPassword`; the CSV parsing moved to the pure
  `scripts/users/usersCsv.ts`, test `scripts/users/usersCsv.test.ts`).
- **Docs**: `.env.example`, `README.md`, `deploy/env.standalone.example`, `docs/handoff/TESTING_GUIDE.md` (section 6,
  "Passwords: environment only"), `docs/handoff/TEST_ACCOUNTS.md`, `docs/handoff/e2e/README.md`: which variable each
  account needs, that an account is skipped without it, and how to set it at a hidden prompt (bash and PowerShell);
  the "development default" wording is gone.
- **Guard**: `npm run check:secrets` (`scripts/checkNoHardcodedPasswords.mjs`, test
  `scripts/checkNoHardcodedPasswords.test.ts`, registered) fails on a password, secret or credential written in a
  tracked file (retired-default shapes, `PasswordNNN!` shapes, literals passed to `hashPassword`, strong-password
  literals on password lines, connection strings with a password, secret variables set to a value, full bcrypt
  hashes, well-known key formats). It prints `file:line` and the rule, never the value. `--include-dist` adds the
  built `dist/`; `--dir <folder>` scans an unpacked ZIP and also reports as findings every `.git` folder and every `*.patch`,
  `*.diff` or `*.bundle` file (rule `git-history-or-patch`: history keeps removed values), every `node_modules` folder
  (rule `node-modules-present`, not read) and every `.env` / `.env.*` file other than `*.example` (rule `env-file`: a
  real environment file), so a ZIP that carries any of them cannot pass. Dotted identifiers (an issuer name such as
  `Company.Product.Authority`) are not taken for passwords only when they have three or more segments and no segment
  of digits only. Allow-list (one entry): a made-up `sk-` value in
  `scripts/migrateLocalToSupabaseAuth.test.ts` that proves the redaction function removes it. Placeholders such as
  `change-me-...` in `deploy/env.standalone.example` and `deploy/onprem/.env.example` are not credentials and pass.
- **Kept, reviewed**: `scripts/seedTechnicalOfficeTeam.ts` builds each password from a first-name prefix and
  `TO_SEED_PASSWORD_SUFFIX` (required, no default): the secret part is environment only. `scripts/seed/demoMasters.ts`
  and the `standard.test` persona use an environment value or a generated random one.
- `dist/` still holds the old values until it is rebuilt (`npm run build`); scan it afterwards with
  `node scripts/checkNoHardcodedPasswords.mjs --include-dist`.
- **Patches and bundle are delivered outside the ZIP.** The S1 patch files and the Git bundle contain the retired
  values on their removed (`-`) lines, as any diff of this change must. They are handed over separately and must not
  be put in the ZIP; `--dir` refuses a ZIP that holds any patch, bundle or `.git` folder. The repository's own
  tracked history patches (`docs/handoff/history/patches/r1`-`r4`, 7 files, no credential in them) are refused the
  same way, so that folder is left out of the ZIP too (decision D below).
- **Shared or demo hosts: set a separate `DEMO_*_PASSWORD` for each persona.** With only `TEST_ACCOUNTS_PASSWORD`
  set, every development persona (sales, technical, costing, procurement, the Eland customer) gets the same password
  as the role test accounts, so anyone who knows one knows all. On any host other people can reach, set
  `DEMO_SALES_PASSWORD`, `DEMO_TECH_PASSWORD`, `DEMO_COSTING_PASSWORD`, `DEMO_PROCUREMENT_PASSWORD` and
  `DEMO_CUSTOMER_PASSWORD` to different values (and `ADMIN_SEED_PASSWORD` to another).
- **Upgrading a production host: check `ADMIN_SEED_PASSWORD` first.** `prisma/seed.ts` validates
  `ADMIN_SEED_PASSWORD` (with `NODE_ENV=production`) before it looks for the existing administrator, and the standalone
  container (`docker/entrypoint.sh`, `set -e`) runs that seed at every start (`RUN_SEED=1` by default). So a value the
  new check refuses stops the container at start-up, also on a server whose administrator already exists. Before
  deploying this build, check `ADMIN_SEED_PASSWORD` on every host and replace a refused value (trivial, carrying
  "super secret" / "dev secret", or below 20 characters with a Word + year / Word + 1-3 digit shape) with a new random
  value of 20+ characters. Changing the variable does **not** change an existing administrator's password (the seed
  never overwrites it): rotate that password in the app (Profile, Change password; or Administration > Users > Reset
  password). Steps in `deploy/STANDALONE.md` ("Upgrading"). The on-prem package (`deploy/onprem`) starts with
  `scripts/deployStartup.mjs`, which does not run `prisma/seed.ts` and passes no `ADMIN_SEED_PASSWORD`, so its
  upgrade steps are unchanged; a manual `npx prisma db seed` there follows the same rule.
- **Noted, not changed (pre-existing):** `src/server/dbNormalization.test.ts` parses a connection string with a
  real-looking hosted PostgreSQL host name and a dummy password (it tests URL normalisation, it connects nowhere);
  `scripts/seedTechnicalOfficeTeam.ts` builds every Technical Office password as the person's first-name prefix
  plus one shared `TO_SEED_PASSWORD_SUFFIX`, so knowing one person's password and the names gives all of them: for
  Ehab to decide whether to give each person their own value.

**Decisions for Ehab (S1)**
- **(A) The production administrator rule is stricter than before.** Before S1 the production seed refused only trivial
  values and the listed literal defaults. Now it refuses, for `ADMIN_SEED_PASSWORD` with `NODE_ENV=production` and for every row of
  `npm run users:create`: trivial values and values carrying "super secret" / "dev secret" at any length, and, below
  20 characters, any Word + year or Word + 1-3 digit shape, not only the retired values. A host whose current value
  has such a shape stops at start-up until it is replaced (upgrade step above). Limiting the shape rules to values
  shorter than 20 characters keeps long passphrases of that shape usable. Keep, or narrow further.
- **(B) Placeholders are accepted at production start.** The production checks do not refuse the example placeholders
  of the env templates (`change-me-...`, `replace-with-...`): a production server started with `JWT_SECRET` or
  `ADMIN_SEED_PASSWORD` left at a template placeholder passes the length / shape checks when the placeholder is long
  enough (the standalone template's administrator placeholder is). Refusing those words at production start is a
  separate change and needs his decision.
- **(C) Test and demo seeds refuse only short or trivial values.** `TEST_ACCOUNTS_PASSWORD` and the `DEMO_*_PASSWORD`
  variables (development seed, demo seed, `seed:test-accounts`) accept a Word + year value, including a retired one, so
  on a fresh shared database a retired value could re-create the personas with a public password. Recommendation:
  refuse the retired shape there too (the same rule as the production administrator). That would change his current
  test setup: a `TEST_ACCOUNTS_PASSWORD` of that shape would then count as unset and the personas and test accounts
  would not be created until it is replaced. Not changed without his decision.
- **(D) The ZIP leaves out `docs/handoff/history/patches`.** That folder (7 tracked patch files of r1-r4) holds no
  credential, but `--dir` refuses every patch file. It is left out of the ZIP and delivered with the persistent
  patches instead, so `--dir` stays a strict gate (no exception list for patch files).

**Credential rotation** (accounts whose fixed password was in the code; username or e-mail and role only). Any
environment that ever seeded them with the old defaults (a demo such as Render, a shared development database, an
on-prem install, a parity database, a developer machine) must change these passwords, or delete the accounts:
- `admin@energya.com` (`admin`), SYSTEM_ADMINISTRATOR: development seed and no-database demo when
  `ADMIN_SEED_PASSWORD` was unset, the login page's portal settings, and the parity seed.
- `ehab.maher@energya.com` (`e.maher`), SYSTEM_ADMINISTRATOR: no-database demo and the parity seed.
- `sales@energya.com` and `m.ahmed@energya.com`, SALES_MANAGER: development seed, demo seed (`ALLOW_DEMO_USERS` /
  `DEMO_SEED`), no-database demo, parity seed (`m.ahmed` also the login page's portal settings).
- `technical@energya.com`, TECHNICAL_OFFICE_ENGINEER: development seed, demo seed, no-database demo, parity seed.
- `k.salem@energya.com`, COSTING_MANAGER, and `n.nabil@energya.com`, PROCUREMENT_MANAGER: development seed, demo
  seed, no-database demo, parity seed.
- `david.smith@elandcables.com` (`eland.cables`), CUSTOMER_USER (Eland): development seed, demo seed, no-database demo,
  the e2e harness fallback, the login page's portal settings.
- No-database demo only: `tech@energya.com` (TECHNICAL_OFFICE_ENGINEER), `costing@energya.com` (COSTING_MANAGER),
  `procurement@energya.com` (PROCUREMENT_MANAGER), `david.smith@aramco-contractor.sa` (CUSTOMER_USER). They exist
  only in memory, but anyone who used the same value elsewhere should change it.
- Parity databases only: `admin@parity.test`, `limited@parity.test`, `granular@parity.test`, `writer@parity.test`,
  `custA@parity.test`, `custB@parity.test`.
- From the example user file, if it was ever used as is: `alice.example@demo.local`, `bob.example@demo.local`.
- Not an account: the former fixed development **JWT signing key**. Any non-production server that ran without
  `JWT_SECRET` (for example a shared development or demo host without `NODE_ENV=production`) accepted tokens signed
  with that public key: set `JWT_SECRET` there (32+ random characters). And the local parity PostgreSQL role
  `energya`, whose password was in the parity scripts: change it wherever that role exists.
- Users the tests create (random e-mails per run) and the Quotation Flow / role test accounts
  (`TEST_ACCOUNTS_PASSWORD`) never had a fixed password in the code: nothing to rotate.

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
  `docs/handoff/tsc-known-errors.txt`. After merging X1, X3 and X2: still **39 errors, none new**
  (`node scripts/compareTscErrors.mjs`).
- Non-DB tests (pure and jsdom): the changed-tests run of the round: **590 / 590 pass**. The latest Sales and customer
  set (after B2): **177 pass, 0 fail, 3 cancelled** (the 3 need a database).
- The earlier full registered run without a database: **4098 tests, 3264 pass, 12 fail, 784 cancelled**; every
  failure and every cancellation needs a database.
- `npm run build`: **passed at 7239939**.
- F1, X1, X2, X3, D1 (final, in the cloud, after merging): tsc 39 errors, all known, no new ones; all 40 `*.dom.test.tsx` files plus `writeManifest`, `e2eStepOrder`, `bomImportLines`, `masterImportFixture`, `compareTscErrors` and `testDatabaseGuard`: 296 tests, 296 pass, 0 fail, 0 skipped. DB tests and the e2e harness were not run here (no Prisma engine).
- Final build: `npm run build` passed on 7e85c3a; `dist` rebuilt and committed as f1cb065.

### Must be run on Ehab's machine
- `npm run test:full` on a local PostgreSQL test database (migrations, seed, official masters, every test account,
  then the registered suite).
- `npx prisma migrate deploy` and `npx prisma migrate status` (the three new migrations).
- `npm run seed:test-accounts`.
- The e2e button harness for every role (`docs/handoff/e2e/fresh.sh`).
- Manual checks in the browser per role (TESTING_GUIDE section 10).
- The first live "Refresh from market" (CBE and Westmetall were blocked in every build environment).
- All of the above again on the **final commit**: the first run on Ehab's machine (below) was on 7239939, before T1,
  B1, B2, F1, X1, X2 and X3. The order and what to compare: "Final verification on Ehab's machine" below.

### Results from the first test run on Ehab's machine (commit 7239939, before T1/B1/B2/F1/X1/X2/X3)
A Claude Code test session ran on Ehab's machine on commit **7239939** (the dist rebuild, before the blocks T1, B1, B2,
F1, X1, X2 and X3), with PostgreSQL 16, Node 22 and npm 10.9. These are its numbers and findings, as it reported them; they are
not a run of the final commit.
- Migrations: **121 applied**. Standard seed: ok. **21 flow accounts** seeded.
- DB suite: **4266 of 4467 tests pass, 65 fail, 93 cancelled, 43 skipped** (4266 + 65 + 93 + 43 = 4467; the 43
  skipped are explained below).
- e2e button harness: **226 of 238 checks pass**. The 12 that did not, as the session's findings describe them: the 9
  stale Sales checks (finding 4, X2), `costingPreview` and `costingScrap` (finding 1, X1) and the Eland D3 request list
  in `elandStageTrack` (finding 5, X3). The exact list is in that run's `last-report.json`.

| # | Finding | Status |
|---|---|---|
| 1 | `npm run import:masters` fails on a fresh database with Prisma P2002 (unique `ImportRecordLink` (`batchId`, `entityType`, `sourceKey`)) in the BOM import: 0 BOM lines, and the Drums step never runs. Many failures follow from it: `cableBomConflictGovernance` (0 vs 81), the increment 4/5/11/12 tests, costing-run foreign-key errors, `TechQuotePageButtons` time-outs, and (as the session linked them) the e2e steps `costingPreview` and `costingScrap` | **Fixed (X1, block 13).** Root cause: the BOM link loop sat inside the 500-row chunk loop (since the root commit 48aac04; block 13). Regression tests added (pure and DB) |
| 2 | About 35 DB tests get 401: the seed creates `admin@energya.com` only when `ADMIN_SEED_PASSWORD` is set, and that was not documented | **Documented now** (TESTING_GUIDE section 6, step 1, section 8.3 and the variable table; `.env.example`). No code change |
| 3 | `SETTINGS_MISSING` (no ACTIVE Costing Estimate Setting): only `scripts/importCostSheetMasters.ts --apply` creates it, and that was not documented | **Documented now** (TESTING_GUIDE section 6, step 3: dry run, `--apply`, inputs, what it writes, no guard of its own). No code change |
| 4 | 9 e2e checks and `WorkflowButton.db.test.tsx` wait for `data-testid="sales-path-detail"`, removed in 98527b4 (r2, one Sales page); those scripts are stale, so the full Sales-to-Issue path was not really exercised | **Updated (X2, block 15).** They drive the one Sales quotation page up to Issue; to be confirmed by a run. SM10b and the DB copy-notice check: fixed by P1, expected green, to be confirmed by a run |
| 5 | Eland D3 e2e (`elandStageTrack`): the request list showed 0 requests | **Cause found (X3): test order, not the app.** `resetFlow.mts` removes every quotation, the Sales steps before it use the Standard and Offline test customers, and `r2Customer`, the only step that makes an Eland request, ran after it (`r2Customer` was not in 7239939's `ORDER_DEFAULT`; if that session ran the r2 steps, they ran after `elandStageTrack`). `fresh.sh` now runs it after `r2Customer` and `r2VipInternal`; `scripts/e2eStepOrder.test.ts` guards the order; the step notes the HTTP status and the requests it read. No app change |
| 6 | Setup gaps: the e2e scripts refuse other database names than `eland_e2e`; `fresh.sh` does not run `seedRoleAccounts.mts` / `seedContainers.mts`; 198 `registry.npmmirror.com` URLs in the lockfile; jsdom installed by hand; hard-coded `/home/user` paths needed symlinks | **Documented now / done in F1**: the e2e guard accepts any name ending in `_e2e` (TESTING_GUIDE sections 4 and 8.4); the one-time e2e preparation and `cleanInstall.sh` are described (section 8.4, README); the registry note and command (section 2); jsdom into `.e2e-work/tools`, found by default (section 2); F1 removed the machine paths, no symlink is needed. The lockfile itself is unchanged |

### Reconciling that run's numbers and accounts (Ehab's item 5)
**The 4467 tests.** 4266 pass + 65 fail + 93 cancelled = 4424; the other **43 were skipped**: 4266 + 65 + 93 + 43 =
4467. A skipped test is one that `node:test` did not run because its own `skip` condition held (`{ skip: ... }` or
`t.skip(...)`); it is neither a pass nor a failure. Which tests skip, and on what condition, **inferred from the
code (the exact list is in that run's output, where each skipped test is marked as skipped with its reason)**. Every
one of these files was registered at 7239939 and none has changed since:

| Condition | Files (skip sites) | Tests |
|---|---|---|
| The C2 Import Center workbooks are not in the repository (`data/c2-source/`, or `C2_FIXTURE_DIR`; the variants come from `scripts/c2/makeVariantFixtures.ts`) | `src/server/importCenter/`: `discovery.test.ts` (9), `staging.persistence.test.ts` (6), `routes.http.test.ts` (5), `workbookReader.test.ts` (4), `columnMatcher.test.ts` (3), `fileIntake.test.ts` (2), `jobs.test.ts` (2: one fixture, one "previous test did not run"), `sheetTypeDetector.test.ts` (2), `masterSnapshot.test.ts` (1), `promotion.realDrums.persistence.test.ts` (1), `routes.wizard.http.test.ts` (1); `src/server/jobs/worker.stageSheets.test.ts` (1) | 37 |
| OneFlow's `CostSheet.html` and `seed_master.json` not found (`ONEFLOW_COSTSHEET_HTML`; the default is a `D:\` path) | `src/domain/costing/costSheetEstimate.parity.test.ts` | 4 |
| The official master import is not in the database (fewer than 81 BOM duplicate observations): the X1 BOM bug | `src/server/increment8.bom.test.ts` | 2 |
| **Total** | | **43** |

Other skip conditions did not apply in that run: `DATABASE_URL` not set (many `*.db.test.ts` files, for example
`quotationFlow.db.test.ts`, `liveStream.db.test.ts`) and jsdom not installed (the jsdom click tests and the two
DB-backed button tests `TechQuotePageButtons.db.test.tsx` and `WorkflowButton.db.test.tsx` skip without it); that
session had both. No registered test skipped on the platform or on `ADMIN_SEED_PASSWORD` in that run: a missing `ADMIN_SEED_PASSWORD` made tests **fail** with 401 (finding 2; since S1 they are skipped with the variable named instead), and
the Import Center tests on a database not named `energya_dev` **fail** (an assertion), they do not skip. On the final
commit, with X1, the 2 `increment8.bom` tests should run, so expect **41** skipped when the C2 workbooks and the
OneFlow files are absent.

**The accounts.** That run reported **21 flow accounts** seeded: the 21 Quotation Flow accounts of 7239939
(`FLOW_ACCOUNTS` in `src/server/quotationFlowAccounts.ts` at that commit, without `to.local.supervisor`). At that
commit `npm run seed:test-accounts` did not exist yet (T1 added it), `docs/handoff/e2e/seedRoleAccounts.mts` added
only five role accounts (`admin.test`, `finance.user`, `finance.manager`, `auditor`, `reports.viewer`), and `fresh.sh`
did not run it. Ehab's list has **45** accounts. Compared with
`docs/handoff/TEST_ACCOUNTS.md` and the code (`src/server/quotationFlowAccounts.ts`, `src/server/testAccounts.ts`,
`src/server/devPersonaAccounts.ts`, `scripts/seedAllTestAccounts.ts`):
- All 45 are there, each with the same name, role, department and team. The one addition is
  `to.local.supervisor@energya.local` (SUPERVISOR @ Technical Office: Local), so **46** in all: 22 Quotation Flow,
  15 role test, 9 development personas. `src/server/testAccountsCatalog.test.ts` keeps the seed equal to that list.
- `npm run seed:test-accounts` (`scripts/seedAllTestAccounts.ts`) creates all 46: the 22 Quotation Flow accounts and
  the 15 role test accounts with `TEST_ACCOUNTS_PASSWORD`; the 9 personas through the app's development seed, of
  which `admin@energya.com` and `ehab.maher@energya.com` only when `ADMIN_SEED_PASSWORD` is set, and the others from
  `DEMO_*_PASSWORD`, else `TEST_ACCOUNTS_PASSWORD` (since S1; "Password cleanup (S1)").
- Every role in the app's role list (`INITIAL_ROLES`, `src/domain/permissionCatalog.ts`, 15 roles) has at least one
  account: SYSTEM_ADMINISTRATOR, TECHNICAL_OFFICE_ENGINEER, TECHNICAL_OFFICE_MANAGER, SALES_REPRESENTATIVE,
  SALES_MANAGER, PROCUREMENT_USER, PROCUREMENT_MANAGER, PLANNING_USER (only `planning.flow.1`), FINANCE_USER,
  FINANCE_MANAGER, COSTING_USER, COSTING_MANAGER, CUSTOMER_USER (Standard on the portal: `customer.std`,
  `standard.test`; Eland VIP: `customer.vip`, `david.smith@elandcables.com`), REPORT_VIEWER, AUDITOR.
- Every team has its members: Sales Local / Export Europe / Export Africa (a manager and two representatives each),
  Technical Office Local / Export Europe / Export Africa (two engineers each, one manager over all three, and the
  Local supervisor), Costing, Procurement and Planning, and the Technical Office Design Team (`to.engineer`,
  `to.manager`).
- Not covered, by the app's design: there is no Planning manager role, so no Planning manager account; the team
  position SUPERVISOR has an account only in Technical Office: Local (no other team has a supervisor account); an
  offline customer has no portal user by design (Sales records its reply). No account is missing from Ehab's list.

Which command seeds what:

| Command | Creates |
|---|---|
| `npx prisma db seed` | roles and permissions, parameter masters, the regional test customers, and the development personas outside production (`admin@energya.com` and `ehab.maher@energya.com` only with `ADMIN_SEED_PASSWORD`, the others only with `DEMO_*_PASSWORD` or `TEST_ACCOUNTS_PASSWORD`) |
| `npm run seed:test-accounts` | all 46 accounts of `docs/handoff/TEST_ACCOUNTS.md` (above), with their teams |
| `npx tsx docs/handoff/e2e/seedRoleAccounts.mts` | the same seed as `npm run seed:test-accounts`, run from the e2e folder, on a database whose name ends in `_e2e` only (since T1; at 7239939 it added only five role accounts) |

## Outstanding issues
- **The copy notice: fixed (P1), to be confirmed by a run.** The e2e check **SM10b** ("A notice confirms the copy",
  step `r2SalesManager`) and the DB click test "a notice on the page confirms the copy" (`WorkflowButton.db.test.tsx`),
  both unchanged, are expected green now. A failure there is new.
- **The Workflow button on the Sales page: decided (P2).** It stays off the Sales page; every fact it showed is on the
  page for Sales, from the same server endpoint ("P2 Workflow facts on the Sales page", block 17 above).
- **`costingPreview` and `costingScrap` on the e2e database: BOM rows added (P3, Ehab approved "adding the required
  BOM rows to the E2E test database only"), to be confirmed by a run.** X1 fixes the BOM import, but `fresh.sh` does
  not run `import:masters` on `eland_e2e`; qa's cables (`E2E-NYY-4X50`, `E2E-N2XSY-1X240`, and `E2E-H07RNF-3X2.5`
  added by the engineer) had no BOM. `seedMasters.mts` now writes BOM version 1 in kg per km (the costing engine's
  unit) for these three cables (3, 5 and 3 lines; no BOM for `E2E-NA2XY-4X95`, whose quotation qb does not reach
  Costing, and no aluminium rows) and the raw materials they use with approved prices, on the `_e2e` database only
  (rows in `docs/handoff/e2e/e2eMasterData.mts`; pure test `scripts/e2eMasterData.test.ts`). Expected: both steps
  pass. The new raw material prices (`E2E-RM-SEMICON`, `-XLPE`, `-EPR-INS`, `-CR-SH`) are kept because the new BOM
  lines use them: without a price the preview would cost those materials at 0 with warnings.
- **Waiting for Ehab's decision: e2e cable 91000070's BOM is in kg per metre** (costs ~1000x low in e2e runs);
  correcting it to kg per km needs Ehab's approval. Its pre-existing values (2.69, 0.42, 0.55) are unchanged in P3.
- **To be confirmed by a run on Ehab's machine**: X2 (the Sales e2e checks and the Sales cases of
  `WorkflowButton.db.test.tsx` now drive the one Sales quotation page up to Issue) and X3 (`elandStageTrack` after
  `r2Customer` in `fresh.sh`). X1's DB test `src/server/masterImportSequence.db.test.ts` and the fresh-database
  import itself were not run in the build environment either.
- **X1, existing behaviour kept**: a re-run of `import:masters` does not update an existing BOM line's consumption
  (lines that already exist are skipped).
- **Fixed by P4 (Ehab approved the second guard), to be confirmed by the DB tests on Ehab's machine**: the latent
  multi-company customer scope. Before P4, `resolveCustomerScope` (`src/server/customerScope.ts`) gave a customer user
  with two or more ACTIVE customer links an empty scope, and `inquiryListWhere` (`src/server/commercialRepository.ts`),
  `listQuotations`, `listCommitments`, `listSalesOrders` and `listSalesAgreements` would then add no customer filter.
  Now a customer actor gets exactly one company or a FORBIDDEN error (HTTP 403, with the existing
  `AMBIGUOUS_CUSTOMER_SCOPE` audit for two or more companies) at the scope resolver, at those where-builders
  (`src/server/customerScopeGuard.ts`), at the customer portal and custom cable request tracking gates, and on the
  customer clarification threads (`GET`/`POST /api/commercial/clarifications/threads` and
  `POST .../threads/:id/messages`, `src/server/technicalClarificationRoutes.ts`): before P4 the thread list dropped the
  customer filter for a customer with no or several companies and returned every company's customer-visible threads
  with their messages and the authors' e-mails; now such a customer gets 403 and every customer list is filtered on its
  one company. The same company gate (`customerCompanyGateDenial`, `src/server/customerScope.ts`) now also guards
  `GET /api/technical-office/approved-custom-cables` and `POST /api/technical-office/requests`
  (`src/server/cableAuthorityRoutes.ts`): before, a customer with no or several companies got every company's approved
  custom cables, and could file a Technical Office request with no company; now such a customer gets 403 (FORBIDDEN).
  The gate also treats a customer whose company ids name two companies as ambiguous. The route
  gate (`assertCustomerBusinessScope`, 403 `CONFIGURATION_REQUIRED`) is unchanged and still answers first. Single-company
  customers (Eland VIP included) and staff behave as before. Pure tests `src/server/customerScopeGuard.test.ts` run and
  pass; the DB regression `src/server/multiCompanyCustomerScope.routes.db.test.ts` is written and typechecked, not run
  here (no Prisma engine).
- **Behaviour change from P4 (for Ehab to confirm)**: a customer user with no ACTIVE company link, or with two or
  more, now gets 403 on `GET /api/customer/documents` (and every other customer portal path) instead of an empty
  list (`src/server/customerPortalRoutes.ts` `requireCustomerActor`, used by the route at line 126).
- **Resolved by A6 (was a decision for Ehab, found by P4)**: an ACTIVE customer link to an INACTIVE company used to
  count as the customer's one company, so deactivating a company did not lock its users out. A6 below makes the
  company status the controlling rule.
- **Fixed by Q2 (Ehab approved "the correct visibility rules to cable search"), to be confirmed by the DB tests**:
  `GET /api/cables/search` (`src/server/cableSearchRoute.ts`, mounted in `src/server/cableAuthorityRoutes.ts`). Before,
  a customer was filtered only by its company code text (`contains`, so customer `C-1` also matched `C-10`) and
  `cableVisibilityWhere` was never applied, so a customer could see another company's CUSTOMER_ONLY cables; a customer
  token without a user id fell back to `?customerCode=` from the query string. Now a customer needs the customer
  portal permission `CUSTOMER_PORTAL:CATALOG:VIEW`, as on every v2 catalog route (`assertCustomerPortalPermission`,
  checked right after sign-in and before the company is resolved; without it, 403 FORBIDDEN and nothing is searched),
  and every customer is resolved to exactly one company (`resolveCustomerScope`; none, several, or no company code: 403 FORBIDDEN), its company id goes to
  `searchCables` so `cableVisibilityWhere` applies (GLOBAL + its own CUSTOMER_ONLY cables), the ASSIGNED_ONLY catalog
  policy applies as in the v2 catalog search (shared helper `src/server/customerCatalogScope.ts`, also used by
  `src/server/v2CableSearchRoutes.ts` with no change in behaviour), and `?customerCode=` is ignored for customers. The
  own-company code text filter of a customer is kept, so a customer's results are its old results minus other
  companies' CUSTOMER_ONLY cables (and minus unassigned cables under ASSIGNED_ONLY). Staff are unchanged. No screen
  calls this route (the app's cable search uses `/api/v2/cables/search`), so no Eland VIP page changes; the seeded and
  imported cables are GLOBAL, and every CUSTOMER_ONLY cable the app creates carries its owner company id.
  Tests: `src/server/cableCatalogAccess.test.ts` (pure, run, pass) and `src/server/cableCatalogAccess.db.test.ts`
  (DB: companies `…-C-1` and `…-C-10`, customer users with the default portal permissions and one user without
  `CUSTOMER_PORTAL:CATALOG:VIEW`; written and typechecked, not run here: no Prisma engine).
- **Fixed by Q1 (Ehab approved: authentication, authorization, ownership and company binding of the clarification
  threads), to be confirmed by the DB test on Ehab's machine**: the clarification threads router
  (`src/server/technicalClarificationRoutes.ts`, mounted at `/api/commercial/clarifications` in `server.ts` line 160;
  rules in `src/server/technicalClarificationAccess.ts`). No screen calls this router, so no page changes. Before Q1
  P4 had only added the customer company gate; now:
  - **Every route needs a signed-in user (401)**: before, `GET /threads` and `PATCH /threads/:id/resolve` had no
    sign-in check (an anonymous caller was treated as staff and listed every company's threads with the authors'
    e-mails), and a token with an e-mail but no account id passed the other two. Now an account id is required.
  - **Staff need the inquiry permissions (403)**: reading needs `COMMERCIAL:INQUIRY:VIEW`; opening, answering and
    resolving need `COMMERCIAL:INQUIRY:UPDATE` and the Sales write rule (`canWriteCommercialRecords`), the same
    permissions the inquiry pages use (`assertCanManageInquiry`, `requireInquiryAuth` in
    `src/server/commercialRoutes.ts`). Sales Representative and Sales Manager read and write; Finance Manager reads
    only; Technical Office engineers are refused as on every commercial inquiry route; an account with no permission
    is refused (no fail-open on an empty permission list). TO managers, Procurement, Planning and Costing can no
    longer use this API (no screen uses it); Finance Manager can read only. If the Technical Office should answer
    customer clarifications here later, that is a separate permission decision for Ehab.
  - **Customers need the customer portal inquiry permissions (403)**: besides the P4 company gate, a customer needs
    `CUSTOMER_PORTAL:INQUIRY:VIEW` to list threads and also `CUSTOMER_PORTAL:INQUIRY:UPDATE` to open a thread or post
    a message, the same codes the other customer inquiry entry points check (`src/server/commercialRoutes.ts`,
    `src/server/customerPortalRoutes.ts`, `src/server/v2InquiryConfigurationRoutes.ts`). The codes come from the
    customer user's active `CustomerUserPermission` rows (`resolveCustomerPortalPermissions`,
    `src/server/customerPortalPermissions.ts`); the default set has both, so an unchanged customer keeps access, while
    a set a company owner narrowed (for example catalog only) is refused, and a read-only set can list but not write.
  - **Ownership on reads, replies and resolution**: a customer lists and posts into only CUSTOMER threads of its own
    company whose inquiry it owns (`assertCanAccessInquiryOwnership`, `src/server/rbac.ts`); another company's
    thread, an INTERNAL thread and a missing thread all answer the same 404. The router no longer serves INTERNAL
    threads (ticket comments, quotation chat) or the customer conversation of a custom cable request to anyone: those
    have their own pages and rules (`src/server/customerMessagesStaffService.ts`: leaders only, scoped). Customers
    cannot resolve (403). Resolve accepts only the statuses the platform uses, `OPEN` and `RESOLVED` (default
    `RESOLVED`; anything else 400).
  - **Company binding**: `POST /threads` takes the company from the inquiry (given directly or through the line or the
    quotation, which must all belong to one inquiry), as its Customer Master customer. A customer must own that
    inquiry; its body `customerId` is ignored and a thread without an inquiry is on its own company. Staff may name a
    `customerId` only without an inquiry, and it must be a Customer Master row; a staff `customerId` that differs from
    the inquiry's company is refused (400). The `CUST-ELAND-01` fallback is removed: with no company, 400. Messages
    belong to their thread, whose company the ownership check enforces.
  - Customers no longer receive staff e-mail addresses in thread or message authors (names only). Unexpected errors
    answer a plain message instead of the internal error text.
  - **Staff message label**: a staff message's `authorRole` is now the author's main staff role (for example
    `SALES_REPRESENTATIVE`, `SALES_MANAGER`), by the same rule as the Technical Office request comments
    (`primaryStaffRole(actorRoleCodes(actor))`, `src/server/requestCommentRepository.ts`); before, every staff message
    was labelled `TECHNICAL_OFFICE` whatever the role. Customer messages stay `CUSTOMER`. Rows written before keep
    their old label.
  - Tests: `src/server/technicalClarificationRoutes.test.ts` (route and rule tests, real router with mocked Prisma,
    including the customer portal permission cases and the staff label) run and pass. The round-12 P4 test
    `src/server/customerScopeGuard.test.ts` (previously passing) was adjusted for this approved behaviour change: its
    staff actor is now given the inquiry permissions, its expected list filter now includes
    `technicalOfficeRequestId: null`, and its router is given the default customer portal permission set for its
    customers (so the P4 gate cases still reach the same checks); no assertion was weakened. The DB regression
    `src/server/technicalClarificationAccess.routes.db.test.ts` (including a customer with a narrowed
    `CustomerUserPermission` set and a read-only one) is written and typechecked, not run here (no Prisma engine).
- **Fixed by Q2 (Ehab approved "authentication and authorization for the approved custom cables list"), to be
  confirmed by the DB tests**: `GET /api/technical-office/approved-custom-cables`
  (`src/server/approvedCustomCablesRoute.ts`, mounted in `src/server/cableAuthorityRoutes.ts`). Before, it had no
  sign-in check and no permission check: an anonymous caller or any staff user without Technical Office rights got the
  approved custom cables of every company (design parameters, BOM structure, customer code) and could pick a company
  with `?customerId=`. Now: no signed-in user, 401; a customer passes the P4 company gate, then needs
  `CUSTOMER_PORTAL:CATALOG:VIEW` (403 FORBIDDEN otherwise), and then gets its own company only (`?customerId=`
  ignored; no company id, 403); staff need the Technical Office read gate of
  `GET /api/technical-office/requests` (`assertCanProcessTechnicalOffice`; that list already returns each request's
  approved cable) and the Technical Office work capability the route already used for its scope
  (`customCableActorFrom().canWorkTechnicalOffice`: the Technical Office engineer and manager roles, the system
  administrator, or the Technical Office permission flag), otherwise 403. Their list keeps the organisation scope it had
  (manager and administrator every company, supervisors their teams, engineers their own work) and `?customerId=`
  narrows it. No screen calls this route. Tests: `src/server/cableCatalogAccess.test.ts` (pure, run, pass) and
  `src/server/cableCatalogAccess.db.test.ts` (DB, written, not run here).
  **Behaviour change by role** (each role of `INITIAL_ROLES` in `src/domain/permissionCatalog.ts`, checked with the
  role's own permission codes): still allowed: System Administrator (`SYSTEM_ADMINISTRATOR`), Technical Office Manager
  (`TECHNICAL_OFFICE_MANAGER`) and Technical Office Engineer (`TECHNICAL_OFFICE_ENGINEER`). A Technical Office
  supervisor is not a role but a team position (`OrgPosition` `SUPERVISOR`, `src/domain/orgStructure.ts`) held by a
  user with one of those Technical Office roles, so supervisors keep access, scoped to their teams. Now refused with
  403 (before they got every company's list): Sales Representative, Sales Manager, Procurement User, Procurement
  Manager, Planning User, Finance User, Finance Manager, Costing User, Costing Manager, Report Viewer, Auditor, and an
  internal user holding the Customer User role. A custom role passes only if it carries both the Technical Office
  processing permissions and the Technical Office work flag.
- **Decisions for Ehab (raised by Q2, not changed)**:
  - (A) Should Sales (Sales Representative / Sales Manager) or the Auditor keep read access to the approved custom
    cables list? Today only the Technical Office roles and the administrator have it; giving it back to Sales or the
    Auditor means adding those roles to the staff gate in `approvedCustomCablesAccess`.
  - (B) Should customers see the `bomStructure` and `designParameters` of their own approved custom cables? The list
    returns them as stored today; hiding them means a customer-specific projection of each row.
  - (C) On `GET /api/cables/search`, should customers drop the own-company code text narrowing and get exactly the v2
    catalog visibility (GLOBAL + own CUSTOMER_ONLY + ASSIGNED_ONLY policy, with no code text filter)? Today the code text
    filter is kept on top of that visibility; it only hides cables (GLOBAL cables whose code does not contain the
    company code), it never shows another company's cable.
- **Report only (found by the Q2 review, not changed, outside Q2)**:
  - `/api/master/cables` (customer branch, `src/server/masterDataRoutes.ts` lines 280 and 286) applies neither the
    `CUSTOMER_PORTAL:CATALOG:VIEW` permission nor the ASSIGNED_ONLY catalog policy for customers.
  - Resolved by A6: `customerCatalogScopeFor` (`src/server/customerCatalogScope.ts`) now reads the catalog policy
    whatever the company's status, so a deactivated ASSIGNED_ONLY company stays restricted.
  - Partly resolved by A6: a signed token whose user row no longer exists keeps the claims it was signed with until
    it expires (`src/server/auth.ts`, `hydrateActorFromDatabase`). A6 refuses such a token when it is a customer token
    bound to a session (every token the sign-in issues carries a session id); a token without a session id (unit
    tests, Increment 1-11 tokens) keeps its claims as before.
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

## A6: inactive customer company (Ehab's decision, 19 Dec: Option 1 + always apply restrictions + server-side quotation refusal)

**What changed** (shared rule in `src/server/customerCompanyStatus.ts`; nothing is deleted or switched off on a user):
- **The company status controls access.** A customer link counts only when the link is ACTIVE and its company is
  ACTIVE (`ACTIVE_COMPANY_LINK`), everywhere a customer's company is read: per-request sign-in hydration
  (`src/server/auth.ts`), the customer scope (`src/server/customerScope.ts`), `getMe` and the sign-in response
  (`src/server/identityService.ts`), portal permissions (`src/server/customerPortalPermissions.ts`) and the owner
  check (`src/server/customerPortalRoutes.ts`). A user of an INACTIVE company resolves to no company, so the P4 gate
  answers 403 on every customer endpoint, also for tokens issued before the deactivation (each request re-reads the
  database).
- **Routes outside the company gate** (A6 review round 1): `GET /api/notifications`, `/catalog`, `POST /:id/read`,
  `POST /read-all` (`src/server/notificationRoutes.ts`), `GET /api/auth/me` (`src/server/identityAuthRoutes.ts`) and
  the live stream `GET /api/live/stream` (`src/server/live/liveRoutes.ts`) check neither company scope nor portal
  permission, so they call `refuseIfCompanyInactive` (`src/server/companyInactiveGuard.ts`) and answer a customer of
  an INACTIVE company with 403 `{ code: 'COMPANY_INACTIVE', error: "Your company account is inactive. Contact your
  account manager." }` (fails closed if the check errors; staff are never refused). On a 403 from /me the app's
  session restore fails and it signs the user out; the clear message shows at the next sign-in attempt. An open live
  stream ends at its next re-check after the deactivation (a passing database error during that re-check also ends a
  customer's stream; the browser reconnects).
- **One gate for every /api request** (A6 review round 2): `createCompanyInactiveGate` is mounted in `server.ts` on
  `/api` before every router. A verified token whose user type is customer, whose company is INACTIVE, gets 403
  `COMPANY_INACTIVE` on every path except `/api/auth/login`, `/refresh-token` (both refuse with COMPANY_INACTIVE
  themselves), `/logout`, `/forgot-password`, `/reset-password` and the health endpoints. This covers routes that
  let customers through without a company check (master data reads and drum tools, `/api/v2/workflows/my-tasks`,
  the v2 platform reads, `POST /api/ai/assistant`, `POST /api/auth/change-password`). Staff tokens and requests
  without a token cost no database read and pass to the route, which checks sign-in as before. The per-route
  guards above stay as a second line. Gated customer endpoints answer with the gate's 403 first.
  Two expected answers for the verification run: the gate reads the signed token, not the session, so a revoked but
  unexpired token of such a customer gets 403 COMPANY_INACTIVE rather than 401 (still refused); and because the check
  fails closed, a passing database error gives a customer 403 COMPANY_INACTIVE for that request.
- **Sign-in and refresh** of a customer user whose company is INACTIVE (an ACTIVE link to an INACTIVE company and no
  ACTIVE link to an ACTIVE company) are refused with 403 `COMPANY_INACTIVE` and the message "Your company account is
  inactive. Contact your account manager." The check comes after the password, so only the account owner learns the
  company status; the refresh session is revoked; both refusals are audited (`LOGIN_FAILURE`, `REFRESH_REFUSED`).
- **A user linked to two companies**: a link to an INACTIVE company does not count. One INACTIVE and one ACTIVE: the
  user resolves to the ACTIVE company and keeps working there. Both INACTIVE: no company, sign-in refused, 403.
  Several ACTIVE companies: unchanged (ambiguous, 403).
- **Tokens without a database row**: a customer token bound to a session whose account cannot be read back now gets
  no access (fail closed). The no-database demo mode is unchanged (no database, no hydration), and test tokens with
  no session id keep their claims as before.
- **Customer notifications stop** for users of an INACTIVE company: the recipient queries of
  `orderReleaseNotifications.ts`, `standardWorkflowNotifications.ts`, `workflowNotificationService.ts` (customer,
  user and role audiences) and the "Offer ready" notice in `v2QuotationRepository.ts` leave them out (in-app and
  e-mail), and `createUserNotification` (`userNotificationService.ts`) skips such a recipient as a backstop (also for
  role fan-out). Staff notifications are unchanged.
- **Restrictions always apply** (`src/server/customerPolicyLookups.ts`): the catalogue (`customerCatalogScope.ts`),
  drums (`v2DrumPlanRepository.ts`), accessories and shipping (`customerPortalRoutes.ts`) read the company's policy
  whatever its status (before, an INACTIVE company fell back to the open lists).
- **Server-side quotation refusal**: every path that creates an inquiry, RFQ, quotation, offer version or direct order
  for a company refuses an INACTIVE company with HTTP 409 `CONFLICT`, message "Activate customer before quoting"
  (`details.reason = CUSTOMER_INACTIVE`): `createInquiry` (customer, Sales RFQ / New Quotation, CRM),
  `createQuotationFromInquiry`, `createQuotationRevision`, `createV2Inquiry`, `createV2QuotationDraft` (also the
  VIP Calculate and Sales workbench drafts), `reviseV2Quotation` (also the custom-cable revision),
  `copyInquiryAsNew`, `copyInquiryToNewVersion` (staff new version and customer revision), `createDirectMtsSalesOrder`
  and the RFQ intake commit (`rfqIntakeRoutes.ts`). Existing records stay readable for staff. Commitments, sales
  orders and agreements made from an already approved quotation are not changed.
- **Staff and administrators** keep the company's history (inquiries, quotations, clarification threads, audit).
- **Reactivation** (`setCustomerActive`, Activate) restores the same users, links and portal permissions; nothing is
  recreated. Deactivation and reactivation were already audited (`DEACTIVATE_CUSTOMER` / `ACTIVATE_CUSTOMER`, actor,
  company id, old and new status); the DB test checks both.
- **Changed: Deactivate always deactivates** (Ehab, 19 Dec: "verify that deactivating a company never deletes its
  record or user links, whether it has historical data or not"). The Customer Master button, now labelled
  **Deactivate** (`src/components/internal/CustomerMasterAdminPanel.tsx`, list row and edit form), calls
  `DELETE /api/admin/customers/:id` → `deleteOrDeactivateCustomer` (`src/server/customerAdminRepository.ts`), which now
  only sets the company INACTIVE through `setCustomerActive` (audited `DEACTIVATE_CUSTOMER`) and answers
  `{ action: 'deactivated', deactivated: true, reason, customer }`. Before, a company with no inquiries, quotations,
  container studies, commitments or sales orders was hard-deleted with its delivery combinations, addresses, contacts,
  external mappings and all its CustomerUser links (and, by cascade, their portal permissions). That hard delete is
  removed; no new delete feature was added. The company record, its user links and their permissions, addresses,
  contacts, external mappings, delivery combinations and history all stay, with or without history; Activate restores
  access. The confirm text is now "Deactivate this customer? Its users lose portal access until it is activated
  again. Nothing is deleted." and the Audit / Status help text says the same (the old "Hard delete is refused when
  inquiries exist" is gone). `setCustomerActive` and `deleteOrDeactivateCustomer` take an optional data-access
  argument (Customer table and audit writer only) so a test can prove no delete is called. No other server path
  deletes a Customer or CustomerUser row as part of deactivation: the remaining `deleteMany` calls on
  `customerUserPermission` (`updateCustomerUserPermissions` and the owner's permission edit in
  `customerPortalRoutes.ts`) replace one user's permission list when it is edited, and the Customer / CustomerUser
  deletes in `scripts/seed/demoMasters.ts` and `scripts/parity/seed-auth.mjs` are seed and parity set-up scripts;
  none was changed. `scripts/parity/run-full-parity.mjs` still names its `DELETE /api/admin/customers/:id` check
  "Hard Delete Customer" (it compares two servers' answers; both now deactivate); the label was left as it is.

**Not changed, for Ehab's decision:**
- **Assigning a user to an INACTIVE company** is still allowed (`assignUserToCustomer`); the user gets no access until
  the company is activated. The one-company rule still counts an ACTIVE link to an INACTIVE company, so such a user
  must have that link deactivated before being assigned to another company.
- `customerReplyOnBehalfService.ts` (B2: Sales records a reply only for a customer with no active portal user) still
  counts the portal users of an INACTIVE company as portal users. The admin security view
  (`securityAccessService.ts`) and the legacy migration (`customerMigration.ts`) still list every ACTIVE link.

**Tests:** `src/server/customerCompanyStatus.test.ts` (pure, run, pass; it also proves with a recording fake
database that Deactivate, for a company with and without history, reads and updates only the Customer row and calls
no delete, plus a source guard) and `src/server/inactiveCompanyAccess.routes.db.test.ts` (DB, written and
typechecked, not run here: no Prisma engine; it includes Deactivate through `DELETE /api/admin/customers/:id` for a
company with users and no history and for one with history: the record, link, permissions, contact and address stay,
the audit row is written, sign-in is refused, and Activate restores the same user, link and permissions).
The P4 test's customer endpoint list moved to `src/testSupport/customerEndpoints.ts`, shared by both DB tests.

## B3 and B4: Sales owner steps and the region of Approve pricing (Ehab's approval, 19 Dec)

Ehab's words: B3 "missing quotation-owner authorization for Create draft, Price, Issue and Create Sales Order, while
preserving the legitimate Sales Manager approval exceptions"; B4 "D2 approval not restricted to the region".

**B3: what changed.** On a Sales quotation (the same scope as the D2 approval, `salesPricingApprovalApplies`: a record
Sales created, or any version sent on the Technical Office path), Create draft, Price (also Price again), Issue and
Create Sales Order (and **Revise**, which makes a new offer draft: review round 1) are refused with **403** unless the user is the quotation's **Sales owner** (read as D2 reads
owners: `loadQuotationSalesOwners` over every version of the same customer) or a **Sales manager / system
administrator**. Words: "Only the quotation's Sales owner or a Sales manager can create the offer draft." (… price the
offer / issue the offer / create the Sales Order). Fail closed: a user the server cannot name is refused ("We could not
tell who you are. Sign in again to …"), and without a database nobody counts as an owner. An Eland (VIP) inquiry, a
customer's inquiry never sent on the path, and the automatic VIP Calculate / Standard workflow steps (which call with
their own bypass, `createV2QuotationDraftForVipCalculate`, `persistV2QuotationPricingForVipCalculate`) are unchanged.
Rule: `src/domain/salesOfferOwnerRule.ts`; server guard: `src/server/salesOfferOwnerGuard.ts`.

Entry points covered (each calls the guard):
- Create draft: `createV2QuotationDraft` (`src/server/v2QuotationRepository.ts:511`; route `POST /api/v2/inquiries/:id/quotation`,
  and the Sales workbench's Generate `POST /api/sales-workbench/:id/quotation/generate` through it); the legacy
  `createQuotationFromInquiry` (`src/server/commercialRepository.ts:2315`; `POST /api/inquiries/:id/quotation` and
  `POST /api/quotations`, which now answer FORBIDDEN with 403 as well; a V2 inquiry is still refused there first with
  CONFIGURATION_REQUIRED).
- Revise (a new offer draft, so the Create draft step; review round 1): `reviseV2Quotation`
  (`v2QuotationRepository.ts:1672`; `POST /api/v2/inquiries/:id/quotation/revise`, and the custom-cable
  `POST /api/custom-cables/inquiry/:inquiryId/revise-quotation` through it, `reviseQuotationWithReadyCustomCables`,
  which writes nothing before it) and the legacy `createQuotationRevision` (`commercialRepository.ts:2470`;
  `POST /api/quotations/:id/versions`, which now answers FORBIDDEN with 403, not 500). Only on a Sales quotation
  (`salesPricingApprovalApplies`); an Eland (VIP) inquiry revises as before. Each check runs before anything is written.
- Price: `persistV2QuotationPricing` (`v2QuotationRepository.ts:725`; `POST /api/v2/inquiries/:id/quotation/price`,
  Price and Price again) and the legacy `priceQuotation` (`src/server/commercialPricingRepository.ts:650`;
  `POST /api/quotations/:id/price`, 403 through `legacyQuotationPriceErrorResponse`).
- Issue: `issueV2Quotation` (`v2QuotationRepository.ts:1394`; `POST /api/v2/inquiries/:id/quotation/issue`, and the
  workbench's Send through it).
- Create Sales Order: `createSalesOrderForInquiry` through `SalesOrderCreationDeps.assertCanActOnQuotation`
  (`src/server/salesOrderCreationService.ts`, `src/server/salesOrderCreationDeps.ts:59`): `POST /api/inquiries/:id/sales-order`
  and the legacy `POST /api/sales-orders/from-quotation/:id` (403 UNAUTHORIZED, details.reason NOT_SALES_OWNER). The
  legacy commitment paths that also make a Sales Order of a quotation (`src/server/commercialCommitmentRepository.ts`):
  `createSalesOrderFromCommitment` (:606), `createSalesOrderFromApprovedQuotation` (:1426, before the commitment is
  made), `approveAndReleaseQuotation` as DIRECT_ORDER (:1578, before anything is approved) and `createAgreementRelease`
  (:1154); their routes answer 403.
- The quotation-flow routes (`src/server/quotationFlowRoutes.ts`) take none of the four steps.

**B3: checked again inside the write (review round 1).** A Change owner can land between the first check and the
write. So Price (V2 and legacy), Issue and Create Sales Order check the owner a second time **inside their write
transaction**, after locking the quotation row and then every version of the quotation (the rows Change owner and
Take ownership lock, in the same id order): `salesOfferOwnerRefusalInTx` in `src/server/salesOfferOwnerGuard.ts`,
called from `lockQuotationForSalesPrice` / `lockQuotationForSalesIssue` (`src/server/salesPricingApproval.ts`; V2
`persistV2QuotationPricing`, legacy `priceQuotation`, `issueV2Quotation`), from `prismaSalesOrderCreationDeps.persist`
(`src/server/salesOrderCreationDeps.ts:83`, both Sales Order routes) and, by inquiry id, from the transactions of the
legacy `createSalesOrderFromCommitment` (`commercialCommitmentRepository.ts:684`; the Sales Order from an approved
quotation and approve-and-release as a direct order reach it) and `createAgreementRelease` (:1294). A Change owner
that committed first is seen (the replaced owner gets 403 and nothing is written); one that comes later waits until
the step has committed. The automatic VIP Price (its bypass) does not re-check, as it does not check.

Exceptions kept (the ones the code already gave a Sales manager, and a system administrator, over a quotation they do
not own; no new one was invented):
- Sales workbench Generate / Send: `MANAGER_ROLES = ['SALES_MANAGER', 'SYSTEM_ADMINISTRATOR']`
  (`src/server/salesWorkbenchService.ts:36`) and "Only the assigned Sales user or a Sales manager can do this."
  (`salesWorkbenchService.ts:196`, which then calls `createV2QuotationDraft` / `issueV2Quotation`, :197-198).
- Record customer reply / Close as lost: `isSalesManager = SALES_MANAGER || SYSTEM_ADMINISTRATOR`
  (`src/server/customerReplyOnBehalfService.ts:69`; `src/domain/customerDecisionOnBehalf.ts:100`, :107, :225).
- Copy to new version on the path: `copyOnPathRefusedReason` (`src/domain/quotationFlow.ts:506`).
- Change owner: `canChangeSalesOwner` (`src/domain/quotationSalesOwner.ts:100`).
- Approve pricing (D2, unchanged by B3): a Sales manager or an administrator approves a quotation they do not own
  (`src/domain/salesPricingApproval.ts:89`).
So the system administrator exemption in the earlier unreviewed WIP is **kept**: the existing code already lets an
administrator take these steps (workbench Generate / Send) and the sibling Sales-manager actions on a quotation they do
not own. A Sales manager is not limited to their region for B3 (none of the existing exceptions is).

**B3: screens.** `GET /api/v2/inquiries/:id/quotation` now also answers `offerOwner: { applies, canAct, refusedReason }`
for staff (never for a customer). The offer panel (`QuotationSectionV2`, also on the Sales quotation page) shows
Create draft, Price, Price again, Issue and **More → Revise** (review round 1) disabled with the server's line ("Only the quotation's Sales owner or a Sales
manager creates, prices and issues this offer and creates its Sales Order."); the Sales quotation page's header shows
the offer step and **Create Sales Order** disabled with the same line (said once); the register page's Create Sales
Order button (`CreateSalesOrderButton`) does the same, its hook asking the server only for a Sales quotation
(`useCreateSalesOrder`). Eland (VIP) records keep every button. The Sales workbench drawer's Create Sales Order
(`SalesRequestDrawer`) is not mirrored: the server refuses it with the same words. The read names the inquiry by its
exact id, else the newest version with that number (`findSalesOfferInquiry`, `orderBy versionNo desc`; review round 1).

**B4: what changed.** Approve pricing (V2 `approveV2Quotation`, legacy `approveQuotationPricing` and
`approveCommercialQuotation`, which all ask `salesPricingApprovalFor`) is, after the D2 rule allows it, limited to the
Sales managers of the quotation version's region: `salesManagersInRegion` (`src/server/salesPricingApproval.ts`), the
active, unlocked Sales managers in an active Sales team of that region, **and no others** (review round 1 removed the
fallback the approval used to share with the bell). A Sales manager of another region gets 403: "This is a Local
quotation. Only a Sales manager of the Local region approves its pricing." (refusedCode OTHER_REGION). When the region
has **no** such Sales manager, every Sales manager is refused with 403: "No Sales manager of the Local region is set
up. An administrator approves it." (refusedCode REGION_NO_MANAGER); an administrator approves it. The bell
(`salesManagersForRegion`) builds on the same in-region query and keeps its fallback (see below). The re-check inside the
approval's transaction reads through the transaction. An administrator is not limited (D2 lets an administrator
approve); the D2 rule (nobody approves a quotation they own or priced) still comes first. Pure rule:
`salesPricingRegionRefusal` in `src/domain/salesPricingApproval.ts`.

**B4: unknown region (my choice, for Ehab to confirm).** A quotation version with no market region is **refused for
every Sales manager** (fail closed, REGION_UNKNOWN: "This quotation has no market region, so a Sales manager cannot
approve its pricing. An administrator approves it."); an administrator approves it. Why: a version cannot be sent to
the Technical Office without a region and its region is then fixed, so on the normal path every priced Sales quotation
has one; a quotation without one is old or off-path data, and the brief asked to fail closed. Difference from the bell,
left unchanged: for such a quotation the bell still tells every active Sales manager (they then see the refusal line
instead of Approve pricing). If Ehab prefers, the bell can be made to match (tell nobody, or the administrators); that
is a notification change and was not made.

**B4: the bell, expected behaviour (review round 1, documented, not changed).** The bell still tells **every active
Sales manager** when a priced quotation has no market region, or when its region has no active, unlocked Sales manager
in an active Sales team (`salesManagersForRegion`'s fallback). Every one of them is then refused Approve pricing
(REGION_UNKNOWN or REGION_NO_MANAGER) and sees the refusal line on the offer panel instead of the button; an
administrator approves. This is expected, not a defect: the bell says that something waits, and the line says who
approves it. Changing who the bell tells is a notification change outside this task.

**B4: screens.** No new button logic: the server's refusal comes back on `pricingApproval` (refusedReason,
refusedCode OTHER_REGION / REGION_UNKNOWN / REGION_NO_MANAGER) and the offer panel and the Sales page header show it on the waiting line
instead of Approve pricing.

**Tests.** Run here, pass: `src/domain/salesOfferOwnerRule.test.ts`, `src/server/salesOfferOwnerGuard.test.ts`
(guard with a fake owners loader for all four steps, the exceptions, VIP / customer inquiry not covered, fail closed,
Create Sales Order service and its route 403 / 201), `src/domain/salesPricingRegion.test.ts`,
`src/server/salesPricingRegion.test.ts` (salesManagersInRegion's query with no fallback, the bell's fallback, same / other /
unknown region, a region with no Sales manager (REGION_NO_MANAGER), administrator,
D2 first, VIP not covered, through `salesPricingApprovalFor` and `assertCanApproveSalesPricing` with a fake reader),
`src/domain/salesQuotationPageOwner.test.ts`, the jsdom tests
`src/components/cable-configurator/v2/components/QuotationSectionV2.offerOwner.dom.test.tsx` and
`src/components/sales-quotation/SalesQuotationHeader.offerOwner.dom.test.tsx`, and `src/server/v2QuotationRead.routes.test.ts`
(offerOwner for staff, never for a customer). Review round 1 added, run here and pass:
`src/server/salesOfferOwnerGuardOrder.test.ts` (reads the server sources: every Create draft, Revise, Price, Issue and
Create Sales Order entry point, the legacy commitment paths, the workbench Generate / Send and the custom-cable revise
call the guard before their first write, and the in-transaction re-checks sit after the row lock and before the first
write in the transaction; removing any guard call fails a test; the routes answer 403, not 500) and
`src/server/salesOfferOwnerTx.test.ts` (with a fake transaction: the replaced owner is refused after a Change owner,
the new owner and a Sales manager go on, the versions are locked before they are read, VIP not covered, fail closed;
the Price and Issue write locks and the by-inquiry-id re-check of the legacy Sales Order transactions; the read naming
the exact version, else the newest), and the Revise cases of the jsdom panel test. Written and typechecked, not run
here (no Prisma engine): `src/server/salesOfferOwnerRegion.db.test.ts` (with round 1: V2 Revise refused, a Change
owner seen by the Price / Issue write locks and by the Sales Order persist, REGION_NO_MANAGER) and
`src/server/salesOfferOwnerLegacy.db.test.ts` (legacy Create draft by the service and both routes, legacy Revise and
approve-and-release as DIRECT_ORDER: 403 and nothing written; the owner and a Sales manager keep them). Two DB tests whose unteamed Sales manager approves a Local quotation
(`src/server/quotationFlowCostingDone.db.test.ts`, `src/server/salesQuotationWriteLocks.db.test.ts`) now put that
manager in a Local Sales team first (new fixture `joinSalesTeam` / `deleteSalesTeams` in
`src/server/costingDoneTestFixture.ts`), because with the seeded Local Sales manager in the database B4 would refuse
them; nothing else in those tests changed.

## Bugs B1 and B2: VIP Custom Cable Take and the Sales return buttons (Ehab's approval, 19 Dec)

Ehab's words: B1 "VIP Custom Cable Take always refused."; B2 "Sales Return buttons calling a nonexistent route.";
"Positive and negative regression tests for each." (Not the earlier round's B1 "Sales list filters" / B2 "customer
reply" packages above.) Scope frozen: only these two bugs; no workflow or commercial rule changed.

**B1: what was wrong and which side was the bug.** The VIP Custom Cables build page
(`src/components/technical-office/vip-cables/VipCableBuildCard.tsx`) showed **Take** on a cable in Submitted or
Returned to Technical Office, and the page posted `take`. The server always refuses `take`
(`src/domain/customCableWorkflow.ts`, `case 'take'`: "Self-claiming requests is disabled; a Technical Office manager or
supervisor must assign the request."). The evidence says the refusal is intended and the button is the bug:
- c129162 (15 Dec, "enforce Option A take") replaced the old engineer Take with that refusal on purpose ("Gate 4
  (Option A): engineers never self-claim from the pool; managers/supervisors assign work") and updated its tests
  (`src/domain/customCableWorkflow.test.ts`: engineers and managers never take).
- The Take button came later (e7391f9, 17 Dec, WP-G build page) and was only tested against a mocked server.
- The rest of the app already follows assignment: TESTING_GUIDE 10.4 row 5 ("An Eland custom cable request (VIP):
  Assign to an engineer; the engineer sees it under VIP Custom Cables"); the Technical Office Incoming page offers no
  Take on a VIP row (`src/components/quotation-flow/managerPages.dom.test.tsx`: "VIP is assigned"); the custom cable
  queue and drawer offer only Assign (`canOfferTakeOrAssign`, Tech Lead / supervisor); engineers see only what they
  hold (Option A scope, FAILING_TESTS_REPORT row 9).

**B1: the fix (screens only; the server rule is unchanged).** The Take button is gone. On an unheld cable in
Submitted / Returned to Technical Office the card now shows the real action
(`src/components/technical-office/vip-cables/VipCableAssignControl.tsx`): a Tech Lead or supervisor (`GET /api/org/me`
`isSupervisor`, which is true for the Technical Office manager, an administrator and a team supervisor) gets
**Assign to…** with the engineers of their teams (`GET /api/org/team-engineers`); choosing one posts `assign`
("TCR-… is assigned to <name>.") and the page reloads with the cable in design. Everyone else sees "Waiting for the
Tech Lead or a supervisor to assign this cable." (a supervisor with no engineer to assign sees "No engineer of your
teams is available to assign this cable to."). Server checks for Assign are the existing ones
(`transitionCustomCable` `case 'assign'` and `transitionCustomCableRequest`): Tech Lead / supervisor only, an
engineer is required and must be an active engineer of a Technical Office team (supervisors: their own team), only
Submitted / Returned / In review, organisation scope, and a guarded write so a request changed meanwhile is refused
with CONFLICT. Take stays routed and refused for everyone (403). Data for the control: `useVipCableBuild` (the page's
one hook); the display rule `awaitsAssignment` is in `src/domain/customCableQueueRules.ts`.

**B2: what was wrong.** The Sales drawer of a custom cable back from Costing
(`src/components/custom-cable/CustomCableRequestDrawer.tsx`, Sales → Customer requests → "Custom cables back from
Costing") posts `sales_return_to_costing` / `sales_return_to_to` to `POST /api/custom-cable-requests/:id/:action`, but
that route's action list (`src/server/customCableRequestRoutes.ts`) did not include them, so both buttons always got
404 "Unknown action". The state machine already had both transitions.

**B2: the fix (server).** Both actions are added to the route's list (`STAFF_TRANSITION_ROUTE_ACTIONS`, exported with
`isStaffTransitionRouteAction`). Every rule stays in the existing state machine and repository: Sales only
(`SALES_REPRESENTATIVE`, `SALES_MANAGER`, or the legacy Sales module flag), only on a request in Sales ready or Customer
notified, a reason is required (blank counts as none); Return to Costing → Costing in progress, Return to Technical
Office → Returned to Technical Office, no holder in both; the reason is saved as the request's last reason, a history
row and an audit event (`CUSTOM_CABLE_SALES_RETURN_TO_COSTING` / `_TO_TO`) are written; the guarded write refuses a
request changed meanwhile (CONFLICT). Customers are refused by the route (403), unknown actions still get 404. The
drawer's buttons were already correct and are unchanged.

**Observations, not changed (outside the frozen scope).** (1) Which Sales users may return: changed in the review
round below (the workbench's owner rule); who may see and notify a Sales-ready / customer-notified custom cable is
unchanged (any Sales user; no Sales-team scope on these states, as for Notify Customer). (2) A return from Customer notified does not withdraw the offer already sent to the customer;
that is the existing state machine's design. (3) The Sales return reason is not checked for English-only text (the
Costing returns are not either). Ehab decides if any of these should change.

**Tests.** Run here, pass: `src/domain/customCableTakeAndSalesReturn.test.ts` (Take refused for every role in every
state; Assign allowed for the manager / administrator / own-team supervisor, refused for engineer, Sales, Costing,
customer, other team, no engineer, wrong states; the build page's display rule; Sales return allowed for Sales in both
states, refused for every other role, every other state and a blank reason), `src/server/customCableSalesReturnRoute.test.ts`
(the route lists both actions; every routed action is known to the workflow; a Sales user reaches the workflow
instead of "Unknown action"; not signed in 401, customer 403, unknown action 404; Take reaches the workflow's refusal),
the jsdom tests `src/components/custom-cable/CustomCableRequestDrawer.salesReturn.dom.test.tsx` (both buttons ask for
a reason, post the routed action with the trimmed reason, show the outcome; a server refusal is shown and nothing
moves; not offered outside Sales states) and `src/components/technical-office/vip-cables/VipCableBuildPage.dom.test.tsx`
(its old Take case, which only passed against a mocked server, is replaced: an engineer gets no Take and no Assign and
the waiting line; a Tech Lead assigns and the cable becomes buildable). Written and typechecked, not run here (no
Prisma engine): `src/server/customCableTakeAndSalesReturn.db.test.ts` (Take refused and nothing changed; manager
assigns; engineer cannot; nobody assigns past review; two assigns at once never write from the same snapshot; Sales
returns with reason, history and audit; other roles, other states and a blank reason refused with nothing changed).

### B1/B2 review round 1 (Opus: CHANGES REQUIRED; controller decisions applied, 20 Dec)

Ehab's rule: "All tenant and ownership checks must be enforced server-side and fail closed." Scope frozen.

**1. MAJOR, fixed: the drawer's Sales returns had no ownership check.** `sales_return_to_costing` /
`sales_return_to_to` through `POST /api/custom-cable-requests/:id/:action` checked only the Sales role, the state and
the reason. `transitionCustomCableRequest` (src/server/customCableRequestRepository.ts) now applies the Sales
workbench's rule to both, after the state machine and before anything is written
(`src/server/customCableSalesReturnAccess.ts`, rule `salesMayReturnCustomCable` in `src/domain/salesWorkbench.ts`,
which shares `isSalesHolderOrManager` with the workbench's `salesActionsFor`):
- a Sales manager or system administrator, as `resolveSalesActor` decides it (the workbench's own helper);
- otherwise the inquiry's `salesAssigneeUserId`;
- on an inquiry nobody holds in Sales, a rep whose Sales team owns the inquiry's customer (`ownedCustomerIdsOf`, as the
  workbench's `loadVisible` reads it);
- everyone else is refused with 403 FORBIDDEN "Only the assigned Sales user or a Sales manager can do this." (the
  workbench's message). Fail closed: a request with no inquiry, or an inquiry that cannot be read, is refused for a
  rep (a Sales manager may still return it); without a database nothing is read and only a manager passes.
- Inside the write transaction the inquiry row is locked (`FOR UPDATE`, before the request row: the order the
  workbench's own return locks them in) and the rule is checked again, so a Sales assignment that commits in between
  wins (refused), and one that comes later waits; a changed customer answers CONFLICT.
- Note: the state machine still refuses a system administrator who has no Sales role (`canWorkSales`) before this
  check runs; that is unchanged.
- The difference to the workbench, by the controller's decision: on an unheld inquiry the workbench lets only a Sales
  manager return; the drawer also lets a rep whose team owns the customer return.
- The drawer does not mirror the rule: it has no data on the inquiry's Sales holder or team, so it shows both Return
  buttons to every Sales user in a Sales state and shows the server's refusal (no rule in JSX).

**Side effects differ from the workbench return (existing state-machine behaviour, left for a later decision).** The
drawer return moves only the custom cable request (state, no holder, last reason, history row, audit
`CUSTOM_CABLE_SALES_RETURN_*`). The workbench return (`performSalesAction` → `returnUpstream`) also closes the inquiry
in Sales (`salesOutcome` RETURNED with the reason, Sales assignee cleared), moves every custom cable of the inquiry in a
Sales state, and sends the SALES_RETURNED_TO_COSTING / SALES_RETURNED_TO_TO notifications. None of these side effects
was changed. Also existing behaviour, not changed: returning from Customer notified does not withdraw the offer already
sent to the customer, and the Sales return reason is not checked for English-only text.

**2. MINOR, fixed: the VIP assign control had no loading or error state.** `useVipCableBuild` swallowed a failed
`GET /api/org/team-engineers` and, while `GET /api/org/me` loaded, a Tech Lead saw the waiting line. The hook now
returns `assignLoading` and `assignError` (org/me through the new `useOrgMeState` in
`src/components/technical-office/useOrgMe.ts`; `useOrgMe` keeps its old behaviour for its other callers).
`VipCableAssignControl` renders nothing while loading and shows the failed call's message (role alert) instead of a
guess.

**3. Note only: the assign list can be wider than what the server accepts.** The list comes from
`GET /api/org/team-engineers` (`listAssignableEngineers`): a team-position MANAGER without the
TECHNICAL_OFFICE_MANAGER role, and a supervisor's list may include team members who are not ENGINEER. The server's
assign check refuses those with its own message, which the page shows. Existing behaviour, copied from
CustomCableQueue; not changed.

**4. Nit, fixed.** In `src/server/customCableSalesReturnRoute.test.ts` the Take case is renamed to what it proves
without a database: Take is routed (never 404 "Unknown action"); it now asserts the answer is DB_UNAVAILABLE /
NOT_FOUND. The workflow's refusal of Take is proved in the domain and DB tests.

**5. Nit, fixed.** The drawer's jsdom test header says it mocks the server and that the route test is the regression
proof.

**Tests of this round.** Run here, pass: `src/server/customCableSalesReturnAccess.test.ts` (16: the rule; holder
allowed; another rep refused, also when their team owns the customer; Sales manager and administrator allowed without
reading; owning team on an unheld inquiry; no inquiry / unreadable inquiry refused; customer, engineer and Costing
refused; 403 mapping; the in-transaction re-check with a fake transaction: lock, holder changed, inquiry gone,
customer changed = CONFLICT, released inquiry; the repository source runs the check before the transaction and the
re-check after the user locks and before the request lock / guarded write), the renamed route test (6),
`VipCableBuildPage.dom.test.tsx` (9, three new: held org/me shows nothing then Assign; failed engineer list shown;
failed org/me shown), `CustomCableRequestDrawer.salesReturn.dom.test.tsx` (one new: the server's owner refusal is
shown, nothing moves), and the related `salesWorkbench.test.ts`, `customCableTakeAndSalesReturn.test.ts`,
`liveScreens.dom.test.tsx`, `managerPages.dom.test.tsx`. Written and typechecked, not run here (no Prisma engine):
`src/server/customCableSalesReturnOwner.db.test.ts` (repository and route: another rep 403 and nothing changes, the
assigned rep 200, a Sales manager 200, a customer 403, the owning team on an unheld inquiry, no inquiry, holder changed
before the write), and the updated `customCableTakeAndSalesReturn.db.test.ts` (its Sales requests now sit on an inquiry
the Sales user holds).

## Final verification on Ehab's machine (Ehab's item 7)
On the final commit, after the setup (steps 1-9 below), in this order; the commands are in TESTING_GUIDE section 8.7:
1. **The full DB suite**: `npm run test:full` on `energya_dev`.
2. **The full e2e button suite**: `fresh.sh` on `eland_e2e`.
3. **The Sales-to-Issue path**: the e2e checks of `salesSendTO`, `salesOfferHeader`, `fullPathApproved`,
   `fullPathNewCable` and `r2ManagerApprovePricing` pass, and the path once by hand (TESTING_GUIDE 10.1 rows 2-15 and
   10.2 row 4).
4. **BOM, Drums and Costing data on a fresh database** (`eland_test`): `import:masters` prints Raw Materials 74,
   Cables 432, BOM 4822 (164 skipped, 81 duplicate observations), Drums 103; the SQL counts match; a second
   `import:masters` changes no entity count and adds no BOM link, while the raw material, cable and drum links grow by
   exactly +74 / +432 / +103 (that batch's provenance and rollback record, not duplicate data; X1b, block 13, and
   TESTING_GUIDE section 8.7 part 4); `importCostSheetMasters.ts --apply` leaves one ACTIVE Costing Estimate Setting.
5. **The Eland VIP request list**: the `elandStageTrack` checks pass in the e2e log, and by hand as `customer.vip`
   (TESTING_GUIDE 10.12 rows 1-3).
6. **Typecheck and the production build**: `node scripts/compareTscErrors.mjs` says "No new errors"; `npm run build`
   passes.
7. **Report baseline failures separately from new ones** (TESTING_GUIDE section 8.7): the baseline is the 7239939 run
   above (4266 / 65 / 93 / 43 of 4467 tests; 226 / 238 checks) and the expected-red list: the Import Center tests on
   a database not named `energya_dev`, `importCenter/routes.http` without the C2 workbook, and VIP9 if it fails for
   the D3 reason (`costingPreview` and `costingScrap` are expected to pass since P3). Anything else that fails is new
   unless the same test or check failed in the 7239939 run for a cause other than the ones X1, X2, X3, P1, P3 and the
   setup notes fixed (SM10b and the DB copy-notice check are expected green after P1).

## Steps for Ehab in Claude Code (paste into Claude Code on your PC)
Setup:
1. Clone the repository (or unzip the delivered zip) and open a terminal in it:
   `git clone https://github.com/mahmoudshahin1/eland-enterprise-platform.git && cd eland-enterprise-platform`
2. `git checkout technical-office` and `git log -1` (expect the commit named in `MANIFEST.md`).
3. Check the software: `node -v` (22.x), `npm -v`, `psql --version` (16), `git --version`
   (TESTING_GUIDE section 1).
4. `npm ci` (if `registry.npmmirror.com` is slow or blocked:
   `npm ci --registry=https://registry.npmjs.org/ --replace-registry-host=registry.npmmirror.com`).
5. Install jsdom: `npm i --prefix .e2e-work/tools jsdom@31.3.0` (no variable needed; TESTING_GUIDE section 2).
6. Copy `.env.example` to `.env` and fill the placeholders for the **local development database** only; never commit
   `.env` (section 3).
7. Create the local databases `energya_dev`, `eland_e2e` and `eland_test` and their user with `psql`, typing the
   password at the prompt (section 4).
8. Set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` (same value, `energya_dev`) in the shell, then
   `npx prisma migrate deploy`, `npx prisma generate`, `npx prisma migrate status` (section 5).
9. Set `TEST_ACCOUNTS_PASSWORD` and `ADMIN_SEED_PASSWORD` in the shell at hidden prompts (never in a file), then
   `npx prisma db seed`, `npm run import:masters` (keep its four step lines), `npx tsx scripts/importCostSheetMasters.ts`
   (dry run) and the same with `--apply` (after `import:masters`), then `npm run seed:test-accounts` (section 6).

Verification, in the order above:
10. `npm run test:full 2>&1 | tee test-full.log` on `energya_dev`, with both passwords still set (section 8.3). It
    runs migrate, seed, `import:masters` (a re-run is safe) and the account seed again, then the registered suite.
11. Switch `DATABASE_URL` / `DATABASE_URL_UNPOOLED` to `eland_e2e`, prepare it once (migrate, seed,
    `npm run seed:test-accounts`, `npx tsx docs/handoff/e2e/seedContainers.mts`), stop `npm run dev`, start
    `MARKET_PRICE_AUTO_FETCH=off bash docs/handoff/e2e/server.sh`, run `bash docs/handoff/e2e/fresh.sh 2>&1 | tee e2e.log`
    in Git Bash or WSL, then `bash docs/handoff/e2e/stop.sh`; keep `.e2e-work/logs/last-report.json` (section 8.4).
12. Sales-to-Issue: in `e2e.log`, the checks of `salesSendTO`, `salesOfferHeader`, `fullPathApproved`,
    `fullPathNewCable` and `r2ManagerApprovePricing`; then set `DATABASE_URL` / `DATABASE_URL_UNPOOLED` back to `energya_dev` in this shell (TESTING_GUIDE section 4), run
    `npm run dev` and do the path by hand
    (section 10.1 rows 2-15, 10.2 row 4).
13. BOM, Drums and Costing on the fresh `eland_test` (section 8.7, part 4): migrate, seed, `npm run import:masters`,
    the SQL counts, `npm run import:masters` again and the same SQL, then `importCostSheetMasters.ts --apply` and the
    Estimate Setting query.
14. Eland VIP request list: the `elandStageTrack` lines in `e2e.log`; then, with `DATABASE_URL` / `DATABASE_URL_UNPOOLED` set back to `energya_dev` in this shell and `npm run dev`
    running, sign in as `customer.vip` (password: your `TEST_ACCOUNTS_PASSWORD`)
    (section 10.12 rows 1-3).
15. `npx tsc --noEmit -p . > tsc-now.txt` (Windows PowerShell: `npx tsc --noEmit -p . | Out-File -Encoding utf8 tsc-now.txt`,
    because a plain `>` there writes UTF-16 and the comparison would read 0 errors) then `node scripts/compareTscErrors.mjs tsc-now.txt` (expect "No new
    errors", section 8.1); then `npm run build` (section 8.5).
16. Report back, with baseline and new failures in two separate lists (section 8.7): the counts and every failing file
    or check of steps 10 and 11, the results of steps 12-15, anything by hand that differs from the expected result,
    and `npm run manifest -- MANIFEST.md --build "<result of step 15>"`.

This project is not declared fully tested or production-ready until the database tests and the role-based button tests have been run and passed on a real database.
