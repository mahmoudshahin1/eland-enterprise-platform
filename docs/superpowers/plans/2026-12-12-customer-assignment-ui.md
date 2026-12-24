# Customer Catalog & Assignment UI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give administrators a complete UI to assign many cables and drums to a customer (with filters, bulk preview, Available/Approved/Preferred flags, technical notes, removal and audit history) and to map C2 Customer Groups to Customer Master records.

**Architecture:** Extend the existing per-record assignment repository (`src/server/customerCatalogAssignmentRepository.ts`) with bulk preview/apply endpoints that resolve a filter to a concrete key set, show a diff, and apply it in one transaction guarded by a preview token. A new `Customer catalog` tab in `AdministrationHub` drives these endpoints. FKs to `Customer`, `CableMaster`, `DrumMaster` already exist (Restrict) and stay authoritative.

**Tech Stack:** Express 4, Prisma 6 / PostgreSQL 18, React 19, `node:test` via tsx, Playwright (opt-in e2e).

**Spec:** `docs/superpowers/specs/2026-12-12-c2-import-center-spec.md` (§6, §9, §10 items 29–31)

**Depends on:** `docs/superpowers/plans/2026-12-12-c2-import-center.md` Task 1 (creates `SourceCustomerGroupMapping`, `MasterSourceAttribute`, permission seeding pattern). Customer-group and drum class/category filters read `MasterSourceAttribute`, so they return results only after a C2 import has completed (Task 9 there); everything else works without it.

## Global Constraints

- All of the import plan's Global Constraints apply (additive migrations, permission format, audit via `AuditEvent`, design-system rules, tests registered in `scripts/registered-tests.txt`).
- Keep existing routes `GET/PUT/DELETE /api/admin/customers/:id/catalog/{cables|drums}[/:key]` unchanged in path and response; only add validation of body fields.
- A cable/drum/customer that does not exist is reported as `missing` and never created by an assignment.
- Customer users (portal tokens) get 403 on every route here.
- Bulk apply limit: 20,000 keys per request (`ASSIGNMENT_BULK_MAX`), larger sets are refused with 413 `BULK_TOO_LARGE`.

## Business decisions (confirm with user; defaults below are what gets built)

| # | Question | Default built |
|---|---|---|
| A1 | UI says "Available" for drums, the DB column is `CustomerDrumAssignment.allowed`. Same meaning? | Yes: UI label "Available" ↔ `allowed`; no rename. |
| A2 | Drum assignments have no `approved` / notes today. | Add `approved Boolean @default(false)` and `technicalNotes String?` (additive). Existing rows keep `approved=false`; drum filtering in `v2DrumPlanRepository` still uses only `allowed` (unchanged behaviour). |
| A3 | Does mapping a Customer Group to a customer automatically assign all that group's cables? | No. Mapping is stored; the admin then runs a bulk assign with filter `customerGroup` and sees the preview first. |
| A4 | Should the panel let admins switch `catalogPolicy` / `drumPolicy` to `ASSIGNED_ONLY`? | Yes, with a warning that the customer will then see only assigned + approved cables / allowed drums. |

## Review Focus

1. Filter that matches cables already assigned with different flags: preview must show them as `toUpdate` (not `toCreate`), and apply must not reset flags the admin did not choose to set. Test in Task 2.
2. Data changes between preview and apply (someone deletes a cable): apply refuses with 409 `PREVIEW_STALE` instead of applying a different set. Test in Task 2.
3. Material numbers pasted with spaces, commas, newlines or as numbers with `.0`: normalized with `normalizeCode` before lookup. Test in Task 2.
4. Removing an assignment of a customer in `ASSIGNED_ONLY` that leaves it with zero cables: allowed, but the UI shows a blocking confirm with the count. Test in Task 4.
5. Audit history for a customer with thousands of bulk-created rows: paged server-side (≤ 100/page) and one summary event per bulk apply plus per-row events. Test in Task 3.

---

## File structure

