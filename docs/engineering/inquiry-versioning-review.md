# Inquiry versioning review

## Phase 1: data and versions (commit fee6b0d)

Reviewed `git diff 0df7c50 fee6b0d` against items 1, 6 and 8 of the plan and decisions A-E. Checks run on the scratch database (eland_scratch):
- `src/server/inquiryVersioning.db.test.ts`: 7/7 pass.
- `src/domain/inquiryVersioning.test.ts`: 12/12 pass.
- `src/server/inquiryPortalStatusCounts.test.ts` and `src/domain/inquiryPortalLifecycle.test.ts` pass.
- `src/server/t3AndT4BatchChecks.test.ts`: 3/4 pass. The one failure is "CableMaster row required", which is environmental.
- `npx tsc --noEmit`: 40 errors, the same as the baseline.

I also ran a throwaway probe against the scratch database. It lives outside the repo and cleaned up after itself. It confirmed findings 8.1 and O2 below.

### Item 1: one inquiry, versions as children: APPROVED

- There is no new table. `inquiryGroupKey` is the parent and each `CommercialInquiry` row is one version.
- The partial unique index `commercial_inquiry_one_working_version_per_group` is added in a new migration, after the empty keys are backfilled. It follows the 20260911220000 pattern.
- `copyInquiryToNewVersion` locks the family rows `FOR UPDATE` inside a transaction. It refuses with `INVALID_STATE`, which the route returns as 409 with a readable message. A P2002 from the index is also mapped to 409.
- Done-when is met. In the DB test, three concurrent requests give one success and two 409s, and exactly one current Draft remains.

### Item 6: the quotation carries the inquiry version number: FIX REQUIRED

The server side is correct. `createV2QuotationDraft` (`src/server/v2QuotationRepository.ts` ~306-334) takes `inquiry.versionNo` and continues the previous version's quotation number when (number, version) is free. Otherwise it allocates a new number, so the unique key holds and issued quotations are never renumbered. The "labelled V4 / V3 as history" part of Done-when is not met yet:

1. **History quotations are labelled "Current".** `QuotationVersionLabel` (`src/components/ui/VersionLabel.tsx` ~33-43) builds its state from `quotation.isCurrent` and `status`. Creating the V4 quotation does not touch the V3 quotation, which keeps `isCurrent = true` and stays not SUPERSEDED until V4 is approved. So opening inquiry V3 shows its issued, unaccepted offer as "V3 · Current" (CommercialInquiryDetail internal offer strip).
   - What would satisfy it: derive the quotation label from the inquiry version it belongs to (an offer on a non-current inquiry row reads "V3 · Superseded", or Approved where accepted). Do not rely on the quotation's own `isCurrent`.
2. **The customer quotations page shows no version.** `src/components/v2/customer/V2CustomerQuotationsPage.tsx` (a file listed in item 6) renders `customerInquiryListRow().commercialState` = "Quotation Q-1 · STATUS" (`src/components/v2/customer/v2CustomerInquiryPresentation.ts` ~155). Every inquiry version now reuses the same quotation number, so the customer cannot tell V3 from V4.
   - What would satisfy it: render the shared version label (`QuotationVersionLabel`, or the inquiry `VersionLabel`) in that cell, from the same domain helper. No new wording.
3. **No test covers the Done-when end to end.** Only the pure `resolveQuotationVersionIdentity` is unit-tested.
   - What would satisfy it: a DB or repository test with inquiry V3 and quotation V3, then copy to V4 and create its quotation. Assert V4 with the same number, and that V3 is still readable and shows as history.

### Item 8: edit in place, or copy to a new version: FIX REQUIRED

Most of the item is in place:
- The automatic revision on edit is gone. `resolveMutableInquiryForEdit` now refuses.
- `/new-version` and `/revisions` both go through `copyInquiryToNewVersion`.
- Calculation no longer sets `isCurrent`.
- The locked line text is exact, and the source row is unchanged after a copy (DB-tested).

Three gaps remain:

1. **An approved version can still be edited through routes that do not use `loadMutableInquiry`.** A VIP version is approved with `status` still `DRAFT` and `portalLifecycle = ACCEPTED`: `acceptPortalInquiry` does not change `status`, and the existing fixtures seed it that way. The probe on scratch confirmed these writes:
   - `addV2InquiryLine` (POST `/api/v2/inquiries/:id/lines`) added a line to an approved version. It did the same on a superseded `isCurrent = false` row. It checks only `status === 'DRAFT'` (`src/server/v2InquiryConfigurationRepository.ts` ~533). The same check is used by `persistV2ConfigurationSnapshot` (~731) and the cutting, drum and costing-run routes.
   - `addInquiryAttachment` (POST `/api/inquiries/:id/attachments`) has no state check. `deleteInquiryAttachment` checks only `status` (`src/server/commercialRepository.ts` ~2636, ~2741). Both succeeded on the approved version.
   - Line attachment upsert and delete have no inquiry state check. `calculateInquiryCost` and `calculateInquiryLineCost` check only `status` (~2273, ~2405).
   - What would satisfy it: one shared guard based on `inquiryEditBlockedReason` (current, Draft, not ACCEPTED) on every inquiry and line write path, returning 409 with the locked line. Add a DB test that tries each write route on an approved version (status DRAFT + ACCEPTED, and SUBMITTED + ACCEPTED) and on a superseded version, and asserts 409 and no change.
2. **The customer revision rules are bypassed when the copy is taken from an older version.** `decideCopyToNewVersion` (`src/domain/inquiryVersioning.ts` ~166-170) returns ok for any `isCurrent === false` source before the PORTAL checks run. A customer can therefore make a new version after the revision window has closed, on a non-VIP inquiry, or after the sales order was sent or the agreement was released. The plan says to keep the customer revision window and reason rules unless asked. The unit test "copies an older version" (PORTAL) currently asserts this bypass.
   - What would satisfy it: in PORTAL mode, apply `portalCanCreateRevision` (VIP, window, released, sales order sent) to the family's current version whatever the source is. Change that test to expect a refusal when the window is closed.
3. **Edit is not hidden on an approved version for the customer.** `CustomerInquiryPrimaryActions` (`src/components/customer/CustomerInquiryDetailChrome.tsx` ~168-179) still renders a disabled Edit button whenever Copy to new version is not offered, for example when the window is closed. The item says "Edit is disabled and hidden" on an approved version.
   - What would satisfy it: do not render Edit (or Save) when the state is APPROVED. The locked line in `InquiryVersionBanner` already says why.

### Further observations (non-blocking)

- **O1, approving a copy taken from an older version supersedes the wrong rows.** `acceptPortalInquiry` (unchanged) uses `supersedesInquiryId`, which is the copy source, to supersede the previous ACCEPTED quotation and to write `supersededBy*` into that version's metadata. Take V3 copied from V1 while V2 is approved: approving V3 rewrites V1's metadata and leaves V2's ACCEPTED quotation not superseded. Use the stored `previousCurrentInquiryId`. Writing into an approved row's metadata also conflicts with "an approved version is never mutated". Please fix this before item 7 exposes copy-from-older in the UI.
- **O2, legacy shared group keys.** Older rows were keyed by `customerReference || inquiryNumber`, so separate inquiries can share a key. In that case:
  - the migration skips the index with only a `RAISE WARNING`, which is easy to miss during deploy;
  - `copyInquiryToNewVersion` sets `isCurrent = false` on every current row of the group (the probe confirmed it un-currents the other inquiry);
  - the guard can return a false 409.

  Run a duplicate-key query on production data before deploy, and list this under OPEN DECISIONS. The change of the group key for new inquiries to `inquiryNumber` was not asked for and should be listed there too.
- **O3, non-Draft current versions are still edited in place.** Cosmetic header edits (notes, contact, owner, `commercialMetadata`) and drum-schedule confirm/auto-optimise still save in place on calculated or submitted versions that are not approved (`allowInPlaceCosmeticOnly`; `loadMutableInquiry`). This disagrees with `canEditInquiryVersionInPlace` and with "only while that version is Draft". Either close it or record it as an open decision. The drum modal's `readOnly` still uses `portalInquiryEditable` (CommercialInquiryDetail ~4299), so it is editable on superseded or submitted rows where the server refuses.
- **O4, quotation numbering outside the V2 draft path.** `reviseV2Quotation`, used by staff Revise and by custom-cable costing, still makes quotation V(n+1) on the same inquiry version. The legacy `createQuotationFromInquiry` ("Generate Quotation" on non-V2 inquiries) hardcodes `versionNo: 1`. Both break "inquiry V3 gives quotation V3". Routing a revise through Copy to new version would create versions as a side effect of costing, so the numbering of a revised quotation needs an owner decision; record it.
- **O5, quotation draft race.** In `createV2QuotationDraft` the number-reuse check runs outside a transaction. Two concurrent creates can hit P2002 and return 500. The previous version's quotation is also not marked superseded when the new version's quotation is created (see 6.1).
- **O6, discard from the staff screen.** The 409 text says "Finish or discard it", but the staff screen offers no Discard (`isCustomer && isDraftRevision`).
- **O7, leftovers.** `const canNewVersion = false` and `void updatedLine` in CommercialInquiryDetail.tsx can go.

## Phase 1 re-review (commit 010de1f)

Reviewed `git diff fee6b0d 010de1f`, and the whole phase `git diff 0df7c50 010de1f`, against items 1, 6 and 8 and against the problems listed in the Phase 1 section above. Checks run on the scratch database (eland_scratch):
- `src/server/inquiryVersioning.db.test.ts`: 9/9 pass. This includes the two new tests: the write lock, and quotation V3 -> V4.
- `src/domain/inquiryVersioning.test.ts`: 15/15 pass.
- `src/domain/inquiryPortalLifecycle.test.ts` 8/8 and `src/server/inquiryPortalStatusCounts.test.ts` 5/5 pass.
- `npx tsc --noEmit`: 40 errors, the same as the baseline.
- Some other DB tests fail on scratch: `t3AndT4BatchChecks` ("CableMaster row required"), `shippingCostMaster.e2e`, `decision5Issue` and `costingLineageDurability` (drum plan validation returns `BLOCKED_ENGINEERING_APPROVAL`, and a `costingRun.create` fixture fails). None of them goes through code this commit changed, so I treat them as environmental. Please confirm with `npm test` on a seeded database before the batch is pushed.
- I ran a throwaway probe (an inline script, no file written, cleaned up after itself). It confirmed finding 8.1 below.

### Item 1: one inquiry, versions as children: APPROVED

Unchanged by the fixes apart from the wording of the 409 message. The concurrency test still passes: three concurrent requests give one success and two 409s, and exactly one Draft remains.

### Item 6: the quotation carries the inquiry version number: APPROVED

All three earlier findings are fixed:
- **6.1 fixed.** `quotationVersionRow` (`src/domain/inquiryVersioning.ts`) builds the quotation's label from the inquiry version the quotation belongs to. `QuotationVersionLabel` takes `inquiry`, and both places that use it pass it. A V3 quotation on the superseded inquiry V3 now reads "V3 · Superseded". The V4 quotation reads "V4 · Current".
- **6.2 fixed.** `V2CustomerQuotationsPage.tsx` renders the shared `QuotationVersionLabel` beside the quotation state. The customer projection keeps `versionNo`, `isCurrent` and `status` on quotations.
- **6.3 fixed.** The DB test seeds inquiry V3 with issued quotation V3, copies it to V4, and resolves V4's quotation identity: same number, version 4, with `supersedesQuotationId` pointing to V3. The V3 quotation keeps its number, its version and its inquiry. The label half of Done-when is covered by the pure test in `inquiryVersioning.test.ts`.
- **O5 is fixed too.** A concurrent second draft for the same version now returns CONFLICT (409 through `handleErr`) instead of 500.

### Item 8: edit in place, or copy to a new version: FIX REQUIRED

Fixed:
- **8.2.** `decideCopyToNewVersion` now applies the PORTAL rules to the family's current version when the source is older. The test now expects a refusal when the window is closed, for a non-VIP customer, and after the sales order was sent.
- **8.3.** `CustomerInquiryPrimaryActions` no longer renders Edit or Save when the version is APPROVED or superseded.
- **8.1, in part.** The shared guard `assertInquiryVersionWritable` (`src/server/inquiryVersionGuard.ts`) is now applied to:
  - the header and line routes, through `loadMutableInquiry`;
  - `addV2InquiryLine` and `persistV2ConfigurationSnapshot`;
  - inquiry documents (upload and delete);
  - line technical-offer files (upsert and delete);
  - legacy drum-schedule confirm;
  - `calculateInquiryCost` and `calculateInquiryLineCost`.

  Each of these returns 409, and the DB test proves it on DRAFT+ACCEPTED, on SUBMITTED+ACCEPTED and on a superseded row.
- **O1.** Approval now supersedes the stored `previousCurrentInquiryId`, not the copy's source.

Still open, so Done-when ("an approved version cannot be edited by any route") is not met:

1. **The V2 cutting, drum-plan and costing-run write routes still check only `status`.** The earlier review named these routes explicitly. They have no version guard and no lifecycle check, so an approved VIP version (status DRAFT, lifecycle ACCEPTED), a SUBMITTED+ACCEPTED version and a superseded row all pass:
   - `persistV2CuttingLengthPlan` (`src/server/v2CuttingLengthRepository.ts` ~237-242). It locks only READY_FOR_COMMERCIAL, QUOTED, CLOSED and CANCELLED. Routes: POST `/:id/lines/:lineId/cutting-plans` and `/cutting-requirements`.
     - The probe confirmed it. On a DRAFT+ACCEPTED V2 inquiry the call passed the lock check and stopped only at SNAPSHOT_REQUIRED. A line with a configuration snapshot would have saved a new cutting plan on the approved version.
   - `assertInquiryEditable` in `src/server/v2DrumPlanRepository.ts` ~237-246. It uses the same status-only list. It is used by `createDraftV2DrumPlan` (~436), `validateV2DrumPlan` (~586) and `confirmV2DrumPlan` (~674). Routes: POST `/drum-plans`, `/drum-plans/:planId/validate` and `/drum-plans/:planId/confirm`.
   - `assertCostingAllowed` in `src/server/v2CostingRunRepository.ts` ~20-28. It allows any DRAFT or UNDER_REVIEW row. It is used by `calculateV2CostingRun` (~102). Route: POST `/:id/lines/:lineId/costing-runs/calculate`.
   - What would satisfy Done-when:
     - call `assertInquiryVersionWritable(inquiry)` in each of these functions, before any write;
     - extend the DB test "no write route changes an approved or earlier version" to call them on the same three rows (DRAFT+ACCEPTED, SUBMITTED+ACCEPTED, superseded) and assert 409 with no new `V2CuttingLengthPlan`, `V2DrumPlan` or costing-run rows.

     For the drum-plan and costing-run calls, the test needs a minimal snapshot or handoff fixture, or the guard has to run before `loadSelectionContext` / `resolveV2Handoff` so that it can be tested without one.
   - **Also check the container study writes.** POST `/api/inquiries/:inquiryId/container-study-workspace/calculate` and `/select`, and POST `/inquiries/:inquiryId/shipment-groups`, also have no version check (`selectInquiryContainerOption` in `src/server/inquiryContainerStudyService.ts` ~520 updates the shipment group's container preference). Either guard them the same way, or, if logistics must still work on an approved version, list that exception under OPEN DECISIONS.

### Non-blocking notes

- **N1. A history quotation always reads "Superseded".** An accepted V3 quotation on a superseded inquiry V3 reads "V3 · Superseded", not "V3 · Approved", because `isCurrent = false` wins in `inquiryVersionState`. This matches the inquiry's own label and meets "labelled V3 as history". If accepted offers should read Approved in history, change it in `quotationVersionRow` only.
- **N2. Approval still writes into the previous version.** `acceptPortalInquiry` still writes `portalLifecycle: ACCEPTED` and `supersededBy*` into the previous version's metadata (`inquiryPortalLifecycleRepository.ts` ~743-756).
  - This was already the behaviour on the base commit.
  - It is still a mutation of a locked row.
  - Since the fix, the row written may be a previous current version that was never accepted, and it is then marked ACCEPTED.

  Record it under OPEN DECISIONS, or write only the `supersededBy*` fields without changing the lifecycle.
- **N3. Workflow costing skips the guard.** `calculateInquiryLineCost` skips the guard when `allowSubmitted` is set (`vipAutoCostService.ts` ~76) or when the line is in the custom-cable costing queue. That is a workflow path, not a user edit route. Add it to the O4 entry (quotation numbering outside the V2 draft path) under OPEN DECISIONS.
- **N4. VIP is read from the source row.** `copyInquiryToNewVersion` passes `vip: canCalculateInquiry(locked)`, read from the source row, while the other gate inputs come from the current version. This is harmless if VIP is per customer. Otherwise read it from the same row as the gate.
- **N5. Earlier notes still open.** O2, O3, O4 and O6 from the first review are unchanged and still belong under OPEN DECISIONS. O7 (leftovers) is done.

## Phase 1 second re-review (aaec821)

Reviewed `git show aaec821` and the whole phase `git diff 0df7c50 aaec821 -- src prisma` against items 1, 6 and 8. Checks run on the scratch database (eland_scratch, 127.0.0.1:5433):
- `src/server/inquiryVersioning.db.test.ts` and `src/domain/inquiryVersioning.test.ts`: 24/24 pass (9 DB, 15 unit).
- `npx tsc --noEmit`: 40 errors, the same as the baseline.
- A throwaway probe (inline `tsx --eval`, no file written, cleaned up its rows) confirmed finding 8.4 below.

### Item 1: one inquiry, versions as children: APPROVED

Not touched by aaec821. The concurrency test still passes.

### Item 6: the quotation carries the inquiry version number: APPROVED

Not touched by aaec821. The V3 -> V4 quotation test still passes.

### Item 8: edit in place, or copy to a new version: FIX REQUIRED (narrow)

Every route the previous review listed is now guarded, and each refusal reaches HTTP 409 through the route's own error handler:

| Route | Guard | Error | Handler -> 409 |
|---|---|---|---|
| POST `/:id/lines/:lineId/cutting-plans`, `/cutting-requirements` | `persistV2CuttingLengthPlan` (`v2CuttingLengthRepository.ts:232`), after load, before any write | INVALID_STATE | `handleErr` (`v2InquiryConfigurationRoutes.ts:134`) |
| POST `/drum-plans` | `createDraftV2DrumPlan` (`v2DrumPlanRepository.ts:433`), `assertInquiryIdWritable` before `loadSelectionContext` | INVALID_STATE | `handleErr` |
| POST `/drum-plans/:planId/validate`, `/confirm` | `v2DrumPlanRepository.ts:588`, `:677`, before the plan lookup and `assertInquiryEditable` | INVALID_STATE | `handleErr` |
| POST `/costing-runs/calculate` | `calculateV2CostingRun` (`v2CostingRunRepository.ts:102`), before `resolveV2Handoff` | INVALID_STATE | `handleErr` |
| POST `/inquiries/:inquiryId/container-study-workspace/calculate`, `/select` | `inquiryContainerStudyService.ts:386`, `:527` (`domainError: true`) | DomainError CONFLICT | `sendDomainError` (`containerStudyRoutes.ts:60`) |
| POST `/shipment-groups`, `/inquiries/:inquiryId/shipment-groups`, V2 `/:id/shipment-groups` | `createShipmentGroup` (`containerStudyRepository.ts:229`) | DomainError CONFLICT | `sendDomainError`; `handleErr` (`:160`) for the V2 route |
| POST `/container-studies`, `/inquiries/:inquiryId/container-studies`, V2 `/:id/container-studies` | `createContainerStudy` (`containerStudyRepository.ts:586`) | DomainError CONFLICT | as above |
| PATCH shipment group (id-keyed) | `updateShipmentGroup` (`containerStudyRepository.ts:343`), added beyond the list | DomainError CONFLICT | `sendDomainError` |

`mapErrorToHttp` (`httpErrorMapper.ts:106`) also maps both codes to 409, which is what the DB test asserts. The extra lookup in `assertInquiryIdWritable` keeps the ownership check (`assertCanAccessInquiryOwnership` throws a DomainError UNAUTHORIZED, so the container routes still answer 401 and not 500). `inquiryNumber` is unique, so the id-or-number lookup finds the same row as the later loader. Callers inside workflows (`vipCalculateService.ts:524`, `standardWorkflowOrchestrator.ts:396`) now hit the guard too; both run on a current, unapproved version, so nothing legitimate is blocked.

The test "no write route changes an approved or earlier version" now calls all nine new writes on the three locked rows (DRAFT+ACCEPTED, SUBMITTED+ACCEPTED, superseded). It asserts 409, that the message is the version lock's own reason (so another 409 rule cannot make it pass), and that no cutting plan, drum plan, costing calculation, shipment group or container study row exists afterwards. That is a sound test of these routes. Two limits: it checks `mapErrorToHttp`, not the routers' own handlers (I checked those by reading, table above), and its superseded row is also ACCEPTED, so it does not cover a superseded row that was never approved. The guard treats `isCurrent = false` as locked regardless, so this is not a gap in the code.

Copy, change log and "no version as a side effect" are unchanged and still hold (`approvedFamily.length === 1`).

Still open, found by looking for other write routes on an inquiry version:

4. **V2 engineering status transition writes to approved and earlier versions.** POST `/api/v2/inquiries/:id/engineering-status` -> `transitionV2InquiryEngineeringStatus` (`src/server/v2InquiryConfigurationRepository.ts:1051-1062`) checks only `assertV2StatusTransition(inquiry.status, toStatus)`, then updates `status` and `commercialMetadata` (`:1113`). The probe confirmed:
   - SUBMITTED+ACCEPTED (approved) -> ENGINEERING_REVIEW: succeeded, status changed.
   - Superseded SUBMITTED V1 (after a staff copy to V2) -> ENGINEERING_REVIEW: succeeded, status changed on the earlier version.

   The superseded case is the realistic one: staff may copy a submitted version, and the old row can then keep moving through engineering review towards READY_FOR_COMMERCIAL.
   - What would satisfy it: refuse with the shared guard when the row is superseded or cancelled, and on an approved row allow only the closing transition (QUOTED -> CLOSED), if the owner wants closing to stay possible. Add the route to the DB test's write list.
5. **System TDS attach adds line attachments to locked versions.** POST `/api/custom-cable-requests/inquiry/:inquiryId/attach-tds` -> `attachMissingLineTds` (`src/server/lineTdsAttachment.ts:10-52`, create at `:36`) adds a TECHNICAL_OFFER attachment to every line that has none, with no version check. The manual line-attachment route is guarded, so this is the same write by another route.
   - What would satisfy it: in `attachMissingLineTds`, return `[]` (attach nothing) when `inquiryWriteLockedReason` is set for the inquiry. The background and readiness callers then keep working, and the explicit route changes nothing. Add it to the DB test.

### Container study routes keyed by study or group id

I agree that leaving validate/confirm of shipment groups and validate/confirm/supersede/calculate of container studies unguarded is acceptable as an open decision for Phase 1:
- None of them writes to `CommercialInquiry` or `CommercialInquiryLine` (I searched `containerStudyRepository.ts`, `inquiryContainerStudyService.ts` and `containerStudy*.ts` for inquiry or line writes; there are none). They change logistics records only.
- No new group or study can now be created on a locked version, so they can only act on records made while the version was a Draft.
- Costing on a locked version is blocked, so a study change cannot flow into a new costing run there.

Record under OPEN DECISIONS that a confirmed study on an approved or earlier version can still be recalculated, confirmed or superseded. Note one side effect: `supersedeShipmentGroup` (`containerStudyRepository.ts:527-567`) marks the old group SUPERSEDED, then calls `createShipmentGroup`. On a locked version that call now returns 409 and the catch block restores the old status. The result is correct, but it is two writes, not a transaction. Prefer to check the version before the first update.

### Non-blocking notes (add to OPEN DECISIONS)

- **N6. Cancel on an earlier or approved version.** `cancelInquiry` (`commercialRepository.ts:1199-1239`, POST `/api/inquiries/:id/cancel`) cancels any non-cancelled row and its EPC sales orders. The probe cancelled a superseded V1, which turns its label from "Superseded" into "Cancelled". Cancelling an approved inquiry is a business action, so this is a decision, not a bug. Decide whether an earlier version may be cancelled at all.
- **N7. Submit has no version guard.** `submitV2Inquiry` (`v2InquiryConfigurationRepository.ts:883-890`) and legacy `submitInquiry` (`commercialRepository.ts:727-760`) check only `status`. On a DRAFT+ACCEPTED V2 row the probe got past the status check and stopped only at CONFIGURATION_REQUIRED. In practice `assertStandardSubmitAllowed` refuses VIP rows, which are the only rows that are approved while still DRAFT, so I found no real path. Adding the shared guard costs one line.
- **N8. Quotation draft and pricing on an earlier version.** `createV2QuotationDraft` and `persistV2QuotationPricing` (`v2QuotationRepository.ts:312`, `:499`) do not check `isCurrent`. A superseded row that reaches READY_FOR_COMMERCIAL (see 8.4) could take a new quotation draft. Fold this into the O4 decision on quotation numbering outside the V2 draft path.
- N1-N5 from the previous section are unchanged.

## Phase 1 third re-review (ab5c17f)

Reviewed `git show ab5c17f` against the two fixes asked for in the second re-review (8.4, 8.5) and the note on `supersedeShipmentGroup`. Checks run on the scratch database (eland_scratch, 127.0.0.1:5433):
- `src/server/inquiryVersioning.db.test.ts` and `src/domain/inquiryVersioning.test.ts`: 24/24 pass (9 DB, 15 unit).
- `npx tsc --noEmit`: 40 errors, the same as the baseline; none in the four files the commit touches.
- Each fix removed in turn (source restored with `git checkout --` afterwards): the DB test fails both times (details below).
- A throwaway probe (script in /tmp, deleted; it removed its own rows, 0 left) checked the cases the DB test does not cover.

### Item 1: one inquiry, versions as children: APPROVED

Not touched by ab5c17f. The concurrency test still passes.

### Item 6: the quotation carries the inquiry version number: APPROVED

Not touched by ab5c17f. The V3 -> V4 quotation test still passes.

### Item 8: edit in place, or copy to a new version: APPROVED

**8.4 engineering status: fixed.** `transitionV2InquiryEngineeringStatus` (`v2InquiryConfigurationRepository.ts:1063-1066`) now runs the shared guard after the scoped load and before `assertV2StatusTransition`. Only one case skips the guard: `toStatus === 'CLOSED'` on a current, Approved row. `ALLOWED_TRANSITIONS` (`v2InquiryWorkflow.ts:13-20`) allows CLOSED only from QUOTED, so the exception is exactly QUOTED -> CLOSED, as asked. The refusal is INVALID_STATE, which `handleErr` (`v2InquiryConfigurationRoutes.ts:131-140`) answers with 409 for the route at `:273`. Probe results:

| Row | Transition | Result |
|---|---|---|
| Current, Approved, QUOTED | -> CLOSED | allowed; afterwards status CLOSED, portalLifecycle still ACCEPTED, so the row stays Approved and locked |
| Current, Approved, QUOTED | -> CANCELLED | 409, locked line |
| Superseded (Approved), QUOTED | -> CLOSED | 409, "V1 is an earlier version and is read-only" |
| Current, not approved, QUOTED | -> CLOSED | allowed (unchanged behaviour) |
| Current, not approved, ENGINEERING_REVIEW | -> ENGINEERING_BLOCKED | allowed (the normal path is not blocked) |

The DB test adds the route to its write list, so all three locked rows are covered, with the message check and `status did not move`. Without the guard the test fails on the first row: "Illegal V2 inquiry status transition DRAFT -> ENGINEERING_REVIEW" instead of the locked line. The test checks that the guard runs before the transition rule, not only that a 409 comes back.

**8.5 system TDS attach: fixed.** `attachMissingLineTds` (`lineTdsAttachment.ts:19-24`) reads the version and returns `[]` when `inquiryWriteLockedReason` is set, before the line query. This was the requested shape: the explicit route `/inquiry/:inquiryId/attach-tds` (`customCableRequestRoutes.ts:123`) changes nothing, and the readiness and line callers (`commercialRoutes.ts:439`, `:480`; `v2QuotationRepository.ts:696`, `:1064`) carry on as before. No legitimate path is lost: an inquiry only becomes Approved when its quotation is accepted (`v2QuotationRepository.ts:1800`, `inquiryPortalLifecycleRepository.ts:760`), which is after quotation approve and issue.

The lookup is `findUnique({ id })`. A caller that passes an inquiry number gets no row, so it skips the guard. The line query then filters on the same value as `inquiryId` and finds no lines, so nothing is attached. This was already the behaviour before the commit, so it is not a gap.

About the test: its material number `IVT-TDS-MAT` has no Cable Master TDS. Without the guard, the attach would still create nothing and return `[]`. Only the line-read counter detects a missing guard. I removed the guard and the test failed at "the system TDS attach stops at the version lock" (expected 0, actual 1), so the counter works (the Prisma delegate patch takes effect). The test checks where the guard sits, not that an attachment is held back. That is enough here, because the counter shows the attach never reaches the line query.

**supersedeShipmentGroup: fixed.** `assertInquiryVersionWritableDomain(existing.inquiry)` now runs at `containerStudyRepository.ts:524`, after the ownership check and before the first `update` (`:528`). The include loads the full inquiry row, so the guard has every field it reads. Probe: I created a group on a Draft, marked the inquiry Approved and called supersede. The result was CONFLICT with the locked line, 0 `containerShipmentGroup.update` calls, the group's status unchanged and still one group. The DB test has no case for it (non-blocking, see below).

Done-when check for item 8:
- No route edits an approved version, and refusals carry the locked line. Every write route found in the three reviews is guarded, with the open decisions below.
- Copy produces V(n+1) and leaves the original unchanged. Unchanged since 010de1f, and the tests pass.
- No route creates a version as a side effect. `approvedFamily.length === 1` still holds after 19 refused writes and the TDS attach.
- The original's change log reads correctly. Not touched by this commit.

### Non-blocking notes

- **N9. Tests for the two probe-only cases.** Add a DB test for the QUOTED -> CLOSED exception (allowed on the current Approved row, refused on a superseded one) and one for `supersedeShipmentGroup` on a locked version (409, no update). Both pass in the probe today. Without tests, a later edit to the guard condition or the order of the supersede steps would go unnoticed.
- N1-N8 and the study-keyed container routes stay as recorded under OPEN DECISIONS. I found nothing in ab5c17f that changes them.

## Phase 2 review (first pass)

Range reviewed: `e2d4988..ec9a76a` (one commit, "Phase 2: registers open on the table, one row per inquiry, version header and navigation"), branch `feature/inquiry-versioning`.

Checks run:
- `npx tsx --test` on inquiryVersioning (16 pass), customerListKpi (13), customerListMemory (2), customerInquiryListPresentation (10), customerInquiryDetailPresentation (14), inquiryWorkspaceTabs (8), inquiryHeaderNav (3). All pass, no failures.
- `bash /tmp/tscheck.sh`: total 40, no per-file diff against the baseline.
- `npx vite build --outDir /tmp/vite-review`: builds (only the existing chunk-size warning). `dist/` untouched, worktree clean.
- Server read for the leak check: `GET /api/inquiries/:id/versions` goes through `projectInquiryListForActor`, so customers lose `materialCost` and the other costing line fields and get filtered `commercialMetadata`. `parseListQuery` defaults to `isCurrent=true` when `includeVersions` is absent, and the list, the bucket path (`listInquiryPage`) and the KPI rows (`listInquiryKpiRows`) share `inquiryListWhere`. So with `includeVersions` removed, the customer register and its KPI cards both count current versions only.

### Verdicts

| Item | Verdict |
|---|---|
| 2. Registers open on the table | APPROVED |
| 3. Number is the primary link, Back restores filters and page | FIX REQUIRED (F1) |
| 4. Version stated in the header, tab and offer; superseded banner | APPROVED (notes N-P2-4, N-P2-5) |
| 5. One row per inquiry, lazy nested versions, KPIs count inquiries | FIX REQUIRED (F2) |
| 7. Version control, Activity and tab shortcuts in the header; versions for every role | APPROVED (notes N-P2-1, N-P2-2, N-P2-6) |

**Item 2: APPROVED.** `CustomerInquiryList.tsx:118` now starts on `'table'` and does not persist the choice. The staff `CommercialInquiryList` is table-only. The V2 customer pages are tables or link lists with no card/table toggle. `SalesQuotations` hosts the staff register and stores no layout.

**Item 3: FIX REQUIRED.** In the staff register the number button opens the detail in place. `InquiryQuotationWorkspace` keeps the list mounted under `hidden`, so filters, page and expanded rows survive Back. I checked the reconciliation: going from `list` to `<>{list}<Detail/></>` keeps the same `div` fiber at index 0, so the list's state is kept. In the customer Inquiries table the number now opens the inquiry. `customerListMemory` plus `navigationType === 'POP'` or `state.restoreList` restores filters and page on the in-app Back and on the browser back button. All are `<button>`s, so they are keyboard reachable.
- **F1.** `src/components/customer/CustomerInquiryList.tsx:908-913`. In the customer **Quotations** register, Quotation No. and Inquiry No. are plain text in the table, and in card view (`:845`) the quotation number is a `<span>`. The only way in is the eye icon in Actions. This fails "one click on any number opens that inquiry" for the Quotations register. Make the quotation number (and the inquiry number) a `<button>` that calls `openInquiry(row.inquiryId, 'quotation')`, styled and focus-ringed like the Inquiries table at `:769-779`. The table and the card view both need this.

**Item 4: APPROVED.** The staff header (`CommercialInquiryDetail.tsx:2401`) and the customer hero (`CustomerInquiryDetailChrome.tsx:77`) both carry the version label. `InquiryTabVersionStrip` (rendered unconditionally under the tab strip at `CommercialInquiryDetail.tsx:2843`) names the inquiry number and version on every tab, with "Documents and offer for ..." on documents, quotation, technical offer and contract. It adds "Read-only earlier version" on a superseded one. `InquiryVersionBanner` (Phase 1, still rendered at `:2704`) names the current version with a button that opens it.

**Item 5: FIX REQUIRED.** The server returns one row per inquiry and KPIs count current versions (above). The staff expander is shown only when `versionNo > 1`. `InquiryVersionRows` fetches `/versions` only when a row is expanded and lists `earlierInquiryVersions` newest first with number, state and date. A six-version family gives five nested rows (unit-tested). Expanding changes no KPI. The register number opens the current version.
- **F2.** `src/components/inquiry-quotation/InquiryVersionRows.tsx:13` together with `src/server/commercialRoutes.ts:325` and `listInquiryVersions` (`src/server/commercialRepository.ts:1271`). The nested row's Value is `commercialProductsTotal ?? inquiryEstimatedValue(version)`. The versions endpoint never attaches `commercialProductsTotal`, and for customers `projectInquiryForActor` strips `materialCost`, so `inquiryEstimatedValue` is null. Every nested row a **customer** sees therefore shows Value "—", which fails "each with number, state, date and value". Fix: attach a customer-safe value per version on the server. For example, run `attachInquiryCommercialPricing` for each version in the `/versions` route (or return the issued offer total of that version's quotation). The client must then apply the same `inquiryCommercialFiguresPending` gate as the customer detail footer (`CommercialInquiryDetail.tsx:2147`, `:4009`), so a figure the detail hides is not shown in the register. Add a unit test for `inquiryVersionValueLabel`. This also fixes the customer's Compare box on the Versions tab (`InquiryVersionsPanel.tsx:41`), which today shows "—" for both sides because it reads `materialCost` too.

**Item 7: APPROVED.** `InquiryHeaderNav` sits beside Copy in both headers. For staff it renders right after "Copy to new version" (`CommercialInquiryDetail.tsx:2626`). For customers it renders under `CustomerInquiryPrimaryActions`, which holds Copy (`:2377`). It lists versions newest first with state, date and owner (owner hidden for customers), and Open/Compare are disabled on the shown version. "All versions" leads to the tab, and Activity, Documents, Container study and Commercial offer call the same `setTab` and scroll to `#inquiry-workspace`, so no new screen is added. `resolveInquiryWorkspaceTabs` now adds `history` (label "Versions") for the customer and for every internal role, and the customer presentation tabs show it. Open uses `setInquiryId`, and an older version comes up read-only through `canEditInPlace`. Copy from an older version, and the 409 while a Draft exists, keep the Phase 1 paths unchanged. The Versions tab is the old History tab moved into `InquiryVersionsPanel`. Removing the `useMemo` from the detail does not break hook order (it was unconditional and the panel owns it now).

### FIX REQUIRED (full list)

