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

## Order of a first full setup (checklist)

Follow these top to bottom the first time. Each line names the section with the exact commands. Steps 1-13 use the
development database `energya_dev`; steps 14-16 use the e2e database `eland_e2e`; step 17 goes back to `energya_dev`. Keep one shell open for steps 6-13
(the variables of step 6 live only in that shell).

1. Check the software: Node 22, npm 10, PostgreSQL 16 with `psql`, git; Git Bash or WSL on Windows (section 1).
2. `npm ci`; if `registry.npmmirror.com` is slow or blocked, use the `--replace-registry-host` command (section 2).
3. Install jsdom into `.e2e-work/tools`: `npm i --prefix .e2e-work/tools jsdom@31.3.0` (section 2). No variable and no
   symlink is needed: the old machine paths (`/home/user/...`) are gone from the scripts and tests.
4. Copy `.env.example` to `.env` and fill the placeholders for `energya_dev` (section 3). Never commit `.env`.
5. Create the login role and the databases `energya_dev`, `eland_e2e` and `eland_test` (section 4; `eland_test` is
   the fresh database of the final check in section 8.7).
6. In the shell: `DATABASE_URL` and `DATABASE_URL_UNPOOLED` (the same value, `energya_dev`), then
   `TEST_ACCOUNTS_PASSWORD` and `ADMIN_SEED_PASSWORD` at hidden prompts (sections 4 and 6). Both passwords in the
   shell only, never in a file.
7. Migrations: `npx prisma migrate deploy`, `npx prisma generate`, `npx prisma migrate status` (section 5).
8. The standard seed: `npx prisma db seed`, with `ADMIN_SEED_PASSWORD` and `TEST_ACCOUNTS_PASSWORD` set: the
   development personas take their passwords from them and are not created without them (section 6, step 1).
9. The official master workbooks: `npm run import:masters` (section 6, step 2). On a fresh database it prints Raw
   Materials 74, Cables 432, BOM 4822 (164 skipped, 81 duplicate observations) and Drums 103.
10. The costing masters: `npx tsx scripts/importCostSheetMasters.ts` (dry run), then the same with `--apply`
    (section 6, step 3), always **after** step 9. Without it costing fails with `SETTINGS_MISSING`.
11. Every test account: `npm run seed:test-accounts` (section 6, step 4).
12. Typecheck and the tests without a database (sections 8.1 and 8.2).
13. The full suite: `npm run test:full` (section 8.3), with `ADMIN_SEED_PASSWORD` and `TEST_ACCOUNTS_PASSWORD` still
    set. It runs migrate, seed, `import:masters` and the account seed again (all safe to repeat), then the suite.
14. Switch `DATABASE_URL` / `DATABASE_URL_UNPOOLED` to `eland_e2e` (a name that ends in `_e2e`; the e2e harness
    refuses any other) and prepare it: migrations, `npx prisma db seed`, `npm run seed:test-accounts`,
    `npx tsx docs/handoff/e2e/seedContainers.mts` (section 8.4). `fresh.sh` does **not** seed the accounts or the
    containers; it seeds only its own e2e masters. (`bash docs/handoff/e2e/cleanInstall.sh` does all of step 14 and
    starts the built server instead; it needs `npm run build` first.)
15. Stop `npm run dev` (or `export E2E_PORT=3850`), then start the e2e server:
    `MARKET_PRICE_AUTO_FETCH=off bash docs/handoff/e2e/server.sh` (section 8.4).
16. `bash docs/handoff/e2e/fresh.sh 2>&1 | tee e2e.log`, then `bash docs/handoff/e2e/stop.sh` (section 8.4; read its
    notes on the checks expected to fail).
