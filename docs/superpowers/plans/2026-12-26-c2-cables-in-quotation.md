# C2 Cables in the Quotation: Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Technical Office drops C2 BOM and TDS files on a quotation, the quotation goes through Costing to Sales without waiting, and a manager or Section Head adds the cables to the Cable Master separately.

**Architecture:** A content-based reader turns any BOM Excel into cables. A quotation upload is a `CableImportBatch` tied to the quotation, so the existing approval queue, TDS matching and cable versions are reused. A quotation line points at its import row; that link is what lets an unapproved cable be used on this quotation and nowhere else.

**Tech Stack:** React, Vite, TypeScript, Express, Prisma/PostgreSQL, `xlsx`, `node:test` through `tsx`.

**Spec:** [2026-12-26-c2-cables-in-quotation.md](../specs/2026-12-26-c2-cables-in-quotation.md). Read it first. "What each screen must have" there is the content of every screen task.

## Global Constraints

- Continue on the local branch `wip/c2-bulk-cables` (worktree `Downloads/eland-c2-bulk`, `77d0b086`), which starts from `origin/wip/standard-flow-01` (`5bf8ce72`). It is not pushed. If standard-flow-01 has moved, merge it in first.
- Read `docs/handoff/BUILDER_RULES.md`, `STANDARD-FLOW.md` and `TESTING_GUIDE.md` on that branch. Their machine paths are from another computer.
- All screen text is English. The VIP (Eland) flow and pages do not change; their tests stay green.
- Existing screens are completed; no duplicate screen (owner, 24 December).
- Sales and customers never receive a material code, quantity or price, on screen or in an API answer (`src/server/bomAccess.ts`).
- Migrations only add. No push, merge or deploy unless the owner asks.
- No BOM file or its content is sent outside the company's system.
- New test files go in `scripts/registered-tests.txt`. Run one: `npx tsx --test --test-concurrency=1 <file>`. Types: `npx tsc --noEmit -p .`, compared with the count before the task.
- Every task ends with a commit of its own.

## Start here: what the next agent does

The server, the rules and the working screens are **built and tested** on `wip/c2-bulk-cables`. You build **on this branch**. You do not
rebuild it, and you do not only merge it.

1. **Bring your own work in first.** On 26 December this branch held everything pushed to GitHub (`standard-flow-01`, `cleanup-01`, the r13
   branches) and merged with `main` without a conflict. Work you have not pushed is not in it: push it, merge it into this branch, run the
   tests, then start.
2. **The final look (Task 0).** The screens below work in the app's present look. Improve the look, show the owner before and after, and get a yes.
   Keep each screen's data, its API calls and its `data-testid`s: the tests press them.
3. **Task 10**: the whole path in one go with one account per department, then the owner's real BOM files.
4. **Later, not now**: the business rules move from Administration to each department, changed by its manager only (D12).

| Screen | Component to restyle | What it already does |
|---|---|---|
| Technical Office, Add cable, "C2 cables" | `quotation-flow/cable-upload/*` | reads the files, shows differences, adds the ready cables |
| Technical Office, Cable import, queue | `technical-office/cable-import/CableImportBatch.tsx`, `CableImportBomEdit.tsx`, `CableImportDecide.tsx` | Add to master, Return to engineer, Correct the BOM |
| Costing, missing prices | `quotation-flow/CostPreviewPriceEntry.tsx` | type a price, or Ask Procurement with a note; Asked, or No price with the reason |
| Costing, freight and total | `quotation-flow/CostPreviewFreightLine.tsx` | a rate per container, one amount, or No freight |
| Procurement, price requests | `quotation-flow/PriceRequestsPanel.tsx` | several prices in one save; No price with a reason |
| Every department: marks | `quotation-flow/CableMarks.tsx` | not in master, returned, design changed after pricing; Costing: Price with the new design |
| Drum rows | `quotation-flow/TechQuoteDrumRows.tsx` | packing type, flange x barrel x width |
| Administration, business rules | `BusinessRulesPanel.tsx` | rules and tape weights |

Never import a `quotation-flow` screen into a page customers also use (`CommercialInquiryDetail.tsx`): `elandPathIsolation.test.tsx` stops it.

### Decided while building (the owner may change them)

