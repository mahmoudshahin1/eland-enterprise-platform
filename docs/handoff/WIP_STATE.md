# State of the unfinished work (2026-12-18, at handoff)

All patches apply on top of 77504ee (and on top of the handoff commit on `technical-office`, since they do not touch docs/).

## r1 (2 commits, finished, NOT reviewed)
- Approve pricing rule (D2) and Eland "Where your request is" stage track (D3). Typecheck clean when built; tests added and registered.
- Missing from R1: D4 market prices (not started).

## r2 (1 WIP commit, NOT reviewed): one Sales quotation page
- Typecheck: no new errors.
- No tests written yet for the new page. Old pages were partly slimmed (SalesTechnicalPathWorkspace, QuotationSectionV2 offer logic moved into useV2QuotationOffer). Check nothing was lost from those pages. Routes in src/app/salesWorkspaceRoute.ts.

## r3 (server commit + client finished, NOT reviewed): TO manager pages
- Server (3dddb37): done, DB tests pass on its DB.
- Client: the manager's Technical Office page has two tabs, Dashboard (`?tab=manager-dashboard`, his landing) and Incoming (`?tab=incoming`); the administrator has both beside his own tabs. Menu: Dashboard and Incoming replace the Technical Office entry for the manager; /internal reads "Company overview" for him.
- Old links redirect (managerLegacyLink): `?tab=quotations&...` (Assign) opens Incoming with the same filters; `?tab=quotations-live` opens the Dashboard, its `card=` links the matching list, its `follow=` links the same follow-up page on the Dashboard.
- Review fixes (r3 round 2): the Dashboard has Today (received per region, forecast to 17:00) and the follow-up pages (`?tab=manager-dashboard&follow=office|team:<REGION>|engineer:<id>`); Incoming has a "Received today" filter (`received=today|today_open`); finished views ignore Due; the VIP count of Released this week / month is exact. The retired Live dashboard and its panels are removed.
- jsdom click tests (managerPages.dom.test.tsx, dashboards.dom.test.tsx, navigationWiring.dom.test.tsx) run where jsdom is installed (E2E_TOOLS, default /home/user/e2e-tools/node_modules).

## r4 (1 server commit done and tested + 1 WIP commit): costing preview
- Client WIP: 1 tsc error in src/server/costingPreview.db.test.ts line 152 (a JSON value cast; cast through `unknown`).
- CostPreview.dom.test.tsx written, not yet run.

## Not started: R1 part 3 (D4 market prices), R5 one home page, R6 reviews and release.
