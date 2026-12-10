# Energya Quotation — Final Handoff Specification for Claude

> **READ THIS FILE COMPLETELY BEFORE MAKING ANY CHANGES.**
> This archive contains our verified, working **`energya-quotation-1.0.0-rc5`** codebase (including all `3855` business logic, 76 Prisma migrations, 3D Container Study, CostSheet engine, CRM, Order Release, Audit Trail, Technical Office boards, our `ELAND_ALLOWED_TABS` VIP routing fix) **PLUS** `database/costing_seed_ready.sql` (the working CostSheet parameters, FX rates, LME metal prices, formulas, commercial pricing rules, and priced raw materials).

---

## 0. Non-Negotiable Rules (Do NOT Violate)

1. **FULL SAAS REDESIGN COMPLIANCE — ZERO MIXED OLD/NEW UI:**
   - Do **NOT** leave old legacy styles (`rounded-3xl`, `rounded-2xl`, `bg-slate-900`, old purple/red/gray cards) on any screen, drawer, modal, or dropdown.
   - Every visible screen, drawer, modal, and popover MUST strictly follow the **Energya Quotation — SaaS Redesign** design system (`#0050a2` Electric Blue, `#002f60` Navy, `#f05335` Energy Orange, `#ccdcec` borders, square corners `border-radius: 0`, flat cards, `Segoe UI`, `eq-card` / `eq-btn` / `eq-btn2` / `eq-table`).
2. **NO HALF-WIRED FEATURES & NO MISSING BUTTONS:**
   - Every backend capability that already exists MUST have a visible, working button in the UI.
   - Every button shown in the UI MUST perform a real action (PostgreSQL API call or valid navigation). Do **NOT** ship fake/dead buttons or silently broken tabs.
   - Where external ERP/MES systems (`D365 F&O`, `Advaris MES`) are not yet connected, mark them clearly as an external-integration placeholder — never pretend mock tables are live data.
3. **DO NOT BREAK ANY EXISTING WORKING LOGIC OR MIGRATIONS:**
   - Keep **all 76 Prisma migrations** intact.
   - Keep **3D Container Study** (`src/components/inquiry-quotation/VipContainerStudyPlanner.tsx`, `VipContainerVisualizer.tsx`, `src/components/inquiry-quotation/container3d/*`) 100% functional.
   - Keep **Mixed Inquiry** (`isLineAwaitingTechnicalOffice()` in `src/domain/customCableWorkflow.ts`), **VIP Auto-Costing** (`vipAutoCostService.ts`), **CostSheet Engine** (`costSheetCostingService.ts`), **TDS PDF** (`tdsRouter`), **Drum Schedule PDF** (`/api/v2/inquiries/:id/drum-schedule/pdf`), **Sales Order PDF** (`salesOrderPdfRenderer.ts`), **Email Outbox / Outlook Bridge**, **Org Structure**, and `/api/health`.
   - **KEEP OUR FIX** in `src/app/shellRoutes.ts` (`ELAND_ALLOWED_TABS` includes `'build_cable'` and `'cable_studio'` so VIP `C-ELAND` can open `/customer/build-cable` and `/customer/cable-studio`!).

---

## 1. The 3 Core Business Flows (Must All Work End-to-End Without Friction)