- **Freight reaches the offer and the Sales Order.** Before this work nothing on the ordinary path ever worked it out: the container plan was
  saved, and the offer went out with no freight. Costing now enters it; it is one amount in the quotation's metadata (`quotationFreight.ts`),
  read by the offer, its PDF, Sales, the order and the exports. If wrong: one function, `quotationFreightTotal`, turns it off everywhere.
- Freight does not stop Costing done. Not entered is said, and is never shown as 0. A new version keeps it, and Costing is told to check it.
- The rate comes from Shipping Rates only when the destination, the incoterm and the currency fit; it is offered, and charged only once saved.
- Procurement's price applies from the quotation's own date, like a price Costing types, so there is no "valid from" field.
- A price from Procurement still needs a Costing manager's approval; it counts in that quotation at once.
- Packing Type comes from the Drum Master (type, description or code). The engineer does not choose it per row: a drum without it reads
  "Not entered" and is completed in the Drum Master. "Fumigated", "ISPM" or "heat treated" in its words makes it Wooden Fumigated.
- **A Sales Order carries the freight only when it is for the whole quotation** (`orderFreight`). A release of an agreement or a partial order
  carries none, so it is never charged once per order. How to share the freight between partial orders is **open with the owner**.
- Sales reads the freight as one amount. The rate of a container and who entered it stay with Costing.
- A BOM corrected at Add to master: the uploaded BOM is added first, as it was priced, and the correction is the next version.

## Already built on `wip/c2-bulk-cables`

- The reader (`bomFileReader.ts`), `POST /imports/files`, `POST /imports/tds-only`, new materials added on approval, and the many-file screen.
- Managers and Section Heads decide their own uploads: `cableImportDecisionGate({ roleCodes, isSectionHead })`, `RequestActor.technicalOfficeSectionHead`.
- `stageCableImport(source, actor)` is the shared staging. Task 4 calls it with the quotation.
- **Tasks 2, 3, 4, 5 and the Technical Office part of Task 7, built.** A quotation takes C2's BOM and TDS files, or numbers of the master, under
  Add cable, "C2 cables" (`quotationCableUpload.ts`, `cable-upload/`). The lines, the import row that waits for the master and, for another
  BOM, a `PROPOSED` cable version are written together or not at all. `linesUsingPendingCable` lets the quotation and its later versions go
  on. `quotationCableMaster.ts` publishes a cable, or makes a proposed version the cable's next one and moves its lines to it.
  The per-line "new cable" (`quotationNewCableService.ts`) follows the same rule.
- Different from the plan below: the item suggestion reads the Sales list already stored (`suggestSalesItems`).
- **Task 6, built**: freight (`quotationFreightService.ts`), Ask for price (`materialPriceRequestService.ts`, table `MaterialPriceRequest`).
- **Task 5 `edits`, Tasks 8 and 9, built**: `bomEdit.ts`, `cableImportBomEdits.ts`, `quotationCableMarks.ts`, `packingType.ts`.
- **Task 11, done**: `npx tsc --noEmit` gives 0 errors, and CI allows none.
- Pressed in the browser on 26 December, one account each: engineer, Costing, Procurement, Costing manager, Sales, Technical Office manager.
- **Task 6 Step 1, built:** `tapeWeight.ts` (entered weight, else approximate by thickness), `RawMaterial.kgPerM2` (migration `20270101100000_material_kg_per_m2`), `bomLineKgPerKm`, `squareMetreMaterials.ts`.
- **Business rules, built:** `settingsRegistry.ts` (an entry with `rule` shows on the page), `BusinessRulesPanel.tsx`. A new uncertain rule is
  added there, never as a constant in the code.
- Tests: import, matching, screen and reader tests pass; also whole path 10/10, Costing done 24/24, Sales path 6/6, offer 14/14, missing prices 13/13, per-line new cable 11/11.
- Failing before this work and still failing: `costingPreview.db.test.ts`, "names every line that would stop Costing done" (657.58 against 314.81, the same on `5bf8ce72`). It expects the older rule that an unapproved or incomplete line is not costed: settle it in Task 6.
- Compared with the original code (`5bf8ce72`), same files, same databases: **no test passes there and fails here.** Run here: 660 files
  without a database (4,837 pass) and 69 database files (665 pass). Every file with a failure was run on both, with a database: the same
  failures in each. `increment13.bomScrap.test.ts` never exits on either, so it was stopped.
