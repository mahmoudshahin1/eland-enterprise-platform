# Batch Review Log

One entry per reviewed batch, most recent at the bottom. Reviewer: Claude, against
`docs/engineering/2026-12-14-inquiry-quotation-technical-office-plan.md`.

---

## 2026-12-14 — commit f1d1212..65a641d — T20, T21

**Tasks covered:** T20 (bulk-delete fix + duplicate-button removal), T21 (remove
"Add from Template" / "Import from Excel").

**Files changed:** `scripts/registered-tests.txt`, `src/components/inquiry-quotation/CommercialInquiryDetail.tsx`, `src/components/inquiry-quotation/commercialInquiryCableLinesBulkDelete.test.tsx` (new). Nothing else — no production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Tests:** `commercialInquiryCableLinesBulkDelete.test.tsx` — 3/3 pass (header toolbar omits the three removed/duplicate buttons; selection bar + confirm modal render correctly; `executeDeleteSelectedLines` deletes all checked ids sequentially, reloads once, clears selection, single summary notify).

**tsc:** 52 `error TS` lines total, same baseline. One error now appears at `CommercialInquiryDetail.tsx:3412` (`commercialPricingStatus` on a narrow `quotations[0]` type) — verified via `git show f1d1212:...` that the identical access pattern already existed at line ~3298 before this commit (113 lines were inserted above it by the refactor); not a regression, just shifted.

**Acceptance criteria check:** matches the plan's T20/T21 description exactly — single-selection delete still goes straight through, multi-selection delete now opens a confirm modal ("Delete N cable lines? This cannot be undone."), the redundant header "Delete (N)" button and both dead-stub buttons are gone, "Delete Selected" in the selection bar is the one surviving entry point.

**Locked decisions / D-A / D-B:** no interaction, no violation.

**Verdict: APPROVED TO CONTINUE.**

**This completes every task in the plan (T1–T21).** See the summary entry below.

---

## 2026-12-14 — commit 66f0c5e..db1437a — Post-release fix: VIP sendInquiryToSales regression (v0.1.1)

**Context:** a real bug surfaced through live usage (reported by the user with a screenshot), not caught by the original T1 batch review: `sendInquiryToSales` (`src/server/commercialRepository.ts`) gated its call to the Standard-only `submitInquiry` purely on `found.status === 'DRAFT'`. Before T1 (D-A), VIP inquiries left Calculate already at `QUOTED`, so this branch never fired for them. After D-A correctly stopped that premature status write, VIP inquiries now legitimately stay `DRAFT` through Calculate — which meant this unrelated, untouched function started wrongly calling the Standard-only submit guard for VIP customers trying to place a direct sales order, surfacing the `WRONG_WORKFLOW_FOR_ACTION` error on a screen where it made no sense (the customer had already calculated and approved the offer).

**Fix:** `src/server/commercialRepository.ts:896` — added `canSubmitInquiry(found) &&` to the existing condition, so `submitInquiry` is only ever called for genuine Standard Workflow inquiries. One-line change, reuses the existing helper (imported from `../domain/inquiryProcessCommands`, already used elsewhere in this file) — no new logic invented. A clear comment references D-A directly.

**Tests (isolated worktree):** new `sendInquiryToSalesVipAndStandard.test.ts` — 2/2 pass: "VIP Fast Track inquiry in DRAFT sends to Sales as DIRECT_ORDER without calling submitInquiry or throwing WRONG_WORKFLOW_FOR_ACTION", "Standard Workflow inquiry in DRAFT still executes submitInquiry and transitions to SUBMITTED" — both exact scenarios requested, both passing.

**tsc:** 52 `error TS` lines, same baseline. Zero errors in `commercialRepository.ts` or any other touched file.

**Version/release discipline:** `package.json`/`package-lock.json` bumped to `0.1.1`; `CHANGELOG.md` has a dated `[0.1.1] - 2026-12-14` entry; git tag `v0.1.1` exists on this exact commit (`db1437a`). All three checked directly, not assumed.

**Locked decisions / D-A / D-B:** this fix makes D-A's behavior consistent everywhere, correcting the one place that had assumed the old pre-D-A status semantics. No violation.

**Verdict: APPROVED TO CONTINUE. This resolves the reported bug fully, version bumped correctly to v0.1.1. Nothing outstanding to monitor for this task.**

---

## 2026-12-14 — commit 812b047..85493d8 — v0.1.2: consolidation onto `energya_quotation`, side-by-side container on port 3861

**Context:** by the user's explicit authorization, Antigravity consolidated ongoing work onto the live app's database (`energya_quotation`) instead of maintaining a separate DEV database indefinitely, under strict conditions: backup first, additive-only migrations, and the existing live container on port 3860 never touched.

**What this commit is:** `CHANGELOG.md`, `docs/engineering/admin-and-technical-office-status.md` (new), `package.json`/`package-lock.json` (version bump to 0.1.2). No source code changed — this is documentation plus a version/release record of actions already taken against the live infrastructure directly (not through this git repo).

