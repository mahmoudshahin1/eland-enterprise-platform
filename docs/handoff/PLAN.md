# Handoff plan: round 12 (the user's message of 2026-12-18 10:52 UTC)

Branch: `technical-office` on mahmoudshahin1/eland-enterprise-platform.
Tested base: commit 77504ee (clean install, 245/245 end-to-end button checks, tsc no new errors, full suite 3743/4000 with the 50 old failures). Everything below is on top of it.

## The user's working rules (apply to every item)
1. Before building, put every item in the to-do list and in the progress tracker artifact ("Energya Quotation progress tracker", task id `q12redesign`, subtasks q12-1..q12-9) as a checklist. Tick each item when it is done.
2. Split the work into blocks of related items. Right after each block is built, a **separate reviewer agent** (Opus, higher effort than the builder) reviews it. Fix its findings and re-review until it approves. Record each review in the to-do list and the tracker.
3. Every screen and word is in **English**.
4. The Eland (VIP) customer pages and the customer flow keep their behaviour unless an item below says otherwise.
5. Server checks for every rule; the UI only mirrors them. Tests for every behaviour (server tests on a DB, jsdom click tests for buttons). No new tsc errors. Never push to main, never force-push.
6. When done: full registered suite, end-to-end button test for every role, `npm run build` (dist/ is tracked), commit, push `technical-office`, refresh the zip, report to the user in Egyptian Arabic.
7. No time estimates in reports; report per block.

## Decisions the user took (10:52 UTC)
- **D1 Finance import of credit figures:** any Finance user (not only the manager) may import credit figures. Keep as built. Nothing to do.
- **D2 Approve pricing on a Sales quotation:** the user asked us to apply our recommendation. Rule: nobody approves the pricing of a quotation they own or priced themselves; a Sales manager approves. **Done in R1 (unreviewed).**
- **D3 Eland customer:** no email and no notification when an engineer is assigned. The customer can follow the request stage (Technical Office, Costing, ...) inside the app. **Done in R1 (unreviewed).**
- **D4 Market prices:** aluminium and copper (LME) and the exchange rates come from the same source OneFlow used. **Not built.** See "OneFlow" below.
- **D5 Redesigns (all in English):** one Sales quotation page; TO manager Dashboard + Incoming pages; costing preview before Costing done; one home page per user (the user said: build it if we think it is better; we do).

## Status per work package

Work for each package is saved as git patches in `docs/handoff/patches/<pkg>/`. Apply with:
```
git checkout -b red-<pkg> technical-office
git am docs/handoff/patches/<pkg>/*.patch
```
The last patch of r2, r3 and r4 is a WIP commit: unreviewed, may not typecheck (see `docs/handoff/WIP_STATE.md`).

| Pkg | Item | State | Left to do |
|---|---|---|---|
| R0 | Report on the 50 old failing tests | Draft written: `docs/handoff/FAILING_TESTS_REPORT.md` | Confirm group 8 (2 tests), then give the user the report in Arabic. Ask before changing any test |
| R1 | D2 approve pricing | Built, tests added (commit "Sales quotation pricing: ..."); not reviewed | Review, merge |
| R1 | D3 Eland stage follow | Built, tests added (commit "Eland customer: Where your request is ..."); not reviewed | Review, merge. Check no notification or email goes to the customer on engineer assignment |
| R1 | D4 market prices | Not started | Build (spec below) |
| R2 | One Sales quotation page | Client WIP (new `src/components/sales-quotation/`, `src/domain/salesQuotationPage.ts`, `useV2QuotationOffer.ts`, `SalesRoutingPanel.tsx`, `SalesDetailsActions.tsx`); not committed before, no tests yet | Finish, tests, review |
| R3 | TO manager Dashboard + Incoming | Server done and tested (commit ce4e4b2: regions Local/Export, engineers per week or month, Incoming Due filter, released this week/month). Client WIP (Incoming page renamed from Assign screen, Dashboard parts) | Finish client (R3.3 Incoming page, R3.4 Dashboard page, R3.5 menu, landing and old URL redirects), jsdom tests, review |
| R4 | Costing preview before Costing done | Server done and tested (commit c7a9221: dry run of the Costing-done checks and the V2 costing). Client WIP (CostPreviewPanel, useCostPreview, CostPreviewModel, a jsdom test) | Finish, run tests, review |
| R5 | One home page per user | Not started | Build after R2 and R3 merge |
| R6 | Reviews, full test, push, zip, report | Not started | As in the working rules |