| Flow | Entry | Key Path | Post-Acceptance |
|---|---|---|---|
| **Flow 1: VIP — Approved Catalog Cable** (`customer.vip`, `C-ELAND`) | `/customer/products` → Cart → `/customer/inquiries/:id` | 6-Step Journey (`Cables → Cutting & Drums → 3D Container → Calculate → Offer → Contract`) → **Calculate** (Zero TO) → Sales Approve & Issue Offer PDF → Customer Accept → Sales **Create Sales Order** (`SO26-#####`) | **Order Release** (`/internal/order-release`): `PO_VALIDATION` (8h) → `FINANCIAL_RELEASE` (8h) → `TECHNICAL_RELEASE` (16h) → `RELEASED` (`SO-NN` work orders) |
| **Flow 2: VIP — Custom / New Cable** (+ Mixed Inquiry) | `/customer/build-cable` (28 params) + `/customer/cable-studio` → **Send to Technical Office** | `TCR` (`SUBMITTED_TO_TO`) → TO Manager Assign (`TO_IN_REVIEW`) → TO Engineer **Design Workbench** + Advaris Excel Import (`CABLE_CREATED`) → TO Manager **Approval & Release** (`/nearest` comparison) → Approve → **VIP Auto-Costing** (`SALES_READY`, or Costing fallback if blocked) → Sales **Revise Quotation (V1→V2)** & **Notify Customer** → Accept → SO | Same **Order Release** 3-gate pipeline |
| **Flow 3: Standard Customer** (`customer.std`, `C-TEST-STD`) + Sales **RFQ Intake** | `/customer/inquiries` → **Submit** (or `/internal/quotations` → **RFQ Intake**) | `SUBMITTED` → Technical Review / Custom Cable TO cycle → Manual Costing + **Mandatory `COSTING_MANAGER` Approval (`COSTING_APPROVAL`)** → Sales Review → Quotation Approval → Issue → Customer Accept → SO | Same **Order Release** 3-gate pipeline |

---

## 2. Missing Buttons & Features to Wire / Enable Explicitly

Make sure ALL of these are visibly wired with working buttons and tested end-to-end:

1. **Drum Schedule PDF Button:** `GET /api/v2/inquiries/:id/drum-schedule/pdf` works in the backend — ensure a prominent **"Download Drum Schedule (PDF)"** button appears in both the Customer Inquiry Offer view and the Sales Quotation view.
2. **TDS PDF Button:** Ensure **"View / Download TDS (PDF)"** (`GET /api/cables/:materialNumber/tds.pdf`) works cleanly on every Product Catalog row, every Inquiry Line, and the Customer Documents page.
3. **`Build via Parameters` & `Cable Studio` Navigation:**
   - Keep `ELAND_ALLOWED_TABS` allowing `'build_cable'` and `'cable_studio'`.
   - Ensure clear navigation buttons from Product Catalog → `Build via parameters` → `Cable Studio`, and working **"Add Matched Cables to Inquiry"** + **"Send Custom Designs to Technical Office"** buttons (including multi-cable batch submission from `My Selection`).
4. **Mixed Inquiry Controls:** Ensure when an inquiry has both catalog lines and a pending custom cable, VIP `Calculate` quotes the catalog lines immediately (V1), and once TO/Costing completes the custom line, Sales has a clear 1-click **"Revise Quotation (V2)"** and **"Notify Customer"** button.
5. **Order Release (`/internal/order-release`) + Live Finance/Production Queues:**
   - Ensure every stage has crisp, working buttons: **Validate PO**, **Finance Release**, **Production Release (Create SO-NN Work Orders)**, **Override with Reason (≥10 chars)**, and **Return 1 Stage with Reason**.
   - Ensure `/internal/finance` and `/internal/production` have working action links straight into their Order Release stage queues.
6. **`/internal/logistics` Duplicate Route Fix:**
   - Currently in `src/App.tsx` (lines 235–247), `/internal/logistics` renders the exact same `<ProductionMonitoring />` component as `/internal/production`!
   - Replace `/internal/logistics` with a real Logistics & Dispatch workspace backed by our existing Container Studies, Drum Master (103 drums), and Customer Shipping Cost Rates (DAP/CIF) — OR merge it cleanly so there is no duplicate route.
7. **CRM Full Module (`/internal/crm` — 10 Tabs):**
   - Verify all action buttons work end-to-end: **Convert Lead → Customer**, **Create Inquiry from Opportunity**, **Upload Finance Data Excel** (feeds Order Release Stage 2 credit/overdue checks!), and **Log Activity**.