17. Set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` back to `energya_dev` in this shell (section 4), then `npm run build`
    (section 8.5), then the app by hand per role (sections 9 and 10) on `energya_dev`.
18. The final verification of round 12 and the report with baseline and new failures apart (section 8.7).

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
- `JWT_SECRET`: any random string of 32+ characters (only required when `NODE_ENV=production`; without it a
  development server makes a random key at each start, so sign-ins end when it restarts).
- `MARKET_PRICE_AUTO_FETCH=off` (already in the example) so the daily market-price fetch does not run while you test.
- Leave `NODE_ENV` unset.

`.env` is git-ignored (`.gitignore`: `.env*` except `.env.example`). **Never commit it.**
Do **not** put `TEST_ACCOUNTS_PASSWORD`, `ADMIN_SEED_PASSWORD` or any `DEMO_*_PASSWORD` in `.env` or any other file in
the repository: set them in the shell only (section 6). No password is kept in the code (see "Passwords: environment
only" in section 6). A variable set in your shell always wins over `.env` (dotenv and the Prisma CLI
never override it).

## 4. Database

Create one login role and the databases you need (as the PostgreSQL superuser, usually `postgres`). The role's
password is typed at the prompt, so it never appears in your shell history:

bash or PowerShell:
```bash
psql -U postgres -h localhost -c "CREATE ROLE eland_app LOGIN CREATEDB"
psql -U postgres -h localhost -c "\password eland_app"
psql -U postgres -h localhost -c "CREATE DATABASE energya_dev OWNER eland_app"
psql -U postgres -h localhost -c "CREATE DATABASE eland_e2e OWNER eland_app"
psql -U postgres -h localhost -c "CREATE DATABASE eland_test OWNER eland_app"
```
- `energya_dev`: the app by hand and `npm run test:full` (this name also lets the Import Center tests run; they
  refuse every other name on purpose).
- `eland_e2e`: the e2e button harness only (its reset **deletes every quotation** on it).
- `eland_test`: a second, fresh test database for the import check of section 8.7 (part 4).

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

Run these in this order, after the migrations (section 5), in the shell where `DATABASE_URL` and
`DATABASE_URL_UNPOOLED` name the database you prepare.

1. **The standard seed** (`package.json` → `prisma.seed` = `tsx prisma/seed.ts`): parameter masters, roles and
   permissions, the development users (outside production), the governed Eland customer and the regional test
   customers (Local, Export Europe, Export Africa).

   **Set `ADMIN_SEED_PASSWORD` and `TEST_ACCOUNTS_PASSWORD` first.** Outside production the seed
   (`seedDevelopmentUsers` in `src/server/identityService.ts`) creates each development persona only from a password
   in the environment (no password is kept in the code; "Passwords: environment only" below):
   - the administrator **`admin@energya.com`** and the persona `ehab.maher@energya.com` (same password): only when
     `ADMIN_SEED_PASSWORD` is set;
   - `sales@energya.com`, `m.ahmed@energya.com`, `technical@energya.com`, `k.salem@energya.com`, `n.nabil@energya.com`
     and `david.smith@elandcables.com` (`eland.cables`): from their own `DEMO_*_PASSWORD`, else from
     `TEST_ACCOUNTS_PASSWORD`.

   A persona whose variable is unset (or shorter than 8 characters, or trivial) is **not created**; the
   seed prints one line naming the variable (never a value). The DB tests that sign in as these personas read the same
   variables (`src/server/testCredentials.ts`) and are **skipped** with that reason when they are unset (9 files:
   `src/server/increment12b1.identity.test.ts`, `increment12b1.hardening.test.ts`,
   `increment12b2.customerMaster.test.ts`, `increment12b2_1.securityHardening.test.ts`,
   `customerMasterExcelExport.test.ts`, `customerServiceCase.test.ts`, `iccIncotermMasterLoad.test.ts`, and
   `src/platform/v2CuttingLengthPersistence.test.ts`, `v2InquiryConfigurationPersistence.test.ts`). So:
   - set them in the shell only (never in `.env` or any file in the repository), to values of your own;
   - keep the **same values** set in the shell when you run the tests (`npm run test:full` or `npm test`): the tests
     read them to sign in;
   - the seed never changes an existing account's password, so on a database where the personas already exist use
     the values they were created with. A database seeded **before the S1 password cleanup** has personas with the
     old fixed passwords: start again from an empty database (section 4) or set their passwords from the
     administration screen, and rotate them anywhere else they were used (`HANDOVER_REPORT.md`, "Credential
     rotation").

   bash:
   ```bash
   read -rsp 'Admin seed password: ' ADMIN_SEED_PASSWORD; echo; export ADMIN_SEED_PASSWORD
   npx prisma db seed
   ```
   PowerShell (7.1 or newer):
   ```powershell
   $env:ADMIN_SEED_PASSWORD = Read-Host 'Admin seed password' -MaskInput
   npx prisma db seed
   ```
   (Typed directly, the line would be `export ADMIN_SEED_PASSWORD='<admin-password>'` /
   `$env:ADMIN_SEED_PASSWORD = '<admin-password>'`; the hidden prompt keeps the value out of your shell history.)
   With `NODE_ENV=production` the seed instead requires it and refuses trivial values, a value carrying the
   development-key marker ("super secret" / "dev secret", any length), and, below 20 characters, weak Word + year /
   Word + number shapes (together, the shape of every retired default); never run the seed that way on a test machine.

   **Passwords: environment only (S1).** Every development, demo, test and script password comes from an environment
   variable set in the shell; none is written in the code, the tests or the docs, and an account whose variable is
   unset is not created. Tests make a random password for each user they create. `npm run check:secrets`
   (`scripts/checkNoHardcodedPasswords.mjs`) fails when a password, secret or credential is written in a tracked
   file, printing only `file:line` and the rule; `--include-dist` adds the built `dist/`, and `--dir <folder>` scans
   an unpacked ZIP and also fails on a `.git` folder, a patch / diff / bundle file, a `node_modules` folder or a real
   `.env` / `.env.*` file (anything but `*.example`) in it. The variables:

   | Accounts | Variable (first one set wins) |
   |---|---|
   | `admin@energya.com`, `ehab.maher@energya.com` | `ADMIN_SEED_PASSWORD` |
   | `sales@energya.com`, `m.ahmed@energya.com` | `DEMO_SALES_PASSWORD`, `TEST_ACCOUNTS_PASSWORD` |
   | `technical@energya.com` | `DEMO_TECH_PASSWORD`, `TEST_ACCOUNTS_PASSWORD` |
   | `k.salem@energya.com` | `DEMO_COSTING_PASSWORD`, `TEST_ACCOUNTS_PASSWORD` |
   | `n.nabil@energya.com` | `DEMO_PROCUREMENT_PASSWORD`, `DEMO_COSTING_PASSWORD`, `TEST_ACCOUNTS_PASSWORD` |
   | `david.smith@elandcables.com` (`eland.cables`) | `DEMO_CUSTOMER_PASSWORD`, `TEST_ACCOUNTS_PASSWORD` |
   | Quotation Flow and role test accounts | `TEST_ACCOUNTS_PASSWORD` |
   | `standard.test@energya.local` | `TEST_STANDARD_USER_PASSWORD` (or a generated one, kept in `logs/`) |
   | parity personas (`scripts/parity`) | `PARITY_PASSWORD` (random per run in the two runners when unset) |

   To give a persona its own password, set its `DEMO_*_PASSWORD` the same hidden way, for example
   `read -rsp 'Demo customer password: ' DEMO_CUSTOMER_PASSWORD; echo; export DEMO_CUSTOMER_PASSWORD` (bash) or
   `$env:DEMO_CUSTOMER_PASSWORD = Read-Host 'Demo customer password' -MaskInput` (PowerShell).

2. **The official master workbooks** (`npm run import:masters` = `tsx scripts/importAllMasters.ts`): Raw Materials,
   Cables (the Cable List sheet), the Cable BOM (the Cable Materials sheet) and Drums, in that order, read from
   `data/source/` (`Raw Material List.xlsx`, `Energya Cable Master Data.xlsx`, `Drum List.xlsx`):
   ```bash
   npm run import:masters
   ```
   Since 28 December 2026 the new cables of this import **wait for approval**: nobody uses or prices them until a Technical Office manager or
   Section Head approves the file on Technical Office, Cable import. `npm run test:full` approves them itself as the test manager
   (`scripts/approveImportedCablesForTests.ts`, test databases only).

   It prints one line per step (`label`, `valid`, `errors`, `skipped`, `duplicates`) and a `READINESS` block. On a
   fresh database expect: `RAW_MATERIAL` valid **74**, `CABLE` valid **432**, `BOM` valid **4822** with **164**
   skipped and **81** duplicates (BOM duplicate observations), `DRUM` valid **103**. A step whose rows have errors
   stops the run before anything of that step is written (`MasterImportStepError`).

   **Fixed in round 12 (X1).** The first test run on Ehab's machine (commit 7239939) found that on a fresh database
   this command failed at the BOM step with Prisma **P2002** on `ImportRecordLink` (`batchId`, `entityType`,
   `sourceKey`): the link loop sat inside the 500-row chunk loop, so the second chunk linked the first chunk's lines
   again, the whole BOM transaction rolled back (0 BOM lines) and the Drums step never ran. Now
   `src/server/bomImportLines.ts` writes every chunk first and then links each line once; the steps live in
   `src/server/masterImportSequence.ts` (`scripts/importAllMasters.ts` calls it).
   **Running it again is safe**: each run gets a new batch number, lines that already exist are skipped
   (`skipDuplicates`) and get no new link, raw materials, cables and drums are updated in place (no new row). Each
   run's batch records one provenance link (`ImportRecordLink`, with the row before it) per raw material, cable and
   drum it re-applied; the link is `UPDATE` because the row already existed. So the link table grows by
   74 + 432 + 103 per run: that is the rollback record of that batch, not duplicate data (section 8.7, part 4). A re-run does **not** update the consumption of an
   existing BOM line (existing behaviour, not changed).

3. **The costing masters from OneFlow** (`scripts/importCostSheetMasters.ts`). **Required** for any costing: in the
   setup of the app and of `test:full` it is the only script that creates the **ACTIVE Costing Estimate Setting** (overheads MOH, Finance and G&A, insurance
   rate, FX basis, margin mode). Without that row every cost sheet run, the cost preview and Costing done stop with
   **`SETTINGS_MISSING`** ("No ACTIVE Costing Estimate Setting (overheads, insurance, FX basis).",
   `src/server/costing/costSheetInputRepository.ts`). None of `npx prisma db seed`, `npm run import:masters` and the
   preparation steps of `npm run test:full` creates it (a few costing tests add a temporary one for themselves through
   `src/server/costingDoneTestFixture.ts`; the other tests and the app by hand need this one). Run it **after**
   `import:masters`, because it matches OneFlow's material codes to the Raw Materials and OneFlow's drum prices to
   the Drum Master rows already in the database.

   First the dry run (the default; it reads only and prints what it would do), then the same command with `--apply`:
   ```bash
   npx tsx scripts/importCostSheetMasters.ts
   npx tsx scripts/importCostSheetMasters.ts --apply
   ```
   (Same commands in PowerShell.) The dry run ends with "Dry-run only: nothing was written. Re-run with --apply to
   write."

   What it reads:
   - `DATABASE_URL` (shell, or `.env` through dotenv).
   - OneFlow's CostSheet data, read only: a `pg_dump` snapshot (`--dump <file>`) and `seed_master.json`
     (`--seed <file>`), section by section from the dump and from the seed file where the dump lacks it. The defaults
     (`DEFAULT_ONEFLOW_DUMP` and `DEFAULT_ONEFLOW_SEED` in `scripts/lib/oneflowCostSheetSource.ts`) are Windows paths
     under a `OneFlow_Server_4.8\CostSheet_Docker` folder on drive `D:`; on another machine or folder pass
     `--dump <file> --seed <file>` (both with and without `--apply`).
   - When neither file is found it prints a warning ("Dump not found at ...; using seed fallback.") and still
     creates the Estimate Setting from built-in defaults: MOH, Finance and G&A **0**, insurance rate 0.003, FX basis
     SELL, margin on price, no default margin. That is enough to remove `SETTINGS_MISSING` for the tests, but the
     costs then carry no overheads; use the OneFlow files for real figures. The exchange rates come from the dump only.

   What it writes with `--apply` (every row ACTIVE and approved by `system:oneflow-import`; idempotent; it never
   deletes a row, never creates a Raw Material and never touches raw material prices; a row a person created or edited
   is reported as skipped and left alone): the Costing Estimate Setting; the raw-material cost parameters (add-on,
   clearance, factor) of the materials that match; the CostSheet scrap rules and their parts; the volume tiers; the
   insurance flag of the incoterms where it is not set yet; the CBE exchange rates from the dump (never over another
   active governed rate); and the unit price of drums that have none.

   It prints a report of every section. It writes the report to `docs/MIGRATION/costsheet-import-report.md` only when
   that folder exists (it is not in the repository).
   **It has no guard of its own**: it refuses only when `DATABASE_URL` is not set; it checks neither the database name
   nor `NODE_ENV`. Check that `DATABASE_URL` names your development or test database before `--apply`.
   The e2e harness does not need it: `fresh.sh` (`seedMasters.mts`) creates its own e2e Estimate Setting when there is
   none.

4. **Every test account** (`scripts/seedAllTestAccounts.ts`). The password is read from `TEST_ACCOUNTS_PASSWORD`, set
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
`SEED_TEST_ACCOUNTS=1`/`true`; a `TEST_ACCOUNTS_PASSWORD` shorter than 10 characters or trivial. It never changes a user the development or demo seed did not create (a real or production account with
the same e-mail is left alone), and an existing persona keeps its password. The personas `admin@energya.com` and
`ehab.maher@energya.com` are created only when `ADMIN_SEED_PASSWORD` is set; the other personas take their
`DEMO_*_PASSWORD`, else `TEST_ACCOUNTS_PASSWORD` (section 6, step 1).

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
`scripts/runFullTests.mjs` checks the guard (section 4), that `ADMIN_SEED_PASSWORD` holds a usable value (at least 8
characters, not trivial), and that every other persona group (sales, tech, costing, procurement, customer) has a usable
value in one of its variables (its `DEMO_*_PASSWORD`, else `TEST_ACCOUNTS_PASSWORD`; section 6). Both are checked also
with `TEST_FULL_SKIP_PREPARE=1`, because the database suites that sign in as those personas would otherwise skip
without failing; the message names the missing variables, never a value. Then in order, stopping at the first failure:
1. `prisma migrate deploy`
2. `prisma db seed`
3. `scripts/importAllMasters.ts` (official master workbooks)
4. `scripts/seedAllTestAccounts.ts` (every test account; needs `TEST_ACCOUNTS_PASSWORD`)
5. `scripts/runRegisteredTests.mjs`: every file in `scripts/registered-tests.txt` (572 files), one process each.

bash:
```bash
export DATABASE_URL='postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public'
export DATABASE_URL_UNPOOLED="$DATABASE_URL"
read -rsp 'Test accounts password: ' TEST_ACCOUNTS_PASSWORD; echo; export TEST_ACCOUNTS_PASSWORD
read -rsp 'Admin seed password: ' ADMIN_SEED_PASSWORD; echo; export ADMIN_SEED_PASSWORD
npm run test:full 2>&1 | tee test-full.log
```
PowerShell:
```powershell
$env:DATABASE_URL = 'postgresql://eland_app:<db-password>@localhost:5432/energya_dev?schema=public'
$env:DATABASE_URL_UNPOOLED = $env:DATABASE_URL
$env:TEST_ACCOUNTS_PASSWORD = Read-Host 'Test accounts password' -MaskInput
$env:ADMIN_SEED_PASSWORD = Read-Host 'Admin seed password' -MaskInput
npm run test:full 2>&1 | Tee-Object test-full.log
```
Options: `TEST_FULL_SKIP_PREPARE=1` skips steps 1-4 on a database already prepared (a general option, for a second
run on the same database); `TEST_TIMEOUT_MS` and `TEST_FILE_TIMEOUT_MS` change the per-test (60 s) and per-file
(180 s) limits. `npm test` runs step 5 only.
Expected end: `[test] completed 572 files; failed <n>`, where the failing files are only the known ones: the Import
Center tests when the database is not named exactly `energya_dev` (test:full prints a note otherwise); and `importCenter/routes.http` when
`data/c2-source/Energya_C2_Data_1_Cables_Drums.xlsx`, which is not in the repository, is missing (test:full prints a
note). Each failing file is printed as `[test] <file> exited with status 1`; send those lines and the log, and sort
them as section 8.7 says. Expect about **41 skipped** tests when the C2 workbooks (`data/c2-source/`) and OneFlow's
`CostSheet.html` (`ONEFLOW_COSTSHEET_HTML`) are not on the machine (the list is in `HANDOVER_REPORT.md`, "Reconciling
that run's numbers and accounts").

Before you run it, from the first test run on Ehab's machine (commit 7239939):
- **`ADMIN_SEED_PASSWORD`** must be set in the same shell (as above, the same value the administrator was created
  with): step 2 creates `admin@energya.com` only when it is set, and the tests that sign in with it are skipped
  without it (before the S1 cleanup they failed with 401; section 6, step 1).
- **The costing masters**: `test:full` does not run `scripts/importCostSheetMasters.ts`. Run it with `--apply` on
  the database first, after `import:masters` (section 6, step 3), or the costing tests fail with `SETTINGS_MISSING`.
- **The import bug is fixed (X1)**: step 3 now completes on a fresh database and is safe to run again (section 6,
  step 2), so `test:full` runs its preparation as usual.

That first run (commit 7239939, before T1, B1, B2, F1, X1, X2 and X3, with the import bug and the two setup gaps
above) gave **4266 passing, 65 failing, 93 cancelled and 43 skipped, of 4467 tests** (4266 + 65 + 93 + 43 = 4467).
The 43 skipped tests did not run because of their own `skip` condition: inferred from the code, 37 Import Center
tests without the C2 workbooks, 4 OneFlow CostSheet parity tests without OneFlow's files, and 2 `increment8.bom` tests
without the official BOM import (the X1 bug); details in the handover report.

### 8.4 The e2e button harness (every role, the real buttons)
`docs/handoff/e2e/` (bash scripts: run them in Git Bash or WSL on Windows). It drives the real UI bundle in jsdom
against the server that `server.sh` (or `cleanInstall.sh`) started, on a database whose name ends in `_e2e`, signs in
as each test account and presses the buttons of the whole path. Its README lists every step.
Windows works too: `run.mjs` runs the steps' `npx tsx` seeds with the project's own tsx and the current Node.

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
| `E2E_WORK` | `<repo>/.e2e-work` (git-ignored) | bundle, logs, state, server pid, address (`server.base`) and log |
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

**Which database names are allowed** (both from `scripts/lib/testDatabaseGuard.mjs`, section 4): `npm run test:full`
accepts a name ending in `_test`, `_dev` or `_e2e` (or any name you confirm with `TEST_FULL_CONFIRM_DB`); the e2e
harness (`decideE2eRun`) accepts **only** a name ending in `_e2e`, with no override, for example `eland_e2e`, because
`resetFlow.mts` deletes every quotation on it. So run `test:full` on `energya_dev` and the harness on `eland_e2e`.

**What `fresh.sh` does not do.** `fresh.sh` rebuilds the bundle, resets the e2e quotations (`resetFlow.mts`), seeds
its own e2e masters (`seedMasters.mts`) and one unowned quotation (`seedUnownedQuotation.mts`), then runs the steps.
It does **not** migrate, run the standard seed, seed the test accounts or seed the containers. Do those once on the e2e
database before the first `fresh.sh` (the commands below): `npm run seed:test-accounts` (or
`npx tsx docs/handoff/e2e/seedRoleAccounts.mts`, the same seed run from the e2e folder; it refuses a name that does not
end in `_e2e`) and `npx tsx docs/handoff/e2e/seedContainers.mts`. Or let `bash docs/handoff/e2e/cleanInstall.sh` do
it all: it drops and recreates the local `_e2e` database, then migrate, seed, every test account
(`scripts/seedAllTestAccounts.ts`) and the containers, and starts the built server (`npm run build` first).
The harness does not sign in as `admin@energya.com` (no `ADMIN_SEED_PASSWORD` needed), and `seedMasters.mts` adds an
e2e Costing Estimate Setting when there is none.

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

Results of the first run on Ehab's machine (commit 7239939, before T1, B1, B2, F1, X1, X2 and X3): **226 of 238
checks passed**. The 12 that did not, as that session's findings describe them (the exact list is in its
`last-report.json`): the 9 stale Sales checks (X2, below), `costingPreview` and `costingScrap` (linked by the session
to the BOM import bug, fixed in X1; see the note below) and the Eland D3 request list (X3, below).

> **Stale Sales checks: updated in round 12 (X2), to be confirmed by a run on Ehab's machine.**
> Some e2e steps and one DB click test waited for `data-testid="sales-path-detail"` (the path detail of the old
> Sales list) or for the register's "Overview" and "Quotation" tabs, which Sales no longer gets since the one Sales
> quotation page (r2, commits 98527b4 and a5e0dcd). They now open the quotation's own page from its list row and
> assert the same facts there (helpers in `docs/handoff/e2e/salesPage.mjs`): `salesSendTO` (qa..qd in the Technical
> Office box), `salesBack` with `salesOwnerChange`, `salesVersions`, `r2SalesManager`, `salesOfferHeader`,
> `r2ManagerApprovePricing`, and the Sales offer of `fullPathApproved` and `fullPathNewCable`: the owner presses
> Create draft and Price in the page header, is not offered Approve pricing (D2), a Sales manager approves the
> pricing, and the owner presses Issue (the offer reads "Issued on ...", no offer step left). The Sales cases of
> `src/components/quotation-flow/WorkflowButton.db.test.tsx` read the Sales quotation page too.
> `grep -rn sales-path-detail docs/handoff/e2e src` now finds nothing in the steps or in `src/`.
>
> **The copy notice (P1, fixed after Ehab's approval): these two checks are now expected to pass.** After Copy to new
> version on the Sales quotation page, the new version opens as a new page (`SalesQuotationPage` is mounted with
> `key={editing.inquiryId}`), and the notice that confirms the copy now goes with it: the page shows
> "V<n> created. It is with you as a draft." in its notice line (`role="status"`), where `<n>` is the version number
> the server gave the copy. The checks are the e2e check **SM10b** ("A notice confirms the copy", step
> `r2SalesManager`) and the DB click test "a notice on the page confirms the copy" in `WorkflowButton.db.test.tsx`
> (both unchanged). They were red before P1; they are expected green now, to be confirmed by a run on Ehab's machine.
> A failure there now is **new** (the fix did not hold). The jsdom test
> `src/components/sales-quotation/SalesQuotationCopyNotice.dom.test.tsx` checks the same on a mocked server.

> **Eland D3 request list: test order, fixed in the e2e order (X3).**
> In step `elandStageTrack` (`docs/handoff/e2e/steps/eland.mjs`) the check "Eland D3: the request list carries a stage
> for each sent request (customerStage)" saw **0 requests** for the Eland customer. The cause is the run order, not
> the app: the step only reads the Eland customer's own requests, `resetFlow.mts` removes every quotation before the
> run, every Sales step before it uses Energya Standard Test Customer or Energya Offline Test Customer, and the only
> step that makes an Eland request is `r2Customer`. `r2Customer` was not in 7239939's `ORDER_DEFAULT`; if that session
> ran the r2 steps, they ran after `elandStageTrack`.
> `fresh.sh` now runs `elandStageTrack` after `r2Customer` and `r2VipInternal` (guarded by
> `scripts/e2eStepOrder.test.ts`). The step now also notes the HTTP status and the requests it read, and checks that
> the inquiry `r2Customer` opened is in the customer's list. Run alone, run `r2Customer` first. No app code changed.

> **`costingPreview` and `costingScrap`: the e2e cables now have a BOM (P3, round 12), to be confirmed by a run.**
> The BOM import bug they were linked to is fixed (X1), but `fresh.sh` does not run `import:masters` on the e2e
> database. Quotation qa's two lines are matched to the e2e cables `E2E-NYY-4X50` and `E2E-N2XSY-1X240` (the same
> agent as New Quotation, `src/domain/rfqIntakeAgent.ts`) and the engineer adds `E2E-H07RNF-3X2.5`. Before P3 these
> had no BOM, so the cost preview refused each with "cable ... has no BOM" and offered no "BOM and scrap".
> `seedMasters.mts` now writes BOM version 1 (kg per km, the unit the costing engine reads: conductor, insulation,
> the copper wire screen of N2XSY, sheath) for these three cables (3, 5 and 3 lines for NYY, N2XSY and H07RN-F), and
> the raw materials they use with an approved price. `E2E-NA2XY-4X95` (quotation qb, which does not reach Costing)
> gets no BOM. The rows are in `docs/handoff/e2e/e2eMasterData.mts` and are checked without a database by
> `scripts/e2eMasterData.test.ts`. They go only to the `_e2e` database: the seed refuses any other name before it
> opens Prisma, and a re-run updates the same rows and adds none. Nothing is written to `energya_dev`, `eland_test`
> or any shared database. **Expected on your machine**: `costingPreview` and `costingScrap` pass. The report notes
> "R4 cables of <qa number>: line 1 E2E-NYY-4X50: 3 BOM lines | ..." (and, when "BOM and scrap" is missing, a
> "C1 cables" note): each cable, its BOM lines and what stops it. If either step fails, report it as **new** with its
> check line and that note. `npx tsx docs/handoff/e2e/seedMasters.mts` run by itself prints the BOM lines per e2e
> cable (`fresh.sh` hides its output).

> **The Workflow button on the Sales page** (decided by Ehab, P2: it stays off): the Sales quotation page has had no
> Workflow button since R2; the same facts are on its Technical Office & Costing tab and header, from the same server
> endpoint (HANDOVER_REPORT, "P2 Workflow facts on the Sales page"), and the Sales cases of
> `WorkflowButton.db.test.tsx` read them there.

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

### 8.7 Final verification of round 12, and baseline failures apart from new ones
Run on the final commit, after the setup (checklist steps 1-11), in this order. The handover report's "Steps for Ehab
in Claude Code" (steps 10-16) are the same steps.

1. **The full DB suite**: `npm run test:full 2>&1 | tee test-full.log` on `energya_dev` (section 8.3). Keep the log.
2. **The full e2e button suite**: `bash docs/handoff/e2e/fresh.sh 2>&1 | tee e2e.log` on `eland_e2e` (section 8.4).
   Keep `e2e.log` and `.e2e-work/logs/last-report.json`.
3. **The Sales-to-Issue path**: in `e2e.log`, every check of `salesSendTO`, `salesOfferHeader`, `fullPathApproved`,
   `fullPathNewCable` and `r2ManagerApprovePricing` passes (Sales > Technical Office > Costing done > Create draft >
   Price > Approve pricing by a Sales manager > Issue, on the one Sales quotation page). Then once by hand on
   `energya_dev`: first set `DATABASE_URL` and `DATABASE_URL_UNPOOLED` back to `energya_dev` in this shell (section 4),
   then `npm run dev`: section 10.1 rows 2-15 as `sales.local.1`, with the pricing approved by
   `sales.local.manager` between rows 14 and 15 (section 10.2 row 4); the Technical Office and Costing steps in
   between as sections 10.3 and 10.5 describe.
4. **BOM, Drums and Costing data on a fresh database** (`eland_test`, created empty in section 4). In a shell where
   `DATABASE_URL` and `DATABASE_URL_UNPOOLED` both name `eland_test`, with `ADMIN_SEED_PASSWORD` set:
   ```bash
   npx prisma migrate deploy
   npx prisma db seed
   npm run import:masters 2>&1 | tee import-1.log
   psql -U eland_app -h localhost -d eland_test -c 'SELECT
     (SELECT count(*) FROM "RawMaterial") AS raw_materials,
     (SELECT count(*) FROM "CableMaster") AS cables,
     (SELECT count(*) FROM "CableBomLine") AS bom_lines,
     (SELECT count(*) FROM "DrumMaster") AS drums,
     (SELECT count(*) FROM "BomDuplicateObservation") AS bom_duplicates,
     (SELECT count(*) FROM "ImportRecordLink" WHERE "entityType" = '"'"'CableBomLine'"'"') AS bom_links,
     (SELECT count(*) FROM "ImportRecordLink" WHERE "entityType" = '"'"'RawMaterial'"'"') AS raw_material_links,
     (SELECT count(*) FROM "ImportRecordLink" WHERE "entityType" = '"'"'CableMaster'"'"') AS cable_links,
     (SELECT count(*) FROM "ImportRecordLink" WHERE "entityType" = '"'"'DrumMaster'"'"') AS drum_links'
   npm run import:masters 2>&1 | tee import-2.log
   # run the same psql query again
   npx tsx scripts/importCostSheetMasters.ts
   npx tsx scripts/importCostSheetMasters.ts --apply
   psql -U eland_app -h localhost -d eland_test -c 'SELECT count(*) FROM "CostingEstimateSetting" WHERE status = '"'"'ACTIVE'"'"''
   ```
   (Run these in Git Bash or WSL, like the e2e scripts. `psql` takes the connection as `-U`/`-h`/`-d` here, because it
   does not accept the `?schema=public` part of `DATABASE_URL`; it asks for the password.)
   Expected: `import-1.log` has no error and its step lines read `RAW_MATERIAL` valid 74, `CABLE` valid 432, `BOM`
   valid 4822 with 164 skipped and 81 duplicates, `DRUM` valid 103. The first query: raw_materials **74**, cables
   **432**, bom_lines **4822**, drums **103**, bom_duplicates **81**, bom_links **4822**, raw_material_links **74**,
   cable_links **432**, drum_links **103**. After the second run (`import-2.log`, a new batch number, no error) the
   same query gives the **same** raw_materials, cables, bom_lines, drums, bom_duplicates and bom_links (no duplicate
   row, no second BOM link), and raw_material_links **148**, cable_links **864**, drum_links **206**: every run adds
   exactly **+74 / +432 / +103** of these (and **0** BOM links). That is expected and is **not** duplicate data. An
   `ImportRecordLink` row is the import's provenance and rollback record, one per batch and row (unique on `batchId`,
   `entityType`, `sourceKey`); it is not a raw material, cable or drum. A re-run writes every raw material, cable and
   drum again in place; because the row already exists, its batch gets one `UPDATE` link per row holding the row as it
   was before (`beforeJson`), which `rollbackImportBatch` uses to undo that batch. (The new batch number the re-run
   writes in `sourceBatch` only explains why that before image differs from the row after it.) BOM lines that already
   exist are not written again, so they get no new link. Rollback restores only the rows whose newest change is that
   batch; rows changed since (a later batch, the cost-sheet import, the family overlay or the construction backfill)
   are reported as conflicts and left untouched. On a database that already had data (for example `energya_dev`) the
   entity and link counts can start higher; compare the difference between the two queries: **+0** entities,
   **+74 / +432 / +103** links, **+0** BOM links. The extra rows there are leftovers of earlier work on that database:
   nothing in the repository seeds raw materials, cables, BOM lines or drums (`prisma/seed.ts`, the migrations,
   `seed:demo-masters` and `seedAllTestAccounts` write none; `importCostSheetMasters.ts` only updates drum prices),
   but DB tests that create one and do not delete it (`I11-DRM-WOOD220`, `I12-DRM`, `I13F-DRM`, `I13E-DRM`, the
   `src/platform/containerStudy*` tests' `EWD-<id>-<suffix>` drums), the e2e seed `docs/handoff/e2e/seedMasters.mts`
   (`E2E-…` codes) if it was run there, and rows added by hand or by Excel upload stay. None of these is a workbook
   code, so on `energya_dev` 30 drums became 30 + 103 = 133. On a fresh database the counts are exactly 74 / 432 /
   4822 / 103. To list the leftovers (read-only; import batches are numbered `IMP-…`):
   `SELECT "drumCode", "sourceBatch", "createdAt" FROM "DrumMaster" WHERE "sourceBatch" IS NULL OR "sourceBatch" NOT LIKE 'IMP-%' ORDER BY 1;`
   and the same on `CableMaster` (`"materialNumber"`) and `RawMaterial` (`"code"`). A row added by the admin Excel
   upload has an `IMP-…` batch too; `SELECT "sourceBatch", count(*) FROM "DrumMaster" GROUP BY 1 ORDER BY 2 DESC;`
   shows every batch (the last `import:masters` Drums step holds 103). Handover report, block 13, has the detail.
   The last query gives **1** (one ACTIVE Costing Estimate Setting). Without OneFlow's files the cost
   sheet import uses its built-in defaults (section 6, step 3); pass `--dump <file> --seed <file>` for real figures.
5. **The Eland VIP request list**: in `e2e.log`, the checks of `elandStageTrack` pass (it runs after `r2Customer`, which
   makes the Eland request); the step also prints the HTTP status and the requests it read. Then by hand on
   `energya_dev` (with `DATABASE_URL` and `DATABASE_URL_UNPOOLED` set back to `energya_dev` in this shell, section 4)
   as `customer.vip`: section 10.12 rows 1-3 (send a request; it is listed with "Where your request is").
6. **Typecheck and the production build**: section 8.1 (expect `[tsc] No new errors.`) and section 8.5
   (`npm run build`, no error).
7. **Report**, with baseline failures and new failures in two separate lists.

**How to tell a baseline failure from a new one.** Compare per test file and per check, not by totals (the suite has
572 registered files now, 541 at 7239939).
- The baseline is the first run on Ehab's machine, commit 7239939: 4266 pass, 65 fail, 93 cancelled, 43 skipped of
  4467 tests; 226 of 238 e2e checks (section 8.3 and 8.4, and its logs). Its causes that round 12 removed: the BOM
  import bug (X1), `ADMIN_SEED_PASSWORD` and the cost sheet import not documented (now section 6), the stale Sales
  checks (X2), the Eland D3 order (X3), the e2e cables without a BOM behind `costingPreview` / `costingScrap` (P3). A
  failure with one of these causes now is **new** (the fix did not hold).
- **Expected to fail (known, report under baseline)**: the Import Center tests on a database not named
  `energya_dev`; `importCenter/routes.http` without the C2 workbook; **VIP9** if it fails because
  the customer gets no notification on engineer assignment (D3). About 41 skipped tests (section 8.3) are not
  failures.
- **Any other failure**: if the same test or check failed in the 7239939 run for the same reason, list it under
  baseline; otherwise list it as **new**, with the file or check, the test name and the first lines of its error.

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
| 23 | Offer of a quotation you do **not** own (B3), e.g. `sales.local.2` on a quotation owned by `sales.local.1`, after Costing done | Look at **Create draft**, then (once its owner made and priced it) **Price** / More → **Price again**, More → **Revise**, **Issue**, and after the customer accepted **Create Sales Order** | Each is disabled with "Only the quotation's Sales owner or a Sales manager creates, prices and issues this offer and creates its Sales Order." (said once in the header); a direct API call answers 403 "Only the quotation's Sales owner or a Sales manager can …" |
| 24 | The same steps on your **own** quotation (B3) | **Create draft**, **Price**, More → **Revise**, **Issue**, **Create Sales Order** | All work as in rows 13, 15 and 18; Revise makes the next version |
| 25 | An Eland (VIP) inquiry on a staff screen (B3) | Its offer steps | Unchanged: not limited to an owner |
| 26 | Customer requests → **Custom cables back from Costing**: a custom cable in Sales ready (or Customer notified) whose inquiry you hold in Sales (bug B2) | **Return to Costing** with a reason → **Confirm return to Costing** | "Returned to Costing."; the request is in Costing in progress (Costing box) with your reason; before the fix this answered "Unknown action" |
| 27 | The same on another such cable (bug B2) | **Return to Technical Office** with a reason → **Confirm return to Technical Office** | "Returned to the Technical Office."; the request is back with the Technical Office, unassigned, waiting for the Tech Lead to assign it |
| 28 | The same drawer (bug B2) | Press a Return button and leave the reason empty | The confirm button stays disabled; a direct API call without a reason, by a non-Sales user, or on a request not with Sales is refused (422 / 403 / 409) |
| 29 | The same drawer on a cable whose inquiry **another rep** holds (B2 review), e.g. `sales.local.2` on an inquiry held by `sales.local.1` | **Return to Costing** (or **Return to Technical Office**) with a reason → Confirm | Refused: "Only the assigned Sales user or a Sales manager can do this."; nothing moves. The holder (`sales.local.1`) and a Sales manager (`sales.local.manager`) can return it; on an inquiry nobody holds, a rep whose Sales team owns the customer can |

### 10.2 Sales manager: `sales.local.manager` (also `sales.europe.manager`, `sales.africa.manager`, `sales.manager`)
Use the **regional** Sales managers for **Approve pricing**: `sales.local.manager` for a Local quotation,
`sales.europe.manager` for Export Europe, `sales.africa.manager` for Export Africa. Since B4 (review round 1),
`sales.manager` is in no Sales team, so it can no longer approve the pricing of any quotation that has a market region
(row 12); its other manager rows (Change owner, Copy to new version, the B3 exception in row 8) are unchanged.

| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Home | — | "Your team’s quotations.", numbers on every card; **Show** on a card opens the team list with that many rows |
| 2 | Quotations | **All** | Every team quotation with its owner; the **Sales owner** filter lists only Sales users |
| 3 | A representative's quotation | **Change owner** → pick another representative → **Save owner** | Owner changed, "set by a Sales manager"; the former owner loses Send |
| 4 | A representative's priced quotation, Offer | **Approve pricing** (D2) | `PRICING_APPROVED`; the representative can now Issue |
| 5 | Your own priced quotation | **Approve pricing** | Refused: you own it; another Sales manager (or an administrator) approves |
| 6 | A rejected quotation of a representative | **Copy to new version** with a reason | V2 created, notice shown |
| 7 | Take ownership | — | Not offered to a manager ("A Sales manager uses Change owner") |
| 8 | A representative's quotation you do not own (B3) | **Create draft** / **Price** / **Issue** / **Create Sales Order** | Allowed: the existing Sales manager exception (as Record customer reply, Close as lost, Copy to new version) |
| 9 | A **Local** representative's priced quotation, signed in as `sales.europe.manager` (B4) | Offer: **Approve pricing** | No button; the line "This is a Local quotation. Only a Sales manager of the Local region approves its pricing."; a direct API call answers 403 |
| 10 | The same quotation as `sales.local.manager` (B4) | **Approve pricing** | `PRICING_APPROVED` (as row 4); only the Local Sales managers got the "Pricing waits for your approval" bell |
| 11 | A priced Sales quotation with no market region (old data), as any Sales manager, then as `admin.test` (B4) | **Approve pricing** | Sales manager: no button, "This quotation has no market region, so a Sales manager cannot approve its pricing. An administrator approves it."; administrator: approves. **Expected:** every Sales manager got the "Pricing waits for your approval" bell for it (the bell is unchanged) and every one sees this line |
| 12 | A **Local** priced quotation, signed in as `sales.manager` (no Sales team) (B4) | Offer: **Approve pricing** | No button; "This is a Local quotation. Only a Sales manager of the Local region approves its pricing."; a direct API call answers 403 |
| 13 | A priced quotation of a region with **no** active Sales manager in an active Sales team (e.g. deactivate the Export Africa Sales team first, on a local database only), as each Sales manager, then as `admin.test` (B4) | **Approve pricing** | Sales manager: no button, "No Sales manager of the Export Africa region is set up. An administrator approves it." (403 REGION_NO_MANAGER by API); administrator: approves. **Expected:** the bell told every Sales manager (its fallback is unchanged) and every one sees this line |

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
| 13 | VIP Custom Cables, an inquiry with a cable nobody holds yet (bug B1), as `to.local.1` | — | No **Take** button; the cable says "Waiting for the Tech Lead or a supervisor to assign this cable."; once assigned to you it shows **Build new** / Rematch |

### 10.4 Technical Office manager: `to.mohamed.abdelsattar` (also `to.manager`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Home | — | The TO **Dashboard** first: cards, received-today rings (Local, Export Europe, Export Africa, Total), Today block, "Updated x ago" |
| 2 | Dashboard | A card; a team name; **Whole office**; an engineer | Opens the filtered list / follow-up pages; **Back** returns home |
| 3 | **Incoming** | Filters (region, due, state); **Assign** / **Reassign** / **Delegate** / **Open** | The quotation goes to the engineer chosen |
| 4 | A new-cable line | **Approve new cable** | Approved; the line uses the new number; the engineer can Release |
| 5 | Incoming | An Eland custom cable request (VIP) | Assign to an engineer; the engineer sees it under VIP Custom Cables |
| 6 | VIP Custom Cables → the build page of an inquiry with an unassigned cable (submitted, or returned by Costing / Sales) (bug B1) | **Assign to…** → pick an engineer | "TCR-… is assigned to <name>."; the cable shows the engineer and is in design; no **Take** button anywhere (a direct `take` call answers 403 "Self-claiming requests is disabled; …"). While the page is still reading your scope the card shows neither Assign nor the waiting line; if that read (or the engineer list) fails, its error is shown on the card |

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
| 5 | Administration → Customers (A6) | Pick a test customer with a portal user, once with history and once a new one with a portal user and no inquiries; **Deactivate** and confirm ("Deactivate this customer? Its users lose portal access until it is activated again. Nothing is deleted.") | Both: status INACTIVE and the customer is still listed (status filter "All statuses" or INACTIVE); its portal user is still assigned to it with the same permissions (Customer users); its addresses and contacts are still there; its portal user cannot sign in ("Your company account is inactive. Contact your account manager."); a signed-in portal user of it gets 403 on the next request; the company's inquiries and quotations still open for staff; nothing is deleted |
| 6 | Sales → New Quotation for that INACTIVE customer (A6) | Create, or copy an old quotation of it to a new version | Refused: "Activate customer before quoting" (409); nothing is created |
| 7 | Administration → Customers (A6) | **Activate** the same customer | The same portal user signs in again with the same permissions; quoting works again; Audit Trail lists DEACTIVATE_CUSTOMER and ACTIVATE_CUSTOMER with you as the actor |

### 10.10 Auditor `auditor`, Report viewer `reports.viewer`
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Home | — | The company overview; the auditor also has Audit Trail and user management (read); no writes |

### 10.11 Customer on the portal (Standard): `customer.std` (also `standard.test`)
| # | Screen | Press / do | Expected |
|---|---|---|---|
| 1 | Sign in | — | Customer portal; no Technical Office path or internal pages |
| 2 | An issued offer | **Accept Offer** / **Request Clarification** (reason) / **Decline** (reason); **Download Offer PDF** | The decision is recorded as the customer's; Sales cannot record it for them |

### 10.12 Eland (VIP) customer: `customer.vip` (password: your `TEST_ACCOUNTS_PASSWORD`), `eland.cables` (`DEMO_CUSTOMER_PASSWORD`, else `TEST_ACCOUNTS_PASSWORD`)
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
| `JWT_SECRET` | production only | `.env` | 32+ random characters (development without it: a random key per start) |
| `PORT` | no (3847) | `.env` or shell | server port |
| `MARKET_PRICE_AUTO_FETCH` | no (on) | `.env` | `off` while testing |
| `TEST_ACCOUNTS_PASSWORD` | for seeds/tests | **shell only** | password of every test account |
| `ADMIN_SEED_PASSWORD` | for the seed and the DB tests | **shell only** | the seed creates `admin@energya.com` (and `ehab.maher@energya.com`) only when it is set; the DB tests that sign in with it are skipped without it; keep the same value when you run the tests (section 6) |
| `DEMO_SALES_PASSWORD`, `DEMO_TECH_PASSWORD`, `DEMO_COSTING_PASSWORD`, `DEMO_PROCUREMENT_PASSWORD`, `DEMO_CUSTOMER_PASSWORD` | no (else `TEST_ACCOUNTS_PASSWORD`) | **shell only** | the development personas' passwords; a persona with neither is not created (section 6, step 1) |
| `PARITY_PASSWORD`, `DATABASE_URL_LEGACY/TARGET/SOURCE` | only for `scripts/parity` | **shell only** | no default (section 6, "Passwords: environment only") |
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

**Against Ehab's 45-account list** (checked in round 12): all 45 are in `TEST_ACCOUNTS.md` with the same name, role,
department and team; the one addition is `to.local.supervisor@energya.local`, so 46. `npm run seed:test-accounts`
creates all 46 (the two administrator personas only with `ADMIN_SEED_PASSWORD`, the other personas from
`DEMO_*_PASSWORD` or `TEST_ACCOUNTS_PASSWORD`); `npx prisma db seed` creates only
the development personas; `docs/handoff/e2e/seedRoleAccounts.mts` is the same seed as `seed:test-accounts` for an
`_e2e` database. Every one of the app's 15 roles has an account (Planning only `planning.flow.1`); there is no
Planning manager role, and only Technical Office: Local has a supervisor account. The first run on Ehab's machine
(7239939) reported 21 accounts seeded: the Quotation Flow accounts of that commit (`seed:test-accounts` came in T1). Details: `HANDOVER_REPORT.md`, "Reconciling that
run's numbers and accounts".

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
| Sales manager | all of the above for the team, **Approve pricing** of their own region's quotations that they neither own nor priced (B4), Change owner, Copy to new version | approve their own quotation's pricing; approve another region's quotation, one with no region or one whose region has no Sales manager (an administrator approves those); Take | `src/domain/salesPricingApproval.ts` (D2), `src/server/quotationFlowCopyAccess.ts` |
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
- **Found by the first test run on Ehab's machine (commit 7239939), fixed in round 12, to be confirmed by a run**:
  the `npm run import:masters` BOM import on a fresh database (X1, section 6, step 2); the Sales e2e checks and
  `WorkflowButton.db.test.tsx` that waited for the removed `data-testid="sales-path-detail"`, now on the one Sales
  quotation page up to Issue (X2, section 8.4); the Eland D3 request list that showed 0 requests in
  `elandStageTrack` because no step had made an Eland request yet (X3, test order; fixed in `fresh.sh`, section 8.4).
- **Fixed after Ehab's approval (P1), expected to pass now, to be confirmed by a run**: e2e check SM10b and the
  `WorkflowButton.db.test.tsx` test "a notice on the page confirms the copy". After Copy to new version the Sales
  quotation page of the new version shows "V<n> created. It is with you as a draft." with the server's version number
  (section 8.4). A failure there now is new.
- **Steps the first run showed were missing from the instructions, now documented**: `ADMIN_SEED_PASSWORD` for the
  seed and the DB tests (section 6, step 1) and `scripts/importCostSheetMasters.ts --apply` for the Costing Estimate
  Setting (section 6, step 3).
- **Decided by Ehab (P2)**: the Workflow button stays off the Sales quotation page; each fact it showed is on the
  page's Technical Office & Costing tab and header, from the same server endpoint (HANDOVER_REPORT, "P2 Workflow facts
  on the Sales page").
- **Fixed in round 12 (P3), to be confirmed by a run**: the e2e cables quotation qa is matched to had no BOM, so the
  e2e steps `costingPreview` and `costingScrap` could fail on "has no BOM"; `seedMasters.mts` now gives the `E2E-`
  cables that reach Costing a BOM on the `_e2e` database only (section 8.4).
- **`import:masters` re-run**: it does not update the consumption of a BOM line that already exists (existing
  behaviour, kept in X1).
- **Fixed by P4 (Ehab approved the second guard), to be confirmed by the DB tests**: the latent multi-company
  customer scope (a customer user with two or more ACTIVE customer links got an empty scope, and `inquiryListWhere`
  and the other customer list where-builders would then add no customer filter). A customer actor now gets exactly one
  company or 403 (FORBIDDEN) at the scope resolver, the where-builders (`src/server/customerScopeGuard.ts`) and the
  customer gates; tests `src/server/customerScopeGuard.test.ts` (pure) and
  `src/server/multiCompanyCustomerScope.routes.db.test.ts` (DB). Details, the behaviour change and the decisions it
  raised: HANDOVER_REPORT, "Outstanding issues".
- **Fixed by Q2, to be confirmed by the DB tests**: `GET /api/technical-office/approved-custom-cables` now needs a
  signed-in user (401) and, for staff, Technical Office rights (403 otherwise; a customer needs
  `CUSTOMER_PORTAL:CATALOG:VIEW` and gets its own company only), and `GET /api/cables/search` needs
  `CUSTOMER_PORTAL:CATALOG:VIEW` for customers (403 otherwise) and applies the customer catalog visibility (GLOBAL + own CUSTOMER_ONLY by company id, the
  ASSIGNED_ONLY policy; `?customerCode=` ignored for customers). Tests `src/server/cableCatalogAccess.test.ts` (pure)
  and `src/server/cableCatalogAccess.db.test.ts` (DB). Details: HANDOVER_REPORT, "Outstanding issues".
- **Fixed by Q1 (Ehab approved), to be confirmed by the DB test**: the customer clarification threads API
  (`/api/commercial/clarifications`, no screen uses it) now needs a signed-in user (401), staff need
  `COMMERCIAL:INQUIRY:VIEW` to read and `COMMERCIAL:INQUIRY:UPDATE` to open, answer or resolve (403), a customer
  needs `CUSTOMER_PORTAL:INQUIRY:VIEW` to read and also `CUSTOMER_PORTAL:INQUIRY:UPDATE` to write (403), a customer
  reaches only its own company's threads (another company's thread is 404), the company of a new thread comes from its
  inquiry or the customer's own company (no `CUST-ELAND-01` fallback), only staff resolve, with `OPEN` or
  `RESOLVED`, and a staff message is labelled with the author's role (not always `TECHNICAL_OFFICE`). Tests: `src/server/technicalClarificationRoutes.test.ts` (pure, section 8.2) and
  `src/server/technicalClarificationAccess.routes.db.test.ts` (DB, part of `npm run test:full`). Details:
  HANDOVER_REPORT, "Outstanding issues".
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
