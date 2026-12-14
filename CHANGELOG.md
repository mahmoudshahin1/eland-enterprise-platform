# Changelog

All notable changes to **Energya Connect (`energya-connect`)** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/).

## Mandatory Release & Deploy Policy

Every deploy after a code change **must** perform versioning as an integral part of the deploy step (never as an afterthought):

1. **Bump the version** in `package.json` and `package-lock.json`:
   - `PATCH` (`0.1.x`) for bug fixes and small patches.
   - `MINOR` (`0.x.0`) for new features or workflow capabilities.
   - `MAJOR` (`x.0.0`) for breaking architectural or schema changes.
2. **Update `CHANGELOG.md`** with a dated `## [X.Y.Z] - YYYY-MM-DD` section summarizing Added / Changed / Fixed / Database / Verification items.
3. **Verify & build**: run `npm run check:release`, relevant tests, `tsc --noEmit`, and `npm run build`.
4. **Commit & tag** the release commit cleanly with `git tag vX.Y.Z` (and push both the branch and tag before/with deploy).

---

## [0.1.1] - 2026-12-14

Patch release fixing a real-world post-T1 (`D-A`) workflow bug on VIP Fast Track `sendInquiryToSales`.

### Fixed
- **VIP `sendInquiryToSales` (`Submit as direct sales order` / `SALES_AGREEMENT` hand-off):** Guarded the draft auto-submit block in `src/server/commercialRepository.ts` (`sendInquiryToSales`) with `canSubmitInquiry(found)` so `submitInquiry` (which enforces Standard Workflow via `assertStandardSubmitAllowed`) is only called for Standard Workflow inquiries. VIP Fast Track inquiries remain in `DRAFT` after `Calculate` until quotation `Issue` per Decision `D-A`, and now complete `submittedToSales` + `CUSTOMER_TO_SALES` notification cleanly without throwing `"SUBMIT is only available for Standard Workflow inquiries... use CALCULATE instead"` / `WRONG_WORKFLOW_FOR_ACTION`.

### Added
- **Regression Integration Tests (`src/server/sendInquiryToSalesVipAndStandard.test.ts`):** Added database-backed tests verifying that (1) a calculated VIP Fast Track inquiry in `DRAFT` succeeds on `POST /api/inquiries/:id/send-to-sales` (`DIRECT_ORDER`) while keeping `status === 'DRAFT'`, and (2) a Standard Workflow inquiry in `DRAFT` still executes `submitInquiry` and transitions to `SUBMITTED`. Registered in `scripts/registered-tests.txt`.

---

## [0.1.0] - 2026-12-14

First versioned release covering the complete **Inquiry, Quotation, Order Release & Technical Office Matching Plan (`T1–T21`)** on branch `feat/enterprise-admin`.

