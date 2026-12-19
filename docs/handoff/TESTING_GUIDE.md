# Testing guide: Energya Quotation (Eland Enterprise Platform), branch `technical-office`

This guide is for running and testing the project on your own PC (Windows or Linux), by hand or with Claude Code,
against a **local PostgreSQL** database. Every command is given for **bash** (Linux, macOS, Git Bash, WSL) and for
**Windows PowerShell** where the two differ.

Safety rules that hold everywhere in this guide:
- Use development or test databases only (`energya_dev`, `eland_test`, `eland_e2e`). Never point any command of this
  guide at the production or demo database.
- Never write a real password, token or key in a file that is in the repository. Passwords go in your shell (or in a
  file outside the repository). `.env` is git-ignored; never commit it.
- `<...>` in a command is a placeholder: replace it with your own value.

What was and was not run before handover: see `docs/handoff/HANDOVER_REPORT.md` and section "Known limitations"
below. In short: the database tests, the server and the button harness could not run where the code was built; they
must be run on your machine.

---

## 1. Software and versions

| Software | Version | Notes |
|---|---|---|
| Node.js | 22.x (the code was built and tested with **v22.24.0**) | Includes npm. `node -v` |
| npm | 10.x (the build used 10.9.9; `package-lock.json` is lockfile version 3, so npm 7 or newer) | `npm -v` |
| PostgreSQL | 16 (server and the `psql` client on your PATH) | Any 16.x. Local install, Docker or WSL all work |
| git | any recent version | To clone and switch branches |
| Prisma | 6.16.2 (pinned in `package-lock.json`) | Installed by `npm ci`; nothing to install globally. Use it as `npx prisma ...` |
| jsdom | 31.3.0, in a separate tools folder (section 2) | For the `*.dom.test.tsx` click tests and the e2e button harness |
| bash | Git Bash or WSL on Windows | Only for the e2e button harness scripts (`docs/handoff/e2e/*.sh`) |
| curl | any | Used by the harness's `server.sh` to wait for the server (Git Bash and Windows 10+ include it) |

**No browser is needed for the automated tests.** The e2e button harness (`docs/handoff/e2e/harness.mjs`) loads the
real app bundle into **jsdom**, not into Chrome. Playwright is in `devDependencies` only for some older verification
scripts (`scripts/e2e_*`); you do not need to install its browsers. You need a normal browser (Chrome, Edge,
Firefox) only to use the app by hand (section 9).

Check:
```bash
node -v      # v22.x
npm -v       # 10.x
psql --version
git --version
```

## 2. Installing the dependencies

From the repository root:
```bash
npm ci
```
`npm ci` installs exactly what `package-lock.json` lists and runs `prisma generate` at the end (`postinstall`).
`prisma generate` downloads the Prisma engines for your platform from Prisma's download server
(`binaries.prisma.sh`) the first time; your machine needs to reach it (set `HTTPS_PROXY` if your network uses a proxy).

**About the registry.** `package-lock.json` has 198 package URLs on `registry.npmmirror.com` (a public mirror of the
npm registry) and the rest on `registry.npmjs.org`. On a normal internet connection `npm ci` works as it is. If
`registry.npmmirror.com` is slow or blocked on your network, install everything from the official registry without
changing the lockfile:
```bash
npm ci --registry=https://registry.npmjs.org/ --replace-registry-host=registry.npmmirror.com
```
(Same command in PowerShell.)

**jsdom for the click tests and the button harness.** jsdom is not a project dependency. Install it once into
`.e2e-work/tools` in the repository (git-ignored); every jsdom test and the e2e harness look there by default, so no
environment variable is needed:

bash or PowerShell, from the repository root:
```bash
npm i --prefix .e2e-work/tools jsdom@31.3.0
```
To keep jsdom somewhere else, point `E2E_TOOLS` at that `node_modules` folder (and, for the two DB-backed button
tests only, `JSDOM_PATH` at the jsdom folder itself; it defaults to `<E2E_TOOLS>/jsdom`):

bash:
```bash
export E2E_TOOLS=/path/to/tools/node_modules
```
PowerShell:
```powershell
$env:E2E_TOOLS = 'C:\path\to\tools\node_modules'
```
When jsdom is in neither place the click tests are skipped with "jsdom is not available (npm i --prefix
.e2e-work/tools jsdom@31.3.0, or set E2E_TOOLS)". Where each test reads it: `src/testSupport/jsdomTools.ts` (the
default, used by `src/components/dashboard/domTestHarness.tsx`, `src/components/cable-build/jsdomHarness.ts`,
`src/components/quotation-flow/TechQuotePageButtons.db.test.tsx` and `WorkflowButton.db.test.tsx`), and the e2e
harness `docs/handoff/e2e/e2eEnv.mjs` (`E2E_TOOLS`, default `<E2E_WORK>/tools/node_modules`).

## 3. Environment variables (the safe `.env.example`)

Every variable the app, the worker, the scripts and the tests read is listed in **`.env.example`** at the repository
root, with a one-line explanation, whether it is required, its default and a safe placeholder.

bash:
```bash
cp .env.example .env
```
PowerShell:
```powershell
Copy-Item .env.example .env
```
Then edit `.env`:
- `DATABASE_URL` and `DATABASE_URL_UNPOOLED`: your local development database (section 4); both the **same** value.
- `JWT_SECRET`: any random string of 32+ characters (only required when `NODE_ENV=production`).
- `MARKET_PRICE_AUTO_FETCH=off` (already in the example) so the daily market-price fetch does not run while you test.
- Leave `NODE_ENV` unset.

`.env` is git-ignored (`.gitignore`: `.env*` except `.env.example`). **Never commit it.**
Do **not** put `TEST_ACCOUNTS_PASSWORD` in `.env` or any other file in the repository: set it in the shell only
(section 6). A variable set in your shell always wins over `.env` (dotenv and the Prisma CLI never override it).