1. **F1** `src/components/customer/CustomerInquiryList.tsx:908-913` (and `:845` in card view): make the numbers in the customer Quotations register a keyboard-focusable button that opens the inquiry on its quotation tab.
2. **F2** `src/components/inquiry-quotation/InquiryVersionRows.tsx:13`, `src/server/commercialRoutes.ts:325`: give the nested version rows a customer-safe value (server-attached commercial total, gated like the detail footer), with a unit test.

### Non-blocking notes

- **N-P2-1. Versions popup semantics.** `InquiryHeaderNav.tsx:67` sets `aria-haspopup="true"`, which announces a menu, but the popup is a plain list of buttons with no `role="menu"`. Use `aria-haspopup="dialog"` (or drop it) plus `aria-controls`. Focus does not move into the popup on open, and Escape does not return focus to the trigger. The shortcut buttons use `aria-pressed`, though they navigate rather than toggle; `aria-current="page"` fits better.
- **N-P2-2. Owner names reach the customer's browser.** The UI hides owners from customers (`showOwner={!isCustomer}`, `InquiryVersionsPanel` `!isCustomer`). But `projectInquiryForActor` does not strip `createdBy`/`modifiedBy` from inquiry rows, so staff names are still in the `/versions` and detail JSON a customer receives. This predates Phase 2, but Phase 2 is the first change to render this panel for customers. Strip both fields in `projectInquiryForActor` for customers.
- **N-P2-3. Customer expander on single-version rows.** `CustomerInquiryList.tsx:763` renders the expander on every row with the label "Show earlier versions of ...", even when there are none (V1). There it only opens the summary panel. Label it by what it opens ("Show details"), or render it only when `inquiryHasEarlierVersions`, as the staff register does.
- **N-P2-4. Cancelled older versions.** `InquiryVersionBanner` names the current version only when the state is `SUPERSEDED`. An older version that is `CANCELED` (`isCurrent === false`) shows no banner and no link to the current version, and the strip does not call it read-only. Key the banner on `isCurrent === false` as well.
- **N-P2-5. Compare rule differs between the two places.** The header menu disables Compare on a cancelled version (`inquiryHeaderNav.ts`), but `InquiryVersionsPanel` offers it. Use `inquiryVersionMenuEntries` in both.
- **N-P2-6. Every internal role now sees material cost on the Versions tab.** Est. Value and the price diff are the sum of `line.materialCost`. Internal users already see line values on the Lines tab, so this is not new exposure. Still, it is now on a tab that was limited to `salesQuotations` users. Confirm this is intended for roles without costing permission, or gate the value on `canViewCosting`.
- **N-P2-7. Searching an older inquiry number finds nothing.** Each version keeps its own inquiry number, and the customer register dropped `includeVersions`. A customer who searches the number on an older offer PDF now gets an empty list. Consider matching `q` against the whole group (any version's number) while still returning the current row.
- **N-P2-8. Customer Back pushes history.** `App.tsx` Back does `navigate(lastCustomerListPath(), { state: { restoreList: true } })`, a PUSH, so the browser back button after it returns to the detail. `lastCustomerListPath` is module state, so a detail opened by deep link can return to a register with stale filters. A restored `page` beyond the new `pageCount` shows an empty page. Consider `navigate(-1)` when the detail was entered from the list, and clamping `page` once `total` loads.
- **N-P2-9. Opening a version inside the customer detail does not change the URL.** `setInquiryId` swaps the version in place, so a reload or a shared link reopens the version from the route. This is consistent with the Phase 1 banner link; consider `navigate(customerInquiryDetailPath(id), { replace: true })` for customers.
- **N-P2-10. Staff register while hidden.** The hidden list keeps fetching on every `refreshKey` bump (each save in the detail), and it also mounts on a deep link straight into a detail. This is harmless, but it doubles list and KPI calls while an inquiry is being edited. Hiding the "Inquiry No." column also hides the expander.
- **N-P2-11. Tests.** The new logic has unit tests (nesting, memory restore, header links and menu, tabs for every role). There is no test for `inquiryVersionValueLabel` (see F2), and none for the `CustomerInquiryList` restore wiring (`shouldRestore` plus the `useState` initialisers).

## Phase 2 review (second pass)

Range reviewed: the fix commit `d1904ee` ("Phase 2: fixes from review", diff `ec9a76a..d1904ee`), and the whole Phase 2 range `e2d4988..d1904ee` re-checked against items 2, 3, 4, 5 and 7.

Checks run:
- `npx tsx --test` on inquiryVersionPresentation (3 pass), inquiryVersionValue (3), inquiryHeaderNav (3), inquiryWorkspaceTabs (8), customerListMemory (2), customerInquiryDetailPresentation (14), customerInquiryListPresentation (10), customerListKpi (13), inquiryVersioning (16). All pass, no failures. The two new test files are registered in `scripts/registered-tests.txt`.
- `bash /tmp/tscheck.sh`: total 40.
- `npx vite build --outDir /tmp/vite-review`: builds (only the existing chunk-size warning). `dist/` untouched, worktree clean before this note was added.
- Server read: `GET /api/inquiries/:id/versions` (`commercialRoutes.ts:320-335`) now runs `attachInquiryCommercialPricing` on each version and then `projectInquiryListForActor`. This is the same order the detail route uses (`getInquiryById` attaches pricing, the route then projects), so the customer sees for each version exactly the figure the detail footer would show for that version. Nothing new leaks: the attach spreads the original line fields and adds only `commercialPricingState`, `commercialUnitPrice`, `commercialLineTotal` on lines and `commercialProductsTotal`, `commercialValueState` on the inquiry. `projectInquiryForActor` still deletes `materialCost`, `materialCostCurrency`, `unitCost`, `totalCost`, `margin`, `marginPercent`, the costing ids and `internalComments` from every line and filters `commercialMetadata`; `listInquiryVersions` includes no `quotations`, so there is nothing else to strip. Copying to a new version (`inquiryPortalLifecycleRepository.ts:472`) does not touch the older version's quotation or offer `isCurrent`, so each older version still finds its own offer and shows its own total.
- Performance: two indexed `findFirst` queries per version (current quotation with lines and snapshots, current offer with product lines), run in parallel. For a six-version family that is twelve small queries on detail load and on each expand. That is reasonable for this page; see N-P2-13 for an easy batch if families grow.

### Verdicts

| Item | Verdict |
|---|---|
| 2. Registers open on the table | APPROVED |
| 3. Number is the primary link, Back restores filters and page | FIX REQUIRED (F1b) |
| 4. Version stated in the header, tab and offer; superseded banner | APPROVED |
| 5. One row per inquiry, lazy nested versions, KPIs count inquiries | APPROVED (F2 fixed) |
| 7. Version control, Activity and tab shortcuts in the header; versions for every role | FIX REQUIRED (F3) |

**Item 2: APPROVED.** Unchanged by `d1904ee`. The customer register still starts on `'table'` (`CustomerInquiryList.tsx:118`) without persisting the choice; the staff register is table-only.

**Item 3: FIX REQUIRED (one line left).** F1 is fixed in the Quotations **table**: Quotation No. (`CustomerInquiryList.tsx:921-928`) and Inquiry No. (`:932-940`) are now `<button type="button">`s with the same focus ring as the Inquiries table, calling `openInquiry(row.inquiryId, 'quotation')` and `openInquiry(row.inquiryId)`. Both go through `openInquiry`, which writes `rememberCustomerList` first, so Back restores filters and page on `/customer/quotations` the same way as on Inquiries. The card view's quotation number (`:849-856`) is now a button too. The new page clamp (`:209-211`) sends a remembered page that is past the end to the last page, which closes the empty-page part of N-P2-8.
- **F1b.** `src/components/customer/CustomerInquiryList.tsx:863`. In the Quotations **card view** the inquiry number is still plain text (`<p ...>Ref: {row.inquiryNumber}</p>`). The first pass asked for both numbers in both views, and the Done-when says "any number". Wrap the number in the same button as the table (`onClick={() => openInquiry(row.inquiryId)}`, `title={`Open ${row.inquiryNumber}`}`, focus-visible outline), keeping the "Ref:" text outside the button.

**Item 4: APPROVED.** N-P2-4 is addressed: `buildInquiryVersionView` now sets `isSuperseded` when `inquiry.isCurrent === false` (`inquiryVersionPresentation.ts:63`), so a cancelled earlier version gets the banner with the link to the current version, the "Read-only earlier version" strip (`CommercialInquiryDetail.tsx:2843`), the hidden Edit (`:2350`) and the read-only lines (`:4224`). New tests cover superseded, cancelled-earlier and current. See N-P2-12 for one wording case.

**Item 5: APPROVED.** F2 is fixed. The server attaches each version's own commercial total (above). `inquiryVersionValue` (`inquiryVersionValue.ts:10-24`) returns null whenever `inquiryCommercialFiguresPending` is true, using the same three inputs as the detail footer (`CommercialInquiryDetail.tsx:2147-2151`), so a figure the detail hides never shows in a nested row. For a customer `materialCost` is stripped, so the fallback is null and the value is the offer total or "—". `InquiryVersionRows` and `InquiryVersionsPanel` both use it, so the customer's Compare box now shows real values. Unit tests cover priced, recalculation-pending and unpriced. The register is still one row per inquiry; expanding a six-version row lists five nested rows newest first with number, state, date and value; the KPI query is untouched. N-P2-3 is addressed: on a V1 row the expander now reads "Show details of ..." (`InquiryVersionRows.tsx:28-36`, `CustomerInquiryList.tsx:769`), and the nested table renders only when there are earlier versions.

**Item 7: FIX REQUIRED.** Reachability is unchanged and still meets the Done-when (Version control beside Copy, newest first with state/date/owner, Open/Compare; Activity, Documents, Container study and Commercial offer in the header; the Versions tab for the customer and every internal role). N-P2-1 is mostly addressed (`aria-haspopup="dialog"`, `aria-controls`, `role="dialog"` with a label, Escape returns focus to the trigger, `aria-current="page"` on the shortcuts). N-P2-5 is addressed in behaviour: the panel hides Compare on a cancelled version (`InquiryVersionsPanel.tsx:82`), matching the header menu.
- **F3.** `src/components/inquiry-quotation/inquiryVersionValue.ts:20`, used by the Compare box at `src/components/inquiry-quotation/InquiryVersionsPanel.tsx:38-40`. For **staff** the value is `commercialProductsTotal ?? inquiryEstimatedValue(version)`, so one version can show its selling total (offer) and another its summed `materialCost` (cost). Before `d1904ee` the Compare box read material cost on both sides; it now subtracts a cost from a price whenever one side has an offer and the other does not (the usual case: earlier Approved version against the current Draft), and shows that as "Difference (B − A)" in red or green under "Compare versions (price diff)". The Value column in the nested rows and on the Versions tab mixes the two in the same way without saying which is which. Fix: make `inquiryVersionValue` return the kind as well, for example `{ amount, kind: 'offer' | 'estimatedCost' }`; label the cost "Est. cost" wherever it is shown; and in the Compare box compute `diff` only when both sides are the same kind (otherwise show "—" for the difference). Dropping the `inquiryEstimatedValue` fallback, so every role sees the offer total only, is an acceptable simpler fix and also settles N-P2-6. Add a test with one priced and one unpriced staff version.

### FIX REQUIRED (full list)

1. **F1b** `src/components/customer/CustomerInquiryList.tsx:863`: make the inquiry number in the Quotations card view a focusable button that opens the inquiry (`openInquiry(row.inquiryId)`).
2. **F3** `src/components/inquiry-quotation/inquiryVersionValue.ts:20` and `InquiryVersionsPanel.tsx:38-40`: do not mix the offer total and the material-cost estimate in one Value column or in the price diff; label the kind, and compute the difference only between values of the same kind (or drop the cost fallback). Add a test.

### Non-blocking notes

- **N-P2-12. Discarded later draft reads "earlier version".** A discarded Draft is `isCurrent: false`, `CANCELLED` and has a higher version number than the restored current one (`inquiryPortalLifecycleRepository.ts:562-578`). With the new `isCurrent === false` rule its banner says "This is an earlier version and is read-only. The current version is V(n-1)." It is read-only and the link is right, but "earlier" is wrong. Consider "This version is no longer current" when `versionNo` is above the current one.
- **N-P2-13. Batch the per-version pricing.** `commercialRoutes.ts:327-328` makes two queries per version. If families grow, load the current quotations and offers once with `inquiryId: { in: ids }` and price each version from those maps. A pricing error now fails the whole `/versions` call (the detail falls back to the shown version only, the nested rows show the error); a per-version `catch` that leaves that version unpriced would be more forgiving.
- **N-P2-14. Compare rule duplicated.** N-P2-5 is fixed by repeating the rule (`inquiryVersionState(version) !== 'CANCELED'`) in the panel rather than using `inquiryVersionMenuEntries`. Same behaviour today; using the shared helper would keep the two in step. The A/B selects still list cancelled versions; acceptable as an open decision.
- **N-P2-15. Popup focus.** Focus still does not move into the Version control popup on open (rest of N-P2-1). `aria-controls` points at an id that exists only while open; harmless. Acceptable as is.
- **N-P2-16. Page clamp flash.** The clamp runs after the out-of-range page has loaded, so the empty state shows for one fetch before the last page loads. Cosmetic.
- **Open decisions carried over, acceptable as open:** N-P2-2 (strip `createdBy`/`modifiedBy` for customers; still not stripped in `projectInquiryForActor`, UI hides them), N-P2-6 (material cost on the Versions tab for every internal role; settled if F3 drops the fallback), N-P2-7 (search by an older version's number), N-P2-8 (Back still PUSHes; only the page clamp was done), N-P2-9 (URL not updated on in-detail version switch), N-P2-10 (hidden staff list refetches), N-P2-11 (no test for the `CustomerInquiryList` restore wiring).

## Phase 2 review (third pass)

Range reviewed: the fix commit `1b2252c` ("Phase 2: second review fixes", diff `d1904ee..1b2252c`), and items 2, 3, 4, 5 and 7 taken together with the first and second passes.

Checks run:
- `npx tsx --test` on inquiryVersionValue (4 pass, one new), inquiryVersionPresentation (3), inquiryHeaderNav (3): 10 pass, 0 fail. inquiryWorkspaceTabs, inquiryVersioning and the related customer suites re-run as well: 37 pass, 0 fail. All three files are still registered in `scripts/registered-tests.txt` (`:368-370`).
- `bash /tmp/tscheck.sh`: total 40.
- `npx vite build --outDir /tmp/vite-review`: builds (only the existing chunk-size warning). `dist/` untouched, worktree clean before this note was added.

### Verdicts

| Item | Verdict |
|---|---|
| 2. Registers open on the table | APPROVED |
| 3. Number is the primary link, Back restores filters and page | APPROVED (F1b fixed) |
| 4. Version stated in the header, tab and offer; superseded banner | APPROVED |
| 5. One row per inquiry, lazy nested versions, KPIs count inquiries | APPROVED |
| 7. Version control, Activity and tab shortcuts in the header; versions for every role | APPROVED (F3 fixed) |

**Item 2: APPROVED.** Not touched by `1b2252c`.

**Item 3: APPROVED.** F1b is fixed. In the Quotations card view the inquiry number is now a `<button type="button">` (`CustomerInquiryList.tsx:863-873`) with the same focus ring as the table, `title="Open <number>"`, calling `openInquiry(row.inquiryId)`; "Ref:" stays outside the button. `openInquiry` (`:256-259`) writes `rememberCustomerList` first, so Back restores filters and page as for the other numbers. The card itself has no click handler, so there is no nested interactive element or double navigation. Every number in both customer registers, table and card view, is now a focusable button that opens the inquiry.

**Item 4: APPROVED.** N-P2-12 is addressed in the banner: when the shown version's number is above the current one, it reads "This version was discarded and is read-only." (`InquiryVersionBanner.tsx:29-31`), with the same link to the current version. See N-P2-17 for the strip.

**Item 5: APPROVED.** Unchanged in substance from the second pass. With the cost fallback gone, the nested rows' Value (`InquiryVersionRows.tsx:105`) is the version's offer total, gated by `inquiryCommercialFiguresPending`, or "—", for staff and customers alike. N-P2-13 is addressed in part: `commercialRoutes.ts:329-331` catches a pricing error per version and returns that version unpriced, so one bad version no longer fails `/versions`; the unpriced row still goes through `projectInquiryListForActor`, so nothing extra reaches a customer, and with no `commercialPricingState` on its lines the value is "—". The per-version queries are not batched; acceptable.

**Item 7: APPROVED.** F3 is fixed by the simpler of the two accepted fixes: `inquiryVersionValue` (`inquiryVersionValue.ts:11-25`) returns only `commercialProductsTotal` and no longer falls back to `inquiryEstimatedValue`. Both sides of the Compare box (`InquiryVersionsPanel.tsx:38-40`) are therefore selling totals, and the difference is computed only when both versions have one; otherwise it shows "—". The heading now reads "Compare versions (offer value)" (`:101`). The Value line on each Versions tab row uses the same helper, so it no longer mixes kinds. This also settles N-P2-6: no role sees summed material cost on the Versions tab any more. The new test (`inquiryVersionValue.test.ts:26-35`) covers an unpriced staff version that has line costs (null) beside a priced one (1500).

Regression check on the removed fallback: `inquiryVersionValue` and `inquiryVersionValueLabel` are used only by `InquiryVersionRows` and `InquiryVersionsPanel` (and re-exported from `InquiryVersionRows.tsx:8`, with no other importer). `inquiryEstimatedValue` itself is unchanged and still drives the staff register's top-level Value column (`CommercialInquiryList.tsx:239-241`) and `inquirySummary` (`commercialInquiryApiService.ts:843`), so nothing else relied on the old fallback. The only visible change for staff is that a version with no offer now shows "—" in the nested rows and on the Versions tab, where it used to show its line cost. That is intended.

### FIX REQUIRED

None.

### Non-blocking notes

- **N-P2-17. Two different figures under "Value" in the staff register.** The top-level column `estimatedValue` (label "Value", `inquiryFieldManifest.ts:77`; rendered at `CommercialInquiryList.tsx:239-241`) is the summed `materialCost` of the current version. The nested rows beneath it (`InquiryVersionRows.tsx:92`, `:105`) are now always the offer total. They sit in their own table with their own header, and the parent column predates Phase 2, so `1b2252c` did not cause this. Still, a reader can set the current row's cost beside an earlier version's price. Consider relabelling the parent column "Est. cost", or showing the offer total there too, in a later change.
- **N-P2-18. Discarded draft wording elsewhere.** The banner is fixed, but the tab strip still says "Read-only earlier version" on a discarded later draft (`InquiryTabVersionStrip.tsx:23`). The nested register rows also list it under "Show earlier versions" (it is `isCurrent: false`). This is cosmetic. No test covers the new banner branch.
- **N-P2-19. Silent pricing failure.** The per-version `.catch(() => version)` (`commercialRoutes.ts:330`) drops the error without logging it. Log it, with the version id, so a recurring pricing fault is visible on the server.
- **N-P2-20. Dead import.** `inquiryEstimatedValue` is imported but unused in `CommercialInquiryDetail.tsx:135` (left over from moving the History tab in `ec9a76a`).
- **Open decisions carried over, acceptable as open:** N-P2-2, N-P2-7, N-P2-8 (Back PUSH), N-P2-9, N-P2-10, N-P2-11, N-P2-13 (batching), N-P2-14, N-P2-15, N-P2-16, as recorded in the second pass. N-P2-6 is now closed by F3.

## Phase 3 review (pass 1)

Reviewer: independent reviewer (opus).
Range reviewed: `9ba28bc..8981935` (one commit, "Phase 3: shared design layer, screen rules and list-first views"), branch `feature/inquiry-versioning`. Plan: items 9 (9.1-9.5), 10 and 11.

Checks run:
- `npx tsx --test` on designLayer, inquiryStage, inquiryCardLead, screenRules, QueueViewToggle, customerProductsPage and inquiryVersionValue: 36 pass, 0 fail. The new files are registered in `scripts/registered-tests.txt`.
- `inquiryListPricing.db.test.ts` on the local scratch Postgres (`/tmp/dbenv-branch.sh`): 2 pass, 0 fail.
- `bash /tmp/tscheck.sh`: total 40, no per-file diff against the baseline. The `Card.tsx` TS2430 error is the existing one.
- `npx vite build --outDir /tmp/vite-review`: builds (only the existing chunk-size warning). The emitted CSS defines every token the stage tints use (`--color-slate-100/700`, `--color-info-50/700`, `--color-warning-50/700`, `--color-brand-50/500`, `--color-success-50/500`), plus `--panel-*`, `--motion-fast` and `@property --eq-count`. `dist/` untouched, worktree clean before this note was added.
- `package.json` is not in the diff, so no dependency was added.
- Server leak check. The list route (`commercialRoutes.ts:224-236`) now runs `attachInquiryCommercialPricingMany` and then `projectInquiryListForActor`. The attach adds only the customer-safe selling fields (`commercialProductsTotal`, `commercialValueState`, and on each line `commercialPricingState`, `commercialUnitPrice`, `commercialLineTotal`). These are the same fields the detail route already sends the same customer (`getInquiryById` attaches, the route projects). The client shows them only through `inquiryVersionValue`, with the same `inquiryCommercialFiguresPending` gate as the detail footer. No quotation or offer object is attached. `materialCost`, `unitCost`, `totalCost`, `margin` and the costing ids are still deleted by `projectInquiryForActor`, and `commercialMetadata` is still filtered. The DB test shows the batched attach is identical to the per-inquiry attach, for both new rows and existing rows. `stage` is computed before the projection, so it is derived from internal fields (see N-P3-6). Nothing that holds a cost figure reaches the customer.

### Verdicts

| Item | Verdict |
|---|---|
| 9.1 The card leads with the number | FIX REQUIRED (narrow, F1) |
| 9.2 Stage colour on the card, not only the pill | APPROVED (decision needed: N-P3-1) |
| 9.3 One radius, one panel padding, one shadow | FIX REQUIRED (F2) |
| 9.4 The motion layer, CSS only | FIX REQUIRED (F3) |
| 9.5 Calmer tables | FIX REQUIRED (F4) |
| 10 Screen design rules | FIX REQUIRED (F5: partial, remainder listed) |
| 11 Every list-or-card screen opens on the list | APPROVED |

**9.1: FIX REQUIRED (narrow).** `inquiryCardLead` (`inquiryCardLead.ts`) builds the right lead: value (the offer total, withheld while figures wait for a recalculation), drum count and total length. The material number and a short description sit under it, and "Customer Cable Inquiry" is never used as the lead or the description. The V2 customer dashboard list (`V2CustomerInquiryViews.tsx:123-140`) puts the lead line first. The staff register's Value column now shows the same offer total, which also closes N-P2-17.
- **F1.** `src/components/customer/CustomerInquiryList.tsx:610-633`. On the customer inquiry card, the first line is still the identity row (checkbox, inquiry number, version pill, status badge). The lead line is the second line (`:634`). The Done-when says "a card with a value reads, on its first line, the value, the drum count and the total length". Move the lead `<p data-testid="inquiry-card-lead">` above the identity row, or render the identity row under the material/description lines. Keep the number a button. Add a render test that asserts the card's first text line is the lead. If the plan owner reads "dominant" (largest type) as enough, this can be waived instead, but the Done-when text says "first line".

**9.2: APPROVED.** The five tints are defined once as tokens (`index.css:34-45`) from exactly the pairs the plan names, and none uses `--color-accent`. One rule (`src/domain/inquiryStage.ts`) decides the stage. The list route sets `stage` on the server before the projection. The card band (`Card stage=`), the status dot (`StatusBadge stage=` / `StageDot`) and the staff dashboard chart (`dashboardKpiService` `inquiryByStage` → `InternalDashboard.tsx:71-79`, `inquiryStageColorVar`) all read the same `data-stage` / `--stage-*` tokens. `VIP_JOURNEY_STEPS` names the same five stages, and the container study has no stage. Cancelled inquiries have none and are left out of the chart. See N-P3-1 for the token values, and N-P3-2 and N-P3-3 for two small consistency gaps.

**9.3: FIX REQUIRED.** The three tokens exist (`--panel-radius`, `--panel-padding`, `--panel-shadow`). `Card`, `Table`, `PageHeader`, `DashboardStatCard`, `.eq-card`, `.eq-panel`, `.customer-home-card` and `.epc-card` read them, and the values match today's look (0, 1rem, none), so nothing moved. The Done-when ("changing the three tokens changes every card and panel in the app, and no page carries its own radius, padding or shadow literal") is not met, even in the files the plan names.
- **F2.** Put these on `Card`, `eq-panel` and `eq-panel-pad` (or `.eq-card` with no padding literal):
  - `CommercialInquiryDetail.tsx` panel and section wrappers that still carry `rounded-none border border-slate-200 bg-white` with `p-3`/`p-3.5`/`shadow-sm`: `:2337`, `:3294`, `:3488`, `:3557`, `:3619`, `:3660`. The four costing tiles at `:3750-3770` were moved to `eq-panel` but kept `p-3`.
  - `CommercialInquiryList.tsx:488`: the register wrapper `bg-white border border-[#ccdcec] rounded-none`.
  - `CustomerInquiryList.tsx:510` and `:563` (panels with `shadow-sm`), and `:806-810`. The quotation cards there are a page-local card next to the shared `Card` the inquiry cards now use.
  - `CustomerInquiryDetailChrome.tsx:454`.
  - Technical Office: `TicketCard.tsx:29` (its own card with `shadow-sm`). `eq-card p-5` in S1:84, S3:93/98/111/216, S5:107 and S6:41, and `eq-card p-4` in S2:115, S5:191 and TeDesignWorkbench:144/162/170/200. These override the panel padding with literals, and `p-5` differs from the token.
  - `index.css:469`: the hover shadow adds a literal `0 4px 12px rgba(0, 47, 96, 0.08)`. Make it a token (for example `--panel-shadow-hover`).
  - Add a test that greps the plan's files for `rounded-(sm|md|lg|xl)`, `shadow-(sm|md|lg|xl|2xs)` and panel `p-N` next to `border … bg-white`. That keeps this from coming back. A sweep outside the plan's files can follow later.

**9.4: FIX REQUIRED.** Panel mount (fade with an 8px rise), the sliding tab underline (`Tabs.tsx`, measured and moved with `translateX`), and the KPI count-up (`@property --eq-count` with a CSS counter, sr-only number kept in the page) are CSS-only. They run on one 160ms token and are all switched off in the `prefers-reduced-motion: reduce` block. No dependency was added.
- **F3.** `src/index.css:462` together with `:467`. The card hover lift never moves the card. `.eq-panel-in` uses `animation-fill-mode: both`, and its `to` keyframe sets `transform: none`. After the 160ms mount, that fill value stays in the animation origin, which outranks the normal author rule `.eq-lift:hover { transform: translateY(-2px) }`. `Card` always carries `eq-panel-in`, so every `eq-lift` card is affected, and only the shadow changes on hover. Fix: use `backwards` instead of `both`. That keeps the hidden first frame and releases `transform` once the animation ends. Alternatively, drop `transform` from the `to` keyframe. Add a test that `.eq-panel-in` does not use `both`/`forwards` while it animates `transform`. Also see N-P3-4 (orange underline).

**9.5: FIX REQUIRED.** `.eq-table` is a good single definition: 36px rows, 11px uppercase labels with 0.06em spacing, `eq-num` for right-aligned tabular figures, `scope="col"` on headers. The ui `Table/Th/Td` primitives use it. The staff inquiry register, the V2 customer quotations table and the TO dispatch queue use it without table styling of their own, and the first two show the stage dot in the status cell.
- **F4a.** `src/components/inquiry-quotation/CommercialInquiryDetail.tsx:3091-3112`. The **cable lines** table, the first of the three tables the plan names ("the cable lines, the quotations and the Technical Office queue"), still styles its own table: `bg-slate-50/75` header, `p-3`/`px-3 py-2` cells, its own row height. Move it to `className="eq-table"` (or the `Table` primitives) with `eq-num` on the figure columns. Then add it to the "three registers" test in `designLayer.test.tsx`. The test currently checks the inquiry register in its place.
- **F4b.** `src/components/technical-office/TechnicalOfficeDispatchQueueS2.tsx:208`. The State cell prints the raw enum (`{r.state}`) with no status dot. Use `StatusBadge` there, with a dot. The TO request state is not an inquiry stage, so either add a tone dot to `StatusBadge` or show the parent inquiry's stage when it has one. Show a readable label, not the raw enum.

**10: FIX REQUIRED (partial; the rest is listed).** Done: the Technical Office shell is on `PageHeader` with breadcrumbs and the shared `Tabs` (`TechnicalOffice.tsx`). The six TO pages report errors through `ErrorState` with a next step. S6 "Open Request" and S5 "Resolve" are now secondary. The Design Workbench mode switch is a tab bar, not two primaries. S2's empty row says what to do next. The inquiry detail uses one `Tabs` bar for customer and staff (10.7). Focus rings were added to `Tabs` and the view toggle (10.8). Business rules for stage and card lead sit in `src/domain` and `inquiryCardLead.ts` (10.6).
- **F5.** Still missing against the Done-when, as a bounded list:
  1. **10.1/10.2 ActionBar.** No page in scope renders `ActionBar`. Primary actions are still inline: S2 delegation confirm (`:146` form), S3 state actions (`:111-216`), S5 delegation submit (`:191`), TeDesignWorkbench (`:217`), and the customer detail primary actions in `CustomerInquiryDetailChrome`/`CommercialInquiryDetail`. Move the one primary action of each screen into an `ActionBar` at the same place.
  2. **Customer pages in scope not touched:** `CustomerDashboard.tsx`, `V2CustomerDashboardPage.tsx`, `V2CustomerInquiryListPage.tsx`, `V2CustomerInquiryDetailPage.tsx`, `CustomerInquiryDetail.tsx`, `CustomerInquiryDetailChrome.tsx` (own hero header instead of `PageHeader`) and `CustomerQuotationView.tsx`. Each needs the 10.1 skeleton check and an ActionBar.
  3. **10.3 version text.** `CommercialInquiryDetail.tsx:2845` writes "Version V{n}" itself. Use `VersionLabel`. The register version pills (`CustomerInquiryList.tsx` `row.versionLabel` spans) should come from the same piece.
  4. **10.5 banners and loading.** Page-local notice boxes remain at S1:90, S2:113, S3:109, S5:113 and TeDesignWorkbench:130. Page-local loading cards remain at S1:84, S3:93, S5:107 and S6:41. Use a shared notice (SnapshotBanner/MessageNotice) and a shared loading state.
  5. **10.6 split.** The touched components over about 300 lines were not split: `CustomerInquiryList.tsx` (1240 lines) and `V2CustomerInquiryViews.tsx` (507). `CommercialInquiryDetail.tsx` did not grow (+49/−57), which meets "do not grow".
  This is acceptable as a pragmatic partial only if items 1-5 are recorded as an explicit follow-up with an owner. As committed, the commit message ("one primary action per screen") claims more than was done.

**11: APPROVED.** `useQueueView` (`QueueViewToggle.tsx`) now starts on `table` with plain `useState`, reads no localStorage and writes no URL parameter. `CustomerInquiryList`, `CustomerCableRequestsPage` (was cards) and `CustomerProductsPage` (was `?view=card`) now use it, alongside `SalesWorkbench`/`SalesFilterBar` and `CustomCableQueue`. A repo search found no other list/card toggle: the remaining `LayoutGrid` uses are icons, or the configurator's mode switch. The test proves that an old stored `cards` value is ignored. Switching to cards is component state only, so it does not survive a reload.

### FIX REQUIRED (full list)

1. **F1** `CustomerInquiryList.tsx:610-634`: the inquiry card's first line must be the lead (value · drums · length).
2. **F2** Panel literals in the plan's files (listed under 9.3), plus a tokenised hover shadow and a guard test.
3. **F3** `index.css:462`: `.eq-panel-in` fill mode `both` cancels the hover lift. Use `backwards`, and add a test.
4. **F4a** `CommercialInquiryDetail.tsx:3091`: put the cable lines table on `.eq-table`. **F4b** `TechnicalOfficeDispatchQueueS2.tsx:208`: a status badge with a dot in the State cell.
5. **F5** Item 10 remainder (ActionBar on every page in scope, the customer pages, VersionLabel at `:2845`, shared notices/loading, splitting the >300-line components), or an explicit owner-approved follow-up.

### Non-blocking notes

- **N-P3-1. Two stages share one colour (decision needed).** In this palette `--color-slate-100`, `--color-info-50` and `--color-brand-50` are all `#eef4fa`, and `--color-slate-700` and `--color-info-700` are both `#003d7c`. So the Cables and Cutting & drums tints are identical on the card band, the dot and the chart. Offer (`--color-brand-500` `#0050a2`) is only slightly lighter. In practice the "five tints" give three or four distinguishable colours. The code follows the plan's token list exactly. The plan owner should pick a different pair for one of the navy stages, still from existing tokens (for example `--color-slate-400`/`--color-slate-500` for Cables).
- **N-P3-2. Chart rule input differs from the list.** The list route computes `stage` with `commercialProductsTotal` attached. `dashboardKpiService` calls the same function without it (lines and metadata only). A draft that has an offer snapshot but no line `materialCost` reads "Offer" on its card and is counted under Calculate or Cutting & drums in the chart. This is rare, but it breaks "the same inquiry shows the same stage everywhere". The KPI query also loads every current inquiry with all its lines on each dashboard load. Consider a `select` on the needed fields only, which is already done, plus a cap or cache.
- **N-P3-3. Pill and dot disagree in colour.** `statusToTone` was not changed. A DRAFT row shows an amber (warning) pill beside a navy Cables dot, and an UNDER_REVIEW row shows an amber pill beside an amber Calculate dot. That is acceptable under the plan (the stage tint is on the dot and card, not the pill), but a reader sees two colours per row.
- **N-P3-4. Orange outside Approved.** The plan says `--color-accent-500` is used for nothing but Approved. The tab underline (`.eq-tab-indicator`, `index.css:477`) is orange. This predates Phase 3 in the shared `Tabs` and the TO tab bar. However, Phase 3 extends it to the staff inquiry detail tabs, which were blue (`border-blue-600`) before this commit, and to the Design Workbench mode switch. Decide whether tab underlines move to `--color-brand-500`.
- **N-P3-5. Recharts fill with `var()`.** The pie `Cell fill="var(--stage-…-fg)"` relies on the browser resolving `var()` in an SVG presentation attribute. Current Chromium and Firefox do, but no browser was available here to confirm. If any target browser shows black slices, pass the colour through `style={{ fill: … }}`.
- **N-P3-6. Stage is derived from internal fields.** On the server the stage reads `materialCost` and unfiltered metadata (`releasedAgreementId`, which is not customer-visible). A customer therefore sees "Offer" as soon as internal costing has run, before any price is shown. That is coarse and arguably fine, but it is a small signal derived from hidden data. The client fallback (`inquiryRowStage` with no server `stage`) would compute a different stage on projected data. It is unused today because the list route always sets `stage`.
- **N-P3-7. Hover lift on a non-clickable card.** The customer inquiry card passes `interactive` but the card itself has no click handler; only the inner buttons act. Once F3 is fixed it will lift like a link without being one. Either make the card open the inquiry, keeping the number button, or drop `interactive`.
- **N-P3-8. Tabs re-measure on every parent render.** `Tabs` lists `items` as a layout-effect dependency, and the callers build `items` inline, so every parent render reconnects the ResizeObserver and calls `setBox` with a new object. That costs an extra render or two per keystroke in the inquiry detail. Compare before `setBox`, or depend on `items.length` and the ids. The tab bar also has no arrow-key roving or `aria-controls`. It is keyboard reachable with Tab, which meets 10.8, but it is not the full ARIA tabs pattern.
- **N-P3-9. Tests that depend on git history or source text.** `designLayer.test.tsx` runs `git show 0df7c50:package.json`, which fails in a shallow clone or a tarball. Compare against a checked-in list, or skip when the commit is missing. `screenRules.test.tsx` and parts of `designLayer.test.tsx` match source text with regexes (for example the exact S3 JSX shape), so a harmless reformat will break them.
- **N-P3-10. `'Customer Cable Inquiry'` is repeated.** `CustomerProductsPage.tsx:232` and `:317` and `customerInquiryCreation.ts:18` still hard-code the string that `DEFAULT_INQUIRY_PROJECT_NAME` now names. Import the constant so the card rule cannot drift.
- **N-P3-11. Leftover localStorage key.** Browsers keep `eland.to.queueView` from before. It is now ignored, which is correct. A one-time `removeItem` would tidy it.
- **N-P3-12. Count-up text is not selectable.** The visible KPI number is a CSS counter in `::after`, so it cannot be selected or copied. The sr-only copy keeps it accessible. Acceptable; mention it if users copy KPI figures.
- **N-P3-13. `PageHeader className="mb-0"` beside the built-in `mb-4`.** Which margin wins depends on Tailwind's utility order (`TechnicalOffice.tsx`). Let `PageHeader` take a `spacing` prop, or remove `mb-4` from it and let pages space with `space-y-*`.

## Phase 3 review (pass 2)

Reviewer: independent reviewer (opus).
Range reviewed: `9ba28bc..c0d04ba` (whole Phase 3), with the focus on `c0d04ba` ("Phase 3: fixes from review"). Plan: items 9 (9.1-9.5), 10 and 11.

Checks run:
- `npx tsc --noEmit`: 40 errors, the same as the baseline.
- `npx tsx --test` on designLayer (19 pass), screenRules (4), inquiryStage (4), inquiryCardLead (4), `technical-office/QueueViewToggle` (3) and customerProductsPage (3). All pass, none fail.
- `npx vite build --outDir /tmp/vite-review2` builds. I used the emitted CSS to check layer and utility order (see R1). `dist/` was not touched.
- `c0d04ba` has no server change, so the pass-1 leak check still holds. No cost field reaches the customer.
- `package.json` is unchanged.

### Verdicts

| Item | Verdict |
|---|---|
| 9.1 The card leads with the number | APPROVED |
| 9.2 Stage colour on the card, not only the pill | APPROVED (open decision: token pairs changed from the plan's list) |
| 9.3 One radius, one panel padding, one shadow | FIX REQUIRED (R1: one-line regression) |
| 9.4 The motion layer, CSS only | FIX REQUIRED (R2: the hover lift now runs on no card) |
| 9.5 Calmer tables | APPROVED |
| 10 Screen design rules | FIX REQUIRED (small minimum now, the rest accepted as a recorded follow-up) |
| 11 Every list-or-card screen opens on the list | APPROVED |

**9.1: APPROVED.** On the customer inquiry card, the lead line (value · drums · length) is now the first element in the card body (`CustomerInquiryList.tsx:611-614`). The identity row follows it, and the material and description lines sit under that. The number is still a button. The V2 dashboard list already led with it. "Customer Cable Inquiry" is never the lead. F1 is closed. The new test checks source order, not rendered output (see the notes).

**9.2: APPROVED.** N-P3-1 is resolved. The five foreground tints are now distinct: Cables `slate-400`, Cutting & drums `aluminium-500`, Calculate `warning-700`, Offer `brand-500`, Submit `success-500`. They are still defined once (`index.css:37-46`), all come from existing tokens, and none is orange. The test now asserts that the foregrounds are unique. `--stage-*-fg` is used only for the card band, the dot and the chart fill, never for text. So `slate-400` on white (about 3.4:1) meets the 3:1 non-text contrast level. This departs from the plan's named pairs (`slate-100/700`, `info-50/700`), but those pairs were indistinguishable in this palette. The choice is reasonable and uses no new palette. The implementer must list it under OPEN DECISIONS for owner sign-off. N-P3-2 (the chart computes the stage without `commercialProductsTotal`) is still open. It stays a note.

**9.3: FIX REQUIRED (narrow).** The panels F2 listed now use `eq-panel` / `eq-panel-pad`. `eq-card` takes the shared padding. The hover shadow is a token (`--panel-shadow-hover`), and there is a guard test. In the plan's files, what is left with a radius, shadow or padding literal is buttons, dialogs, dropdown menus and empty-state icons, which are not panels. That meets the Done-when for the files in scope.
- **R1 (regression).** `src/components/customer/CustomerInquiryDetailChrome.tsx:454-456`, `CustomerInquiryFooterKpis`. The Grand Total card (shown when freight is broken down) has the classes `eq-panel … bg-brand-500 from-white border-emerald-300`. Before this commit, `bg-white` and `bg-brand-500` were both utilities, and the emitted CSS puts `.bg-white` after `.bg-brand-500` (`/tmp/vite-review2` CSS: offset 78677 vs 68546). So `bg-brand-500` was dead and the card was white. Now the white comes from `.eq-panel` in `@layer components`, and the utility `bg-brand-500` wins. The customer's Grand Total card turns navy (`#0050a2`), with `text-emerald-900/950/700` text on it, which is close to unreadable. Fix: drop `bg-brand-500 from-white` and keep the white panel, or use a light tint such as `bg-emerald-50`. Add a test that no `eq-panel` class string carries a dark `bg-*-500+` utility unless its text is light.

**9.4: FIX REQUIRED (narrow).** F3 is fixed. `.eq-panel-in` now fills `backwards`, so the end-state transform no longer blocks `.eq-lift:hover`, and a test guards this. Panel mount, the tab slide and the KPI count-up still run at 160ms and are switched off under reduced motion.
- **R2.** `src/components/customer/CustomerInquiryList.tsx:608` now passes `interactive={false}`. That was the only card in the app that lifted. `grep eq-lift` finds no other user: no `Card` has an `onClick`, and nothing else sets `interactive`. So the "cards: a hover lift" motion now runs nowhere, and the Done-when ("the four motions run") is not met on any page. Minimum fix: make the customer inquiry card open the inquiry on click. Pass `onClick={() => openInquiry(row.id)}` to `Card`, which turns the lift on by default. Call `stopPropagation` in the checkbox, the number button and the footer buttons and menu. The number stays the keyboard path. This also settles N-P3-7 the other way. Add a render test showing that this card carries `eq-lift`. If the owner accepts "available in the shared Card, used by no card yet", R2 can be waived instead.

**9.5: APPROVED.** The cable lines table now uses `.eq-table` (`CommercialInquiryDetail.tsx:3095`). Headers have `scope="col"`, and `eq-num` goes on columns whose manifest `dataType` is `number` (16 line fields carry it in `inquiryFieldManifest.ts`). The table's own header, cell padding and row styling are gone. The dispatch queue State cell now shows a dot in the status tone (`StatusBadge … dot`, `.eq-status-dot`). So the three tables share row height, label style and figure alignment without restyling themselves. F4a is closed, and F4b is closed for the Done-when part. The cell still prints the raw enum as its label (`TechnicalOfficeDispatchQueueS2.tsx:210`, `label={r.state}`). That is a 10.4 plain-label point, not a 9.5 check, so it moves to the notes and to Phase 4 (item 12 reworks this queue).

**10: FIX REQUIRED (small minimum; the rest may be deferred).** Done since pass 1: the inquiry overview uses `VersionLabel` (`CommercialInquiryDetail.tsx:2845-2848`), the panels use the shared classes, and the `PageHeader` margin is fixed. The implementer's proposal is to accept item 10 as partial, with ActionBar not adopted, customer pages keeping their own hero, page-local notice and loading boxes, and large files not split. I accept this for Phase 3 on two conditions:
- **R3 (record).** The commit message says the follow-ups are "listed as follow-ups in the review record". The only list there is the reviewer's F5, and the plan forbids the implementer to edit this file. So the implementer must write the follow-up list in their own phase report under OPEN DECISIONS / follow-ups, with a target for each entry:
  - ActionBar and one primary action on S1, S2, S3, S5, S6 and TeDesignWorkbench go to Phase 4 (items 12 and 13 rebuild those screens and already require one primary action, a menu and the TeDesignWorkbench split).
  - The customer pages (PageHeader in place of the hero, ActionBar, the shared notice and loading states) and splitting `CustomerInquiryList.tsx` (about 1240 lines) and `V2CustomerInquiryViews.tsx` (about 507) go to a named follow-up batch, done before the final report.
  - Without that record the deferral is unowned, because no later item covers the customer pages.
- **R4 (do now; cheap and central to the Done-when "the version label comes from one shared piece").** Replace the page-local version text in the registers with the shared piece:
  - `CustomerInquiryList.tsx:632`, `:751`, `:828` and `:911`: the `row.versionLabel` spans. Use `VersionLabel`, or `QuotationVersionLabel` for the quotation rows.
  - `CommercialInquiryList.tsx:209`: the `` `V${inquiry.versionNo || 1}` `` cell. Use `inquiryVersionLabel(inquiry).text`.

  The compare headings in `InquiryVersionsPanel.tsx:131/139` may stay plain "V{n}", since they name the two sides of a diff, not a version state.

**11: APPROVED.** Unchanged since pass 1. `useQueueView` starts on `table`, uses no storage and no URL, and every list/card screen uses it. The test passes.

### FIX REQUIRED (full list)

1. **R1** `src/components/customer/CustomerInquiryDetailChrome.tsx:454-456`: the Grand Total KPI card turns navy with dark green text, because `.eq-panel` (components layer) now loses to `bg-brand-500` (utility). Drop `bg-brand-500 from-white`, or use a light tint. Add a guard test.
2. **R2** `src/components/customer/CustomerInquiryList.tsx:608`: no card in the app carries `eq-lift` any more, so the hover-lift motion runs nowhere. Make the customer inquiry card clickable (open the inquiry, stopping propagation on inner controls) so that it lifts, and add a render test. The owner may waive this instead.
3. **R3** Implementer's phase report: write the item 10 follow-up list with a target for each entry (TO ActionBar and split in Phase 4 items 12/13; customer pages, notices/loading and the two large-file splits in a named batch before the final report). Correct the commit claim that the list is "in the review record".
4. **R4** `CustomerInquiryList.tsx:632/751/828/911` and `CommercialInquiryList.tsx:209`: register version text from `VersionLabel` / `inquiryVersionLabel`, not page-local strings.

### Non-blocking notes

- **N-P3-14. The 9.2 token change needs owner sign-off.** Cables `slate-50/400` and drums `sky-50/aluminium-500` replace the plan's `slate-100/700` and `info-50/700`. List it under OPEN DECISIONS. `--stage-drums-bg` and `--stage-offer-bg` are both `#eef4fa`. They are used only for the ring around the dot, so this is harmless.
- **N-P3-15. The 9.3 guard test is narrow.** It flags a white bordered box only when the same class string has `rounded-none` or `shadow-sm` **and** `p-N`. A panel written as `border bg-white p-4` would pass. Flag `p-N` on any `border … bg-white` string that is not a button, dialog or menu. It also reads only the 14 listed files. The app-wide sweep is still a follow-up.
- **N-P3-16. The 9.1 test is a source-order check.** It compares string offsets in the source, not the rendered first line. A render test (`renderToString` of the cards view, then the first text node is the lead) would survive refactors.
- **N-P3-17. Visual shifts from the padding token.** TO cards go from `p-5` to 1rem, customer panels from `p-3.5` to 1rem, and the TO comment and message panels from `p-2.5` to 1rem. The Total Contract Value box gained a border. These are intended by 9.3 and worth a quick look in the walk-through.
- **N-P3-18. Raw TO state label.** `TechnicalOfficeDispatchQueueS2.tsx:210` shows `PENDING_ASSIGNMENT`-style enums. Map them to plain labels (10.4) when item 12 rebuilds the queue. `statusToTone` falls back to neutral for TO states it does not know, so those dots are slate.
- **N-P3-19. Dead class.** `from-white` on the Grand Total card is a gradient stop with no gradient. Remove it with R1.
- Still open from pass 1, all non-blocking: N-P3-2 (the chart stage input), N-P3-3 (the pill and dot tones differ), N-P3-5 (Recharts `var()` fill, unverified in a browser), N-P3-6 (the stage is derived from internal fields), N-P3-8 (Tabs re-measure on every render; no arrow-key roving), N-P3-9 (regex-on-source tests; the git-history part is fixed), N-P3-10 (`'Customer Cable Inquiry'` still hard-coded in `CustomerProductsPage.tsx:232/317` and `customerInquiryCreation.ts:18`), N-P3-11 (leftover localStorage key), N-P3-12. N-P3-4 (orange underline) and N-P3-13 (PageHeader margin) are closed.

## Phase 3 review (pass 3)

Reviewer: independent reviewer (opus).
Range reviewed: `9ba28bc..fb127dd` (whole Phase 3). The focus is `fb127dd` ("Phase 3: fixes from second review") against R1-R4. Plan: items 9 (9.1-9.5), 10 and 11.

Checks run:
- `npx tsc --noEmit`: 40 errors, the same as the baseline. None is in a file this commit touches. The one hit on a name match, `V2CustomerInquiryListPage.tsx:58`, is not changed in the range.
- `npx tsx --test`: designLayer (22 pass), customerInquiryListPresentation (10), screenRules (4), customerProductsPage (3). No failures.
- `src/server/t14T15T18BatchChecks.test.ts` alone: 7 pass. It tests the Import Center xlsx pipeline (`processTicketWorkbookFile`). No file in the range touches that pipeline. The range's only server changes are pricing attach, the list route and the KPI stage. I read the single suite failure ("reading 'sheets'") as a load-dependent flake that is unrelated to Phase 3.
- `fb127dd` has no server change, so the pass-1 leak check still holds. No cost field reaches the customer. `package.json` is unchanged. I did not build. `dist/` was not touched.

### Verdicts

| Item | Verdict |
|---|---|
| 9.1 The card leads with the number | APPROVED |
| 9.2 Stage colour on the card, not only the pill | APPROVED (open decision recorded: token pairs) |
| 9.3 One radius, one panel padding, one shadow | APPROVED |
| 9.4 The motion layer, CSS only | APPROVED |
| 9.5 Calmer tables | APPROVED |
| 10 Screen design rules | FIX REQUIRED (small: S1 record, S2 one line) |
| 11 Every list-or-card screen opens on the list | APPROVED |

**R1: closed.** In `CustomerInquiryDetailChrome.tsx:455`, the Grand Total card is `eq-panel eq-panel-pad … border-emerald-300`, with no `bg-*` utility. The white comes from `.eq-panel`, and the green border utility overrides the panel border. The text stays emerald on white, as it looked before Phase 3. The guard test covers this card only (see N-P3-21).

**R2: closed.** The customer inquiry card (`CustomerInquiryList.tsx:609-618`) now has `onClick`, so `Card` adds `eq-lift`, and the hover lift runs again. I checked each control inside the card against `shouldOpenOnRowClick` (`src/components/ui/rowClick.ts`):
- The checkbox (`input`), the number button, the View, Continue and Quotation buttons, and the RowActions "View" and "More actions" icon buttons and the menu items are all `button` or `input`. The click lands on a control inside the card, so the card does not open the inquiry. Each control runs only its own handler.
- The RowActions menu is rendered in place, not in a portal, so `container.contains(control)` holds.
- A drag-select of text does not open the card.
- The card view has no version expander. The expander and `InquiryExpandPanel` exist only in the table view, which this commit did not change.
- Keyboard: the number button stays the keyboard path (10.8).

Small edges are in N-P3-22.

**R3: closed for what is listed, but incomplete. See S1.** `docs/engineering/inquiry-versioning-followups.md` holds the item 10 follow-up table with a target for each row. The commit message corrects the earlier claim. The 9.2 token change is under open decisions.

**R4: closed for the lines named.** These all go through `inquiryVersionLabel` / `VersionLabel`:
- `CustomerInquiryList.tsx:641`, `:758`, `:834` and `:917`
- `CommercialInquiryList.tsx:209-210`
- the customer row presentation (`versionLabel` / `versionRow`)

Callers of the changed text:
- `row.versionLabel` is now read only by the customer quotations Excel export (`CustomerInquiryList.tsx:309`). It writes "V2 · Approved" in place of "V2", which is the intended label.
- The customer inquiry CSV has no version column.
- Search is server-side (`q`) and never reads the label.
- `portalVersionLabel` is unchanged ("V{n}"), and its test still passes.
- The staff register `cellValue('versionNo')` feeds only the cell and the CSV export. Sorting is server-side by field.

So nothing breaks. Two leftovers and one alignment point are in S2 and the notes.

**9.1: APPROVED.** The lead line is still the first element in the card body (`CustomerInquiryList.tsx:621-623`), above the identity row. The only change in this row is the version pill, now `VersionLabel`.

**9.2: APPROVED.** Unchanged since pass 2. The token change from the plan's pairs is listed under open decisions in the implementer's record, so the owner can sign it off there. N-P3-2 stays a note.

**9.3: APPROVED.** R1 is fixed. No panel in the plan's files carries its own radius, padding or shadow.

**9.4: APPROVED.** All four motions now run on a page: panel mount, the tab slide, the KPI count-up, and the card lift on the customer inquiry card. Each runs at 160ms. Reduced motion switches all of them off (`index.css:506-516`, including `.eq-lift:hover { transform: none !important }`). No dependency was added.

**9.5: APPROVED.** Unchanged since pass 2. See N-P3-23 for the Version column alignment.

**10: FIX REQUIRED (small).** R3 and R4 are done as pass 2 worded them. The condition for accepting item 10 as partial was that every deferred part has an owner and a target. The record leaves some parts unowned, and one register still writes its own version text.
- **S1 (record).** `docs/engineering/inquiry-versioning-followups.md:12` covers the customer pages only as "inquiry list, inquiry detail, quotations", and only for PageHeader, notices and loading. Add these, with a target for each:
  - (a) ActionBar with one primary action on the customer pages. Pass 2 R3 named it, and no row covers it now.
  - (b) The customer pages in scope that the row does not name: `CustomerDashboard.tsx`, `V2CustomerDashboardPage.tsx`, `V2CustomerInquiryListPage.tsx`, `V2CustomerInquiryDetailPage.tsx`, `V2CustomerQuotationsPage.tsx` and `CustomerQuotationView.tsx`. Naming them as "all nine customer files in the 10 scope list" is enough.
  - (c) The Technical Office page-local loading cards and notices (10.5). These are S1:84, S3:93, S5:107 and S6:41, and the S2 "Loading queue..." row. Phase 4 items 12/13 will likely absorb them, but the row should say so.
  - (d) The version text listed under S2 that stays for now.
- **S2 (do now; one line, same register as R4).** `src/components/customer/CustomerInquiryList.tsx:1131`. The table view's expand panel still renders `<Badge tone="neutral">{portalVersionLabel(inquiry.versionNo)}</Badge>`. That gives "V2" in a grey pill, right under a row whose pill now reads "V2 · Current". Use `<VersionLabel version={inquiry} />`, and drop the `portalVersionLabel` import if it is then unused. Extend the R4 test so that `portalVersionLabel(` does not occur in this file. Two more spots can go into the follow-up record (S1 d) instead of being changed now:
  - `CommercialInquiryList.tsx:563`: the " - V{n}" suffix on the staff register's number button. The Version column beside it already shows the shared label.
  - `CommercialInquiryDetail.tsx:4244`: the sentence "Version V{n} was canceled".

**11: APPROVED.** Unchanged. `useQueueView` starts on `table` with no storage, and the test passes.

### FIX REQUIRED (full list)

1. **S1** `docs/engineering/inquiry-versioning-followups.md:12`: add owned, targeted rows for (a) ActionBar and one primary action on the customer pages, (b) all nine customer files in the item 10 scope, (c) the Technical Office page-local loading and notice states, and (d) the version text left at `CommercialInquiryList.tsx:563` and `CommercialInquiryDetail.tsx:4244`.
2. **S2** `src/components/customer/CustomerInquiryList.tsx:1131`: the expand-panel version pill must come from `VersionLabel`, not `portalVersionLabel`. Add a test line.

### Non-blocking notes

- **N-P3-20. Quotation rows read "Current" when they are rejected or expired.** `sanitizeCustomerQuotationListItem` calls `quotationVersionRow(quotation)` with no inquiry. A REJECTED or expired quotation that is still `isCurrent` therefore shows "V1 · Current" next to a "Rejected" or "Expired" status. A quotation on an earlier inquiry version reads Superseded only if the server marked the quotation itself. These are the semantics of the shared function, which `V2CustomerQuotationsPage` also uses, so the screens agree. Still, "Current" next to "Rejected" can confuse. The owner can decide whether the label should only carry Approved and Superseded for quotations. The `quotation.inquiry` DTO has no `isCurrent` to pass.
- **N-P3-21. Narrow R1 guard.** The test checks the Grand Total card only. Pass 2 asked for a general check: no `eq-panel` class string with a dark `bg-*-500+` fill unless its text is light. A grep over `src/components` for `eq-panel[^"'`]*\bbg-[a-z]+-(5|6|7|8|9)00` is cheap.
- **N-P3-22. Card click edges.**
  - The RowActions dropdown has no `role="menu"`. A click on its 4px padding, or on the gap between items, counts as a card click and opens the inquiry. Add `role="menu"` (the selector already ignores it) or `data-row-click="ignore"`.
  - While the card is hovered, its `transform` makes it a stacking context, so the open menu's `z-20` is confined to the card. Today no later sibling is positioned, so the menu still paints on top. A positioned element added to the next card would cover it. Worth a look in the walk-through.
  - A click on the card body while the menu is open first closes the menu (window `mousedown`), then opens the inquiry. That is acceptable.
- **N-P3-23. The Version column is aligned as a figure.** In the staff register, `versionNo` has `dataType: 'number'` (`inquiryFieldManifest.ts:70`), so `isFigureColumn` right-aligns it with `eq-num`. It now holds the text "V2 · Current", which should be left-aligned like other labels. Exclude `versionNo` in `isFigureColumn` (`CommercialInquiryList.tsx:48-50`).
- **N-P3-24. Export details.**
  - The customer quotations Excel "Version" column is 10 wide, and "V2 · Superseded" is 15 characters. Widen it to about 16.
  - The staff CSV is written without a UTF-8 BOM, so Excel on Windows may show "·" as "Â·". The Offer column already had this.
- **N-P3-25. The R2 test reads the source.** It checks the JSX text of the card tag and the helper in isolation. A `renderToString` of the cards view with a click simulation would be sturdier (same family as N-P3-9 and N-P3-16).
- Still open and non-blocking: N-P3-2, N-P3-3, N-P3-5, N-P3-6, N-P3-8, N-P3-9, N-P3-10, N-P3-11, N-P3-12, N-P3-15, N-P3-16, N-P3-17, N-P3-18 (owned in the follow-up record) and N-P3-14 (recorded as an open decision). N-P3-19 is closed with R1.

## Phase 3 review (pass 4)

Reviewer: independent reviewer (opus).
Commit reviewed: `9ac0364` ("Phase 3: fixes from third review"), checked against S1 and S2 from pass 3. I also checked that it breaks nothing approved earlier. Plan: item 10 and its "Done when" checks, with items 9 and 11 for context.

Checks run:
- `npx tsc --noEmit`: 40 errors, the same as the baseline. One is in a file this commit touches, `CommercialInquiryDetail.tsx(3465)` (`commercialPricingStatus`). It is far from the changed lines (87 and 4244) and the count did not move, so it is a baseline error.
- `npx tsx --test` passed with no failures:
  - designLayer: 23 pass, including the new S2 guard
  - customerInquiryListPresentation: 10
  - customerInquiryDetailPresentation: 14
  - inlineDrumOptimize: 5
  - screenRules: 4
  - flowASendToSales: 3
  - customCableFlow: 13
  - confirmInquiryDrumPlanFromSchedule: 11

  These are all the tests that grep `CommercialInquiryList.tsx` or `CommercialInquiryDetail.tsx`.
- The commit has no server change and does not change `package.json`. Its edit to this review file only adds the pass 3 section; no reviewer text was changed. I did not build, and `dist/` was not touched.

### Verdicts

| Item | Verdict |
|---|---|
| 9.1 The card leads with the number | APPROVED |
| 9.2 Stage colour on the card, not only the pill | APPROVED (open decision on the token pairs still recorded) |
| 9.3 One radius, one panel padding, one shadow | APPROVED |
| 9.4 The motion layer, CSS only | APPROVED |
| 9.5 Calmer tables | APPROVED (see F1: the fix there also keeps the register calm) |
| 10 Screen design rules | FIX REQUIRED (one line: F1) |
| 11 Every list-or-card screen opens on the list | APPROVED |

**S2: closed.**
- `CustomerInquiryList.tsx:1131`: the expand panel now renders `<VersionLabel version={inquiry} />`, so it matches the row's "V2 · Current".
- The `portalVersionLabel` import is gone from `CustomerInquiryList.tsx` and `CommercialInquiryDetail.tsx`. No screen file calls `portalVersionLabel(` any more; only its definition in `inquiryPortalLifecycle.ts` and its own test remain.
- The new guard test (`designLayer.test.tsx`, "S2: no screen in scope builds its own version text") checks the three files for `portalVersionLabel(` and for the `V${row.versionNo` suffix.

**S1: closed, with one wrong filename (non-blocking, N-P3-26).** `inquiry-versioning-followups.md:14-17` adds rows with targets for:
- (a) the customer ActionBar with one primary action
- (b) the customer files in item 10's scope
- (c) the Technical Office S1, S3, S5 and S6 loading cards and the S2 "Loading queue..." row, owned by Phase 4 item 12
- (d) the two version-text spots, now marked done

The open-decision list also records N-P3-20. Every deferred part of item 10 now has an owner and a target.

**Regression check on the two extra version changes in this commit:**
- **Cancelled-version note (`CommercialInquiryDetail.tsx:4244-4245`): no regression.** The banner renders only when `portalLifecycleFromInquiry(inquiry) === 'CANCELED'` (`:2759`). It now reads, for example, "[V2 · Superseded] This version was canceled (Superseded by V3 on …)." or "[V2 · Cancelled] This version was canceled (By User).". `Badge` renders a `span`, so the markup inside `<p>` is valid. The badge reads Superseded or Cancelled from `inquiryVersionState`, which matches the subtitle. One wording point is in N-P3-27.
- **Staff register number cell (`CommercialInquiryList.tsx:567`): regression. See F1.** The old " - V{n}" suffix is now a full `VersionLabel` badge after the number button. In `INQUIRY_LIST_COLUMNS`, the Version column (`versionNo`) is `defaultVisible: true` at `displayOrder: 2`, directly after Inquiry No. (`inquiryFieldManifest.ts:70`), and it renders `inquiryVersionLabel(inquiry).text` (`CommercialInquiryList.tsx:211-213`). So every row of the staff register now shows "V2 · Current" twice, side by side: once as a coloured pill in the number cell and once as text in the Version column. The number column also gets wider (`whitespace-nowrap`). Pass 3 offered two options for this spot: drop the suffix because the Version column already shows the label, or record it. The commit made the label appear twice instead.
- The `isFigureColumn` change (`versionNo` is text now, so it is left-aligned) closes N-P3-23. The Excel Version width of 16 closes the first half of N-P3-24. Both are correct.
- The card click (R2), the expand panel and `shouldOpenOnRowClick` are unchanged. The badge in the register cell is a plain `span`, so a click on it opens the row, the same as a click on any other text in the cell.

**10: FIX REQUIRED (one line).**
- The "Done when" check "the version label comes from one shared piece" now holds on every screen in scope.
- The skeleton, ActionBar and loading parts are deferred, each with an owner and a target, as agreed in pass 2.
- What stops approval is F1 only. It is a 10.4 ("simple to scan") and 9.5 regression that this commit introduced.

**9.1-9.5 and 11:** unchanged by this commit apart from the register cell in F1. All are restated APPROVED.

### FIX REQUIRED

1. **F1** `src/components/inquiry-quotation/CommercialInquiryList.tsx:567`: remove `<VersionLabel version={row} className="ms-1.5" />` from the Inquiry No. cell, and the `VersionLabel` import at `:38` if it is then unused. The Version column beside it already gives the shared label, so the S2 guard still holds. If the owner would rather keep the pill in the number cell, the alternative is `defaultVisible: false` on `versionNo` in `inquiryFieldManifest.ts:70`. In that case, check that the CSV export still carries the version (it uses `visibleColumns`). Update the "Version text built on screens" row in `inquiry-versioning-followups.md:17` to say what was done. One assertion would hold this: the `inquiryNumber` branch contains no `VersionLabel`.

### Non-blocking notes

- **N-P3-26. Wrong file in the S1 row.** `inquiry-versioning-followups.md:15` lists `CustomerInquiryList.tsx`. The plan's nine customer files include `src/components/customer/CustomerInquiryDetail.tsx` instead. That file is an 18-line wrapper around `CommercialInquiryDetail` with `portalMode="customer"`, so the row at `:12` ("inquiry detail") and the ActionBar row already cover it in practice. Swap the name, or add it so the list has ten files.
- **N-P3-27. Two spellings in one line.** The cancelled note reads "[V2 · Cancelled] This version was canceled". The shared label says "Cancelled" (`inquiryVersioning.ts:104`, `:116`) and the sentence says "canceled". Pick one spelling for the app. The rest of the shared text uses "Cancelled".
- **N-P3-28. Version text the guard does not catch.**
  - `CommercialInquiryList.tsx:233`: the Offer column builds `${quotationNumber} V${latest.versionNo} · ${status}`. This predates Phase 3 (`e0f6ef2`).
  - `CommercialInquiryDetail.tsx:2301`: the copy dialog's sentence "V{n} stays unchanged as history…".
  - `portalCanceledSubtitle` builds "Superseded by V{n}" in the domain.

  These are sentences or composite cells, not version labels, so they do not break 10.3. The guard regex only matches `row.versionNo`. Record them in the follow-up list, or route the Offer cell through `quotationVersionRow` and `inquiryVersionLabel`.
- **N-P3-29. The S2 guard reads the source.** Like N-P3-25, a render check would be sturdier. It is enough for now.
- N-P3-23 is closed. N-P3-24 is half closed: the Excel width is fixed, and the CSV still has no BOM.
- Still open and non-blocking: N-P3-2, -3, -5, -6, -8, -9, -10, -11, -12, -15, -16, -17, -18, -21, -22, -25 (owned in the follow-up record or below the bar), N-P3-14 and N-P3-20 (recorded as open decisions).

## Phase 3 review (pass 5)

Reviewer: independent reviewer (opus).
Commit reviewed: `d80477c` ("Phase 3: fixes from fourth review"), checked against F1 and notes N-P3-26/27/28 from pass 4, and for regressions.

Checks run:
- `npx tsc --noEmit`: 40 errors, the same as the baseline. The only one in a touched file is the known `CommercialInquiryDetail.tsx(3465)` (`commercialPricingStatus`).
- `npx tsx --test src/components/ui/designLayer.test.tsx`: 23 pass, 0 fail. The F1 assertion was added inside the existing S2 test, so the count is unchanged.
- The diff touches only the two screen files (one line each), the guard test, the follow-up list and this review file. Its edit here only adds the pass 4 section, unchanged. No server, `package.json` or `dist/` change. Working tree clean.

### Verdicts

| Item | Verdict |
|---|---|
| 9.1 The card leads with the number | APPROVED |
| 9.2 Stage colour on the card, not only the pill | APPROVED (open decision on the token pairs still recorded) |
| 9.3 One radius, one panel padding, one shadow | APPROVED |
| 9.4 The motion layer, CSS only | APPROVED |
| 9.5 Calmer tables | APPROVED |
| 10 Screen design rules | APPROVED |
| 11 Every list-or-card screen opens on the list | APPROVED |

**F1: closed.**
- `CommercialInquiryList.tsx:545-567`: the Inquiry No. cell now holds only the expander and the number button. The Version column (`inquiryFieldManifest.ts:70`, default visible, order 2) still renders `inquiryVersionLabel(inquiry).text` (`CommercialInquiryList.tsx:213`), so each row shows the version once and the CSV/Excel export is unchanged.
- `designLayer.test.tsx:285-288` slices the `inquiryNumber` branch up to the `customerReference` branch (both markers exist once, at `:545` and `:568`) and asserts no `VersionLabel` in it, with a non-empty check so a renamed marker fails the test rather than passing it.
- `inquiry-versioning-followups.md:18` says what was done.

**Notes from pass 4:**
- N-P3-26 closed: `CustomerInquiryDetail.tsx (wrapper)` is added to the row at `:16` (now ten files).
- N-P3-27 partly closed: the cancelled note now reads "cancelled", matching the shared label. See N-P3-31.
- N-P3-28 closed: the Offer column, the copy dialog sentence and "Superseded by V{n}" are recorded at `:19` with a target.

**Regression check:** nothing else in the register cell changed; the row click, expander and number button behave as before. The cancelled banner change is a single word in text.

### FIX REQUIRED

None.

### Non-blocking notes

- **N-P3-30. Unused import.** `CommercialInquiryList.tsx:38` still imports `VersionLabel`, which is no longer used in that file. F1 asked for it to go if unused. `noUnusedLocals` is off, so it costs no tsc error; remove it with the next touch of the file.
- **N-P3-31. "Canceled" still appears on staff screens.** `CommercialInquiryDetail.tsx:2213` (cancel dialog) and `:2427`, `:2435` (lifecycle tag "Canceled · …") keep the US spelling, while the shared label and the cancelled note say "Cancelled". Fold into the N-P3-28 wording batch.
- Still open and non-blocking: N-P3-2, -3, -5, -6, -8, -9, -10, -11, -12, -15, -16, -17, -18, -21, -22, -24 (CSV BOM), -25, -29 (owned in the follow-up record or below the bar), N-P3-14 and N-P3-20 (recorded as open decisions).

Phase 3 (items 9, 10 and 11) is approved.

## Phase 4 review (pass 1)

Reviewer: independent reviewer (opus).
Commit reviewed: `c3061e2` ("Phase 4: Technical Office dashboard, My work and request pages"), against items 12, 13 and 16 of the plan, item 10 (one primary action, ActionBar, shared pieces) and the general rules (existing API calls and permissions kept, every earlier action still works, extend rather than add endpoints, nothing deleted that must stay).

Checks run:
- `bash /tmp/tscheck.sh`: 40 errors, the same as the baseline.
- `npx tsx --test src/components/technical-office/technicalOfficeWork.test.tsx src/components/technical-office/screenRules.test.tsx src/components/ui/designLayer.test.tsx`: 41 pass, 0 fail.
- `npx tsx --test src/server/technicalOfficeDashboard.db.test.ts` on the scratch database (port 5433): 1 pass, 0 skipped.
- Other tests that read the touched files (`designBomMatchingPanel.test.tsx`, `customCableFlow.test.ts`, `t14T15T18BatchChecks.test.ts`, `t7T8T10BatchChecks.test.ts`): 29 pass, 0 fail.
- API: `GET /technical-office/dashboard/section-head` is extended with `?scope=all` and extra fields; no new endpoint. The assign, transition, chase, escalate and resolve calls are the same functions with the same arguments. The server's assign rule (`customCableWorkflow.ts:171-180`) already refused CABLE_CREATED, so hiding Assign there on S1 removes no working action.
- Earlier actions, checked one by one against the parent commit: S3 (Refresh, Open design workbench, Submit, Approve, Return to engineer, Reject, Chase, Escalate, Cancel, Resolve escalation), the workbench (mode tabs, ticket picker, Build/Edit/Close editor, Send for approval, View approval, BOM form save and cancel, Suggest, Upload, Link, Start from match, Dismiss, Explain differences) and S1 (Assign, Chase, Escalate, open). All are still there. `UploadedCablesCatalogPanel` is byte-identical to the old function.

### Verdicts

| Item | Verdict |
|---|---|
| 12 Technical Office manager: every inquiry sent to the office | FIX REQUIRED (P4-1) |
| 13 Technical Office engineer: opens on My work | FIX REQUIRED (P4-2, P4-3) |
| 16 Technical Office request pages | FIX REQUIRED (P4-4) |

**Item 12.** The Done-when clauses pass. The manager lands on S1 (`TechnicalOffice.tsx:43-50`). S1 lists every request sent to the office by default (`scope=all`, `technicalOfficeMetricsRepository.ts:116-126`), newest first, with sender, sent time, status, SLA and assignee. An inquiry with three requests is one row with "3 requests" and three nested rows (`TechnicalOfficeWorkTable.tsx`, proven against PostgreSQL in `technicalOfficeDashboard.db.test.ts`). A row click opens S3. Assign works from the row through the shared `TechnicalOfficeAssignControl`/`useAssignRequest` that S2 and S3 also use. The KPI cards still count only open requests, and the test checks that. One state-handling bug:

- **P4-1. Stale feedback hides the result of the last action.** `TechnicalOfficeDashboardS1.tsx:104-105` shows `error || assignment.error` and `notice || assignment.notice`, but the two channels never clear each other. `load()` clears only the page `error`, so the page `notice` and `assignment.error` stay until their own next action. Two results:
  - After a Chase, a successful Assign still shows "Chase reminder recorded…" and not "TCR-x assigned."
  - After a failed Assign, a successful Chase or Escalate still shows the old assignment ErrorState, and its own notice is hidden (`feedbackNotice && !feedbackError`).
  
  `TechnicalOfficeDispatchQueueS2.tsx:96-99` has the same pattern (delegation notice against assign notice and error). Fix: clear both channels when any action starts, or keep one feedback state per page. Then the banner always shows the last action's outcome.

**Item 13.** The engineer still lands on My work. S6 uses the same table, shows status and SLA, and has the next step on each row. Two gaps:

- **P4-2. "Opens any of them in one click" fails for an inquiry with several requests.** In My work, two requests of one inquiry are grouped into a collapsed row. A click on that row only expands it (`TechnicalOfficeWorkTable.tsx:78-80`), and the parent row has no actions (`:156`). So the engineer needs two clicks to open either request. Fix: S6 opens with every group expanded, by passing `defaultExpanded` from `TechnicalOfficeMyWorkS6.tsx:91-99`. Also make the table read `expanded[key] ?? defaultExpanded` rather than seeding state once at `:71-73`, so groups that appear after Refresh are expanded too. Add a render test: a two-request inquiry in My work shows both nested rows, each with its next-step button.
- **P4-3. The "most urgent first" test checks a function S6 does not use.** `technicalOfficeWork.test.tsx:108` tests `sortMyWork` (`technicalOfficeWorkPresentation.ts:209`). That function is not called anywhere. S6 orders by `groupWorkByInquiry(items, 'urgent')` (`:197-202`), and no test covers that order. Fix: test `groupWorkByInquiry(..., 'urgent')` (a late inquiry first, then due soon, then the newest), and delete `sortMyWork` or make S6 use it.

**Item 16.** The Done-when clauses pass. S3 and the workbench share `TechnicalOfficeRequestHeader`, which shows the inquiry and request number, the VersionLabel, the customer, status, SLA and the assignee or "Unassigned". Both also share `TechnicalOfficeKeyFacts` (cable, quantity and length, sender and time, deadline) and the collapsible `TechnicalOfficeSection`, placed above the ActionBar. Each page has exactly one primary, chosen by `requestPrimaryAction`, and the other actions are in the ActionBar's "More actions" menu. The destructive ones ask for a reason inline instead of in `window.prompt`. Sections are in the plan's order for the manager on S3 and for the engineer on the workbench. History and messages sit in a collapsed panel at the bottom. `TeDesignWorkbench.tsx` is 211 lines, and `DesignBomMatchingPanel.tsx` is now an 8-line re-export over one file per section, plus hooks. One permission gap:

- **P4-4. The customer-messages tab is shown to every non-engineer, not only to the leaders who may answer.** `TechnicalOfficeRequestDetailS3.tsx:220-223` renders `RequestMessageTabs` when `canManage` (`!engineerOnly`). `RequestMessageTabs.tsx:7-8` says callers render it "only for users allowed to answer the customer". The custom-cable drawer gates it on `canApprove` (`TECHNICAL_OFFICE_MANAGER` or `SYSTEM_ADMINISTRATOR`, `CustomCableQueue.tsx:120`). A supervisor or any other non-engineer who opens S3 now gets a Customer messages tab, and the server answers it with 404 (`customCableRequestRoutes.ts:193-198`). No data leaks, but the permission rule differs from the rest of the app. Fix: gate the tab on the same rule as the drawer, ideally a shared helper, and keep plain comments for everyone else.

### FIX REQUIRED (full list)

- P4-1 `TechnicalOfficeDashboardS1.tsx:51-60,104-105` and `TechnicalOfficeDispatchQueueS2.tsx:96-99`: the feedback banner must show the outcome of the last action.
- P4-2 `TechnicalOfficeMyWorkS6.tsx:91-99` and `TechnicalOfficeWorkTable.tsx:71-80`: a request in a multi-request inquiry must open in one click on My work. Add a test.
- P4-3 `technicalOfficeWork.test.tsx:108` and `technicalOfficeWorkPresentation.ts:209`: test the order S6 actually uses, and remove the unused helper or use it.
- P4-4 `TechnicalOfficeRequestDetailS3.tsx:220`: show the customer-messages tab only to users allowed to answer the customer (the drawer's `canApprove` rule).

### Non-blocking notes

- **N-P4-1. Versions of one inquiry are separate rows.** `groupWorkByInquiry` keys on `inquiryId` (`technicalOfficeWorkPresentation.ts:169`). Each version is its own CommercialInquiry row with its own number, so requests sent for V1 and V2 of one inquiry (one `inquiryGroupKey`) show as two rows on S1 and S6. Each row carries its VersionLabel, so this is not misleading. Item 1 names only items 3 to 7 for the one-inquiry rule. Record it as an open decision, or group on `inquiryGroupKey` with the newest version on the parent row.
- **N-P4-2. The `scope=all` list is capped at the newest 300 requests** (`technicalOfficeMetricsRepository.ts:120-123`). Older inquiries silently drop off "every inquiry sent to the office", and an inquiry cut at the edge shows a short request count. Say "Newest 300" on the screen or page it, and add this to the open decision that already mentions the cap.
- **N-P4-3. S1 rows are not keyboard-openable directly.** The old S1 made the request number a button. Now the number is text and the row has only an onClick. Keyboard users still reach "Open details" through the row menu (and the expander on multi-request rows), so 10.8 is met, but making the number a button again would be one tab stop shorter.
- **N-P4-4. Tests stay static.** The new tests render HTML and match source text. None exercises a row click opening S3, an Assign from a row calling the API, or the menu's reason flow. No DOM test library is installed. A small pure helper for the row-click target (open request or expand), with a test, would cover "a click anywhere on a row opens its details".
- **N-P4-5. Workbench: misleading empty text while editing.** With no cable saved and the editor open, the only action is "Close editor" in the menu. The bar then reads "Nothing is waiting for you on this request." (`TeDesignWorkbench.tsx:88-89,142`) while the engineer is building the cable. The same happens if a cable exists with zero BOM lines, where "Edit cable & BOM" is the real next step but sits in the menu.
- **N-P4-6. S3 Assign for viewers without S1 access.** `useTechnicalOfficeRequest.ts:52` reads the engineer list from the section-head endpoint, which refuses non-S1 users. A non-engineer without S1 access (for example a supervisor) who opens an unassigned request gets an Assign primary with an empty list. S2 already had the same source, so nothing regressed, but the primary is dead for them.
- **N-P4-7. `sentByName` and `inquiryVersion` also reach customers.** The custom-cable `toView` (`customCableRequestRepository.ts:199-200`) feeds the customer's `customer_approve`/`customer_cancel` responses too. The same view already returns `holderName`, so the requester's name adds nothing new in kind. Still, keep the customer projection in mind if that view is ever narrowed.
- **N-P4-8. Small code points.**
  - The new `import` at `customCableRequestRepository.ts:123` sits mid-file. Move it to the top.
  - `technical-office/BomTable.tsx` is a second BOM table beside `custom-cable/CustomCableDrawerSections.tsx:85`. It is extracted unchanged from the workbench, so the duplication predates this commit.
  - S1 now has eight default columns (10.4 says about seven).
  - S2 keeps its own flat row and does not use `TechnicalOfficeWorkTable`. Item 12 asked to reuse the queue's row and assign logic. The assign logic is shared now, but the row is a second design. Record this as an open decision.
  - The detail endpoint still drops the `events` it already loads (`customCableDetailRepository.ts:74`), so S3's run history shows only engineer history. Adding `events` to that response would be an extension, not a new endpoint.
- **Open decisions recorded in Phase 4.** All are reasonable and conservative. The ones that need action are covered above: the S1 click on a multi-request row (accepted for the manager; for My work see P4-2), the 300 cap (N-P4-2) and customer messages on S3 (keep, but see P4-4). The decision to keep Submit available to managers on S3 preserves earlier behaviour and is fine.

## Phase 4 review (pass 2)

Reviewer: independent reviewer (opus).
Commits reviewed: `065e4ff` ("Phase 4: fixes from review") and `be394e8` ("Phase 4: correct the note on customer-visible fields"), read as `git diff c3061e2..HEAD`, plus the whole of Phase 4 (`git diff 0fc827e..HEAD`), against the Done-when checks of items 12, 13 and 16 and the pass 1 fix list P4-1 to P4-4.

Checks run:
- `npx tsx --test src/components/technical-office/technicalOfficeWork.test.tsx src/components/technical-office/screenRules.test.tsx src/components/technical-office/designBomMatchingPanel.test.tsx src/components/ui/designLayer.test.tsx`: 48 pass, 0 fail.
- `bash /tmp/tscheck.sh`: total 40, the same as the baseline.
- No database test was needed. The fixes touch no query.

### Pass 1 fixes

| Fix | Status | Evidence |
|---|---|---|
| P4-1 the banner shows the last action's outcome | Fixed | `TechnicalOfficeDashboardS1.tsx:52-57` `clearMessages()` clears the page error and notice and the assign hook's error and notice. It runs before every `run()` action (`:60`: Chase, Escalate) and before every Assign (`:82`). `TechnicalOfficeDispatchQueueS2.tsx:68-73` does the same, called before a delegation (`:78`) and before an Assign (`:223`). `useAssignRequest` exposes the setters (`TechnicalOfficeAssignControl.tsx:39`). The two sequences from pass 1 now end on the right banner. |
| P4-2 a request in a multi-request inquiry opens in one click on My work | Fixed | `TechnicalOfficeMyWorkS6.tsx:96` passes `defaultExpanded`. `TechnicalOfficeWorkTable.tsx:75` reads `expanded[key] ?? defaultExpanded`, and `:78` toggles from that same value, so inquiries that appear after a Refresh open too, and a first click on an open group closes it. Nested rows open S3 on click (`:182-184`) and carry `renderActions` (`:198`). Test `technicalOfficeWork.test.tsx:110-116` checks the nested rows with `defaultExpanded`. The earlier render test (`:64-82`) already shows a per-request action on each nested row. |
| P4-3 the test covers the order S6 uses | Fixed | `sortMyWork` is deleted, and nothing references it. `technicalOfficeWork.test.tsx:141-146` tests `groupWorkByInquiry(..., 'urgent')`: an older inquiry with a late request comes before a newer on-track one, the late request leads inside its inquiry, and the `newest` order is checked against it. |
| P4-4 customer messages only for users allowed to answer | Fixed | `TechnicalOfficeRequestDetailS3.tsx:221` gates `RequestMessageTabs` on `canAnswerCustomerOnRequest(roleCodes)` (`technicalOfficeWorkPresentation.ts:212-215`). The helper normalises roles the same way as `CustomCableQueue.tsx:79-81` and allows `TECHNICAL_OFFICE_MANAGER` or `SYSTEM_ADMINISTRATOR`, the drawer's `canApprove` rule (`:120`). Everyone else gets plain internal comments (`:225-226`). Tested at `technicalOfficeWork.test.tsx:167-172`. |

The fixes also address pass 1 notes:
- N-P4-2: the limit note shows when the list reaches 300 (`TechnicalOfficeDashboardS1.tsx:169-173`).
- N-P4-3: rows take focus and open with Enter or Space (`TechnicalOfficeWorkTable.tsx:86-92,125-126,180-181`). Key presses on inner controls are ignored, because `keyOpen` acts only when `event.target === event.currentTarget`.
- N-P4-4: `inquiryRowClickAction` is a pure helper, with a test (`technicalOfficeWorkPresentation.ts:221`).
- N-P4-5: the workbench says what is left while editing or before the BOM exists (`TeDesignWorkbench.tsx:38-42,148`).
- N-P4-8: the mid-file import is moved to the top (`customCableRequestRepository.ts:52`).
- N-P4-1, N-P4-2 and S2's own row layout are recorded as open decisions (`inquiry-versioning-followups.md:53-56`).

### Verdicts

| Item | Verdict |
|---|---|
| 12 Technical Office manager: every inquiry sent to the office | APPROVED |
| 13 Technical Office engineer: opens on My work | APPROVED |
| 16 Technical Office request pages | APPROVED |

**Item 12.** All the Done-when checks pass:
- The manager lands on S1, which lists every request sent to the office by default (newest 300, and the screen now says so).
- Each row shows the sender, sent time, status, SLA and assignee.
- Three requests of one inquiry make one row with three nested rows (`technicalOfficeWork.test.tsx:52-82`).
- A click opens the details of a single-request row or a nested row. A click on a multi-request row opens its nested rows. That is a recorded open decision, and a reasonable one: there is no Technical Office page for a whole inquiry.
- Assign works from the row through the shared control, and its banner now reports the last outcome.

**Item 13.** All the Done-when checks pass:
- The engineer lands on My work.
- Each row shows status and SLA.
- The order is most urgent first, and it is now tested on the function S6 uses.
- Every request opens in one click, because My work opens every inquiry, the ones that arrive on Refresh included, and each nested row opens S3 and carries its next-step button.

**Item 16.** No change since pass 1, apart from:
- the customer-messages gate (P4-4, now the drawer's rule);
- the workbench idle text.

`TeDesignWorkbench.tsx` is 217 lines, and `DesignBomMatchingPanel.tsx` is 8. The fixes remove no action.

**New bugs from the fixes.** None found. The expansion state, the toggle, the keyboard handler and the cleared banners behave as intended. Three side effects were checked:
- Inner buttons and menus still keep their own clicks (`rowClick.ts` `shouldOpenOnRowClick`).
- Space on a focused row does not scroll the page (`preventDefault`).
- The S2 assign handler only gained the clear call.

### Remaining notes (all non-blocking)

- **N-P4-9. The corrected customer-fields note is not quite right.** `inquiry-versioning-followups.md:59-60` (from `be394e8`) says customers read their requests only through the whitelisted customer view. But `POST /:id/customer_cancel` (customer-only, `customCableRequestRoutes.ts:352-358`) and `POST /:id/customer_approve` (`:341-346`) answer with the staff `toView` (`customCableRequestRepository.ts:174-201`). That view now includes `sentByName` and `inquiryVersion`. The exposure is small: the sales person's name, and the version number, current flag, status and portal lifecycle (`inquiryVersionRef.ts`). The same response already carried `holderName`. Either reword the note or project those two responses through the customer view. This is the same point as pass 1's N-P4-7.
- **N-P4-10. The Assign note claims slightly more than the code shows.** `inquiry-versioning-followups.md:57-58` says users who cannot read the section-head dashboard "are not given Assign by the server either". The server's assign rule is `canDistributeWork` (`customCableWorkflow.ts:172,395`, `customCableRequestRepository.ts:715`). S1 access is `isS1AuthorizedActor`: an administrator, a Technical Office manager or a Technical Office org supervisor or manager (`orgHierarchyConcurrency.ts:150-166`). The two sets mostly agree, but they are not the same check. A non-engineer Technical Office user outside an org team can still pass `canDistributeWork` and get an empty list. Nothing regressed (pass 1 N-P4-6). Only the note's wording is too strong.
- **N-P4-11. Refresh and the scope switch keep an old success notice.** `load()` clears only the page error (`TechnicalOfficeDashboardS1.tsx:35`). After an action, a manual Refresh or a change between "All sent" and "With the office now" leaves the last notice in place. This is acceptable, because it is still the last action's outcome. Clearing the notice when the scope changes would be tidier.
- **N-P4-12. The 300 limit is defined twice.** The client constant `SECTION_HEAD_ALL_SCOPE_LIMIT` (`technicalOfficeWorkPresentation.ts:218`) duplicates the server's `take: 300` (`technicalOfficeMetricsRepository.ts:123`). If one changes, the note is wrong. A shared constant, or a `truncated` flag in the response, would keep them in step. The open list (`:92`, oldest-updated first) has the same 300 cap and no note. That is unlikely to matter in practice.
- **N-P4-13. The focusable rows have no role or accessible name.** The `<tr tabIndex={0}>` rows open on Enter or Space, but a screen reader announces them only as table rows. An `aria-label` such as "Open TCR-12" on the request rows would say what Enter does.
- **N-P4-14. Test gaps.**
  - The urgent-order test covers late against on-track, but not "due soon" (`AT_RISK`) between them.
  - The P4-1 test matches source text only. No test drives the two sequences from pass 1.
  - The S2 `onAssign` block's indentation is off (`TechnicalOfficeDispatchQueueS2.tsx:222-225`). It is cosmetic.
- **Open decisions.** All the Phase 4 open decisions (`inquiry-versioning-followups.md:32-61`) are reasonable and conservative. The new entries are customer messages limited to managers and administrators, the limit note, S2 keeping its own row, two versions as two rows, and keyboard opening. Two of them need their wording corrected, as N-P4-9 and N-P4-10 say. Neither changes behaviour.

### FIX REQUIRED

None.

Phase 4 (items 12, 13 and 16) is approved.

## Phase 5 review (pass 1)

Commit `5e356b7` (items 14 and 15), on `feature/inquiry-versioning`.

**Checks run**
- `npx tsx --test src/domain/salesPath.test.ts src/components/technical-office/technicalOfficeWork.test.tsx src/domain/inquiryProcessResolver.test.ts`: 44 pass, 0 fail.
- `bash /tmp/tscheck.sh`: total 40, with no per-file change against the base.
- `npx vite build --outDir /tmp/vite-review`: succeeds. The only warning is the usual chunk-size one.
- `src/server/salesCreatedStandardPath.db.test.ts` was read, not run, because the full suite is using the scratch database. Its static part (no test-customer names in `src`, and `createInquiry` calling `inquiryProcessForCreator`) agrees with my own grep. The DB tests and the other DB tests that create inquiries (for example `t3AndT4BatchChecks.test.ts`) are covered by the full `npm test` run.

### Item 15: the Standard path is "sales creates it". FIX REQUIRED

**What I checked**
- **The rule.** `inquiryProcessForCreator` (`src/domain/inquiryProcessResolver.ts:87-93`) returns `STANDARD_WORKFLOW` / `CREATED_BY_SALES` for any user who is not a customer. A customer keeps the process resolved for its customer.
- **The create paths.** `createInquiry` (`src/server/commercialRepository.ts:253-254`) and `createV2Inquiry` (`src/server/v2InquiryConfigurationRepository.ts:408`) both use it. Every staff route that creates a new inquiry goes through these two:
  - RFQ Intake and Inquiries & Quotes "New", through `POST /api/inquiries` (`commercialRoutes.ts:423`);
  - CRM opportunity → inquiry (`crmRoutes.ts:176`);
  - V2 create (`v2InquiryConfigurationRoutes.ts:170`).
- **Other inserts.** The other `commercialInquiry.create` calls are copies, not new inquiries: copy-as-new (`inquiryPortalLifecycleRepository.ts:316-330`), copy to new version (`:476`) and the archive snapshot (`:836`). They keep the source's process.
- **The configuration channel.** It still follows the customer's own resolution (`commercialRepository.ts:268-273`), so a sales-created Eland inquiry is `STANDARD_WORKFLOW` + `V2_CONFIGURATION`. That pairing already existed for customers with an explicit Standard classification. Nothing else reads `inquiryProcessSource` to make a decision: `CREATED_BY_SALES` is only stored, audited and labelled (`inquiryProcessResolver.ts:182,195`). `readInquiryProcessFromMetadata` accepts it.
- **Screens.** `CommercialInquiryDetail.tsx:1008-1013` picks VIP from the inquiry, not the customer. The Sales Requests badge uses the TCR or inquiry process (`salesWorkbenchView.ts:37-38`).
- **The test customer.** Its name, code and constants appear only in `customerMigration.ts` (seeding) and `safeDisplayLabels.ts`. No code picks a path from it, and its data is untouched, as decision E requires.
- **Tests.** Both cases are covered. In `salesCreatedStandardPath.db.test.ts:79-108`, a sales user's inquiry for a VIP (Eland-like) customer runs Standard and a plain customer's does too, while the VIP customer's own inquiry still runs VIP fast track. A unit test without the database covers `inquiryProcessForCreator`.

**P5-1 (blocking): the offer PDF still treats a sales-created Eland inquiry as VIP, by customer name.**

`src/server/v2InquiryConfigurationRoutes.ts:871-874` sets:

```
isVip = inqMeta.inquiryProcessCode === 'VIP_FAST_TRACK' || customerName.includes('eland')
```

It then skips the two customer gates for VIP:
- "Draft commercial offers are internal only" (`:876`);
- "Quotation PDF is available after issue" (`:882`).

It also renders the PDF with `vipFastTrack: true` (`:886-888`).

Before Phase 5 every Eland inquiry was VIP, so the name test changed nothing. Now:
- a sales-created Eland inquiry is `STANDARD_WORKFLOW`;
- it is on the V2 channel, so `loadV2InquiryScoped` serves it;
- it belongs to Eland's customer master, so an Eland customer user passes the ownership check.

That user can therefore download the draft or unissued offer PDF before Sales has approved and issued it. This goes round the Standard path's Sales approval step, against "a sales user's New inquiry runs the Standard path for every customer, Eland included". It is also VIP behaviour picked from a customer's name.

**Fix.** Decide `isVip` from the inquiry's recorded process, with `readInquiryProcessFromMetadata(inqMeta)?.processCode === 'VIP_FAST_TRACK'` or the same check `canCalculateInquiry` uses. Keep the Eland-name fallback only when the inquiry has no `inquiryProcessCode` (older records). Add a test: an inquiry with `STANDARD_WORKFLOW` / `CREATED_BY_SALES` and customer name "Eland …" must not count as VIP for this route. The route can be tested through a small exported helper, as `salesPath.ts` does.

**Notes (non-blocking)**
- **N-P5-1. Copy as new is not covered.** When a staff user copies a customer-created VIP inquiry as new, the new inquiry keeps VIP fast track: `commercialMetadataForCopy` keeps `inquiryProcessCode`/`Source`, `inquiryPortalLifecycleRepository.ts:321`. The same happens the other way round when a customer copies a sales-created one. That is the conservative reading ("New inquiry" means RFQ Intake or New), but it is not listed under the Phase 5 open decisions. Add one line there.
- **N-P5-2. The CRM account card still describes a VIP customer as "Workflow A (VIP self-service)"** (`src/components/crm/CrmWorkspace.tsx:129`). The CRM "create inquiry" from that page now always runs Standard (`crmRoutes.ts:176`). The label describes the customer, so it is not wrong, but a hint like the one RFQ Intake now has would avoid confusion.
- **N-P5-3. The metal-price test was changed.** `marketMetalPriceDefaults.test.ts:242-244` was switched from a sales actor to a customer actor to keep the VIP header-override case. This is correct under the new rule and is recorded as an open decision.
- **Open decisions** (`inquiry-versioning-followups.md`, "Open decisions recorded in Phase 5", item 15 entries). All are reasonable and conservative:
  - the channel still follows the customer;
  - VIP-only features are no longer offered on sales-created VIP-customer inquiries, which is a direct consequence of the decided rule;
  - the seeded Standard customer and its data are kept, as decision E says;
  - the RFQ Intake wording changed.

### Item 14: Sales, one path. APPROVED

**What I checked**
- **A row opens in place.** A Sales Requests row opens the drawer (`src/components/sales/SalesWorkbench.tsx:119-126`). Clicks on the row's own controls do not, and Enter does. `SalesQuotations.tsx` is unchanged, and no tab jump is needed for the path.
- **One primary action that follows the state.** `salesPrimaryStep` (`src/domain/salesPath.ts:34-42`) picks it and the drawer applies it through `placed()` (`SalesRequestDrawer.tsx:206-217`). I checked every branch against the actions' `hidden` rules, and the chosen action is always visible:
  - `take`: `hidden: !canTake`;
  - `notify_customer`: shown when ready cables exist;
  - `approve_issue`: its hide rule cannot fire once the `notify_customer` branch did not;
  - `confirm_and_send_so`: shown when accepted and not yet sent;
  - `open_sales_order`: shown whenever an order exists.
  At most one primary button shows. `kind: 'accent'` is gone and the test counts one `kind: 'primary'`.
- **Nothing became unreachable.**
  - Take, Approve, Revise (V2), Notify, Create SO & send, Open Order Release and Open full inquiry are in the bar or in "More actions".
  - Generate draft, Return to customer, Confirm SO only, Mark won/lost and Send back to Costing/TO are still in the footer (`:474-540`).
  - The inquiry page's two Create Sales Order buttons are unchanged.
- **One create flow.** `useSalesOrderCreate` (`src/components/inquiry-quotation/useCreateSalesOrder.ts:14-41`) is used by `useCreateSalesOrder` (`:54`) and by the drawer (`SalesRequestDrawer.tsx:96,201,291`). No component calls `createSalesOrderForInquiry` any more. `CommercialFulfillmentWorkspace.tsx` has no inquiry/quotation-to-order create, only Direct MTS. The unused `createSalesOrderFromQuotationApi` hits the same server use case (`salesOrderCreationService.ts:143-157`).
- **Finding the order on Sales Orders.** `open_sales_order` navigates to `/internal/sales-orders?view=orders&id=<id>` (`salesPath.ts:45-47`, `SalesRequestDrawer.tsx:304-310`). Each step resolves:
  - `/internal/sales-orders` maps to the `sales_orders` tab (`src/app/shellRoutes.ts:121`);
  - `App.tsx:258-259` renders `CommercialFulfillmentWorkspace` for `salesQuotations` users;
  - the page reads `view` and `id` from the URL (`CommercialFulfillmentWorkspace.tsx:60-61,98-100`);
  - `OrdersPane` shows `SalesOrderDetailView` for that id (`:205-213`), which loads it with `getSalesOrderApi` (`:325`).
- **Tabs (decision D).** No tab was removed. The tab list and the removal candidate (Custom Cables Ready for Sales) are recorded under open decisions. That is reasonable.

**Notes (non-blocking)**
- **N-P5-4. The drawer ignores the shared hook's own state.** It passes `onCreated: () => undefined` and does not read the hook's `busy`/`error`, relying on `step()` instead. This works, because `createFor` re-throws. It is a little redundant.
- **N-P5-5. The return-to-customer confirm is styled primary.** The confirm button in that sub-form uses `BTN_PRIMARY` (`SalesRequestDrawer.tsx:438`), so while that form is open two primary-styled buttons can show. It is a confirm in a sub-form, so this is acceptable.
- **N-P5-6. Approve on a Version A inquiry is unchanged.** On a Version A (non-V2) inquiry in the Sales list, `approve_issue` (now primary) still goes through the V2 quotation API (`approveAndIssueQuotation` creates a V2 draft). This behaviour was already there; only the button's prominence changed. It is worth a follow-up, since sales-created inquiries for customers with no classification stay on Version A (Phase 5 open decision).
- **N-P5-7. Notification links still open Inquiries & Quotes.** `?inquiry=` links are recorded as an open decision. That is conservative and fine.

### FIX REQUIRED

1. **P5-1** (item 15), `src/server/v2InquiryConfigurationRoutes.ts:871-874`. Decide VIP for the offer-PDF gates from the inquiry's recorded process instead of the customer name "eland". Keep the name fallback only for inquiries that have no `inquiryProcessCode`. Add a test showing that a sales-created (`STANDARD_WORKFLOW` / `CREATED_BY_SALES`) Eland inquiry gets the Standard gates: no draft PDF for the customer, and no PDF before issue.

Item 14 is approved. Item 15 needs fix P5-1.

## Phase 5 review (pass 2)

Commit `f0578cc` (fixes from pass 1) on top of `5e356b7`, on `feature/inquiry-versioning`.

**Checks run**
- `npx tsx --test src/domain/salesPath.test.ts src/domain/inquiryProcessResolver.test.ts`: 25 pass, 0 fail.
- `source /tmp/dbenv-branch.sh && npx tsx --test --test-concurrency=1 src/server/salesCreatedStandardPath.db.test.ts` (scratch database): 6 pass, 0 fail, none skipped. This includes the three PostgreSQL cases and the new offer-PDF case.
- `bash /tmp/tscheck.sh`: total 40 (limit 40).
- Full suite, from the implementer's run (`/tmp/cmp-p5.txt`): 40 failed files before and after, no new failures and none fixed. These are the same environmental failures as the base.

### Item 15: the Standard path is "sales creates it". APPROVED

**P5-1 is fixed.**
- `isVipFastTrackOffer` (`src/domain/inquiryProcessCommands.ts:44-53`) decides from `readInquiryProcessFromMetadata`. When the inquiry has a recorded process (`VIP_FAST_TRACK` or `STANDARD_WORKFLOW`), only that process counts. The Eland-name rule is used only when nothing is recorded (`inquiryProcessResolver.ts:175`).
- The offer PDF route uses it (`src/server/v2InquiryConfigurationRoutes.ts:871-875`). A sales-created Eland inquiry (`STANDARD_WORKFLOW` / `CREATED_BY_SALES`) therefore gets the Standard rules:
  - the customer is refused the draft (`:877`);
  - the customer gets no PDF before issue (`:883`);
  - the PDF is rendered without `vipFastTrack` (`:886-889`).
- `quotation.inquiry` is always loaded: `getV2CurrentQuotation` includes `inquiry: true` (`v2QuotationRepository.ts:269`), so the metadata is there.
- Recorded VIP inquiries behave as before. The old `inqMeta.inquiryProcessCode === 'VIP_FAST_TRACK'` case is kept.
- The test `salesCreatedStandardPath.db.test.ts:37-50` covers four cases:
  - sales-created "ELAND Cables" is not VIP;
  - Eland's own VIP inquiry is VIP;
  - an older inquiry with no recorded process falls back to the name;
  - a non-Eland name is not VIP.
  It also checks that the route calls the helper and no longer contains `includes('eland')`.

**No other place grants VIP-only behaviour from an "eland" name.** I grepped `eland` case-insensitively across `src`, leaving out tests and seed or migration data. None of the hits picks an inquiry's process or opens a VIP-only gate for a sales-created Standard inquiry:
- `inquiryProcessCommands.ts:52`: the legacy fallback above. It applies only when an inquiry has no recorded process. Every new inquiry records one (`commercialRepository.ts:254`, `v2InquiryConfigurationRepository.ts:408`).
- `src/app/shellRoutes.ts:310-318` (`isElandCustomer`): the logged-in customer's tab allowlist. It restricts tabs and does not look at an inquiry. Unchanged since the base.
- `src/services/inquiryQuotationHomeService.ts:64-119`: simplifies the status labels and filter list for the logged-in Eland customer. It only changes what is displayed and grants no action. Unchanged since the base.
- `src/server/technicalClarificationRoutes.ts:30`: a fallback customer id for clarification threads. It has nothing to do with VIP. Unchanged since the base.
- `customerShippingCostRepository.ts:659`, `customerDeliveryCombination.ts`, `customerShippingCost.ts`: Eland's delivery and shipping master data, keyed by customer. This is pricing data, not a process choice.
- Identity and demo users (`identityService.ts`, `mockUsers.ts`, `loginRoutes.ts`), Cable Master "Eland Item Number" fields, cost-sheet import names, the costing regression list, the customer-tour storage keys, `ElandProcessFlowDiagram.tsx`, and comments (`inquiryProcessResolver.ts:82-83`, `v2InquiryConfigurationRoutes.ts:871`): names, data or text only.

I also checked the VIP decisions that do not use the name. They all read the inquiry's recorded process or the TCR process:
- `CommercialInquiryDetail.tsx:1008-1013`;
- `salesWorkbenchView.ts:37-38`;
- `commercialRepository.ts:2456`;
- `vipCalculateService.ts:190,213`.

The two places that read the customer default only label the customer: `RfqIntakeWorkspace.tsx:118,234` and `crmRoutes.ts:87,128`.

**Done-when still holds.**
- A staff user's new inquiry runs Standard for every customer (`inquiryProcessResolver.ts:87`, used at `commercialRepository.ts:254` and `v2InquiryConfigurationRepository.ts:408`).
- The VIP customer's own inquiry stays VIP fast track.
- No code picks the path from the Standard test customer. The static test at `:52` passes.
- Both cases are tested (`:98`, `:109`, `:115`).
- The test customer's data is untouched (decision E).

**Open decisions.** The three added entries are reasonable:
- copy to new version keeps the process;
- older inquiries keep the Eland-name fallback for the offer PDF;
- the CRM card wording changed.

**Notes**
- **N-P5-8 (non-blocking).** Pass 1's N-P5-1 was about "Copy as new" (`copyInquiryAsNew`, `inquiryPortalLifecycleRepository.ts:316-330`), which creates a new inquiry number and keeps the source's process. The entry that was added covers "Copy to new version", a different operation. The behaviour is the conservative reading and pass 1 accepted it. Still, add one line under the Phase 5 open decisions, for example: "Copy as new keeps the source inquiry's process; a staff user's copy of a VIP inquiry stays VIP."
- **N-P5-9 (non-blocking).** The legacy fallback means an older Eland inquiry with no recorded process still counts as VIP for the offer PDF, even if sales created it. This is what happened before Phase 5, and it is recorded as an open decision. If such records exist, a one-off metadata backfill would remove the last name-based rule.
- **N-P5-10 (non-blocking).** The CRM card text (`CrmWorkspace.tsx:129`) is long for a one-line subtitle. It is a wording matter only.

### Item 14: Sales, one path. APPROVED (unchanged)

`git diff --stat 5e356b7 f0578cc` touches none of the item 14 files:
- `src/components/sales/*`;
- `src/domain/salesPath.ts`;
- `src/components/inquiry-quotation/*`.

`salesPath.test.ts` still passes. The pass 1 approval and notes N-P5-4 to N-P5-7 stand.

### Verdict

- Item 14: **APPROVED**.
- Item 15: **APPROVED**. P5-1 is fixed.
- No fixes are required. N-P5-8 to N-P5-10 are non-blocking.

## Phase 6 review pass 1

Date: 2026-12-16. Commit `d905251` ("Phase 6"), on `feature/inquiry-versioning`.

**Checks run**
- `npx tsx --test src/components/common/phase6DrumToleranceAndRowOpen.test.tsx`: 10 pass, 0 fail.
- `bash /tmp/tscheck.sh`: total 40, with no per-file change against the base.
- Mutation check, run in a scratch copy and not in the repo: the `onRowsChange` wrapper in `DrumSelectionWorkflowPanel.tsx:184` was replaced with a plain pass-through. "the panel sends drum lines it creates with the line tolerance" then fails, so that test does exercise the fix.
- The full `npm test` was not run, because another run was in progress.

### P6-1: Cable Type and Application columns removed. APPROVED

- `CustomerInquiryList.tsx:705-725`: the header now has 8 cells (checkbox, Inquiry No., Created Date, Project, Quantity, Status, Last Updated, Actions). Each row has 8 cells.
- The expanded row's `colSpan` is 8 (`:793`), so the layout stays consistent. No other `colSpan` in that table needed a change.
- The card view never showed these columns. The open decisions are accurate:
  - the Cable Type filter is kept (`:383-389`);
  - the CSV export still includes both columns (`customerInquiryListPresentation.ts:375-376`);
  - the staff register (`INQUIRY_LIST_COLUMNS`, `inquiryFieldManifest.ts:68-83`) never had either column.

### P6-2: drum tolerance follows the line tolerance. FIX REQUIRED

**What works**
- Every schedule the panel emits goes through the wrapper at `DrumSelectionWorkflowPanel.tsx:184`. That covers:
  - add line (`:1096`);
  - automatic plan (`:764`, `:841`, via `onRowsChangeRef`);
  - equal drums and distribute rest (`:885`, `:898`, `:1024`);
  - row edit and remove (`:1289`, `:1296`);
  - the manual drum auto-pick (`:619`).
- Saved rows are rewritten on open by the effect at `:246-251`. That effect is skipped when `readOnly` is true, and the modal passes `readOnly` for non-editable and superseded versions (`CommercialInquiryDetail.tsx:4223`).
- The two inputs are `readOnly` and show a tooltip (`DrumCuttingScheduleTable.tsx:447-448`, `:477-478`).
- A line with no tolerance returns its rows unchanged and stays editable.
- **No render loop.** `applyLineToleranceToDrumRows` returns the same array when nothing changes. The parent (`InquiryDrumPlanWorkflow.tsx:180-184`) stores what it is given, and `toleranceKey` absorbs the new `tolerance` object the parent creates on each render. The server round trip also converges: confirm stores `drumTolerancePercent = max(+,−)`, and `scheduleToRows` maps it back to `+`, which is the value the helper writes.

**FIX REQUIRED: the modal's own confirm overwrites the line tolerance it is meant to follow.**
- The panel confirms with `cableTolerancePercent: cableTol`, and `cableTol` is a hard-coded 0 (`DrumSelectionWorkflowPanel.tsx:370`, `:445`).
- `confirmInquiryDrumSchedule` takes any finite value it receives (`src/server/commercialRepository.ts:1486-1489`). It then writes that value onto the line itself (`:1543-1544`, "Persist schedule cable tolerance on the line").
- So every confirm from this modal with changed rows sets the line's `+` tolerance to 0. The `−` value in `configurationPayload.cableToleranceNegativePercent` is kept.
- Phase 6 makes this happen when the modal is simply opened:
  1. A line has line tolerance ±2% and a confirmed plan saved at 0%.
  2. The effect at `:246` rewrites the rows to 2/2, so `rowsNeedPersist` is true.
  3. Auto-confirm fires once `technicalPlanValid` is true.
  4. The server writes `cableTolerancePercent = 0` on the line.
  5. After the reload, the line shows "+0% / −2%" in the Cables & Requirements table, and the drum lines are rewritten to +0/−2.
- The user's line tolerance is lost and the drum lines do not carry the value they set. This breaks "carries into every drum line … and stays fixed once set there". The bug existed before Phase 6 for confirms after a manual edit, but Phase 6 now triggers it just by opening the modal.
- **Fix, either of:**
  - the panel sends the line's `tolerance.plusPercent` when it is set and omits the field otherwise;
  - or `confirmInquiryDrumSchedule` stops writing `cableTolerancePercent` onto the line when the line already has one.
- Add a test that confirming from the modal leaves the line tolerance (`+` and `−`) unchanged.

### P6-3: rows open on click. APPROVED

All rows use `shouldOpenOnRowClick`:
- customer inquiry table (`CustomerInquiryList.tsx:732-743`);
- customer quotation table (`:906-918`);
- staff register (`CommercialInquiryList.tsx:531-540`);
- earlier-version rows (`InquiryVersionRows.tsx:99-106`);
- V2 inquiry list (`V2CustomerInquiryViews.tsx:294-305`);
- V2 quotation list (`V2CustomerQuotationsPage.tsx:99-110`).

Focusable rows open on Enter only when the row itself has focus. `Tr` passes the props through (`ui/Table.tsx:26`).

Regressions checked:
- The version expander is a `<button>` that also calls `stopPropagation`, so it still only toggles.
- A V2 row's `<Link>` is an `a`, so the row ignores the click and the link navigates once.
- Checkboxes, buttons and the row menu items are controls.
- The earlier-version table sits in a separate `<tr>` with no handler, so a click on a version row does not also open the parent inquiry.

### P6-4: one row per inquiry. APPROVED

- The change was made in Phase 2 (`ec9a76a` removed `includeVersions: true` from the customer fetch). The server defaults to `isCurrent = true` (`commercialRoutes.ts:139-140`).
- Both version-creating paths clear `isCurrent` on the old row (`inquiryPortalLifecycleRepository.ts:474`, `:858`).
- Phase 6 adds only a regression guard and the open-decision note. The note's explanation of the screenshot (an earlier build) fits the code, but it is an inference and was not checked on the deployed build.

### Non-blocking notes

- **N-P6-1.** `applyLineToleranceToDrumRows` (`drumScheduleSummary.ts:126`) uses `plus = plusPercent ?? minusPercent`. `formatLineTolerance` and `summarizeDrumSchedule` treat a missing `+` as 0. A line with only `−` stored (which the editor never produces, but old data can) would show "+0% / −2%" while its drum lines get +2. Using `plusPercent ?? 0` would match the display.
- **N-P6-2.** Opening the modal on an editable inquiry now reconfirms a confirmed plan whose drum tolerances differ from the line's. That marks the line's costing `STALE` (see `drumScheduleReconfirm.test.ts:112`). The open decision says the line "is then saved with it" but does not mention the costing effect. Add that so the product owner knows.
- **N-P6-3.** `autoConfirmAttemptKey` (`DrumSelectionWorkflowPanel.tsx:468`) does not include the drum tolerances. A change to the tolerance alone therefore does not start a new auto-confirm attempt for a drum code, length and count that were already attempted. In practice the open-time rewrite lands before `technicalPlanValid` turns true, so this is latent.
- **N-P6-4.** The on-open effect is not tested: `renderToStaticMarkup` does not run effects, and the tests cover only the wrapper. The row-click tests are source regexes. They show that the guard is wired in but do not click anything. `rowClick.ts` behaviour is covered by its earlier tests.
- **N-P6-5.** The row action dropdown panel (`CustomerInquiryList.tsx:1095`) has no `role="menu"` and no `data-row-click="ignore"`. A click on its padding, between the items, bubbles to the row and opens the inquiry. Add `role="menu"` to that `div`.
- **N-P6-6.** The symmetric drum tolerance input (`DrumCuttingScheduleTable.tsx:419`) ignores `drumToleranceLocked`. No caller uses that combination today, because the panel always passes `asymmetricDrumTolerance`.
- **N-P6-7.** The earlier-version rows are not focusable. Keyboard users still have their Open button. The open decision "Enter opens a focused row" is accurate, since these rows never take focus.
- **N-P6-8.** The quotation cards in the customer card view do not open on click, unlike the inquiry cards. The spec names rows only.
- **N-P6-9.** Focusable `<tr>` elements have no role or accessible name. A screen reader announces a focusable row without saying that it opens anything.

### Verdict

- P6-1: **APPROVED**.
- P6-2: **FIX REQUIRED**. The confirm overwrites the line tolerance with 0 (`DrumSelectionWorkflowPanel.tsx:370`/`:445` → `commercialRepository.ts:1486-1489`, `:1543-1544`), and Phase 6 triggers this when the modal is opened.
- P6-3: **APPROVED**.
- P6-4: **APPROVED**.
- N-P6-1 to N-P6-9 are non-blocking.

## Phase 6 review pass 2

Date: 2026-12-16. Fix commit `df089f6` ("Phase 6: fixes from review"), on `feature/inquiry-versioning`, reviewed against P6-2's Done-when.

**Checks run**
- `npx tsx --test src/components/common/phase6DrumToleranceAndRowOpen.test.tsx`: 10 pass, 0 fail.
- `bash /tmp/tscheck.sh`: total 40, the same as the baseline.
- `npx tsx --test src/server/drumScheduleReconfirm.test.ts` on the branch scratch database: 2 pass, 0 fail.
- A domain check, run from a scratch script outside the repo: `resolveLineTolerance({ cableTolerancePercent: null })` gives `{ null, null }`, which is not locked. `resolveLineTolerance({ cableTolerancePercent: '0' })` gives `{ 0, 0 }`, which is locked. `applyLineToleranceToDrumRows` then rewrites a 2/1 drum row to 0/0.
- The full `npm test` was not run, because another run was in progress on the same database.

### P6-1: Cable Type and Application columns removed. APPROVED (unchanged)

This commit touches `CustomerInquiryList.tsx` only to add `data-row-click="ignore"` to the row action menu panel (`:1095`). The header, the cells and the `colSpan` are as approved in pass 1.

### P6-2: drum tolerance follows the line tolerance. FIX REQUIRED

**What the fix gets right**
- `confirmInquiryDrumSchedule` no longer writes `cableTolerancePercent` onto a line that already has one (`commercialRepository.ts:1546`). The panel's internal 0 (`DrumSelectionWorkflowPanel.tsx:370`, `:445`) therefore can no longer overwrite a line tolerance that is set.
- This applies to every route into the confirm:
  - the modal's manual and automatic confirm (`commercialRoutes.ts:518`);
  - Auto-optimize (`commercialRepository.ts:1653`);
  - VIP Calculate's AUTO plan (`vipCalculateService.ts:394-397`, which sends 0).
- `−` lives in `configurationPayload` and the confirm never touches it.
- The new DB test covers both `+` and `−` for a line that has a tolerance (`drumScheduleReconfirm.test.ts:182-188`).
- No other server write of `cableTolerancePercent` on `CommercialInquiryLine` exists, apart from three:
  - line create (`commercialRepository.ts:679`);
  - the line update used by the Cables & Requirements cell and the cable-search replace (`:1375-1378`);
  - the new-version copy (`inquiryPortalLifecycleRepository.ts:82`).
- None of the other `commercialInquiryLine.update` calls (costing, V2 drum/cutting plan, renumbering, custom cable) write it.
- A line whose tolerance is set:
  - Its drum lines take the line tolerance, through the wrapper and the on-open effect.
  - The asymmetric inputs are read-only (`DrumCuttingScheduleTable.tsx:449`, `:479`), and so is the symmetric input now (`:421`, closing N-P6-6).
  - Read-only versions are not rewritten: the effect skips `readOnly`, and the server's early return for unchanged confirmed rows writes nothing.
  - The round trip converges: `scheduleToRows` maps `drumTolerancePositivePercent` back to `+`.
- A `−`-only line now gets +0 on its drum lines, which matches what the table shows (closing N-P6-1). The confirm then fills `+` with 0, so the stored value becomes what was already shown.

**FIX REQUIRED: a line without a line tolerance gets a 0% line tolerance on its first confirm, and is locked from then on.**
- `commercialRepository.ts:1546` still fills `cableTolerancePercent` when the line has none:
  - From the modal, that value is the panel's hard-coded 0.
  - From VIP Calculate it is also 0.
  - From Auto-optimize with no override, it is the stored schedule value, falling back to 1 (`:1639-1642`).
- Before Phase 6 this fill was harmless. Phase 6 counts a stored 0% as a set line tolerance (`lineToleranceLocksDrumTolerance`, `resolveLineTolerance`). So for a line with no line tolerance:
  1. The user enters drum tolerances +2/−1 in the modal and confirms.
  2. The server stores the rows at 2/1 and also writes `cableTolerancePercent = 0` on the line.
  3. `onConfirmed` calls `load()` (`CommercialInquiryDetail.tsx:4225-4227`). The line now resolves to ±0%.
  4. `drumToleranceLocked` turns true and the on-open effect (`DrumSelectionWorkflowPanel.tsx:246-251`) rewrites the rows to 0/0.
  5. `rowsNeedPersist` turns true, and the plan is confirmed again at 0/0.
  6. The drum tolerance inputs are now read-only, and the Cables & Requirements table shows "±0%", a tolerance the user never set.
- VIP Calculate and Auto-optimize lock such lines the same way, at 0% and 1% respectively.
- This breaks "lines without a line tolerance behave as before".
- The new test asserts this fill as intended behaviour (`drumScheduleReconfirm.test.ts:190-192`, "a line with no tolerance takes the plan value as before").
- The follow-ups note gives the same description: "a line with no tolerance still takes the plan's value, as before".
- Pass 1's "A line with no tolerance … stays editable" held only until that line's first confirm.
- **Fix:**
  - Remove the line write from the confirm entirely: drop the `cableTolerancePercent` spread at `commercialRepository.ts:1546`. The schedule JSON keeps its own `cableTolerancePercent`.
  - Costing is unaffected: `costingRequestService.ts:128` reads `Number(null)` as 0, the same as the filled 0.
  - The only other reader that treats null differently is the Cutting & Drums range preview (`CommercialInquiryDetail.tsx:3844`, where null becomes 1). That preview showed 0 after the old fill.
  - Change the test at `:190-192` to assert that `cableTolerancePercent` stays null, and correct the follow-ups line.

### P6-3: rows open on click. APPROVED (unchanged)

- The menu panel now carries `data-row-click="ignore"`, which is in `CONTROL_SELECTOR` (`ui/rowClick.ts:5`). A click on the panel's padding no longer opens the inquiry. This closes N-P6-5; `data-row-click` is used instead of `role="menu"`.
- No other row-click code changed.

### P6-4: one row per inquiry. APPROVED (unchanged)

No change in this commit.

### Non-blocking notes

- **N-P6-10.** The server's AUTO paths build drum rows without the line tolerance. Auto-optimize and VIP Calculate take each row's drum tolerance from the optimizer (`inquiryAutoDrumSchedule.ts:48-55`). For tolerance they use the stored schedule's value before the line's (`commercialRepository.ts:1639-1642`), or a fixed 0 (`vipCalculateService.ts:397`). On a line with a set tolerance, those drum lines carry the optimizer's value until the modal is opened. The on-open rewrite then confirms them again, apparently as MANUAL, because the modal opens in Manual mode for lines with rows. That would stop VIP Calculate from regenerating the plan; I did not confirm which plan source the reconfirm sends. The Done-when is scoped to the modal, so this is not blocking. Passing the line tolerance into `autoDrumScheduleFromPlan` (or applying `applyLineToleranceToDrumRows` on the server before the confirm) would make the drum lines right from the start.
- **N-P6-11.** N-P6-3 (`autoConfirmAttemptKey` leaves out the drum tolerances) is still open and still latent.
- **N-P6-12.** The new DB test's set-tolerance case leaves the rows' drum tolerances (2/1) equal to the line's (+2/−1), so it would not catch a confirm that changed the rows. That is not the subject of the test; the point is noted only for the rewrite in the fix above.
- N-P6-1, N-P6-2 (the costing-STALE note added to the follow-ups), N-P6-5 and N-P6-6 are closed by this commit.

### Verdict

- P6-1: **APPROVED**.
- P6-2: **FIX REQUIRED**. `commercialRepository.ts:1546` still writes the confirm's tolerance onto a line that has none (0 from the modal and VIP Calculate, up to 1 from Auto-optimize). Under Phase 6 a stored 0% counts as a set line tolerance, so a line without one is locked at that value and its drum tolerances are reset after its first confirm. The test at `drumScheduleReconfirm.test.ts:190-192` asserts this behaviour.
- P6-3: **APPROVED**.
- P6-4: **APPROVED**.
- N-P6-10 to N-P6-12 are non-blocking.

## Phase 6 review pass 3

Date: 2026-12-16. Fix commit `73a189e` ("Phase 6: the drum plan confirm never writes the line tolerance"), on `feature/inquiry-versioning`, reviewed against P6-2's Done-when.

**Checks run**
- `npx tsx --test src/components/common/phase6DrumToleranceAndRowOpen.test.tsx`: 10 pass, 0 fail.
- `npx tsx --test src/components/inquiry-quotation/inlineDrumOptimize.test.ts`: 5 pass, 0 fail.
- `npx tsx --test src/server/drumScheduleReconfirm.test.ts` on the branch scratch database: 2 pass, 0 fail.
- `bash /tmp/tscheck.sh`: total 40, the same as the baseline.
- The full `npm test` was not run, because another run was in progress on the same database.
- The commit changes only `commercialRepository.ts`, `drumScheduleReconfirm.test.ts` and the two docs.

### P6-1: Cable Type and Application columns removed. APPROVED (unchanged)

No change in this commit.

### P6-2: drum tolerance follows the line tolerance. APPROVED

**The pass 2 fix**
- `confirmInquiryDrumSchedule` no longer writes `cableTolerancePercent` onto the line on any path (`commercialRepository.ts:1555-1560`). The only remaining line writes are the three that pass 2 listed (line create, the line update used by the Cables & Requirements cell and the cable-search replace, and the new-version copy).
- The modal's `onTotalRequiredCommit` sends only `requestedLengthMeters` (`InquiryDrumPlanWorkflow.tsx:171`), so the line update keeps the stored tolerance.
- VIP Calculate only copies `auto.line.cableTolerancePercent` into its in-memory line when it is not null (`vipCalculateService.ts:408-409`), so nothing is written there either.
- A line with no line tolerance stays at null after a confirm from any path. `drumToleranceLocked` therefore stays false after the reload, and the on-open effect does not reset its drum lines. This closes the pass 2 blocker.

**The server-side rewrite (N-P6-10)**
- `commercialRepository.ts:1471-1500`: when `lineToleranceLocksDrumTolerance` is true, every incoming row (or every stored row, when no rows are sent) is given `+ = plusPercent ?? 0` and `− = minusPercent ?? +`. This is the same rule as the client's `applyLineToleranceToDrumRows`, so the client and server agree on the values.
- It covers all three routes: the modal's manual and automatic confirm, Auto-optimize (`:1668`) and VIP Calculate (through Auto-optimize).
- Lines without a line tolerance keep the drum tolerances as sent. The test checks this (`drumScheduleReconfirm.test.ts:195-198`).
- The rewrite happens before `rowsUnchanged` (`:1514`), which gives the right results in each case:
  - A confirmed plan whose rows already carry the line tolerance returns early, whatever tolerances the caller sends. No write is made and costing is not marked STALE.
  - A confirmed plan saved before the line tolerance was set no longer counts as unchanged, so it is confirmed again with the line tolerance. The version number is kept, and costing goes STALE for DRAFT inquiries, as N-P6-2 records.
  - Legacy rows without `+`/`−` compare through `drumTolerancePercent`, as before.
- Read-only versions are not rewritten:
  - `loadMutableInquiry` rejects non-current, cancelled, closed and accepted inquiries.
  - The panel neither rewrites nor confirms when `readOnly`.
  - The modal is `readOnly` exactly when `!portalInquiryEditable || isSuperseded` (`CommercialInquiryDetail.tsx:4223`), which matches the server's `portalInquiryEditable` check after the early return.
- The confirm checks have no tolerance rule (`evaluateVersionADrumScheduleConfirm`), so the rewrite cannot make a plan fail to confirm.
- The test now sends 5/4 rows to a +2/−1 line and checks that they are stored at 2/1. This closes N-P6-12.

**Readers of the line tolerance after a confirm**

Lines without a tolerance now hold null after a confirm, where earlier code left 0 (modal, VIP Calculate) or the stored or fallback value (Auto-optimize). I checked every reader:
- **Costing.** No effect.
  - `costingRequestService.ts:128` reads `Number(null)` as 0 and stores it in metadata that nothing reads back.
  - `costSheetInputRepository.ts:213` → `defaultDrumPlan.ts:63` reads null as 0. It is used only when the line has no drum plan.
  - VIP Calculate's fallback optimizer (`vipCalculateService.ts:434`) reads null as 0.
- **Cables & Requirements table, register column and Excel export.** These show "—" or blank instead of "±0%" or "0". That is the intended "no tolerance".
- **Drum schedule PDF.** No effect: `drumScheduleDocument.ts:74` labels each row from its own `+`/`−`.
- **Cutting & Drums range preview.** `CommercialInquiryDetail.tsx:3844` reads null as 1%. This preview showed 0% after the old fill, as pass 2 noted.
- **Commercial offer (draft preview and issue).** See N-P6-13. This is a customer-facing change.

### P6-3: rows open on click. APPROVED (unchanged)

No change in this commit.

### P6-4: one row per inquiry. APPROVED (unchanged)

No change in this commit.

### Non-blocking notes

- **N-P6-13. The offer's Tolerance clause changes for lines without a tolerance.**
  - `v2QuotationRepository.ts:989` builds the offer's tolerance from `positiveTolerance(inquiry.lines)` (`:760`). That function ignores null lines. With no value, `commercialOfferDocument.ts:379` prints the template default "+/- 5% per drum.".
  - Earlier, the confirm filled 0, so a confirmed quote with no tolerance set printed "+/- 0% per drum." (or "+/- 1%" after Auto-optimize). It now prints "+/- 5% per drum.".
  - In a mixed quote (one line at ±2%, the others with none), the offer used to fall back to 5% (2 against 0 was a mismatch). It now prints "+/- 2% per drum." for the whole quote.
  - Already-issued offers are frozen in their snapshot and are not affected. Draft previews and new issues are.
  - This follows from not inventing a tolerance, but it changes a commercial term the customer sees. Record it in the follow-ups as an open decision for the product owner (keep the 5% default, print nothing, or require a tolerance before issue).
- **N-P6-14. Existing lines keep the tolerance that the old confirm invented, and the user cannot clear it.**
  - Every line confirmed before this commit without a tolerance of its own holds 0 (or Auto-optimize's value) in `cableTolerancePercent`. Under Phase 6 it counts as set. Those lines are locked at that value, and opening the modal on an editable inquiry resets any non-zero drum tolerances to it and confirms the plan again.
  - `LineToleranceCell.tsx:36` ignores a commit with both boxes empty, so the user cannot remove the value.
  - The code cannot tell an invented 0 from one the user entered. This needs a decision before release: a one-off data fix (for example from the audit log, where the line update records a tolerance change and the confirm does not), or letting the cell clear the tolerance.
- **N-P6-15. N-P6-10 is partly closed.**
  - AUTO plans made after the line tolerance is set now carry it, so the modal no longer rewrites them on open.
  - A tolerance set or changed after an AUTO plan was confirmed still leaves the stored rows on the old value. The on-open rewrite then confirms them again through the modal, which sends no `planSource`, so the plan becomes MANUAL (`commercialRepository.ts:1543`). From then on, VIP Calculate does not regenerate it and Auto-optimize refuses to replace it.
  - Either keep the stored plan source when only the drum tolerances change, or apply the new line tolerance to the stored schedule in the line update that sets it.
- **N-P6-16. The optimizer sizes drums without the line tolerance.**
  - VIP Calculate passes 0 (`vipCalculateService.ts:397`). Auto-optimize uses the stored schedule's value first (`commercialRepository.ts:1654-1657`). The modal's automatic path sends its internal 0.
  - The optimizer checks drum capacity against the maximum length at that tolerance (`drumOptimizationService.ts:381`, `:693`). So a plan can now carry, for example, +5% on a drum that was checked only for +0%.
  - Passing the line's `+` tolerance to the optimizer when it is set would size the drums for the tolerance they carry.
- **N-P6-17. The server stores `drumTolerancePercent = +`, not `max(+, −)`.** The rewrite at `:1494-1500` does this, while the client's `normalizeConfirmScheduleRows` sends the max and `parseInquiryDrumSchedule` recomputes the max on read. Every reader I found uses `+`/`−` first or reads through the parser, so nothing shows the difference. Use `Math.max(plus, minus)` for consistency.
- **N-P6-18. Two cases have no test:** the early return on a locked line when the caller sends different tolerances, and the reconfirm of a confirmed plan saved before the line tolerance was set. The reasoning above shows that both behave correctly.
- N-P6-3/N-P6-11 (`autoConfirmAttemptKey` leaves out the drum tolerances) is still open and still latent.
- N-P6-12 is closed by the new test. N-P6-10 is partly closed (see N-P6-15).

### Verdict

- P6-1: **APPROVED**.
- P6-2: **APPROVED**. The confirm no longer writes the line tolerance on any path, and a set line tolerance is applied to the drum rows on the server for every route. Lines without one stay without one and remain editable. N-P6-13 (the offer's Tolerance clause) and N-P6-14 (tolerances invented on existing lines) need a product-owner decision before release.
- P6-3: **APPROVED**.
- P6-4: **APPROVED**.
- N-P6-13 to N-P6-18 are non-blocking.

## Final whole-branch review

Date: 2026-12-16. Branch `feature/inquiry-versioning` at `a02f1db`, reviewed as a whole against `feat/enterprise-admin` (`git diff feat/enterprise-admin..HEAD`, 138 files, 26 commits), against items 1 to 16 of the plan, decisions A to E, and the product owner's Phase 6 items P6-1 to P6-4. The earlier phase passes above and `inquiry-versioning-followups.md` were read and used; every verdict below is my own.

**Checks run**
- `npx tsx --test` on the 19 non-DB test files the branch adds or changes (phase6DrumToleranceAndRowOpen, customer presentation and list memory, inquiryCardLead, inquiryHeaderNav, inquiryVersionPresentation, inquiryVersionValue, inquiryWorkspaceTabs, QueueViewToggle, screenRules, technicalOfficeWork, designLayer, customerListKpi, inquiryStage, inquiryVersioning, salesPath, marketMetalPriceDefaults): 150 pass, 0 fail, 6 cancelled. The 6 cancelled are all in `marketMetalPriceDefaults.test.ts`, which needs a database; this is environmental.
- `bash /tmp/tscheck.sh`: total 40, no per-file change against the baseline.
- DB tests were not run (a full `npm test` was running on the scratch database). No database was connected to.
- Read: the migration, the version guard and copy path, the versions endpoint, the tolerance path end to end (cell, PATCH route, `updateInquiryLine`, modal, `confirmInquiryDrumSchedule`), the Phase 6 row-click changes, and the base branch's group-key and confirm code for comparison.
- The worktree was clean before this section was added.

### Verdicts

| Item | Verdict |
|---|---|
| 1. One inquiry, versions as children (409 guard) | FIX REQUIRED |
| 2. Registers open on the table | APPROVED |
| 3. The number opens the inquiry; Back restores filters and page | APPROVED |
| 4. The open inquiry says which version you are in | APPROVED |
| 5. One row per inquiry, earlier versions nested | APPROVED (see item 7 for the endpoint it reads) |
| 6. The quotation carries the inquiry version number | APPROVED |
| 7. Version control and Activity in the header; versions for every role | FIX REQUIRED |
| 8. Edit in place or copy to a new version | APPROVED |
| 9. Shared design layer (9.1 to 9.5) | APPROVED |
| 10. Screen design rules | FIX REQUIRED |
| 11. Every list-or-card screen opens on the list | APPROVED |
| 12. Technical Office manager: every inquiry at a glance | APPROVED |
| 13. Technical Office engineer: opens on My work | APPROVED |
| 14. Sales: one path | APPROVED |
| 15. Standard path is "sales creates it" | APPROVED |
| 16. Technical Office request pages | APPROVED |
| P6-1. Cable Type and Application columns removed | APPROVED |
| P6-2. Line tolerance is every drum line's fixed tolerance | STOP |
| P6-3. Rows open on click | APPROVED |
| P6-4. One row per inquiry in the lists | APPROVED |

### Item 1: FIX REQUIRED (legacy shared group keys merge unrelated inquiries)

This is Phase 1's O2. It was recorded as "list under OPEN DECISIONS", but it is neither fixed nor listed in the follow-ups, and on production data it changes other inquiries.

- On the base branch, every inquiry created with a customer reference got `inquiryGroupKey = customerReference` (base `createInquiry`: `groupKey = input.customerReference || inquiryNumber`; base `v2InquiryConfigurationRepository.ts:430` the same). This branch keys new inquiries by their number (`commercialRepository.ts:311-312`), but existing rows keep the shared key. Customer reference is free text typed by sales (RFQ Intake) and by customers (V2 create form), so separate inquiries, even of different customers, can share a key.
- The migration's backfill extends this to rows with an empty key: `migration.sql:7-9` uses `COALESCE(NULLIF(TRIM("customerReference"), ''), "inquiryNumber")`.
- `copyInquiryToNewVersion` treats the whole key as one inquiry:
  - `inquiryPortalLifecycleRepository.ts:376-377` (`familyGroupKey`) and `:405-417` load every row of the key as the family;
  - `:473` sets `isCurrent = false` on every current row of that family. Copying inquiry A to a new version therefore takes an unrelated inquiry B, which only shares A's legacy key, out of every register (they read `isCurrent = true`) and makes it read-only as "an earlier version". The base code un-currented only the source row. Phase 1's probe confirmed this.
  - If B is a Draft, copying A is refused with a false 409, and A's new version number continues from B's.
- **Fix:**
  - Add a migration step that re-keys each version chain to its root: walk `supersedesInquiryId` with a recursive CTE, take the row with no predecessor as the root, and set every row of the chain to the root's `inquiryNumber`. Backfill empty keys with `inquiryNumber` only, not `customerReference`. Then the index check in step 2 no longer trips on unrelated inquiries.
  - Drop the `customerReference` fallback from `familyGroupKey` (`inquiryPortalLifecycleRepository.ts:377`) and `listInquiryVersions` (`commercialRepository.ts:1287`).
  - Add a DB test: two inquiries with one legacy shared key; copy one; the other stays current and unchanged.
  - Before deploy, run the duplicate check on production (`SELECT "inquiryGroupKey", COUNT(*) FROM "CommercialInquiry" WHERE "isCurrent" GROUP BY 1 HAVING COUNT(*) > 1`) and record the result.
- The rest of item 1 holds. There is no new table. The guard locks the family `FOR UPDATE` inside a transaction, maps P2002 to 409, and the DB test leaves exactly one Draft after concurrent requests.

### Item 7: FIX REQUIRED (the versions list can show another customer's inquiry)

- `listInquiryVersions` (`commercialRepository.ts:1276-1293`) checks ownership only on the requested inquiry. It then returns every row with the same group key. `GET /api/inquiries/:id/versions` (`commercialRoutes.ts:330-345`) passes them through `projectInquiryListForActor`, which strips costs but filters no rows.
- Decision B opened this list to customers: the header Version control, the Versions panel and the register's expander (`InquiryVersionRows`) all call it. With the legacy shared keys from item 1, a customer receives another customer's inquiry rows: number, customer name, reference, lines and offer value. The record is in the response even where the screen shows only some of it.
- **Fix:** keep only rows the actor may see (the same `customerMasterId`/`customerId` as the requested inquiry, or `assertCanAccessInquiryOwnership` per row, skipping failures), and drop the `customerReference` fallback. Add a test with two customers sharing a legacy key. The item 1 re-keying closes most of this on its own, but the endpoint should not depend on clean data.
- The rest of item 7 holds. Version, Activity, Documents, Container study and the offer open from the header. Older versions open read-only, and Copy to new version is refused with 409 while a Draft exists.

### Item 10: FIX REQUIRED (the customer half was deferred and not done)

- Phase 3 approved item 10 on the understanding that the customer pages in scope would follow in a "Customer screen rules" batch "after Phase 6 and before the final report" (`inquiry-versioning-followups.md:9-16`). That batch is not on the branch.
- What I found:
  - `CustomerInquiryList.tsx` is 1266 lines. It still uses `CustomerPageHero` (2 places) and has no `ActionBar`.
  - `CustomerInquiryDetailChrome.tsx` is 481 lines, and `V2CustomerInquiryViews.tsx` is 520. Neither has an `ActionBar` with one primary action.
  - `CustomerDashboard.tsx`, `V2CustomerDashboardPage.tsx`, `V2CustomerInquiryListPage.tsx`, `V2CustomerInquiryDetailPage.tsx` and `CustomerQuotationView.tsx` use no shared `PageHeader` or `ActionBar`.
  - The version wording listed at `followups.md:19` is still built outside the shared label: the staff Offer column, the copy dialog sentence and "Superseded by V{n}".
  - S5 and the S2 loading row are still open (`followups.md:17`).
- Done-when asks that every page in scope follows the 10.1 skeleton with one primary action in the ActionBar, with no page-local header, banner or empty state, and that touched components over about 300 lines are split. **Fix:** do the recorded batch, or have the product owner accept the deferral in writing.

### P6-2: STOP (needs Mahmoud's decision before release)

The mechanism is correct for new data:
- The confirm never writes the line tolerance.
- A set line tolerance is applied to the drum rows on every confirm route (`commercialRepository.ts:1468-1500`).
- The inputs are read-only.
- Read-only versions are never rewritten (`DrumSelectionWorkflowPanel.tsx:247`; `CommercialInquiryDetail.tsx:4223`, which matches the server's `portalInquiryEditable` and version guard).
- The Phase 5 sales drawer does not edit drum plans.

The problem is existing data:
- On the base branch every drum-plan confirm wrote the panel's hard-coded `cableTol = 0` onto the line (base `DrumSelectionWorkflowPanel.tsx:352`, base `commercialRepository.ts:1627-1628`). Auto-optimize wrote the stored value or 1. So almost every line with a confirmed plan in production holds a line tolerance nobody set, and under Phase 6 it counts as set (`lineToleranceLocksDrumTolerance`).
- After deploy, on any editable version, merely opening the Cutting Length and Drum Selection modal on such a line silently rewrites its drum tolerances to that value and confirms the plan again (`DrumSelectionWorkflowPanel.tsx:246-251` plus auto-confirm). Drum tolerances that a user entered by hand (for example +2/−1) are lost. The reconfirm is recorded against whoever opened the modal. Costing goes STALE. For a VIP version whose offer is issued and waiting for approval (status DRAFT, NOT_SUBMITTED), the calculated line fingerprint changes too, because it includes the drum tolerances (`inquiryPortalLifecycle.ts:69-83`).
- `a02f1db` lets a user clear the line tolerance, but only by hand and only before opening the modal. After the rewrite the old drum values cannot be recovered.
- The offer's Tolerance clause (N-P6-13) changes for every line without a tolerance, from "+/- 0%" to the template's "+/- 5% per drum". This is customer-facing and part of the same decision.

The decision needed (pick one, or another):
1. **A one-off data fix before release.** Clear `cableTolerancePercent` on lines that were never given a tolerance in the table. The Cables & Requirements cell has always written `configurationPayload.cableToleranceNegativePercent` (base `CommercialInquiryDetail.tsx:2008`), while the confirm never did. So "`cableTolerancePercent` set and no `cableToleranceNegativePercent` key" identifies the invented values well. Dry-run it on a copy of production first.
2. **No silent rewrite on open.** Keep the lock, but when stored drum rows differ from the line tolerance, show the difference and an explicit "Apply line tolerance to all drum lines" action instead of rewriting and confirming on open.
3. **Accept the current behaviour** with the manual clear.

I recommend 1, together with 2 for anything the fix does not catch. Also decide the offer clause: keep 5%, print nothing, or require a tolerance before issue.

### Commit a02f1db (line tolerance can be cleared)

- **Correct.**
  - Both boxes empty with a saved tolerance gives `onCommit(null, null)` (`LineToleranceCell.tsx:22-38`, `:57-61`).
  - The caller PATCHes `cableTolerancePercent: null` and `configurationPayload.cableToleranceNegativePercent: null` (`CommercialInquiryDetail.tsx:1999-2009`).
  - The route and `updateInquiryLine` write the null (`commercialRepository.ts:1376-1379`; the column is `Decimal?`).
  - `resolveLineTolerance` then gives null/null, so the drum lines unlock after `load()`.
  - The write goes through `resolveMutableInquiryForEdit`, so locked versions refuse it, and costing goes STALE on a Draft, as for any tolerance change.
  - Invalid text is not treated as a clear.
  - The `UpdateInquiryLineInput` type change is safe.
- **Not blocking (N-F-1, N-F-2):** see the notes.

### Cross-phase checks

- **Phase 6 lock against Phase 1 read-only.** Consistent. Approved, earlier and cancelled versions are not rewritten: the modal is read-only, and the server early-returns on unchanged rows and otherwise refuses with the version guard. A Copy to new version copies the line tolerance and the `−` value (`inquiryPortalLifecycleRepository.ts:82`, configuration payload), so the new Draft keeps the lock.
- **Phase 6 against Phase 5.** The Sales Requests drawer only views the drum schedule. VIP Calculate and Auto-optimize go through the confirm, so the line tolerance applies. Sales-created (Standard) inquiries behave the same.
- **Phase 6 rows against Phase 2/3.**
  - Row clicks call the same `openInquiry`/`onOpen` as the number, so Back still restores filters (item 3).
  - The expander and menus are controls.
  - `Tr` keeps the shared table styling.
- **Item 11.** No list or card choice is stored. `customerListMemory` is in memory only.

### Non-blocking notes

- **N-F-1. Clearing an asymmetric tolerance takes a detour and writes an intermediate value.** Each box commits on its own blur (`LineToleranceCell.tsx:79`). With +2/−1 saved, emptying `+` and tabbing to `−` saves ±1 (`:34-35`, "a missing side takes the other one"). The effect at `:47-51` then refills the emptied box, and costing goes STALE. The user has to empty both boxes again. Commit only when focus leaves the cell (check `relatedTarget` against the cell's container).
- **N-F-2. No test drives the clear end to end.** The new test covers only the pure function. Add a route/DB test: PATCH nulls, both stored values are cleared, and the following confirm keeps the sent drum tolerances.
- **N-F-3. After a clear, the Cutting & Drums range preview reads the missing tolerance as 1%** (`CommercialInquiryDetail.tsx:3844`), while the drum rows show their own values and the table shows "—".
- **N-F-4. A line tolerance set after the plan is confirmed reaches the stored drum rows only on the next modal open or confirm.** If the version is submitted or approved first, its frozen drum schedule (drum schedule PDF row tolerances) disagrees with the line tolerance and the offer clause. Apply the line tolerance to the stored schedule in `updateInquiryLine` when the tolerance changes (also closes N-P6-15).
- **N-F-5. Migration.**
  - The `RAISE WARNING` branch records the migration as applied with no database guard, and the warning is easy to miss in a deploy log. Run the duplicate check in item 1 first.
  - The partial index is not in `schema.prisma`, so a later `prisma migrate dev` may generate a `DROP INDEX` for it, as for the existing `financial_offer_snapshot_one_current_per_inquiry`. Check generated migrations for it.
  - `CREATE UNIQUE INDEX` is not `CONCURRENTLY`. It blocks writes to `CommercialInquiry` while it builds, which is acceptable at this table size.
  - The backfill `UPDATE` and the index are additive. Nothing is dropped.
- **N-F-6. Technical Office lists group requests by inquiry row id** (`technicalOfficeWorkPresentation.ts:169`). Requests on V1 and V2 of one inquiry are two rows with different numbers, because staff copies allocate a new number. If P6-4 ("one row per inquiry in the lists") was meant for S1/S6 too, group by `inquiryGroupKey`. This is recorded as a Phase 4 open decision.
- **N-F-7.** Still open from Phase 6: N-P6-3 (`autoConfirmAttemptKey` without tolerances), N-P6-15 (a reconfirm on open turns an AUTO plan MANUAL), N-P6-16 (the optimizer sizes drums without the line tolerance), N-P6-17 (`drumTolerancePercent` stored as `+`, not max) and N-P6-18 (two untested confirm cases).
- **N-F-8.** Still open from Phase 4: N-P4-9 (the customer approve and cancel responses carry `sentByName` and `inquiryVersion` through the staff view) and N-P4-13 / N-P6-9 (focusable rows have no accessible name).
- **N-F-9. P6-1 leftovers, recorded.** The Cable Type filter stays, and the customer CSV export still has both columns. Both need the owner's word if the columns should go everywhere.
- **N-F-10. Open decisions to confirm with the owner.** Stage colour pairs (9.2), "Custom Cables Ready for Sales" as a removal candidate (14), the Standard test customer data left as is (15, decision E), and the Phase 1 decisions N2, N6 and O4 (quotation numbering outside the V2 draft path).

### Verdict

- FIX REQUIRED: item 1 (legacy shared group keys; `inquiryPortalLifecycleRepository.ts:376-377`, `:473`; `migration.sql:7-9`), item 7 (`commercialRepository.ts:1276-1293`, `commercialRoutes.ts:330-345`: versions of other customers), and item 10 (the customer screen-rules batch not done).
- STOP: P6-2. A decision is needed on the line tolerances that old confirms invented, which the modal now rewrites into the drum lines on open, and on the offer's Tolerance clause.
- APPROVED: items 2, 3, 4, 5, 6, 8, 9, 11, 12, 13, 14, 15, 16, P6-1, P6-3 and P6-4.
- `a02f1db` is correct, with N-F-1 and N-F-2 as non-blocking notes.

## Final whole-branch review pass 2

Date: 2026-12-16. Branch `feature/inquiry-versioning` at `bf2881a`. This pass reviews the two commits that answer the final whole-branch review at `a02f1db`: `db5ad04` (items 1 and 7, P6-2, N-F-1) and `bf2881a` (item 10, the customer screen-rules batch). It also re-checks every item approved earlier for regressions. The plan file was read as a specification only (items 1 to 16, item 10 at lines 95 to 106). The product owner's decision of today on the offer was taken as given: "lines without a tolerance show 0%".

**Checks run**
- `npx tsx --test` on the 19 non-DB test files the branch adds or changes, plus `CustomerHomeHero.test.tsx`, `customerInquiryChromeGuard.test.ts`, `v2CustomerInquiry.test.tsx`, `commercialOfferSingleSource.test.ts` and `customCableFlow.test.ts`, which read the files `bf2881a` split. Results: 162 + 30 + 13 pass, 0 fail.
- `bash /tmp/tscheck.sh`: total 40, no per-file change against the baseline.
- Not run:
  - DB tests, because a full `npm test` was running on the scratch database. This includes the new `inquiryVersionGrouping.db.test.ts`, `marketMetalPriceDefaults`, `drumScheduleReconfirm` and `t3AndT4BatchChecks`.
  - No database was touched.
- Read:
  - the whole `db5ad04` diff and the migration as it now stands;
  - every remaining reader of `inquiryGroupKey` and `supersedesInquiryId`, on this branch and on `feat/enterprise-admin`;
  - the old `CustomerInquiryList.tsx` and `CustomerInquiryDetailChrome.tsx` (at `db5ad04`) against `useCustomerInquiryList.ts` and the split files, line by line with `diff -w`;
  - the old and new `V2CustomerInquiryViews`;
  - the `bf2881a` changes to Home, quotations, the offer decision, the TO loading pieces and the staff Offer column;
  - the customer product tour's anchors.

### Verdicts

| Item | Verdict |
|---|---|
| 1. One inquiry, versions as children (409 guard) | APPROVED |
| 2. Registers open on the table | APPROVED |
| 3. The number opens the inquiry; Back restores filters and page | APPROVED |
| 4. The open inquiry says which version you are in | APPROVED |
| 5. One row per inquiry, earlier versions nested | APPROVED |
| 6. The quotation carries the inquiry version number | APPROVED |
| 7. Version control and Activity in the header; versions for every role | APPROVED |
| 8. Edit in place or copy to a new version | APPROVED |
| 9. Shared design layer (9.1 to 9.5) | APPROVED |
| 10. Screen design rules | FIX REQUIRED |
| 11. Every list-or-card screen opens on the list | APPROVED |
| 12. Technical Office manager: every inquiry at a glance | APPROVED |
| 13. Technical Office engineer: opens on My work | APPROVED |
| 14. Sales: one path | APPROVED |
| 15. Standard path is "sales creates it" | APPROVED |
| 16. Technical Office request pages | APPROVED |
| P6-1. Cable Type and Application columns removed | APPROVED |
| P6-2. Line tolerance is every drum line's fixed tolerance | FIX REQUIRED |
| P6-3. Rows open on click | APPROVED |
| P6-4. One row per inquiry in the lists | APPROVED |

### Item 1: APPROVED

Every part of the fix the first pass asked for is in.
- `familyGroupKey` no longer falls back to the customer reference (`inquiryPortalLifecycleRepository.ts:376-379`).
- The copy family is limited to the locked row's customer (`:417-420`). So `isCurrent = false`, the Draft check, the sales-order check and the next version number no longer reach another customer's inquiry that shares an old key.
- `listInquiryVersions` dropped the fallback (`commercialRepository.ts:1288`).
- The migration backfills empty keys with `inquiryNumber` only (`migration.sql:7-9`) and re-keys every version chain to its first version's number (`:16-31`).
- The DB test covers two inquiries sharing one key: copying one leaves the other current. It also covers the re-key on a V1/V2 chain plus an unrelated row.
- Every path that makes a version sets `supersedesInquiryId`, on this branch and on the base: base `createInquiryRevision` and both `copyInquiryToNewVersion`. `copyInquiryAsNew` (a new inquiry) sets no link and keys by its own number. So the chain walk is the right source.
- Within one customer, two unrelated inquiries that share an old key are still one family in code. Only the migration separates them, which it does for every row it reaches. This is acceptable, because the migration runs before the new code.

**Migration safety on an existing production database**
- **Recursion and termination.**
  - The anchor is every row with no link, or with a link to a row that no longer exists.
  - The recursive step only follows a link from a row already in the result.
  - A row is in the anchor or reached through its single parent, never both. So each row appears at most once, and `UPDATE … FROM chain` is deterministic.
- **Cycles.**
  - A row in a pure loop (A→B→A), or one that names itself, always has an existing parent. So it is never an anchor, and no anchor can reach it, because every row has only one parent.
  - Such rows are left with their old key and the statement still ends.
  - The depth cap of 200 is not needed for termination. Rows past depth 200 would keep their old key, but no real chain is that long.
- **Missing root.** A row whose predecessor was deleted becomes the root of its own chain and takes its own number. This is correct.
- **No supersedes link.**
  - Such a row is a root and takes its own `inquiryNumber`, which is unique.
  - One exception needs a pre-deploy check. `archiveInquirySnapshot` (`inquiryPortalLifecycleRepository.ts:824-878`, also on the base) creates a non-current copy with the live row's key and no link. Nothing calls it today, but if production holds such rows (`commercialMetadata->>'portalSnapshot' = 'true'`), the re-key moves each one to its own key, and it drops out of its inquiry's version list (N-F2-3).
- **Branches.** Two versions made from the same predecessor both take the root's number, which is correct.
- **Unique index after the re-key.**
  - After 1b, two current Drafts can share a key only inside one real chain, or among unreached loop rows.
  - In either case the `DO` block skips the index with `RAISE WARNING`, and the deploy still succeeds. The first pass's N-F-5 still applies.
  - The production duplicate check that pass asked for is not recorded (N-F2-5).
- **Additive.** Only `inquiryGroupKey` changes, and no row or column is dropped. No other table stores the key; the screens read `displayInquiryNumber`, not the key.
- The migration was edited in place rather than added as a new one (N-F2-2).

### Item 7: APPROVED

- `listInquiryVersions` (`commercialRepository.ts:1276-1306`) now returns only rows of the requested inquiry's `customerId`. It also runs `assertCanAccessInquiryOwnership` on every other row and drops the ones that fail. So a customer never receives another customer's row, even on unclean data.
- The DB test checks this for a customer and for staff.
- The header Version control, the Versions panel and the register expander all read this one endpoint.
- `listInquiryActivity` (`commercialRepository.ts:2604-2608`) still builds its family by key alone. This is the base code, unchanged by the branch, and it is clean after the migration (N-F2-1).

### Item 10: FIX REQUIRED

Most of the batch is done and correct.
- Home, the register, the inquiry screen, the V2 dashboard, list and detail, and the quotations page use `PageHeader`.
- Every page with actions has one `CustomerActionBar` with one primary action.
- Loading, empty and error use the shared `LoadingState`, `EmptyState` and `ErrorState`. S5 and the S2 row now use `LoadingState`.
- The three version texts named in the first pass now go through the shared helpers.
- `CustomerInquiryList.tsx` (206 lines), `V2CustomerInquiryViews.tsx` (re-exports) and `CustomerInquiryDetailChrome.tsx` (78 lines) are split. Every old export still resolves.

Two things fail the Done-when check or change behaviour:

1. **More than one primary action on the customer inquiry screen while an offer awaits the customer's decision.** 10.2 asks for exactly one, in the ActionBar.
   - `customerInquiryPrimaryAction` (`customerInquiryDetailPresentation.ts:430-440`) does not know about the offer. So the header ActionBar keeps its own primary (`CustomerInquiryPrimaryActions.tsx:64`): Calculate, Approve Quotation or Copy to new version.
   - At the same time, the Standard path's Quotation tab renders a second ActionBar whose primary is Accept (`CustomerQuotationView.tsx:221-245`). The batch notes record this case as open.
   - The VIP path also shows `CustomerOfferDecisionBar` at the top of the page (`CommercialInquiryDetail.tsx:2247-2269`). It has its own page-local button row with an accent "Accept offer" button (`CustomerOfferDecisionBar.tsx:116-142`), beside the header ActionBar. The notes do not mention this one.
   - Neither case needs a product decision. **Fix:**
     - when `offerAwaitsCustomerDecision` holds, make the offer decision the header ActionBar's one primary action;
     - move Reject and Request Clarification into its "More actions" menu, keeping the reason box;
     - render the decision through that ActionBar instead of a second bar or a page-local row;
     - add the case to `customerScreenRules.test.tsx`.
2. **The customer product tour lost two steps.**
   - `tourSteps.ts:96` and `:107` anchor the "Calculate" and "Approve quotation" steps on `[data-tour="inquiry-calculate"]` and `[data-tour="inquiry-quotation-approve"]`.
   - Before `bf2881a` the customer header buttons carried these attributes (`CustomerInquiryDetailChrome.tsx:200` and `:222` at `db5ad04`). The ActionBar writes only `data-action` (`ActionBar.tsx:139`, `:170`), and the other `inquiry-calculate` anchor (`CommercialInquiryDetail.tsx:2489`) is inside the staff-only block.
   - `filterVisibleTourSteps` (`runCustomerTour.ts:22-27`) drops missing anchors silently. So customers no longer get these two steps.
   - The batch note "no tour reads them" (`inquiry-versioning-followups.md:163`) is wrong.
   - **Fix:** let `ActionBarAction` carry a tour id rendered as `data-tour` on the bar button. Set it on Calculate and Approve Quotation, and add a test that every `data-tour` selector in `tourSteps.ts` exists in a customer component.

The rest of item 10 holds; see N-F2-9 to N-F2-12 for what stays open.

**bf2881a beyond presentation: what I compared**
- **`useCustomerInquiryList.ts` against the old `CustomerInquiryList.tsx`.** The state, effects and handlers moved unchanged; `diff -w` differs only in the function signature and `switchTab`, whose body is the old tab button's `onClick` unchanged. Everything listed below is the same as before:
  - **Fetches:** the same `fetchCommercialInquiries` and `fetchCommercialQuotations` calls with the same arguments and sort, the same KPI filters, and the same refresh on `portal-inquiry-changed` and when the tab becomes visible.
  - **Filters and memory:** the same filters, debounce and restore from memory.
  - **Pagination:** the same page size options and the same clamp to the last page.
  - **Actions:**
    - row click and Enter;
    - the expander, which only shows earlier versions when they exist;
    - the expanded panel's Copy, Edit and Open;
    - the row menu's Edit, Continue, Copy as new draft and View Quotation;
    - the select-all box;
    - the CSV and Excel export handlers.
  - **Views:** the filter controls and footer are identical, and so are both quotation views.
  - `useQueueView` moved into the page component, and still opens on the table.
- **Customer inquiry detail actions.** Each old button keeps its handler and its show and disable rules:
  - Copy to new version, Edit, Save, Calculate, Approve & Send to Sales, Approve Quotation, Cancel, Discard Revision and Copy.
  - `CommercialInquiryDetail` passes the same props, and every handler is a closure that ignores its argument, so dropping the click event changes nothing.
  - What moves is placement: non-primary actions go into "More actions", and the ActionBar still applies `disabled` inside the menu.
  - What is new is the explanatory titles on disabled actions.
- **Offer decision.** Accept, Reject and Request Clarification call `recordCustomerQuotationDecision` exactly as before, with the same reason rule and disabled rule.
- **Nothing new is shown to a customer.**
  - The header's `VersionLabel` and status badge use the same helpers and fields as before. `QuotationVersionLabel` reads fields already in the customer quotation view.
  - The copy dialog's `VersionLabel` reads the open inquiry.
  - Export CSV and Export Excel are now also reachable at phone width. Their data is unchanged.
- **Staff side.** The staff Offer column produces the same text through `quotationRef`. `portalCanceledSubtitle` produces the same "Superseded by V{n}" through `portalVersionLabel`.

### P6-2: FIX REQUIRED (one place still prints the old clause)

What the commit decides and does is correct:
- **No rewrite on open.**
  - Opening the modal on a CONFIRMED plan no longer rewrites or re-confirms it (`DrumSelectionWorkflowPanel.tsx:249-256`).
  - `planLifecycle` comes from the stored schedule on mount, so there is no race.
  - A mismatch shows "Apply line tolerance to all drum lines" (`:1270-1287`). The button changes the rows, `rowsNeedPersist` turns true (the row signature includes both tolerances), and the existing auto-confirm then saves the plan. The plan is confirmed only on that press.
  - An unconfirmed schedule still takes the line tolerance on open, as Phase 6 approved.
  - Read-only versions are untouched.
- **The cell saves on leaving.** It now saves once focus leaves the whole cell (`LineToleranceCell.tsx:91-98`), which closes N-F-1. Enter blurs to a target outside the cell, so it still saves.
- **The issued offer.** It prints 0% for lines with no tolerance (`offerTolerancePercent`, `commercialOfferDocument.ts:925-939`, used at `v2QuotationRepository.ts:982`). Issued snapshots are not changed.

The problem:
- The draft offer the VIP customer and staff read before issue still prints the template text for those same lines. `resolveCommercialOfferDisplayDocument` builds the LIVE_DRAFT document without a tolerance (`commercialOfferDocument.ts:838-862`), so `buildCommercialTerms` falls back to "+/- 5% per drum." (`:376-379`). It is shown in `VipCommercialOfferDocumentViewer` (Documents and Quotation tabs, `CommercialInquiryDetail.tsx:3240`, `:3442`).
- So under the owner's decision a quote whose lines have no tolerance shows ±5% on the draft and ±0% once issued.
- **Fix:**
  - pass `tolerancePercent: offerTolerancePercent(inquiry.lines || [])` in that call;
  - widen the `lines` input type, which already carries `cableTolerancePercent`;
  - add a test that the draft and the issued document print the same clause.

Still open for the owner: N-F2-6 (mixed lines) and N-F2-7 (the one-off data fix). Neither blocks this verdict.

### Regressions in items approved earlier

None found.
- **Items 2, 3, 11.** The register still opens on the table with the shared toggle, nothing stored. The number and row open through `openInquiry`, which remembers filters and page. Breadcrumbs are now buttons that `navigate()`, a PUSH as before, so Back still restores.
- **Items 4, 5, 6.** The header shows `VersionLabel`. The register expander and `InquiryVersionRows` are unchanged and now read the scoped versions endpoint. The quotation version wording is unchanged.
- **Item 8.** Edit and Save stay hidden on approved or earlier versions (`editHidden`), and Copy to new version still replaces Edit.
- **Item 9.** `LoadingState` is added to `ui` and exported. `designLayer.test.tsx` passes.
- **Items 12, 13, 16.** `TechnicalOfficeLoading` now renders the shared `LoadingState`, with the same markup. S2 and S5 only changed their loading line.
- **Items 14, 15.** These were untouched.
- **P6-1, P6-3, P6-4.**
  - The columns are still gone.
  - Row click, Enter and text selection behave as before in the customer, quotation and V2 lists. `CustomerInquiryTable` and `CustomerQuotationListViews` are verbatim moves.
  - There is still one row per inquiry.

### Non-blocking notes

- **N-F2-1. `listInquiryActivity` builds the family by key alone.** See `commercialRepository.ts:2604-2608`. This is base code, and customers can read it through the header Activity tab. It is clean after the re-key, but it should get the same customer scope as `listInquiryVersions`, so that it does not depend on clean data either.
- **N-F2-2. The migration `20261215220000_inquiry_one_working_version` was edited in place.**
  - Any database that already applied the earlier text (the scratch database, any staging) will not run step 1b.
  - `prisma migrate dev` will report the migration as modified.
  - Either confirm that no shared environment applied it, or move 1b into a new migration.
- **N-F2-3. Pre-deploy check for snapshot rows.** Run `SELECT COUNT(*) FROM "CommercialInquiry" WHERE "commercialMetadata"->>'portalSnapshot' = 'true'`. If it is not 0, link those rows to their live row before the re-key; otherwise each leaves its inquiry's version list.
- **N-F2-4. The DB tests of this commit were not run in this pass.** This covers `inquiryVersionGrouping.db.test.ts`. Confirm that they pass in the running `npm test`.
- **N-F2-5. Production duplicate check.** The first pass's check is still not recorded. After a dry run of the migration on a copy of production, `SELECT "inquiryGroupKey", COUNT(*) FROM "CommercialInquiry" WHERE "isCurrent" AND "status" = 'DRAFT' GROUP BY 1 HAVING COUNT(*) > 1` must be empty, or the unique index is skipped with only a warning.
- **N-F2-6. Mixed tolerances on one quote.** A quote with one line at ±2% and the rest without a tolerance now gives `[2, 0]`, so the clause falls back to "+/- 5% per drum". `a02f1db` printed ±2%. Under the owner's decision, 5% is wrong for every line of that quote. The owner should say what the clause says when lines differ: per line, the largest value, or a tolerance required before issue.
- **N-F2-7. Invented line tolerances on existing data are still there.**
  - Option 1 (the one-off data fix) was neither decided nor run.
  - Option 2 removed the silent rewrite on open. But any row edit in the modal (`DrumSelectionWorkflowPanel.tsx:184`), the Apply button, VIP Calculate or Auto-optimize on such a line still sets every drum row to the invented 0% (or 1%). The new value shows on screen after the edit.
  - Confirm with the owner whether to run option 1 before release.
- **N-F2-8. The mismatch banner compares strings** (`drumScheduleSummary.ts:131-135`).
  - Old rows without the `+`/`−` fields, or with "4.0" against "4", show the banner although the values agree.
  - Pressing Apply then changes the rows but not their signature, so nothing is saved.
  - Compare numbers instead.
- **N-F2-9. Version text still built on screens.** The batch lists this as open:
  - `InquiryVersionsPanel.tsx:111`, `:123`, `:131` and `:139`;
  - `InquiryVersionBanner.tsx:40`;
  - `CustomerOfferDecisionBar.tsx:104`;
  - the `CommercialInquiryDetail` notes.
  The `<option>` texts can use the string helper (`inquiryVersionLabel(...).text`) where the component cannot render.
- **N-F2-10. Owner sign-off on visible changes.** These are listed at `inquiry-versioning-followups.md:157-161`:
  - the Home photo banner and the navy hero are gone;
  - the mobile-only New button and the empty state's New Inquiry button are gone;
  - the breadcrumbs are buttons;
  - the action icons are gone.
- **N-F2-11. `useCustomerInquiryList.ts` is 374 lines,** over the "about 300" of 10.6. The fetch and the export handlers could move out.
- **N-F2-12. `V2CustomerInquiryDetailView` has two ways back to the same place.** It has both a "Back to My Inquiries" link and a breadcrumb to the same page. Its header shows no version label, which 10.1 asks for "where there is one". The old view had none either.
- **N-F2-13. Still open from the first pass.**
  - N-F-2: no end-to-end test of clearing the line tolerance.
  - N-F-3, N-F-4, N-F-5 and N-F-6.
  - N-F-7: N-P6-3; N-P6-15, which matters less now that open no longer reconfirms; N-P6-16 to N-P6-18.
  - N-F-8, N-F-9 and N-F-10.
  - N-F-1 is closed by `db5ad04`.

### Verdict

- **FIX REQUIRED: item 10.**
  - The customer inquiry screen shows two primary actions while an offer awaits the decision: `customerInquiryDetailPresentation.ts:430-440`, `CustomerQuotationView.tsx:221-245`, `CustomerOfferDecisionBar.tsx:116-142`.
  - The customer tour lost its Calculate and Approve quotation anchors: `tourSteps.ts:96`, `:107` against `ActionBar.tsx:139`.
- **FIX REQUIRED: P6-2.** The draft offer still prints "+/- 5% per drum" for lines with no tolerance (`commercialOfferDocument.ts:838-862`).
- **APPROVED:** items 1 to 9, 11 to 16, P6-1, P6-3 and P6-4. Items 1 and 7 are now approved; the migration is safe as written, given the pre-deploy checks in N-F2-3 and N-F2-5.

## Final whole-branch review, pass 3

Date: 2026-12-16. Branch `feature/inquiry-versioning` at `9af5a09`; reviewed `git diff bf2881a..9af5a09` against pass 2. Checks: `tscheck` total 40 (baseline); `customerScreenRules`, `phase6DrumToleranceAndRowOpen`, `designLayer`, `v2FoundationPrimitives`, `commercialOfferSingleSource`, `CustomerHomeHero`, `customerInquiryChromeGuard`: 71 pass, 0 fail; `inquiryVersionGrouping.db.test.ts` on the scratch database: 4 pass (it runs steps 1b and 1c limited to its own rows, so 1c is valid PostgreSQL). The migration itself was not run.

### Findings

1. **FIX REQUIRED (item 10.2): the one primary is not in the ActionBar while an offer waits.** `customerInquiryPrimaryAction` now returns `offer_decision`, the inquiry bar shows no primary and the Standard tab's Accept is secondary, so only one filled primary shows. But that primary is the page-local orange "Accept Offer" in `CustomerOfferDecisionBar.tsx:116-142`, rendered above the page header (`CommercialInquiryDetail.tsx:2262`, header at `:2337`). 10.2 and the Done-when ask for the one primary "in the ActionBar", in the same place on every page; 10.1 forbids a page-local button row. Pass 2 asked for exactly this ("render the decision through that ActionBar instead of a second bar or a page-local row"). **Fix:** when `offerDecisionPending`, let `CustomerInquiryPrimaryActions` carry Accept Offer as the `primary`, Request Clarification and Decline as `reason` actions in More actions, and Download Offer PDF as secondary. Keep `CustomerOfferDecisionBar` as an information strip only (number, total, validity, clarification badge), placed under the header. Extend the test so the offer bar has no decision buttons. Hiding the header primary loses nothing: Copy to new version stays on the bar and Calculate, Approve and Send to Sales stay in More actions.
2. **Non-blocking: two primaries can still show in narrow states.** `CustomerQuotationView.tsx:216` shows its decision card on `issued && !customerDecision`. The page uses `offerAwaitsCustomerDecision`, which is false for a draft or OPEN lifecycle, a computed total of 0, or `issuedAt` unset with status ISSUED. In those states Accept is `primary` beside the header's primary (Standard path). **Fix:** pass the page predicate in and show the card only when it is true (rc7 already says no decision there).
3. **Fixed (tour).** `ActionBar.tsx:142` and `:174` render `data-tour`; Calculate, Approve Quotation and Send to Sales carry it. Non-blocking: a menu item is not rendered while the menu is closed, so the Calculate step is skipped whenever Calculate is not the primary (after calculation, and while an offer waits). This is recorded in the follow-ups; the first-run draft state keeps both steps.
4. **Fixed (P6-2).** `commercialOfferDocument.ts:849-850` passes `offerTolerancePercent(inquiry.lines)` into the draft, the same function as the issued offer (`v2QuotationRepository.ts:982`). `cableTolerancePercent` is not hidden from customers (`commercialProjection.ts:11`), so both documents print the same clause. The new test covers 0% and 3%. Mixed lines still print the template 5% on both (N-F2-6, owner).
5. **Fixed (N-F2-1).** `listInquiryActivity` (`commercialRepository.ts:2605-2612`) limits the family to the inquiry's `customerId`; the DB test covers it.
6. **Migration 1c: correct and cannot cross customers** (`migration.sql:38-53`). `customerId` is NOT NULL and the join requires equality. `DISTINCT ON (s.id)` with `ORDER BY s.id, …` is valid. 1c runs after 1b, so it copies the re-keyed key. Snapshots are isCurrent=false, so the unique-index check is unaffected. Non-blocking:
   - A version copied *from* a snapshot (`supersedesInquiryId` = the snapshot, `inquiryPortalLifecycleRepository.ts:501`) is neither an anchor nor reached in 1b (`:21`, `:27`), so it keeps its old key while 1c moves its snapshot. If the N-F2-3 count is not 0, also re-key the descendants of snapshots after 1c.
   - `COALESCE(meta->>'displayInquiryNumber', inquiryNumber)` does not treat `''` as missing, unlike `displayInquiryNumber()`. Use `COALESCE(NULLIF(TRIM(…),''), "inquiryNumber")`; an unmatched snapshot just keeps its key.
   - The migration was edited in place again (N-F2-2): a database that already applied it gets neither 1b nor 1c.
7. **Partly fixed (N-F2-8), non-blocking.** `sameTolerance` (`drumScheduleSummary.ts:119-122`) fixes "4.0" against 4. An old row without the +/- fields (undefined) still shows the banner, and Apply does not change `drumPlanRowsSignature` (`drumPlanConfirmReadiness.ts:83-84` falls back to `drumTolerancePercent`), so nothing is saved and the banner returns. **Fix:** fall back to `drumTolerancePercent` for an undefined side, as the signature does.

### Verdicts

| Item | Verdict |
|---|---|
| 1. One inquiry, versions as children | APPROVED (1c checked) |
| 2. Registers open on the table | APPROVED |
| 3. Number opens; Back restores | APPROVED |
| 4. Version shown in the open inquiry | APPROVED |
| 5. One row, versions nested | APPROVED |
| 6. Quotation carries the version | APPROVED |
| 7. Version control and Activity; versions for all roles | APPROVED (Activity now scoped) |
| 8. Edit in place or copy | APPROVED |
| 9. Shared design layer | APPROVED |
| 10. Screen design rules | FIX REQUIRED (finding 1) |
| 11. Lists open on the list | APPROVED |
| 12. TO manager overview | APPROVED |
| 13. TO engineer My work | APPROVED |
| 14. Sales one path | APPROVED |
| 15. Standard path | APPROVED |
| 16. TO request pages | APPROVED |
| Phase 6 (P6-1 to P6-4, 0% clause) | APPROVED |

### Overall verdict

**FIX REQUIRED**: item 10 only (finding 1, a small change in `CustomerInquiryPrimaryActions` and `CustomerOfferDecisionBar`). Everything else is approved, subject to the pre-deploy checks N-F2-3 and N-F2-5 and the owner items N-F2-6, N-F2-7 and N-F2-10.

## Final whole-branch review, pass 4

Date: 2026-12-16. Branch `feature/inquiry-versioning` at `2815bd9`; reviewed `git diff 9af5a09..2815bd9`. Checks: `tscheck` total 40 (baseline); `customerScreenRules` and `phase6DrumToleranceAndRowOpen`: 27 pass, 0 fail. Other items rely on pass 3.

### What is fixed

- **Pass 3 finding 1 (fixed).** While an offer waits, Accept Offer is the one `primary` on the inquiry ActionBar (`CustomerInquiryPrimaryActions.tsx:83`, `customerInquiryPrimaryAction` returns `offer_decision`, so Copy to new version, Approve and Calculate are secondary or in the menu). Download Offer PDF and Drum Schedule are bar secondaries; Request Clarification and Decline are menu `reason` actions. The strip (`CustomerOfferDecisionBar.tsx:186-216`) has no buttons and sits under the header (`CommercialInquiryDetail.tsx:2424`). Hooks are sound: `CustomerOfferDecision` is a component, so `useCustomerOfferDecision` runs unconditionally. Errors from accept, decide and download reach the bar's `error`. A failed reason confirm keeps the typed text (`ActionBar.tsx:212-217`); a success closes the box. The notice and the reload after a decision are kept. One primary was traced for VIP and Standard: offer waiting, clarification requested (still pending, badge shown), draft revision, zero total and accepted (not pending: the normal bar).
- **Pass 3 finding 2 (closed).** `showDecision={false}` (`CommercialInquiryDetail.tsx:3543`) removes the Quotation tab's decision card from the inquiry screen.
- **Findings 6 and 7 (fixed).** `NULLIF(TRIM(…),'')` in 1c. The drum check reads a missing side from `drumTolerancePercent`. The banner uses the same function (`DrumSelectionWorkflowPanel.tsx:249`).

### Findings

1. **FIX REQUIRED: the reason confirm is not disabled while the decision runs.** `ActionBar.tsx:208` disables only on the bar's `busy` prop, and `CustomerActionBar` never passes it. The action's own `disabled: offer.busy` is ignored there. The old bar disabled its confirm on `busy`, so this is lost behaviour.
   - A double click on "Send clarification request" records CLARIFICATION twice. The server gate allows it (`v2QuotationRepository.ts:1739`), so Sales is notified twice.
   - A double Decline shows a CONFLICT error, which also hides the success notice.
   - **Fix:** `disabled={busy || reasonAction.disabled || …}`.
2. **FIX REQUIRED: a Standard customer can lose the only way to decide an issued offer.** `showDecision={false}` removes the tab card in every state. But the page's predicate treats `portalLifecycle === 'OPEN'` as draft (`CommercialInquiryDetail.tsx:2184`). An explicit `portalLifecycle: 'OPEN'` is written on any DRAFT edit with metadata (`commercialRepository.ts:1064`) or by `backfillPortalLifecycles`. It wins over the status (`inquiryPortalLifecycle.ts:19-21`), and the Standard submit (`commercialRepository.ts:803`, `v2InquiryConfigurationRepository.ts:967`) and the issue step (`v2QuotationRepository.ts:1172`) never reset it.
   - So a submitted, QUOTED Standard inquiry with an issued offer can still read OPEN. It then shows no offer bar and no Accept, Clarify or Decline anywhere: these are the only two decision screens. The server would accept the decision.
   - Before this commit the tab card covered this state.
   - Hiding the decision for a zero total or a real draft revision is acceptable (rc7).
   - **Fix:** count as draft only a version that is really a draft, for example `draft: inquiry.status === 'DRAFT' || isDraftRevision`, so the ActionBar carries the decision. Add a test: QUOTED, explicit OPEN, issued offer gives `offerAwaitsCustomerDecision` true.
3. **Non-blocking, pre-existing: the success notice for Accept or Decline closes when the reload finishes.** The `CustomerOfferDecision` wrapper unmounts once the offer stops waiting (`CommercialInquiryDetail.tsx:2346`). The old bar had the same condition. **Fix:** keep the wrapper mounted whenever a customer has `v2Quotation`.
4. **Non-blocking (10.6): the ternary duplicates the 28-prop `CustomerInquiryPrimaryActions` block, about 40 lines, in `CommercialInquiryDetail.tsx`.** The fix for 3 removes the duplicate too.

### Verdict

- **Item 10: FIX REQUIRED** (findings 1 and 2, both small).
- **Overall: FIX REQUIRED.** Every other item stays APPROVED per pass 3, subject to N-F2-3, N-F2-5 and the owner items.

## Final whole-branch review, pass 5

Date: 2026-12-16. Branch `feature/inquiry-versioning` at `2270de0`; reviewed `git diff 2815bd9..2270de0`. Checks: `tscheck` total 40 (baseline); `customerScreenRules`: 13 pass, 0 fail. Other items rely on passes 3 and 4.

### Pass 4 findings

1. **Fixed.** The reason confirm reads the live action's `disabled` (`ActionBar.tsx:208`, `reasonAction` from `visible` at `:88`), so `offer.busy` blocks a double Clarification or Decline.
2. **Fixed for V1.** `draft: inquiry.status === 'DRAFT' || isDraftRevision` (`CommercialInquiryDetail.tsx:2185`). Issue sets status QUOTED (`v2QuotationRepository.ts:1169-1173`) and a copy starts as DRAFT, so a real draft or draft revision never shows the decision. The rc7 zero-total clause is unchanged.
3. **Fixed.** The wrapper is always mounted (`CommercialInquiryDetail.tsx:2348`). A reload after a decision takes the refresh path, so the page and the notice stay. With a null quotation it does nothing: `offerActions` is `[]`, the dialog is closed, and staff never mount it.
4. **Fixed.** One `CustomerInquiryPrimaryActions` block. One primary still holds: Accept while the offer waits, otherwise `customerInquiryPrimaryAction`.

### New findings

5. **FIX REQUIRED: a customer cannot decide any issued V2+ offer.** `isDraftRevision` (`CommercialInquiryDetail.tsx:1173-1178`) is true whenever `versionNo > 1`, `supersedesInquiryId` is set (every copy, `inquiryPortalLifecycleRepository.ts:501`) and the lifecycle is OPEN **or NOT_SUBMITTED**. A submitted, quoted V2 reads NOT_SUBMITTED (calculate writes it, `:149`; QUOTED maps to it) or OPEN. So `customerOfferDecisionPending` is false: there is no strip and no Accept, Clarify or Decline. The Quotation tab card is gone (`showDecision={false}`, 2815bd9). Only Approve Quotation remains, and only when the lifecycle reads NOT_SUBMITTED. This is a branch regression from 2815bd9 that pass 4 missed. The new test asserts `|| isDraftRevision` (`customerScreenRules.test.tsx:285`), so it locks the bug in.
   - **Fix:** `draft: inquiry.status === 'DRAFT'`. That covers real drafts and draft revisions, because issue always sets QUOTED.
   - Add a behavioural test: V2, `supersedesInquiryId` set, QUOTED, NOT_SUBMITTED or explicit OPEN, issued offer gives pending true. Pass 4's requested behavioural test for V1 is also still missing; the tests check the source with regex only.
6. **Non-blocking: a second clarification can still be sent during the reload.** `decide` clears `busy` before `await onDecided()` (`CustomerOfferDecisionBar.tsx:92-93`). The reason box closes only after the reload, and Clarification stays pending. A customer who closes the notice before the reload ends meets an enabled confirm. **Fix:** clear `busy` after `onDecided`, in a `finally`.

### Verdict

- **Item 10: FIX REQUIRED** (finding 5, a one-line change plus a test).
- **Overall: FIX REQUIRED.** Every other item stays APPROVED per passes 3 and 4, subject to N-F2-3, N-F2-5 and the owner items.

## Final whole-branch review, pass 6

Date: 2026-12-16. Branch `feature/inquiry-versioning` at `94b4fb0`; reviewed `git diff 2270de0..94b4fb0`. Checks: `tscheck` total 40 (baseline); `customerScreenRules`: 14 pass, 0 fail. Other items rely on passes 3 to 5.

### Pass 5 findings

5. **Fixed.** `customerOfferDecisionPendingFor` (`CustomerOfferDecisionBar.tsx:36-47`) counts only `status === 'DRAFT'` (case-insensitive) as a draft; the page uses it (`CommercialInquiryDetail.tsx:2180-2190`) with no `isDraftRevision`, portal flag or version number.
   - A copy is created with `status: 'DRAFT'` (`inquiryPortalLifecycleRepository.ts:493`); issue sets QUOTED (`v2QuotationRepository.ts:1169-1174`); `QUOTED` may only go to `CLOSED` (`v2InquiryWorkflow.ts:19`). So a real draft or a draft revision never shows the decision, and a submitted, quoted V1 or V2 always does, whatever its stored OPEN / NOT_SUBMITTED flag. A copy has its own quotation (fetched by the new inquiry id), so it never inherits V1's offer.
   - Zero total still hides it (`offerAwaitsCustomerDecision`, `:25`). One primary holds: pending gives `offer_decision`, so Accept is the only `primary` (`CustomerInquiryPrimaryActions.tsx:73-114`); otherwise the existing order applies.
   - Behaviour test added (`customerScreenRules.test.tsx:295-313`). The helper takes no version or portal flag, so V1 and V2 with OPEN or NOT_SUBMITTED cannot differ; the source assertion (`:284`) pins the page to `inquiry.status`.
6. **Fixed.** `busy` clears in a `finally` after `await onDecided()` (`CustomerOfferDecisionBar.tsx:111-117`). `load()` catches its own errors (`CommercialInquiryDetail.tsx:818-829`), and if `onDecided` did throw, `finally` still clears `busy`; the failure path before it clears `busy` too (`:100-102`).

### New findings

7. **Non-blocking: a short stale window after the reload.** `load()` resolves before the quotation effect refetches (`CommercialInquiryDetail.tsx:1081-1089`, keyed on `refreshGeneration`), so Accept is briefly enabled on the old quotation. The open success dialog covers it, and a repeat ACCEPT or REJECT gets CONFLICT from the server (`v2QuotationRepository.ts:1726`), so nothing is recorded twice.
8. **Non-blocking, pre-existing on main: a superseded version with an undecided issued offer still shows Accept.** The server does not check `isCurrent` (`v2QuotationRepository.ts:1721-1728`). Owner follow-up.

### Verdict

- **Item 10: APPROVED.**
- **Overall: APPROVED.** Every other item stays APPROVED per passes 3 to 5, subject to the pre-deploy checks N-F2-3 and N-F2-5 and the owner items N-F2-6, N-F2-7 and N-F2-10.

## Owner decisions review, pass 7

Date: 2026-12-16. Branch `feature/inquiry-versioning`; reviewed the single commit `26c89e8` (`git diff e44dcb0..26c89e8`), which applies the owner decisions 2, 4, 6 and 8 recorded under "Owner decisions (16 Dec 2026)" in `inquiry-versioning-followups.md`.

### Checks run

- `bash /tmp/tscheck.sh`: total 40, the same as the baseline, with no new files in the error list.
- Targeted tests against the local scratch database (`eland_branch` on port 5433), one file at a time:
  - `src/components/common/phase6DrumToleranceAndRowOpen.test.tsx`: 14 pass, 0 fail.
  - `src/domain/commercialOfferDocument.test.ts`: 13 pass, 0 fail.
  - `src/server/commercialOfferPdfLayout.test.ts`: 8 pass, 0 fail.
  - `src/components/customer/customerScreenRules.test.tsx`: 14 pass, 0 fail.
  - `src/components/ui/designLayer.test.tsx`: 23 pass, 0 fail.
  - `src/server/salesOrderAcceptRace.test.ts`: 4 pass, 0 fail, 0 skipped.
  - `src/server/elandProcessBackfill.db.test.ts`: 2 pass, 0 fail, 0 skipped.
  - `src/server/salesCreatedStandardPath.db.test.ts`: 6 pass, 0 fail, 0 skipped.
  - Extra: `src/domain/commercialOfferSingleSource.test.ts`: 6 pass, 0 fail.
- The migration is recorded as applied in the scratch database's `_prisma_migrations`.
- The migration's jsonb expressions were run read-only (a `SELECT` over literal values, no table touched) for SQL NULL, JSON `null`, an array, a string, an object with `inquiryProcessCode: null` and an object with a valid code. The first five are treated as "no process" and get a clean object with the four keys. The last one is left alone.
- A scratch script (outside the repository) called the new tolerance helpers on edge cases. Findings 1 and 2 come from it.

### What was confirmed correct

- Decision 2, clause text. When all lines agree, the clause is the one value ("+/- 2% per drum."). When no line has a tolerance, it is "+/- 0% per drum.". When plus and minus differ on every line, it is "+2% / -1% per drum.". When the lines differ, it is "As stated for each line in the Commercial Offer table.". With no lines it returns null, and the clause falls back to the template's "+/- 5% per drum." as before. Prisma `Decimal` values go through `Number(...)`, and "2.5" matches "2.50".
- Decision 2, data. The issue path loads the inquiry with `loadV2InquiryScoped` (`include` returns every scalar, so `lineNumber` and `configurationPayload` are there). The draft PDF path selects both fields (`v2QuotationRepository.ts:1041-1046`). The customer projection keeps `configurationPayload` on lines (`commercialProjection.ts:11-22`), so the customer's draft screen sees the same minus value as the PDF.
- Decision 2, other readers of `itemDescription`. The tolerance goes only into the offer document (the issued snapshot and the draft). The stored `CommercialQuotationLine.itemDescription` is not changed, so sales order creation and release (`salesOrderReleaseService.ts:134`, `:164`, `:520`, `commercialRepository.ts:2571`) still copy the plain text. The screen viewer (`VipCommercialOfferDocumentViewer.tsx:277-283`) shows every line after the first as the muted subtitle, so the tolerance shows there as muted text. No CSV or Excel export reads the offer snapshot lines. Issued offers frozen before this commit are not changed.
- Decision 4. `loadV2InquiryScoped` returns `isCurrent` (a scalar on `CommercialInquiry`, `schema.prisma:1624`), and `inquiryNumber` is unique, so a lookup by number cannot land on another version. `CONFLICT` maps to 409 in `handleErr` (`v2InquiryConfigurationRoutes.ts:161`). The only server path that records a customer decision is `POST /:id/quotation/customer-decision`. Both client callers (`CustomerOfferDecisionBar` and `CustomerQuotationView`, which the page mounts with `showDecision={false}`) go through it. The page passes `inquiry.isCurrent !== false`, and `isCurrent` already reaches the page (it is read at `CommercialInquiryDetail.tsx:858`).
- Decision 8, SQL. The statement is correct on jsonb (see the checks above). It is idempotent: the WHERE clause excludes rows that now carry a valid code, and the test proves that a second run changes 0 rows. A recorded `STANDARD_WORKFLOW` (sales-created) or `VIP_FAST_TRACK` is never touched. The validity rule matches `readInquiryProcessFromMetadata`, which also checks only the code. Matching on any of the inquiry's quotations is a superset of the old per-quotation name rule, which is the intent.
- Decision 8, code. `isVipFastTrackOffer` now reads only `getInquiryProcessCode`, and no caller still passes customer names (tsc is clean). No other server code decides an inquiry's process from the customer name.

### Findings

1. **Non-blocking (decision 2): on the issued path, the "lines differ" test and the clause use every inquiry line, but the table prints quotation lines, and a quotation line with no matching inquiry line prints "Tolerance +/- 0% per drum".** See `v2QuotationRepository.ts:867`, `:913-915` and `:996`. If the inquiry has a line that the quotation does not carry, the clause can point to the table even though every printed line has the same tolerance. If a quotation line matches neither `inquiryLineId` nor `lineNumber`, `{}` is passed and the line claims 0%, a value nobody set. In normal data, quotation lines map 1:1 through `inquiryLineId`, so this is an edge case.
   - **Fix:** resolve each quotation line's tolerance line once (`inqLine ?? find by lineNumber`), then compute `offerTolerancesDiffer` and `offerToleranceClauseText` from those resolved lines. When a quotation line has no inquiry line, print no per-line label, and let the clause fall back to the per-line text only if the resolved lines differ.
2. **Non-blocking (decision 2): `withOfferLineTolerance` adds the tolerance to the last line of any multi-line description, even when that line is not the "Code:" sub-line.** See `commercialOfferDocument.ts:1009-1017`. The scratch script showed that `"NA2XS2Y 1x240\nRM/35 12/20kV"` becomes `"…\nRM/35 12/20kV · Tolerance +/- 2% per drum"`. `splitDescription` then finds no "Code:" or "Tolerance" sub-line, so the PDF prints the tolerance in the bold main text, not the muted sub-line. This needs a quotation line with a line break in its description and no material number and no drums.
   - **Fix:** append to the last line only when it matches `/^\s*Code:/i`; otherwise add the label as its own last line. Add one test with a two-line description and no code.
3. **Non-blocking (decision 4): the current-version check runs before, and outside, the gated update.** See `v2QuotationRepository.ts:1739` and the gate at `:1757`. If Sales creates a new version between `loadV2InquiryScoped` and the `updateMany`, the accept (with its draft sales order), reject or clarification still lands on the version that has just been superseded. The window is short, but closing it costs one line.
   - **Fix:** add `inquiry: { isCurrent: true }` to `decisionWhere`, so the same atomic gate checks it. A count of 0 then gives the same CONFLICT message. Extend `salesOrderAcceptRace.test.ts` with a superseded inquiry.
4. **Non-blocking (decision 6): moving cables to slate-600 brings cables closer to offer, not further apart.** See `index.css:41`. The background tints of cables (`slate-50 #f4f7fb`) and offer (`brand-50 #eef4fa`) are a CIE76 distance of about 1.9 apart, which looks the same. So the band and dot colour carries the difference. Cables `#2b5a8a` against offer `#0050a2` is a distance of about 22. The old `slate-400 #6c8db0` was about 39. The change does raise the cables colour's contrast from about 3.2:1 to 6.7:1, but the band and dot are not text, and 3:1 is enough for them. The new test checks only that the hex values differ, not that they look different.
   - On `aluminium-50`: it is acceptable under "existing colours with small changes". It is the light tint of the existing `aluminium-500` family (`#e0f2fe` is the usual light pair of `#0284c7`), it is used only by the stage token, and it fixes the real collision: `sky-50` was the same hex as `brand-50`, so drums and offer had the same background.
   - **Fix:** show the owner both cables shades on the card band and the dot. If cables and offer should read further apart, keep `slate-400` for cables, or choose a greyer slate. Optionally, have the test check a minimum perceptual distance instead of plain hex inequality.
5. **Non-blocking, pre-deploy (decision 8): the `'%eland%'` substring also matches other names, such as Zeeland, Cleland, Freeland or Leland.** See `migration.sql:21` and `:24`. The old rule had the same false positives, but it only decided whether a customer could see a draft offer PDF. Now a match makes the inquiry VIP on every screen and every server path. That includes Calculate in place of Submit, `advanceVipInquiryToReadyForCommercial` on issue (`v2QuotationRepository.ts:1181`), the VIP notification in place of `STANDARD_QUOTATION_ISSUED` (`:1231`), and the VIP flag in the sales workbench (`salesWorkbenchView.ts:35-39`).
   - **Fix:** before deploying, run a read-only `SELECT DISTINCT` of the customer names (inquiry and quotation) that the WHERE clause matches, and confirm that every one is Eland. The migration is not deployed yet, so if any is not Eland, narrow the WHERE clause (for example to Eland's `customerMasterId`) before it ships.
6. **Non-blocking, pre-deploy (decision 8): older Eland inquiries already moving on the Standard path switch to VIP mid-flight.** These are inquiries that are SUBMITTED or UNDER_REVIEW, with an active Standard workflow instance and no recorded process. Until now they read Standard on every screen except the offer PDF, because `getInquiryProcessCode` defaults to Standard. After the migration, `assertStandardSubmitAllowed` refuses a resubmit, and an issue takes the VIP branch described in finding 5. The followups note documents the Calculate change but not the mid-flight case. The owner asked to record what the PDF assumed, so the change itself is consistent with the ask.
   - **Fix:** add a count to the same pre-deploy query: matched rows whose status is not DRAFT, QUOTED or CLOSED, or that have an active `WorkflowInstance`. If the count is not zero, either get the owner's word or leave those rows out. Add one sentence about it to the decision 8 note.
7. **Non-blocking (documentation and tidy-up).**
   - `inquiry-versioning-followups.md:185-186` still says that lines which differ get the template's +/- 5% and that this "needs the owner's word". Mark it as superseded by decision 2.
   - The test title at `customerScreenRules.test.tsx:295` ("shows on every submitted, quoted version") now needs "current" in it.
   - `offerTolerancePercent` (`commercialOfferDocument.ts:940`) has no production caller left. Remove it, or say in its comment that it is kept only for older tests.
8. **Observation, no change needed:** `isElandCustomer` (`src/app/shellRoutes.ts:310`, `src/services/inquiryQuotationHomeService.ts:64`) still matches "eland" in the signed-in user's company, email or user name. It decides the portal's tabs and status labels, not an inquiry's process, so decision 8 does not cover it.

### Verdict

- **Decision 2: APPROVED** (findings 1 and 2 are edge cases, recommended before the next offer is issued with mixed tolerances).
- **Decision 4: APPROVED** (finding 3 is a one-line hardening, recommended).
- **Decision 6: APPROVED** (finding 4 is a visual judgement for the owner; `aluminium-50` is acceptable).
- **Decision 8: APPROVED**, on condition that the pre-deploy query in findings 5 and 6 runs before deployment and its result is checked.
- **Overall: APPROVED.** No blocking findings. The pre-deploy checks N-F2-3 and N-F2-5 still stand, plus the decision 8 query above.

## Owner decisions review, pass 8

Date: 2026-12-16. Branch `feature/inquiry-versioning`; reviewed the single commit `177da08` (`git show 177da08`), which answers the pass 7 findings 1 to 8.

### Checks run

- `bash /tmp/tscheck.sh`: total 40, the same as the baseline, with no new files in the error list.
- Targeted tests against the local scratch database (`eland_branch` on port 5433), one file at a time:
  - `src/components/common/phase6DrumToleranceAndRowOpen.test.tsx`: 14 pass, 0 fail.
  - `src/domain/commercialOfferDocument.test.ts`: 13 pass, 0 fail.
  - `src/domain/commercialOfferSingleSource.test.ts`: 6 pass, 0 fail.
  - `src/server/commercialOfferPdfLayout.test.ts`: 8 pass, 0 fail.
  - `src/components/ui/designLayer.test.tsx`: 23 pass, 0 fail.
  - `src/components/customer/customerScreenRules.test.tsx`: 14 pass, 0 fail.
  - `src/server/salesOrderAcceptRace.test.ts`: 4 pass, 0 fail, 0 skipped.
  - `src/server/elandProcessBackfill.db.test.ts`: 2 pass, 0 fail, 0 skipped.
  - `src/server/salesCreatedStandardPath.db.test.ts`: 6 pass, 0 fail, 0 skipped.
- Prisma 6.16.2 with query logging, run from a scratch script outside the repository inside a transaction that was rolled back: the `updateMany` with `inquiry: { isCurrent: true }` is sent as one `UPDATE "CommercialQuotation" ... WHERE id = $1 AND (customerDecision IS NULL OR customerDecision = $2) AND EXISTS (SELECT ... FROM "CommercialInquiry" t0 WHERE t0."isCurrent" = true AND "CommercialQuotation"."inquiryId" = t0."id")`. Prisma does not read the ids first, so the gate stays a single atomic statement. In the same rolled-back transaction, a quotation on a current inquiry gave a count of 1 and a quotation on a superseded inquiry gave a count of 0. No rows were left behind.
- PostgreSQL 16, read-only `SELECT` over literal strings with `~* '\meland'` (`standard_conforming_strings` is on, so `'\m'` reaches the regex engine as written, and `prisma migrate deploy` sends the file unchanged). These match: "ELAND Cables", "Test VIP Customer (ELAND Cables)", "Eland-UK", "elandcables", "eland_cables", "ELAND123", "Sun Eland", "Elandia Ltd". These do not match: "Zeeland Wire", "Cleland Power", "Freeland", "Leland", "xeland", "1eland", "_eland", "ÉLAND". The scratch database has no inquiry or quotation names that match.
- The migration checksum recorded in the scratch database's `_prisma_migrations` equals the checksum of the edited file, so the scratch database ran the new version.

### Pass 7 findings

1. **Fixed.** `toleranceLineFor` (`v2QuotationRepository.ts:869-871`) resolves each quotation line by `inquiryLineId`, then by `lineNumber`. The "lines differ" test, the labels and the clause all read only the resolved lines (`:872-875`, `:921-924`, `:1004-1006`), and a quotation line with no inquiry line gets no label instead of a false 0%. The draft PDF uses the same builder, so it follows. See new finding A for the fallback when no line resolves.
2. **Fixed.** `withOfferLineTolerance` (`commercialOfferDocument.ts:1009-1017`) now appends to the last line only when it starts with "Code:". The new test checks a two-line description with no code, and `splitDescription` returns the tolerance as the muted sub-line. This also fixes a case pass 7 did not name: an issued line with drums but no material number has the sub-line "6 Drums x 1000 m", which `splitDescription` treats as main text. Before, the tolerance was appended to it and printed bold. Now it gets its own muted line.
3. **Fixed.** `decisionWhere` (`v2QuotationRepository.ts:1767-1772`) carries `inquiry: { isCurrent: true }`. The relation is a required many-to-one (`schema.prisma:2024-2025`), so the filter is valid, and the checks above show it compiles to one atomic UPDATE and still lets the race test pass (one winner, one CONFLICT). Two small points remain, both non-blocking: the race test was not extended with a version superseded between the pre-check and the update (the existing "earlier version" test only reaches the pre-check), and see new finding B for the error message.
4. **Fixed.** Cables is back to `slate-400` (`index.css:43`), the comment says why, and only drums has the new `aluminium-50` background. The design-layer test matches.
5. **Fixed.** The migration matches `~* '\meland'` on both the inquiry and the quotation name, so Eland must start a word. The DB test seeds "Zeeland Wire" and "Cleland Power" and proves both are untouched. See new finding C for the header query.
6. **Addressed by documentation.** The followups note now says that an older Eland inquiry moving on the Standard path switches to VIP, and that the owner called this old data test data. With the owner's word, the extra count is not needed. It is still worth telling the owner, as planned.
7. **Mostly fixed.** The superseded followups sentence is marked (`inquiry-versioning-followups.md:185-187`) and the test title now says "current". `offerTolerancePercent` is kept for its tests, which is fine, but its comment is stale (new finding D).
8. **Observation, unchanged.** `isElandCustomer` still decides only the portal's tabs and labels.

### New findings

A. **Non-blocking (decision 2): when no quotation line resolves to an inquiry line, the clause can point to labels that are not printed.** See `v2QuotationRepository.ts:1004-1006`. With `offerToleranceLines` empty, the clause falls back to every inquiry line. If those differ, it reads "As stated for each line in the Commercial Offer table.", but `perLineTolerance` is false (it was computed on the empty list), so no line carries a label. When the inquiry lines agree, the fallback prints their one value, which is sensible: the offer is for that inquiry. This needs every quotation line to have neither a valid `inquiryLineId` nor a matching `lineNumber`, so it is very rare.
   - **Fix:** in the fallback, use the inquiry lines' value only when they agree, and otherwise pass null so the template clause applies, for example `offerToleranceLines.length ? offerToleranceClauseText(offerToleranceLines) : offerTolerancesDiffer(inquiryLines) ? null : offerToleranceClauseText(inquiryLines)`. The same reasoning leaves one accepted edge: when some lines resolve and their tolerances differ, a quotation line that does not resolve shows no label under a clause that points to the table. That follows the pass 7 recommendation and needs no change.

B. **Non-blocking (decision 4): when the new gate refuses because the version was superseded meanwhile, the message says the quotation is already decided.** See `v2QuotationRepository.ts:1804` ("Quotation already ACCEPT.") and `:1857` ("Quotation already decided." when there was no earlier decision). The code is CONFLICT, which is right, but the customer is told the wrong reason.
   - **Fix:** when `gated.count === 0`, re-read the inquiry's `isCurrent`; if it is false, throw the same "This is an earlier version..." message as the pre-check. Add the superseded-in-between case to `salesOrderAcceptRace.test.ts` (seed a current inquiry, flip `isCurrent` to false after `getV2CurrentQuotation` by calling the gate directly, or assert on the update's count as the scratch check above did).

C. **Non-blocking, pre-deploy (decision 8): the header's read-only SELECT lists only inquiry names.** See `migration.sql:9`. The UPDATE also matches an inquiry through any of its quotations' names (`:24-27`), so a non-Eland inquiry whose quotation carries a matching name would not show in the list. Note also that `\m` anchors only the start of the word, so a name such as "Elandia Ltd" matches; the listing is what catches that.
   - **Fix:** extend the header query with `UNION SELECT DISTINCT "customerName" FROM "CommercialQuotation" WHERE "customerName" ~* '\meland'`, or run that second query as part of the pre-deploy check.

D. **Non-blocking (tidy-up): `offerTolerancePercent`'s comment is stale.** See `commercialOfferDocument.ts:936-938`. It still says the clause falls back to the template text when lines disagree, which decision 2 replaced.
   - **Fix:** say that the clause now uses `offerToleranceClauseText` and that this helper is kept for its tests.

### Verdict

- **Decision 2: APPROVED** (finding A is a rare edge case with a one-line fix, recommended).
- **Decision 4: APPROVED** (the gate is atomic and correct; finding B is a message and test improvement).
- **Decision 6: APPROVED.**
- **Decision 8: APPROVED**, on condition that the pre-deploy listing runs on both inquiry and quotation names (finding C) and every listed name is Eland.
- **Overall: APPROVED.** No blocking findings. The pre-deploy checks N-F2-3 and N-F2-5 still stand, plus the decision 8 listing.

## Owner decisions review, pass 9

Date: 2026-12-16. Branch `feature/inquiry-versioning`; reviewed the single commit `4f4c63a` (`git show 4f4c63a`), which answers the pass 8 findings A to D.

### Checks run

- `bash /tmp/tscheck.sh`: total 40, the same as the baseline.
- Targeted tests against the local scratch database (`eland_branch` on port 5433), one file at a time:
  - `src/server/salesOrderAcceptRace.test.ts`: 4 pass, 0 fail, 0 skipped.
  - `src/domain/commercialOfferSingleSource.test.ts`: 6 pass, 0 fail.
  - `src/components/common/phase6DrumToleranceAndRowOpen.test.tsx`: 14 pass, 0 fail.
- Behaviour check for finding B, from a scratch script outside the repository against the scratch database. It seeded a current inquiry with an issued quotation, then wrapped the shared Prisma client so that the inquiry's `isCurrent` was set to false by a separate, committed statement after the pre-check had passed and just before the gated update (for ACCEPT, at the start of the interactive transaction, before `tx.commercialQuotation.updateMany`). Results:
  - REJECT, CLARIFICATION and ACCEPT each failed with code CONFLICT and the message "This is an earlier version. Open the current version of the inquiry to decide on its offer."
  - After each refusal the quotation still had no decision and status SUBMITTED, no sales order existed, and the inquiry's portal lifecycle was unchanged. So the CONFLICT thrown inside the ACCEPT transaction still rolls it back, and the `catch` around it passes the error through (it only remaps P2002).
  - Control: two concurrent REJECTs on a current quotation in CLARIFICATION gave one success and one CONFLICT "Quotation already CLARIFICATION.", so the old message still shows when the version is current.
  - All seeded rows, and the email outbox, audit and notification rows the control wrote, were deleted afterwards.
- `offerToleranceClauseText` from a scratch script: no lines gives null; matched lines that agree give their one value ("+/- 5% per drum.", or "+/- 0% per drum." when unset); matched lines that differ give "As stated for each line in the Commercial Offer table." and `offerTolerancesDiffer` is true, so the labels print.
- The migration's new header query, run read-only on the scratch database, is valid SQL and lists no names. The checksum in the scratch database's `_prisma_migrations` equals the edited file's, so the scratch database ran this version. The working tree is clean.

### Pass 8 findings

A. **Fixed.** `buildIssuedOfferForQuotation` now passes only `offerToleranceLines` (`v2QuotationRepository.ts:1004-1005`). When every quotation line matches, the list is the same as before, so the clause and the labels are unchanged, and when some match the behaviour is unchanged too. When none matches, the clause is null and the document builder's template text applies (`commercialOfferDocument.ts:379-383`), so it can no longer point to labels that are not printed. This goes a little further than the pass 8 suggestion: when no line matches but the inquiry lines agree, the offer now prints the template "+/- 5% per drum." instead of the inquiry's value (which could be 0%). The same applies to a quotation with no lines. This case needs every quotation line to have no matching inquiry line, so it is very rare, and the template text is the documented fallback; see new finding F.

B. **Fixed.** `throwIfVersionSuperseded` (`v2QuotationRepository.ts:1734-1738`) runs only when the gated update claimed no row. In the ACCEPT branch it is given `tx` (`:1812`), so it reads through the transaction client, and in the other branch it is given `prisma` (`:1866`). Under READ COMMITTED its read is a new statement, so it sees a supersede committed after the update's snapshot. The quotation's `inquiryId` is the same id it reads (`getV2CurrentQuotation` filters on `inquiryId: inquiry.id`), and a missing row falls through to the old message. The pre-check and the helper share one message constant. The behaviour check above confirms the message, the code, and the rollback for all three decisions. See new finding E for the test.

C. **Fixed.** The migration header (`migration.sql:9-11`) lists inquiry and quotation names with a UNION and warns that `\m` anchors only the start of a word. The lines are SQL comments, so the UPDATE is unchanged.

D. **Fixed.** The comment on `offerTolerancePercent` (`commercialOfferDocument.ts:935-939`) now says what it returns, that offers use `offerToleranceClauseText`, and that the helper is kept for its tests.

### New findings

E. **Non-blocking (test quality): the new assertions in `salesOrderAcceptRace.test.ts:169-172` read the source file with regular expressions instead of exercising the code.** They prove the text is there, not that a version superseded between the pre-check and the update is refused with the right message, and they break on harmless reformatting. The path is also relative to the working directory, so the test fails if run from another folder. The behaviour check above shows the code is correct, so this does not block.
   - **Fix (optional):** replace the regex checks with a behavioural test. One way that works with the current client: wrap `getPrisma().commercialQuotation.updateMany` and `getPrisma().$transaction` in the test so that the inquiry's `isCurrent` is set to false just before the gate runs, then assert CONFLICT with "earlier version", no decision and no sales order, and restore the originals afterwards.

F. **Observation (decision 2): with no matched line, the clause is the template "+/- 5% per drum.", not the owner's "unset counts as 0%".** See finding A. This is acceptable for so rare a case, and it is the safe choice because it never contradicts the table. If the owner prefers the inquiry's value when the inquiry lines agree, use the pass 8 form: `offerToleranceLines.length ? offerToleranceClauseText(offerToleranceLines) : offerTolerancesDiffer(inquiryLines) ? null : offerToleranceClauseText(inquiryLines)`. The new comment above `toleranceText` (`v2QuotationRepository.ts:1004`) describes only the fallback, which is fine but could say "when no quotation line matched".

Note, not a regression: on ACCEPT, `allocateSalesOrderNumber` runs before the transaction, so any refused ACCEPT (already decided, or now superseded) uses up a sales order number. That was so before this commit.

### Verdict

- **A: fixed. B: fixed. C: fixed. D: fixed.**
- **Overall: APPROVED.** No blocking findings. E (a behavioural test in place of the source regex) and F (the no-match clause) are optional. The pre-deploy checks N-F2-3 and N-F2-5 still stand, plus the decision 8 listing over inquiry and quotation names.

## Pass 10 (commit c0b8dee)

Scope: `git show c0b8dee` against 91b3554 (Technical Office row links; the offer PDF route only reads; a header save keeps the server-owned metadata keys).

### Checks run

- `offerReadNeverPrices.test.ts` 5/5, `inquiryVersioning.db.test.ts` 10/10 (scratch PostgreSQL), `technicalOfficeWork.test.tsx` 20/20, `t3AndT4BatchChecks.test.ts` 4/4 (other `updateInquiry` callers). Type check total 40 (baseline).
- Mutation check in a scratch copy outside the repository: with `keepServerOwnedPortalMetadata` removed from `updateInquiry`, the new DB test fails (`portalLifecycle` actual `'OPEN'`, expected `'NOT_SUBMITTED'`). So the test covers the reported fault.
- Client writers of every key in `SERVER_OWNED_PORTAL_METADATA_KEYS` (`src/components`, `src/services`; there is no `src/hooks`): none. The client only reads them. Every `updateCommercialInquiry` call (`CommercialInquiryDetail.tsx:929` auto-save, `:1236` Save, `:1421` reference, `:3980` container choice) sends `{...inquiry.commercialMetadata, ...form}`, so the keys reach the server only as a stale copy. `updateInquiry` has one server caller (`commercialRoutes.ts:441`). `submittedToSales` is written only by `sendInquiryToSales` (`commercialRepository.ts:918-925`), which says it replaced the old browser write.
- PDF route callers: `QuotationSectionV2` shows its export buttons only when a quotation exists. `CustomerOfferDecisionBar`, `CustomerQuotationView` and `CustomerOrdersPage` download only for an existing or ordered offer. No server code calls the route. The Standard path never auto-priced, because `calculateInquiryOnTarget` refuses inquiries that are not VIP (`assertVipCalculateAllowed`) or have no V2 channel. Nothing relied on the auto-calculation. The VIP viewer gets `v2Quotation` from `CommercialInquiryDetail.tsx:1080-1088`, and `refreshGeneration` is bumped after Calculate (`:1716`), so the button turns on after Calculate. VIP creates always set `workflowChannel: 'V2_CONFIGURATION'` (`commercialRepository.ts:269-274`).
- Technical Office: the links are native `<button>`s. A click bubbles to the row, but `shouldOpenOnRowClick` ignores it (`button` is in `CONTROL_SELECTOR`). Enter and Space reach the row's `keyOpen` with `target !== currentTarget`, so the row ignores them too. The button's own click runs once. `projectWorkItem` sends `inquiryId` (`technicalOfficeMetricsRepository.ts:36`). `SalesQuotations.tsx:25` reads `location.state.inquiryId`, the same pattern as `App.tsx:295` and `InternalDashboard.tsx:95`. The `salesQuotations` permission matches the tab's own gate (`shellRoutes.ts:148`, `App.tsx:252`).

### Findings

1. **should-fix: `SERVER_OWNED_PORTAL_METADATA_KEYS` leaves out other keys that only the server writes, so a stale save can still overwrite some of them.** The list does not include `requestedFulfillmentType`, `productionStatus`, `releasedToProductionAt`, `sourceQuotationId/Number/Version`, `releasedSalesOrderId`, `releasedAgreementId`, `salesOrderNumber`, `salesOrderCreatedBy`, `commercialApprovalStatus`, `revisionDeadlineAt`, the `revision*` keys, `salesHandoffNotifiedVersion`, `displayInquiryNumber` or `supersededChangeSummary`. Most of these are already listed in `COPY_METADATA_DENY` (`inquiryPortalLifecycle.ts:379-414`). Here is a case that can happen: `copyInquiryToNewVersion` writes `requestedFulfillmentType`, `productionStatus` and others as `null` on V(n+1) (`inquiryPortalLifecycleRepository.ts:443-472`). After a Standard Send to Sales, that version is `SUBMITTED` and still saves on the cosmetic in-place path. A screen copy loaded before the send then writes those nulls back over `'DIRECT_ORDER'` / `'AWAITING_SALES_SIGN_OFF'`. In the other direction, a PATCH can still add `productionStatus: 'RELEASED_TO_PRODUCTION'` or `releasedSalesOrderId`, which makes `isInquiryOrdered` true, or `commercialApprovalStatus: 'APPROVED'`, which sends the customer the "released to production" notification at `commercialRepository.ts:1173-1192`. No client flow writes any of these keys (grepped), so adding them breaks nothing. Fix: add them to the list (or build it from `COPY_METADATA_DENY` plus the `revision`/`superseded`/`calculated` prefixes), and add one unit case.
2. **should-fix: the new 404 text "Press Calculate first to price the inquiry." is wrong on the Standard path, and the Standard Download PDF button is still on without an offer.** `CommercialOfferDocumentsPanel` (Documents tab, Standard path, staff and customers) always shows one Download PDF action and does not look at `v2Quotation`. So before Sales prepares the quotation, a click returns this message to a user who has no Calculate button. The route's own comment mentions the Standard case, but the message does not. Fix: use neutral text, for example "There is no commercial offer yet.", or choose the text by process. Also pass `hasOffer={Boolean(v2Quotation)}` to the panel and turn its button off the same way as in the VIP viewer.
3. **note: in My work, the TCR link uses `open`, which opens the design workspace when the engineer's next step is design** (`TechnicalOfficeMyWorkS6.tsx:50-54`). This matches the brief (`onOpenRequest`) and the row click, but the link's title says "Open request …". If the owner wants the TCR to always open the request details (S3), pass `openRequestPage` to the link.
4. **note: focus indicator.** `WORK_LINK` uses `focus-visible:outline-none` with only an underline. That is visible but faint for a keyboard user. Consider keeping a focus ring (`focus-visible:ring-2`), as the other row controls have.
5. **note: dead code.** With `submittedToSales` and `submittedToSalesAt` kept from the stored copy, the "Customer submitted contract to Sales" notification block in `updateInquiry` (`commercialRepository.ts:1137-1170`) can no longer fire. `sendInquiryToSales` sends that notification. Remove the block or mark it as legacy.
6. **note (test quality, same as pass 8 E):** the route, button and page assertions in `offerReadNeverPrices.test.ts` and `technicalOfficeWork.test.tsx` read the source with regular expressions and paths relative to `process.cwd()`. No test checks that a click on the inquiry or TCR link does not also run the row's action. `rowClick` unit tests cover that today. The DB test is behavioural and catches the reported fault (mutation check above).

Verdict: APPROVED

## Pass 11 (commit e223f10)

Scope: `git show e223f10` against c0b8dee (answers to pass 10 findings 1 to 4; finding 5 left on purpose).

### Checks run

- `offerReadNeverPrices.test.ts` 5/5, `technicalOfficeWork.test.tsx` 20/20, `commercialOfferSingleSource.test.ts` 6/6 (also reads the panel source), `salesOrderCreation.test.ts` 6/6, `inquiryVersioning.db.test.ts` 10/10 (scratch PostgreSQL). Type check total 40 (baseline).
- New keys in `SERVER_OWNED_PORTAL_METADATA_KEYS`: every key of `COPY_METADATA_DENY` is now in the list. Grepped writes of each of the 20 new keys across `src`: no client writer (`src/components` and `src/services` only read them; `CommercialInquiryDetail.tsx:860` `salesOrderNumber` is a banner prop, `useCreateSalesOrder.ts:63` reads). Every server writer goes straight to Prisma, not through `updateInquiry`: `sendInquiryToSales` (`commercialRepository.ts:915-926`), `createInquiry` (`:314`), `copyInquiryToNewVersion` and the accept/revision paths (`inquiryPortalLifecycleRepository.ts:443-472, 654, 765-768, 835, 872`), `withSalesHandoffMarker` (`inquiryPortalLifecycleRepository.ts`), customer accept (`v2QuotationRepository.ts:1831-1841`), commitment release (`commercialCommitmentRepository.ts:333-335, 1441-1445`) and Sales Order creation (`salesOrderCreationDeps.ts:123`, `salesOrderReleaseMetadata`). `updateInquiry` still has one caller (`commercialRoutes.ts:441`). No test PATCHes any of these keys (the DB test seeds `displayInquiryNumber` through Prisma).
- Side effect, positive: a customer's screen copy is projected to `CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS` (`commercialProjection.ts`), so before this commit a customer header save dropped hidden server keys such as `releasedAgreementId`, `revisionOfInquiryId`, `revisionBaseSalesOrderId` and `salesHandoffNotifiedVersion`. They are now restored from the stored row.
- `hasOffer`: `v2Quotation` comes from `fetchV2Quotation` (`CommercialInquiryDetail.tsx:1081-1088`), the same V2-channel current quotation the PDF route reads through `getV2CurrentQuotation`, and it is null for non-V2 inquiries, where the route's `loadV2InquiryScoped` returns 404 anyway. So the button is on exactly when the route can answer. The panel has one caller (`:3272-3280`); the `hasOffer = true` default does not hide a missed caller. `handleDownload` also checks `hasOffer`. The old "Press Calculate" text is gone from `src`.
- Technical Office: both TCR buttons (grouped lead `:184` and nested row `:232`) call `openRequestDetails`; the row click and `keyOpen` still use `onOpenRequest`, so on My work the row and the next-step button keep opening design where that is the next step, and the TCR always opens `/internal/technical-office/requests/:id`. The manager dashboard passes no `onOpenRequestDetails` and keeps its behaviour. `outline-brand-500` resolves (`--color-brand-500` in `src/index.css`) and matches the link focus style in `CustomerQuotationListViews.tsx:29,45`.

### Findings

1. **should-fix (small): no unit case covers the 20 new keys.** Pass 10 finding 1 asked for one. The test at `offerReadNeverPrices.test.ts:67-71` still checks only the original eight keys, so removing, say, `productionStatus` or `commercialApprovalStatus` from the list would pass every test. Add a few of the new keys to that loop (at least `productionStatus`, `releasedSalesOrderId`, `commercialApprovalStatus`, `requestedFulfillmentType`), or assert that every `COPY_METADATA_DENY` key is server-owned (export it, or test through `commercialMetadataForCopy`).
2. **note: the second notification block in `updateInquiry` is now dead as well.** With `commercialApprovalStatus` server-owned, "Sales approved contract and released to production" (`commercialRepository.ts:1172-1192`) can no longer fire, like block 1 (`:1137-1170`) from pass 10 finding 5. Nothing relied on it: no client wrote the key, and real releases notify through `salesOrderReleaseService` (`notifyOrderReleaseHandoff`). Handle both blocks together whenever pass 10 finding 5 is taken up.
3. **note: the disabled reason is in `title` only.** On the Standard panel the disabled Download PDF explains itself only through a tooltip, which keyboard and touch users do not get, and some browsers do not show it on a disabled button. A short line under the button ("Available once the commercial offer is prepared") would be clearer. The same `data-testid` also repeats when the panel shows more than one action; harmless today.
4. **note: `hasOffer` follows the page's last fetch.** If Sales prepares the offer while a customer has the Documents tab open, the button stays off until the page reloads or `refreshGeneration` changes. Acceptable; the route is still the guard.
5. **note (test quality, unchanged):** the new assertions (`hasOffer`, `onOpenRequestDetails={openRequestPage}`) read source text with regular expressions, as pass 10 finding 6 noted. No rendered test checks that the TCR link opens details while the row opens design.

Verdict: APPROVED

## Pass 12 — 16 Dec round 2 (owner changes)

Scope: `git diff e11c1d0..HEAD` (16 commits, `185e801` to `193f620`): the journey header and action bar, Calculate no longer locking, the edit-after-send new version with a locked header, the cancelled-by-customer Sales request and its reversal on discard, the numberless VIP draft offer and the number reserved at Approve & Send to Sales, the cancel reason and cancel request, the retired Cable Parameters page and the staff New Inquiry entry, and the PDF and screen changes (drum schedule, terms cards, TDS, versions popover, Build via Parameters, sales order traceability).

### Checks run

- Type check: total 40, the same as the baseline.
- DB tests on a separate scratch database (`eland_review`, fresh `prisma migrate deploy`), one file at a time: `customerEditAfterApprove.db.test.ts` 3/3, `inquiryCancelRequest.db.test.ts` 7/7, `vipDraftQuotationNumber.db.test.ts` 6/6, `inquiryVersioning.db.test.ts` 10/10, `sendInquiryToSalesVipAndStandard.test.ts` 3/3, `salesOrderAcceptRace.test.ts` 4/4.
- Unit tests: `tdsPdfRenderer` 13/13, `commercialOfferPdfLayout` 8/8, `tdsDiagramGeometry` 6/6, `salesOrderTraceRefs` 3/3, `customerScreenRules` 14/14, `inquiryHeaderNav` 6/6, `internalNavigation` 6/6, `inquiryPortalLifecycle` 9/9, `inquiryVersioning` 16/16, `quotationDraftNumber` 7/7, `inquiryCancelRequest` 5/5, `commercialFulfillmentWorkflow` 8/8, `customerInquiryDetailPresentation` 14/14, `customerInquiryListPresentation` 10/10, `customerProductsPage` 3/3, `offerReadNeverPrices` 5/5. `increment12.inquiryUi.test.ts` 10/11: the one failure is "An ACTIVE Cable Master row is required" (missing master data on a fresh database, known).
- A scratch DB test outside the repository (against `eland_review`, rows removed afterwards) called the repository functions directly as a customer of the inquiry. Its results are quoted in findings 1 to 5 and 8.
- `projectInquiryForActor` called from a scratch script with a customer actor and metadata `{ headerLocked: true, portalLifecycle: 'OPEN', submittedToSales: true }`: the customer receives `{ submittedToSales, portalLifecycle }` only (finding 5).

### What was confirmed correct

- Calculate no longer locks: `inquiryVersionState` reads SUBMITTED only once `submittedToSales` is true or the status left DRAFT; `resolveMutableInquiryForEdit`, `portalInquiryEditable` and `preparePortalCalculateTarget` refuse the customer's header, line and Calculate writes on a sent version.
- `settleStaleInquiryCalculation` is a conditional `updateMany` (`status: DRAFT`, `isCurrent: true`, metadata equal to what was read), so it cannot overwrite a concurrent Calculate, send or save; a writer that restores the old lifecycle from a stale copy is corrected on the next read because the fingerprint still differs. `sendInquiryToSales` settles before its check and refuses a stale or earlier version.
- Quotation number reservation: the placeholder `DRAFT-<inquiry id>` is unique per inquiry row; `reserveVipQuotationNumberTx` locks the quotation row (`FOR UPDATE`), is idempotent (a real number is returned unchanged), allocates inside the hand-off transaction (no gap on rollback), continues the earlier version's number through `continuedQuotationIdentity` (a previous placeholder has nothing to continue), and updates the pricing snapshot too. Issue refuses a placeholder. The Standard path still allocates at draft creation. Customer surfaces (projection, portal quotation routes, lifecycle route, offer PDF, drum schedule PDF and file names) print "Draft" or the issued number only; internal surfaces use `internalOfferNumberLabel`; CRM sync skips placeholders.
- Sales workbench query: the first branch still requires `isCurrent` and excludes a DRAFT with no `salesReceivedAt`, so a customer's unsent draft or V2 is not listed (`copyInquiryToNewVersion` does not copy `salesReceivedAt`); the second branch adds only rows with `salesReceivedAt` and outcome CANCELLED_BY_CUSTOMER. `visibility` is still ANDed, so scoping is unchanged. Several versions of one inquiry can be listed (the replaced ones closed), which is what the owner asked for. `isOpenSalesState` excludes CANCELLED_BY_CUSTOMER, so no workbench action is offered, and approve and issue refuse it on the server.
- Cancel: customers must give a reason of at least 10 characters; after the sales order a customer only records a PENDING request; a second request is refused; only internal Sales users reach `decideCancelRequest`, which is scoped by `loadVisible` and limited to the holder or a manager; decline requires a reply. The four metadata keys are in `SERVER_OWNED_PORTAL_METADATA_KEYS` and `COPY_METADATA_DENY`.
- `/internal/new-inquiry` is an alias of the `sales_quotations` tab, so it has the same `salesQuotations` gate as the Sales quotations page; the retired `cable_configurator` tab redirects there.
- Sales order traceability resolves the inquiry's display number, and the customer projection hides the new costing run and calculation numbers.

### Findings

1. **major: the first Calculate can leave the draft "recalculation required" at once, so Approve & Send to Sales is refused until the customer presses Calculate a second time.** `src/server/inquiryPortalLifecycleRepository.ts:172` takes the fingerprint in `preparePortalCalculateTarget`, before the calculation runs, and `:212` stores that value after it. During the calculation, `vipCalculateService.ts:233` (`snapshotMissingInquiryMetalPrices`) fills blank `copperPriceRate`/`aluminiumPriceRate`, and `:387-410` auto-creates the drum schedule, `drumType` and `cuttingLengthMeters` when a line has none. All of these are in `inquiryCalculationFingerprint`. Before this round the stored fingerprint was never compared; now `inquiryCalculationIsStale` compares it on every `getInquiryById`. Scratch DB check: prepare, then the metal-price fill Calculate makes, then `finishPortalCalculate` → lifecycle NOT_SUBMITTED; the next `getInquiryById` → lifecycle OPEN, `commercialValueState` RECALCULATION_REQUIRED. A new line with no drum schedule hits the same path.
   - **Fix:** in `finishPortalCalculate`, compute the fingerprint from the row it re-reads after the calculation (`inquiryCalculationFingerprint(current)`, which already has the lines and metadata), not from the target. Add a DB test: Calculate on a line with no drum schedule and blank metal prices, then `getInquiryById` keeps NOT_SUBMITTED and `sendInquiryToSales` succeeds.

2. **major: a customer can still change a sent version's cable lines through the V2 configuration routes.** `inquiryWriteLockedReason` (`src/domain/inquiryVersioning.ts`) blocks only APPROVED, SUPERSEDED and CANCELLED, and the V2 routes check only `status !== 'DRAFT'` or the locked statuses, while a sent VIP version stays DRAFT until Sales issues. So `addV2InquiryLine` (`src/server/v2InquiryConfigurationRepository.ts:532`), `persistV2ConfigurationSnapshot` (`:723`), `persistV2CuttingLengthPlan` (`src/server/v2CuttingLengthRepository.ts:225`), the drum plan create, validate and confirm (`src/server/v2DrumPlanRepository.ts:588`, `:677`), line attachments (`src/server/attachmentRepository.ts:249`) and the container study writes (`src/server/containerStudyRepository.ts`) all accept the customer on a sent version. Scratch DB check: `addV2InquiryLine` on a sent V1 (`submittedToSales: true`, `salesReceivedAt` set) succeeded, and the version Sales holds went from 1 to 2 lines. The stale check does not catch it, because a sent version never reads as stale. This was already possible before this round, but it now contradicts owner decisions 3 and 5 (the lock happens at Approve & Send; a change after that is a new version).
   - **Fix:** one guard for customer writes, for example `assertCustomerMayChangeVersion(actor, inquiry)` that refuses with the `inquiryEditBlockedReason` text when `actor.userType === 'customer'` and `isInquirySentOrSubmitted(inquiry)`, called from each route above (staff writes keep their own rules). Add a DB test per route family (line add, snapshot, cutting plan, drum plan, attachment).

3. **major: a customer save on a sent version still changes priced metadata in place (destination port, container type, metal prices).** `resolveMutableInquiryForEdit` (`src/server/commercialRepository.ts:1062`) treats a header patch as cosmetic when `isRevisionWorthyHeaderPatch` is false, and that check looks only at the column fields, never at `commercialMetadata`. The cosmetic branch then writes the client's whole metadata. Scratch DB check: on a sent V1, `updateInquiry` with metadata `destinationPortCode: 'NLRTM'`, `preferredContainerType: '40HC'` was saved (was `AEJEA`, `20GP`). These fields are in the calculation fingerprint and change freight, so the request Sales holds changes under Sales.
   - **Fix:** on a sent version, for a customer, apply `lockedHeaderFieldChanged` (plus `preferredContainerType`) in the cosmetic branch and refuse, or keep the stored `commercialMetadata` and write only `customerReference`, `notes` and `contactPerson`. Add the case to `customerEditAfterApprove.db.test.ts`.

4. **major: a V2 that was already sent to Sales can still be discarded, which silently removes it from Sales and reopens V1.** `discardPortalRevision` (`src/server/inquiryPortalLifecycleRepository.ts:633`) accepts lifecycle NOT_SUBMITTED, which a sent VIP version keeps, and the screen offers Discard Revision on the same rule (`CommercialInquiryDetail.tsx:1190-1195`). Scratch DB check: V1 sent, V2 made and marked sent (`submittedToSales`, `salesReceivedAt`), then discard → accepted; V2 became CANCELLED and not current with no Sales outcome (so it disappears from the workbench without a "Cancelled by the customer" row), its reserved quotation is cancelled, and V1 is current and open again for Sales. Owner decision 8 covers discarding a V2 that was not sent.
   - **Fix:** refuse discard when `isInquirySentOrSubmitted(current)` ("V2 was sent to Sales: make a new version or cancel it"), and add `!submittedToSales` to `isDraftRevision` on the screen. Add a DB test.

5. **major: the customer never receives `headerLocked`, so the locked header (owner decision 9) is not shown and every header save on V2 fails with 409.** `headerLocked` is not in `CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS` (`src/server/commercialProjection.ts:26-82`), so `portalInquiryHeaderLocked` and `portalInquiryHeaderEditable` (`CommercialInquiryDetail.tsx:2367`, `:4343`) always read false for a customer: the header stays editable, the "header fixed" notice never shows, and Save (and auto-save) is refused by the server with "The header was fixed…". The server lock itself works (`customerEditAfterApprove.db.test.ts`), and the existing UI tests pass raw metadata, so they miss it. Scratch check above.
   - **Fix:** add `headerLocked` to `CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS` (it is server-owned, so the stale copy the client sends back is ignored). Add a projection assertion to `offerReadNeverPrices.test.ts` or `customerScreenRules.test.tsx`.

6. **minor: the send check and the hand-off write are not atomic.** `sendInquiryToSales` (`src/server/commercialRepository.ts:921`) checks the calculation outside the transaction at `:944`. A line edit that commits between the two leaves a sent version whose lines differ from what Calculate priced, and once sent it never reads as stale.
   - **Fix:** inside the transaction, lock the inquiry row (`SELECT … FOR UPDATE`), re-read it with its lines and re-run `inquiryCalculationIsStale` before writing `submittedToSales`.

7. **minor: the cancel confirm path is not atomic, so a confirm can override a decline given at the same moment.** `decideCancelRequest` (`src/server/salesWorkbenchService.ts:246`) checks PENDING on a plain read and then calls `applyInquiryCancellation`, which writes metadata spread from that earlier read. If a decline commits in between, the inquiry is cancelled and `cancelRequest` reads CONFIRMED, while the customer was already told it was declined. Two concurrent confirms both cancel, audit and notify. Two concurrent customer requests in `cancelInquiry` have the same read-then-write shape (both PENDING, two notifications).
   - **Fix:** claim the request first with a conditional update (or `FOR UPDATE` on the inquiry row) inside one transaction, then cancel; do the same for the customer's request.

8. **minor: a customer can cancel a superseded version, and a later discard then makes that cancelled version current.** `cancelInquiry` (`src/server/commercialRepository.ts:1384`) does not check `isCurrent`. Scratch DB check: V1 sent, V2 made, `cancelInquiry(V1)` by the customer → V1 CANCELLED with the new reason replacing the V2 reason in `salesOutcomeReason`; then `discardPortalRevision(V2)` → V1 is current and CANCELLED with `salesOutcome` null.
   - **Fix:** refuse a customer cancel on a version with `isCurrent === false` ("Open the current version to cancel"), and have discard refuse to restore a CANCELLED version.

9. **minor (owner question): header lock and "Cancelled by the customer" also apply on the Standard path.** `headerLocked` (`inquiryPortalLifecycleRepository.ts:491-493`) and the Sales close (`:535`) use `isInquirySentOrSubmitted`, which is true for any status past DRAFT, so a customer's new version of a submitted Standard inquiry is also header-locked and the Standard request closes as cancelled by the customer (its workflow instance is not touched). The owner's words are about Approve & Send to Sales (VIP).
   - **Fix:** confirm with the owner; if it is VIP only, add `canCalculateInquiry(locked)` to both conditions.

10. **minor: only approve and issue refuse a request the customer cancelled.** `runQuotationStep('generate')` (`src/server/salesWorkbenchService.ts:197`) and the pricing routes still run on it, and `createV2QuotationDraft` there would allocate a real number for a replaced version. The workbench hides these actions for the state, so this needs a direct call.
    - **Fix:** call `assertSalesRequestNotCancelledByCustomer` in `createV2QuotationDraft` and `persistV2QuotationPricing` too.

11. **nit:** the sidebar has two entries with `id: 'sales_quotations'` (New Inquiry and Sales Quotations, `Sidebar.tsx`), so on either page both may show as active. Use `item.key` for the active check where the path differs.

Verdict: CHANGES REQUESTED (findings 1 to 5).

## Pass 13 (commit 6f6c53c)

Scope: `git show 6f6c53c` against 193f620 (answers to pass 12 findings 1 to 11), checked against the owner's rules of this round and for regressions from the new actor-aware guard.

### Checks run

- DB tests on the scratch database (`eland_branch`, port 5433), one file at a time: `customerEditAfterApprove.db` 5/5, `inquiryCancelRequest.db` 7/7, `vipDraftQuotationNumber.db` 6/6, `inquiryVersioning.db` 10/10, `t3AndT4BatchChecks` 4/4, `sendInquiryToSalesVipAndStandard` 3/3, `salesOrderAcceptRace` 4/4.
- Unit tests: `offerReadNeverPrices` 5/5, `inquiryPortalLifecycle` 9/9, `inquiryVersioning` 16/16, `inquiryCancelRequest` 5/5, `customerScreenRules` 14/14. Type check total 40 (baseline).
- Scratch DB tests outside the repository (rows removed afterwards), calling the repository functions directly as a customer of the inquiry. Their results are quoted below.

### Pass 12 findings

1. **Fixed.** `finishPortalCalculate` takes the fingerprint from the row it re-reads after the calculation (`inquiryPortalLifecycleRepository.ts:213-217`). Scratch check: prepare, then fill `copperPriceRate`, `drumType` and `cuttingLengthMeters` as Calculate does, then finish, then `getInquiryById` → lifecycle stays NOT_SUBMITTED. The DB test that pass 12 asked for was not added (finding 2 below).
2. **Fixed.** `customerSentVersionLockedReason` (`inquiryVersionGuard.ts:16-25`) refuses a customer write on a VIP version with `submittedToSales: true`, and every route that pass 12 listed now passes the actor (V2 line add, snapshot, cutting plan, drum plan create, validate and confirm, line attachments, container study writes, `assertInquiryIdWritable` callers, inquiry attachments, line cost). The DB test covers `addInquiryLine`. Regression check:
   - Staff and Sales are not affected: the guard returns null unless `actor.userType === 'customer'`. The VIP auto-cost job uses `allowSubmitted: true` and skips the guard.
   - Customer flows on a sent version still work: accepting the offer (`v2QuotationRepository` accept path), the commitment and PO upload (`commercialCommitmentRepository`), Sales order creation and the PO reference save (`submitContract` sends only `customerReference`, which is not a header field). None of them calls the guard (grepped).
   - A new version does not inherit the lock: `copyInquiryToNewVersion` writes `submittedToSales: null`, so the customer can change V2's lines until V2 is sent.
   - The customer screen already offers no in-place edit on a sent version (`canEditInPlace` is false), so no button now ends in a 409 that it did not end in before. The only one I found is the container study's select route, and the customer sees only `CustomerContainerStudyStatus` (read-only) there.
3. **Partly fixed.** A customer can no longer change the port, metal prices, price basis, shipping amount, container type or count, or the contact person on a sent VIP version. Scratch checks: a save with the projected metadata and new notes keeps every priced key, and a save with `commercialMetadata: {}` keeps them too (the stored keys are merged back). The check is a deny list, though, so other keys still go through (finding 1 below).
4. **Fixed.** Discard refuses a version with `submittedToSales: true` (`inquiryPortalLifecycleRepository.ts:644`), the screen hides Discard Revision on the same rule, and the DB test covers it.
5. **Fixed.** `headerLocked` is in `CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS`, and the DB test asserts it through `projectInquiryForActor`.
6. **Left as a follow-up. I agree it is safe to leave.** The window is the few milliseconds between the check and the hand-off write. Only the same customer can write lines there, and after the send the new guard closes every line route, so the lines cannot drift further. The new fingerprint read after Calculate has the same shape (an edit made while Calculate runs is counted as priced) and the same low risk.
7. **Left as a follow-up. I agree it is safe to leave.** A wrong result needs two Sales users to answer the same cancel request in the same instant, and the worst case is a wrong notification on a request that the holder can see and correct. Take it up together with finding 6.
8. **Fixed.** A customer cancel on a version that is not current is refused (`commercialRepository.ts`, `cancelInquiry`), and discard refuses to restore a CANCELLED version inside the transaction, so the V2 update rolls back (`inquiryPortalLifecycleRepository.ts:670-673`). Scratch check: cancel V2 (unsent) by the customer → V2 CANCELLED and V1 stays not current with its Sales request closed. Discard of the cancelled V2 is then refused.
9. **Fixed as decided (VIP only).** Both `headerLocked` and the "Cancelled by the customer" close now require `canCalculateInquiry(locked)`. The guard in `inquiryVersionGuard.ts` and the in-place check in `updateInquiry` are VIP only as well.
10. **Fixed.** `createV2QuotationDraft` and `persistV2QuotationPricing` call `assertSalesRequestNotCancelledByCustomer`. Both load the inquiry through `loadV2InquiryScoped`, which carries the `salesOutcome` column. A customer's own Calculate on the current version is not affected, because only a replaced version carries that outcome.
11. **Not an issue (claim verified).** The internal sidebar renders a `NavLink` per entry, with `to` set to `item.path || internalPathForTab(item.id)` (`Sidebar.tsx`). The entries are `/internal/new-inquiry` and `/internal/quotations`, and neither path is a prefix of the other, so only one entry is active. The React key is `item.key || item.id`, so the keys are unique too.

### Findings

1. **major: on a sent VIP version, a customer can still write header and priced metadata that the deny list does not name, and one of those keys reaches the issued offer total.** The new check (`src/server/commercialRepository.ts:1100-1123`) only refuses keys in `LOCKED_HEADER_METADATA` and the two container keys. The metadata merge that follows (`:1140-1160`) still accepts every other key. Scratch DB check on a sent V1 (`submittedToSales: true`, VIP), with `updateInquiry` called as the customer:
   - `{ contactPhone: '222' }` and `{ deliveryDestination: 'Lagos' }` were saved. These are header fields, so this breaks the owner's rule that the customer's header is fixed after Approve & Send to Sales.
   - `{ freightCost: 99999 }` and `{ shippingCost: 5 }` were saved. Nothing on the server writes either key. `buildIssuedOfferForQuotation` (`src/server/v2QuotationRepository.ts:1083-1090`) still falls back to `meta.freightCost`, then `meta.shippingCost`, as the shipment total when the offer has none (EXW/FCA, or freight not yet resolved). At issue (`:1285`), that amount goes into the issued commercial offer's grand total. The same keys can also be written on a draft before the send.
   - **Fix:** (a) in the cosmetic branch, for a customer on a sent VIP version, do not take the incoming `commercialMetadata` at all; keep the stored one and write only `notes` and `customerReference` (no customer flow sends metadata there, see pass 12 finding 2 above). (b) Add `freightCost` and `shippingCost` (and `shippingAmount`, which only Calculate and staff should set) to `SERVER_OWNED_PORTAL_METADATA_KEYS`, or drop the legacy fallback at `v2QuotationRepository.ts:1086-1089`. (c) Add the `contactPhone` and `freightCost` cases to `customerEditAfterApprove.db.test.ts`.
2. **minor: no DB test pins pass 12 finding 1.** The fix is correct (scratch check above), but nothing fails if the fingerprint goes back to `input.fingerprint`. Add the test that pass 12 described: Calculate (or prepare, then the writes Calculate makes, then finish) on a line with no drum schedule and blank metal prices, then `getInquiryById` keeps NOT_SUBMITTED and `sendInquiryToSales` succeeds.
3. **minor: the header-locked V2 has the same gap for header fields outside the list.** `portalInquiryHeaderLocked` uses the same `lockedHeaderFieldChanged`, so a customer can still change `contactPhone`, `deliveryDestination`, `deliveryAddress`, `endUser` and `customerPoTenderNo` on V2 through the API (the screen shows them fixed). **Fix:** add the header-form keys that the customer can see to `LOCKED_HEADER_METADATA` (`src/domain/inquiryPortalLifecycle.ts:417`). Do not add hidden keys such as `salesComments`: the customer's form sends `''` for them, and the save would be refused.
4. **nit: the header-lock check compares `priceBasis`, which the customer cannot see.** The customer's form fills `priceBasis` with `'LME'` when the key is hidden (`inquiryHeaderFormService.ts:155`), and auto-save sends it. On a V2 copied from an inquiry whose stored basis is something else, every customer auto-save on V2 then fails with "The header was fixed…". **Fix:** for a customer, compare only the keys in the customer projection, or drop a hidden key from the customer's patch before the check.
5. **nit: adding `cancelRequest` to `CUSTOMER_VISIBLE_COMMERCIAL_METADATA_KEYS` (`src/server/commercialProjection.ts:78`) is redundant.** The block at `:95-105` already adds the filtered request. If `readCancelRequest` returns null (an unknown status), the raw object, including `decidedBy`, passes through the key loop. **Fix:** remove the key from the set, or `delete visible.cancelRequest` when `request` is null.
6. **note (not from this commit):** a customer header save on a draft writes `salesComments: ''`, because the key is hidden from the customer and the form sends an empty string. This wipes Sales' comments copied into a new version. Take it up together with finding 1(b), for example by dropping hidden keys from a customer's metadata patch.

Verdict: CHANGES REQUESTED (finding 1)

## Pass 14 (commit 96529b4)

Scope: `git show 96529b4` against 6f6c53c (answers to pass 13 findings 1, 3, 4 and 5), checked against the owner's rules (after Approve & Send to Sales the customer's header is fixed; Edit makes a new version where only the cable lines change; staff keep their own rules).

### Checks run

- DB tests on `eland_branch`, one file at a time: `customerEditAfterApprove.db` 6/6, `inquiryCancelRequest.db` 7/7, `inquiryVersioning.db` 10/10.
- Unit tests: `inquiryPortalLifecycle`, `inquiryCancelRequest`, `inquiryVersioning`, `offerReadNeverPrices` 35/35; `customerScreenRules` 14/14. Type check total 40 (baseline).
- Scratch DB test outside the repository (rows removed afterwards), calling `updateInquiry` directly as the customer and as a Sales manager. Results are quoted below.

### Pass 13 findings

1. **Partly fixed.** Freight is closed: `freightCost`, `shippingCost` and `shippingAmount` are dropped from every customer save (`commercialRepository.ts:1164-1177`), and nothing in `src` writes these keys except staff saves, so the container study and shipping services are not affected (they write shipment snapshots, not these metadata keys). The header keys pass 13 named (`contactPhone`, `deliveryDestination`, `endUser`, `deliveryAddress`, `customerPoTenderNo`, `priceBasis`) are kept as stored on a sent VIP version. The fix is still a key list rather than "take no incoming metadata", so other priced keys still go through (finding 1 below).
2. **Left as a follow-up (agreed).** The fingerprint fix is still correct; the DB test is still missing.
3. **Fixed for the keys named.** `contactPhone` and `deliveryDestination` are now compared on the header-locked V2 and refused; `endUser`, `deliveryAddress`, `customerPoTenderNo` and `priceBasis` are kept as stored. Scratch check: V2 save with `deliveryDestination` changed → refused; the DB test covers it.
4. **Fixed.** `priceBasis` is no longer compared, and a customer save keeps the stored value (DB test: stored `FIXED`, form sends `LME` → save succeeds, `FIXED` kept).
5. **Fixed.** `cancelRequest` is out of the raw visible set; only the filtered object is added (`commercialProjection.ts:95-105`).
6. **Left as a follow-up (pre-existing).** Still open on drafts and on V2 (scratch: a V2 save with `salesComments: ''` is accepted). Finding 1's fix would close it on V2 as a side effect.

Legitimate flows checked: a customer draft (not sent) still saves incoterms, contact person, `contactPhone`, `deliveryDestination`, `priceBasis`, `endUser`, `deliveryAddress` and `customerPoTenderNo` freely (scratch: all saved; only the three freight keys were dropped, as intended). A V2 customer still saves notes, the PO reference and a container choice. Staff saves on a draft still write freight keys (scratch: `freightCost` 9 and `shippingAmount` 4 saved).

### Findings

1. **major: on a sent VIP version and on the header-locked V2, a customer save still changes priced header keys outside the list, and they reach the price.** `src/server/commercialRepository.ts:1164-1177` keeps only `CUSTOMER_NEVER_WRITES_METADATA_KEYS` and `CUSTOMER_FIXED_HEADER_METADATA_KEYS`; every other incoming key is taken. Scratch DB check as the customer:
   - Sent V1 (`submittedToSales: true`): `{ exchangeRate: 0.5, rawMaterialExchangeRate: 0.5, metalPriceDate: '2020-01-01' }` with a notes save → all three saved.
   - V2 (`headerLocked: true`): `{ exchangeRate: 0.5, metalPriceDate: '2020-01-01' }` → both saved.
   - These are pricing inputs: `vipCalculateService` passes the inquiry metadata into the costing request, `buildFxContextFromCommercialMetadata` (`src/domain/currencyConversion.ts:272-300`) uses `exchangeRate` and `rawMaterialExchangeRate` as the inquiry FX rates, and `readMetalPriceDate` (`src/domain/cableMetalPriceResolution.ts:116`, used at `costingOrchestrationService.ts:274`) picks the published metal quote on or before that date. So on V2 the customer can change the price through header terms, not only through the cable lines, and on a sent version Sales' re-pricing reads the changed values. The customer screen does not offer these edits on a fixed header; the gap is through the API, like pass 13 finding 1.
   - **Fix:** turn the list into an allow list for a customer on a fixed header. In the merge at `:1164-1177`, when `customerSentVip || portalInquiryHeaderLocked(inquiry)`, start from `existingMeta` and copy from the incoming metadata only `preferredContainerType` and `preferredContainerCount` (V2 only; on a sent VIP version the container change is already refused at `:1113-1117`, so take nothing there). Server-owned keys stay as stored either way. Keep the current behaviour for a draft (all keys except the freight keys). Add `exchangeRate` and `metalPriceDate` cases for V1 and V2 to `customerEditAfterApprove.db.test.ts`. This also stops the V2 `salesComments` wipe (pass 13 finding 6).
2. **minor (staff regression): the staff in-place check on a sent VIP version changed with the customer list.** `LOCKED_HEADER_METADATA` (`src/domain/inquiryPortalLifecycle.ts:417-425`) is shared by the customer V2 lock and the staff check at `commercialRepository.ts:1105-1110`. Scratch DB check as a Sales manager on a sent V1: `contactPhone` change → refused (it was saved at 6f6c53c), `deliveryDestination` change → refused (saved before), `priceBasis` change → saved (refused before). The comment at `:1103` says staff may still correct contact details in place, and the owner rule says staff keep their own rules; `contactPerson` is still allowed for staff, so the phone and the person now disagree. Impact of the `priceBasis` side is low (it is not a pricing input; it is only in the fingerprint and the version diff).
   - **Fix:** keep two lists. Use the 6f6c53c list (`destinationPortCode`, `destinationCountryCode`, `copperPriceRate`, `aluminiumPriceRate`, `priceBasis`, `shippingAmount`) for the staff check, and the current list (with `contactPhone` and `deliveryDestination`, without `priceBasis`) only for the customer checks, for example with an `actor` argument or a second exported list for `lockedHeaderFieldChanged`. Add a staff case (contact phone saved in place on a sent version) to the DB test.

Verdict: CHANGES REQUESTED (findings 1, 2)

## Pass 15 (commit 354d00e)

Scope: `git show 354d00e` against 96529b4 (answers to pass 14 findings 1 and 2), read with `updateInquiry` (`src/server/commercialRepository.ts:1089-1240`) and the header-lock helpers (`src/domain/inquiryPortalLifecycle.ts:400-480`), checked against the owner's rules (after Approve & Send to Sales the customer's header is fixed; Edit makes a new version where only the cable lines change; staff keep their own rules).

### Checks run

- DB test on `eland_branch`: `customerEditAfterApprove.db` 6/6.
- Unit tests: `inquiryPortalLifecycle` 25/25. Type check total 40 (baseline, none in the changed files).
- Scratch DB test outside the repository (rows removed afterwards, count checked as 0), calling `updateInquiry` directly as the customer and as a Sales manager. Results are quoted below.

### Pass 14 findings

1. **Fixed.** For a customer on a fixed header (`customerSentVip || portalInquiryHeaderLocked`) the merge now starts from the stored metadata (`commercialRepository.ts:1173-1182`). On a sent VIP version nothing in the metadata changes; on the new version only `preferredContainerType` and `preferredContainerCount` are copied from the save. Because the stored record is kept whole, server-owned keys, `headerLocked`, freight and every pricing input (`exchangeRate`, `rawMaterialExchangeRate`, `metalPriceDate`, metal rates, port) stay as approved, whatever the key name. The DB test now covers `exchangeRate` and `metalPriceDate` on V1 and `exchangeRate` on V2. Scratch: a V2 save with `commercialMetadata: {}` keeps `headerLocked` and the container choice.
2. **Fixed.** The staff in-place check uses `STAFF_PRICED_METADATA_KEYS`, the same six keys as 6f6c53c, and still passes only the metadata, so staff top-level fields are not compared (`commercialRepository.ts:1107-1116`). Scratch as a Sales manager on a sent V1: `contactPerson`, `contactPhone` and `deliveryDestination` saved, `priceBasis` refused, as at 6f6c53c. The DB test covers the phone and the port.
- Pass 13 finding 2 (DB test for the Calculate fingerprint): still a follow-up, as agreed.
- Pass 13 finding 6 (`salesComments` wipe): now closed on a sent version and on V2 as a side effect (scratch: a save with `salesComments: ''` keeps "Sales note" on both). Still open on a draft (pre-existing).

Legitimate flows checked (scratch):
- Customer draft, not sent: incoterms, contact person, notes, PO reference, `contactPhone`, `deliveryDestination`, `endUser`, `deliveryAddress`, `customerPoTenderNo`, `priceBasis`, `exchangeRate`, `metalPriceDate`, `transactionType`, `requiredQuotationDate` and the container all saved; only `freightCost` dropped, as intended.
- Customer V2: notes, PO reference and container type and count saved.
- Customer sent V1: the PO reference save (no metadata) and a notes save work.
- Staff V2: `exchangeRate` saved (staff keep their own rules).

### Findings

1. **minor (UX, follow-up): on V2 the customer's header form is still editable, and some header edits are now dropped without a word.** The screen enables the header from `canEditInPlace` only (`src/components/inquiry-quotation/CommercialInquiryDetail.tsx:737`, passed at `:2835`), and a header-locked V2 is a working Draft, so every customer header field is an input there. This includes `InquiryHeaderForm.tsx` transaction type, inquiry type, required quotation date, metal price date, end user, PO / tender number, delivery address and the metal rates. Auto-save (`CommercialInquiryDetail.tsx:922-955`) then behaves in two ways:
   - Newly in this commit, `transactionType`, `inquiryKind`, `requiredQuotationDate` and `metalPriceDate` are dropped by the server. `endUser`, `customerPoTenderNo` and `deliveryAddress` were already dropped at 96529b4. In both cases auto-save shows "Saved", the field keeps the typed value, and the value is gone on reload. Scratch: V2 save with `transactionType: 'LOCAL'`, `requiredQuotationDate`, `metalPriceDate` and `inquiryKind` → none stored, no error.
   - Changes to the compared fields (contact person, currency, Incoterms, port, phone, metal rates) get the 409 instead. Because the form keeps the change, every later auto-save, notes and PO reference included, fails until the page is reloaded.
   - The server side is correct and follows the owner rule, so this does not block. The screen invites edits the rule forbids, though, and pass 13 finding 3's note that "the screen shows them fixed" does not hold for this form. **Fix:** for a customer, pass `isEditable && !portalInquiryHeaderLocked(inquiry)` to the header fields, and keep notes and the PO reference editable, for example with a separate `headerFixed` prop on `InquiryHeaderForm`. The container study and the lines keep `isEditable`.
2. **minor (pre-existing): a customer can still change `inquiryDate`, `salesAgent` and `quotationOwner` on V2.** These top-level fields are not in `LOCKED_HEADER_FIELDS` (`src/domain/inquiryPortalLifecycle.ts:416`), and the full update path writes them for any actor (`commercialRepository.ts:1224, 1234-1235`). None of them is a pricing input, but they are header fields, and the header is fixed after Approve & Send to Sales. **Fix:** in the customer branch on a header-locked version, keep the stored values of these fields. Or compare `inquiryDate` (with `sameDay`), `salesAgent` and `quotationOwner` in the customer check only: the customer form sends the stored values back, so this would not refuse ordinary saves.
3. **nit: the doc comment for `lockedHeaderFieldChanged` now sits above `STAFF_PRICED_METADATA_KEYS`** (`src/domain/inquiryPortalLifecycle.ts:447-451`). This leaves two doc blocks back to back and the function undocumented. **Fix:** move the constant above the comment.
4. **nit: test gaps.** The V2 test saves notes but does not assert them, and no DB test pins that a customer draft that was not sent still saves header metadata freely (only the scratch check covers it). **Fix:** assert `row.notes === 'Two more drums.'`, and add a draft case (for example `exchangeRate` and `endUser` saved, `freightCost` dropped).

Verdict: APPROVED

### Pass 15 follow-up (developer)

- Minor 1: the customer's header form on the new version is now read-only except the PO reference and notes (`InquiryHeaderForm` `headerLocked`), so no change is silently dropped.
- Minor 2: on that version a customer save keeps the stored inquiry date, sales agent and quotation owner.
- Nits 3 and 4: the doc comment sits on `lockedHeaderFieldChanged` again; the V2 test checks the saved notes.
- Still follow-ups: a DB test for the Calculate fingerprint (Pass 13 finding 2), the `salesComments` wipe on a draft (Pass 13 finding 6), and the atomicity notes (Pass 12 findings 6 and 7).