### Added
- **T13 — Additive Schema (`20261214110000_inquiry_line_cable_match`):** Added `InquiryLineCableMatch` table (`InquiryLineCableMatchSource`, `InquiryLineCableMatchStatus`) and nullable `DesignBom.sourceInquiryLineId` provenance column on `energya_dev`.
- **T14 — DesignBOM Matching Engine:** Added `src/domain/designBomCableMatch.ts` and `src/server/inquiryCableMatchRepository.ts` (`buildCableSpecFromDesignBom`, `buildCableSpecFromInquiryLine`, `rankDesignBomCandidates`, `BOM:VIEW`-gated read/suggest/link/reject API endpoints under `/api/custom-cable-requests`), reusing `src/domain/nearestCable.ts` (`similarity()`, `compareRows()`) without altering master tables.
- **T15 — Import Center Promotion Notification:** Added `C2_BATCH_PROMOTED` notification in `src/domain/workflowNotificationPlan.ts`, `notificationCenter.ts`, `notificationNavigation.ts`, and emitted it from `src/server/importCenter/jobs.ts` upon `COMPLETED` promotion.
- **T16 & T17 — Technical Office Uploaded Cables & Pre-fill UI:** Added `src/components/technical-office/DesignBomMatchingPanel.tsx` (`UploadedCablesCatalogPanel` with status chips & reverse inquiry/ticket lookup; `TicketMatchingPanel` with honest match score + `matchedFields` differences explanation + Link / Dismiss / Start-from-match actions), integrated into `TeDesignWorkbench.tsx` and `CustomCableBomForm.tsx` (`initialPrefill`).
- **T18 — Single-Ticket Upload Pipeline (Decision D-B):** Added `src/server/ticketCableUploadService.ts` and `POST/PUT /api/custom-cable-requests/:id/ticket-upload`, reusing Import Center stages (`fileIntake`, `discovery`, `sheetTypeDetector`, `columnMatcher`, `validation`, `workbookReader`) into `DesignBom` tagged with `sourceInquiryLineId` while bypassing Import Center's maker-checker gate and routing through the existing Technical Office Manager approval/rejection gate.
- **T8 — Displacement Notification:** Added `TO_REASSIGNED_FROM_ENGINEER` event and explicit `previousHolderUserId` metadata on Technical Office reassignment so both displaced and new engineers are notified.
- **T19 & Batch Regression Suites:** Registered verification suites across `T1–T21` in `scripts/registered-tests.txt` (`commercialInquiryCableLinesBulkDelete.test.tsx`, `t5AndT9BatchChecks.test.ts`, `t6AndT11BatchChecks.test.ts`, `t3AndT4BatchChecks.test.ts`, `t7T8T10BatchChecks.test.ts`, `t13CableMatchSchema.test.ts`, `t14T15T18BatchChecks.test.ts`, `designBomMatchingPanel.test.tsx`).

### Changed
- **T3 & T4 — Inquiry Revisions & Quotation Sync:** Unified auto-revision on meaningful post-calculation/submit edits (`createPortalRevisionInTx`, `FOR UPDATE` locking, narrow `REVISION_TRIGGER_HEADER_FIELDS`) and refreshed quotation header snapshots (`inquiryVersionNo`, `inquirySnapshot`) on recalculation.
- **T5 — Quotation UI Clarity:** Renamed V2 quotation approval action label to `"Approve pricing"` (`V2_QUOTATION_APPROVE_PRICING_LABEL`).
- **T7 — Unified Technical Office Assignment:** Routed legacy `PATCH /requests/:id/status` assignment writes in `cableAuthorityRoutes.ts` through `applyLegacyRequestAssignment` in `customCableRequestRepository.ts`.
- **T10 — One-Way Order Release PO Pre-fill:** Pre-fills `SalesOrderRelease.poNumber` once on first open from `inquiry.commercialMetadata.customerPoTenderNo` with `PREFILL_PO` event provenance in `SalesOrderReleaseEvent`, never overwriting existing or previously handled PO numbers.

### Fixed
- **T1 & T2 — VIP Calculate Status Semantics (Decision D-A):** Removed premature `status: 'QUOTED'` update in `finishPortalCalculate` so `Issue` remains the sole transition to `QUOTED`; clarified quotation `'OPEN'` creation semantics.
- **T6 — Custom Cable TO Notifications:** Closed missing `CUSTOMER_TO_TO` notifications in `rfqIntakeRoutes.ts` and `v2InquiryConfigurationRepository.ts`.
- **T9 — Order Customer PO Fallback:** Fixed `resolveOrderCustomerPoReference` in `commercialCommitmentRepository.ts` to read `customerPoTenderNo` instead of `customerReference` (Customer RFQ No.).
- **T11 — Submit Workflow Recovery:** Returned structured `409 WRONG_WORKFLOW_FOR_ACTION` (`correctAction: 'CALCULATE'`) on `/submit` routes for VIP inquiries with automatic frontend refresh recovery.
- **T20 & T21 — Inquiry Cable Lines Toolbar & Bulk Delete:** Fixed multi-line bulk delete to iterate `selectedLineIds` with a confirmation modal, removed duplicate `"Delete (N)"` header button and non-functional `"Add from Template"` / `"Import from Excel"` stubs.
