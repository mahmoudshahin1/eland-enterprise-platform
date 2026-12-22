# R13-3 — Ownership route inventory

Every mutating route (POST, PUT, PATCH, DELETE) of the routers that can change a quotation, an inquiry version or its lines, with the guard it relies on. The scan lists the routes found in each router file and whether the handler, or a service it calls, uses the shared version guard (`assertInquiryVersionWritable`, `assertInquiryIdWritable`, `assertInquiryVersionWritableDomain`, `flowWriteLockedReason`, `assertVersionPriceable`, `runQuotationFlowAction`). A route with no such reference in its handler is covered by a role gate, as noted per router.

**One rule, one place.** `flowWriteLockedReason(lock, actor)` in `src/domain/quotationFlow.ts` decides who may change a version by owning department: the owner by stage (`flowOwnerOf`), the holder at the Technical Office, Costing at Costing, Sales while it is with Sales and not yet sent. Planning is view-only: a user whose only workflow role is Planning is refused at every stage. An administrator keeps the platform override.

**Exceptions reviewed (named in the package):**

- `calculateInquiryLineCost` / `calculateInquiryCost` with `allowSubmitted` (`commercialRepository.ts`) and `vipAutoCostService.ts`: these recompute Costing's own figures; they are reached only by the Costing role at stage COSTING or by the VIP (Eland) flow, which does not use the Technical Office path. They are unchanged.
- CommercialQuotation mutations in `commercialPricingRoutes.ts`: Sales-only write gate (Planning, Costing and Technical Office are refused), plus the pricing lock `assertVersionPriceable` on Price and Submit for approval, the same lock the V2 Price uses.

## Routes by router

### `quotationFlowRoutes`  (19 mutating routes)

Guard: Flow service (`runQuotationFlowAction`, `quotationFlowTechnicalRepository`): `flowWriteLockedReason` for content, `planFlowTransition` for steps

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/quotations/:id/actions` | handler (guard in the route) |
| PUT | `/quotations/:id/lines/:lineId/bom-scrap` | Costing service: Costing role and stage COSTING (loadVersionWithCosting) |
| PUT | `/quotations/:id/lines/:lineId/drum-standard-length` | Costing service: Costing role and stage COSTING (loadVersionWithCosting) |
| PATCH | `/quotations/:id/routing` | service quotationFlowService (guard in the service) |
| POST | `/quotations/:id/sales-owner` | Sales-owner service: Sales manager or administrator; Planning is not a Sales role |
| POST | `/quotations/:id/take-ownership` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/lines` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/lines/reorder` | service quotationFlowTechnicalRepository (guard in the service) |
| PATCH | `/quotations/:id/technical/lines/:lineId` | service quotationFlowTechnicalRepository (guard in the service) |
| DELETE | `/quotations/:id/technical/lines/:lineId` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/lines/:lineId/recalculate` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/lines/:lineId/suggest` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/recalculate` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/container-study/calculated` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/chat` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/lines/:lineId/technical-offer` | service quotationFlowTechnicalRepository (guard in the service) |
| DELETE | `/quotations/:id/technical/lines/:lineId/technical-offer/:attachmentId` | service quotationFlowTechnicalRepository (guard in the service) |
| POST | `/quotations/:id/technical/lines/:lineId/technical-sheet` | service quotationFlowTechnicalRepository (guard in the service) |
| DELETE | `/quotations/:id/technical/lines/:lineId/technical-sheet/:attachmentId` | service quotationFlowTechnicalRepository (guard in the service) |

### `commercialRoutes`  (26 mutating routes)

Guard: Version guard through `attachmentRepository` / `inquiryVersionGuard`; lifecycle routes: Sales write role (Planning refused) and ownership checks in `inquiryPortalLifecycleRepository`

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/` | service commercialRepository (guard in the service) |
| PATCH | `/:id` | service commercialRepository (guard in the service) |
| POST | `/:id/lines` | service commercialRepository (guard in the service) |
| POST | `/:id/lines/reorder` | service commercialRepository (guard in the service) |
| PATCH | `/:id/lines/:lineId` | service commercialRepository (guard in the service) |
| POST | `/:id/lines/:lineId/drum-schedule/confirm` | service commercialRepository (guard in the service) |
| POST | `/:id/lines/:lineId/drum-schedule/auto-optimize` | service commercialRepository (guard in the service) |
| DELETE | `/:id/lines/:lineId` | service commercialRepository (guard in the service) |
| POST | `/:id/lines/:lineId/duplicate` | service commercialRepository (guard in the service) |
| POST | `/:id/lines/:lineId/attachments` | router role gate (see Guard above) |
| DELETE | `/:id/lines/:lineId/attachments/:attachmentId` | router role gate (see Guard above) |
| POST | `/:id/calculate-cost` | service commercialRepository (guard in the service) |
| POST | `/:id/lines/:lineId/calculate-cost` | service commercialRepository (guard in the service) |
| POST | `/:id/attachments` | service commercialRepository (guard in the service) |
| DELETE | `/:id/attachments/:attachmentId` | service commercialRepository (guard in the service) |
| POST | `/:id/submit` | service commercialRepository (guard in the service) |
| POST | `/:id/revisions` | router role gate (see Guard above) |
| POST | `/:id/discard-revision` | router role gate (see Guard above) |
| POST | `/:id/new-version` | service commercialRepository (guard in the service) |
| POST | `/:id/cancel` | service commercialRepository (guard in the service) |
| POST | `/:id/copy` | router role gate (see Guard above) |
| POST | `/:id/send-to-sales` | service commercialRepository (guard in the service) |
| POST | `/:id/approve` | router role gate (see Guard above) |
| POST | `/:id/quotation` | service commercialRepository (guard in the service) |
| POST | `/` | service commercialRepository (guard in the service) |
| POST | `/:id/versions` | service commercialRepository (guard in the service) |