**Independent verification (read-only, done myself, not taken on claim):**
- `docker ps`: `energya-quotation-app` (port 3860) is still image `1.0.0-rc8`, up **39 hours continuously** — never restarted, stopped, or replaced. A brand-new container `energya-quotation-v012-3861` (image `energya-quotation:0.1.2`) is running on port 3861, up 2 minutes.
- Live DB (`energya_quotation`): `_prisma_migrations` finished count is now **110** (was 109 before this work began) — exactly the one additive migration (`20261214110000_inquiry_line_cable_match`) the CHANGELOG claims, no more. Its target table `InquiryLineCableMatch` genuinely exists (`to_regclass` confirms).
- Master counts: `CableMaster 432 / DrumMaster 103 / RawMaterial 80` — **unchanged**, matching the CHANGELOG's own claim exactly.
- Port 3861 responds `200` on `/api/health` with `database.ok: true`; its container's own `package.json` reports `"version": "0.1.2"`, matching this exact commit — confirms it is genuinely running the code it claims to.
- Scanned the full commit diff and the new doc for any password/secret: none found. The doc explicitly instructs "never write the password anywhere, it's sent only by email" rather than containing one.
- Email sending itself is **not yet active** — the new doc describes the required SMTP env vars but nothing indicates `MAIL_TRANSPORT`/SMTP has actually been configured yet. This is expected and correct: the user said they would send real SMTP settings and their email directly to Antigravity in a separate channel, which hasn't been confirmed as received yet. Not a blocker, just an outstanding step.

**tsc:** no source files changed in this commit (only docs/CHANGELOG/package metadata) — skipped re-running the full type-check as unnecessary; nothing here could introduce a new error.

