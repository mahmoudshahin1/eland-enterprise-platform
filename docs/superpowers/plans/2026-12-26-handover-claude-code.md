# Handover to Claude Code, 26 December 2026

Branch: `wip/c2-bulk-cables`. It holds the work of all four parts: cleanup, design, ordinary flow, permissions.
Beside it: [the C2 plan](2026-12-26-c2-cables-in-quotation.md). The path and its rules: [STANDARD-FLOW.md](../../handoff/STANDARD-FLOW.md). The look: [SHAPE_A.md](../../design/SHAPE_A.md).
This file is enough to start. Do not read the older handoff files unless a task names one.

## 1. How to work

The owner wants one lead with several agents under it, Claude Code on Sonnet, and as few tokens as possible.

- **The session is the lead.** It splits the work, starts the subagents, joins their work, runs the tests and pushes. **Only the lead pushes.**
- **Up to 3 subagents at once, on Sonnet.** Each has its own files, with no overlap, and its own git worktree.
  1. Technical Office and Costing screens (section 4, tasks 2 and 3).
  2. Procurement, Planning, Finance and Order Release screens, what design left half done, and the page of field settings (tasks 4, 5 and 8).
  3. The end-to-end steps and the trial scripts (task 6), then the unused V2 back end (task 7).
- **After these, by the lead, one after another:** load check, the whole path, the videos, the final report (tasks 10 to 13).
- **One review at the end, not one per task** (section 7): a separate reviewer agent on Opus 5.5, at a higher effort than the builders. Fix what it finds, then the same reviewer checks the fixes.
- **Short briefs.** A subagent gets its task, its file names and the rules of section 2 that touch it, not this whole file. No second reader for the same files.
- **Checklist first.** Put every item in the to-do list, tick each when it is done.
- Speak to the owner in short, simple Egyptian Arabic. Screen text stays English. Ask only what only he can answer.

### Before each push
1. `git fetch`, bring the branch in. Never overwrite somebody's commit, never force-push.
2. Run the tests of what was touched, and `npx tsc --noEmit -p .` (0 errors).
3. `npm run check:design`, `npm run check:boundaries`, `npm run check:secrets`, `npm run build`.
4. Push to `wip/c2-bulk-cables` only.

## 2. The owner's rules

- **Nothing goes into `main` or `technical-office`, by push or merge, without his yes to that merge.**
- **His own database `energya_quotation` is never opened.** Work on a separate test database with made-up data.
- This repository is public: no password, price, customer name, BOM or real file in it, in a commit message or in a picture. If a secret turns up, name the file only.
- No BOM file or its content leaves the company's system.
- The VIP flow and its rules do not change. A VIP customer sees own costs and prices. VIP pages take the new look only.
- Each department sees its own pages and data only, on the server too.
- Before adding anything, check that nothing similar exists. What is added has its screen and fields, not the API alone.
- Nothing is lost in a cleanup.
- Design: no radical change, one font (Figtree), no navy banner. Keep the data, the API calls and every `data-testid`.
- An old test is changed only when it states a rule he has changed since; name it in the commit. Any other failing old test is reported, not edited.
- Material prices in new files are per kilogram. The old master file is per tonne; that fix waits for the next price file.

## 3. First steps

1. `git fetch`, check out `wip/c2-bulk-cables`, then **`npm ci`**: the database client in the lock file moved to 6.19.3.
2. Make a separate database, for example `energya_dev`, as in [TESTING_GUIDE.md](../../handoff/TESTING_GUIDE.md), sections 2 to 6. Its migrations are applied by `npx prisma migrate deploy`. Check the name in `DATABASE_URL` before every command that writes.
3. Tests of the screens need jsdom: install it as in TESTING_GUIDE section 2, or set `E2E_TOOLS` to a folder that has it. **Without it every `*.dom.test.tsx` passes with nothing run.**
4. Run the full suite once (`npm run test:full`) and keep the list of failures. Compare with section 8.
5. **Look at the app in a real browser before building.** Nobody has seen the new screens in one. Widths 1440, 1100 and 390; menu open and closed; row hover; print. Start with:
   - sign-in, Sales home, New Quotation, a quotation's offer, the register at 1100
   - Technical Office manager's home, the Costing page
   - customer home with a company logo, a VIP inquiry
   - Drum Master, Packing rules, the nine administration tabs, one dialog of each kind

   Write down the defects, fix them with the task that owns the page.

## 4. What is left

Do 1 to 9, then 10 to 13 in order.