### `v2InquiryConfigurationRoutes`  (28 mutating routes)

Guard: Version guard in the V2 repositories (`assertInquiryVersionWritable`); post-issue routes: Sales role gates

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/` | service v2InquiryConfigurationRepository (guard in the service) |
| POST | `/:id/lines` | service v2InquiryConfigurationRepository (guard in the service) |
| POST | `/:id/lines/:lineId/snapshots` | service v2InquiryConfigurationRepository (guard in the service) |
| POST | `/:id/submit` | service v2InquiryConfigurationRepository (guard in the service) |
| POST | `/:id/engineering-status` | service v2InquiryConfigurationRepository (guard in the service) |
| POST | `/:id/lines/:lineId/cutting-plans` | service v2CuttingLengthRepository (guard in the service) |
| POST | `/:id/lines/:lineId/cutting-plans/preview` | service v2CuttingLengthRepository (guard in the service) |
| POST | `/:id/lines/:lineId/cutting-requirements` | service v2CuttingLengthRepository (guard in the service) |
| POST | `/:id/lines/:lineId/drum-selection/candidates` | service v2DrumPlanRepository (guard in the service) |
| POST | `/:id/lines/:lineId/drum-selection/preview` | service v2DrumPlanRepository (guard in the service) |
| POST | `/:id/lines/:lineId/drum-plans` | service v2DrumPlanRepository (guard in the service) |
| POST | `/:id/lines/:lineId/drum-plans/:planId/validate` | service v2DrumPlanRepository (guard in the service) |
| POST | `/:id/lines/:lineId/drum-plans/:planId/confirm` | service v2DrumPlanRepository (guard in the service) |
| POST | `/:id/lines/:lineId/costing-runs/preview` | service v2CostingRunRepository (guard in the service) |
| POST | `/:id/lines/:lineId/costing-runs/calculate` | service v2CostingRunRepository (guard in the service) |
| POST | `/:id/lines/:lineId/commercial-pricing/preview` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/calculate` | router role gate (see Guard above) |
| POST | `/:id/quotation` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/quotation/price` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/quotation/approve` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/quotation/return` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/quotation/customer-decision` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/quotation/customer-reply` | router role gate (see Guard above) |
| POST | `/:id/quotation/close-as-lost` | router role gate (see Guard above) |
| POST | `/:id/quotation/issue` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/quotation/revise` | service v2QuotationRepository (guard in the service) |
| POST | `/:id/shipment-groups` | service containerStudyRepository (guard in the service) |
| POST | `/:id/container-studies` | service containerStudyRepository (guard in the service) |

### `containerStudyRoutes`  (24 mutating routes)