- Tests that were already failing and state an old rule: `costSheetC1.db.test.ts` and `costSheetBomScrap.test.ts` expect a line that is not
  in kg to block Costing (since 24 December it warns); `costSheetC1` also expects m2 to be left out. Rewrite them with the owner's rules.
- `cableMatching.db.test.ts`, "a 20-item Excel gives 20 proposals", sometimes counts before the background reading has started (the job is
  registered after the upload answers). It is the test's own race; wait for the proposals instead of the job set.
- Not run: 41 registered database files of areas this work does not touch (planning, CRM, logistics and the like).

## Review Focus

1. The same new cable number on two quotations, with the same or another BOM, before anyone adds it to the master. Expected: both go on, each with its own BOM (Task 4).
2. A quotation copied to a new version, or revised, with a cable not yet in the master. Expected: the copy keeps the cable, its BOM and its mark (Task 3).
3. Two managers press Add to master, or one adds while the engineer uploads again. Expected: one result, the other told to reload (Task 5).
4. A file saved again with only one quantity changed. Expected: treated as a different BOM and shown, never as "same" (Task 4).
5. Costing reads m2 materials as zero without a word. Expected: priced, or named as missing (Task 6).

## File map

| File | Work |
|---|---|
| `src/domain/cableLibrary/bomFileReader.ts` | built: the reader |
| `src/domain/cableLibrary/bomDifference.ts` | new, pure: added, removed, changed lines |
| `src/domain/cableLibrary/quotationCableUse.ts` | new, pure: may this cable be used on this line |
| `src/server/cableLibrary/quotationCableUpload.ts` | new: read files for review, add the reviewed cables |
| `src/server/cableLibrary/quotationCableUseRepository.ts` | new: loads the facts for the rule |
| `src/server/costing/materialPriceRequestService.ts` | new: ask, list, answer |
| `src/components/cable-build/CableFileImport.tsx`, `src/components/quotation-flow/TechQuoteAddCable.tsx` | complete: screen 1 |
| `src/components/technical-office/cable-import/*` | complete: screen 3 |
| `src/components/quotation-flow/CostPreview*.tsx`, `DepartmentQuotationBox.tsx` | complete: screens 4 and 5 |

---

### Task 0: Screens for approval

**Interfaces:** Produces: the approved look of the seven screens. Tasks 7 to 9 build exactly that.

- [ ] **Step 1:** Open the running app and the components named in spec.md. Reuse the `ui/pilot` components and the `eq-*` classes.
- [ ] **Step 2:** Make a clickable draft of screens 1 to 5 with invented data, in every state spec.md lists, marked as a draft and not reachable by users. Screens 6 and 7 are small additions: show each once.
- [ ] **Step 3:** Show it to the owner and wait for a clear approval. Tasks 1 to 6 have no screens and may go on meanwhile.

### Task 1: The reader (built; Steps 1 to 4 done, Step 5 dropped)

Step 5 is not needed: a new code takes its description from the file. Left to do: the owner's real files (Task 10 Step 3).

**Files:** Create `src/domain/cableLibrary/bomFileReader.ts`, `bomFileReader.test.ts`, `scripts/loadMaterialCodeHints.ts`. Migration in Task 2.

**Interfaces:** Produces:

```ts
export type BomGrid = ReadonlyArray<readonly unknown[]>;
export interface ReadBomLine { code: string; description: string | null; quantity: number; uom: 'kg' | 'm2' | 'pcs'; isNew: boolean }
export interface ReadBomCable {
  materialNumber: string; description: string | null; lines: ReadBomLine[];
  weightKgKm: number | null; diameterMm: number | null; sumKg: number;
  status: 'READ' | 'CHECK'; reasons: string[]; note: string | null;
}
export function readBomGrids(grids: readonly BomGrid[], knownCodes: ReadonlySet<string>): { cables: ReadBomCable[]; notes: string[] };
```

