# Inquiry versioning: follow-ups and open decisions

Kept by the implementer. The review record (inquiry-versioning-review.md) is written by the reviewer only.

## Item 10 (screen design rules): accepted as partial in Phase 3

| Follow-up | Target |
|---|---|
| Technical Office pages adopt the shared ActionBar (one primary action per screen) | Done in Phase 4: S3 and the design workbench use the ActionBar with one primary and a "More actions" menu; S1, S2 and S6 have no primary (row actions only) |
| Split TeDesignWorkbench into smaller parts | Done in Phase 4 (item 16): hook, section components and the matching panels one per file |
| Technical Office State cell shows plain labels, and every TO state has a tone (N-P3-18) | Done in Phase 4: technicalOfficeStateLabel on S1, S2, S3, S6 and the workbench |
| Customer pages in scope (inquiry list, inquiry detail, quotations) move from CustomerPageHero / page-local notice and loading boxes to the shared PageHeader, notice and loading pieces | Done in the "Customer screen rules" batch (see the note at the end) |
| Split CustomerInquiryList.tsx (about 1240 lines) and V2CustomerInquiryViews.tsx (about 507 lines) | Done in the "Customer screen rules" batch; CustomerInquiryDetailChrome.tsx (481 lines) was split too |
| Customer pages adopt the shared ActionBar, with one primary action per screen | Done in the "Customer screen rules" batch, with one case left open (see the note) |
| The customer files in item 10's scope follow the screen rules (shared header, notice, loading and error pieces): CustomerDashboard.tsx, V2CustomerDashboardPage.tsx, V2CustomerInquiryListPage.tsx, V2CustomerInquiryDetailPage.tsx, V2CustomerQuotationsPage.tsx, CustomerQuotationView.tsx, CustomerInquiryDetail.tsx (wrapper), CustomerInquiryList.tsx, CustomerInquiryDetailChrome.tsx, V2CustomerInquiryViews.tsx | Done in the "Customer screen rules" batch (wrappers documented as such) |
| Technical Office loading cards and notices use shared pieces (10.5): S1, S3, S5, S6 loading cards and the S2 "Loading queue..." row | S1, S3 and S6 done in Phase 4 (TechnicalOfficeLoading); S5 and the S2 row done in the "Customer screen rules" batch (shared LoadingState) |
| Version text built on screens: staff register " - V{n}" and the "Version V{n} was canceled" note | Done in Phase 3: the register's number cell drops its own " - V{n}" (the Version column, shown by default, carries the shared label); the cancelled note uses VersionLabel |
| Other version wording outside the shared label: the staff Offer column ("… V{n} · status"), the copy dialog sentence, and "Superseded by V{n}" in portalCanceledSubtitle | Done in the "Customer screen rules" batch; other V{n} text outside these three stays open (see the note) |

## Open decisions recorded in Phase 3

- Stage colours (9.2): the plan's colour pairs come out identical in this palette, so the stages use
  cables slate-400, drums aluminium-500, calculate warning-700, offer brand-500, submit success-500
  (backgrounds slate-50, sky-50, warning-50, brand-50, success-50). Needs owner sign-off.
- The tab underline and the selected tab border are brand blue; orange stays for Approved.
- The default project name "Customer Cable Inquiry" is kept in the data; cards never show it.
- The stage is worked out on the server before the customer projection.
- The panel padding token (1rem) slightly changes the spacing of some Technical Office and customer panels.
- Customer quotation rows read the shared quotation label (for example "V1 · Current" beside a Rejected
  status), the same as the V2 quotations page, because the quotation list has no inquiry isCurrent to pass.

## Open decisions recorded in Phase 4

