# State of the work (round 12)

Every package of round 12 is built, reviewed by a separate Opus reviewer until approved, and merged into
`technical-office` (last merges: R6 377e736, B1 c0477a1, T1 bc78f80, B2 52e15cf; F1, X1, X2 and X3 come in the
final merge). The patches
handed over on 2026-12-18 are kept as history only in `docs/handoff/history/patches/`.
**Testing on your machine: `docs/handoff/TESTING_GUIDE.md`. Handover with every block: `docs/handoff/HANDOVER_REPORT.md`.**

## What was built, per package (merge commit, then the main commits)

### R1: Sales pricing approval (D2) and Eland request stage (D3), merge 25fdf82 (review round 4)
- D2: nobody approves the pricing of a Sales quotation they own or priced themselves; a Sales manager does. Server
  rule on every approve path (V2 approve, approve-commercial, legacy price/approve), the Issue and the approval under
  a row lock, no re-price after approval; Eland (VIP) keeps its own approval. Commits 88b2ce1, c2f6b93, d423735,
  68c42ff, f6af12b, 6820644.
- D3: the Eland customer follows "Where your request is" by department only (Received, Technical review, Costing,
  Preparing your offer, Offer sent), from server data; no e-mail and no notification to the customer when an engineer
  is assigned. Commits e92ed6f, 22473e3.

### R2: one Sales quotation page, merge 26795e1 (review round 3)
- One page per Sales quotation (`src/components/sales-quotation/`, `src/domain/salesQuotationPage.ts`): a header with
  where it is now, the facts and the one next step (Send to Technical Office, Create draft, Price, Approve pricing,
  Issue, Sales order), and the sections as tabs kept in the address (Details, Lines, Technical Office & Costing,
  Offer, Drums & cutting, Versions, Workflow). Old links open it. A Sales representative never gets a line costing.
  Commits 98527b4, a5e0dcd, 524859d, dec0857, cd9a710.

### R3: TO manager Dashboard and Incoming, merge 6f66004
- Server: regions (Local, Export), engineers per week or month, Incoming Due filter, released this week or month
  (3dddb37). Client: Dashboard (cards that open filtered lists, Today, follow-up pages) and Incoming (filters, Take,
  Assign, Delegate, Open); menu, landing and old-link redirects (45d4fea, 7cc939b, 4e8ff0a).

### R4: cost preview before Costing done, merge 5bbdaa9
- In the Costing box, "Run preview" runs the Costing done checks and the V2 costing as a dry run and shows each
  cable's cost, the total, the rates used, what would stop Costing done (with what to fix) and the warnings. Nothing is
  saved. Costing done mirrors the server. Commits ea45cff, 0c617db, 6f75530.

### C1: costing aligned with OneFlow, and D4 market prices, merge c14b0cf
- The user's five decisions on the OneFlow comparison:
  1. The Sales price is built on (materials + drums) x (1 + MOH + finance + G&A) for CostSheet runs (ad2dae3, 5ac59a4,
     f4dd518: on every price path; the pricing snapshot still records the material cost).
  2. A BOM line that is not in kg blocks Costing done (c1d5f4a).
  3. OneFlow material prices are imported as DRAFT raw material prices (8a85578, dry run by default).
  4. No conversion cost is added.
  5. Who approves stays as in D2.
- Freight: when the CostSheet costing included the container-study freight, it goes on top of the price after the
  margin and the discount, at cost (OneFlow gp = tp + ship), with its insurance on the final price; the financial
  offer adds nothing again for those shipment groups (58767a7, f67032f, 9066536).
- Drum standard production length per drum row (OneFlow `cut`), capped at 50,000 m; scrap from drums is that length
  minus the drum length (f4dd518, 84faeaf).
- BOM scrap choice per BOM line (a scrap rule or "Scrap from drums"), kept when the BOM is loaded again; the drum tick
  is off until a drum has a standard production length (c1d5f4a, 3f2f653, 84faeaf).
- FX: the CBE buy rate is used; warnings when the LME or FX prices used are old (c1d5f4a, 84faeaf: Cairo rate day).
- D4 market prices (2d759bb, 58767a7, f67032f): exchange rates from the Central Bank of Egypt page and LME cash prices
  from Westmetall, the sources OneFlow used. A daily job on working days (Sunday to Thursday) and "Refresh from
  market" for the people who already manage these prices. Fetched prices are saved as drafts only and go through the
  usual approval. The screens show the date and source of the last fetch and a failed fetch plainly; the last good
  price is kept.
- Eland (VIP) changes (owner approved as part of C1): freight already inside the cable prices is not added again on
  the Container Study chips, the contract step, the customer footer and the staff summary bar, the financial offer
  panel, the inquiry export and the offer document; where every group's freight is in the cable prices they read
  "Included in cable prices" instead of 0.00. Without such freight they show exactly what they showed before. Layouts
  unchanged.

### R5: one home page per user, merge cce5833
- /internal puts the role's own work first (Sales dashboard, TO manager Dashboard, Costing counts, ...); the old
  dashboards redirect; per-role landing kept (box roles still land on their box). Commits 91e0659, 5740174, b1667cb.