- [ ] **Step 1:** Write the failing tests, one per rule of spec.md "The reader". Use invented numbers and codes, not the owner's file. Required cases and results:
  - code/quantity/unit in any column order, title rows above, no header row: the same `lines`;
  - the same code three times (10.8 each): one line of 32.4;
  - columns `scrap, code, cable, pos (10, 20, 30...), unit, qty`, no header, with a written weight that equals the sum of `pos`: quantities come from `qty`, never from `pos` (this was the trial's one wrong reading);
  - 3 known codes and 8 unknown in the same column: 11 lines, 8 with `isNew: true`, status `CHECK`;
  - only unknown codes, at least 3, each with quantity and unit: read, all `isNew`;
  - sum 4% from the written weight: `CHECK`; 2%: `READ`; under the weight with m2 lines present: `READ` with a `note`;
  - no unit anywhere, no weight, or two columns that fit: `CHECK` with one reason each;
  - several cables in one sheet, and one cable per sheet: one entry per number;
  - no 8-digit number: no cable, and a note naming the reason.
- [ ] **Step 2:** Run them; they fail because the module is missing.
- [ ] **Step 3:** Port the rules of `prototype-smart-reader.cjs` into small named functions. Do not copy its compressed code.
- [ ] **Step 4:** Tests pass. Then point `prototype-smart-reader-bench.cjs` at the new module with a new seed and 10,000 files. Required: 0 wrong readings with status `READ`.
- [ ] **Step 5:** `loadMaterialCodeHints.ts` reads code, description and unit of C2 raw materials from the local C2 export (`data/c2-source`, kept out of git) into `MaterialCodeHint`. Running it twice changes nothing. No prices. If the Import Center already stores these on the branch, read them from there and drop the table.
- [ ] **Step 6:** Commit.

### Task 2: Tables (built)

**Files:** Modify `prisma/schema.prisma`. Create `prisma/migrations/20270102100000_quotation_cable_upload/migration.sql` and `src/server/cableLibrary/quotationCableUpload.schema.db.test.ts`.

**Interfaces:** Produces:

- `CableImportBatch.inquiryId String?` with an index. Null means the separate import page, as today.
- `CommercialInquiryLine.cableImportRowId String?`, foreign key to `CableImportRow`, on delete set null, indexed.
- `MaterialPriceRequest { id, quotationKey, inquiryId, rawMaterialCode, note?, status OPEN|ANSWERED|DECLINED|CANCELLED, requestedByUserId, requestedByName, requestedAt, answeredByUserId?, answeredByName?, answeredAt?, declineReason?, priceId? }`, at most one OPEN per `quotationKey` and code (partial unique index).
- `CableVersion.status` may also be `PROPOSED`: a version some quotation uses and the master does not. It has `validTo` = `validFrom`, so it is never current.
- `r13_open_next_cable_version` takes `MAX("versionNo") + 1` of the cable instead of the current version + 1, because a proposed version may already hold that number.

- [ ] **Step 1:** Failing database tests: a cable with version 1 current and version 2 `PROPOSED` gets version 3 on its next change; version 1 stays the one current until then; a line may be pinned to the proposed version; a second OPEN request for the same code is refused.
- [ ] **Step 2:** Write the migration and schema, run `npx prisma generate`, apply to an isolated test database, tests pass.
- [ ] **Step 3:** Run the existing `src/server/cableVersions/*.db.test.ts`; they stay green. Commit with a rollback note in the migration.

### Task 3: The quotation does not wait (built)

**Files:** Create `src/domain/cableLibrary/quotationCableUse.ts` and test, `src/server/cableLibrary/quotationCableUseRepository.ts`, `quotationCableUse.db.test.ts`. Modify `quotationFlowService.ts` (`linesWithNewCableAwaitingApproval`, Release), `quotationFlowCostingDone.ts` (`prepareLine`), `importedCableCalculationEvidence.ts`, `src/domain/importedCableCalculationAuthority.ts`, `v2QuotationRepository.ts:223`, `bomVersionRepository.ts` (`pinnedBomVersionAlarm`), `quotationNewCableService.ts`, `commercialRepository.ts` (the four copies of `cableVersionId`) and `inquiryPortalLifecycleRepository.ts:85`.

**Interfaces:** Produces:

```ts
export type QuotationCableState = 'IN_MASTER' | 'NOT_IN_MASTER' | 'NEW_BOM_WAITING' | 'RETURNED';
export function quotationCableUse(input: {
  approvalStatus: string | null; materialNumber: string;
  importRow: { materialNumber: string; status: string; decisionReason: string | null } | null;
  builtOnThisQuotation: boolean; pinnedVersionStatus: string | null;
}): { usable: boolean; state: QuotationCableState; reason: string | null };
export async function loadQuotationCableUse(inquiryId: string, db?: Prisma.TransactionClient): Promise<Map<string, ReturnType<typeof quotationCableUse>>>; // by line id
```

`loadImportedCableCalculationEvidence(materialNumber, lineId?)` adds `usableOnThisQuotation: boolean`. When true, the master and mapping checks pass. The VIP callers pass no line and behave as today.

- [ ] **Step 1:** Failing rule tests: an approved cable is usable. A pending cable is usable only with an import row of the same number on that line, or built on this quotation. A returned row stays usable, with its reason. A pending number typed on another quotation is not usable. A rejected cable with no row is not usable.
- [ ] **Step 2:** Implement the rule, then replace each approval check listed above with it. `isQuotableCableApproval` stays for search and catalogs, so an unapproved cable is never offered to anyone else.
- [ ] **Step 3:** The older per-line "new cable" (`buildQuotationLineCable`) puts the number on the line at once, and `approveQuotationLineCable` accepts a line that already has it.
- [ ] **Step 4:** A line pinned to a `PROPOSED` version raises no BOM alarm: it has its own mark. Such an alarm would ask a Sales manager for a reason, which is waiting by another name.
- [ ] **Step 5:** Failing database test, then make it pass: Sales sends, one cable not in the master, then Release, Costing done, draft offer, price, issue, acceptance and Sales Order all succeed while the cable is still `PENDING_TO_APPROVAL`. The same test with the older per-line cable.
- [ ] **Step 6:** Test: Copy to new version and Revise keep `cableImportRowId`, `cableVersionId` and the mark.
- [ ] **Step 7:** Existing tests that expect the old refusal (`quotationNewCable.db.test.ts`, `quotationFlowCostingDone.db.test.ts`) are changed to the new rule, each named in the commit. VIP and catalog tests stay as they are and green. Commit.

### Task 4: Upload on the quotation (server) (built)

**Files:** Create `src/server/cableLibrary/quotationCableUpload.ts` and `.db.test.ts`, `src/domain/cableLibrary/bomDifference.ts` and test. Modify `cableLibraryRoutes.ts`, `cableImport.ts`, `cableImportService.ts`.

**Interfaces:** Consumes Tasks 1 to 3. Produces:

```ts
POST /quotations/:inquiryId/cables/read   { files: UploadedCableFile[] }           -> UploadReview   // saves nothing
POST /quotations/:inquiryId/cables/find   { materialNumbers: string[] }            -> UploadReview
POST /quotations/:inquiryId/cables/add    { cables: ReviewedCable[], files }       -> { added, failed: { materialNumber, reason }[], technical }

interface UploadReview { cables: ReviewCable[]; unusedFiles: { fileName: string; reason: string }[] }
interface ReviewCable extends ReadBomCable {
  state: 'NEW' | 'IN_MASTER' | 'IN_MASTER_BOM_DIFFERS' | 'CHECK';
  difference: BomDifference | null; tdsFileName: string | null;
  suggestedItem: { proposalId: string; text: string; lengthMeters: number | null } | null;
}
interface ReviewedCable { materialNumber; description; weightKgKm; diameterMm; lines: ReadBomLine[]; useBom: 'MASTER' | 'FILE';
  proposalId: string | null; lengthMeters: number; tolerancePercent: number | null; fileIndex: number | null; tdsFileIndex: number | null }
export function bomDifference(master: BomLineLike[], file: BomLineLike[]): { added: BomLineLike[]; removed: BomLineLike[]; changed: { code; uom; from: number; to: number }[] };
```

What `add` writes, in one transaction per upload, under the quotation's row lock:

| Case | Written |
|---|---|
| In master, same BOM or `useBom: 'MASTER'` | the line only |
| New | `CableMaster` as `PENDING_TO_APPROVAL`, `CUSTOMER_ONLY`, `ownerCustomerId` null (no customer's catalog shows it), source `CABLE_IMPORT:<batch>`; its BOM version 1; an import row; the line, linked to the row |
| Differs and `useBom: 'FILE'` | the next `BomVersion` as `DRAFT`, a `PROPOSED` `CableVersion` reading it with the file's weight and diameter, an import row, and the line pinned to that version |
| Number waiting from another quotation | same BOM: the line uses it, with an import row of its own. Another BOM: as "differs" |
| Unknown material | `RawMaterial` with status `REVIEW`, no price, description and unit from the file. Costing needs the row before the approval, so it is made here and becomes `ACTIVE` when added (check that Costing lists a `REVIEW` material as a missing price) |

- [ ] **Step 1:** Failing tests, one per table row, plus: a repeated material is summed; one changed quantity counts as a difference; `CHECK` rows are refused by `add` until corrected; a wrong client `state` is ignored, because the server compares again; Costing's `loadCableBom` for that line returns the file's BOM while another quotation on the same cable still reads the master's; an engineer who does not hold the quotation is refused.
- [ ] **Step 2:** `ensureFirstBomVersion` runs before the first `DRAFT` version. When it returns null (a cable whose versions are not settled), only the master's BOM can be used and the answer says why.
- [ ] **Step 3:** TDS: matched by file name as in the cable import. The PDF is stored once, attached to the line as its technical offer and staged with the row for the master.
- [ ] **Step 4:** Suggested item: the Sales item list naming the number first, else the best existing match (`CableItemProposal`). Never bound without the engineer's Add.
- [ ] **Step 5:** Sales reading the quotation gets the state and never the lines or the difference (test the API answers). Limits: 300 cables and the existing file size limit, each refused with a clear message. Tests pass, commit.

### Task 5: Add to master (server) (built)

**Files:** Modify `cableImport.ts` (`cableImportDecisionGate`, `importApprovalBlockers`), `cableImportService.ts` (`listCableImports`, `reviewCableImport`, `decideCableImport`), `cableImportApply.ts`, `cableImportTdsApproval.ts` (`tdsBlockers`), `cableVersionService.ts`, `auth.ts`. Test `quotationCableAddToMaster.db.test.ts`.

**Interfaces:** Produces: `cableImportDecisionGate({ roleCodes, isSectionHead })`; `RequestActor.technicalOfficeSectionHead?: boolean`, set only from the database; `decideCableImport` body gains `edits?: { rowId: string; lines: ReadBomLine[] }[]`; the list gains `quotation: { inquiryId, number, customerName } | null` and accepts `inquiryId`.

- [x] **Step 1 (built):** Failing tests for who: a manager, and a Technical Office engineer marked Section Head, may decide, also on their own upload and TDS. An engineer without the mark, an administrator by role alone, Sales and Costing may not.
- [ ] **Step 2:** Failing tests for what:
  - a new cable becomes `APPROVED` and `GLOBAL`, its mapping is approved, its TDS is current, its `REVIEW` materials become `ACTIVE`; the line's price and version do not change;
  - a changed BOM becomes the next approved version, and lines on the proposed version follow it (`followPublishedDraft`); other quotations keep theirs;
  - with `edits`, the uploaded BOM is approved first and the edit becomes the version after it. The priced line stays on the uploaded BOM and shows the alert "BOM changed after pricing" with the existing Use latest;
  - Return needs a reason, the quotation goes on, and the engineer is told;
  - a change to a cable that is itself still waiting is refused with "Add cable N first";
  - a second manager gets the existing "changed since you looked" conflict.
- [ ] **Step 3:** Implement. Return to engineer is `REJECT` with its new name on screen. Then the notices of spec.md. Existing import tests that expect "another manager must decide" are changed and named in the commit. Tests pass, commit.

### Task 6: Costing: m2 materials, freight, Ask for price (server, built)

**Files:** Create `src/server/costing/materialPriceRequestService.ts` and `.db.test.ts`. Modify `costSheetInputRepository.ts:166`, `quotationCostingRates.ts`, `src/domain/costing/quotationPrice.ts`, `quotationMissingPriceService.ts`, `costingPreviewService.ts`, `src/domain/costing/costPreview.ts`, `quotationFlowRoutes.ts`, `quotationFlowNotifications.ts`.

**Why m2:** 293 of the 432 official cables have tapes in m2. Measured on 26 December: the same cable costs 314.81 with and without 35 m2/km of tape, and the alarm `BOM_UNIT_NOT_KG` then stops the offer until a Sales manager approves it with a reason. Decided on 26 December: priced by the kg through the weight of one m2 (built). End caps (pcs) are left out on purpose and stay so.

**Interfaces:** Produces:

```ts
CostPreview.freight: { containers: { type: string; count: number; rate: number }[]; total: number; currency: string } | null; freightNote: string | null
askForPrices(inquiryId, { materialCodes: string[]; note?: string }, actor)
listPriceRequests(actor, { status?: 'OPEN' })
answerPriceRequests({ answers: { requestId; price; currency; per; supplier?; validFrom? }[] }, actor)
declinePriceRequest(requestId, { reason }, actor)
```

- [x] **Step 1 (built):** 35 m2/km at 0.12 kg/m2 is 4.2 kg/km and costs the same as 4.2 kg, to the cent. Without an entered weight the approximate one is used and named; with the approximation off the tape is left out and named.
- [ ] **Step 2:** Freight, failing test first: a shipment covering two cables shows once as the quotation's freight and is in the quotation total. A single-cable shipment is not counted twice. An unknown rate gives null and a note. The financial offer's own total does not change.
- [ ] **Step 3:** Requests, failing tests first: only Costing asks, only while it holds the quotation. Only Procurement answers, only for an open request. The answer is saved through `saveTypedPriceTx` as a waiting price of that quotation, so it counts there at once and a Costing manager approves it. A second request for the same code returns the open one. Typing the price at Costing cancels the open request. A declined request shows its reason. Procurement's answer holds no cost, margin or selling price. The quotation's stage never changes.
- [ ] **Step 4:** Tests pass, together with the existing costing tests. Commit m2, freight and requests as three commits.

### Task 7: Technical Office screens 1 and 2 (built in the app's present look; the final look waits for Task 0)

Seen in the browser, there before this work: on a narrow window the Actions column of the cable table stacks its buttons, so each row is very tall.


**Files:** Modify `CableFileImport.tsx`, `TechQuoteAddCable.tsx`, `CableMasterBrowser.tsx`, `TechQuoteCableGrid.tsx`, `useTechQuoteDecisions.ts`, `cableLibraryApiService.ts`. New parts stay under about 300 lines each.

- [ ] **Step 1:** Failing click tests: paste three numbers, get three rows; drop two BOM files and one TDS, get two rows and the TDS on the right one; a `CHECK` row cannot be added until corrected, the others can; BOM differs shows both BOMs and needs a choice; a missing length is named; after Add, the grid shows the mark and Release is open.
- [ ] **Step 2:** Build the look approved in Task 0, pass the tests, run the existing `TechQuoteAddCable` tests. A file that is an ordinary cable list without a BOM keeps today's reading. Commit.

### Task 8: Manager, Costing and Procurement screens 3, 4 and 5 (built in the present look)

**Files:** Modify `cable-import/*`, `TechnicalOfficeCableImport.tsx`, `CostPreviewPanel.tsx`, `CostPreviewPriceEntry.tsx`, `CostPreviewTable.tsx`, `DepartmentQuotationBox.tsx` and their services.

- [ ] **Step 1:** Failing click tests: Add to master for one, several and all, also on one's own upload; Return asks for a reason; an edited BOM is sent as `edits`; Ask for price shows Asked, then Answered; Procurement saves two prices at once; freight shows one line, or its note; a Section Head sees the queue and the buttons.
- [ ] **Step 2:** Build the approved look, pass the tests, commit per screen.

### Task 9: Marks for Sales and Planning, and the drum schedule (built)

**Files:** Modify the Sales quotation and Sales Order line views, `drumSchedulePdfRenderer.ts`, `TechQuoteDrumSummary.tsx`.

- [ ] **Step 1:** Failing tests: Sales sees "Not in master yet" and "The cable's design changed after pricing" with no material in the API answer; the Sales Order is created and its line shows the mark; the drum schedule shows Packing Type and flange x barrel x width from the Drum Master, and "not entered" when it has none.
- [ ] **Step 2:** Packing Type is `DrumMaster.drumType` when it says Steel, Wooden or Wooden Fumigated; otherwise the engineer chooses it on the drum row. The customer's VIP drum schedule stays as it is. Pass, commit.

### Task 10: The whole path in the running app

- [ ] **Step 1:** On an isolated database, one account per department, real clicks: Sales sends attachments; the engineer adds 10 cables (4 from the master by number, 4 new files, 1 with a different BOM, 1 with new materials); cutting, drums, container, Release; Costing asks for a price; Procurement answers; Costing done; Sales offer; acceptance; Sales Order. **Only then** a Section Head adds the cables to the master.
- [ ] **Step 2:** Check: no step waited for the master; the price is the same before and after Add to master; BOM, TDS and materials are in their places; Sales saw no BOM in any API answer.
- [ ] **Step 3:** Read the owner's real BOM files. Every file read wrong becomes a test in Task 1.
- [ ] **Step 4:** Run the registered tests in parallel parts, each database part on its own database, and compare failures with the branch's list from before the work. Report what passed, failed and was not run.

### Task 11: The 41 type errors that were there before (done)

`npx tsc --noEmit -p .` gives 41 errors on `5bf8ce72` and on this branch. The app builds and runs with them. They were read one by one on
26 December: none stops a screen or changes a price. They are worth clearing because they hide a new, real one.

- [ ] **Step 1, seen by a user:** each with a test.
  - `DrumSelectionSectionV2.tsx:231`: the heading prints `resolvedCable.cableCode`, which does not exist, so the cable's code is blank. Use `materialNumber`.
  - `MetalClassificationPanel.tsx:136`: the Description column is always empty; carry `description` into the row.
  - `CostingSectionV2.tsx:130,149` and `DrumSelectionSectionV2.tsx:236`: `Badge` has `tone`, not `variant`, so the state has no colour.
- [ ] **Step 2, old paths, decide keep or delete first:** `technicalOfficeServiceV2.ts:114,137,156` (it sends `bomLines`, which is never set; `approveAndPublishNewCableToMaster` is used by a test only) and `Sidebar.tsx:237,246,427,445` (a customer mode that can no longer be reached).
- [ ] **Step 3, types only, no change in behaviour:** the other 29. Correct the type; no `any`, no `@ts-ignore`. `workflowNotificationPlan.ts:655` is safe: `CUSTOMER_APPROVED_TO_SALES` is sent by the custom cable service; give it a case that says so.
- [ ] **Step 4:** the count is 0. Make `npm run lint` (tsc) a check that must pass, so none comes back.

## Starting with the new data

The owner will replace all present cables and BOMs. Nothing was deleted. On the day:

1. Back up the database and restore the backup once, to prove it. Deleting the old data needs the owner's explicit yes, naming the database.
2. Prefer a **new empty database** (migrate, `npx prisma db seed`) and keep the old one read-only: old quotations point at the old cables, and the database refuses to delete a cable version in use. Do not run `import:masters`: it loads the old cables.
3. Load in this order: users and roles (mark the Section Heads), customers, drums with prices (template, Drums sheet), exchange rates and metal prices, the active Costing Estimate Setting, container and freight rates.
4. Cables, BOMs and TDS: one bulk upload. It brings the raw materials.
5. Administration: the weight of one m2 of each tape. Costing: the prices of the new materials.
5b. An approved margin rule that covers the new cables (by customer or cable family). Without one, every offer gets the alarm
   `FALLBACK_0PCT_MARGIN` and waits for a Sales manager.
6. One quotation through the whole path with one account per department, before anyone else starts.

## Ready for the trial period when

- Task 10 Step 1 passes with real clicks (the engineer's upload and the manager's Add to master were pressed on 26 December);
- every material on the first quotations has a price, and every tape its real weight per m2 (approximate ones are for testing only);
- the owner approved the screens (Task 0) and the full registered suite was compared with the list from before.

## Open with the owner

- The weights per m2 of the 5 kinds of tape (spec R6): to be entered in Administration.
- The freight of a quotation delivered in several Sales Orders: on the first one, shared, or invoiced apart. Now: none of them carries it.
- A new drum waits for approval (spec R7): this is how it works today, so no task depends on it.

## Order

Your own unpushed work, then Task 0 (the look), then Task 10. Everything else above is built.
