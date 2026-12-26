# End-to-end button harness

Drives the real built UI in jsdom against a running server, as every role, through the real buttons. The scripts are
**bash** (on Windows run them in **Git Bash** or **WSL**); the steps are Node. No browser is needed: the app bundle runs
in jsdom. Paths come from environment variables with defaults inside this repository (see "Environment"); nothing is
tied to one machine. Full instructions: `docs/handoff/TESTING_GUIDE.md`, section 8.4.

## Files
- `env.sh` (bash) and `e2eEnv.mjs` (Node): the paths and env files below, and the checks every script makes;
  `checkDb.mjs`: refuses unless `DATABASE_URL` may be used.
- `harness.mjs`: the jsdom session (loads the bundled app, signs in, finds and presses buttons, types, reads the page).
- `run.mjs`: runs the named steps (`node run.mjs step1 step2 ...`, or every step of `E2E_ORDER`) and writes
  `<E2E_WORK>/logs/last-report.json`. It only drives the server `server.sh` (or `cleanInstall.sh`) started: it refuses
  unless `DATABASE_URL` passes the e2e guard and the server in `<E2E_WORK>/server.pid` is running, was started on the
  same `E2E_BASE` (`<E2E_WORK>/server.base`) and answers. The ad-hoc helpers `probe.mjs`, `smoke.mjs`, `look.mjs`,
  `explore.mjs` make the same checks.
- `steps/*.mjs`: the steps, one exported function per step (see the table below). `salesPage.mjs`: helpers (not
  steps) for the Sales list and the one Sales quotation page: open a quotation from its list row, its sections, the
  header's steps, the offer panel.
- `build.mjs`: builds the client bundle the harness loads (`node build.mjs [source dir] [out dir]`, defaults
  `E2E_APP_ROOT` and `E2E_BUILD`).
- `fresh.sh`: rebuilds the bundle, resets the e2e quotations (`resetFlow.mts`), seeds the masters (`seedMasters.mts`)
  and runs the steps in plan order. `E2E_SKIP_BUILD=1 bash fresh.sh` reuses the bundle.
- `server.sh`: starts `tsx server.ts` from `E2E_APP_ROOT` on `E2E_PORT` (3847) and records its pid and address
  (`server.pid`, `server.base`); stops only the server it started (its pid file). It refuses when anything already
  answers on the port (stop `npm run dev` first, or `export E2E_PORT=3850` so every e2e script in that shell uses the
  same port), and fails, showing the end of the log, unless the server it started stays up and answers `/api/health`.
  `stop.sh`: stops that server and removes `server.pid`, `server.winpid` and `server.base`. `cleanInstall.sh`: drops and recreates the local `_e2e` database, migrate, seed, every test account
  (`scripts/seedAllTestAccounts.ts`) and containers, then the built server (`dist/server.cjs`; run `npm run build`
  first), with the same port and start checks as `server.sh`; `E2E_INSTALL_ROOT` installs from another tree.
- `seedRoleAccounts.mts`: every test account on the e2e database (the same seed as `npm run seed:test-accounts`, taken
  from `E2E_APP_ROOT`). `seedContainers.mts`, `seedMasters.mts`, `resetFlow.mts`, `seedUnownedQuotation.mts` (B1: one unowned
  Local quotation for salesTakeOwnership): data the steps need.
- `accounts.mjs`: the accounts the run signs in with `TEST_ACCOUNTS_PASSWORD` (kept equal to the seed by
  `src/server/testAccountsCatalog.test.ts`).

Last full result on 77504ee: 245/245 checks. The R6 steps below were written on cce5833, and `allAccountsSignIn`
(and the `r2*` steps in the default order) on round 12 T1. The first run on Ehab's machine, on commit 7239939 (before
T1, B1, B2, F1, X1, X2 and X3, so without `allAccountsSignIn`, the B1/B2 steps and the F1 harness changes):
**226/238 checks**. The 12 that did not, as that session's findings describe them: the 9 stale Sales checks,
`costingPreview`, `costingScrap` and the Eland D3 request list (exact list: its `last-report.json`).