- Create `prisma/migrations/20261213100000_customer_assignment_bulk/migration.sql` — drum `approved`, `technicalNotes`; permissions `CATALOG:CUSTOMER_ASSIGNMENT:VIEW`, `DRUM:CUSTOMER_ASSIGNMENT:VIEW`, `CATALOG:CUSTOMER_GROUP_MAPPING:MANAGE`.
- Modify `prisma/schema.prisma`, `src/domain/permissionCatalog.ts`.
- Create `src/server/customerAssignmentBulkService.ts` — filter resolution, diff, preview token, apply.
- Create `src/server/customerGroupMappingRepository.ts`.
- Modify `src/server/adminCustomerRoutes.ts` — new routes; body validation on existing PUTs; GET routes accept VIEW or MANAGE.
- Modify `src/server/customerCatalogAssignmentRepository.ts` — drum `approved`/`technicalNotes`, audit `entityId = <customerId>:<key>`.
- Create `src/services/customerAssignmentApiService.ts`.
- Create `src/components/internal/customerCatalog/CustomerCatalogPanel.tsx`, `CableAssignmentsTab.tsx`, `DrumAssignmentsTab.tsx`, `BulkAssignDrawer.tsx`, `GroupMappingTab.tsx`, `AssignmentHistoryTab.tsx`, `PolicyCard.tsx`.
- Modify `src/components/internal/AdministrationHub.tsx` — add `AdminTab` `'customer_catalog'`, tab entry "Customer catalog", render block.
- Docs: `docs/import-center/customer-assignment-guide.md`.

### Task 1: Schema and permissions

**Files:** migration above; `schema.prisma`; `permissionCatalog.ts`; Test `src/server/customerAssignment.schema.persistence.test.ts`.

**Interfaces — Produces:** `CustomerDrumAssignment.approved: boolean`, `CustomerDrumAssignment.technicalNotes: string | null`; permission codes above; role grants: SYSTEM_ADMINISTRATOR all; SALES_MANAGER `CATALOG:CUSTOMER_ASSIGNMENT:VIEW`, `DRUM:CUSTOMER_ASSIGNMENT:VIEW`; TECHNICAL_OFFICE_MANAGER both VIEW + `CATALOG:CUSTOMER_ASSIGNMENT:MANAGE`, `DRUM:CUSTOMER_ASSIGNMENT:MANAGE`.

- [ ] **Step 1: Failing tests:** `drum assignment accepts approved and technicalNotes`; `existing drum rows default approved=false`; `new permission codes exist in Permission table`.
- [ ] **Step 2–4:** Run → FAIL; implement + `npx prisma migrate deploy`; run → PASS. **Step 5:** Register; commit `feat(assignments): drum approval fields and assignment permissions`.

### Task 2: Bulk preview and apply

**Files:** Create `customerAssignmentBulkService.ts`; Modify `adminCustomerRoutes.ts`; Test `src/server/customerAssignmentBulk.persistence.test.ts`.

**Interfaces — Produces:**
- `type CableFilter = { materialNumbers?: string[]; family?: string[]; customerGroup?: string[]; status?: ('ACTIVE'|'INACTIVE')[]; materialNumberPrefix?: string }` (AND across keys, OR within a list; `customerGroup` reads `MasterSourceAttribute.attributesJson->>'customerGroup'` of the active C2 cable batch).
- `type DrumFilter = { drumCodes?: string[]; drumClass?: string[]; category?: string[]; status?: ('ACTIVE'|'INACTIVE')[]; drumCodePrefix?: string }` (`drumClass`/`category` from `MasterSourceAttribute`).
- `type AssignmentSet = { available?: boolean; approved?: boolean; preferred?: boolean; technicalNotes?: string | null }` — only provided keys are written.
- `previewBulk(actor, input: { customerId: string; kind: 'cables'|'drums'; operation: 'ASSIGN'|'REMOVE'; filter: CableFilter | DrumFilter; set?: AssignmentSet }): Promise<BulkPreview>` where `BulkPreview = { previewToken: string; matched: number; toCreate: number; toUpdate: number; unchanged: number; toRemove: number; missing: string[] /* keys from explicit lists not in master */; sample: { key: string; description: string; change: 'CREATE'|'UPDATE'|'REMOVE'|'UNCHANGED'; before?: AssignmentSet; after?: AssignmentSet }[] /* ≤ 50 */ }`. `previewToken` = sha256 of `customerId|kind|operation|sorted keys|JSON(set)|max(updatedAt) of affected assignments`.
- `applyBulk(actor, input & { previewToken: string }): Promise<{ created: number; updated: number; removed: number }>` — recomputes the token; mismatch → 409 `PREVIEW_STALE`; one transaction; per-row `AuditEvent` (`entity CustomerCableAssignment|CustomerDrumAssignment`, `entityId <customerId>:<key>`, action CREATE/UPDATE/DELETE) + one summary event `ASSIGNMENT_BULK_APPLY` on entity `Customer`.
- Routes [MANAGE of the kind]: `POST /api/admin/customers/:id/catalog/:kind/bulk-preview`, `POST /api/admin/customers/:id/catalog/:kind/bulk-apply`. GET list routes now accept VIEW or MANAGE and support `?page&pageSize(≤200)&q`.
- Existing PUT handlers validate the body: only `available|approved|preferred|technicalNotes|pinnedBomVersion` (cables) or `allowed|approved|preferred|technicalNotes` (drums) with correct types; otherwise 400 `INVALID_ASSIGNMENT_BODY`.