- S1 lists every request ever sent to the Technical Office by default ("All sent to the office", newest
  first, up to 300), with a "With the office now" switch. The KPI cards and the engineer load still count
  only the open requests. Assign shows on a row only while the request can be assigned (the dispatch
  queue's rule: Waiting, In design, Returned from costing).
- A click on an inquiry row with several requests opens its nested requests (there is no Technical Office
  page for a whole inquiry); a click on a single-request row or a nested row opens the request page (S3).
- "Sent by" is the requester recorded on the request (requesterName) and "Sent" is when the request was
  created. An inquiry's row shows the latest request's sent time and the most urgent request's status and SLA.
- The deadline is the 24-hour Technical Office target counted from the request's last stage change, the
  same basis the SLA uses.
- On S3, "Submit for Tech Lead approval" stays available to anyone viewing a request in design, as before
  (the server decides who may submit); for a manager it is the primary only when no Assign or Approve applies.
- The S3 history shows the engineer history (taken, assigned, submitted…) because the detail endpoint
  never sent the "events" the old "Authoritative Run History" read; it always showed "no events". The
  events list is still drawn if the endpoint sends them.
- S3 shows the customer messages tab (RequestMessageTabs) only to Technical Office managers and system
  administrators, the same rule as the Technical Office request drawer; everyone else sees internal comments.
- Inside the workbench, "Link match" is a secondary row action (it was a second primary button).
- S5 (manager overview) is unchanged in this phase.
- Requests of two versions of one inquiry (V1 and V2 rows) show as two inquiry rows on S1/S6, each with
  its version label, because the requests belong to different inquiry rows. Merging them is left open.
- The "All sent to the office" list shows the newest 300 requests and says so when it reaches that limit.
- S2 (dispatch queue) keeps its own row layout; it shares only the Assign control and the status dot.
- On S3 the Assign list comes from the section-head dashboard, so it is empty for a user who may assign
  (canDistributeWork) but cannot read that dashboard (isS1AuthorizedActor). The two rules mostly agree;
  aligning them is left open.
- The staff request view now carries sentByName and inquiryVersion. Customers read their requests through
  the whitelisted customer view (src/domain/customerCableRequestView.ts), and the customer approve/cancel
  answers drop both fields (withoutStaffWorkFields in customCableRequestRoutes.ts).
- Inquiry and request rows open with Enter or Space as well as a click.

## Open decisions recorded in Phase 5
- Item 15: a staff (sales) user's new inquiry runs STANDARD_WORKFLOW for every customer, Eland included,
  recorded in the inquiry metadata as source CREATED_BY_SALES (metadata only, no database change). An
  inquiry a customer creates itself keeps the customer's process (Eland: VIP fast track).
- Item 15: the configuration channel (V2_CONFIGURATION or the older Version A path) still follows the
  customer's own setting, as before, so a sales-created inquiry for a customer with no classification keeps
  the Version A screens. Only the process changes. Moving every sales-created inquiry to one channel is left open.
- Item 15: a consequence of the decision — VIP-only features (for example the header copper/aluminium price
  override and VIP calculate) are no longer offered on inquiries sales creates for a VIP customer.
- Item 15: the seeded "Energya Standard Test Customer" (TEST-STANDARD-001), its STANDARD classification and
  segment, its test user and all inquiries that use them are left as they are. No code picks a path from it;
  only the seeding (customerMigration.ts) and the display-name cleanup (safeDisplayLabels.ts) name it.
- Item 15: the RFQ Intake screen now always says "Standard sales-led workflow"; for a VIP customer it adds that
  VIP fast track applies only to inquiries the customer creates itself.
- Item 14: the Sales Requests drawer is the one place: a row opens the request in place; one primary action
  follows the state (Take, Approve Pricing & Issue Offer or Notify Customer, Create Sales Order & send document,
  Open the order on Sales Orders); everything else is in "More actions". Nothing was removed.
- Item 14: both places that create a sales order from an inquiry (the inquiry page and the Sales Requests
  drawer) use one flow, useSalesOrderCreate. The Sales Orders page's own "direct MTS order" form creates orders
  without an inquiry and is a different flow; it is unchanged.
- Item 14: Sales tabs after the one path (none removed):
  - Sales Requests: the starting point.
  - RFQ Intake: still needed (sales creates a new inquiry: the Standard path).
  - Custom Cables Ready for Sales: candidate for removal; ready custom cables are revised and issued from the request.
  - Inquiries & Quotes: still needed for full editing, versions and documents; also reachable from the request menu.
- Item 14: the button that creates the sales order was renamed from "Confirm Sales Order & send document" to
  "Create Sales Order & send document" (same action).
- Item 14: notification links (?inquiry=…) still open Inquiries & Quotes, as before.
- Item 15: "Copy to new version" keeps the process of the version it copies (a copy of an Eland-created VIP
  version stays VIP; a copy of a sales-created version stays Standard), as Phase 1 already did.
- Item 15: the offer PDF decides VIP from the inquiry's recorded process; only older inquiries with no
  recorded process still fall back to the Eland-name rule.
- Item 15: the CRM account card now says the VIP customer uses VIP self-service for its own inquiries and
  sales-created inquiries run the Standard workflow.
- Item 15: "Copy as new" (a new inquiry copied from an existing one, copyInquiryAsNew) also keeps the
  process recorded on the inquiry it copies, whoever presses it. Re-deciding the process from the person who
  copies is left open.
- Item 15: older Eland inquiries with no recorded process still count as VIP for the offer PDF (the old
  name rule). A one-off backfill of the recorded process would remove that last name-based rule; left open.

## Open decisions recorded in Phase 6

- Cable Type and Application columns are gone from the customer inquiry table. The Cable Type filter above the table is kept, because it still narrows the list; it can go too if the columns' removal was meant to drop it.
- The staff Inquiries & Quotes register never had Cable Type or Application columns, so it is unchanged.
- The customer list's Export CSV still includes Cable Type and Application (the export is a full record, not the on-screen table). Drop them there too if the columns should go everywhere.
- Drum tolerance: when the line has a tolerance set in the Cables & Requirements table (the "Tolerance" figure next to Add Drum Line), every drum line takes it as its +/− Drum Tolerance and the two inputs are read-only. A line tolerance of 0% counts as set, so drum lines are fixed at 0%. A line with no tolerance at all leaves the drum lines editable as before.
- Drum lines saved before the line tolerance was set take it when the modal opens (the line is then saved with it); read-only (older) versions are never rewritten. When that happens to a confirmed plan, the plan is confirmed again with the new drum tolerances, which marks the line's costing as needing a refresh.
- Confirming a drum plan no longer writes the line tolerance at all (it used to write the modal's internal 0%, or the optimizer's value). The line tolerance is set only from the Cables & Requirements table; the plan keeps its own value inside the drum schedule.
- When the line has a tolerance set, the server also applies it to the drum rows of every confirm (the modal, Auto-optimize and VIP Calculate), so a plan made by the optimizer carries the line tolerance too.
- Rows open on a click anywhere outside their controls (checkbox, buttons, links, menus) in: the customer inquiry and quotation tables, the staff Inquiries & Quotes register, the earlier-version rows under an inquiry, and the V2 customer inquiry and quotation lists. Enter opens a focused row. Text selection inside a row does not open it.
- One row per inquiry: the customer list no longer asks the server for every version (the screenshot of INQ26-00007 V1 and V2 as two rows came from the earlier build, which listed all versions). Earlier versions sit behind the version expander on the inquiry's row.
- Lines confirmed before this change may carry a 0% (or 1%) line tolerance that an old confirm wrote, which now locks their drum lines. Emptying both tolerance boxes in the Cables & Requirements table now clears the line tolerance, so those lines can be freed by hand. No data fix was run.
- The commercial offer's Tolerance clause: lines with no tolerance no longer carry the invented 0% (or 1%), so the offer falls back to its template text ("+/- 5% per drum") for them, and a quote with one line at ±2% and the rest empty now prints ±2%. Issued offers are not changed. This needs a product decision on what the offer should say.
- When the line tolerance is set or changed after an automatic (VIP or Auto-optimize) plan was confirmed, opening the modal confirms the plan again as a manual plan, so VIP Calculate no longer regenerates it. Left as is.
- The drum optimizer still sizes drums without the line tolerance (it is applied to the rows afterwards), so a drum can carry +5% when its capacity was checked at +0%. Left as is; it needs the optimizer to take the line tolerance.

## Customer screen rules batch

Presentation only: no data fetching, route, permission or business rule changed.

- Shared pieces: a new `LoadingState` in src/components/ui (TechnicalOfficeLoading now renders it), used by
  S5, the S2 "Loading queue..." row and the customer pages. `CustomerActionBar` puts the shared ActionBar in
  its panel under the page header on every customer page.
- Header: Home (CustomerHomeHero), the Inquiry / Quotation register and the customer inquiry screen header
  (CustomerInquiryDetailHero) use PageHeader instead of CustomerPageHero / the navy hero. The V2 detail view
  also uses PageHeader. The inquiry header shows the shared VersionLabel; the stepper and progress sit on
  the header's right. CustomerInquiryDetail.tsx and the V2 *Page.tsx files are documented wrappers.
- One primary action (ActionBar): Home and the V2 dashboard/list: New Inquiry. Register: New Inquiry, with
  Export CSV / Export Excel in "More actions". Inquiry screen: Copy to new version, else Approve & Send to
  Sales, else Approve Quotation, else Calculate (customerInquiryPrimaryAction); Save stays on the bar as a
  secondary; Edit, Cancel, Discard Revision, Copy and the non-primary steps are in "More actions". Offer
  decision: Accept is primary; Reject and Request Clarification are in "More actions" (the reason box stays).
- Loading, empty and error: LoadingState, EmptyState and ErrorState replace the page-local boxes on the
  register, the Home recent-inquiries and trend panels, the V2 views, the V2 quotations page and the offer
  PDF download error.
- Splits: CustomerInquiryList.tsx (1266 → 206 lines) into useCustomerInquiryList.ts and the Cards, Table,
  QuotationListViews, ListControls, ListParts and ExpandPanel files; V2CustomerInquiryViews.tsx (520 → 7,
  re-exports) into one file per view; CustomerInquiryDetailChrome.tsx (481 → 78) into PrimaryActions, Rails
  and FooterKpis. The old modules re-export, so imports are unchanged.
- Version wording: the staff Offer column uses quotationRef, the copy dialog shows the shared VersionLabel
  ("V2 · Approved stays unchanged as history."), portalCanceledSubtitle uses portalVersionLabel, and the
  customer offer shows QuotationVersionLabel ("V1 · Current" instead of "V1").
- Guarded by src/components/customer/customerScreenRules.test.tsx.

Open after this batch:

- (Fixed in the final review) While an issued offer waits for the customer's decision, the offer decision is on
  the inquiry screen's ActionBar: Accept Offer is its one primary action, Download Offer PDF and Drum Schedule
  are secondaries on the bar, and Request Clarification and Decline are in "More actions" with their reason
  box (customerOfferDecisionActions). The other inquiry actions step down (customerInquiryPrimaryAction
  returns 'offer_decision'). The "Offer ready" strip moved under the page header and is information only.
  On the inquiry screen the Quotation tab shows no decision of its own (showDecision={false}), so the
  customer decides only while the page says the offer waits (not on a draft or a zero-total offer). "Draft"
  here is the inquiry's DRAFT status only (customerOfferDecisionPendingFor), not the stored portal flag or
  the version number: a submitted, quoted V1 or V2 can still read OPEN or NOT_SUBMITTED, and issuing an
  offer always sets QUOTED. A reason box's confirm is disabled while the decision runs.
- Other version text built on screens, outside the three named items: CommercialInquiryDetail ("Copied V… to
  new version V…", the accepted note "Superseded by V…", "Revision of V…", the staff quotation rows and the
  quotation label), CustomerOfferDecisionBar, InquiryVersionsPanel, InquiryVersionBanner, QuotationSectionV2
  and the sales drawer.
- Visible changes that need owner sign-off: the Home photo banner and the navy inquiry hero are gone (white
  PageHeader; the stepper keeps its navy box); breadcrumbs are buttons, not links; the inquiry action buttons
  lose their icons; the mobile-only "New" button and the register empty state's New Inquiry button are gone
  (New Inquiry is on the ActionBar at every width); the expanded row's Open button is secondary; the Excel
  export's data-testid="quotations-export-excel" is now data-action="quotations-export-excel" (no test used
  it). The product tour's anchors (data-tour="inquiry-calculate", "inquiry-quotation-approve",
  "inquiry-send-to-sales") are back on the ActionBar buttons through the action's `tour` field. A tour step
  whose button sits in "More actions" is skipped, as the tour already skips any missing anchor.