### What round 12 did about that run's failures (X1, X2, X3; to be confirmed by a run)
- **Stale Sales checks: updated (round 12, X2), not yet run on Ehab's machine.** These steps waited for
  `data-testid="sales-path-detail"`, the path detail of the old Sales list, or for the register's "Overview" and
  "Quotation" tabs and its `sales-technical-path-bar`, all gone since the one Sales quotation page (r2, commits
  98527b4 and a5e0dcd). They now drive the Sales quotation page (helpers in `salesPage.mjs`): `salesSendTO`,
  `salesBack` (with `salesOwnerChange`), `salesVersions`, `r2SalesManager`, `salesOfferHeader`, the Sales offer of
  `fullPathApproved` and `fullPathNewCable` (Create draft and Price by the owner, Approve pricing by a Sales manager
  as D2 requires, Issue by the owner, every step pressed in the page header) and `r2ManagerApprovePricing`; and
  `src/components/quotation-flow/WorkflowButton.db.test.tsx` (the Sales cases). Each asserts the same business fact
  on the current page as before (HANDOVER_REPORT, block 15).
- **The copy notice, fixed (P1), expected to pass now**: **SM10b** ("A notice confirms the copy", step
  `r2SalesManager`) and the DB click test "a notice on the page confirms the copy" in `WorkflowButton.db.test.tsx`.
  The new version's Sales page now shows "V<n> created. It is with you as a draft." in its notice line
  (`role="status"`), with the server's version number. A failure there now is new (TESTING_GUIDE section 8.4).
- **`costingPreview` and `costingScrap`** failed in that run; the test session linked them to the `npm run
  import:masters` BOM import bug, which is **fixed (X1**, TESTING_GUIDE section 6, step 2). `fresh.sh` does not run
  `import:masters` on the e2e database, and qa's cables (`E2E-NYY-4X50`, `E2E-N2XSY-1X240`, and `E2E-H07RNF-3X2.5`
  the engineer adds) had no BOM, so the preview refused them with "has no BOM". **P3 (round 12)**: `seedMasters.mts`
  now gives these three cables a BOM in kg per km (3, 5 and 3 lines; rows in `e2eMasterData.mts`, checked by
  `scripts/e2eMasterData.test.ts`), with the raw material prices it needs, on the `_e2e` database only. Expected: both steps
  pass; the report notes each qa cable with its BOM lines and what stops it ("R4 cables of ..."). A failure here is
  new (TESTING_GUIDE section 8.4).
- **Eland D3 request list (fixed in the order, X3)**: in `elandStageTrack` the check "Eland D3: the request list
  carries a stage for each sent request (customerStage)" saw 0 requests, because no step before it made an Eland
  request (`resetFlow.mts` removes every quotation; only `r2Customer` makes one; it was not in 7239939's
  `ORDER_DEFAULT`, and if that session ran the r2 steps, they ran after `elandStageTrack`). `fresh.sh` now runs
  `elandStageTrack` after `r2Customer` and `r2VipInternal` (`scripts/e2eStepOrder.test.ts`). No app code changed.

