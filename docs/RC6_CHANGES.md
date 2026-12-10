# Energya Quotation 1.0.0-rc6 — change log

rc6 is rc5 (76 migrations, 3D Container Study, CostSheet engine, CRM, Order Release, Audit Trail, `ELAND_ALLOWED_TABS` fix) plus the items below. **No migration was added or changed.**

## 1. SaaS redesign everywhere

- Codemod over every `src/**/*.tsx` / component `.ts` string literal (TypeScript AST, so text and identifiers are untouched):
  square corners (`rounded-*` → `rounded-none`), light-only UI (all `dark:` variants removed — Tailwind v4 applied them from the OS dark setting), `bg-slate-800/900/950` and `bg-black` surfaces → navy `#002f60`, purple / violet / fuchsia / pink / indigo → brand blue, gradients → flat fills, heavy shadows only on overlays.
- Guard: `npm run check:design` (`scripts/check-design-system.mjs`) fails if a legacy token comes back.
- Navbar: dark-mode toggle removed (no dark theme in the design system).

## 2. Notification Center + 1-click actions ("البلاغ والقرار بزر واحد")

- `src/components/layout/NotificationCenter.tsx`: `#0050a2` header, square rows, orange unread marker, **All / Unread / Action required** tabs with counts, department badges (Technical Office / Costing / Sales / Orders / Offer), explicit **Open & Act →** button. Also shown in the Costing workspace (it previously had its own fake bell).
- Deep links open the drawer immediately: `?request=<id>` on Technical Office, Costing and Sales (the drawer loads by id, even when the request is outside the current list/filter); `?order=<salesOrderId>` on Order Release.
- Links fixed on the server so every notification lands on its record: Sales notices without a TCR now link `/internal/quotations?request=<inquiryId>`; Standard-workflow notices carry links; VIP customers get an in-app **Offer ready** notice on issue (before: e-mail only); Standard submit notifies Sales (before: no notice).
- Duplicate role notifications fixed: a role notice fanned out to N members was listed N times to each member.
- `src/components/ui/ActionBar.tsx` (sticky, inline reasons):
  - Technical Office drawer: Assign to… / Take · Open Design Workbench · Approve cable · Return to engineer · Reject · Revise Quotation (V2) & Notify Customer.
  - Costing drawer: Run Costing · Complete / Submit for Approval · Approve Costing · Return to TO · Return for Rework.
  - Sales drawer: Take / Assign · **Approve Pricing & Issue Offer** · Revise Quotation (V2) · Notify Customer · Create Sales Order · Approve SO Document · Open Order Release · Return to Costing / TO.
  - Customer inquiry: sticky **Offer ready — action required** bar with grand total, validity, Download Offer PDF, Download Drum Schedule (PDF), Accept Offer, Request Clarification, Decline.
- One-step issue (`approveAndIssueQuotation`): draft → price (only when approval asks for pricing snapshots) → approve → issue. Revised custom lines get the released cable's TDS PDF as technical offer automatically when none was uploaded (`POST /api/custom-cable-requests/inquiry/:id/attach-tds`, also run by Revise V2; never overwrites an upload).

## 3. Cleanup

- Costing 18 sidebar entries → **6 sections**: Overview & Readiness (Dashboard, Costing readiness, Production readiness, Validation tabs) · Raw Materials & Metals (Raw Materials & Prices; Market Metals (LME) & FX) · Cable BOM (BOM Explorer, one Bulk Import) · CostSheet Parameters (scrap rules live here) · Pricing Rules · Audit (opens `/internal/audit?entity=Costing`). Old `?tab=` links still work. `SettingsPanel`, `ScrapRulesPanel`, `AuditPanel` removed. The audit page gained a "Costing" group filter and is open to Costing roles.
- Technical Office 11 tabs → **5**: My work · Design workbench · Approval & release · All Requests Queue · Governance & KPIs (Engineering mapping, BOM governance, Ticket KPIs). Static Raw Materials Reference and legacy Cable Master Catalog removed; Bulk Excel pre-import and Master Parameters (admin-only) moved to Master Data.
- 28 dead / sample-data files deleted (the 20 of the spec + `CostingSearchSelect`, 3 costing panels, `ErpCustomerRequestView`, customer DrumOptimizer / Statement / ShipmentTracker). Customer mock routes `/customer/drum-optimizer|statement|invoices|shipments` removed (they redirect to the portal home).
- `/internal/logistics`: new **Logistics & Dispatch** workspace (`GET /api/logistics/overview`): dispatch queue of released orders with their 3D container plan, container studies, freight rates (DAP/CIF), drum master; carrier booking marked as external integration.
- `/internal/finance` and `/internal/production`: sample ledgers removed; live Order Release queues, customer finance data (Excel upload feeding Order Release stage 2), clear external-integration notes for D365 / Advaris MES.

## 4. Buttons wired

- Download Drum Schedule (PDF) in the customer offer bar, the Sales drawer and the internal inquiry header.
- TDS PDF on every inquiry line with a material number (plus existing catalog and Documents buttons).
- Product Catalog → Build via parameters → Cable Studio navigation; "Add Matched Cables to Inquiry" and "Send Custom Designs to Technical Office" (batch).
- CRM: **Create Inquiry from Opportunity** (`POST /api/crm/opportunities/:id/create-inquiry`), "Convert Lead → Customer & Opportunity".
- Test accounts: the demo Technical Office team `DEMO-TO` is created when missing so `to.manager` can assign `to.engineer`.

## 5. First boot

`docker/entrypoint.sh` (and `scripts/deployStartup.mjs`) run `node docker/applyCostingSeed.cjs` after the master import: when `CostingEstimateSetting` is empty it applies `database/costing_seed_ready.sql` in one transaction (`APPLY_COSTING_SEED=0` disables it). The Dockerfile copies `database/` and the script.

## 6. Verification done for rc6

See the delivery summary. In short: `npm run build` exit 0; fresh database boot sequence; VIP Calculate on every one of the 432 cables; Flow 1 (VIP catalog → issue → accept → SO → PO validation → finance → production release `SO-NN`); Flow 2 (mixed inquiry V1, TO assign/design/approve, VIP auto-costing, Revise V2, issue, notify, accept, SO); Flow 3 (Standard custom cable through Costing approval to Sales, RFQ intake); CRM actions; 20 Playwright UI checks including notification clicks opening drawers.