## R6 finishing work, merge 377e736
- e2e steps for R4, C1, D4, D3 and R2 (`docs/handoff/e2e/`), the Sales offer's "Incl. freight at cost" per line,
  the market price route checks rights before the kind, the C1 final-review minors (freight coverage filtered in the
  database, "Included in cable prices" on the Eland offer document and the issued PDF, "(in cable prices)" on the
  Container Study), one wording for the "No drum price" warning, the market price settings in the env examples, and
  these documents.
- The company server stack (`deploy/onprem/docker-compose.yml`) now has a `worker` service (same image and settings
  as the app, `node dist/worker.cjs`), so the daily market price fetch runs there; it also runs the Import Center
  jobs, so the app and the worker share the `energya_storage` volume for uploaded files (the image makes
  `/app/.storage` owned by the app user). Before this, that stack had no worker: no daily fetch and no background job.
- An issued Eland offer shows the freight row its own snapshot stored (same as its PDF); only a live draft follows the
  screen's "Included in cable prices".
- "Incl. freight at cost" on the Sales offer shows what the Price added: the Price step (V2 and the quotation made
  from an inquiry) records that amount in the pricing snapshot (`freightAtCost`, additive nullable column, migration
  `20261219140000_r6_pricing_snapshot_freight_at_cost`); the staff read shows it as recorded and works nothing out
  again. Lines priced before this show nothing until priced again. Needs `prisma migrate deploy` and
  `prisma generate` where it is deployed.

## B1, T1, B2 and F1
- B1 (c0477a1): Sales list filters and Take ownership. T1 (bc78f80): the old failing tests fixed, one seed for every
  test account, `npm run test:full`. B2 (52e15cf): customer reply recorded by Sales for offline customers, Close as
  lost, Add from catalog. F1: the testing guide, the handover report, `.env.example`, the portable e2e harness, `npm
  run manifest`, and small B1/B2 follow-ups. Details per block: `docs/handoff/HANDOVER_REPORT.md`.

## X1, X2 and X3: the fixes Ehab approved after the first test run on his machine (commit 7239939)
- X1 (b0a9777, 965909e, 0defd7e): `npm run import:masters` no longer stops at the BOM step on a fresh database. The
  link loop sat inside the 500-row chunk loop (since the root commit 48aac04), so the second chunk linked the first
  chunk's lines again (P2002), the BOM transaction rolled back and Drums never ran. `src/server/bomImportLines.ts`
  writes every chunk, then links each line once; the steps moved unchanged into `src/server/masterImportSequence.ts`.
  Re-run safe. Expected on a fresh database: Raw Materials 74, Cables 432, BOM 4822 (164 skipped, 81 duplicate
  observations), Drums 103.
- X2 (943c4a9, 4758eee, bf90326): the stale Sales e2e checks and the Sales cases of `WorkflowButton.db.test.tsx` drive
  the one Sales quotation page up to Issue (helpers in `docs/handoff/e2e/salesPage.mjs`, guarded by
  `src/components/sales-quotation/salesPageE2eHelpers.dom.test.tsx`). SM10b and the DB copy-notice check stay red
  until Ehab decides on the copy notice.
- X3 (59c797a): the empty Eland request list in `elandStageTrack` was the test order; `fresh.sh` runs it after
  `r2Customer` (`scripts/e2eStepOrder.test.ts`). No app change.
- Each was planned by the coordinating Opus 5.5 thread, built by Opus 5.5 and approved by a separate Opus 5.5
  reviewer (X1 round 2, X2 round 3, X3 round 1). Sonnet was not available and was not used.

## What is open
- **Ehab runs the final verification** on his machine (`docs/handoff/TESTING_GUIDE.md` section 8.7): the full DB
  suite, the full e2e button suite, the Sales-to-Issue path, BOM / Drums / Costing data on a fresh database, the Eland
  VIP request list, the typecheck and the build, with baseline and new failures reported apart.
- **Waiting for Ehab's decision**: the copy notice after Copy to new version (SM10b and the DB copy-notice check red
  until then); the Workflow button on the Sales page; the risk that `costingPreview` / `costingScrap` fail on a
  BOM-less e2e cable; a defence-in-depth fix for the latent customer-scope case in `src/server/customerScope.ts`
  (unreachable today); the pre-existing raw `pricingSnapshot` in a customer's quotation read.
- **DB-backed tests not run in the R6 environment**: the Prisma engines could not be downloaded there, so the
  `*.db.test.ts` files and the server were not run. Pure and jsdom tests ran. Run the full suite on a database
  (`npm run test:full`, `docs/handoff/TESTING_GUIDE.md` section 8.3).
- **The e2e button test was not run after round 12** (no server or database where R6 was written). The new steps are
  in `docs/handoff/e2e/steps/` and in the `fresh.sh` order.
- **R0, the old failing tests**: approved by the user and done in T1 (`docs/handoff/FAILING_TESTS_REPORT.md`).
- **The live CBE and Westmetall fetch is untested**: both hosts were blocked from every build sandbox. The parsers are
  tested on saved pages; the first live "Refresh from market" (or the e2e step `marketRefresh`) is the real test.