## Steps (plan order, as in `fresh.sh`)
| Step | File | What it presses and checks |
|---|---|---|
| appBoot | boot.mjs | The app loads; the production build boots and signs in |
| allAccountsSignIn | accounts.mjs | Every account in `accounts.mjs` signs in through the login form and lands on a page with no app or server error; every role (all 15, and both customer kinds) is covered |
| salesCreate, salesSendTO, salesSendCosting | sales.mjs | New Quotation (the request only: the Technical Office adds the cables), Save draft, Send to Technical Office (qa..qd), a question to Costing (qe) |
| toBox, toPage, toDecisionsQa, procurementReply, toReleaseQa, toQbExport, toQbReturnToSales, toQcReject | to.mjs, to2.mjs | Technical Office box and page, decisions, Procurement, Release |
| managerDashboard, engineerDelegate | manager.mjs | TO manager home page, Dashboard, Incoming, delegate |
| costingBox | costing.mjs | Costing box columns and scopes, read-only technical view, Reply to Sales |
| costingPreview | costing.mjs | R4: on qa, "Run preview" shows each cable and the total (or what stops Costing done) and saves nothing |
| costingScrap | costing.mjs | C1: "BOM and scrap": the scrap rule list (saved, "(set by Costing)"); "Scrap from drums" off with its reason before a drum has a standard production length; a standard length + Save, after which the tick can be used. Puts both back at the end |
| salesQuotationPage | sales.mjs | R2: qa's Sales quotation page: header (number, version, where now, facts, at most one primary step, a reason on every step that is off), the seven section tabs in order, each kept in the address, Offer waits for Costing |
| salesListFilters | sales.mjs | B1: the Sales list's filters as the Local Sales manager (Created from / to, customer picker, Sales owner, transaction type, Has attachments, rows per page), each kept in the address and shown again on a fresh load; the Created column; a representative has no owner filter |
| salesTakeOwnership | sales.mjs | B1: Take on an unowned Local quotation (made by `seedUnownedQuotation.mts`): not offered to the Europe representative; the Local representative takes it from the list row, sees it in Mine as its owner; the Local Sales manager is told |
| planningView | costing.mjs | Planning sees the release (read only) |
| salesBack, salesVersions | salesBack.mjs | Back to Sales, versions |
| elandView | eland.mjs | Eland customer pages load |
| marketRefresh | market.mjs | D4: "Refresh from market" on Costing > Exchange rates and Master Data > LME Prices as costing.flow.manager: a plain "Nothing was changed" failure when the source cannot be reached (or new drafts for approval), and nothing approved by the fetch; the server refuses it to Sales |
| salesOfferHeader | offer.mjs | On qa's Sales quotation page (at Costing): no legacy Generate Quotation anywhere, the Offer section says the offer comes after Costing, no Create draft step |
| fullPathApproved, fullPathNewCable | fullPath.mjs | Sales > TO > Costing done > Sales offer on the quotation's page: the owner presses Create draft and Price, is not offered Approve pricing (D2), a Sales manager approves the pricing, the owner presses Issue (issued, no offer step left); approved cable and new cable |
| r2SalesManager, r2ManagerApprovePricing, r2Finance, r2Admin, r2CostProc, r2Customer, r2VipInternal | roles2.mjs | The roles the main path touches less: Sales manager, Finance user and manager, System administrator, Costing and Procurement managers, the customer portal (Eland VIP) |
| elandStageTrack | eland.mjs | D3: "Where your request is" on the Eland customer's requests that `r2Customer` made: five stages in order, one current, a department never a person; none on a draft; the inquiry `r2Customer` opened is in the list. Run alone, run `r2Customer` first |
| r2TOManager | roles2.mjs | The TO manager extras |
| r13OwnEngineer, r13OwnManager, r13OwnCosting, r13OwnSales, r13OwnPlanning, r13OwnAdmin | r13Ownership.mjs | R13-3 workflow ownership, one step per role: engineer (Decisions without Reject, Shared Box and Tracking filters, banner), TO manager (Reject dialog, Assign and Reassign), Costing (Return to Technical Office, History), Sales representative (banner and History on the Sales page), Planning (comments only, no step button), Administrator (reject reasons and notification switches). Dialogs are cancelled; the admin steps use a reason made in the step and leave it switched off |

Run one step: `node run.mjs costingPreview`, with the server `server.sh` started and the same `DATABASE_URL` in the
shell (the steps after salesSendTO read the quotations from `state.json`).

## Environment
Never commit any of these values; never point `DATABASE_URL` at a production or demo database.
- `DATABASE_URL` (and `DATABASE_URL_UNPOOLED`, set to the same value by `env.sh` when unset): the e2e database. Every
  script (the shell scripts, `run.mjs`, the helpers and the `.mts` seeds) refuses unless `decideE2eRun` (`scripts/lib/testDatabaseGuard.mjs`) passes: the `npm run test:full` rules
  (never `NODE_ENV=production`, `DATABASE_URL_UNPOOLED` on the same database and host) and a name ending in `_e2e`
  (`eland_e2e`), because `resetFlow.mts` deletes every quotation on it.
- `TEST_ACCOUNTS_PASSWORD`: the password of the test accounts (`npm run seed:test-accounts`). Set it in the shell.
- `E2E_ENV_FILE`, `E2E_PW_FILE` (optional): files **you create outside the repository, or under `E2E_WORK`
  (default `.e2e-work/`, git-ignored)**, with `export DATABASE_URL=...` / `export DATABASE_URL_UNPOOLED=...` and
  `export TEST_ACCOUNTS_PASSWORD=...` lines; `env.sh` sources them, and refuses one anywhere else in the repository.
- Paths (all optional): `E2E_APP_ROOT` (the app checkout; default: this repository), `E2E_SCRIPTS` (default: this
  folder), `E2E_WORK` (default: `<repo>/.e2e-work`, git-ignored: the bundle `build/`, `build-strict/`, `vite-dist/`,
  `logs/`, `state.json`, `server.pid`, `server.base`, `server.winpid` in Git Bash, `server.log`), `E2E_TOOLS` (the `node_modules` folder that holds jsdom;
  default `<E2E_WORK>/tools/node_modules`; install with `npm i --prefix .e2e-work/tools jsdom@31.3.0`). The jsdom unit
  tests (`*.dom.test.tsx`) read `E2E_TOOLS` too, with the default `<repo>/.e2e-work/tools/node_modules`.