## 4. Database

Create one login role and the databases you need (as the PostgreSQL superuser, usually `postgres`). The role's
password is typed at the prompt, so it never appears in your shell history:

bash or PowerShell:
```bash
psql -U postgres -h localhost -c "CREATE ROLE eland_app LOGIN CREATEDB"
psql -U postgres -h localhost -c "\password eland_app"
psql -U postgres -h localhost -c "CREATE DATABASE energya_dev OWNER eland_app"
psql -U postgres -h localhost -c "CREATE DATABASE eland_e2e OWNER eland_app"
```
- `energya_dev`: the app by hand and `npm run test:full` (this name also lets the Import Center tests run; they
  refuse every other name on purpose).
- `eland_e2e`: the e2e button harness only (its reset **deletes every quotation** on it).
- Optional `eland_test` for a second test database.

URL format (the same for both variables):
```
DATABASE_URL=postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public
DATABASE_URL_UNPOOLED=postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public
```
If the password has characters such as `@ : / ? # %`, percent-encode them in the URL (for example `@` is `%40`).

Setting them in the shell (this wins over `.env`):

bash:
```bash
export DATABASE_URL='postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public'
export DATABASE_URL_UNPOOLED="$DATABASE_URL"
```
PowerShell:
```powershell
$env:DATABASE_URL = 'postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public'
$env:DATABASE_URL_UNPOOLED = $env:DATABASE_URL
```

**The test-database guard** (`scripts/lib/testDatabaseGuard.mjs`), used by `npm run test:full`, `npm run
seed:test-accounts` and the e2e harness:

| Check | test:full (`decideFullTestRun`) | seed:test-accounts (`decideTestAccountSeed`) | e2e harness (`decideE2eRun`) |
|---|---|---|---|
| `NODE_ENV=production` (any case or spaces) | refused | refused | refused |
| `DATABASE_URL` missing or not a URL with a database name | refused | refused | refused |
| `DATABASE_URL_UNPOOLED` set but naming another database **or another host** | refused | not checked | refused |
| Database name must end in `_test`, `_dev` or `_e2e` (or be exactly `test`, `dev`, `e2e`) | yes, unless `TEST_FULL_CONFIRM_DB` equals the exact database name | yes, unless `SEED_TEST_ACCOUNTS=1` (or `true`) | name must end in `_e2e` (no override) |
| Host is not localhost | warning only | — | warning only |

Why the `DATABASE_URL_UNPOOLED` check: `prisma migrate deploy` connects through `DATABASE_URL_UNPOOLED` (the
`directUrl` in `prisma/schema.prisma`), while the tests and the app use `DATABASE_URL`. If the two named different
databases, `test:full` could migrate one database and test another. Because the guard compares the **host** as well
as the name, it refuses a **Neon** pair, where the pooled URL's host has `-pooler` in it
(`ep-xxx-pooler.<region>.aws.neon.tech`) and the direct URL's host does not: the hosts differ, so the guard cannot
tell they are the same database and refuses. On a local database simply set both to the same URL. Do not run the tests
against Neon or any shared server. `test:full` also passes `DATABASE_URL_UNPOOLED` (or `DATABASE_URL` when it is
unset) explicitly to every step, so a value in `.env` can never redirect a step to another database.

## 5. Migrations

With `DATABASE_URL` / `DATABASE_URL_UNPOOLED` pointing at the database:
```bash
npx prisma migrate deploy
npx prisma generate
npx prisma migrate status
```
`migrate status` must say the database schema is up to date (121 migrations). This round added three migrations, all
**additive** (one new nullable column each; existing rows keep NULL):

| Migration | Change |
|---|---|
| `20261219120000_c1_exchange_rate_buy_side` | `CostingExchangeRate.buyRate` (the CBE buy rate next to the sell rate) |
| `20261219130000_c1_drum_standard_length` | `V2DrumPlanLine.standardProductionLengthM` (drum standard production length, for "Scrap from drums") |
| `20261219140000_r6_pricing_snapshot_freight_at_cost` | `CommercialPricingSnapshot.freightAtCost` (freight added at cost by the Price step) |

Never use `prisma migrate dev` or `prisma migrate reset` on a database you care about.

## 6. Seeding

1. **The standard seed** (`package.json` → `prisma.seed` = `tsx prisma/seed.ts`): parameter masters, roles and
   permissions, the development users (outside production), the governed Eland customer and the regional test
   customers (Local, Export Europe, Export Africa).
   ```bash
   npx prisma db seed
   ```
2. **The official master workbooks** (Cable List, Cable BOM, Raw Materials, Drums from `data/official-source/`):
   ```bash
   npm run import:masters
   ```
3. **Every test account** (`scripts/seedAllTestAccounts.ts`). The password is read from `TEST_ACCOUNTS_PASSWORD`, set
   in the shell only, typed at a hidden prompt:

   bash:
   ```bash
   read -rsp 'Test accounts password: ' TEST_ACCOUNTS_PASSWORD; echo; export TEST_ACCOUNTS_PASSWORD
   npm run seed:test-accounts
   ```
   PowerShell (7.1 or newer):
   ```powershell
   $env:TEST_ACCOUNTS_PASSWORD = Read-Host 'Test accounts password' -MaskInput
   npm run seed:test-accounts
   ```
   On `energya_dev` / `eland_test` / `eland_e2e` no opt-in is needed. On a database with another name it refuses unless
   `SEED_TEST_ACCOUNTS=1` is also set (only ever on a disposable test database).