Guard: `assertInquiryVersionWritableDomain` in the container study service

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/container-types/:id/versions` | service quotationFlowService (guard in the service) |
| POST | `/algorithm-configurations/:id/activate` | service quotationFlowService (guard in the service) |
| POST | `/packing-profiles` | service quotationFlowService (guard in the service) |
| POST | `/packing-profiles/:id/versions` | service containerStudyRepository (guard in the service) |
| PATCH | `/shipment-groups/:id` | service containerStudyRepository (guard in the service) |
| POST | `/shipment-groups/:id/supersede` | service containerStudyRepository (guard in the service) |
| POST | `/shipment-groups` | service containerStudyRepository (guard in the service) |
| POST | `/inquiries/:inquiryId/shipment-groups` | service containerStudyRepository (guard in the service) |
| POST | `/shipment-groups/:id/validate` | service containerStudyRepository (guard in the service) |
| POST | `/shipment-groups/:id/confirm` | service containerStudyRepository (guard in the service) |
| POST | `/inquiries/:inquiryId/container-study-workspace/calculate` | service inquiryContainerStudyService (guard in the service) |
| POST | `/inquiries/:inquiryId/container-study-workspace/select` | service inquiryContainerStudyService (guard in the service) |
| POST | `/inquiries/:inquiryId/container-studies` | service containerStudyRepository (guard in the service) |
| POST | `/container-studies` | service containerStudyRepository (guard in the service) |
| POST | `/container-studies/:id/input-snapshot` | service quotationFlowService (guard in the service) |
| PUT | `/container-studies/:id/input-snapshot` | service quotationFlowService (guard in the service) |
| PATCH | `/container-studies/:id/input-snapshot` | service quotationFlowService (guard in the service) |
| POST | `/container-studies/:id/snapshots` | service quotationFlowService (guard in the service) |
| POST | `/container-studies/:id/validate` | service containerStudyRepository (guard in the service) |
| POST | `/container-studies/:id/confirm` | service containerStudyRepository (guard in the service) |
| POST | `/container-studies/:id/supersede` | service containerStudyRepository (guard in the service) |
| PUT | `/container-studies/:id/results/:resultId` | service quotationFlowService (guard in the service) |
| PATCH | `/container-studies/:id/results/:resultId` | service quotationFlowService (guard in the service) |
| POST | `/container-studies/:id/calculate` | service containerStudyRepository (guard in the service) |

### `commercialPricingRoutes`  (7 mutating routes)

Guard: Sales write role gate (`assertCanManageQuotations` + `assertCanWriteCommercialRecords`: Planning, Costing and Technical Office refused) and the shared pricing lock (`assertVersionPriceable`); pricing-rule routes are not quotation content

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/` | router role gate (see Guard above) |
| POST | `/:id/versions` | router role gate (see Guard above) |
| POST | `/:id/actions` | router role gate (see Guard above) |
| POST | `/calculate` | router role gate (see Guard above) |
| POST | `/:id/price` | router role gate (see Guard above) |
| POST | `/:id/submit-for-approval` | router role gate (see Guard above) |
| POST | `/:id/approve-pricing` | router role gate (see Guard above) |

### `commercialCommitmentRoutes`  (12 mutating routes)

Guard: Commitment, sales order and agreement creation: Sales write role gates; created from an approved quotation only

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/:id/approve-and-release` | router role gate (see Guard above) |
| POST | `/:id/approve-commercial` | router role gate (see Guard above) |
| POST | `/:id/commitments` | router role gate (see Guard above) |
| POST | `/` | router role gate (see Guard above) |
| POST | `/:id/sales-orders` | router role gate (see Guard above) |
| POST | `/:id/sales-agreements` | router role gate (see Guard above) |
| POST | `/from-quotation/:quotationRevisionId` | router role gate (see Guard above) |
| POST | `/direct-mts` | router role gate (see Guard above) |
| PUT | `/:id/form-details` | router role gate (see Guard above) |
| POST | `/:id/approve-document` | router role gate (see Guard above) |
| POST | `/from-quotation/:quotationRevisionId` | router role gate (see Guard above) |
| POST | `/:id/releases` | router role gate (see Guard above) |

### `costingRoutes`  (2 mutating routes)

Guard: Costing role gates; they calculate, they do not edit the quotation

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/calculate` | router role gate (see Guard above) |
| POST | `/:id/recalculate` | router role gate (see Guard above) |

### `salesOrderReleaseRoutes`  (5 mutating routes)

Guard: Order release roles (Finance, Planning/Procurement manager); they act on the Sales Order, not the quotation version