- useCustomerInquiryList.ts holds the register's state and loading moved as they were (374 lines); it can be
  split further. CommercialInquiryDetail.tsx is unchanged apart from the copy dialog sentence.

## Final review fixes (pass 2)

- The migration (not yet deployed, so edited in place) leaves history snapshots out of the version-chain
  re-key and then gives each snapshot the key of the same customer's inquiry with the same display number.
- The activity list of an inquiry reads the other versions of the same customer only, like the versions list.
- The drum-line tolerance check compares numbers, so "4.0" and 4 match and no Apply banner shows for them;
  an old drum row without the +/- fields reads them from its single tolerance, as the plan signature does.
- Pre-deploy: a version copied from a history snapshot is not reached by the chain re-key (1b leaves
  snapshots out) and keeps its old key while its snapshot moves. Count such rows before deploying (N-F2-3).
- The draft offer uses the same tolerance clause as the issued offer: 0% when no line has a tolerance, the
  line value when all lines agree, and (replaced by owner decision 2 below) each line's own tolerance when
  lines differ.

## Owner decisions (16 Dec 2026)

The owner answered the eight open decisions.

- 1 (Custom Cables Ready for Sales tab): kept. No change.
- 2 (lines with different tolerances in one offer): each line's tolerance is printed next to it in the offer
  table ("Tolerance +/- 2% per drum", or "+2% / -1% per drum" when plus and minus differ), on the line's
  code line (or on a muted line of its own when the description has no code line). On an issued offer the
  test, the clause and the labels read the inquiry line each quotation line prints; a quotation line with no
  inquiry line gets no label, and the Tolerance clause reads "As stated for each line in the Commercial Offer table.". A line
  with no tolerance shows 0%. When all lines agree, the clause keeps the one value and the table shows none.
  This applies to the draft offer and to offers issued from now on; issued offers are not changed. The PDF
  prints the tolerance in the muted sub-line, like the code.