What `seed:test-accounts` does: in this order and idempotently, the development personas (the app's development seed,
`seedDevelopmentUsers`), the Quotation Flow accounts with their regional teams (`src/server/quotationFlowAccounts.ts`),
the role test accounts, one per role (`src/server/testAccounts.ts`), the one-time org-hierarchy backfill, and each
persona's name, department and role as listed in `docs/handoff/TEST_ACCOUNTS.md`. It prints every account and
"[test-accounts] N of M accounts ready.".
What it refuses: `NODE_ENV=production`; a database whose name does not end in `_dev`, `_test` or `_e2e` unless
`SEED_TEST_ACCOUNTS=1`/`true`; a `TEST_ACCOUNTS_PASSWORD` shorter than 10 characters or equal to a known default
password. It never changes a user the development or demo seed did not create (a real or production account with
the same e-mail is left alone), and an existing persona keeps its password. The personas `admin@energya.com` and
`ehab.maher@energya.com` are created only when `ADMIN_SEED_PASSWORD` is set.

## 7. Starting the backend and the frontend

The server (`server.ts`) serves the API **and** the UI on one port: **3847** by default (`PORT`).

**Development mode** (Vite middleware, the UI from `src/`, reloads on change):
```bash
npm run dev
```
Open http://localhost:3847.

**The worker** (background jobs: the daily market-price fetch and the Import Center jobs), in a second terminal when
you need it:
```bash
npm run worker
```
With `MARKET_PRICE_AUTO_FETCH=off` the worker does not fetch on its own; "Refresh from market" on the screens still
works through the server.

**Built mode** (what the company server runs: `dist/`):

bash:
```bash
npm run build
NODE_ENV=production PORT=3847 npm start
```
PowerShell:
```powershell
npm run build
$env:NODE_ENV = 'production'; $env:PORT = '3847'; npm start
Remove-Item Env:NODE_ENV     # afterwards, before any test or seed command
```
`npm start` runs `node dist/server.cjs`. With `NODE_ENV=production` it serves `dist/` and needs `JWT_SECRET` (32+
characters, set in `.env`). Without `NODE_ENV=production` the built server still uses the Vite middleware. Do not run
any test or seed command in a shell where `NODE_ENV=production` is set: they refuse (by design). `npm run build`
rewrites the tracked `dist/` folder; do not commit that change unless you mean to.

Health check: `curl http://localhost:3847/api/health`.

## 8. Test commands

### 8.1 Typecheck
The project has **39 known old typecheck errors** (none from this round; the list is in
`docs/handoff/tsc-known-errors.txt`). What matters is that there is **no new one**. Before F1 the count was 45; F1
removed the 6 that came from machine-specific paths in the e2e scripts.

bash:
```bash
npx tsc --noEmit -p . > tsc-now.txt
node scripts/compareTscErrors.mjs tsc-now.txt
```
PowerShell:
```powershell
npx tsc --noEmit -p . | Out-File -Encoding utf8 tsc-now.txt
node scripts/compareTscErrors.mjs tsc-now.txt
```
Expected: `[tsc] 39 errors now; 39 known old errors.` and `[tsc] No new errors.` (exit code 0). A line starting with
`[tsc] NEW:` is a new error (exit code 1); `fewer (fine)` lines are old errors that went away. `tsc` itself exits
non-zero because of the old errors; that is expected.

### 8.2 Pure and domain tests, and the jsdom click tests (no database needed)
Any test file runs with:
```bash
npx tsx --test --test-concurrency=1 <file> [<file> ...]
```
All jsdom click tests (jsdom in `.e2e-work/tools`, or `E2E_TOOLS`; section 2):

bash:
```bash
npx tsx --test --test-concurrency=1 $(git ls-files '*.dom.test.tsx')
```
PowerShell:
```powershell
npx tsx --test --test-concurrency=1 (git ls-files '*.dom.test.tsx')
```
Examples of pure test files: `src/domain/*.test.ts`, `scripts/lib/testDatabaseGuard.test.ts`,
`scripts/writeManifest.test.ts`, `scripts/compareTscErrors.test.ts`. Expected: `# fail 0`. Without jsdom (section 2) the
jsdom suites show as skipped, not passed.

### 8.3 The full registered suite with the database: `npm run test:full`
`scripts/runFullTests.mjs` checks the guard (section 4), then in order, stopping at the first failure:
1. `prisma migrate deploy`
2. `prisma db seed`
3. `scripts/importAllMasters.ts` (official master workbooks)
4. `scripts/seedAllTestAccounts.ts` (every test account; needs `TEST_ACCOUNTS_PASSWORD`)
5. `scripts/runRegisteredTests.mjs`: every file in `scripts/registered-tests.txt` (560 files), one process each.

bash:
```bash
export DATABASE_URL='postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public'
export DATABASE_URL_UNPOOLED="$DATABASE_URL"
read -rsp 'Test accounts password: ' TEST_ACCOUNTS_PASSWORD; echo; export TEST_ACCOUNTS_PASSWORD
npm run test:full 2>&1 | tee test-full.log
```
PowerShell:
```powershell
$env:DATABASE_URL = 'postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public'
$env:DATABASE_URL_UNPOOLED = $env:DATABASE_URL
$env:TEST_ACCOUNTS_PASSWORD = Read-Host 'Test accounts password' -MaskInput
npm run test:full 2>&1 | Tee-Object test-full.log
```
Options: `TEST_FULL_SKIP_PREPARE=1` skips steps 1-4 on a database already prepared; `TEST_TIMEOUT_MS` and
`TEST_FILE_TIMEOUT_MS` change the per-test (60 s) and per-file (180 s) limits. `npm test` runs step 5 only.
Expected end: `[test] completed 560 files; failed 0`. Known exceptions: the Import Center tests run only on a
database named exactly `energya_dev` (test:full prints a note otherwise), and `importCenter/routes.http` needs
`data/c2-source/Energya_C2_Data_1_Cables_Drums.xlsx`, which is not in the repository (test:full prints a note when it
is missing). Each failing file is printed as `[test] <file> exited with status 1`; send those lines and the log.