- [ ] **Step 1: Failing tests (real DB, existing 432 cables / 103 drums and a test customer created in `before`, removed in `after`):** `preview assign by explicit list reports 2 toCreate and 1 missing` (`['10009487','10009488','99999999']`); `numbers pasted as '10009487.0' and ' 10009488 ' normalize`; `already-assigned cable with preferred=true shows toUpdate and keeps preferred when set omits it`; `apply with stale token → 409 PREVIEW_STALE`; `apply creates rows and writes per-row + summary AuditEvents`; `bulk REMOVE removes only matched assignments of this customer`; `drum bulk assign by drumCodePrefix 'EWD630' assigns EWD630-0 and EWD630-T06`; `missing customer → 404`; `customer token → 403`; `actor with VIEW only cannot bulk-apply (403)`; `PUT with unknown body field → 400`; `over 20,000 keys → 413 BULK_TOO_LARGE`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS. **Step 5:** Register; commit `feat(assignments): bulk preview/apply with stale-preview protection`.

### Task 3: Customer group mapping, policies and audit history API

**Files:** Create `customerGroupMappingRepository.ts`; Modify `adminCustomerRoutes.ts`; Test `src/server/customerGroupMapping.persistence.test.ts`.

**Interfaces — Produces:**
- `GET /api/admin/customer-group-mappings?sourceSystem=C2` [CATALOG:CUSTOMER_ASSIGNMENT:VIEW] → `{ groups: { sourceGroup: string; cableCount: number; customers: { id, code, name }[] }[] }` — `sourceGroup` list = distinct values from the active C2 cable batch (`MasterSourceAttribute`), so groups appear only after a C2 import.
- `POST /api/admin/customer-group-mappings` [CATALOG:CUSTOMER_GROUP_MAPPING:MANAGE] `{ sourceSystem: 'C2', sourceGroup: string, customerId: string }` → `{ mapping }`; unknown customer → 404; duplicate → 409.
- `DELETE /api/admin/customer-group-mappings/:id` [same] → `{ removed: true }`.
- `PATCH /api/admin/customers/:id/policies` [CATALOG:CUSTOMER_ASSIGNMENT:MANAGE] `{ catalogPolicy?: 'OPEN'|'ASSIGNED_ONLY'; drumPolicy?: 'STANDARD'|'ASSIGNED_ONLY' }` (values from `src/server/customerPolicies.ts`) → `{ customer }`; audited.
- `GET /api/admin/customers/:id/assignment-history?kind&page&pageSize(≤100)` [VIEW] → `{ events: AuditEvent[], total }` — `entity IN (CustomerCableAssignment, CustomerDrumAssignment)` AND (`entityId LIKE '<customerId>:%'` OR `newValue->>'customerId' = id` OR `oldValue->>'customerId' = id`), plus `Customer` events with action `ASSIGNMENT_BULK_APPLY`.
- Every mapping change audited (`entity SourceCustomerGroupMapping`).