8. **Notification Center & Tracker ("البلاغ والموافقة بزر واحد"):**
   - **Redesign `Navbar.tsx` Notification Dropdown:** Apply SaaS Redesign (square corners, `#0050a2` header, `#f05335` unread dot), add **All / Unread / Action Required** tabs, show clear role/event badges, and an explicit **"Open & Act →"** CTA on every notification.
   - **Auto-Open Drawer on Deep-Link (`?request=<id>`):** Clicking ANY notification MUST immediately open the focused Action Drawer / Workbench for that exact request — zero manual hunting in tables!
   - **1-Click Action Bar at Top of Every Drawer & Offer:**
     - **Technical Office:** `Assign / Take` · `Open Design Workbench` · `Approve Cable` · `Return to Engineer (inline reason)` · `Reject (inline reason)`.
     - **Costing:** `Run Costing` · `Complete / Submit for Approval` · `Approve Costing` · `Return to TO (inline reason)` · `Return for Rework (inline reason)`.
     - **Sales:** `Approve Pricing & Issue Offer` · `Revise Quotation (V2)` · `Notify Customer` · `Create Sales Order` · `Approve SO Document` · `Return to Costing / TO`.
     - **Customer Inquiry Detail:** Prominent sticky top **"Offer Ready — Action Required"** bar when a quotation is issued, with Grand Total, Validity Date, **Download Offer PDF**, **Accept Offer**, **Request Clarification**, and **Decline** buttons right at the top (no tab hunting!).

---

## 3. Mandatory Cleanup — Costing & Technical Office Consolidation + 20 Dead Files

### A. Costing (`/internal/costing` — Consolidate 18 Sidebar Entries → 6 Clean Sections)
1. **DELETE static/outdated `SettingsPanel.tsx`** (`src/components/costing/v3/panels/SettingsPanel.tsx`) — 0 API calls, 100% static text with outdated claim that Decision 5 is unsigned.
2. **COLLAPSE 6 duplicate `Bulk Import` links** (`bom_bulk`, `Templates`, `Upload`, `Validation`, `Preview`, `Apply`) into **1 single `Bulk Import`** entry in `costingV3Nav.ts`.
3. **REMOVE duplicate standalone `Scrap Rules`** nav item (`ScrapRulesPanel`) — already live inside `CostSheet Parameters > Scrap rules and parts`.
4. **REMOVE duplicate `Add BOM Line`** nav item — keep 1 single `BOM Explorer`.
5. **CONSOLIDATE `Dashboard` + `Costing Readiness` + `Production Readiness`** into 1 unified **Overview & Readiness** page with internal tabs.
6. **CONSOLIDATE Raw Materials & Metals** (`Raw Materials`, `Metal Classification`, `Raw Material Prices`, `Market Metal Pricing`, `Metal Cost Components`) into **2 clean pages** (`Raw Materials & Prices` + `Market Metals LME`).
7. **REPLACE Costing's duplicate `Audit Trail`** with a link to global `/internal/audit`.
8. **RESTYLE Costing Shell** (`CostingWorkspaceShell.tsx`) to match the Energya SaaS Redesign tokens cleanly (no clashing legacy styling).

### B. Technical Office (`/internal/technical-office` — Consolidate 11 Tabs → 5 Clean Tabs)
1. **DELETE static `Raw Materials Reference` tab** (`bom_materials` in `TechnicalOffice.tsx` L551–589) — reads hardcoded `RAW_MATERIAL_DICTIONARY`, completely disconnected from PostgreSQL!
2. **DELETE legacy duplicate `Cable Master Catalog` tab** (`catalog` in `TechnicalOffice.tsx` L383–531) — old `rounded-3xl` UI with hardcoded `fallbackBomItems`, duplicates `MasterDataHub`.
3. **MOVE `Bulk Excel Pre-Import (Method B)`** (`excel_sync`) into `MasterDataHub` Import Center.
4. **KEEP `Master Parameters` (`params`) / `/internal/cable-parameters`** admin-only inside Administration / Master Data (already hidden from TO roles by `technicalOfficeHiddenModules.ts`).
5. **CONSOLIDATE `Engineering Mapping` + `BOM Governance` + supervisor `Ticket KPI`** into 1 clean **`Governance & KPIs`** tab with sub-tabs.
6. **Final clean 5-tab Technical Office bar:** `My work` · `Design workbench` · `Approval & release` · `All Requests Queue` · `Governance & KPIs`.

