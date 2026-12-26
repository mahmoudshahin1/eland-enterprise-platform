# Cleanup step 1: code nothing uses

Start: `main` at `5673b209`. App code (`src` and `server.ts`, without tests): 304,450 lines before, 284,377 after.

## What was removed
- **Block A:** code nothing uses, not even a test: whole files, and unused declarations inside living files.
- **Block B:** larger leftovers that only their own tests used, with the test cases that checked nothing else (4 test files, 24 cases in other files).

Most of the screens had no caller since the first commit in this repository; the others were replaced later: `CableConfiguratorHub` on 16 December, `TeDesignWorkbench` and `ReleaseQueuePanel` on 17 December (now the VIP Custom Cables page and the Order Release page).

## What was added
- `scripts/cleanup/inventory.mjs`: what the built app offers, before and after. Run it for every step.
- `npm run check:boundaries` (also in CI): fails when one part imports a part it should not. Rules: `scripts/cleanup/boundaries.mjs`. The 100 crossings of today are in `boundaries.known.json`; `--shorten` only takes lines away, and a reviewer refuses a new one.

## Before and after
| | Before | After |
|---|---|---|
| API routes and guards | 891 | 891 |
| Page addresses declared as routes | 22 | 22 |
| Addresses the screens call | 1,138 | 1,138 |
| Texts in the screens | 56,601 | 56,601 |
| Numbers in the screens | 10,371 | 10,371 |
| Permission keys | 46 | 46 |
| Database tables | 222 | 222 |

The built server and worker lose texts and numbers of removed declarations only (old sample users, status lists nobody read).

## Kept on purpose, though nothing opens it today
- `BomScrapPanel` and its addresses (named in the 24 December handoff).
- Uploaded Cables and ticket matching panels (`UploadedCablesCatalogPanel`, `TicketMatchingPanel` and what they use).
- The Cable Master publish path (`tcrCableMasterPublishPolicy.ts`), and the connection points for WhatsApp, Adverse and a live C2 cable library.
- `drumSelectionService`: the drum import tests check the imported list through it.
- The pricing and approval files, while another branch changes them.
- Small helpers and reset hooks that tests of living code use.

## Removed files
- `src/components/auth/JwtClaimsInspector.tsx`
- `src/components/cable-configurator/CableConfiguratorHub.tsx`
- `src/components/common/CableConfiguratorModal.tsx`
- `src/components/common/CableCrossSection2D.tsx`
- `src/components/common/CableCrossSectionViewer.tsx`
- `src/components/common/ContainerAndDrumOptimizerModal.tsx`
- `src/components/common/DrumDetailsModal.tsx`
- `src/components/common/DrumMasterReferencePanel.tsx`
- `src/components/common/ExcelBomUploadModal.tsx`
- `src/components/common/ExcelCableUploadModal.tsx`
- `src/components/customer/Cable45ParameterTable.tsx`
- `src/components/customer/CableConstructionBuilder.tsx`
- `src/components/customer/CableLiveSummaryPanel.tsx`
- `src/components/customer/CableMultipleMatchesTable.tsx`
- `src/components/customer/CableResolutionCard.tsx`
- `src/components/customer/CustomerInquiryRails.tsx`
- `src/components/customer/CuttingLengthStepSection.tsx`
- `src/components/customer/ElandProcessFlowDiagram.tsx`
- `src/components/customer/ParameterSelectorGrid.tsx`
- `src/components/customer/SmartConfigurator.tsx`
- `src/components/fulfillment/ReleaseQueuePanel.tsx`
- `src/components/inquiry-quotation/resolveCableTdsSpecs.test.ts`
- `src/components/quotation-flow/TechQuoteCuttingProgress.tsx`
- `src/components/technical-office/BomTable.tsx`
- `src/components/technical-office/DesignValuesSection.tsx`
- `src/components/technical-office/TeDesignWorkbench.tsx`
- `src/components/ui/CableCrossSection.tsx`
- `src/components/ui/SnapshotBanner.tsx`
- `src/components/ui/ValidationSummary.tsx`
- `src/components/ui/pilot/motion.ts`
- `src/components/ui/responsive.ts`
- `src/domain/customerCableRequestTickets.test.ts`
- `src/domain/customerCableRequestTickets.ts`
- `src/server/containerStudyValidationService.ts`
- `src/server/importCenter/metrics.ts`
- `src/services/cableConstraintEngine.ts`
- `src/services/cableMasterDataService.ts`
- `src/services/cableSelectionService.ts`
- `src/services/configuratorRegression.test.ts`
- `src/services/inquiryQuotationHomeService.test.ts`
- `src/services/inquiryQuotationHomeService.ts`

## Tests

- Full suite, one clean database per test file, on `main` and on this branch: no new failure. The same 48 files (74 cases) fail on both.
- Click-through (`docs/handoff/e2e`) with every test account, on both versions side by side: 1,025 checks. 21 fail on both, so they do not come from this step; the ones looked into still expect the screens from before the standard flow. 7 more failed once on this branch while three runs shared the machine; repeated on fresh databases they give the same result as `main`, and Create draft, Price, Approve pricing and Issue pass.
- Two steps needed today's wording ("Or paste the request", the readiness count) and a wait for the offer button. That was done in a copy, not in this branch.
- Type check: the same 41 errors as `main`. Build, `check:secrets`, `check:design` and `check:boundaries` pass.

## Merged into `wip/c2-bulk-cables` (26 December)

- No conflict, and nothing the C2 work uses was among the deleted code: nothing had to be brought back.
- Inventory before and after the merge: 906 API routes, 22 pages, 1,156 addresses, 57,691 screen texts, 46 permissions and 223 tables, none lost.
- App code 309,570 lines before, 289,495 after.
- Type check 0 errors. Full suite (794 files): 46 files fail, and the same 46 fail with the same cases on the branch before the merge.
- `check:boundaries` found two new crossings in the C2 work; both are fixed, and two old ones went with them. 98 are left.