1. **Defects of the browser look** (section 3, step 5).
2. **Technical Office screens in the new look**, with cable upload, cable import, the VIP cable pages and the container study. They have the colours and shared pieces only. Page to component: [E2-SCREENS.md](../../design/E2-SCREENS.md), rows `t_*`, `e_*`, `s_*`.
   - Also there: **a returned file and a line with no material number** (a custom cable, or a line the customer typed). The review shows a new cable and adds a second line, with no word about the old one; Release then stops on the old line. Offer the lines without a number as a target (`linesOfCables` in `src/server/cableLibrary/quotationLineUpdate.ts`), or say it in the review.
3. **Costing screens in the new look**: rows `c_*`. Keep the freight line.
4. **Procurement, Planning, Finance and Order Release in the new look**: rows `o_*`.
5. **Half done in the design:**
   - "Record customer reply" becomes "Approve offer" where Sales approves an ordinary offer; the rule behind it is ready. `RECORD_CUSTOMER_REPLY_LABEL` in `src/domain/customerDecisionOnBehalf.ts`, the title in `CustomerReplyDialog.tsx`, tests `SalesQuotationCustomerReply.dom` and `salesQuotationPageReply`.
   - `ForgotPasswordForm.tsx` has white text on a dark panel kept by `LoginPage.tsx`: restyle the form, remove the panel.
   - "Switch account" opens the old `LoginModal.tsx`: point it to `/login`, then remove the window.
   - The customer's inquiry page shows three progress lines: see whether that is too much.
   - With "New design" off, the old Sales dashboard is still there; dark mode is passed around with no button.
   - The overview's label "Priced, offer to approve" is set on the page (`InternalDashboard.tsx`); the server still says "Priced, ready for the customer" (`domain/salesDashboard.ts`, `companyOverviewService.ts`). Change it at the source, with its test.
   - `previewIntake` and `commitIntake` in `rfqIntakeApiService.ts` have no screen. The server refuses Sales there on an ordinary quotation, and its message still says "or add a cable".
   - Seven platform settings are stored and nothing reads them; the page says so.
6. **End-to-end steps and the trial.** In `docs/handoff/e2e`: `steps/sales.mjs` and `steps/fullPath.mjs` press the removed New Quotation controls, `steps/salesPage.mjs` looks for removed tabs, `steps/roles2.mjs` for "Priced, ready to send". A request now needs a file or pasted text; the cables come in the Technical Office step. The trial with pictures (`docs/handoff/e2e/flowCheck/run.sh`, its README) passed on 24 December and has not run since the rules and screens changed. VIP, Urgent, packing and the customer portal are not in it. It drops and rebuilds its own `_e2e` database and refuses any other.
7. **Remove the unused V2 back end** (the owner said yes on 26 December): section 5.
8. **A small page in Administration for the inquiry field settings** (the owner said yes on 26 December): one row for each field with its label, shown or hidden, required or not, and Save. Nothing edits them since the V2 screens went. It uses the endpoints that exist (`/api/admin/platform/fields`; reading also through `/api/inquiries/meta/field-definitions`) and the table PlatformFieldDefinition: first see what they already take, add no second store. Administrator only, on the server too. One section of its own beside the other administration tabs, in the new look, with a test that a change shows on the inquiry page. For the second subagent.
9. **Small faults to look at:** Master Data can reload without end in a test (`reload` writes browser storage, whose event calls `reload`); Readiness shows fixed numbers when the server sends none; `POST /api/technical-office/requests` answers 500 to an empty body.
10. **Load check:** many users at once, big lists, an upload of 300 cables. Say what was tried, the numbers, and what slows down first. Reading workbooks is the heavy part: a worker with a time limit is the lasting answer.
11. **The whole path by clicks**, one account for each department: ordinary, then VIP. Then the owner's real BOM files, when he gives them.
12. **Two videos** on the finished screens, made-up data: one for VIP, one for the ordinary quotation starting from Sales. Clear enough to teach the way of working. No recording script exists yet.
13. **Final report** for the owner: done, left, what should be added, what the platform needs, load, security, permissions, and the decisions of section 6 so that he can change them. Say there that the flow trial of 24 December, the design reviews and a check of the permissions used a headless browser started from a shell on our cloud computers, on made-up data only.