## Specs for what is left

### D4 market prices (R1, part 3)
- OneFlow is not on GitHub any more (its branch `reference/oneflow-4.8` is gone and its objects are not in the repo). What survives is the port in `scripts/costing/oneflowMarketFetch.ts` ("Ported read-only from origin/reference/oneflow-4.8 server.js"), used once by `scripts/costing/co1Import.ts`.
- OneFlow's sources, kept in that file:
  - Exchange rates: Central Bank of Egypt page `https://www.cbe.org.eg/en/economic-research/statistics/cbe-exchange-rates`, parsed by `parseCbe` (USD, EUR, GBP buy and sell).
  - LME cash prices for copper and aluminium: Westmetall `https://www.westmetall.com/en/markdaten.php`, parsed by `parseLme` (AL, CU and the date).
- Both hosts were blocked from the build sandbox (proxy 403), so the fetch could not be tested there. Build it so it can be tested with saved HTML fixtures, and try it live wherever the next agent runs.
- Build: a server service that fetches both, stores FX through the existing costingExchangeRateRepository flow (create, submit, approve) and metals through marketMetalImportRepository (create, approve, publish), as co1Import.ts does; a daily job (working days Sunday to Thursday); a "Refresh from market" button for Costing/Finance users who already manage these prices; a clear "last updated" date and source on the screens that show the prices; failures shown plainly, the last good price kept. Ask the user before anything that changes who approves prices.
- Other OneFlow-related repos checked: `mahmoudshahin1/metal` (a single-page metals productivity dashboard, not OneFlow) and `pop2020/energya-connect-platform` (no OneFlow code). The user said OneFlow exists on their Claude Code; if the next agent can reach it, use it for D4 and to compare the Sales page (R2) and costing preview (R4).

### R2 One Sales quotation page
One page per Sales quotation that holds everything Sales needs in order: header (customer, region, owner, version, stage), lines, attachments, Send to Technical Office, the TO result, Costing result, and the V2 offer (create draft, price, approve pricing per D2, issue). Replaces jumping between the inquiry detail, the technical path workspace and the V2 panel. Old URLs redirect to it.

### R3 TO manager pages
- Dashboard: clickable cards that open filtered lists; Export vs Local progress; every engineer, what each is working on and how many each finished; whole-team view; per-engineer performance; period switch (week / month).
- Incoming: all incoming quotations and inquiries in one list with filters (region, due, state), and Take / Assign / Delegate / Open.

### R4 Costing preview
In the Costing box, before "Costing done", a preview that runs the same checks and the V2 costing as a dry run and shows the result and any blocking problems, without saving.

### R5 One home page per user
One landing page per role that replaces the two dashboards each user sees now, built from the R2/R3 pieces. Keep the per-role landing rules from WP-A (nav policy). Old routes redirect.

## Test and environment notes
- Shared builder rules used this round: `docs/handoff/BUILDER_RULES.md`.
- End-to-end button harness (was outside git): `docs/handoff/e2e/`. Paths inside point to /home/user/...; adjust. Needs env vars DATABASE_URL, TEST_ACCOUNTS_PASSWORD (never commit them).
- Sample accounts: scripts/seedQuotationFlowAccounts.ts with SEED_QUOTATION_FLOW_ACCOUNTS=1.
