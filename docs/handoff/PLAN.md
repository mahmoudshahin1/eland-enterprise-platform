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
- **D2 Approve pricing on a Sales quotation:** the user asked us to apply our recommendation. Rule: nobody approves the pricing of a quotation they own or priced themselves; a Sales manager approves. **Done (R1, merge 25fdf82).**
- **D3 Eland customer:** no email and no notification when an engineer is assigned. The customer can follow the request stage (Technical Office, Costing, ...) inside the app. **Done (R1, merge 25fdf82).**
- **D4 Market prices:** aluminium and copper (LME) and the exchange rates come from the same source OneFlow used. **Done (with C1, merge c14b0cf); the live fetch is untested.**
- **D5 Redesigns (all in English):** one Sales quotation page; TO manager Dashboard + Incoming pages; costing preview before Costing done; one home page per user (the user said: build it if we think it is better; we do).

## Status per work package

All packages are merged into `technical-office` (R6 377e736, B1 c0477a1, T1 bc78f80, B2 52e15cf); F1 and the three
fixes Ehab approved after the first test run on his machine (X1, X2, X3) reach it in the final merge.
The patches of the 2026-12-18 handoff are history only (`docs/handoff/history/patches/`); what was built is in
`docs/handoff/WIP_STATE.md`. **How to test on your machine: `docs/handoff/TESTING_GUIDE.md`. Handover:
`docs/handoff/HANDOVER_REPORT.md`.**

| Pkg | Item | State | Merge commit | Left to do |
|---|---|---|---|---|
| R0 | Report on the 50 old failing tests | Finished: `docs/handoff/FAILING_TESTS_REPORT.md`; the user approved the changes, done in T1 | (docs) | — |
| R1 | D2 approve pricing | Done, Opus review approved (round 4) | 25fdf82 | — |
| R1 | D3 Eland stage follow | Done, Opus review approved (round 4); no notification or e-mail to the customer on engineer assignment | 25fdf82 | — |
| D4 | Market prices (CBE exchange rates, Westmetall LME), daily job and Refresh from market, drafts only | Done with C1, Opus review approved | c14b0cf | Live fetch untested (hosts blocked in the build sandboxes) |
| R2 | One Sales quotation page | Done, Opus review approved (round 3) | 26795e1 | — |
| R3 | TO manager Dashboard + Incoming | Done, Opus review approved | 6f66004 | — |
| R4 | Costing preview before Costing done | Done, Opus review approved | 5bbdaa9 | — |
| R5 | One home page per user | Done, Opus review approved | cce5833 | — |
| C1 | Costing aligned with OneFlow (see below) | Done, Opus review approved | c14b0cf | — |
| R6 | Finishing work: e2e steps, C1 final-review minors, freight at cost on the Sales offer, on-prem worker, docs | Done, Opus review approved | 377e736 | — |
| B1 | Sales list filters and Take ownership | Done, Opus review approved | c0477a1 | — |
| T1 | Old failing tests fixed; one seed for every test account; `npm run test:full` | Done, Opus review approved (round 3) | bc78f80 | — |
| B2 | Customer reply recorded by Sales for offline customers, Close as lost, Add from catalog | Done, Opus review approved (round 3) | 52e15cf | — |
| F1 | Test preparation: TESTING_GUIDE, HANDOVER_REPORT, `.env.example`, portable e2e harness, manifest; B1/B2 follow-ups | Done, Opus review approved (round 3) | final merge | Ehab runs the DB tests, the e2e button test and the build on Ehab's own machine (TESTING_GUIDE section 8.7) |
| X1 | `npm run import:masters` no longer stops at the BOM step on a fresh database (P2002 on `ImportRecordLink`) | Done, Opus review approved (round 2) | final merge (b0a9777, 965909e, 0defd7e) | Confirm on a fresh database (TESTING_GUIDE section 8.7, part 4) |
| X2 | Stale Sales e2e checks and `WorkflowButton.db.test.tsx` drive the one Sales quotation page up to Issue | Done, Opus review approved (round 3) | final merge (943c4a9, 4758eee, bf90326) | Confirm by a run; SM10b and the DB copy-notice check stay red until Ehab decides on the copy notice; the Workflow button on the Sales page is Ehab's decision |
| X3 | Eland D3 e2e request list was empty: test order, not the app | Done, Opus review approved (round 1) | final merge (59c797a) | Confirm by a run of `fresh.sh` |

### C1: OneFlow alignment (the user's decisions)
- The user's five decisions:
  1. Price base: (materials + drums) x (1 + MOH + finance + G&A) for CostSheet runs.
  2. A BOM line that is not in kg blocks Costing done.
  3. OneFlow material prices are imported as DRAFT raw material prices.
  4. No conversion cost.
  5. Approval stays as D2.
- Freight the costing included goes on top of the price at cost (OneFlow gp = tp + ship), its insurance on the final
  price; the financial offer does not add it again.
- Drum standard production length per drum row (OneFlow `cut`); scrap from drums = that length minus the drum length.
- BOM scrap choice per BOM line: a scrap rule, or "Scrap from drums" (off until a drum has a standard length).
- FX: the CBE buy rate. Staleness warnings when the LME or FX prices used are old.
- Eland (VIP) changes: freight already inside the cable prices is not added again on the Container Study chips, the
  contract step, the customer footer, the staff summary bar, the financial offer panel, the inquiry export and the
  offer document; where every group's freight is in the cable prices they read "Included in cable prices" instead of
  0.00 (R6 adds the same on the Eland offer document viewer and the issued PDF, and "(in cable prices)" next to the
  Container Study's estimated sea freight). Layouts unchanged; without such freight nothing changes.

## Specs (as planned; all built)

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
- End-to-end button harness: `docs/handoff/e2e/` (steps and environment in its README; paths default to the
  repository). Needs DATABASE_URL (a database ending in `_e2e`), TEST_ACCOUNTS_PASSWORD and jsdom in `.e2e-work/tools` (no
  variable needed; `E2E_TOOLS` is an optional override; never commit the values).
- How to install, run and test everything (DB tests, e2e button test, build, every role): `docs/handoff/TESTING_GUIDE.md`.
- Every test account: `npm run seed:test-accounts` (`docs/handoff/TEST_ACCOUNTS.md`).
