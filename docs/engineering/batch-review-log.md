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

---

## 2026-12-14 — commit 65a641d..3814d6c — T1, T2, T5, T9

**Tasks covered:** T1 (VIP Calculate no longer advances `CommercialInquiry.status` to QUOTED — D-A), T2 (quotation `status: 'OPEN'` creation semantics clarified with a comment, no behavior change), T5 (quotation "Approve" button relabeled "Approve pricing" via a new exported `V2_QUOTATION_APPROVE_PRICING_LABEL` constant), T9 (order PO fallback now reads `commercialMetadata.customerPoTenderNo` instead of the wrong `customerReference`/"Customer RFQ No." field, via a new `resolveOrderCustomerPoReference` helper).

**Files changed:** `scripts/registered-tests.txt`, `src/components/cable-configurator/v2/components/QuotationSectionV2.tsx`, `src/platform/v2QuotationPersistence.test.ts`, `src/platform/vipCalculateOrchestrator.test.ts`, `src/server/commercialCommitmentRepository.ts`, `src/server/inquiryPortalLifecycleRepository.ts`, `src/server/salesOrderAcceptRace.test.ts`, `src/server/t5AndT9BatchChecks.test.ts` (new), `src/server/v2QuotationRepository.ts`. No production-stack reference, no `data/c2-source`/`docker/storage` touch.

**Tests (run in an isolated git worktree, not the shared working directory):** `t5AndT9BatchChecks.test.ts` + `salesOrderAcceptRace.test.ts` + `vipCalculateOrchestrator.test.ts` + `v2QuotationPersistence.test.ts` — 77/77 pass, including the explicit new assertions: "T1: finishPortalCalculate and VIP calculate keep CommercialInquiry.status pre-QUOTED until Issue", "T5: V2 quotation pricing approval label is explicit", "T9: resolveOrderCustomerPoReference falls back to customerPoTenderNo and never reads inquiry customerReference (RFQ No.)". The pre-existing "standard workflow submit path unchanged (regression)" test also still passes.

**tsc:** 52 `error TS` lines, same baseline. 8 errors landed in files this commit touched (`QuotationSectionV2.tsx`, `v2QuotationRepository.ts`); verified each one byte-for-byte identical against the prior commit (65a641d) at its pre-shift line number via `git show` — every flagged line is unchanged code, the shift is entirely explained by two comment lines and one label constant this commit inserted. None are new.

**Acceptance criteria check:** matches D-A exactly (status write removed, Issue remains the sole writer per the plan). T9's fix matches the plan's exact instruction (read `customerPoTenderNo`, not `customerReference`). T5/T2 are low-risk clarity-only changes as specified.

**Locked decisions / D-A / D-B:** D-A satisfied by this commit. No violation of any locked decision.

**Verdict: APPROVED TO CONTINUE.**
