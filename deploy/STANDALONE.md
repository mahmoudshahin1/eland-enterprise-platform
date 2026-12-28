# Energya Quotation 1.0.0-rc8 — standalone package

rc8 = rc7 plus Build via parameters validation and quantity rules, the interactive 3D cable model (Cable Studio, Build page, TDS), a 3D-style TDS drawing, the new Drum Schedule PDF, centred notice pop-ups, multi-select cable picking, the drum-plan Done check, best-fit containers, the Sales offer-readiness checklist and one-click SO confirm & send (see `docs/RC8_CHANGES.md`). rc7 = rc6 plus the customer canvas pages (Build via parameters, Submit & contract → live order, Custom cable requests, Sales orders · production · shipments · statement), full-screen task workspaces, workflow lifecycle per inquiry / order and e-mail to each step's own recipients (see `docs/RC7_CHANGES.md`). rc6 = rc5 plus the SaaS-redesign completion, 1-click actions and first-boot costing data (see the rc6 row and `docs/RC6_CHANGES.md`). rc5: branch `release/1.0.0-rc5` (rc4 plus the screens below), built on `new-eland-branch` commit `77cdac8` (the 3855 system as pushed on 2026-12-08).
It runs as its own Docker stack beside 3855: own containers, own PostgreSQL 18 database, app on port 3860.

## 1. What is in this release