### 8.4 The e2e button harness (every role, the real buttons)
`docs/handoff/e2e/` (bash scripts: run them in Git Bash or WSL on Windows). It drives the real UI bundle in jsdom
against the server that `server.sh` (or `cleanInstall.sh`) started, on a database whose name ends in `_e2e`, signs in
as each test account and presses the buttons of the whole path. Its README lists every step.

**Stop `npm run dev` first** (or `export E2E_PORT=3850`, so every e2e script in that shell uses the same port).
`server.sh` refuses to start when anything already answers on the port ("Something already answers on
http://127.0.0.1:3847; stop it (e.g. npm run dev) or export another E2E_PORT ..."), because the steps would otherwise
run against that other server and its database. It also fails, with the end of the server log, when the server it
started exits or never answers `/api/health`. It records the server's pid and address (`server.pid`, `server.base`
under `E2E_WORK`); `fresh.sh` and `run.mjs` refuse when this shell's `E2E_BASE` is another address ("the e2e server
runs on http://127.0.0.1:3850, but E2E_BASE is http://127.0.0.1:3847; export the same E2E_PORT ..."), so set the port
with `export`, not only on the `server.sh` line.

Environment (all optional; defaults are inside the repository):

| Variable | Default | What |
|---|---|---|
| `E2E_APP_ROOT` | the repository | the app checkout |
| `E2E_SCRIPTS` | `docs/handoff/e2e` | the harness scripts |
| `E2E_WORK` | `<repo>/.e2e-work` (git-ignored) | bundle, logs, state, server pid and log |
| `E2E_TOOLS` | `<E2E_WORK>/tools/node_modules` | jsdom (section 2) |
| `E2E_ENV_FILE` | none | a file you create with `export DATABASE_URL=...` and `export DATABASE_URL_UNPOOLED=...`, kept **outside the repository or under `E2E_WORK` (default `.e2e-work/`)** |
| `E2E_PW_FILE` | none | a file you create with `export TEST_ACCOUNTS_PASSWORD=...`, kept **outside the repository or under `E2E_WORK` (default `.e2e-work/`)** |
| `E2E_PORT` / `E2E_BASE` | 3847 / `http://127.0.0.1:3847` | where `server.sh` starts the app and the harness reaches it; `export` it so every e2e script in the shell uses the same port |
| `E2E_ORDER` | every step, in plan order (`fresh.sh`) | the steps to run |
| `E2E_SKIP_BUILD=1` | off | reuse the harness bundle |

What every harness script refuses:
- a `DATABASE_URL` whose database name does not end in `_e2e`, or that breaks the test:full rules (`NODE_ENV=production`,
  `DATABASE_URL_UNPOOLED` on another database or host): `server.sh`, `fresh.sh`, `cleanInstall.sh`, `run.mjs` and the
  seed scripts;
- an `E2E_ENV_FILE` or `E2E_PW_FILE` inside the repository but not under `E2E_WORK` (default `.e2e-work/`; anywhere
  else in the repository it could be committed);
- another server on the port (`server.sh`, `cleanInstall.sh`);
- no running server started by `server.sh` or `cleanInstall.sh` (its pid in `.e2e-work/server.pid`): `fresh.sh` and
  `run.mjs` ("start the e2e server with server.sh first"); `run.mjs` also refuses when that server does not answer.
  `run.mjs` only drives the server `server.sh` started;
- that server started on another address than this shell's `E2E_BASE` (`.e2e-work/server.base`; `fresh.sh` and
  `run.mjs`): export the same `E2E_PORT`.

If the server stopped without `server.sh` or `stop.sh` (a crash, a reboot), a reused pid can look alive; restart with
`server.sh` before a run. On Windows, run the scripts in Git Bash so `server.sh` records `server.winpid`; without it
`run.mjs` refuses ("run server.sh from Git Bash so it records server.winpid"). Windows runs were not tested in the
build environment.

In Git Bash or WSL, from the repository root (jsdom installed as in section 2):
```bash
export DATABASE_URL='postgresql://eland_app:<db-password>@localhost:5432/eland_e2e?schema=public'
export DATABASE_URL_UNPOOLED="$DATABASE_URL"
read -rsp 'Test accounts password: ' TEST_ACCOUNTS_PASSWORD; echo; export TEST_ACCOUNTS_PASSWORD
npx prisma migrate deploy
npx prisma db seed
npm run seed:test-accounts
npx tsx docs/handoff/e2e/seedContainers.mts
# stop `npm run dev` first (or export E2E_PORT=3850)
MARKET_PRICE_AUTO_FETCH=off bash docs/handoff/e2e/server.sh     # starts the server on 3847, log in .e2e-work/server.log
bash docs/handoff/e2e/fresh.sh 2>&1 | tee e2e.log              # builds the bundle, resets, seeds the e2e masters, runs every step
```
Expected: one `PASS`/`FAIL` line per check and at the end `N/N checks passed`; the report is
`.e2e-work/logs/last-report.json`. One step, against the server `server.sh` started and with the same `DATABASE_URL`
in the shell: `cd docs/handoff/e2e && node run.mjs costingPreview` (steps after `salesSendTO` read the quotations from
the state file). Stop the server with `bash docs/handoff/e2e/stop.sh` (it stops only that server and removes
`server.pid`, `server.winpid` and `server.base` under `E2E_WORK`). `cleanInstall.sh` instead drops and
recreates the local `_e2e` database, installs from scratch and starts the built server (needs `npm run build` first;
the same port and start checks as `server.sh`).
The step `marketRefresh` reaches the Central Bank of Egypt and Westmetall pages from your machine: on a normal
internet connection it saves **draft** prices in `eland_e2e` (nothing is approved).