- 3 (old 0% line tolerances): left as they are (test data). No script and no database change.
- 4 (an earlier version with an undecided offer): the server refuses accept, reject and clarify on a version
  that is not current (CONFLICT), and the customer screen hides the decision on such a version.
- 5 (customer screen look): approved. No change.
- 6 (stage colours): the colours stay, with one small change so every stage reads apart: drums gets its
  own light sky background, a new aluminium-50 (#e0f2fe, the light tint of the drums colour), because sky-50
  is the same shade as the offer's brand-50. Cables keeps slate-400, because a darker slate sits too close to
  the offer's navy. The other three stages keep the plan's pairs.
- 7 (sales-created inquiries for a VIP customer): stay Standard. No change.
- 8 (older Eland inquiries with no recorded process): the migration
  20261216090000_record_older_eland_inquiry_process records VIP Fast Track on every inquiry with no valid
  recorded process whose customer name (or a quotation's customer name) contains "eland", which is what the
  offer PDF already assumed. It marks them with inquiryProcessRecordedBy = older-eland-inquiry-backfill, runs
  once at startup and changes nothing on a second run. The offer PDF's customer-name rule is gone: it reads
  only the recorded process, as every other screen does. Because those inquiries now read as VIP everywhere,
  they show the VIP actions (Calculate) instead of the Standard ones, like Eland's own new inquiries. An old
  Eland inquiry that was moving on the Standard path also switches to VIP (a resubmit is refused and an issue
  takes the VIP branch); the owner said this old data is test data. "Eland" must start a word, so Zeeland or
  Cleland never match. Before deploying, list the names it will match with the read-only SELECT in the
  migration's header.
- 4 also holds inside the update that records the decision, so a version superseded in the meantime
  cannot decide.

## Owner notes, 16 Dec 2026 (Technical Office links, prices without Calculate)

- Technical Office (S1 and My work): on each row the inquiry number opens the inquiry (sales quotations
  screen, for users who may open it; otherwise it stays plain text) and the TCR number opens the request
  details. A click elsewhere on the row keeps opening the request, as before.
- Prices without Calculate (INQ26-00009): the offer PDF route ran Calculate by itself when the inquiry had
  no offer yet, and the customer's Download PDF button in the Documents and Quotation tabs was on before
  Calculate. A download therefore priced the inquiry. Now the route only reads the offer (404 "There is no
  commercial offer yet. Press Calculate first…" when there is none) and the button stays off until there is
  an offer. Pricing happens on Calculate alone.
- A header save (auto-save or Save) sent back the screen's copy of the inquiry's metadata, including the
  lifecycle it loaded before Calculate. On a calculated inquiry that save could move it back to Draft (OPEN).
  The server now keeps its own lifecycle, calculation, acceptance, submission, cancellation, supersession
  and copy keys and ignores the screen's copy of them (keepServerOwnedPortalMetadata).
- Prices disappearing after adding lines: a new line has no price until Calculate, so the totals hide until
  the inquiry is calculated again (intended). Right after a header save the price columns can show "—" until
  the screen reloads; the stored prices are not lost.
- The version stays V1: a Draft is edited in place. A new version is made only by Copy to new version after
  the offer was issued and decided, so V1 stays V1 while it is a Draft (by design).