After the build, each with its own yes: cleanup steps 2 to 10 (https://claude.ai/artifact/TW4vngPquPkpRe7BMDw3Wj; tools `scripts/cleanup/inventory.mjs take|compare` and `npm run check:boundaries`, 93 known crossings), and moving the business rules from Administration to each department.

## 5. The unused V2 back end (task 7)

The V2 Platform screens are gone (86df1947). **Most `/api/v2/...` addresses belong to the main project** (inquiries, quotation, drum plan, costing runs, container study, shipping cost). Only this goes:

| Goes | Note |
| --- | --- |
| In `v2PlatformRoutes.ts`: module list and pages, ownership, access explanation, audit events, integrations (16 endpoints) | No screen, tests only |
| There too: number sequences, list, edit, allocate (3 endpoints) | The tables stay |
| `/api/admin/platform/dashboard/kpis` | No screen |
| `moduleRegistry`, `moduleIa`, `modules`, `dataOwnershipMatrix`, `platform/services/*`, `effectiveAccess`, `securityAccessService` | Only what nothing else imports: check each one first |
| Permissions PLATFORM:NUMBER_SEQUENCE (view, manage, allocate) | Only those endpoints use them |
| Their lines in `src/domain/accessPolicy.ts` and in the tests of the routes | A path without an own line is still closed without a session |

| Stays | Why |
| --- | --- |
| `/api/v2/metadata/fields`, `/api/admin/platform/fields`, PLATFORM:METADATA, table PlatformFieldDefinition | The inquiry register and page read these settings. The page of task 8 edits them |
| Tables NumberSequence, NumberSequenceCounter, NumberSequenceRevision | They number the quotations and orders |
| Table AuditEvent, permission ADMIN:SECURITY:VIEW | Used by the main project |

Tables SecurityGroup, SecurityGroupMember, SecurityGroupRole: dropping them needs a migration. Ask the owner before anybody looks in his database. If one holds a row, stop and tell him; drop nothing.

## 6. What is done, and the decisions behind it

The owner said "don't wait for me", so the lead decided these. He can change each.

| # | Decision | Where |
| --- | --- | --- |
| 1 | Sales adds or changes no cable, length or quantity on an ordinary quotation, on any route | `src/domain/salesLineAccess.ts`, `assertMayChangeLines` in `inquiryVersionGuard.ts` |
| 2 | An ordinary customer sends a request with a file alone | `src/domain/customerRequest.ts`, `customerRequestHandOver.ts` |
| 3 | Sales answers an ordinary offer without waiting for the customer; never VIP | `customerReplyOnBehalfService.ts` |
| 4 | A returned cable file updates its line after the engineer confirms | `cableLibrary/quotationLineUpdate.ts` |
| 5 | One approval queue; a Section Head only for the own team | `technicalOfficeSectionHead.ts` |
| 6 | Technical Sheet: Technical Office, Costing, administrator. Costs and material prices: Costing, administrator; Procurement keeps the prices it gave | `bomAccess.ts`, `lineAttachmentVisibility.ts` |
| 7 | LE and EGP are one currency; the offer lists each drum length with its count; freight counted once | |
| 8 | Every department reads its own data only. Sales sees where its own quotations are, the administrator sees all, Order Release is off Procurement's menu | below |
| 9 | A forgotten password is answered with a code by e-mail when the mail service is set up; else the administrator issues it. The AI assistant stays off | `passwordResetMail.ts` |

**Permissions and security (decision 8), how it works:**
- `src/domain/accessPolicy.ts` is the one table: which role may call which address. `src/server/accessGate.ts` applies it to everything under `/api`. **A new address is closed without a session by default;** give it a line when a department must not have it.
- `src/server/salesRecordScope.ts`: Sales reaches the records of its own quotations, and its region.
- `src/server/bomAccess.ts`: who reads materials, costs and prices, and the answers without them.
- `src/domain/internalNavPolicy.ts`: the menu. The server does not rely on it.
- `src/server/safeWorkbook.ts`: every uploaded workbook goes through it. `httpSecurity.ts`: limits on sign-in and on requests.
- Tests that hold it: `departmentAccess.routes.db`, `costsAndSheetsClosed.routes.db` (every GET address as every role; takes over two minutes), `everyRouteNeedsASession`, `salesRecordScope.routes.db`, `serverWiring.routes.db`, `accessPolicy`.

**Look:** the foundation, Sales, New Quotation, orders, register, customer portal, VIP pages, sign-in, CRM, service desk, administration, master data, logistics, audit trail, company overview. After merging older code run `node scripts/design/applyShapeA.mjs`. A dialog with a form uses `ui/FormModal.tsx`.
**Cleanup:** step 1 (dead code out, nothing lost), V2 screens out.

### In the approved design, left out because nothing is behind it
Item code, metres and Costing's time on the offer; the late mark on the oldest open quotations and in the register; customer initials; dates on the customer's progress stages; a count on every catalogue category; the cross-section per cable; the 3D picture in Shipments; the staff search box; Help & Support for staff; "Release to Customer" on a Sales row. Tell him in the final report.

## 7. The one review at the end

No reviewer has seen these; start there:
- `1cba74b` and the last small fixes of `05e81aa` (design).
- `5bd41c2b` and `86df1947` (cleanup: review fixes, V2 screens out).
- `16f36039`, `455f1793` and the merges after them (ordinary flow). Look first at `CommercialInquiryDetail.tsx`, `SalesRequestDrawer.tsx`, `masterData/RawGrid.tsx`.
- The commit "Second review of the permissions…", and merges `288c4dfa` and `4314c1da` (permissions). In the last one two rules on who reads costs became one, in `bomAccess.ts`.
- Everything built after this file.

Also ask the reviewer: does each answer of the server hold only what its reader may have, for each role and for an ordinary customer before the offer is issued; is anything on a screen that the server refuses; is any address reachable that no screen uses.

## 8. Tests that fail already

They fail without the new work too, compared with the branch before it. Report them, do not edit them without the owner. A file not listed here that fails is new.

- `src/components/quotation-flow/`: CostPreviewPanel, TechQuoteHelpers, TechQuotePageButtons.db, TechnicalOfficeQuotationPilot.dom, WorkflowScreens.dom
- `src/domain/costing/`: costSheetBomScrap, costSheetFreightPolicy, costSheetStaleness, defaultDrumPlan
- `src/domain/`: costingV2CommercialPricing
- `src/platform/`: cableBomConflictGovernance, cableBomPersistenceRemediation, containerStudyDfc, v2CostingRunPersistence, workflowRuntime
- `src/server/`: cableCatalogAccess.db, commercialOfferPdf.engine, costingLineageDurability, costingPreview.db, costingRunTeardownIsolation, customerScopeGuard, customerShippingCost.persistence, decision5Issue, demoMode, draftCommercialOffer, inactiveCompanyAccess.routes.db, increment10.costing, increment11.commercial, increment12.pricing, increment13.phaseE, increment4.readiness, increment5.governance, lineCostingAccess.db, quotationFlowTechnicalPage.db, quotationRevisionLookup, salesPricingApproval.db, salesTakeOwnership.db, shippingCostMaster.e2e
- `src/server/cableLibrary/`: cableMatching.db
- `src/server/cableVersions/`: cableVersions.db
- `src/server/costing/`: costSheetC1.db, costSheetC1FollowUps.db, costSheetDrumStandardLength.db
- `src/server/importCenter/`: routes.http

Two more end badly without a failed check: `server/increment13.bomScrap` hangs after an error of the database client (see again after `npm ci`), and `quotation-flow/PriceRequestsAndFreight.dom` passes but does not exit. Give `costsAndSheetsClosed.routes.db` more than 90 seconds.

## 9. Waiting for the owner

**Questions, kept as the app does today:**
1. Production length limits: 1,500, 2,500, 4,000 and 6,000 m.
2. Cutting scrap per piece.
3. Does Sales see a cable's total cost?
4. A Sales representative reads the region and changes only the own records; a manager changes the region. Right?
5. CRM leads, reports and projects, customer-service cases without a quotation, and VIP requests are open to all of Sales. Keep?
6. Only the Sales manager changes CRM settings and targets, and makes a direct order from stock. Right?
7. Does the auditor see costs in the audit trail? Does Finance keep Sales Orders on its menu?
8. An account locks after 5 wrong passwords. Keep?

**Later, by his word of 26 December; do not ask again for now:** real tape weights, the margin rule for new cables, 5 to 10 real BOM and TDS files.
**From him:** prices for the materials that have none.
**Rules from his partner,** if any come.

**Before release:**
- Each Technical Office Section Head needs a team with a market region (Administration, Organization), or they can no longer assign or approve.
- Quotations without a region, and Sales managers without a team, are refused to some readers: check the real data for them first.
- Back up `energya_quotation` before the first start: the new migrations run by themselves.
- HTTPS in front of the server, and `TRUST_PROXY` set as `.env.example` explains.
- Mail settings, for the forgotten password.
- Make this repository private.
- Libraries that need a major version: the workbook readers, Prisma, react-router. Each is a task of its own.
- His yes, before anything goes into `main`.