### 8.5 The production build
```bash
npm run build
```
Expected: Vite builds the client into `dist/`, then esbuild writes `dist/server.cjs` and `dist/worker.cjs`, with no
error. `dist/` is tracked in git, so `git status` then shows it changed.

### 8.6 The manifest: `npm run manifest`
`scripts/writeManifest.mjs` writes **`MANIFEST.md` at the repository root** by default (npm runs it there; run
directly, it writes into the current folder): the branch, the commit, the
date (UTC), the round-12 blocks in merge order, the build status and the number of tracked files, read from git only.
Another output file: `npm run manifest -- <file>`. The build line comes from `--build "<status>"` or
`MANIFEST_BUILD_STATUS` ("not stated" when neither is given):
```bash
npm run manifest -- MANIFEST.md --build "passed at $(git rev-parse --short HEAD)"
```
`MANIFEST.md` is not git-ignored, so it can be committed with a release; it is not regenerated by any other command.

## 9. Opening the app in the browser

1. Start the server (section 7) on your development database, seeded (section 6).
2. Open **http://localhost:3847** (or the `PORT` you set). You land on the sign-in page (`/login`).
3. Sign in with a test account's **username** or **e-mail** (for example `sales.local.1` or
   `sales.local.1@energya.local`) and the password **you** set in `TEST_ACCOUNTS_PASSWORD` when you seeded. Staff
   land on their home page under `/internal`; customers on the customer portal.
4. Sign out from the user menu before switching accounts (or use a private window per account).

## 10. Workflow and button tests for every role

The main path of a Sales quotation (round 12):
**Sales** (New Quotation) → **Technical Office** (take, cables, drums, TDS, Release) → **Costing** (preview, Costing
done) → back to **Sales** → **offer**: Create draft → Price → **Approve pricing** (a Sales manager, D2) → Issue →
**customer reply** (on the portal for a customer with a portal user; recorded by Sales on the customer's behalf for an
offline customer) → **Create Sales Order** (a draft Sales Order).

Accounts below are from `docs/handoff/TEST_ACCOUNTS.md` (password: your `TEST_ACCOUNTS_PASSWORD`). The labels are the
real button and field labels in the code (and in the e2e steps `docs/handoff/e2e/steps/*.mjs`).
Test customers from the seed: **Delta Power Contracting**, **Nile Valley Electrical Supplies** (Local) and the other
regional test customers have **no portal user** (offline: Sales records their reply); **Energya Standard Test
Customer** has portal users (`customer.std`, `standard.test`); **Eland** (`C-ELAND`) is the VIP customer
(`customer.vip`, `eland.cables`).