- [ ] **Step 1: Failing tests:** `mapping created and listed`; `duplicate mapping → 409`; `mapping to unknown customer → 404`; `policies patch rejects 'ALL'`; `history returns events of this customer only, paged` (create 3 assignments for customer A, 2 for B → A history total ≥ 3 and contains no B keys); `history page size capped at 100`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS. **Step 5:** Register; commit `feat(assignments): group mapping, policies and assignment history API`.

### Task 4: Admin UI — Customer catalog tab

**Files:** Create `customerAssignmentApiService.ts` and the `customerCatalog/*` components; Modify `AdministrationHub.tsx`; Tests `src/services/customerAssignmentApiService.test.ts`, `tests/e2e/customerCatalog.spec.ts` (opt-in `RUN_E2E=1`).

**Interfaces — Consumes:** Tasks 2–3 routes; existing customer list/create from `CustomerMasterAdminPanel` (link "Create customer" opens the existing Customers tab). **Produces (UI):**
- `CustomerCatalogPanel`: customer picker (search by code/name), `PolicyCard` (current catalog/drum policy, switch with confirm text from A4), inner `Tabs`: Cables · Drums · Customer groups · History.
- `CableAssignmentsTab` / `DrumAssignmentsTab`: server-paged table of current assignments (key, description, Available, Approved, Preferred toggles saved through existing PUT, notes editor, Remove with confirm); "Bulk assign" and "Bulk remove" open `BulkAssignDrawer`.
- `BulkAssignDrawer`: filter builder (cables: material numbers textarea, family multi-select, customer group multi-select, status, prefix; drums: codes, class, category, status, prefix), flags to set, notes; "Preview" shows `BulkPreview` counts + sample table + missing keys; "Apply" enabled only after preview, sends `previewToken`; on 409 `PREVIEW_STALE` asks to preview again.
- Removing assignments when the customer is `ASSIGNED_ONLY` and the result would be 0 cables shows a blocking confirm with that count.
- `GroupMappingTab`: list of C2 groups with cable counts and mapped customers; add/remove mapping; button "Assign this group's cables" opens `BulkAssignDrawer` prefilled with `customerGroup=[group]`.
- `AssignmentHistoryTab`: paged audit list (when, who, action, key, before → after).
- Hidden/disabled controls follow the actor's codes from `GET /api/import-center/capabilities` extended with `canViewAssignments`, `canManageCableAssignments`, `canManageDrumAssignments`, `canManageGroupMappings` (add these four fields in the import plan's capabilities handler).

- [ ] **Step 1: Failing tests:** service unit — `bulkPreview posts filter and returns token`; `bulkApply sends previewToken`. E2E — `admin assigns two cables by list, sees them in table, history shows two CREATE events`; `drum bulk by prefix with preview then apply`; `zero-cable confirm appears when removing last assignment under ASSIGNED_ONLY`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS; `npm run check:design` → 0 violations; `npm run build` → success. **Step 5:** Register; commit `feat(assignments): customer catalog admin UI`.

### Task 5: Guide and regression

**Files:** Create `docs/import-center/customer-assignment-guide.md` (no code: pick customer, map group, bulk assign with filters, flags meaning, policies, remove, history); update `docs/import-center/test-report.md` rows 29–31 and `changed-files.md`.

- [ ] **Step 1:** Write the guide from the built UI (screens named as in the app).
- [ ] **Step 2:** Run full `npm test` → passing count ≥ baseline; record numbers.
- [ ] **Step 3:** Commit `docs(assignments): customer assignment guide and test report`.

## Spec coverage map

§6 create/select customer → Task 4 (picker + link to existing create) · map C2 group → Task 3/4 · assign many cables/drums, filters → Task 2/4 · Available/Approved/Preferred/notes → Tasks 1, 2, 4 · remove → Tasks 2, 4 · bulk preview → Task 2/4 · audit history → Task 3/4 · FK enforcement → Task 2 tests · §9 separate assignment permissions → Task 1 · §10.29–31 → Tasks 2–4 tests.