| Method | Path | Guard evidence |
|---|---|---|
| PUT | `/:salesOrderId/po` | router role gate (see Guard above) |
| POST | `/:salesOrderId/validate-po` | router role gate (see Guard above) |
| POST | `/:salesOrderId/finance-release` | router role gate (see Guard above) |
| POST | `/:salesOrderId/technical-release` | router role gate (see Guard above) |
| POST | `/:salesOrderId/return` | router role gate (see Guard above) |

### `salesOrderCreationRoutes`  (1 mutating routes)

Guard: Sales role gate and Sales-owner guard (`assertCanActOnQuotation`)

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/:id/sales-order` | router role gate (see Guard above) |

### `technicalClarificationRoutes`  (3 mutating routes)

Guard: Thread routes: internal roles; a clarification thread never edits the quotation

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/threads` | router role gate (see Guard above) |
| POST | `/threads/:id/messages` | router role gate (see Guard above) |
| PATCH | `/threads/:id/resolve` | router role gate (see Guard above) |

### `workflowRoutes`  (10 mutating routes)

Guard: Workflow template and task routes: administrator / template roles; not quotation content

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/start` | router role gate (see Guard above) |
| POST | `/instances/:instanceId/transition` | router role gate (see Guard above) |
| POST | `/tasks/:taskId/assign` | router role gate (see Guard above) |
| POST | `/tasks/:taskId/complete` | router role gate (see Guard above) |
| POST | `/instances/:instanceId/cancel` | router role gate (see Guard above) |
| POST | `/templates` | router role gate (see Guard above) |
| POST | `/templates/:templateId/propose` | router role gate (see Guard above) |
| POST | `/templates/:templateId/review` | router role gate (see Guard above) |
| POST | `/templates/:templateId/publish` | router role gate (see Guard above) |
| POST | `/templates/:templateId/retrospective-approve` | router role gate (see Guard above) |

### `salesWorkbenchRoutes`  (3 mutating routes)

Guard: Sales workbench: Sales role gates

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/:id/quotation/:step` | router role gate (see Guard above) |
| POST | `/:id/cancel-request/:decision` | router role gate (see Guard above) |
| POST | `/:id/:action` | router role gate (see Guard above) |

### `v2PlatformRoutes`  (4 mutating routes)

Guard: Platform administration (fields, number sequences): administrator

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/metadata/fields` | router role gate (see Guard above) |
| POST | `/number-sequences` | router role gate (see Guard above) |
| POST | `/number-sequences/:code/allocate` | router role gate (see Guard above) |
| POST | `/security/effective-access/evaluate` | router role gate (see Guard above) |

### `customCableRequestRoutes`  (16 mutating routes)

Guard: Custom cable request routes (VIP path): their own role/state machine

| Method | Path | Guard evidence |
|---|---|---|
| POST | `/inquiry/:inquiryId/attach-tds` | service quotationFlowService (guard in the service) |
| POST | `/inquiry/:inquiryId/revise-quotation` | service quotationFlowService (guard in the service) |
| POST | `/:id/comments` | service quotationFlowService (guard in the service) |
| POST | `/:id/customer-messages` | service quotationFlowService (guard in the service) |
| POST | `/:id/matches/suggest` | service quotationFlowService (guard in the service) |
| POST | `/:id/matches/:matchId/link` | service quotationFlowService (guard in the service) |
| POST | `/:id/matches/:matchId/reject` | service quotationFlowService (guard in the service) |
| POST | `/:id/ticket-upload` | router role gate (see Guard above) |
| PUT | `/:id/ticket-upload` | service quotationFlowService (guard in the service) |
| POST | `/:id/create-cable` | service quotationFlowService (guard in the service) |
| POST | `/:id/customer_approve` | service quotationFlowService (guard in the service) |
| POST | `/:id/customer_cancel` | service quotationFlowService (guard in the service) |
| POST | `/:id/chase` | service quotationFlowService (guard in the service) |
| POST | `/:id/escalate` | service quotationFlowService (guard in the service) |
| POST | `/:id/resolve-escalation` | service quotationFlowService (guard in the service) |
| POST | `/:id/:action` | service quotationFlowService (guard in the service) |

## Tests

- `src/domain/quotationFlowOwnership.test.ts`: the lock follows the owner at every stage; Planning is refused with and without a lock.
- `src/server/quotationFlowOwnership.db.test.ts`: Technical Office refused at Costing and Costing refused after the return; engineer B cannot take or edit engineer A's quotation; Sales cannot edit at the Technical Office; Planning refused at every stage and for every workflow step; Price and Submit refused while the Technical Office owns the version.