### 10.1 Sales representative: `sales.local.1` (Local; also `sales.local.2`, `sales.europe.1/2`, `sales.africa.1/2`, `sales.rep`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Home page (`/internal`) with the Sales dashboard first; one Home entry in the menu |
| 2 | Menu → **New Quotation** | Search customer "Delta", pick **Delta Power Contracting** | Contact and region filled from the customer; region still changeable |
| 3 | New Quotation | Fill **Customer enquiry ref**, **Needed by**, **Project**; paste a line such as `NYY 0.6/1kV 4x50 sqmm Cu PVC - 2 km`; **Read with agent** | "Read 1 line: …"; the line is Exists / Close / New design; quantities are never guessed |
| 4 | New Quotation | **Add from catalog**, filter **Type (armour)**, tick two cables, **Add N to this quotation** (N is the number ticked, here **Add 2 to this quotation**) | Two lines "Picked from the catalog" with the quantity to confirm |
| 5 | New Quotation | Untick a catalog line, then **Add from catalog** the same cable again | The same line comes back ticked (not a second line); a cable still in use shows "Already on the list: …" |
| 6 | New Quotation | Two chosen lines on the same cable (for example an agent's Close line set to a cable that is also a catalog line) | **Ready to save** shows a warning "The same cable is on more than one chosen line: …" (amber); saving is still allowed |
| 7 | New Quotation | Enter every quantity | **Ready to save** "4 of 4"; **Save draft** enabled; **Send to Technical Office** needs a region |
| 8 | New Quotation | **Send to Technical Office** | "… was sent to the Technical Office"; number `QUO26-xxxxx`; the Sales quotation page opens |
| 9 | Menu → **Quotations** | Filters: **Created from / to**, customer picker, **Transaction type**, **Has attachments**, rows per page; reload | Filters kept in the address and after reload; a representative has **no** Sales owner filter; **Mine / All** |
| 10 | Quotations list | On an unowned quotation of **your own region**: **Take** | "<quotation number> is now yours." (on the quotation page: "This quotation is now yours."); it is in **Mine**; the region's Sales manager is told. Not offered for another region |
| 11 | Sales quotation page | Tabs **Details, Lines, Technical Office & Costing, Offer, Drums & cutting, Versions, Workflow** | Each tab kept in the address (`section=`); header: where it is now, at most one primary next step; every step that is off says why |
| 12 | Offer (before Costing done) | — | "Sales can create the offer after Costing finishes."; no Create draft |
| 13 | Offer (after Costing done) | **Create draft**, then **Price** | Draft made, priced from the locked costing; lines show "Incl. freight at cost" when the costing included freight |
| 14 | Offer | Try **Approve pricing** on your own quotation | Not allowed: "You own this quotation, so you cannot approve its pricing. … approves it." / "Waiting for a Sales manager to approve the pricing" |
| 15 | Offer (after a Sales manager approved) | **Issue** | Issued; no more Price or Approve |
| 16 | Offer, offline customer | **Record customer reply** → Clarification requested + the customer's question → Save | "Customer reply: Clarification requested", "Recorded by … on behalf of the customer, <date time in Cairo>"; Record customer reply still offered |
| 17 | Offer, offline customer | **Record customer reply** → Accepted + PO / reference + date (not in the future), optional file | "Accepted", PO and date shown; next step **Create Sales Order** |
| 18 | Offer | **Create Sales Order** | A draft Sales Order number is shown; Workflow names who recorded the reply on behalf of the customer |
| 19 | Offer, offline customer | Record **Rejected** with a reason, then **Close as lost** | Reason pre-filled with the customer's; "Closed as lost: <reason>" |
| 20 | Offer, a customer with a portal user (Energya Standard Test Customer) or no linked customer record | — | No Record customer reply; one line: "This customer is on the portal and records their decision there." (or "This quotation is not linked to a customer record, so the customer's reply cannot be recorded. Link the customer first."). The line shows on the Offer tab at every stage, even before an offer exists |
| 21 | Times on the list, the quotation page, the Workflow tab, the quotation chat and Activity | — | Shown in Cairo time (Africa/Cairo), whatever your PC's time zone: the list's Last action and Created, the customer reply's recorded time, the Workflow tracker and its "Came from" time, chat messages and Activity rows. The same tracker, chat and Activity on the Technical Office and Costing pages are in Cairo time too (internal pages only; the Eland VIP customer pages are unchanged) |
| 22 | Line costing | Open a line's costing on a Sales quotation | Refused for a Sales representative ("Ask a Sales manager or Costing") |

### 10.2 Sales manager: `sales.local.manager` (also `sales.europe.manager`, `sales.africa.manager`, `sales.manager`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Home | — | "Your team’s quotations.", numbers on every card; **Show** on a card opens the team list with that many rows |
| 2 | Quotations | **All** | Every team quotation with its owner; the **Sales owner** filter lists only Sales users |
| 3 | A representative's quotation | **Change owner** → pick another representative → **Save owner** | Owner changed, "set by a Sales manager"; the former owner loses Send |
| 4 | A representative's priced quotation, Offer | **Approve pricing** (D2) | `PRICING_APPROVED`; the representative can now Issue |
| 5 | Your own priced quotation | **Approve pricing** | Refused: you own it; another Sales manager (or an administrator) approves |
| 6 | A rejected quotation of a representative | **Copy to new version** with a reason | V2 created, notice shown |
| 7 | Take ownership | — | Not offered to a manager ("A Sales manager uses Change owner") |

### 10.3 Technical Office engineer: `to.local.1` (also `to.local.2`, `to.europe.*`, `to.africa.*`, `to.engineer`); supervisor `to.local.supervisor`
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Lands on the quotation box: cards **In the box, My work, On hold, close to the limit, Late, Done today** |
| 2 | Box | Filters (region, priority, Has attachments, search by number / Ref No / customer PO), **Workflow** on a row | Filters work; Workflow lists the path |
| 3 | Box | **Take** | Moves to **My work**; the page becomes editable |
| 4 | TO page | Tabs **Cables, Attachments, Quotation chat, Tracker, Activity** | No price columns anywhere; required length per line from Sales |
| 5 | TO page | **Add cable** (All cables / Specs & Rematch / Upload files), **Rematch this cable** | The approved Cable Master cable is offered and used |
| 6 | TO page | **Cutting & Drums** → **Choose drums automatically** → **Save**; **Recalculate drums** | Drums saved per line; drum sub-rows under the cable |
| 7 | TO page | Upload a **TDS** on every line | Release is blocked until every cable has a TDS, then enabled |
| 8 | TO page | **Hold** (comment) / **Resume**; **Send to Procurement**; **Return to Sales**; **Return to box**; **Reject** | Each needs a comment where shown; state changes as named |
| 9 | TO page (export quotation) | **Show container study** | Container plan recorded; marked out of date after a drum change |
| 10 | TO page, custom line | **Save as a new cable** (number, construction, BOM) → **Save cable & BOM** | Waits for the manager; Release disabled with the reason |
| 11 | TO page | **Release** with a comment | Released to Costing; read-only; Done today +1 |
| 12 | My work | **Delegate** | It leaves your list; the colleague holds it |

### 10.4 Technical Office manager: `to.mohamed.abdelsattar` (also `to.manager`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Home | — | The TO **Dashboard** first: cards, received-today rings (Local, Export Europe, Export Africa, Total), Today block, "Updated x ago" |
| 2 | Dashboard | A card; a team name; **Whole office**; an engineer | Opens the filtered list / follow-up pages; **Back** returns home |
| 3 | **Incoming** | Filters (region, due, state); **Assign** / **Reassign** / **Delegate** / **Open** | The quotation goes to the engineer chosen |
| 4 | A new-cable line | **Approve new cable** | Approved; the line uses the new number; the engineer can Release |
| 5 | Incoming | An Eland custom cable request (VIP) | Assign to an engineer; the engineer sees it under VIP Custom Cables |

### 10.5 Costing user: `costing.flow.1` (also `costing.user`); Costing manager: `costing.flow.manager` (also `costing.manager`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Lands on the Costing box; Home shows the Costing counts ("To price" opens the box) |
| 2 | Costing box | Scopes **Released** / **Questions from Sales**; region filter; **Workflow** | Columns From and Days here; path Sales → Technical Office → … → Costing |
| 3 | A released quotation | Read the technical view | Read only: cables, drums, container plan, the release comment, Sales files, TDS downloads |
| 4 | Cost preview | **Run preview** (before Costing done) | Each cable's cost, the total, the rates used, what would stop Costing done; **nothing is saved** |
| 5 | Cost preview | **BOM and scrap** on a cable: pick a scrap rule; "Scrap from drums" | Rule saved "(set by Costing)" and the preview runs again; "Scrap from drums" is off with its reason until a drum has a **standard production length** (Save it on the drum row first) |
| 6 | Costing rules (C1) | — | Sales price base = (materials + drums) × (1 + MOH + Fin + G&A); a BOM line not in kg **blocks Costing done**; a drum without a price blocks it; freight the costing included goes on top of the price **at cost** |
| 7 | A released quotation | **Costing done** (confirm) | Costing locked; back to Sales; the cable's metres are costed once (quantity 1) |
| 8 | A Sales question | **Reply to Sales** (comment needed) | Back to Sales; Sales sees the answer |
| 9 | Costing → **Exchange rates**; Master Data → **LME Prices** (manager) | **Refresh from market** | Last fetch date and source shown; new prices are saved as **drafts for approval** (never approved by the fetch), or a plain "Nothing was changed" when the source cannot be read |
| 10 | OneFlow price import | `scripts/costing/co1Import.ts` (dry run by default) | OneFlow material prices come in as **DRAFT** raw material prices |

### 10.6 Procurement: `procurement.flow.1`, `procurement.flow.manager` (also `procurement.user`, `procurement.manager`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Lands on the Procurement box; Home lists what waits for Procurement |
| 2 | Bell | Click the notification of a quotation sent by the TO | Opens it with **Reply to Technical Office** |
| 3 | Reply | Available / Not available + comment | Goes back to the TO engineer, who sees the answer in Activity and the bell |

### 10.7 Planning: `planning.flow.1`
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Bell / Planning box | Open the release notification | Opens the exact released quotation with drums and containers; read only, no decision buttons |

### 10.8 Finance: `finance.user`, `finance.manager`
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Lands on **Order Release**, Finance release stage; Home in the menu |
| 2 | Menu | — | No Sales, Technical Office, Costing or Master Data; typing their addresses does not open them |
| 3 | Customer finance data | Open; import credit figures (D1: any Finance user) | Loads with no 403 |
| 4 | API | A write on a quotation (e.g. copy to new version) | Refused (403) |

### 10.9 System administrator: `admin.test`
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Home | — | The company overview (`/internal`); menu holds Administration, Master Data, Costing, Audit Trail, V2 Platform |
| 2 | Administration → Users | **Create user** (readable labels) | The user is listed and can sign in |
| 3 | Any Sales quotation | **Approve pricing** | Allowed for an administrator who did not own or price it |
| 4 | Retired pages | Open an old address | Redirects somewhere useful (no blank page) |

### 10.10 Auditor `auditor`, Report viewer `reports.viewer`
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Home | — | The company overview; the auditor also has Audit Trail and user management (read); no writes |

### 10.11 Customer on the portal (Standard): `customer.std` (also `standard.test`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Customer portal; no Technical Office path or internal pages |
| 2 | An issued offer | **Accept Offer** / **Request Clarification** (reason) / **Decline** (reason); **Download Offer PDF** | The decision is recorded as the customer's; Sales cannot record it for them |

### 10.12 Eland (VIP) customer: `customer.vip`, `eland.cables` (password: `DEMO_CUSTOMER_PASSWORD` or the development default)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Eland customer portal; pages look and behave as before round 12 |
| 2 | Inquiry / Quotation | **New Inquiry**, **Add Cable** (catalog), Save, **Calculate** | Prices the inquiry, or says what is missing |
| 3 | A sent request | — | **"Where your request is"**: Received → Technical review → Costing → Preparing your offer → Offer sent; one current stage, a department never a person; no stage on a draft (D3) |
| 4 | Notifications | — | No e-mail and no notification to the customer when an engineer is assigned (D3) |
| 5 | Issued offer | **Accept Offer** / **Request Clarification** / **Decline** | As before; freight already in the cable prices reads "Included in cable prices" |

---

## Environment variable reference
The full list is `.env.example` (repository root). The ones you will use:

| Variable | Required | Where to set | What |
|---|---|---|---|
| `DATABASE_URL` | yes | `.env` (dev) or shell (tests) | PostgreSQL URL of a dev/test database |
| `DATABASE_URL_UNPOOLED` | yes (Prisma CLI) | same | the same URL on a local database |
| `JWT_SECRET` | production only | `.env` | 32+ random characters |
| `PORT` | no (3847) | `.env` or shell | server port |
| `MARKET_PRICE_AUTO_FETCH` | no (on) | `.env` | `off` while testing |
| `TEST_ACCOUNTS_PASSWORD` | for seeds/tests | **shell only** | password of every test account |
| `SEED_TEST_ACCOUNTS` | no | shell | `1` lets the account seed write to a database with another name (disposable test DB only) |
| `TEST_FULL_CONFIRM_DB` | no | shell | the exact database name, to let test:full run on a name that does not end in `_test/_dev/_e2e` |
| `TEST_FULL_SKIP_PREPARE` | no | shell | `1` skips migrate/seed/masters/accounts in test:full |
| `E2E_TOOLS`, `JSDOM_PATH` | optional, for jsdom tests | shell | another jsdom tools folder (default `<repo>/.e2e-work/tools/node_modules`) |
| `E2E_*` | no | shell | the e2e harness (section 8.4) |

## Test accounts: roles and teams, and a safe setup
`docs/handoff/TEST_ACCOUNTS.md` lists all 46 accounts: 22 **Quotation Flow** accounts in regional teams (Sales and
Technical Office for Local, Export Europe and Export Africa, each with a manager; one TO supervisor; the TO manager over
all three; Costing, Procurement and Planning), 15 **role test** accounts (one per role, including the Standard and the
Eland customer), and 9 **development personas**.

Safe setup:
1. Never put the password in a file in the repository, in `.env`, in a commit message, a ticket or a chat. Set it only
   in the shell (hidden prompt, section 6) or in a file **outside** the repository (or under the git-ignored
   `E2E_WORK`, default `.e2e-work/`) that only you can read (for the harness: `E2E_PW_FILE`; any other place in the repository is refused).
2. Seed only development/test databases (the seed refuses others and `NODE_ENV=production`). **Never on production.**
3. To change the password later: set a new `TEST_ACCOUNTS_PASSWORD` in the shell and run `npm run
   seed:test-accounts` again on the same database (it is idempotent and sets the test accounts' password to the
   new value). Personas keep their own passwords.
4. Close the shell (or `unset TEST_ACCOUNTS_PASSWORD` / `Remove-Item Env:TEST_ACCOUNTS_PASSWORD`) when done.

## Role permissions and scenarios
Every rule is checked by the server; the screens only mirror it.

| Who | May | May not | Where the rule is |
|---|---|---|---|
| Sales representative | create and send Sales quotations, Take an unowned quotation of their own region, Create draft / Price / Issue, record the reply of an offline customer and Close as lost on their own quotations | approve pricing; see a line's cost breakdown or costing runs; take another region's quotation | `src/domain/quotationFlow.ts` (`flowActorRoles`), `src/domain/salesTakeOwnership.ts`, `src/domain/lineCostingAccess.ts`, `src/server/customerReplyOnBehalfService.ts` |
| Sales manager | all of the above for the team, **Approve pricing** of quotations they neither own nor priced, Change owner, Copy to new version | approve their own quotation's pricing; Take | `src/domain/salesPricingApproval.ts` (D2), `src/server/quotationFlowCopyAccess.ts` |
| TO engineer / supervisor / manager | the TO box and page, decisions, new cables; the manager: Dashboard, Incoming, Assign, approve new cables, Import Center approvals (Master Data) | prices | `src/domain/quotationFlow.ts`, `src/domain/internalNavPolicy.ts` |
| Costing user / manager | Costing box, preview, Costing done, Reply to Sales, scrap rules, drum standard length; **Refresh from market** for who manages exchange rates (FX) or costing configuration (LME) | — | `src/server/market/marketPriceRoutes.ts` (`assertCanRefreshMarketPrices`), `src/server/rbac.ts` |
| Procurement | answer the TO | — | `src/domain/quotationFlow.ts` |
| Planning | read releases | decisions | same |
| Finance | Order Release (Finance stage), customer finance data, credit import (D1) | Sales, TO, Costing, Master Data; writes on quotations | `src/domain/internalNavPolicy.ts`, `src/server/rbac.ts` |
| Administrator | everything | — | `src/server/rbac.ts` |
| Customer (portal) | their own inquiries and offers; decide on their offer | internal pages; another customer's data | `src/server/customerPortalPermissions.ts`, `assertCanAccessInquiryOwnership` |
Menus and landing pages per role: `src/domain/internalNavPolicy.ts` (`ROLE_TABS`, `ROLE_WORK`).

## Dependencies and external services
- **PostgreSQL** (required). Nothing else is needed to run and test the app.
- **Market prices**: the server (Refresh from market) and the worker (daily job) fetch the Central Bank of Egypt page
  (`CBE_URL`, default `https://www.cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates`) and Westmetall
  (`LME_URL`, default `https://www.westmetall.com/en/markdaten.php`). They save **drafts only**; approval stays with
  the usual approvers. `MARKET_PRICE_AUTO_FETCH=off` stops the daily job.
- **E-mail**: off by default (`MAIL_TRANSPORT` unset): notifications stay in the in-app outbox and the bell. SMTP or the
  Outlook bridge (`scripts/outlook-mail-bridge.ps1`) only when configured; `MAIL_TEST_TO` sends everything to one test
  address. WhatsApp notifications are off unless `WHATSAPP_NOTIFICATIONS=on` with a transport.
- **AI assistant**: Google Gemini only when `GEMINI_API_KEY` is set (off otherwise).
- **Files**: uploads and generated files are stored on disk under `STORAGE_ROOT` (default `./.storage`, git-ignored).
- **Prisma engines**: downloaded by `npm ci` / `prisma generate` from `binaries.prisma.sh`.

## Known limitations
- **Not run where it was built**: the Prisma engine download host was blocked in the cloud build environment, so the
  server, every DB-backed test (`*.db.test.ts` and any test that opens Prisma), `npm run test:full`, the migrations,
  the seeds and the e2e button harness were written and typechecked but **never run** there. They must be run on your
  machine (sections 5-8). The pure tests and the jsdom click tests did run there.
- **The e2e harness after F1**: its scripts no longer hold machine paths (section 8.4); the new `env.sh`,
  `e2eEnv.mjs` and `checkDb.mjs` were checked (`bash -n`, `node --check`, the database guard, the bundle build), but
  no full run with a server and a database was possible.
- **Conductor-type filter**: not built (the Cable Master has no conductor-type field to filter on).
- **Pre-existing, not fixed, needs your decision**: a customer's `GET /api/commercial/quotations/:id` returns the raw
  `pricingSnapshot` of each line, including cost, margin and `freightAtCost` (`src/server/commercialRoutes.ts`
  ~1161-1194, `src/server/commercialRepository.ts` ~2716-2725 `getQuotationById`). It existed before round 12.
- `src/components/internalScreenBytePreservation.test.tsx` fails on the base commit as well and is not in
  `scripts/registered-tests.txt`.
- e2e step `r2VipInternal` check **VIP9** expects the Eland customer's bell to tell them an engineer was assigned to
  their custom cable request. D3 says the customer gets no notification on engineer assignment. If VIP9 fails for
  that reason, the check is out of date (not a product bug); changing it is your decision.
- The live CBE and Westmetall fetch has never been run (both hosts were blocked in every build environment); the
  parsers are tested on saved pages. The first "Refresh from market" on your machine is the real test.
- Windows: the code and tests were written on Linux. If a test fails only on Windows (for example on a path), report
  it with its output.
- Import Center tests need a database named exactly `energya_dev`; `importCenter/routes.http` needs a workbook that is
  not in the repository (section 8.3).
