# State of the unfinished work (2026-12-18, at handoff)

All patches apply on top of 77504ee (and on top of the handoff commit on `technical-office`, since they do not touch docs/).

## r1 (2 commits, finished, NOT reviewed)
- Approve pricing rule (D2) and Eland "Where your request is" stage track (D3). Typecheck clean when built; tests added and registered.
- Missing from R1: D4 market prices (not started).

## r2 (1 WIP commit, NOT reviewed): one Sales quotation page
- Typecheck: no new errors.
- No tests written yet for the new page. Old pages were partly slimmed (SalesTechnicalPathWorkspace, QuotationSectionV2 offer logic moved into useV2QuotationOffer). Check nothing was lost from those pages. Routes in src/app/salesWorkspaceRoute.ts.

## r3 (1 server commit done and tested + 1 WIP commit): TO manager pages
- Server (commit 1): done, tests pass on its DB.
- Client WIP: 5 new tsc errors, all from the rename of the Assign screen to the Incoming page:
  - src/components/dashboard/dashboardModels.test.ts and TechnicalOfficeLiveDashboard.tsx import `assignLink`, `followUpLink`, `liveCardLink` from dashboardLinks.ts, which the WIP removed or renamed.
  - TechnicalOfficeQuotationBox.tsx still imports './TechnicalOfficeAssignScreen' (now TechnicalOfficeIncomingPage).
- Left: R3.3 finish Incoming page + jsdom tests, R3.4 Dashboard page + jsdom tests, R3.5 menu, landing, old URL redirects.

## r4 (1 server commit done and tested + 1 WIP commit): costing preview
- Client WIP: 1 tsc error in src/server/costingPreview.db.test.ts line 152 (a JSON value cast; cast through `unknown`).
- CostPreview.dom.test.tsx written, not yet run.

## Not started: R1 part 3 (D4 market prices), R5 one home page, R6 reviews and release.
