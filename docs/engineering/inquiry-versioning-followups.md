# Inquiry versioning: follow-ups and open decisions

Kept by the implementer. The review record (inquiry-versioning-review.md) is written by the reviewer only.

## Item 10 (screen design rules): accepted as partial in Phase 3

| Follow-up | Target |
|---|---|
| Technical Office pages adopt the shared ActionBar (one primary action per screen) | Phase 4, item 12 |
| Split TeDesignWorkbench into smaller parts | Phase 4, item 13 |
| Technical Office State cell shows plain labels, and every TO state has a tone (N-P3-18) | Phase 4, item 12 |
| Customer pages in scope (inquiry list, inquiry detail, quotations) move from CustomerPageHero / page-local notice and loading boxes to the shared PageHeader, notice and loading pieces | Batch "Customer screen rules", after Phase 6 and before the final report |
| Split CustomerInquiryList.tsx (about 1240 lines) and V2CustomerInquiryViews.tsx (about 507 lines) | Batch "Customer screen rules", after Phase 6 and before the final report |
| Customer pages adopt the shared ActionBar, with one primary action per screen | Batch "Customer screen rules", after Phase 6 and before the final report |
| The customer files in item 10's scope follow the screen rules (shared header, notice, loading and error pieces): CustomerDashboard.tsx, V2CustomerDashboardPage.tsx, V2CustomerInquiryListPage.tsx, V2CustomerInquiryDetailPage.tsx, V2CustomerQuotationsPage.tsx, CustomerQuotationView.tsx, CustomerInquiryDetail.tsx (wrapper), CustomerInquiryList.tsx, CustomerInquiryDetailChrome.tsx, V2CustomerInquiryViews.tsx | Batch "Customer screen rules", after Phase 6 and before the final report |
| Technical Office loading cards and notices use shared pieces (10.5): S1, S3, S5, S6 loading cards and the S2 "Loading queue..." row | Phase 4, item 12 |
| Version text built on screens: staff register " - V{n}" and the "Version V{n} was canceled" note | Done in Phase 3: the register's number cell drops its own " - V{n}" (the Version column, shown by default, carries the shared label); the cancelled note uses VersionLabel |
| Other version wording outside the shared label: the staff Offer column ("… V{n} · status"), the copy dialog sentence, and "Superseded by V{n}" in portalCanceledSubtitle | Batch "Customer screen rules", after Phase 6 and before the final report |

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