- `DEMO_CUSTOMER_PASSWORD` (optional): the Eland development customer `eland.cables`; when unset the harness (and the
  app's development seed) uses `TEST_ACCOUNTS_PASSWORD` for it. No password is kept in the repository: with neither
  set, the seed does not create `eland.cables` and the Eland steps stop with an error naming both variables.
- Optional: `E2E_PORT` (3847; nothing else may answer there; **export** it, `export E2E_PORT=3850`, so `server.sh`,
  `fresh.sh` and `run.mjs` in that shell use the same port: they refuse when the server was started on another
  `E2E_BASE`), `E2E_BASE` (default `http://127.0.0.1:$E2E_PORT`), `E2E_BUILD`, `E2E_BUILD_STRICT`,
  `E2E_VITE_DIST_OUT`, `E2E_LOG_DIR`, `E2E_STATE` (each under `E2E_WORK` by default), `E2E_ORDER` (steps to run),
  `E2E_SKIP_BUILD=1`, `E2E_NODE_BUILTINS=lenient` (only with a bundle built that way), `E2E_VITE_DIST` (run the real
  Vite build instead of the harness bundle; needs `node --experimental-vm-modules`), `E2E_VITE_SKIP_BUILD=1`.
- Residual risk: the scripts trust the pid that `server.sh` recorded. If the server stopped without `server.sh` or
  `stop.sh` (a crash, a reboot), a reused pid can look alive; restart with `server.sh` before a run.
- Windows: run the scripts in Git Bash, so `server.sh` records `server.winpid` (Node checks the Windows pid; without
  that file `run.mjs` refuses). Windows runs were not tested in the build environment.
- `marketRefresh` reaches the Central Bank of Egypt and Westmetall pages from the server (`CBE_URL`, `LME_URL`); start
  the server with `MARKET_PRICE_AUTO_FETCH=off` so the daily job does not run during the test.

## Accounts
The accounts, their roles, departments and teams are listed in `docs/handoff/TEST_ACCOUNTS.md`. The run signs in
with the Quotation Flow accounts and the role test accounts (`accounts.mjs`, password `TEST_ACCOUNTS_PASSWORD`);
the Eland steps also use the development persona `eland.cables` (`DEMO_CUSTOMER_PASSWORD`).

## Running it (bash: Git Bash or WSL on Windows), from the repository root
1. An empty `eland_e2e` database (any name that ends in `_e2e`; every script refuses other names, with no override,
   while `npm run test:full` also accepts `_dev` and `_test`), migrated, seeded, with every test account and the
   containers:
   `npx prisma migrate deploy && npx prisma db seed && npm run seed:test-accounts && npx tsx docs/handoff/e2e/seedContainers.mts`
   (`npx tsx docs/handoff/e2e/seedRoleAccounts.mts` is the same account seed as `npm run seed:test-accounts`), or
   `bash docs/handoff/e2e/cleanInstall.sh`, which also drops and recreates it and starts the built server.
   **`fresh.sh` does not do this step**: it only resets the quotations and seeds its own masters
   (`seedMasters.mts`, which also adds an e2e Costing Estimate Setting when there is none) and the unowned quotation.
   Do it once before the first `fresh.sh`. The harness does not sign in as `admin@energya.com`, so it does not need
   `ADMIN_SEED_PASSWORD`.
2. Stop `npm run dev` first (or `export E2E_PORT=3850`, so every e2e script in this shell uses that port), then
   `MARKET_PRICE_AUTO_FETCH=off bash docs/handoff/e2e/server.sh`.
3. `bash docs/handoff/e2e/fresh.sh` (all steps; it refuses unless the server of step 2 runs on this shell's
   `E2E_BASE`), or
   `cd docs/handoff/e2e && node run.mjs <step>` for one (it only drives the server of step 2).
4. Stop the server: `bash docs/handoff/e2e/stop.sh` (the same as
   `kill "$(cat .e2e-work/server.pid)"; rm -f .e2e-work/server.pid .e2e-work/server.winpid .e2e-work/server.base`,
   with `.e2e-work` being `E2E_WORK`).

## A real browser for the 3D scene (R13-8B)

The steps above drive a DOM without WebGL, so they press buttons and fields. `probe3dArrange.mjs` drives the real 3D arranging scene in
Chromium with software WebGL, against the same server and an `_e2e` database: with the server running (step 2) and a quotation made by
`seedContainerQuotation.mts`, run `TEST_ACCOUNTS_PASSWORD=... node probe3dArrange.mjs <inquiry id>` (`PW_CHROMIUM` names a Chromium
binary when Playwright's own is not installed; `PROBE_FIT_FILE` keeps the screen calibration between runs on the same seed). It prints
PASS/FAIL lines and exits 1 on a FAIL. Nothing in it is a secret and nothing is printed from the environment.