**Acceptance criteria check:** matches the 12-step instruction given to Antigravity for steps 1-7, 9-11 fully; step 8 (email) and the Sales-role walkthrough content still need a closer read next tick (doc exists and claims to include it — worth confirming the Sales walkthrough's exact steps are real and correct, not just that the section exists).

**Locked decisions:** no violation. D1 (masters stay read-only) independently reconfirmed via live counts.

**Verdict: APPROVED TO CONTINUE.** Outstanding: (1) email/SMTP activation, pending the user sending credentials directly to Antigravity; (2) a closer read of the Sales walkthrough content next tick, time permitting.

---

## 2026-12-14 — commit 63b8c28..15b8d70 — port-3861 deploy report (email still deferred)

**What this is:** `docs/engineering/2026-12-14-port-3861-deploy-report.md` (new), documentation only, no code/migration/container action in this commit itself (the deployment it describes was already applied and reviewed under v0.1.2).

**Security check:** no SMTP password or any credential value appears anywhere in this file or commit — confirmed by direct read. Email sending is explicitly reported as still deferred/OFF, pending the user supplying real SMTP settings directly to Antigravity. This matches what was expected.

**Flag — not a password, but a privacy point worth the user's own decision, not mine to silently approve:** the report writes the user's real personal email address in plain text, as the intended recipient of the (not-yet-sent) test-account password. This is now committed to the branch and already pushed to GitHub. Nothing in the user's original instruction said the email *address* itself must stay out of tracked files — only the *password* was required to stay out — so this is not a rule violation, but it is personal information now sitting in git history on a hosted repo, which the user may not have intended. Re-checked: the address appears in exactly this one file, nowhere else.

**Independent re-verification (cheap, repeated for this tick):** `CableMaster/DrumMaster/RawMaterial` still `432/103/80`; `http://localhost:3861/api/health` still `200`.

**Verdict: APPROVED TO CONTINUE on the technical/safety front (no secret leaked, no locked-decision violation).** Flagging the email-address-in-git-history point to the user directly rather than deciding for them — see the message sent alongside this review.

**Follow-up spot-check (same day, no new commit yet):** read the "التجربة 1: مسار Sales" section of `admin-and-technical-office-status.md` in full. Cross-checked its claims against code already verified in this log: the V2 quotation action labels it names (Create draft / Price / Approve pricing / Issue) match `v2QuotationRepository.ts`'s actual lifecycle functions and T5's exact "Approve pricing" label; the single-ticket upload step's "bypasses Import Center's maker-checker, DesignBom status PENDING_APPROVAL" claim matches `ticketCableUploadService.ts`'s own doc comment (D-B); the matching panel button names (Suggest matches / Explain differences / Start from this match) match `DesignBomMatchingPanel.tsx` exactly; the TO-Manager approve/reject → DesignBom APPROVED/REJECTED claim matches the `customCableRequestRepository.ts` diff reviewed under T18. No inaccuracy found. One caveat noted, not a defect: the exact manual click-sequence for a Sales/Costing user creating a Standard quotation step-by-step was not independently traced UI-button-by-UI-button in this session (only the underlying API functions and the customer-cannot-create-quotation permission gate were directly verified) — the claim is consistent with everything else confirmed, but flagged here for transparency rather than overstating certainty.

---

## 2026-12-14 — commit d429e0f..da8d5c0 — T16, T17, T19 (Phase 3 complete — ALL 21 TASKS DONE)

**Tasks covered:** T16 (new "Uploaded Cables / Matching" screen, and the per-ticket Suggest/Link/Dismiss/Upload panel), T17 (wiring the match-derived prefill into `CustomCableBomForm`'s actual fields), T19 (the component-level tests for both, plus the end-to-end suggest→explain→prefill flow).

**Files changed:** `scripts/registered-tests.txt`, `src/components/custom-cable/CustomCableBomForm.tsx`, `src/components/technical-office/DesignBomMatchingPanel.tsx` (new, 420 lines), `src/components/technical-office/TeDesignWorkbench.tsx`, `src/components/technical-office/designBomMatchingPanel.test.tsx` (new), `src/services/customCableRequestApiService.ts`. No production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Design review (read the actual component code, not just the tests):**
- Placement: `TicketMatchingPanel` and `UploadedCablesCatalogPanel` are mounted inside the existing `TeDesignWorkbench.tsx` (the Technical Office area), behind a view-mode tab toggle ("Ticket Design" / "Uploaded Cables & Matching") — not under admin Master Data. `UploadedCablesCatalogPanel`'s own doc comment confirms it is "Backed by BOM:VIEW endpoint GET /api/custom-cable-requests/design-boms (never requires masterData)", and the server route (`customCableRequestRoutes.ts`) comment matches exactly: "Read-only paged Uploaded Cables / DesignBom pool (BOM:VIEW, never requires masterData)". Confirmed server-paged (`page`/`pageSize: 25`) with search/status/date filters.
- Honest scoring (explicit plan requirement, checked in the render logic itself, not just description): the match-percentage chip (`{m.matchPercent}% match (...)`) can only render when `mf` (the `matchedFields` breakdown) is also present (`m.matchPercent != null && mf ?`) — there is no code path that shows a bare percentage. An "Explain differences" toggle expands a per-attribute Requested/Candidate/Comparison table.
- T17 prefill: `CustomCableBomForm` now accepts `initialPrefill`, populating material number, description, diameter, weight, attributes and BOM rows from the match — every field stays a normal editable input (no read-only lock), and a visible banner tells the engineer to "Confirm Item Code & dimensions before saving" — consistent with D1/D2 (no auto-invented codes, nothing auto-confirmed).
- Three paths are all reachable from the same screen: "Suggest matches" (Option 1), "Start from this match" → opens the BOM form pre-filled (Option 2), "Upload cable file (single ticket)" (Option 3) — matching the plan's §8 end-to-end case table.

**Tests (isolated worktree):** `designBomMatchingPanel.test.tsx` — 3/3 pass: "Option 1 end-to-end: suggest → differences explanation → prefill Build Cable (CustomCableBomForm)", "T16 Uploaded Cables screen renders status chips and reverse inquiry/ticket links", "TeDesignWorkbench wires TicketMatchingPanel, UploadedCablesCatalogPanel, and CustomCableBomForm initialPrefill".

**tsc:** 52 `error TS` lines, same baseline. Zero errors in any file this commit touched.

**Acceptance criteria check:** matches T16/T17/T19 exactly, including the plan's explicit "never show a percentage without the real score behind it" requirement, verified structurally rather than by inspection of a screenshot.

**Locked decisions / D-A / D-B:** no interaction, no violation.

**Verdict: APPROVED TO CONTINUE.**

## Summary — all 21 tasks complete

| Task | Commit | Verdict |
|---|---|---|
| T1, T2, T5, T9 | 3814d6c | APPROVED |
| T6, T11 | 01e2d0c | APPROVED |
| T3, T4 | 71b2c60 | APPROVED |
| T7, T8, T10 | 1e2ceec | APPROVED |
| T13 | ec9cdd5 | APPROVED |
| T14, T15, T18 | 72eac6b | APPROVED |
| T16, T17, T19 | da8d5c0 | APPROVED |
| T20, T21 | 65a641d | APPROVED |

Every task in `docs/engineering/2026-12-14-inquiry-quotation-technical-office-plan.md` is implemented, tested and reviewed. No locked decision was violated, D-A and D-B were implemented exactly as settled, no production-stack reference was ever made, and `CableMaster`/`DrumMaster`/`RawMaterial` were never written to across any batch. This is the final entry from the automated per-commit review loop; any further work on this repo is a new task, not a continuation of this plan.

---

## 2026-12-14 — commit 1a4a238..72eac6b — T14, T15, T18 (the core of Phase 3)

**Tasks covered:** T14 (`CableSpec`-from-`DesignBom` builder + match-suggestion ranking), T15 (`C2_BATCH_PROMOTED` notification on Import Center batch completion), T18 (single-ticket cable upload reusing Import Center's pipeline, routed to the existing TO-Manager approval action per D-B). Also includes T17's actual pre-fill wiring (`designBomToCustomCablePrefill`).

**Files changed:** `src/domain/designBomCableMatch.ts` (new, 229 lines), `src/domain/notificationCenter.ts`, `src/domain/notificationNavigation.ts`, `src/domain/workflowNotificationPlan.ts` (+test), `src/server/customCableRequestRepository.ts`, `src/server/customCableRequestRoutes.ts`, `src/server/importCenter/jobs.ts`, `src/server/inquiryCableMatchRepository.ts` (new, 558 lines), `src/server/t14T15T18BatchChecks.test.ts` (new), `src/server/ticketCableUploadService.ts` (new, 653 lines). No production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Design review — the two highest-risk reuse requirements, verified by reading the actual imports, not assumed:**
- T14: `src/domain/designBomCableMatch.ts` imports `similarity`, `compareRows`, `mergedAttributes`, `COMPARED_ATTRIBUTES` directly from `./nearestCable` — genuinely reuses the existing weighted-scoring function; does not reimplement matching logic. Its own doc comment states this explicitly.
- T18: `src/server/ticketCableUploadService.ts` imports `discoverWorkbook`/`detectHeaderRow`/`profileColumnsAtHeaderRow`/`classifyExclusion` from `importCenter/discovery`, `detectSheetType` from `importCenter/sheetTypeDetector`, `proposeMapping` from `importCenter/columnMatcher`, `validateRow`/`mapRecordStatus` from `importCenter/validation`, `readRows` from `importCenter/workbookReader`, plus `fileIntake` helpers — genuinely reuses the full existing pipeline; is not a second, disconnected import path. Its doc comment states the D-B bypass explicitly and correctly: Import Center's maker-checker gate (`submitBatch`/`approveBatch`) is bypassed for this path, with the Technical Office Manager's cable-approval action as the sole gate.

**Approval wiring for T18 (confirmed, not assumed):** the diff to `customCableRequestRepository.ts`'s existing `transitionCustomCableRequest` function adds, on the SAME pre-existing `approve` action, `DesignBom.status → 'APPROVED'` for rows carrying `sourceInquiryLineId`; on `reject`, both the `DesignBom` and any `InquiryLineCableMatch` rows for that line flip to `REJECTED` (excluding them from the matching candidate pool per the plan's risk mitigation). No new/separate approval endpoint was added — this rides entirely on the existing TO-Manager approve/reject action, confirming D-B is implemented as settled, not as a new policy.

**Masters confirmed untouched:** grepped all three new/changed server files for any `cableMaster`/`drumMaster`/`rawMaterial` create/update/upsert/delete call — none found.

**T15 wiring:** `importCenter/jobs.ts` fires `notifyWorkflowTransition('C2_BATCH_PROMOTED', ...)` reusing the existing notification service, after the promotion transaction commits, with its failure caught and logged rather than rolling back the batch — consistent with the established "a notification failure never undoes the underlying action" pattern already proven elsewhere in this codebase.

**Tests (isolated worktree):** `t14T15T18BatchChecks.test.ts` — 7/7 pass, including "rankDesignBomCandidates scores via nearestCable.similarity, requires matchedFields breakdown, and excludes REJECTED rows", "reuses discovery, sheetTypeDetector, columnMatcher, and validation against a real .xlsx workbook without maker-checker gate" (run against an actual workbook file, not a mock), "syncs TO reject → DesignBom REJECTED". Plus 62 related regression tests (`nearestCable`, `workflowNotificationPlan`, `customCableFlow`) — all pass, no regression.

**tsc:** 52 `error TS` lines, same baseline. One error in `workflowNotificationPlan.ts`, verified byte-identical to the already-confirmed pre-existing error (same content, shifted from line 525 in the prior batch to 542 here, matching this commit's +17 lines to that file exactly). Not new.

**Acceptance criteria check:** matches T14/T15/T18/T17 as specified in the plan, including the explicit requirement to reuse rather than duplicate.

**Locked decisions / D-A / D-B:** D-B implemented exactly as settled. No violation of any locked decision.

**Verdict: APPROVED TO CONTINUE.**

---

## 2026-12-14 — commit 78c02e3..ec9cdd5 — T13 (Phase 3 begins)

**Tasks covered:** T13 (additive schema: `InquiryLineCableMatch` table + `DesignBom.sourceInquiryLineId` provenance column, per the plan's §5–7 design).

**Files changed:** `prisma/migrations/20261214110000_inquiry_line_cable_match/migration.sql` (new), `prisma/schema.prisma`, `scripts/registered-tests.txt`, `src/server/t13CableMatchSchema.test.ts` (new). No production-stack reference, no `data/c2-source`/`docker/storage` touch, no touch to `CableMaster`/`DrumMaster`/`RawMaterial`.

**Migration review (read the SQL directly, did not apply it myself):** strictly additive — two new enums (`InquiryLineCableMatchSource`, `InquiryLineCableMatchStatus`), one new nullable `TEXT` column + index + FK (`ON DELETE SET NULL`) on the existing `DesignBom` table, and one brand-new table with its own FKs (`InquiryLineCableMatch`, cascading only from itself). No `DROP`, no `ALTER COLUMN`, no `RENAME`, no existing column changed. `schema.prisma`'s diff confirmed no change anywhere near `CableMaster`/`DrumMaster`/`RawMaterial`. Matches the plan's exact table design (fields, enum values, naming) verbatim.

**Database state (informational, not an action I took):** read-only query against `energya_dev` confirms Antigravity already applied this migration there itself (`_prisma_migrations` shows it finished) — normal dev workflow, not something this review needed to do.

**Tests (isolated worktree):** `t13CableMatchSchema.test.ts` — 2/2 pass: a static assertion that the migration SQL contains no destructive statements (`DROP`/`TRUNCATE`/`DELETE FROM`/`RENAME`/`ALTER COLUMN`), and that the generated Prisma client's scalar-field enums expose every expected field on both `DesignBom` and `InquiryLineCableMatch`. Neither test needs a live DB connection.

**tsc:** 52 `error TS` lines, same baseline. Zero errors in any file this commit touched.

**Acceptance criteria check:** matches T13 exactly.

**Locked decisions / D-A / D-B:** no interaction, no violation. Confirms Import Center's D1 rule (masters stay read-only) is untouched by this schema addition.

**Verdict: APPROVED TO CONTINUE.**

---

## 2026-12-14 — commit 2bf180b..1e2ceec — T7, T8, T10 (Phase 2 complete)

**Tasks covered:** T7 (route the legacy `cableAuthorityRoutes.ts` status-patch assignment through the same event/notification path as the primary custom-cable `'assign'` action, instead of a silent `assignedToUserId` write), T8 (record the explicit previous holder in assignment event metadata; notify the displaced engineer on reassignment, not just the new holder), T10 (one-way, first-open PO pre-fill from the inquiry's `customerPoTenderNo` into `SalesOrderRelease.poNumber`, with an audit trail, never overwriting an existing or previously-handled value).

**Files changed:** `src/components/fulfillment/OrderReleaseWorkspace.tsx`, `src/domain/notificationCenter.ts`, `src/domain/notificationNavigation.ts`, `src/domain/salesOrderRelease.ts` (+ test), `src/domain/workflowNotificationPlan.ts` (+ test), `src/server/cableAuthorityRoutes.ts`, `src/server/customCableRequestRepository.ts`, `src/server/salesOrderReleaseService.ts`, `src/server/t7T8T10BatchChecks.test.ts` (new). No production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Design review (read the actual diff):**
- T7/T8: new shared helpers `buildAssignmentEventMetadata` and `notifyTechnicalOfficeAssignment` are used by BOTH the primary path (`transitionCustomCableRequest`'s `'assign'` action) and the new `applyLegacyRequestAssignment` (used by the legacy route) — no duplicated logic, matches the plan's "prefer unification" instruction. The legacy route (`cableAuthorityRoutes.ts`) no longer writes `assignedToUserId` directly; it now goes through the shared path, which both records a `TechnicalOfficeRequestEvent` and fires `TO_ASSIGNED_TO_ENGINEER`/new `TO_REASSIGNED_FROM_ENGINEER` notifications. Self-assignment and same-holder reassignment are correctly excluded from spurious notifications.
- T10: `resolveInitialPoPrefill` is a pure function with clear immutability rules (checked both via an existing `poNumber` guard and via an events-history guard against `PREFILL_PO`/`SAVE_PO`/`VALIDATE_PO` ever having run) — reads the correct `customerPoTenderNo` field (consistent with T9's earlier fix), writes a `PREFILL_PO` audit event naming the exact source field, and is wired at both release-creation time and as a fallback for an already-existing release with no PO yet.

**Tests (isolated worktree):** `t7T8T10BatchChecks.test.ts` + `salesOrderRelease.test.ts` + `workflowNotificationPlan.test.ts` — 58/58 pass, including "T7: cableAuthorityRoutes delegates legacy assignment through applyLegacyRequestAssignment (no silent assignedToUserId write)", "T8: reassignment notifies the displaced previous engineer without telling them it was assigned to them", "T8: self-assignment notifies displaced engineer without notifying actor; same-holder assignment does not displace", "T10: salesOrderReleaseService applies resolveInitialPoPrefill on first open and records PREFILL_PO audit event", "T10: editing inquiry customerPoTenderNo after SalesOrderRelease.poNumber exists never produces a pre-fill overwrite".

**tsc:** 52 `error TS` lines, same baseline. One error landed in `workflowNotificationPlan.ts` (a file no prior batch had touched) — rather than assume, ran `tsc` against the prior commit (2bf180b) in a second isolated worktree for a true independent baseline: the identical error (`"CUSTOMER_APPROVED_TO_SALES" is not assignable to type 'never'`) already existed there at line 513, now at line 525 — shifted by this commit's insertion, not introduced by it.

**Acceptance criteria check:** matches T7/T8/T10 exactly as specified in the plan.

**Locked decisions / D-A / D-B:** no interaction, no violation.

**Phase 2 is now fully complete** (T3, T4, T7, T8, T9, T10, plus T1/T2/T5/T6/T11/T20/T21 from Phase 1). Remaining: Phase 3 (T13-T19, cable-matching/Import-Center-integration), the largest remaining chunk.

**Verdict: APPROVED TO CONTINUE.**

---

## 2026-12-14 — commit e7d95bc..71b2c60 — T3, T4

**Tasks covered:** T3 (auto-create an inquiry revision on meaningful post-calc/submit edits, reusing the existing `createPortalRevision` machinery rather than duplicating it), T4 (refresh `CommercialQuotation.inquiryVersionNo`/`inquirySnapshot` on recalculate, not just line quantities).

**Files changed:** `scripts/registered-tests.txt`, `src/components/inquiry-quotation/CommercialInquiryDetail.tsx`, `src/domain/inquiryPortalLifecycle.ts`, `src/server/commercialRepository.ts`, `src/server/commercialRoutes.ts`, `src/server/inquiryPortalLifecycleRepository.ts`, `src/server/t3AndT4BatchChecks.test.ts` (new), `src/server/v2QuotationRepository.ts`, `src/services/commercialInquiryApiService.ts`. No production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Design review (read the actual diff, not just the tests):**
- The trigger-field list (`REVISION_TRIGGER_HEADER_FIELDS`: currency, incoterms, paymentTerms, deliveryTerms, requestedDeliveryDate, projectName) matches the plan's §1.3 list exactly. Line writes always revision-trigger when calculated/submitted (per plan); header writes only revision-trigger via `isRevisionWorthyHeaderPatch`, else fall through to an in-place cosmetic-only write path (`contactPerson`, `customerReference`, `notes`, `salesAgent`, `quotationOwner`) that never silently drops a real field (fields excluded from the cosmetic branch are exactly the ones confirmed unchanged by the patch).
- The old ad hoc "Automatic Version Rollover" (reset the *same row* to DRAFT + bump versionNo in place, no `supersedesInquiryId` link) is removed entirely and replaced by a true revision via a shared `createPortalRevisionInTx` helper — the same helper now backs both the manual "Create Revision" button (`createPortalRevision`, unchanged ACCEPTED-only gate) and the new automatic path (`createAutoRevisionOnEdit`, gated by the new `canReviseEditableInquiry`: blocks on cancelled/closed, blocks once released-to-production or a sales order was sent, requires calculated-or-submitted). No duplicated logic.
- Race safety preserved: `SELECT ... FOR UPDATE` row lock before creating the revision, plus an "is there already an open revision in this family" guard — and that guard now also excludes `isCurrent === false` rows, a correctness fix over the prior version (superseded revisions could never have blocked a new one before, due to a gap in that check).
- Every automatic revision writes a distinguishable `REVISION_CREATED` audit entry (`automatic: true`, previous/new version, reason).

**Tests (isolated worktree):** `t3AndT4BatchChecks.test.ts` — 4/4 pass, including "T3: edit-while-DRAFT stays V1, cosmetic-only edit after submit stays V1, meaningful edit after submit creates V2 automatically", "T3: line add/update/delete after calculation auto-creates V2..V4 and race-safe FOR UPDATE prevents duplicate revision", "T4: recalculating against an existing quotation refreshes inquiryVersionNo and inquirySnapshot header fields". Plus 23 related regression tests (`inquiryVersionDiff`, `inquiryPortalLifecycle`, `quotationRevisionLookup`, `v2QuotationPersistence`) — all pass, no regression.

**tsc:** 52 `error TS` lines, same baseline. 9 errors landed in files this commit touched (`CommercialInquiryDetail.tsx`, `v2QuotationRepository.ts`); every single one verified byte-for-byte identical to the already-confirmed pre-existing errors from the prior two batches, just shifted by this commit's insertions (verified line-by-line via `git show`, not assumed). None are new.

**Acceptance criteria check:** matches T3/T4 and the plan's source-of-truth model (inquiry → quotation one-way, no reverse write, no circular-update risk introduced).

**Locked decisions / D-A / D-B:** no interaction, no violation.

**Verdict: APPROVED TO CONTINUE.**

---

## 2026-12-14 — commit 3814d6c..01e2d0c — T6, T11

**Tasks covered:** T6 (close the two silent `TechnicalOfficeRequest` creation gaps — `rfqIntakeRoutes.ts` and `v2InquiryConfigurationRepository.ts` now fire `notifyWorkflowTransition('CUSTOMER_TO_TO', ...)`), T11 (structured `WRONG_WORKFLOW_FOR_ACTION` recovery on both submit routes, with both frontend call sites auto-refreshing instead of showing a dead error toast).

**Files changed:** `scripts/registered-tests.txt`, `src/components/inquiry-quotation/CommercialInquiryDetail.tsx`, `src/server/commercialRoutes.ts`, `src/server/rfqIntakeRoutes.ts`, `src/server/t6AndT11BatchChecks.test.ts` (new), `src/server/v2InquiryConfigurationRepository.ts`, `src/server/v2InquiryConfigurationRoutes.ts`, `src/services/commercialInquiryApiService.ts`, `src/services/v2InquiryConfigurationApiService.ts`. No production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Tests (isolated worktree):** `t6AndT11BatchChecks.test.ts` — 4/4 pass, including "T6a: rfq-intake commit with requestDesign notifies Technical Office engineers", "T6b: V2 snapshot TECHNICALLY_VALID_NOT_MASTER notifies Technical Office engineers", "T11: both submit routes return structured WRONG_WORKFLOW_FOR_ACTION (409) for VIP inquiries", "T11: frontend submit recovery refreshes inquiry instead of surfacing raw error". Plus 13 related regression tests (custom cable flow / role-separated UI / legacy TCR route guards) — all pass, no regression.

**tsc:** 52 `error TS` lines, same baseline. One error landed in `CommercialInquiryDetail.tsx` (this commit touched it); verified byte-identical to the already-confirmed pre-existing error from the prior batch's line, just shifted again by this commit's insertions. Not new.

**Acceptance criteria check:** matches T6/T11 exactly — reuses the existing `notifyWorkflowTransition` plumbing rather than inventing new, and the structured-recovery code/auto-refresh behavior matches the plan's §4.2 design.

**Locked decisions / D-A / D-B:** no interaction, no violation.

**Verdict: APPROVED TO CONTINUE.**

---

## 2026-12-14 — commit 65a641d..3814d6c — T1, T2, T5, T9

**Tasks covered:** T1 (VIP Calculate no longer advances `CommercialInquiry.status` to QUOTED — D-A), T2 (quotation `status: 'OPEN'` creation semantics clarified with a comment, no behavior change), T5 (quotation "Approve" button relabeled "Approve pricing" via a new exported `V2_QUOTATION_APPROVE_PRICING_LABEL` constant), T9 (order PO fallback now reads `commercialMetadata.customerPoTenderNo` instead of the wrong `customerReference`/"Customer RFQ No." field, via a new `resolveOrderCustomerPoReference` helper).

**Files changed:** `scripts/registered-tests.txt`, `src/components/cable-configurator/v2/components/QuotationSectionV2.tsx`, `src/platform/v2QuotationPersistence.test.ts`, `src/platform/vipCalculateOrchestrator.test.ts`, `src/server/commercialCommitmentRepository.ts`, `src/server/inquiryPortalLifecycleRepository.ts`, `src/server/salesOrderAcceptRace.test.ts`, `src/server/t5AndT9BatchChecks.test.ts` (new), `src/server/v2QuotationRepository.ts`. No production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Tests (run in an isolated git worktree, not the shared working directory):** `t5AndT9BatchChecks.test.ts` + `salesOrderAcceptRace.test.ts` + `vipCalculateOrchestrator.test.ts` + `v2QuotationPersistence.test.ts` — 77/77 pass, including the explicit new assertions: "T1: finishPortalCalculate and VIP calculate keep CommercialInquiry.status pre-QUOTED until Issue", "T5: V2 quotation pricing approval label is explicit", "T9: resolveOrderCustomerPoReference falls back to customerPoTenderNo and never reads inquiry customerReference (RFQ No.)". The pre-existing "standard workflow submit path unchanged (regression)" test also still passes.

**tsc:** 52 `error TS` lines, same baseline. 8 errors landed in files this commit touched (`QuotationSectionV2.tsx`, `v2QuotationRepository.ts`); verified each one byte-for-byte identical against the prior commit (65a641d) at its pre-shift line number via `git show` — every flagged line is unchanged code, the shift is entirely explained by two comment lines and one label constant this commit inserted. None are new.

**Acceptance criteria check:** matches D-A exactly (status write removed, Issue remains the sole writer per the plan). T9's fix matches the plan's exact instruction (read `customerPoTenderNo`, not `customerReference`). T5/T2 are low-risk clarity-only changes as specified.

**Locked decisions / D-A / D-B:** D-A satisfied by this commit. No violation of any locked decision.

**Verdict: APPROVED TO CONTINUE.**

---

## 2026-12-17 — commit 15b8d70..0df7c50 — Phases 1–6 (14 commits, NOT tasks T1–T21)

**Tasks covered:** none of T1–T21 (all 21 were already closed in earlier entries). These 14 commits belong to a separate "Phase 1–6" work stream that has no plan document in `docs/engineering/`: Phase 1 English-only i18n + seed mojibake repair (F-003/F-004/F-005), Phase 2 HTTP error normalization + TO-1..TO-4 + totals guard (F-006/F-007), H-1a/H-1b/F-008 portal-permission and metal-default backfills, Phase 3A/3B additive org-hierarchy/delegation/escalation schema + backfill script, Phase 4 "Option A take" / B1 delegation / escalations, Phase 5 Technical Office UI S1–S6 replacement, plus a dist refresh and an HTML summary. Review is therefore against the T1–T21 plan's Locked decisions, D-A, D-B and the production-isolation rule only.

**Commits:** 08de9c7, ead4d06, d79c22f, 1fd750f, f20d63f, e9bceed, b97c279, b182cef, f165c4e, 4099f71, c129162, 306bc95, 63a366d, 0df7c50 (180 files, +10904/−3566, much of it `dist/`).

**Tests (sandbox has no `DATABASE_URL`; no database connection was attempted or sought):** full registered list, 364 files: 257 pass, 107 fail. 106 of the failures are DB-persistence suites that abort with "DATABASE_URL is not set" (containerStudy*, increment*, importCenter persistence, t3/t6 batch checks, etc.); they could not be evaluated here and are **not** counted as regressions. The new Phase 3A/3B/4 suites (`phase3aMigrationSchema`, `phase3bOrgBackfill`, `phase4AuthDelegationEscalation`) pass. **One failure is a genuine, DB-independent regression:** `src/server/technicalOfficeVisibilityWhere.test.ts` → "own scope = held by me, plus the unassigned pool I may take (rc7)".

**tsc:** 40 `error TS` lines vs baseline 52 (−12, improved; run after `npm ci` and `prisma generate`).

**Locked decisions / D-A / D-B:** no violation found. No change to `finishPortalCalculate` status writes (D-A intact); no Import Center maker-checker gate added to single-ticket upload (D-B intact); no `COSTING_APPROVAL` reintroduction; Import Center code untouched by design.

**Production-stack isolation:** no added line references `energya-quotation-db/-app/-worker` or `energya_quotation`; no new connection strings; no `data/c2-source` or `docker/storage` change. Note for the user (not a violation): `docker/entrypoint.sh` now runs `backfillCustomerPortalPermissions.ts`, `fixCostingArabicData.ts` and `backfillOrgHierarchy.ts` on every container start against whatever `DATABASE_URL` that container is given. If this image is ever deployed against the `energya_quotation` stack, those backfills will write to it. That deploy decision is the user's and is out of scope for this repo's DEV-only work.

**Defect — Phase 4 (c129162) left a registered test failing:**
`technicalOfficeRequestWhere` for `visibility.kind === 'own'` (`src/server/technicalOfficeVisibilityWhere.ts`) was intentionally changed to return only `{ assignedToUserId: userId }` (plus delegation clauses), removing the unassigned-pool clause. `src/server/technicalOfficeVisibilityWhere.test.ts:11-15` was not updated and still asserts the old `OR: [{assignedToUserId:'e1'},{assignedToUserId:null,customCableState:{in:['SUBMITTED_TO_TO','RETURNED_TO_TO']}}]`.

**Verdict: FIX REQUIRED.**

**Correction instructions:**
1. In `src/server/technicalOfficeVisibilityWhere.test.ts`, replace the test at lines 11-15 with: title "own scope = held by me only (Gate 4 Option A, no unassigned pool)", asserting `technicalOfficeRequestWhere({kind:'own', userId:'e1'})` deep-equals `{ assignedToUserId: 'e1' }`.
2. Add two cases in the same file: with `delegationScope = { allOwnerIds: ['o1'], singleRequestIds: [] }` the result is `{ OR: [{assignedToUserId:'e1'},{assignedToUserId:{in:['o1']}}] }`; with `singleRequestIds: ['r1']` and empty owners it is `{ OR: [{assignedToUserId:'e1'},{id:{in:['r1']}}] }`.
3. Do not touch the production code in this fix. Re-run `node node_modules/tsx/dist/cli.mjs --test src/server/technicalOfficeVisibilityWhere.test.ts` and expect all pass. Also check the file's other `requestIsInScope` assertions (lines ~29-30) still hold.
4. Confirm this suite's failure is not hiding other Phase 4 stale assertions: with a local DEV database only, run the full registered list and report any non-DB failure.

**Flag for the user (business decision, not mine to resolve):** the T1–T21 plan §2.1 states "own-assigned-plus-pool for engineers… No change needed" for the incoming queue. Phase 4 "Option A" removes the pool view and the engineer self-**Take** path (only managers/supervisors dispatch via S2). That contradicts the plan text. I could not find a recorded decision for it in `docs/engineering/`. If Option A was explicitly approved, record that in the plan; if it was not, it needs the user's decision before Phase 5/6 continues. This is not an automatic STOP (no locked decision lists the engineer pool), but it is unreviewed scope.