| Area | Content |
|---|---|
| 3855 code | Everything on `new-eland-branch`, unchanged in behaviour: VIP flow and 3D container study, custom cable requests and technical clarifications, sales workbench, sales order form and PDF, TDS PDF and multi-document viewer, CostSheet parameters and governed costing, e-mail outbox / SMTP / Outlook bridge, workflow notifications, org structure admin, customer tour, KPI strips, completeness gauge, Excel export, `/api/health`. |
| Database | All 73 migrations of 3855 (including the 10 that rc3 missed) plus 2 additive CRM migrations = 75. |
| CRM | Dashboard, leads (convert to prospect customer), pipeline, opportunity, accounts & contacts, activities, projects & tenders, campaigns, reports, settings, finance data (form + Excel upload with a check step, until D365 is connected). API under `/api/crm`. |
| Also ported from rc3 | Sales-led RFQ intake (`/api/rfq-intake`), Customer Service Desk (`/internal/customer-service`), Department Workspaces (`/internal/departments`). |
| Redesign | "Energya Quotation — SaaS Redesign" applied to the React app: design tokens, Electric Blue shell and header, portal and internal screens (see section 7). |
| Docker | Alpine image, resilient `npm ci`, PostgreSQL 18, first-boot master import, test accounts for every role. |
| New in rc5: order release | After the customer accepts: **PO review → Finance release → Production release**, with stage timers (8 h / 8 h / 16 h targets), automatic checks (PO vs. order value ±0.5 % and quantity ±1 %, credit headroom, overdue, payment terms, material number and BOM per line), override only with a written reason, return one stage with a reason, work orders `SO-NN` with planned finish. Screen `/internal/order-release`; API `/api/order-release`; one additive migration `20261209090000_sales_order_release` (76 in total). Finance and Production pages show the live queue of their stage above the sample panels. |
| New in rc5: audit trail | `/internal/audit`: search the server audit log by record, action, user or text, filter by record type, export CSV. |
| New in rc5: Technical Office boards | **My work** (KPIs, my queue by age with next step, today, recently released), **Design workbench** (requested parameters, cross-section, calculated values, BOM by layer, build/edit cable & BOM, send for approval), **Approval & release** (waiting list, row-by-row comparison with the nearest released cable, approve / return with comments / reject). Engineers land on My work. New read-only API `GET /api/custom-cable-requests/:id/nearest`. |
| New in rc5: VIP | Six-step journey bar on the customer inquiry (Cables, Cutting & drums, Container, Calculate, Offer, Contract; click a step to open it). **Build via parameters** page (`/customer/build-cable`): the 28-parameter configurator with a My selection panel — released matches go onto a new or open inquiry, several new designs go to the Technical Office in one action. **Cable Studio** (`/customer/cable-studio`): cut-away and multi-core cross-section preview. |
| New in rc5: Sales | RFQ Intake tab in Sales Quotations (paste or upload an RFQ, match each line to the master, create the inquiry). |
| New in rc8 | Build via parameters: full validation (issue list, Validate all fields, red fields, section Complete / Needs attention, cleared values, warnings, matches with Ø and weight). One quantity rule everywhere: **Total length (m)** + optional **Drums × Cutting (m)**; a mismatch opens a pop-up to fix the total or let Energya plan the drums (server rejects a mismatch too). Cable Studio + Build page + TDS viewer show an interactive **3D cable** that follows every value; Find a released match uses the real catalog check. TDS PDF/preview: 3D-style cut-away. Drum Schedule PDF: summary, drum drawing per line, cable and gross weight per drum, drum fill %, drum marking. Pop-up notices instead of corner toasts. Select cable: tick several, add all. Cutting & drums **Done** asks how to fix undistributed / extra metres. Container: best fit chosen automatically and follows the drums. Sales task: offer-readiness checklist, one-click Confirm SO & send document, explained secondary actions, clearer costing warnings. Eland delivery ports loaded at boot. SO lines shown in km (m). One data migration (77). |
| New in rc7 | Customer canvas pages replace the old ones (no duplicates). Add Cable Line = Product Catalog table + new Build via parameters. TDS attached as technical offer automatically. Container plan follows the selected container. Workflow status & lifecycle on every inquiry and sales order. Full-screen Sales / TO / Costing tasks; managers never Take. E-mails only to the step's own recipients (`NOTIFICATION_EMAIL_CC` optional copy); order-release hand-off notifications. No new migration (76). |
| New in rc6 | Notification Center (All / Unread / Action required, department badges, "Open & Act →" opens the request's drawer). 1-click action bars on the Technical Office, Costing and Sales drawers and a sticky "Offer ready — action required" bar for the customer. Costing navigation 18 → 6 sections, Technical Office 11 → 5 tabs, real Logistics & Dispatch workspace, live-only Finance / Production pages, Opportunity → Inquiry, Drum Schedule and TDS buttons, 28 dead or sample-data files removed, design tokens enforced everywhere (`node scripts/check-design-system.mjs`), first-boot `database/costing_seed_ready.sql`. No new migration (76). |

## 2. Requirements on the server

- Docker Engine 24+ with Docker Compose v2.
- Internet access for the first build (Node and PostgreSQL images, npm packages). Offline: see section 6.
- Free ports: 3860 (app) and 5434 on 127.0.0.1 (database). 3855 keeps 5433.

## 3. First start

```bash
cd energya-quotation-1.0.0-rc8
cp deploy/env.standalone.example .env
# edit .env: POSTGRES_PASSWORD, JWT_SECRET (32+ chars), ADMIN_SEED_PASSWORD, TEST_ACCOUNTS_PASSWORD
docker compose -f docker-compose.standalone.yml up -d --build
docker compose -f docker-compose.standalone.yml logs -f app
```

Open `http://<server>:3860`.

Start-up sequence (`docker/entrypoint.sh`), visible in the log:

1. Wait for PostgreSQL.
2. `prisma migrate deploy` — all 91 migrations (skip with `SKIP_MIGRATE=1`).
3. Base seed (`RUN_SEED=1`): cable parameters, number sequences, roles and permissions, incoterms; creates `admin` / `admin@energya.com` with `ADMIN_SEED_PASSWORD` once.
4. Master data (`IMPORT_MASTERS=1`): only when `CableMaster` is empty, imports `data/source`:
   **432 cables, 4,822 BOM lines, 74 raw materials, 103 drums**. Re-running changes nothing.
5. Costing data (`APPLY_COSTING_SEED=1`, rc6): only while no `CostingEstimateSetting` exists, applies
   `database/costing_seed_ready.sql` (CostSheet parameters, CBE FX, LME, formulas, 20 % USD pricing rule, priced raw
   materials) in one transaction, so VIP **Calculate** works on the imported cables without `SETTINGS_MISSING`.
6. Delivery masters (`LOAD_DELIVERY_MASTERS=1`, rc8): loads the approved Eland delivery combinations (UK DAP Doncaster,
   NL CIF Rotterdam, PT CIF Sines, PT CIF Lisbon) for customer C-ELAND; idempotent, skipped when the customer is missing.
7. Test accounts (`SEED_TEST_ACCOUNTS=1`): the department accounts (`scripts/seedQuotationFlowAccounts.ts`: manager,
   section head and two staff, Sales and the Technical Office by region) and the role accounts; see section 4. rc6 creates the demo Technical Office team `DEMO-TO`
   when it is missing, so `to.manager` can assign `to.engineer`.
8. Customer portal permissions backfill (`scripts/backfillCustomerPortalPermissions.ts`): idempotent, grants default
   portal permissions only to `ACTIVE` `CustomerUser` links that currently have zero permission rows (never touches
   users whose permissions were narrowed). Dry-run / manual check:
   `npx tsx scripts/backfillCustomerPortalPermissions.ts --dry-run`
9. Web server on port 3860. The log then says `[email] ON …` or `[email] OFF …` (see section 5 of `deploy/env.standalone.example`).

The database volume is `energya-quotation-rc4_energya_quotation_pg18` (the rc4 volume). rc3's volume (`energya_quotation_pgdata`, PostgreSQL 16) is not used.

**Upgrading a server that runs rc4–rc7:** stop it first, then start this branch. The current branch applies additive customer, catalog, BOM, workflow, import-provenance, and file-storage migrations. Test data is kept; never delete the PostgreSQL volume during an upgrade. On an existing database the costing seed is skipped when costing settings already exist.

```bash
cd energya-quotation-1.0.0-rc4 && docker compose -f docker-compose.standalone.yml down     # keeps the volume
cd ../energya-quotation-1.0.0-rc8 && cp ../energya-quotation-1.0.0-rc4/.env .env
docker compose -f docker-compose.standalone.yml up -d --build
```

**Before upgrading to a build with the password cleanup (S1), check `ADMIN_SEED_PASSWORD` in `.env` on every host.**
The container runs the base seed at every start (`RUN_SEED=1`, `NODE_ENV=production`, `set -e`), and the seed checks
`ADMIN_SEED_PASSWORD` before it looks for the existing administrator. A value the new check refuses therefore stops
the container at start-up, also on a server whose administrator already exists. Refused: a trivial value, a value
containing "super secret" / "dev secret" (any length), and, when shorter than 20 characters, a word followed by a year
or by a 1-3 digit number (with at most one symbol between and up to two after). If yours is one of these, put a new
random value of 20+ characters in `.env` before `up -d` (or set `RUN_SEED=0` for that start). Changing the variable
does **not** change the existing administrator's password (the seed never overwrites it): if the old value was ever
used as that password, change it in the app as well (the administrator's Profile page, Change password; or
Administration > Users > Reset password). A value that was one of the repository's former fixed defaults is public:
rotate it in the app whatever the check says (`docs/handoff/HANDOVER_REPORT.md`, "Password cleanup (S1)", Credential rotation).

## 4. Login accounts

| Username | E-mail | Role | Notes |
|---|---|---|---|
| admin | admin@energya.com | SYSTEM_ADMINISTRATOR | password = `ADMIN_SEED_PASSWORD` |
| admin.test | admin.test@energya.local | SYSTEM_ADMINISTRATOR | |
| sales.rep | sales.rep@energya.local | SALES_REPRESENTATIVE | rc5: PO review in Order Release |
| sales.manager | sales.manager@energya.local | SALES_MANAGER | |
| to.engineer | to.engineer@energya.local | TECHNICAL_OFFICE_ENGINEER | member of TO team DEMO-TO if present; rc5 lands on My work |
| to.manager | to.manager@energya.local | TECHNICAL_OFFICE_MANAGER | rc5: Approval & release tab |
| costing.user | costing.user@energya.local | COSTING_USER | |
| costing.manager | costing.manager@energya.local | COSTING_MANAGER | |
| procurement.user | procurement.user@energya.local | PROCUREMENT_USER | |
| procurement.manager | procurement.manager@energya.local | PROCUREMENT_MANAGER | rc5: production release in Order Release |
| finance.user | finance.user@energya.local | FINANCE_USER | rc5: financial release in Order Release |
| finance.manager | finance.manager@energya.local | FINANCE_MANAGER | |
| reports.viewer | reports.viewer@energya.local | REPORT_VIEWER | |
| auditor | auditor@energya.local | AUDITOR | |
| customer.vip | customer.vip@energya.local | CUSTOMER_USER | customer C-ELAND (VIP fast track) |
| customer.std | customer.std@energya.local | CUSTOMER_USER | customer C-TEST-STD (standard workflow) |

All test accounts use `TEST_ACCOUNTS_PASSWORD` (at least 10 characters, never logged). Sign in with the username or the e-mail.
Re-running the seed resets their passwords to the current value. Set `SEED_TEST_ACCOUNTS=0` before production.

## 5. Test with the 3855 data

```bash
# on the 3855 server: dump (PostgreSQL 18 custom format)
pg_dump -h 127.0.0.1 -p 5433 -U <user> -d <db> -Fc -f eland-3855.dump
# copy it into this package, then:
cp eland-3855.dump docker/backups/
sh docker/restore-3855-data.sh docker/backups/eland-3855.dump
```

The script asks for `YES`, backs up the standalone database to `docker/backups/`, restores the dump, then starts the app,
which applies the 2 CRM migrations on top. The master import is skipped because the cables already exist.

## 6. Daily use and offline install

```bash
docker compose -f docker-compose.standalone.yml ps
docker compose -f docker-compose.standalone.yml restart app
docker compose -f docker-compose.standalone.yml down          # keeps the data volume
docker compose -f docker-compose.standalone.yml exec db pg_dump -U energya -d energya_quotation -Fc -f /backups/backup.dump
docker compose -f docker-compose.standalone.yml exec db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc -f "/backups/backup-$(date +%Y%m%d-%H%M%S).dump"'
```

Uploaded files are persisted in `docker/storage` and database dumps in `docker/backups`; back up both directories together.

Server without internet: on a connected PC run `docker compose -f docker-compose.standalone.yml build`, then
`docker save energya-quotation:1.0.0-rc5 postgres:18-alpine -o images.tar`; on the server `docker load -i images.tar`
and `docker compose -f docker-compose.standalone.yml up -d` (no `--build`).

## 7. Screens

Customer portal (`/customer`):

| Menu | Route | Redesign |
|---|---|---|
| Home | `/customer` | Electric Blue welcome band, KPI cards with coloured top edge, inquiry trend, recent inquiries, categories, announcements |
| Product Catalog | `/customer/products` | header with Search by parameters / Build via parameters / Download Excel, 7 category image cards, filters, table with TDS, cart to new or existing inquiry |
| Inquiry / Quotation | `/customer/inquiries`, `/customer/quotations`, `/customer/inquiries/:id` | header card, status KPI cards, inquiry workspace (VIP steps: cables, cutting & drums, container study 3D, costing, offer, contract; standard: submit, decision) |
| Build via parameters | `/customer/build-cable` (from the catalog) | rc5: configurator + My selection, multi-design request to the Technical Office |
| Cable Studio | `/customer/cable-studio` | rc5: cut-away and cross-section preview |
| Custom Cable Requests | `/customer/cable-requests` | header card, stage KPI cards, cards / table |
| Sales Orders | `/customer/sales-orders` | header card, status cards, table |
| Documents | `/customer/documents` | TDS lookup and PDF |
| Help & Support | `/customer/support` | cases, KPI cards, support chat |

Internal workspace (`/internal`), shown per role permissions:

| Group | Menu | Route |
|---|---|---|
| Overview | Internal Dashboard | `/internal` |
| Overview | Department Workspaces | `/internal/departments` |
| Engineering | Technical Office (rc5: My work, Design workbench, Approval & release tabs) | `/internal/technical-office` |
| Engineering | Cable Parameters | `/internal/cable-parameters` |
| Commercial | Costing Configuration | `/internal/costing` (own costing navigation) |
| Commercial | Sales Quotations (rc5: RFQ Intake tab) | `/internal/quotations` |
| Commercial | CRM | `/internal/crm` |
| Commercial | Customer Service Desk | `/internal/customer-service` |
| Commercial | Sales Orders | `/internal/sales-orders` |
| Operations | Order Release (rc5; Sales, Finance or Production) | `/internal/order-release` |
| Operations | Production Monitoring, Logistics & Dispatch | `/internal/production`, `/internal/logistics` |
| Finance | Finance & Collections | `/internal/finance` |
| Administration | Audit Trail (rc5) | `/internal/audit` |
| Administration | Master Data, Power BI Analytics, Administration | `/internal/master-data`, `/internal/analytics`, `/internal/administration` |

How the redesign was applied: the design tokens (Electric Blue `#0050a2`, navy `#002f60`, orange `#f05335`, lines `#ccdcec`,
square corners, flat cards, Segoe UI) replace the old values of the existing Tailwind classes in `src/index.css`, so every
screen — including the deep VIP, standard, costing and fulfilment panels — takes the new look without changing its behaviour.
On top of that the shell (sidebar, header, footer), the shared page header, KPI card, tabs and buttons, and the page headers of
Home, Catalog, Technical Office, Sales Quotations, Administration, Master Data, Finance, Production, Reports and the inquiry
workspace were rebuilt to the design boards. Component classes `eq-h1`, `eq-h2`, `eq-btn`, `eq-btn2`, `eq-btn3`, `eq-card`,
`eq-table` are available for further screens.

Known gaps (not mock data — the screens work, the layout is not yet the board's):
- The costing workspace keeps its own navigation and top bar (restyled by tokens only).
- Inside the inquiry workspace, the panels keep their current layout (restyled by tokens); the header band, buttons and tabs follow the design.
- Design boards with no backend in 3855 are not added as screens.
- Cable Studio is a schematic preview (SVG, not to scale); the binding design is the one sent from Build via parameters.
- Order release figures for Finance come from CRM › Finance data until D365 is connected; work orders are handed to planning in ELAND, not yet pushed to Advaris MES.
- The Administration screen keeps its existing English/Arabic switch.

## 8. Verification done for this release

rc5 (on top of the rc4 checks below):
- Migration `20261209090000_sales_order_release` applies on the rc4 database (additive: two tables, one enum).
- Order release service run end to end on the test database: queue, permission refusals (Finance cannot validate a PO, a
  customer is refused), stage order enforced, PO value 20 % off fails the check, override needs a reason, return and
  re-release, production release creates the work orders, every step is in the event history and the audit log.
- Nearest-cable comparison checked against the 432 imported cables (construction read from the description where the
  master columns are empty).
- New tests: 9 order-release, 7 nearest-cable, 1 VIP journey — all pass. TypeScript errors: 57, same set as rc4.
- Full registered suite on a fresh rc4 database plus the rc5 migration: no new failures. Two suites timed out under load
  in the full run (`standaloneCommercialFulfillment`, `standardWorkflowOrchestrator`); both pass when run alone.

rc4:

On PostgreSQL 16 in the build sandbox (same SQL as 18):
- All 75 migrations apply in order; 156 tables (one per Prisma model).
- Seed, master import (432 / 4,822 / 74 / 103), second import adds nothing, test accounts created.
- Server starts, `/api/health` 200, logins work, CRM, sales workbench, custom cable requests and catalog (432) return data;
  a customer gets 403 on `/api/crm`.
- Full registered test suite on a fresh database: rc4 fails exactly the same 69 tests as the original `77cdac8` (no new
  failures); the 31 new CRM tests pass. TypeScript errors: 57 in both (pre-existing). Domain sync: same 3 pre-existing
  differences (`rbac.ts`, `customerCableCatalog.ts`, `drumOptimizationPresentation.ts`).
- Screens checked in Chrome at 1440 × 900 for customer and internal pages: no console errors, except on the customer
  inquiry workspace, where 3855 already logs `401 /api/v2/destination-ports` (not allowed for customers) and
  `404 /api/v2/workflows/by-entity/...` (no workflow record for a draft yet). Both come from the 3855 code, not from this release.
- Not done here: building the Docker image (no Docker daemon in the sandbox). The first `--build` on your server is the
  first real image build.

## 9. Push the branch to GitHub after testing

The package contains `energya-quotation-1.0.0-rc5.bundle` with branch `release/1.0.0-rc5` (full history on top of
`new-eland-branch`). In your clone of `mahmoudshahin1/Eland-Cables`:

```bash
git fetch /path/to/energya-quotation-1.0.0-rc5.bundle release/1.0.0-rc5:release/1.0.0-rc5
git push origin release/1.0.0-rc5
```

Then open a pull request from `release/1.0.0-rc5` into `new-eland-branch`.

## Imported cables wait for the Technical Office

On a first start with an empty Cable Master the official cables are imported, and they wait. A Technical Office manager or Section Head opens
Technical Office, Cable import, and approves the file once; before that nobody can use or price these cables, the VIP customer included.
Cables that were in the database before stay approved.
