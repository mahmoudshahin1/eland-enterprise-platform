# Inquiry → Quotation → Technical Office → Costing: Consolidated Implementation Plan

**Status:** Published for Antigravity implementation.
**Owner (architecture/review):** Claude (this document's author).
**Implementer:** Antigravity.
**Repo / branch:** `mahmoudshahin1/eland-enterprise-platform`, branch `feat/enterprise-admin`.
**Database target:** DEV/test only (`eland-enterprise-platform-db` / `energya_dev`, the repo's own `.env`). This is **not** the production app database. Schema changes, migrations, resets and cleanup are allowed on it after verifying the target (`SELECT current_database()`), per the user's explicit instruction. **Never** connect this work to the separate production stack (`energya-quotation-db` / `energya_quotation`) — that is a different, unrelated project (Import Center / C2) with its own backup/approval discipline; nothing in this document touches it.

This plan consolidates:
- A fresh read of the actual code (four parallel research passes, citations below) covering the inquiry/quotation lifecycle, Technical Office assignment/notifications, Customer Request↔PO sync, the Submit routing bug, and the Design Workbench/cable-matching/Import-Center-integration question.
- The engineer's new requirements (sections A–I below, verbatim intent preserved).
- Reconciliation against the previously agreed Eland decisions (listed in full in "Locked decisions" below).

No code has been changed by this planning pass. Two genuine business decisions were raised to the user and answered; they are baked into this plan as locked (see "Decisions already settled").

---

## Locked decisions (unchanged, must not be violated by any task below)

1. VIP approved catalog cables continue through the normal VIP direct calculation flow.
2. VIP custom/non-catalog cables and all Standard quotations follow Technical Office → Costing → (Costing) Manager approval → Sales.
3. VIP quotations with calculated lines and pending Technical-Office lines may have a partial Draft offer, but cannot issue until the applicable approval policy permits.
4. Only cable lines that need technical review enter Technical Office for VIP inquiries.
5. Assigning an existing cable requires Technical Lead approval.
6. The same Sales user can approve and issue quotations; no additional quotation-manager gate.
7. The removed STANDARD `COSTING_APPROVAL` stage must not be reintroduced.
8. Existing `INQ`-based customer journey and lifecycle labels must remain consistent.
9. Existing Import Center architecture and approved E1–E4 work must be preserved and extended appropriately (that work lives in `src/server/importCenter/**`, is unrelated to the production C2 deployment, and is not modified by this plan except where §8 below explicitly extends it).
10. Current connected database is DEV/test — reasonable schema changes/migrations/resets are allowed after verifying the target.

**Naming correction for the reviewer:** the engineer's requirements describe "Technical Office Manager... approves technical work" as one role. The code actually has two distinct, correctly separated manager gates that together implement this: the **Technical Office Manager** approves that a built/matched cable is technically valid (`cableAuthorityRoutes.ts`, `customCableWorkflow.ts`), and the **Costing Manager** approves the Standard-workflow costing numbers (`COSTING_APPROVAL` state in `customCableWorkflow.ts`, locked decision #2/#7). This plan keeps both gates distinct and does not merge them.

## Decisions already settled with the user (binding on this plan)

- **D-A — VIP Calculate must not advance Inquiry status.** Today, `finishPortalCalculate` (`src/server/inquiryPortalLifecycleRepository.ts:166-169`) unconditionally sets `CommercialInquiry.status = 'QUOTED'` as a side effect of Calculate, before any Approve/Issue step runs. **Decision: remove this premature status write.** `CommercialInquiry.status` must stay at its pre-quote value (e.g. `READY_FOR_COMMERCIAL`/whatever it was) until the quotation is actually approved/issued. `issueV2Quotation` (`v2QuotationRepository.ts:1143-1153`) already sets `status → QUOTED` independently on Issue — so removing the early write is a pure deletion, not a new code path. (§1 below, Task T1.)
- **D-B — Single-ticket upload approval.** For Option 3 (single-cable upload/import directly from an inquiry ticket), the Technical Office Manager's approval of the resulting cable is the **only** approval required. It does **not** additionally go through Import Center's maker-checker (uploader ≠ approver) gate. (§7 below, Task T12.)

---

## 1. Inquiry → Quotation lifecycle: Calculate vs Submit/Approve, versioning

### 1.1 Current status (what the code actually does today)

There are two parallel pipelines keyed off `inquiryProcessCode` (`src/domain/inquiryProcessResolver.ts`):

| | VIP_FAST_TRACK | STANDARD_WORKFLOW |
|---|---|---|
| Primary action | **Calculate** (`canCalculateInquiry`) | **Submit** (`canSubmitInquiry`) |
| Gate | `assertVipCalculateAllowed` (`src/domain/inquiryProcessCommands.ts:20-22`) | `assertStandardSubmitAllowed` (same file, :34-42) |
| Route | `POST /v2/inquiries/:id/calculate` (`v2InquiryConfigurationRoutes.ts:624`) | `POST /inquiries/:id/submit` and `POST /v2/inquiries/:id/submit` (both funnel through the same guard) |

**Calculate (VIP), traced end to end** (`src/server/vipCalculateService.ts`):
1. Gate checks (metal price, config snapshot, cutting/drum plan) — can return BLOCKED/PARTIAL, no writes.
2. Per-line costing persisted (`CommercialInquiryLine.costingCalculationId/materialCost`) — **not** `CommercialInquiry.status`.
3. Creates/updates a `CommercialQuotation` row (`status: 'OPEN'`, not `'DRAFT'` despite a stale code comment — `v2QuotationRepository.ts:414`), re-syncing line quantities on recalculate.
4. Persists pricing (`CommercialPricingSnapshot`, `commercialPricingStatus`) — does **not** touch `commercialApprovalStatus`/`issuedAt`/`quotationApprovedAt`.
5. Creates/updates a `FinancialOfferSnapshot` (the internal "Commercial Offer" artifact) — this is an internal record, not a customer-facing exposure by itself (exposure happens at Issue).
6. **`finishPortalCalculate` sets `CommercialInquiry.status = 'QUOTED'` unconditionally** (`inquiryPortalLifecycleRepository.ts:166-169`) — **this is the one violation of "Calculate must not finalize/advance the stage"**, now fixed per D-A above.

**Calculate (Standard)** only computes line costing (`CostingCalculation`), creates no quotation, touches no status. Already compliant with the "preview only" rule.

**Submit (Standard only)**: `DRAFT → SUBMITTED → ENGINEERING_REVIEW` then `derivePostSubmitStatus()` (`ENGINEERING_REVIEW` / `ENGINEERING_BLOCKED` / `READY_FOR_COMMERCIAL`), via `submitV2Inquiry` (`v2InquiryConfigurationRepository.ts:864-982`). Already a distinct action from Calculate — compliant.

**Approve — two distinct, correctly separate actions** (confusingly both called "Approve" in UI copy, schema comment at `prisma/schema.prisma:1950` already warns about this):
- `approveV2Quotation` — pricing/technical readiness (`commercialPricingStatus → PRICING_APPROVED`).
- `approveCommercialQuotation` — commercial/fulfillment approval (`commercialApprovalStatus → APPROVED`), feeds `CommercialCommitment`/`SalesAgreement` creation.

**Issue**: `issueV2Quotation` requires `quotationApprovedAt` set first; sets `CommercialQuotation.status: 'SUBMITTED'` (the enum's "issued" value — unfortunate overlap in English with inquiry-side "Submit", different model, different meaning, no code change needed, just a naming note for Antigravity), `issuedAt/issuedBy`, and only then flips `CommercialInquiry.status → QUOTED` if it isn't already (this becomes the **only** place that sets QUOTED after D-A).

**Partial Draft offer (locked decision #3)**: already implemented correctly. `isLineAwaitingTechnicalOffice` (`src/domain/customCableWorkflow.ts:307-313`) excludes TO-pending lines from costing; Calculate completes for ready lines and reports `partial: true` with a customer-facing warning; `evaluateLineQuotationReadiness` (`src/domain/v2QuotationService.ts:161-288`) hard-blocks `approveV2Quotation`/`issueV2Quotation` for any line without persisted V2 costing — so a TO-pending line cannot reach a full Issue. **No change needed here** — keep as is.

### 1.2 Versioning / revisions

Two separate, already-built mechanisms, both manual-trigger today:
- **"Copy as new draft"** (`copyInquiryAsNew`, `inquiryPortalLifecycleRepository.ts:309-367`) — creates an unrelated new inquiry (fresh number, `versionNo: 1`, no `supersedesInquiryId` link). This is for starting a genuinely new inquiry from an old one as a template, **not** a revision. Keep this action, but stop surfacing it to users as the workaround for "I need to edit after Calculate/Submit" — that's what §1.3 fixes.
- **"Create Revision"** (`createPortalRevision`, `inquiryPortalLifecycleRepository.ts:369-480`) — true versioning: new row, `versionNo+1`, `supersedesInquiryId` set, old row `isCurrent: false`. **Currently gated to only fire from an ACCEPTED inquiry** (`portalCanCreateRevision`). This is the real gap: the mechanism the requirement describes already exists, but its trigger point is too late in the lifecycle.
- **Quotation-level "Revise"** (`reviseV2Quotation`, `v2QuotationRepository.ts:1270-1399`) is independent of inquiry revisioning and callable any time by an authorized actor — not gated on an inquiry revision existing first.

**Staleness bug (confirmed, not a business decision — fix in this plan):** `CommercialQuotation.inquiryVersionNo`/`inquirySnapshot` are stamped once at quotation creation and never refreshed. Recalculate re-syncs only line quantities (`syncVipDraftLinesFromInquiry`), not the header snapshot. If an inquiry's header fields (currency, incoterms, delivery terms) change after the quotation exists, the quotation's snapshot goes stale silently.

### 1.3 Design decision (architectural, mine — consistent with the requirement, no business approval needed)

- **Broaden the revision trigger.** Extend `portalCanCreateRevision` (or add a parallel `canReviseEditableInquiry`) so that editing a **calculated or submitted** (not only ACCEPTED) inquiry triggers revisioning — not full silent automation with zero user awareness, but a single confirm step: on attempting to save an edit to a non-DRAFT inquiry, the system creates the new revision row automatically as part of that save transaction (same `createPortalRevision` machinery, reused — not duplicated), and informs the user ("Saved as Revision 2") rather than requiring a separate manual "Create Revision" click beforehand. This satisfies "the user should not need to manually copy" and "editing...must automatically create a new revision" literally, while reusing the already-correct, already-tested mechanism.
- **Trigger fields, exact list:** any write to `CommercialInquiryLine` (add/remove/qty/spec change) or to the commercially meaningful `CommercialInquiry` header fields (`currency`, `incoterms`, `paymentTerms`, `deliveryTerms`, `requestedDeliveryDate`, `projectName`) on an inquiry whose `status` is no longer `DRAFT` (i.e. `≥ SUBMITTED` or VIP-calculated). Purely cosmetic edits (`notes`, `contactPerson`) do **not** trigger a revision. This mirrors the existing diffing machinery in `src/domain/inquiryVersionDiff.ts`, already used by `finishPortalCalculate` — reuse it to decide "is this a revision-worthy change" rather than inventing a new diff.
- **Keep "Copy as new draft"** for its existing purpose (new unrelated inquiry). Do not remove it; just stop describing it in the UI as the way to "edit after Calculate".
- **Fix the staleness bug:** on every successful Calculate/recalculate against an existing quotation, also refresh `CommercialQuotation.inquiryVersionNo` and regenerate `inquirySnapshot` from the current inquiry header (`buildInquiryHeaderSnapshot`), not just line quantities.
- **Source-of-truth model (bidirectional sync, explicitly requested):** data flows **inquiry → quotation only**, one direction, by construction — confirmed no existing reverse-write path exists. This plan keeps it one-directional (no circular-update risk is introduced): the inquiry is always the source of truth for specification/quantity/header data; the quotation is a derived, versioned pricing artifact that snapshots the inquiry at creation and resyncs on recalculate (fix above). The only inquiry-side field driven by the quotation is `CommercialInquiry.status` itself (set by `issueV2Quotation`/`acceptPortalInquiry`), which is a lifecycle signal, not inquiry content — this is intentional and does not create a cycle.

### Tasks

- **T1 (Ready).** Remove the `status: 'QUOTED'` write from `finishPortalCalculate` for the Calculate-only path; confirm `issueV2Quotation` remains the sole writer. Update/extend `src/domain/inquiryVersionDiff.test.ts`, `vipCalculateOrchestrator.test.ts`, and the VIP phase tests (`vipPhase2And3Workflow.test.ts`, `vipPhase4AfterOffer.test.ts`) to assert `status` is unchanged after Calculate and becomes `QUOTED` only after Issue.
- **T2 (Ready).** Fix `CommercialQuotation.status` creation value vs stale "DRAFT" comment — either rename the comment or confirm `'OPEN'` is the intended semantics (it is; no enum member is unused by accident — `DRAFT`/`REJECTED` are reachable via `recordCustomerQuotationDecision`, verify in T2's tests). No schema change.
- **T3 (Ready).** Extend revision-trigger gate per §1.3; wire auto-revision-on-edit into the inquiry save path (both legacy `CommercialInquiryDetail.tsx` and V2 configurator screens use the same backend save route — single server-side change). Add tests: edit-after-submit creates Revision 2 automatically; edit-while-DRAFT does not; cosmetic-only edit does not.
- **T4 (Ready).** Fix quotation header-snapshot staleness: refresh `inquiryVersionNo`/`inquirySnapshot` on every recalculate against an existing quotation, not just on creation.
- **T5 (Architectural decision, mine — document only).** Keep `approveV2Quotation` and `approveCommercialQuotation` as two distinct actions (already correct per locked decisions #2/#6), but rename their UI button labels to remove ambiguity ("Approve pricing" vs "Approve for fulfillment") — a copy-only change, no logic change, no business approval needed.

---

## 2. Technical Office: notifications, incoming queue, assignment

### 2.1 Current status

- **Incoming queue screen: EXISTS.** `CustomCableQueue.tsx`, role-scoped via `technicalOfficeRequestWhere()` (own-assigned-plus-pool for engineers; team-wide for managers; unrestricted for admins). **No change needed** — requirement (D) item "an incoming requests screen or queue" is already satisfied.
- **"My assigned work" for engineers: EXISTS** as the default (only) scope an engineer sees. **No change needed.**
- **Manager-assigns-to-engineer: EXISTS**, gated by `canDistributeWork`, restricted to `listAssignableEngineers()`. **No change needed** to the primary path.
- **Notification on arrival: PARTIAL — real gap.** `notifyWorkflowTransition('CUSTOMER_TO_TO', ...)` fires correctly from the configurator (`customCableRequestDeps.ts`) and legacy builder (`cableAuthorityRoutes.ts`) creation paths, fanning out to every active `TECHNICAL_OFFICE_ENGINEER`/`TECHNICAL_OFFICE_MANAGER`. It is **silently missing** from two other creation call sites: `src/server/rfqIntakeRoutes.ts:213` (RFQ intake "request design") and `src/server/v2InquiryConfigurationRepository.ts:782` (V2 snapshot path). A request created through either of those lands in the table with no alert to anyone.
- **Assignment history: PARTIAL — real gap.** The primary custom-cable path (`customCableRequestRepository.ts`, action `'assign'`) correctly writes a `TechnicalOfficeRequestEvent` (who/when/from-state/to-state/new holder) and notifies the assigned engineer. A **second, legacy** assignment path (`PATCH /requests/:id/status` in `cableAuthorityRoutes.ts:311-366`) updates `assignedToUserId` directly with **no event row and no notification** — only a display-name string folded into a JSON blob.

### 2.2 Design decisions (architectural, mine)

- **Close the two silent-creation gaps**: add the same `notifyWorkflowTransition('CUSTOMER_TO_TO', ...)` call (with the already-correct role-based audience resolution — no new plumbing) to `rfqIntakeRoutes.ts` and `v2InquiryConfigurationRepository.ts` at their `TechnicalOfficeRequest` creation sites. Reuse, don't reinvent.
- **Unify assignment paths.** Rather than patching the legacy `cableAuthorityRoutes.ts` status-patch route to also write an event (duplicate logic, two sources of truth), route its assignment write through the same `customCableRequestRepository.ts` `'assign'` transaction used by the primary path. If the legacy route's calling context doesn't cleanly support that today, the fallback is to add equivalent event + notification writes directly in the legacy path — acceptable but inferior; Antigravity should prefer the unification.
- **Assignment reassignment / consistency**: when a request is reassigned (holder A → holder B), the existing event already records `fromState`/`toState`/new holder; extend the event's `metadata` to also record the **previous** `assignedToUserId` explicitly (not just inferable from state), since the requirement calls for "responsible users" (plural, before/after) in history, and notify both the newly assigned and newly un-assigned engineer (today only the new holder is notified).

### Tasks

- **T6 (Ready).** Add `notifyWorkflowTransition('CUSTOMER_TO_TO', ...)` to `rfqIntakeRoutes.ts:213` and `v2InquiryConfigurationRepository.ts:782`. Add tests mirroring `customCableFlow.test.ts`'s existing `event1_userNotificationForTechnicalOffice` pattern for both new call sites.
- **T7 (Ready).** Unify the legacy `cableAuthorityRoutes.ts` assignment write to go through the same event-recording path as `customCableRequestRepository.ts`'s `'assign'` action (or add equivalent event+notify writes if unification isn't feasible without wider refactor — Antigravity's call, document which was chosen).
- **T8 (Ready).** Extend assignment event metadata to carry explicit previous-holder; notify the displaced engineer on reassignment, not just the new holder. Update `src/domain/workflowNotificationPlan.test.ts`.

---

## 3. Customer Request ↔ Customer PO synchronization

### 3.1 Current status

"Customer Request" = `CommercialInquiry` — confirmed directly in code/tests (`inquiryHeaderFormService.ts`, `inquiryQuotationHomeService.test.ts`). "Customer PO" is **not one model** — three independent fields, written independently, with **zero propagation** between them:

1. `CommercialInquiry.commercialMetadata.customerPoTenderNo` — free text, captured at inquiry creation. Written once, read nowhere downstream.
2. `EpcSalesOrder.customerReference` — populated directly on the Direct-MTS create form, independent of any inquiry; the one fallback that exists (`commercialCommitmentRepository.ts:797`) reads from the **wrong** inquiry field (`customerReference` / "Customer RFQ No.") instead of `customerPoTenderNo` ("Customer PO / Tender No.") — a genuine bug, not a design choice.
3. `SalesOrderRelease.poNumber/poDate/poValue/poCurrency/poQuantityKm` — the actual validated PO, captured manually at Order Release, with real validation (±0.5%/±1% tolerance checks against order value/quantity). Nothing pre-fills it from (1) or (2).

The reported bug ("updates in one section aren't reflected in the other") is explained structurally: there was never any wiring between these three, and the one place that looks like a sync reads the wrong field.

### 3.2 Design decision (architectural, mine — no business approval needed, per "define the correct shared fields and ownership rules")

- **These three remain structurally separate records** (they represent genuinely different business moments — a preliminary reference at RFQ time can legitimately differ from the actual PO number issued at order time) — do **not** force field equality or overwrite (3) from (1)/(2).
- **One-way pre-fill only, never overwrite**: when an Order Release's `PoReviewPanel` is opened for the first time (no `SalesOrderRelease.poNumber` yet), pre-fill its PO-number field from the inquiry's `customerPoTenderNo` if present, purely as a convenience default the user can accept or change. Once `SalesOrderRelease.poNumber` has a value, it is authoritative and is never silently overwritten by (1) or (2) again.
- **Fix the wrong-field bug**: `commercialCommitmentRepository.ts:797`'s fallback must read `inquiry.commercialMetadata.customerPoTenderNo` ("Customer PO / Tender No."), not `inquiry.customerReference` ("Customer RFQ No.") — these are different business concepts and must not be conflated.
- **Traceability**: when the pre-fill happens, record which source field supplied the default value in `SalesOrderReleaseEvent` (audit trail), so a reviewer can see "PO number pre-filled from Inquiry X's Customer PO/Tender No. field" rather than it looking like independent manual entry.
- **Shared fields, explicitly**: PO identity text (number) — pre-filled, not forced. PO date/value/currency/quantity — these only exist meaningfully at (3) (Order Release); (1) has no structured fields for them today and none are added, since the requirement explicitly says "avoid blindly synchronizing every field."

### Tasks

- **T9 (Ready).** Fix the wrong-field fallback in `commercialCommitmentRepository.ts:797` to read `customerPoTenderNo`.
- **T10 (Ready).** Add one-way PO-number pre-fill from inquiry → `PoReviewPanel` on first open (no existing `SalesOrderRelease.poNumber`), with an audit note on `SalesOrderReleaseEvent` recording the source. Add a test: editing the inquiry's PO/Tender field after a `SalesOrderRelease.poNumber` already exists does **not** change the release record.

---

## 4. Submit routing bug ("route is intended for Standard rather than Inquiry")

### 4.1 Root cause (confirmed, not a business decision)

Both Submit entry points (`POST /inquiries/:id/submit` and `POST /v2/inquiries/:id/submit`) funnel through the same guard, `assertStandardSubmitAllowed` (`src/domain/inquiryProcessCommands.ts:34-42`), which rejects any inquiry whose `inquiryProcessCode` isn't `STANDARD_WORKFLOW` — **regardless of which screen/button the user actually clicked**. The frontend mirrors this check for button *visibility* (so in the synchronous common case a VIP inquiry never shows a Submit button), but:
- Neither frontend call sends any channel discriminator in its request body — both POST with an empty body.
- The guard is purely a server-side read of the stored `commercialMetadata.inquiryProcessCode` at call time.
- The mismatch surfaces whenever the client's cached inquiry object is stale relative to the server (e.g. after another actor's change re-resolves the process code), or whenever the route is hit directly — in both cases the error message ("SUBMIT is only available for Standard Workflow inquiries... use CALCULATE instead") reads as if the route were built exclusively for Standard and reused generically, which is exactly what happened.

### 4.2 Design decision (architectural, mine)

- Keep the guard (it's semantically correct — Submit genuinely is Standard-only), but make the failure **recoverable** instead of a dead-end: when `assertStandardSubmitAllowed` rejects because the inquiry is actually VIP, the route returns a structured response (`code: 'WRONG_WORKFLOW_FOR_ACTION', correctAction: 'CALCULATE'`) instead of a generic error string; the frontend catches this specific code and automatically refreshes the inquiry (picking up the current `inquiryProcessCode`) and re-renders with the correct action button, rather than showing a dead error toast.
- This is purely a robustness/UX fix for an already-correct business rule — no change to locked decision #1/#2 (VIP uses Calculate, Standard uses Submit).

### Tasks

- **T11 (Ready).** Add the structured `WRONG_WORKFLOW_FOR_ACTION` response shape to both submit routes; update both frontend Submit call sites to auto-refresh and re-render on that code instead of showing a raw error. Add a regression test: submitting a freshly-VIP-reclassified inquiry (process code changed after the client loaded it) returns the structured code and does not 500/crash.

---

## 5–7. New/unapproved cable handling — the three paths, the Uploaded-Cables/Matching screen, and Import-Center integration

### 5.1 Current status, verdict per path

| Path | Verdict | Evidence |
|---|---|---|
| **Option 1 — match against bulk-uploaded cables** | **MISSING.** No engineer-facing screen onto `DesignBom`/Import Center data exists outside the admin Import Center UI (`ImportCenterPage.tsx`, gated by `masterData` permission, not in `ENGINEER_TABS`). The only fuzzy-match code (`src/domain/nearestCable.ts`, genuinely reusable, weighted 70% attributes / 30% shared BOM raw materials) is wired to **released `CableMaster` only**, used **post-build** (TO-Manager comparing a just-built cable to an existing one), not pre-build inside an inquiry ticket against imported/uploaded candidates. | `nearestCable.ts:80-110`, `nearestCableRepository.ts:50-72`, `TeApprovalRelease.tsx` |
| **Option 2 — Build Cable manually** | **PARTIAL / mostly EXISTS.** The full review→build→save→"Send for approval"→TO-Manager-approval→Costing loop is built and working (`TeDesignWorkbench.tsx`, `CustomCableBomForm.tsx`, `customCableRequestRoutes.ts`, `TeApprovalRelease.tsx`), but on `CableBomLine` (not `DesignBom`/`DesignBomItem`), with its own bespoke single-cable Excel parser (`src/domain/cableWorkbook.ts`) that does **not** reuse any Import Center code. | `TeDesignWorkbench.tsx:159-205`, `CustomCableBomForm.tsx:4,73-120` |
| **Option 3 — single upload/import from the ticket** | **MISSING (live).** A near-miss component, `ExcelBomUploadModal.tsx` (single-row `fillRequest` mode), exists in source but is wired into nothing — not reachable from any screen. | confirmed via repo-wide import grep |

### 5.2 Design decisions (architectural, mine)

**Candidate pool and data model.** Do **not** build a second, disconnected import system (explicit instruction). The candidate pool for Option 1 is `DesignBom`/`DesignBomItem` rows already promoted by the Import Center (`src/server/importCenter/promotion.ts` — read-only against `CableMaster`/`DrumMaster`/`RawMaterial`, per existing D1–D8 Import Center decisions, unchanged). A new, narrow linking concept is needed — `ApprovedCustomCable` is the wrong fit (it models the *result* of TO-manager approval, post-decision; it has no FK to `DesignBom`/import batch and no match-score/candidate concept). **New table: `InquiryLineCableMatch`** (new, additive migration):
```
id, inquiryLineId (FK CommercialInquiryLine), source ENUM(DESIGN_BOM_IMPORT | CABLE_MASTER | MANUAL_BUILD),
designBomId (FK DesignBom, nullable), cableMasterMaterialNumber (nullable),
matchScore (Float, nullable), matchedFields (Json — which attributes agreed/differed, for the "explain the differences" requirement),
status ENUM(SUGGESTED | LINKED | REJECTED), linkedByUserId, linkedAt, createdAt, updatedAt
@@index([inquiryLineId]), @@index([designBomId])
```
This is additive, touches nothing in Import Center's own tables, and is scoped to DEV (per database-target rule above).

**Matching algorithm.** Reuse `nearestCable.ts`'s pure `similarity()`/`pickNearest()` functions unchanged (they already operate on a `CableSpec`-shaped object, decoupled from where candidates come from). New work is a repository function that builds a `CableSpec` from a `DesignBom`+`DesignBomItem` row (mirroring what `nearestCableRepository.ts` already does for `CableMaster`+`CableBomLine`), and a new read endpoint that, given an inquiry line's requested spec, returns the top-N `DesignBom` candidates scored against it, writing them as `SUGGESTED` rows in `InquiryLineCableMatch`. Display the score honestly (e.g. "87% match") with the `matchedFields` breakdown driving an "explain the differences" panel — never show a percentage without the real score behind it (per the explicit instruction).

**Notification on new bulk upload.** When an Import Center batch reaches `COMPLETED` (promotion done), notify Technical Office (reuse `notifyWorkflowTransition`, a new event code e.g. `C2_BATCH_PROMOTED`) so engineers know new candidate cables exist — this closes requirement H's "notify relevant Technical Office users when new cable records arrive."

**Uploaded Cables / Matching screen (requirement H).** New screen under the Technical Office area (not under admin Master Data, since engineers don't have `masterData` permission) — placed as a new tab/sub-section reachable from `TeDesignWorkbench.tsx` ("Build Cable & BOM" area, per the engineer's own suggested location), backed by a new read-only, paged endpoint over `DesignBom` rows not yet `LINKED` in `InquiryLineCableMatch`, with search/filter (material number, spec attributes, promoted-batch date), and a status chip (matched/pending/approved/unresolved) plus "which inquiry/ticket uses this" (reverse lookup via `InquiryLineCableMatch`).

**Option 2 — no model change.** Keep `CableBomLine`/`CustomCableBomForm` as is (it works, it's tested, moving it to `DesignBom` would be a large, risky rewrite with no requirement demanding it). Add one integration point: when opening "Build Cable & BOM" for a line, first check `InquiryLineCableMatch` for any `SUGGESTED`/`LINKED` row and offer "start from this match" to pre-fill the form — connecting Option 1 and Option 2 without merging their data models.

**Option 3 — single upload from ticket, reusing Import Center's pipeline.** New lightweight endpoint: accepts one small workbook (or a single pasted row — Antigravity's call on which is more valuable first) scoped as a one-off "ticket upload" batch kind, running the **existing** `discovery.ts` → `sheetTypeDetector.ts` → `columnMatcher.ts` → `validation.ts` stages (reused, not reimplemented) against just that one file, auto-selecting the `c2_cable` signature (already proven reliable, confidence 1.0 on real files per the Import Center work), then promoting directly to a `DesignBom` row tagged with `importBatchId` + a new `sourceInquiryLineId` reference (additive column), **skipping the full maker-checker gate per decision D-B** — the Technical Office Manager's existing cable-approval action (same as Option 2's "Send for approval"/`TeApprovalRelease.tsx`) is the only approval. Material ID handling: same as Option 2 — the engineer confirms/assigns the item code at approval time, per locked decision #4/D1 (no auto-invented codes).

### Tasks

- **T13 (Ready — schema).** Additive migration: `InquiryLineCableMatch` table; `sourceInquiryLineId` nullable column on `DesignBom` (or a join row — Antigravity's call, document choice) for Option 3's provenance.
- **T14 (Ready — backend).** `CableSpec` builder from `DesignBom`/`DesignBomItem`; "suggest matches for inquiry line" endpoint reusing `nearestCable.ts`; "link match to inquiry line" endpoint (writes `LINKED`, audit event).
- **T15 (Ready — backend).** `C2_BATCH_PROMOTED` notification on Import Center batch completion (reuse `notifyWorkflowTransition`).
- **T16 (Ready — frontend).** Uploaded Cables / Matching screen under Technical Office; "suggested match" panel inside the inquiry ticket / Design Workbench with score + differences explanation + "link" action.
- **T17 (Ready — frontend).** "Start from this match" pre-fill wiring from `InquiryLineCableMatch` into `CustomCableBomForm`.
- **T18 (Ready — backend, per D-B).** Single-ticket-upload endpoint reusing Import Center's discovery/detection/mapping/validation stages for one file, promoting into `DesignBom` tagged with the source inquiry line, routed to the existing TO-Manager cable-approval action (no separate Import Center maker-checker gate).
- **T19 (Ready — tests).** Unit tests for the `CableSpec`-from-`DesignBom` builder and scoring (reuse existing `nearestCable.test.ts` patterns); integration test for the full Option-1 flow (suggest → link → pre-fill Build Cable); integration test for Option 3 (single upload → auto-detect → promote → TO-Manager approves → no second maker-checker gate invoked).

---

## 8. End-to-end case coverage (requirement I)

| # | Case | Covered by |
|---|---|---|
| 1 | Existing approved cable | Unchanged (VIP direct calculation, locked decision #1) |
| 2 | Existing cable requiring technical review | Unchanged (`isLineAwaitingTechnicalOffice`, TO workflow §2) |
| 3 | Missing cable, bulk-upload match found | §5–7 Option 1 (T13–T14, T16, T19) |
| 4 | Missing cable, manual Build Cable | §5–7 Option 2 (existing, T17 adds match-assisted entry) |
| 5 | Missing cable, single upload | §5–7 Option 3 (T18) |
| 6 | Editing inquiry after calculation | §1.3 (T3) |
| 7 | Revisions + quotation sync | §1.2–1.3 (T3, T4) |
| 8 | Customer PO creation/update | §3 (T9, T10) |
| 9 | TO assignment + approval | §2 (T6–T8); approval unchanged (already correct) |
| 10 | Costing handoff + completion | Unchanged — existing `COSTING_APPROVAL`/Costing-run pipeline, locked decisions #2/#7, not touched by this plan |

Edge cases folded into the tasks above: duplicate revision creation on a race (T3's test uses the same optimistic-lock pattern as `createPortalRevision`'s existing `SELECT ... FOR UPDATE`); reassignment notifying the right people (T8); stale client state on Submit (T11); match scores never fabricated (T14's explicit score-with-evidence requirement); permission boundaries unchanged throughout (no task in this plan adds a new permission code beyond what's listed in §9).

---

## 9. Permissions (no new roles; existing codes extended, not loosened)

- `InquiryLineCableMatch` read/link actions gated by the **existing** `TECHNICAL_OFFICE_ENGINEER`/`TECHNICAL_OFFICE_MANAGER` module filters already in `permissionCatalog.ts` (`BOM`/`ENGINEERING` modules) — no new permission code required; `link` action requires the same approval authority as "Send for approval" today.
- The Uploaded Cables / Matching screen requires `BOM:VIEW` (engineer) — already granted.
- Single-ticket-upload (T18) requires `BOM:CREATE`-equivalent (already granted to engineers) to initiate, and the existing cable-approval permission (manager-only, already excludes `APPROVE` from the engineer filter) to approve — **this is exactly today's existing two-tier gate**, nothing new.
- No change to Import Center's own `IMPORT_BATCH`/`IMPORT_PROFILE` permission codes (those remain admin/manager-scoped as already built in E5; T18 deliberately bypasses that gate per D-B, it does not loosen it for bulk imports).

---

## 10. Dependencies and implementation sequence

```
Phase 1 (independent, parallelizable):
  T1, T2            — VIP Calculate status fix
  T6                — TO notification gaps
  T9                — Customer PO wrong-field fix
  T11               — Submit routing robustness
  T5                — button-label clarity (trivial, anytime)
  T20, T21          — Cable Lines grid bugs (§15, reported directly from the running app; trivial, do first)

Phase 2 (depends on Phase 1 understanding, still independent of each other):
  T3, T4            — revision auto-trigger + snapshot refresh (needs T1 landed first: revision logic must not
                       interact with the now-removed premature QUOTED write)
  T7, T8            — TO assignment unification (independent of Phase 1)
  T10               — PO pre-fill (independent, but logically follows T9's fix)

Phase 3 (new feature, largest, depends on nothing above but benefits from T15's notification pattern):
  T13 (schema)   → T14 (matching backend) → T16 (matching UI), T17 (pre-fill wiring)
                 → T15 (notification) can run in parallel with T14
  T18 (single-ticket upload) — depends on T13's schema and reuses Import Center modules directly; can start
                 once T13 lands.
  T19 — tests, written alongside each of the above, not deferred to the end.
```

No task in Phase 1–2 blocks on Phase 3; Antigravity may run them concurrently across batches.

---

## 11. Test scenarios & acceptance criteria (summary — each task above carries its own in its section)

Acceptance for the whole plan: every `*.test.ts` file already listed as "pinning current behavior" in the research passes (notably `vipCalculateOrchestrator.test.ts`, `v2QuotationPersistence.test.ts`, `v2QuotationService.test.ts`, `inquiryPortalLifecycle.test.ts`, `customCableFlow.test.ts`, `customCableWorkflow.test.ts`, `technicalOfficeVisibilityWhere.test.ts`, `workflowNotificationPlan.test.ts`) must still pass unmodified except where a task explicitly updates its assertions (T1, T3, T4) — and those updates must be reviewed as part of that task's batch, not silently loosened.

## 12. Migration & rollback

All schema changes in this plan (`InquiryLineCableMatch`, `DesignBom.sourceInquiryLineId` or equivalent) are additive-only, applied to DEV (`energya_dev`) after verifying `current_database()`, following the same discipline already proven in the Import Center work (backup-first mentality is less critical on a test DB, but still: snapshot before, verify counts after). No destructive change, no column drop, no rename of an in-use column is in scope. Rollback = drop the new table/column; nothing else references them until T14/T18 land.

## 13. Risks

- **T3 (auto-revision)** risk: accidental revision explosion if the trigger-field list is too broad. Mitigation: the exact field list in §1.3 is deliberately narrow; Antigravity must not widen it without flagging back.
- **T18 (single-ticket upload)** risk: bypassing Import Center's maker-checker (per D-B) for a path that writes into shared `DesignBom` rows could, if buggy, pollute the matching pool for Option 1. Mitigation: T18's promoted rows are tagged with `sourceInquiryLineId`/a distinct batch kind so they're clearly attributable and can be filtered/excluded from the Option-1 candidate pool if the TO-Manager rejects the cable (status transitions to REJECTED, excluded from future match suggestions).
- **T14 (matching)** risk: showing a confidence score that looks more authoritative than it is. Mitigation: the `matchedFields` breakdown is mandatory alongside any score (already specified above) — this is an acceptance criterion, not optional polish.

## 14. Task categorization

**Ready for implementation (no further approval needed):** T1–T21, all of them. Both genuine business questions this plan surfaced (D-A, D-B) were put to the user and answered before publishing this document.

**Requires architectural decision:** none outstanding — all architectural calls above (data model for matching, revision trigger scope, PO sync model, assignment unification approach) are made and documented in-line; Antigravity should follow them as written, and flag back (not silently diverge) if an implementation detail makes a documented choice infeasible.

**Requires business approval:** none outstanding for this batch of requirements.

---

## 15. Addendum — Cable Lines grid bugs (reported directly by the user from the running app, with screenshots)

Confirmed in code, `src/components/inquiry-quotation/CommercialInquiryDetail.tsx` (the "Cables & Requirements" tab of the Inquiry screen):

### 15.1 Checkbox bulk-delete is broken (two non-working delete buttons)

Two separate delete buttons exist for the same multi-select checkbox state (`selectedLineIds`, a `Set`):
- The header toolbar's **"Delete (N)"** button (`CommercialInquiryDetail.tsx:2755-2764`).
- The blue selection-context bar's **"Delete Selected"** button (`CommercialInquiryDetail.tsx:2913-2926`), shown alongside Edit Line / Cutting & Drums / Duplicate / Request TO for the current selection.

Both call the exact same handler, `() => void deleteLine()` with **no argument**. `deleteLine` (`:1557-1568`) is:
```ts
const deleteLine = async (lineId?: string) => {
  const id = lineId || selectedLineId;   // <-- bug: falls back to the SINGULAR selectedLineId,
  if (!jwtToken || !inquiry || !id) return;   //     never reads the selectedLineIds Set the checkboxes fill
  ...
};
```
`selectedLineId` (singular) is a *different* piece of state — the last row clicked/radio-selected — not the checkbox multi-select `Set`. So checking one or more row checkboxes and clicking either delete button silently does nothing (the `if (!id) return` guard swallows it) unless `selectedLineId` happens to coincidentally be set from an unrelated click. This matches exactly what the user reported: checking cables and clicking either delete button has no effect. There is also no bulk-delete API — only `deleteCommercialInquiryLine(token, inquiryId, lineId)` (`src/services/commercialInquiryApiService.ts:532`), one line at a time.

**Fix (T20):**
- Change `deleteLine` (or add a sibling `deleteSelectedLines`) to iterate `selectedLineIds` and call `deleteCommercialInquiryLine` once per id (sequentially, awaiting each — this is a low-volume, interactive action, not a bulk-import path, so a simple loop is correct and simplest), then a single `load()` + `setSelectedLineIds(new Set())` + one summary notify ("3 lines deleted.") at the end, not one per line. Add a confirmation dialog before deleting more than one line (none exists today — add a minimal "Delete N cable lines? This cannot be undone." confirm, consistent with the irreversible-delete pattern used elsewhere in the app).
- **Remove the duplicate button** per the user's explicit instruction ("we want to keep one and remove the other"): **keep** the selection-context bar's **"Delete Selected"** (`:2913-2926`) — it already lives alongside every other bulk action for the current selection (Edit Line, Cutting & Drums, Duplicate, Request TO), which is the more coherent place for it. **Remove** the header toolbar's standalone **"Delete (N)"** button (`:2755-2764`) entirely.
- Add a test (component or integration, following the repo's existing pattern for this component's tests) asserting: selecting 2 checkboxes and clicking "Delete Selected" removes exactly those 2 lines via 2 API calls, clears the selection, and the removed header "Delete (N)" button is no longer rendered anywhere in this tab.

### 15.2 Remove two non-functional/misleading buttons: "Add from Template" and "Import from Excel"

Both are customer-only (`isCustomer && isEditable`) buttons in the same toolbar (`CommercialInquiryDetail.tsx:2675-2701`):
- **"Add from Template"** (`:2677-2683`) — its `onClick` is `() => void addLine()`, the **exact same handler** as the adjacent "Add Cable Line" button (`:2666`). It does not open any template picker; the label is misleading (it just adds a blank line, identically).
- **"Import from Excel"** (`:2684-2699`) — its `onClick` opens a native file picker but the `input.onchange` handler only calls `notify('Excel import is ready. Select lines from template or file.')` (`:2690-2692`) — it never reads, parses, or uploads the selected file. It is a dead stub.

**Fix (T21):** remove both buttons from this toolbar entirely, per the user's explicit instruction. This does not remove any real capability (neither button does anything beyond what "Add Cable Line" already does, or does nothing at all) and reduces confusion. Note for Antigravity: this is unrelated to, and does not replace, the genuinely new "single upload from ticket" capability specified in §5–7 Option 3 (T18) — that is a Technical-Office-side capability for building/matching a *missing/custom* cable from an inquiry line, not a customer-side bulk line-import affordance; do not conflate the two or treat T21's removal as satisfying T18.

### Tasks (added)

- **T20 (Ready).** Fix bulk delete to operate on `selectedLineIds` (not the stale singular `selectedLineId`); add a confirm dialog for multi-line delete; remove the redundant header "Delete (N)" button, keep "Delete Selected" in the selection-context bar. Add the test described above.
- **T21 (Ready).** Remove the "Add from Template" and "Import from Excel" buttons from the Cables & Requirements toolbar (`CommercialInquiryDetail.tsx:2675-2701`). No backend change. Update/remove any existing test that asserts these buttons render.

Both are independent, Phase-1-equivalent (no dependency on T1–T19), and may be implemented in the very first batch.