### C. Delete These 20 Verified Dead/Orphaned `.tsx` Files (0 Imports in Project)
- **Costing (4):** `components/costing/CostingConfigurationDashboard.tsx`, `components/costing/v3/CostingWorkspaceV3.tsx`, `components/internal/CostingPricing.tsx`, `components/internal/AdministrationCostingPanel.tsx` (+ `CostingSearchSelect.tsx`)
- **Technical Office / Configurator (4):** `components/cable-configurator/v2/components/TechnicalOfficeTcrQueue.tsx`, `TechnicalOfficeCostingWorkbench.tsx`, `TechnicalOfficePriceGovernanceQueue.tsx`, `TechnicalOfficePricingRulesQueue.tsx`
- **Other (12):** `components/architecture/ArchitectureViewer.tsx`, `components/common/DrumRemainingIndicator.tsx`, `components/customer/CustomerFulfillmentStatusPanel.tsx`, `components/customer/ProductionTracker.tsx`, `components/inquiry-quotation/InquiryDrumsTable.tsx`, `InquiryMultiDrumCuttingModal.tsx`, `InquiryQuotationHome.tsx`, `InquiryTdsDocumentList.tsx`, `V2InquiryConfigurationPanel.tsx`, `VipContractFulfillmentSelector.tsx`, `components/internal/UserManagement.tsx`, `components/layout/CustomerBrandMark.tsx`
- Also remove unused hidden mock customer routes from `App.tsx` (`/customer/drum-optimizer`, `/customer/statement`, `/customer/invoices`, `/customer/shipments`) unless wired to real APIs.

---

## 4. First-Boot Database Readiness (`database/costing_seed_ready.sql`)

In `rc5`, a fresh database failed VIP `Calculate` with:
`SETTINGS_MISSING: No ACTIVE Costing Estimate Setting (overheads, insurance, FX basis)` and 53 unpriced raw materials.

We solved this and exported our verified costing data to **`database/costing_seed_ready.sql`** inside this zip (includes `CostingEstimateSetting`, CBE `CostingExchangeRate`, `CostingCurrency`, `CostingFormula*`, `MarketMetalPrice`, `CommercialPricingRule` 20% USD, and all 80 `RawMaterial` + `RawMaterialPrice` rows — with temporary fallback `1 USD` for the 53 previously unpriced non-metal items so **0 cables fail calculation**).

- **Action Required in `docker/entrypoint.sh` (and startup script):**
  After `importAllMasters.ts`, if `CostingEstimateSetting` count is `0`, automatically apply `database/costing_seed_ready.sql` (or an equivalent idempotent TS seed script) so **VIP Calculate works on all 432 cables immediately on first boot**!
- Keep **Alpine `Dockerfile`** (`node:22-alpine`, `apk add`, throttled `npm ci`), **`postgres:18-alpine`**, `APP_PORT=3860`, `DB_HOST_PORT=5434`, `SEED_TEST_ACCOUNTS=1`, and **prebuilt `dist/`** in the final standalone zip!

---

## 5. Mandatory Verification Checklist Before Delivering Final Zip

Before packaging the final standalone zip, verify ALL of the following:
1. `npm run build` (`vite build && esbuild server.ts`) passes with exit code `0`.
2. Fresh DB boot runs all migrations + seed + 432 cables/4,822 BOM/74 RM/103 drums + `costing_seed_ready.sql` + 16 test accounts.
3. **VIP Catalog Test (`customer.vip`):** Open `/customer/products` → Add cable → Open Inquiry → Click **Calculate** → `COMPLETED` + Quotation generated → Sales Approve & Issue → Customer **Accept** (via top banner!) → Sales **Create Sales Order** → **Order Release** (PO → Finance → Production → `SO-NN`).
4. **VIP Custom Cable Test (`customer.vip`):** Open `/customer/build-cable` & `/customer/cable-studio` (confirm NO redirect!) → Send to TO → Click notification bell as `to.manager` (confirm drawer auto-opens!) → Assign → `to.engineer` Design Workbench → Submit → `to.manager` Approval & Release (`/nearest`) → Approve → VIP Auto-Costing → Sales Revise V2 & Notify Customer.
5. **Standard Flow Test (`customer.std`):** Submit inquiry (and test Sales RFQ Intake) → TO → Costing → `costing.manager` Approve → Sales Issue → Accept → SO → Order Release.
6. **UI Audit:** Visually check Costing (6 clean sections, no static Settings), Technical Office (5 clean tabs, no static Raw Materials Reference or legacy rounded Catalog), Notification Bell, and confirm zero console errors.
