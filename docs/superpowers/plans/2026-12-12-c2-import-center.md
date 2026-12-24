# C2 Import Center (Generic Import Framework + Staging + Wizard) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fixed-format master-data importer with a format-tolerant, profile-driven Import Center that streams any `.xlsx`/`.csv` into an auditable staging layer, validates it, and promotes it to approved master tables only after approval, through a durable background job, with rollback by batch.

**Architecture:** The browser uploads raw file bytes (no JSON, no parsing in React). The server stores the file, streams it once to discover sheets/headers, and the admin confirms sheet, header row and column mapping (proposed from a saved Import Profile and alias catalog). A background job streams the full sheet into `ImportSourceRow` (raw + normalized JSON), validates, and builds `ImportRelation` rows. After preview → submit → approve, a second job promotes staged rows: shared masters (`CableMaster`, `DrumMaster`) in one transaction with `ImportRecordLink` before-images; C2 structure tables (DBOM, routing, MBOM, put-up, drum usage) as per-batch dataset versions that become visible only when the batch completes. Rollback restores before-images or re-points the dataset to the previous version.

**Tech Stack:** Node 20 + Express 4, Prisma 6 / PostgreSQL 18, React 19 + Vite, `node:test` via tsx, existing `BackgroundJob` worker, new dependency `exceljs@^4.4.0` (streaming `WorkbookReader`) for server-side reading; SheetJS stays for the legacy path. **Hard rule (user-mandated):** the MBOM/large-workbook path never uses SheetJS in the browser, never sends a base64-encoded workbook in a JSON body, and never holds a full parsed workbook in React state — the server reads the uploaded file itself, row by row, from disk.

**Spec:** `docs/superpowers/specs/2026-12-12-c2-import-center-spec.md`

**Companion plan:** `docs/superpowers/plans/2026-12-12-customer-assignment-ui.md` (spec §6) — independent; can run in parallel after Task 1 of this plan lands (it uses the permission seeding added here).

**Working repository:** `https://github.com/mahmoudshahin1/eland-enterprise-platform.git`, branch `feat/enterprise-admin`. All tasks below run in a checkout of this exact repo and branch — never a freshly `git init`'d copy of the extracted portable zip. (The portable zip's source tree was verified byte-identical to this branch aside from CRLF/LF line endings, so every file:line reference below is accurate here too.) Do not `reset --hard`, force-push, rebase, or run destructive cleanup on this branch; commit normally and let the user decide when to push.

## Ownership & Execution Assignment (subagent-driven execution)

Per the user's instruction, this plan runs under `superpowers:subagent-driven-development`, but the **main agent (this session) personally implements and reviews** the following — these are not delegated to a fresh subagent's own judgment, even though they may still be run as a tightly-scoped subagent task with the main agent writing the task brief, reviewing every diff line-by-line, and re-running the tests itself before marking the task done:

- **Task 1** (Prisma schema + migrations — all of them, including the one added in the companion plan).
- **Shared types/interfaces** that other tasks' "Consumes" blocks depend on (the `Interfaces — Produces` blocks of Tasks 1, 3, 5 types `ImportDataType`/`TargetField`/`ProposedColumn`, and Task 6 `RowIssue`) — the main agent is the final reviewer of any change to these signatures, even if a subagent drafts the surrounding implementation.
- **Task 8** (approval workflow) and **Task 8.5** (the canonical-mapping stop gate below).
- **Task 6's job-queue changes** and all of **Task 9** (worker + execution job + rollback).
- **Task 10** (performance and concurrency tests) — the main agent runs these itself against the real stack and reports real numbers; no subagent fabricates or estimates these.
- **Final whole-branch integration review** after every task is done, before handing back to the user.

Everything else (Tasks 2, 3, 4, 5, 7, 11, 12, 13, and the whole companion plan except its Task 1 schema) may go to fresh subagents per `superpowers:subagent-driven-development`'s own task-then-review loop, with the main agent still doing the between-task reviewer pass that skill calls for.

## Global Constraints

- Additive Prisma migrations only; never drop, rename, or rewrite existing columns/rows. New migration folders sort after `20261212220000_*`.
- Permission codes use the existing `MODULE:RESOURCE:ACTION` upper-case format and must be added to `PERMISSION_CATALOG` (`src/domain/permissionCatalog.ts`) and inserted by migration SQL `INSERT ... ON CONFLICT ("module","resource","action") DO UPDATE` (precedent: `20261212200000_harden_emergency_workflow_publication`).
- Server checks call `requirePermission(actor, module, resource, action)` (`src/domain/rbacEngine.ts`) inside handlers; actor from `resolveRequestActor`. Do not use `denyIfMissingGranular` for new routes (it allows actors with no codes).
- Audit every state change to `AuditEvent` via `appendServerAuditTx` (inside transactions) or `appendServerAudit`; never via `appendAudit` (localStorage only). Never log file contents, tokens or passwords.
- PostgreSQL is the source of truth; nothing new writes to `localStorage`.
- UI must pass `npm run check:design`: no `rounded-sm…4xl` (use `rounded-none`), no `dark:`, no `bg-(slate|gray|zinc|neutral)-(800|900|950)`, no purple/violet/fuchsia/pink/indigo, no `bg-gradient-to-*`. Use `src/components/ui` (`Button`, `Card`, `Table/THead/TBody/Tr/Th/Td`, `Modal`, `Drawer`, `Tabs`, `StatCard`, `StatusBadge`, `ValidationSummary`, `EmptyState`, `ErrorState`, `PermissionState`, `NoticeDialog`).
- Accepted file types: `.xlsx` and `.csv` only; `.xls`, `.xlsm`, `.xlsb`, `.ods` rejected with `UNSUPPORTED_FILE_TYPE`. Limits (env-overridable): file ≤ 100 MB (`IMPORT_CENTER_MAX_BYTES`), uncompressed ≤ 1.5 GB (`IMPORT_CENTER_MAX_UNCOMPRESSED_BYTES`), ZIP entries ≤ 10,000, expansion ratio ≤ 100×. The real MBOM file is 25.6 MB → 296 MB uncompressed (11.6×).
- No invented defaults: a target field with no confirmed source column stays null; a required field that is null makes the row an ERROR (never "CONFIGURATION_REQUIRED", never a fake customer or raw-material code) for **create** operations.
- Tests: `node:test` + `node:assert/strict`, run through tsx; every new test file is appended to `scripts/registered-tests.txt`. DB tests need `DATABASE_URL` (local stack: `postgresql://energya:<pw>@127.0.0.1:5434/energya_quotation`). Real-file tests read `C2_FIXTURE_DIR` (default `data/c2-source/`) and are skipped with a clear message, never faked, when the files are absent.
- Keep all existing tests passing (`npm test`), `npm run lint`, `npm run build`.

## Business decisions (locked in by the user on 2026-12-12 — these are no longer open questions; each row is a hard rule the implementation must follow, not a configurable default)

| # | Decision (user's words) | How the plan implements it |
|---|---|---|
| D1 | Only update existing `CableMaster` records when Material No. matches exactly. New C2 cables stay in staging until an admin supplies or confirms `itemCode` and `customerCode`. | `c2_cable.itemCode`/`customerCode` keep `aliases: []` and `requiredFor: ['create']`, never `['update']`. Promotion (Task 9): exact `materialNumber` match in `CableMaster` ⇒ **UPDATE only the confirmed mapped fields present on the row**, non-mapped fields untouched; no match ⇒ row stays `SKIPPED` with `ERROR CREATE_REQUIRES_FIELD` listing the missing field(s), and the data stays queryable in `ImportSourceRow`/`MasterSourceAttribute` for a later batch once an admin maps `itemCode`/`customerCode` (there is no silent create path, ever). |
| D2 | Do not assume Core Diameter = Barrel or Total Width = Inner/Outer Width. Preserve raw values; require admin confirmation through the mapping UI. | `barrel`, `innerWidth`, `outerWidth`, `maxWeight`, `capacity` all have **no built-in alias at all** for the ambiguous C2 headers (`Core Diameter mm`, `Total Width mm`, `Usable Width mm`, `Max Load kg`) — not even a flagged/ambiguous one. `proposeMapping` returns `targetField: null` for these columns until an admin explicitly maps them in the Mapping step; the raw value is always kept in `rawJson` regardless. Drum CREATE additionally requires `capacity`, which has no C2 source at all, so new drums always stay in staging (same `CREATE_REQUIRES_FIELD` path as D1) until an admin maps or supplies it; existing drums (103 today) are updated only on fields the admin has confirmed. |
| D3 | Customer Group → Customer Master mapping must be done manually from the Admin UI. | No automatic link anywhere in this plan. `c2_cable.customerGroup` is staged as text only. `SourceCustomerGroupMapping` rows are created exclusively through the companion plan's `GroupMappingTab` (`POST /api/admin/customer-group-mappings`); the import pipeline never writes to that table. |
| D4 | Map Component No. to `RawMaterial` only when the code matches exactly. Unmatched components remain in staging with a review issue. | `buildRelations` resolves `COMPONENT_RAW_MATERIAL` only on an exact `RawMaterial.code` string match (case-sensitive, post-`normalizeCode`); never written into `CableBomLine`/`GovernedBomLine`. Every `DesignBomItem`/`ManufacturingBomLine` row whose `componentNo` fails to resolve gets an additional `ValidationIssue { severity: 'INFO', code: 'COMPONENT_NOT_IN_RAW_MATERIAL_MASTER', field: 'componentNo' }` (visible in Preview and the validation report) — not just an unresolved relation, a specific reviewable issue per row. |
| D5 | `Valid` + not Blocked → ACTIVE. Blocked or unclear statuses must not silently become ACTIVE — preserve the original status and use REVIEW or INACTIVE until approved. | Add enum value `RecordStatus.REVIEW` (additive `ALTER TYPE ... ADD VALUE`, Task 1). Built-in value map for `status` (applied during validation, Task 6, never silently defaulted to ACTIVE): source `Status = 'Valid'` **and** `Blocked` column empty/falsy → `ACTIVE`; `Blocked` column truthy (any status text) → `INACTIVE`; any other `Status` value (`Defined`, blank, anything not recognized) → `REVIEW`, plus `ValidationIssue { severity:'WARNING', code:'STATUS_REQUIRES_REVIEW' }`. Promotion **never writes `ACTIVE`** for a row holding `REVIEW`; a `REVIEW` row can be promoted (so its other confirmed fields are not blocked), but its status lands as `REVIEW`/`INACTIVE`, and only a later, explicit admin action elsewhere in the app (existing activation flow, out of scope here) can move it to `ACTIVE`. The source's original status text is always kept in `MasterSourceAttribute` regardless of the mapped `RecordStatus`. |
| D6 | Maker-checker: the approver must differ from the uploader, and approval must be recorded in `AuditEvent`. | This is now a **hard, unconditional rule**, not the previously-planned `IMPORT_REQUIRE_DIFFERENT_APPROVER` toggle — that env var is removed from the plan. `POST /batches/:id/approve` always 403s `APPROVER_MUST_DIFFER` when `approver.id === batch.submittedById`, for every role including SYSTEM_ADMINISTRATOR (no bypass flag exists). Every `approve`/`reject`/`execute`/`rollback` call writes `AuditEvent` inside the same DB transaction via `appendServerAuditTx` (Task 8/9), never the legacy `appendAudit`. |
| D7 | `Customer Groups` and `All Materials` are preserved as raw source data in this phase and must not create duplicate canonical masters automatically. | Both sheets are discovered and shown in the Structure step, but their only selectable `action` is `RAW_ONLY` (`IMPORT` is not offered for them in Task 1's phase — `fieldCatalog` has no `ImportDataType` entry that targets a canonical master for either sheet). `RAW_ONLY` rows go into `ImportSourceRow` for audit/reference and are never read by `promotion.ts`. Promoting them to canonical masters is an explicit later phase, not built here. |
| D8 | DBOM/MBOM may reference semi-finished materials (e.g. `1000`). Do not create a direct FK to `CableMaster`; use a separate source-material / C2-material identity. | New Task 1 model `SourceMaterial { materialNumber String @id, sourceAltNo String?, kind String @default("UNKNOWN") /* 'CABLE'\|'SEMI_FINISHED'\|'UNKNOWN' */, firstSeenBatchId String, isCableMaster Boolean @default(false), createdAt, updatedAt }` is the identity every DBOM/Routing/MBOM/put-up/drum-usage row's `materialNumber` logically belongs to — it has **no Prisma `@relation` to `CableMaster`** (plain string FKs are deliberately not used here, per the user's instruction). `buildRelations` upserts `SourceMaterial` for every distinct `materialNumber` seen in any C2 sheet, sets `isCableMaster = true` only when the same number exists in `CableMaster.materialNumber`, and that flag — not a foreign key — is what the UI/relation views use to show "known cable" vs. "semi-finished / unknown material". |

## Review Focus

1. Numeric codes read as numbers (`10000001` → `10000001.0`, `00123` losing zeros, `76.90000000000001`): keys must be normalized to canonical strings; measures keep full precision as `Decimal` strings. Test in Task 3.
2. Dates given as ISO text (`2025-08-12`), Excel serials, or blank: normalized to ISO date or null with WARNING, never "Invalid Date". Test in Task 3.
3. Duplicate or blank header cells (two `Designation` columns, empty header with data below): columns get stable keys `Designation`, `Designation (2)`, `Column 7`, and nothing is dropped. Test in Task 4.
4. Same workbook uploaded again after rollback, and the same file uploaded twice concurrently: re-import after ROLLED_BACK is allowed; concurrent duplicates collapse to one active batch. Test in Task 8.
5. Worker killed mid-promotion (lease expiry → re-claim): the second attempt must not double-insert and the dataset must not show partial rows. Test in Task 9.

---

## File structure

**Server (new, `src/server/importCenter/`)**
- `lifecycle.ts` — status union + transition guard.
- `fileIntake.ts` — upload validation (type, size, ZIP safety), SHA-256, storage.
- `workbookReader.ts` — streaming row iterator over xlsx/csv (exceljs / line parser).
- `normalize.ts` — cell value normalization (codes, decimals, dates, booleans).
- `discovery.ts` — sheet discovery, exclusion classifier, header-row detection, column profiling.
- `fieldCatalog.ts` — the 8 C2 data types + legacy types: target fields, required flags, built-in aliases, ambiguity flags.
- `columnMatcher.ts` — mapping proposal with confidence.
- `profileRepository.ts` — Import Profiles CRUD, built-in profile seeding, profile matching.
- `stagingService.ts` — stream sheet → `ImportSourceRow` in chunks, row validation, duplicate detection, relation building.
- `validation.ts` — pure per-row validators per data type.
- `relations.ts` — relation extraction + resolution SQL.
- `batchService.ts` — batch CRUD and lifecycle actions (submit, approve, reject, queue, cancel) with audit.
- `promotion.ts` — execution into masters + dataset versions.
- `rollback.ts` — batch rollback.
- `reports.ts` — streamed CSV validation/rejected-row reports.
- `metrics.ts` — timing/memory capture.
- `jobs.ts` — job handlers `IMPORT_STAGE_SHEETS`, `IMPORT_EXECUTE_BATCH`, `IMPORT_ROLLBACK_BATCH`.
- `routes.ts` — `importCenterRouter`, mounted at `/api/import-center`.

**Server (modified)**
- `server.ts` — mount router (near the `/api/master` mount at line 112).
- `src/server/jobs/jobQueue.ts` — add `updateJobProgress`, `isCancelRequested`.
- `src/server/jobs/worker.ts` — register the three handlers.
- `src/domain/permissionCatalog.ts` — new codes.
- `src/server/masterDataRoutes.ts` + `src/server/masterDataRepository.ts` — legacy fixes (Task 12).
- `prisma/schema.prisma` + `prisma/migrations/20261213090000_import_center_staging/migration.sql`.
- `package.json` / `package-lock.json` — `exceljs`.

**Client (new, `src/components/internal/importCenter/`)**: `ImportCenterPage.tsx`, `BatchList.tsx`, `WizardStepper.tsx`, `steps/UploadStep.tsx`, `steps/StructureStep.tsx`, `steps/MappingStep.tsx`, `steps/RelationsStep.tsx`, `steps/ValidationStep.tsx`, `steps/ApprovalStep.tsx`, `steps/ExecutionStep.tsx`, `steps/ResultsStep.tsx`, `ProfilesPanel.tsx`; service `src/services/importCenterApiService.ts`.

**Client (modified)**: `src/components/internal/MasterDataHub.tsx` (Import Center tab renders `ImportCenterPage`; legacy importer moves to a "Legacy templates" sub-tab), `src/components/internal/MasterDataImport.tsx` (approval flow, Task 12).

**Docs / scripts (new)**: `docs/import-center/*.md`, `docs/import-center/canonical-mapping-review.md` (Task 8.5), `docs/import-center/report-ar.html`, `scripts/c2/makeVariantFixtures.ts`, `scripts/c2/benchmarkImport.ts`, `scripts/c2/loadTestConcurrentUsers.ts`.

---

### Task 0: Repository baseline

**Files:** none created by hand (this repo already has git history — do not `git init`).

- [ ] **Step 1:** Confirm the checkout is `https://github.com/mahmoudshahin1/eland-enterprise-platform.git` on branch `feat/enterprise-admin` (`git remote -v`, `git branch --show-current`) with a clean working tree (`git status`). Check `.gitignore` already excludes `.env`, `node_modules`, `docker/backups`, `docker/storage`, `.storage`; add `data/c2-source/*.xlsx` if missing and commit that change alone: `chore: ignore C2 source fixtures`.
- [ ] **Step 2:** Run `npm ci` then `npm test`; record pass/fail counts in `docs/import-center/test-report.md` under "Baseline" (this is the branch's existing test state, not a fresh-zero baseline). Expected: the counts become the regression floor (no previously passing test may fail later).
- [ ] **Step 3:** Copy the three C2 workbooks into `data/c2-source/` (git-ignored, so this step touches no tracked file).

### Task 1: Schema, lifecycle and permissions

**Files:**
- Modify: `prisma/schema.prisma`
- Create: `prisma/migrations/20261213090000_import_center_staging/migration.sql`
- Create: `src/server/importCenter/lifecycle.ts`
- Modify: `src/domain/permissionCatalog.ts`
- Test: `src/server/importCenter/lifecycle.test.ts`, `src/server/importCenter/schema.persistence.test.ts`

**Interfaces — Produces:**
- `type ImportLifecycleStatus = 'DRAFT'|'VALIDATED'|'AWAITING_APPROVAL'|'APPROVED'|'QUEUED'|'PROCESSING'|'COMPLETED'|'REJECTED'|'FAILED'|'CANCELLED'|'ROLLED_BACK'`
- `assertTransition(from: ImportLifecycleStatus, to: ImportLifecycleStatus): void` — throws `issue('CONFLICT', 'IMPORT_INVALID_TRANSITION', ...)`.
- `ALLOWED_TRANSITIONS: Record<ImportLifecycleStatus, ImportLifecycleStatus[]>`:
  DRAFT→[VALIDATED, CANCELLED, FAILED]; VALIDATED→[DRAFT, AWAITING_APPROVAL, CANCELLED]; AWAITING_APPROVAL→[APPROVED, REJECTED, CANCELLED]; APPROVED→[QUEUED, CANCELLED]; QUEUED→[PROCESSING, CANCELLED]; PROCESSING→[COMPLETED, FAILED]; FAILED→[QUEUED (retry, same approval), CANCELLED]; COMPLETED→[ROLLED_BACK]; REJECTED, CANCELLED, ROLLED_BACK → [] (terminal). VALIDATED→DRAFT happens when mapping is edited after validation.
- Permission codes (module `MASTER_DATA`): `IMPORT_BATCH:CREATE`, `IMPORT_BATCH:VIEW`, `IMPORT_BATCH:APPROVE`, `IMPORT_BATCH:EXECUTE`, `IMPORT_BATCH:ROLLBACK`, `IMPORT_PROFILE:MANAGE`. Role grants in `INITIAL_ROLES`: SYSTEM_ADMINISTRATOR all (automatic); TECHNICAL_OFFICE_MANAGER `VIEW`, `CREATE`, `APPROVE`; COSTING_MANAGER `VIEW`. Migration inserts the Permission rows; `ensureIdentitySeed` adds RolePermission rows.
- Prisma models (all new except `ImportBatch`, which gets nullable additive columns):
  - `ImportBatch` += `lifecycleStatus ImportLifecycleStatus?` (null ⇒ legacy batch), `profileId String?`, `stagedFingerprint String?` (sha256 of sorted file sha256s), `submittedAt/submittedById`, `rejectedAt/rejectedById/rejectionReason`, `queuedJobId String?`, `startedAt`, `completedAt`, `failureJson Json?`, `metricsJson Json?`, `countsJson Json?`, `stageLabel String?`, `progressPercent Int?`. Partial unique index `ImportBatch_active_fingerprint_key` on `stagedFingerprint` WHERE `lifecycleStatus IN ('AWAITING_APPROVAL','APPROVED','QUEUED','PROCESSING','COMPLETED')`. Add enum value `staged_workbook` to `ImportKind` (new batches use `dataType = staged_workbook`). Add enum value `REVIEW` to `RecordStatus` (D5: `ALTER TYPE "RecordStatus" ADD VALUE IF NOT EXISTS 'REVIEW'`; additive, never removes `ACTIVE`/`INACTIVE`/`SUPERSEDED`).
  - `ImportSourceFile { id, batchId→ImportBatch Cascade, storedFileId→StoredFile, fileName, sizeBytes, sha256, fingerprintJson Json (sheet names, row counts, header hashes), createdAt }` `@@index([sha256])`, `@@unique([batchId, sha256])`.
  - `ImportSourceSheet { id, fileId→ImportSourceFile Cascade, batchId, sheetName, sheetIndex Int, rowCount Int, maxColumns Int, excludedReason String?, detectedDataType String?, detectionConfidence Float?, headerRowNumber Int?, headerConfidence Float?, selectedDataType String?, action String ('IMPORT'|'RAW_ONLY'|'IGNORE'), columnsJson Json, sampleJson Json, countsJson Json?, stagedAt DateTime? }` `@@unique([fileId, sheetIndex])`, `@@index([batchId])`.
  - `ImportSourceRow { id BigInt autoincrement, batchId, sheetId→ImportSourceSheet Cascade, rowNumber Int, rawJson Json, normalizedJson Json?, primaryKey String?, status String ('VALID'|'WARNING'|'ERROR'|'SKIPPED'|'DUPLICATE'), issueCount Int @default(0), committedAt DateTime? }` `@@unique([sheetId, rowNumber])`, `@@index([batchId, status])`, `@@index([sheetId, primaryKey])`.
  - `SourceColumnMapping { id, batchId, sheetId→ImportSourceSheet Cascade, sourceColumnKey String, sourceHeader String, sourceIndex Int, targetField String?, confidence Float, matchReason String, ambiguous Boolean, status String ('PROPOSED'|'CONFIRMED'|'REJECTED'|'UNMAPPED'), confirmedById String?, confirmedAt DateTime?, valueMapJson Json? }` `@@unique([sheetId, sourceColumnKey])`.
  - `ValidationIssue { id BigInt autoincrement, batchId, sheetId, rowId BigInt?, rowNumber Int?, severity String ('ERROR'|'WARNING'|'INFO'), code String, field String?, sourceColumn String?, value String?, message String }` `@@index([batchId, severity])`, `@@index([sheetId, rowNumber])`.
  - `ImportRelation { id BigInt autoincrement, batchId, relationType String, fromType String, fromKey String, toType String, toKey String, sourceRowId BigInt?, resolved Boolean, resolvedEntityId String? }` `@@index([batchId, relationType])`, `@@index([fromType, fromKey])`, `@@index([toType, toKey])`.
  - `ImportProfile { id, code String @unique, name, dataType String, isBuiltIn Boolean, version Int, sheetNamePatternsJson Json, headerAliasesJson Json, mappingJson Json, valueMapsJson Json, requiredOverridesJson Json?, createdById, updatedById, createdAt, updatedAt, archivedAt DateTime? }`.
  - Promotion targets (each with `importBatchId String` + `sourceRowId BigInt?`, indexed `[importBatchId]`): `CablePutUp { cableMaterialNumber, putUpCode }` `@@unique([importBatchId, cableMaterialNumber, putUpCode])`, `@@index([cableMaterialNumber])`; `PutUpDrum { putUpCode, drumCode, materialCount Int?, drumClass, drumCategory, flangeDiameterMm Decimal?, usableWidthMm Decimal?, maxLoadKg Decimal? }` `@@index([drumCode])`; `CableDrumUsage { materialNumber, designation, drumCode, lcTypeName, drumClass, timesUsed Int?, totalQuantity Decimal?, lastUsed DateTime? }` `@@index([materialNumber])`, `@@index([drumCode])`; `DesignBom { id, materialNumber, sourceAltNo String?, variant String, designation, type, status, itemCount Int?, sourceCreated DateTime?, sourceChanged DateTime? }` `@@unique([importBatchId, materialNumber, variant])`, `@@index([materialNumber])`; `DesignBomItem { designBomId→DesignBom Cascade, position String, componentNo String?, componentDesignation, componentType, layerPart, elementCount Decimal?, drumSpoolCount Decimal?, materialType }` `@@index([componentNo])`; `Routing { id, materialNumber, sourceAltNo, variant String, preferred Boolean?, status, lotSize Decimal?, operationCount Int?, sourceCreated, sourceChanged }` `@@unique([importBatchId, materialNumber, variant])`, `@@index([materialNumber, variant])`; `ManufacturingBomLine { materialNumber, routingVariant String, operationNo String, machine, operationType String, item String, componentNo String?, componentDesignation, componentType, quantity Decimal?, quantityInclScrap Decimal?, scrapPercent Decimal?, forQuantity Decimal? }` `@@index([materialNumber, routingVariant])`, `@@index([componentNo])`; `MasterSourceAttribute { entityType, entityKey, importBatchId, sourceSystem, attributesJson Json }` `@@unique([entityType, entityKey, importBatchId])` (keeps every unmapped/extra column of promoted cables/drums); `ImportDatasetVersion { dataType String @id, activeBatchId String, previousBatchId String?, activatedAt, activatedById }`; `SourceCustomerGroupMapping { id, sourceSystem, sourceGroup, customerId→Customer Restrict, createdById, createdAt }` `@@unique([sourceSystem, sourceGroup, customerId])`; `SourceMaterial { materialNumber String @id, sourceAltNo String?, kind String @default("UNKNOWN"), firstSeenBatchId String, isCableMaster Boolean @default(false), createdAt, updatedAt }` (D8 — deliberately **no** `@relation` to `CableMaster`; `isCableMaster` is a plain boolean flag kept in sync by `buildRelations`, never a foreign key, so DBOM/Routing/MBOM/put-up/drum-usage rows referencing a semi-finished material such as `1000` never need a `CableMaster` row to exist).

- [ ] **Step 1: Write the failing tests**

```ts
// lifecycle.test.ts
test('happy path transitions are allowed', () => {
  const path = ['DRAFT','VALIDATED','AWAITING_APPROVAL','APPROVED','QUEUED','PROCESSING','COMPLETED','ROLLED_BACK'];
  for (let i = 1; i < path.length; i++) assert.doesNotThrow(() => assertTransition(path[i-1] as any, path[i] as any));
});
test('commit before approval is refused', () => {
  assert.throws(() => assertTransition('VALIDATED','QUEUED'), /IMPORT_INVALID_TRANSITION/);
  assert.throws(() => assertTransition('AWAITING_APPROVAL','QUEUED'), /IMPORT_INVALID_TRANSITION/);
});
test('terminal states have no exits', () => {
  for (const s of ['REJECTED','CANCELLED','ROLLED_BACK'] as const) assert.deepEqual(ALLOWED_TRANSITIONS[s], []);
});
// schema.persistence.test.ts (DB)
test('new permission rows exist', async () => {
  const codes = (await prisma.permission.findMany({ where: { module: 'MASTER_DATA' } })).map(p => `${p.module}:${p.resource}:${p.action}`);
  for (const c of ['MASTER_DATA:IMPORT_BATCH:CREATE','MASTER_DATA:IMPORT_BATCH:APPROVE','MASTER_DATA:IMPORT_BATCH:ROLLBACK','MASTER_DATA:IMPORT_PROFILE:MANAGE']) assert.ok(codes.includes(c), c);
});
test('active fingerprint is unique but allowed again after rollback', async () => { /* create two batches with same stagedFingerprint: second insert with lifecycleStatus APPROVED rejects (P2002); after first set to ROLLED_BACK the insert succeeds */ });
test('legacy ImportBatch rows keep lifecycleStatus null', async () => { assert.ok(await prisma.importBatch.count({ where: { lifecycleStatus: null } }) >= 0); });
test('RecordStatus.REVIEW exists and old values are unchanged', async () => {
  const row = await prisma.$queryRaw`SELECT unnest(enum_range(NULL::"RecordStatus"))::text AS v`;
  const values = row.map((r: any) => r.v);
  assert.deepEqual(values.sort(), ['ACTIVE', 'INACTIVE', 'REVIEW', 'SUPERSEDED'].sort());
});
test('SourceMaterial has no FK column to CableMaster', async () => {
  const cols = await prisma.$queryRaw`SELECT column_name FROM information_schema.columns WHERE table_name = 'SourceMaterial'`;
  assert.ok(!(cols as any[]).some((c) => /cableMaster/i.test(c.column_name)));
});
```

- [ ] **Step 2:** Run `node node_modules/tsx/dist/cli.mjs --test src/server/importCenter/lifecycle.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement `lifecycle.ts`; add models/enums to `schema.prisma`; write the migration SQL by hand (CREATE TABLE/INDEX, `ALTER TABLE "ImportBatch" ADD COLUMN ...`, `ALTER TYPE "ImportKind" ADD VALUE IF NOT EXISTS 'staged_workbook'`, partial unique index, permission INSERTs); run `npx prisma migrate dev --create-only` only to diff-check, then `npx prisma migrate deploy` and `npx prisma generate`. Add codes to `PERMISSION_CATALOG` and role filters.
- [ ] **Step 4:** Run both tests → PASS; `npx prisma migrate status` → "Database schema is up to date"; `npm run lint` → 0 errors.
- [ ] **Step 5:** Append test files to `scripts/registered-tests.txt`; commit `feat(import-center): staging schema, lifecycle and permissions`.

### Task 2: File intake (upload, SHA-256, ZIP safety, storage)

**Files:** Create `src/server/importCenter/fileIntake.ts`; Test `src/server/importCenter/fileIntake.test.ts`.

**Interfaces — Consumes:** `writeStoredFile`-style storage root (`STORAGE_ROOT`, default `.storage/`). **Produces:**
- `IMPORT_CENTER_LIMITS = { maxBytes, maxUncompressedBytes, maxZipEntries: 10_000, maxExpansionRatio: 100 }` (env-overridable, see Global Constraints).
- `inspectUpload(filePath: string, fileName: string): Promise<{ kind: 'xlsx'|'csv'; sha256: string; sizeBytes: number; uncompressedBytes: number; zipEntries: number }>` — throws `issue('VALIDATION', 'UNSUPPORTED_FILE_TYPE' | 'FILE_TOO_LARGE' | 'ZIP_LIMIT_EXCEEDED' | 'ZIP_RATIO_EXCEEDED' | 'CORRUPT_WORKBOOK')`. Type decided by magic bytes + central directory (`xl/workbook.xml` present), not by extension alone; `.xls` (OLE `D0 CF 11 E0`) rejected.
- `receiveUpload(req: Request, fileName: string): Promise<{ tempPath: string }>` — streams the raw body to a temp file with a byte counter that aborts at `maxBytes` (backpressure via `pipeline`).
- `persistSourceFile(tempPath, inspected, actor): Promise<{ storedFileId: string; storageKey: string }>` — moves into storage, creates `StoredFile` (no 10 MB cap on this path).

- [ ] **Step 1: Failing tests:** `accepts real C2 xlsx and returns its sha256` (sha equals `crypto.createHash('sha256')` of the file); `rejects .xls OLE file with UNSUPPORTED_FILE_TYPE` (8-byte OLE header buffer); `rejects zip whose entries expand beyond ratio` (build a 1 MB zero-filled entry with `zlib` deflate → ratio > 100 → `ZIP_RATIO_EXCEEDED`); `rejects files above maxBytes while streaming` (set `IMPORT_CENTER_MAX_BYTES=1024`, 2 KB body → `FILE_TOO_LARGE`, temp file removed); `MBOM file passes limits` (`uncompressedBytes` ≈ 296,312,708, ratio < 100).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (reuse central-directory parsing from `src/services/importFileSecurity.ts` by extracting its pure helpers rather than duplicating). **Step 4:** Run → PASS; also run `src/services/importFileSecurity.test.ts` → still PASS. **Step 5:** Register tests; commit `feat(import-center): safe file intake`.

### Task 3: Streaming reader and value normalization

**Files:** Create `src/server/importCenter/workbookReader.ts`, `src/server/importCenter/normalize.ts`; add `exceljs` to `package.json`; Tests `workbookReader.test.ts`, `normalize.test.ts`.

**Interfaces — Produces:**
- `type CellValue = string | number | boolean | Date | null`
- `listSheets(file: { path: string; kind: 'xlsx'|'csv' }): Promise<{ name: string; index: number; hidden: boolean }[]>`
- `readRows(file, sheetIndex: number, opts?: { fromRow?: number; limit?: number; signal?: AbortSignal }): AsyncIterable<{ rowNumber: number; cells: CellValue[] }>` — exceljs `stream.xlsx.WorkbookReader` with `sharedStrings: 'cache'`, `worksheets: 'emit'`, `hyperlinks/styles: 'ignore'`; skips other sheets without materializing them; empty rows are skipped but row numbers stay original. CSV: RFC-4180 line parser, UTF-8 with BOM strip.
- `normalizeCode(v: CellValue): string | null` — trims; integer numbers → digits without `.0`; strings kept as-is (leading zeros preserved).
- `normalizeDecimal(v: CellValue): string | null` — returns a canonical decimal string; `76.90000000000001` → `"76.9"` by rounding to 10 significant decimals then trimming zeros; text with comma decimal accepted only if the profile says so.
- `normalizeDate(v: CellValue): { value: string | null; issue?: 'INVALID_DATE' }` — ISO `YYYY-MM-DD` text, `Date`, or Excel serial (1900 system) → ISO date.
- `normalizeBoolean(v, truthy: string[] = ['yes','y','true','1','x']): boolean | null`.

- [ ] **Step 1: Failing tests:** `lists 7 sheets of file 1 in order` (`['Read Me','Cables','Drums','Put-up to Drums','Drums Used per Cable','Customer Groups','All Materials']`); `reads first Cables data row` (row 2: `normalizeCode(cells[0]) === '10000001'`, `String(cells[2]).startsWith('Al / XLPE / PVC 12/20 kV')`); `counts MBOM rows by streaming under 300 MB RSS growth` (count === 425,746 data rows + 1 header; `process.memoryUsage().rss` growth < 300 MB; mark `{ timeout: 600_000 }`); `normalizeCode(10000001) === '10000001'`, `normalizeCode('00123') === '00123'`; `normalizeDecimal(76.90000000000001) === '76.9'`; `normalizeDate('2025-08-12').value === '2025-08-12'`; `normalizeDate(45000).value === '2023-03-15'`; `normalizeDate('n/a').issue === 'INVALID_DATE'`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** `npm install exceljs@^4.4.0`; implement. **Step 4:** Run → PASS. **Step 5:** Register; commit `feat(import-center): streaming workbook reader and normalizers`.

### Task 4: Discovery — sheet exclusion, header detection, column profiles

**Files:** Create `src/server/importCenter/discovery.ts`; Test `discovery.test.ts`; Create `scripts/c2/makeVariantFixtures.ts` (generates variant workbooks from the real files into `data/c2-source/variants/` — renamed sheets, renamed/reordered/extra columns, header on row 4 with a title block — copying real rows only).

**Interfaces — Produces:**
- `type SheetDiscovery = { sheetIndex: number; sheetName: string; rowCount: number /* non-empty rows incl. header */; dataRowCount: number /* non-empty rows below the detected header */; maxColumns: number; excludedReason: 'README'|'INSTRUCTIONS'|'METADATA'|'NOTES'|'EMPTY'|null; header: { rowNumber: number; confidence: number; alternatives: { rowNumber: number; confidence: number }[] } | null; columns: ColumnProfile[]; sample: { rowNumber: number; cells: CellValue[] }[] }`
- `type ColumnProfile = { key: string; header: string; index: number; nonEmpty: number; distinctSample: number; inferredType: 'code'|'text'|'decimal'|'integer'|'date'|'boolean'|'empty'; samples: string[] }` — `key` is the header text, de-duplicated as `Header (2)`; blank header ⇒ `Column N` (1-based letter index kept in `index`).
- `discoverWorkbook(file, opts?: { sampleRows?: number /*default 50*/ }): Promise<{ sheets: SheetDiscovery[]; fingerprint: { sheetNames: string[]; headerHashes: Record<string,string> } }>` — reads the first 200 rows of each sheet for detection and counts all rows by streaming.
- `detectHeaderRow(rows: { rowNumber: number; cells: CellValue[] }[]): SheetDiscovery['header']` — score per candidate row (first 30): share of non-empty text cells, uniqueness, ratio of text-to-numeric vs. the 10 rows below, alias hits from `fieldCatalog`; confidence ∈ [0,1]; `< 0.6` ⇒ UI requires manual selection.
- `classifyExclusion(name: string, rows): SheetDiscovery['excludedReason']` — name patterns `/^(read ?me|readme|instructions?|metadata|notes?|about|info|cover)$/i` (also Arabic `اقرأني|تعليمات|ملاحظات`) OR content shape (≤ 2 used columns and ≥ 60 % of cells are prose > 25 chars) OR no non-empty cells.

- [ ] **Step 1: Failing tests:** `excludes Read Me in all three files` (excludedReason `'README'`); `does not exclude data sheets` (Cables, Drums, DBOM Items, `MBOM (Preferred Routing)` → null); `detects header row 1 on real sheets with confidence >= 0.8`; `detects header on row 4 in variant with title block` (confidence ≥ 0.6, alternatives include 1); `renamed sheet 'Kabel Liste' still discovered with same columns`; `duplicate header names get stable keys` (variant with two `Designation` → keys `Designation`, `Designation (2)`); `blank header column kept as Column N with samples`; `MBOM discovery returns dataRowCount 425746 and only 50 sample rows`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement; run `npx tsx scripts/c2/makeVariantFixtures.ts` to create variants. **Step 4:** Run → PASS. **Step 5:** Register; commit `feat(import-center): workbook discovery and header detection`.

### Task 5: Field catalog, mapping proposal and Import Profiles

**Files:** Create `fieldCatalog.ts`, `columnMatcher.ts`, `profileRepository.ts`; Tests `columnMatcher.test.ts`, `profileRepository.persistence.test.ts`.

**Interfaces — Produces:**
- `type TargetField = { key: string; label: string; valueType: 'code'|'text'|'decimal'|'integer'|'date'|'boolean'; requiredFor: ('stage'|'create'|'update')[]; aliases: string[]; ambiguousAliases?: string[]; primaryKeyPart?: boolean }`
- `type ImportDataType = 'c2_cable'|'c2_drum'|'c2_putup_drum'|'c2_drum_usage'|'c2_dbom'|'c2_dbom_item'|'c2_routing'|'c2_mbom'|'raw_only'`
- `FIELD_CATALOG: Record<ImportDataType, { label: string; target: string; fields: TargetField[]; primaryKey: string[] }>` — fields per spec §3. Pinned aliases (normalized compare = lowercase, strip non-alphanumerics): `c2_cable.materialNumber ← ['Material No.','Material Number','Cable Material Number','MaterialNo','Mat No']` (primary key); `c2_cable.description ← ['Designation','Description','Cable Desc']`; `c2_cable.sourceAltNo ← ['C2 No.']` (**not** `customerCode`); `c2_cable.customerCode` has `aliases: []` (D1); `c2_cable.diameter ← ['Outer Diameter mm','Cable Diameter','Diameter']`; `c2_cable.weight ← ['Weight kg/km','Total Cable Weight','Weight']`; `c2_cable.customerGroup ← ['Customer Group']`; `c2_cable.putUp ← ['Put-up','Putup']`; `c2_drum.drumCode ← ['Drum No.','Drum Code','Drum']`; `c2_drum.flange ← ['Flange Diameter mm','Flange']`; `c2_drum.barrel` **has `aliases: []`, no entry at all for `Core Diameter mm`** (D2: never auto-propose Core Diameter → Barrel, not even as ambiguous — the admin must pick it explicitly in the Mapping step, where it still appears as an available, unselected column); `c2_drum.outerWidth` and `c2_drum.innerWidth` likewise both have `aliases: []` (D2: never auto-propose `Total Width mm` for either); `c2_drum.usableWidth ← ['Usable Width mm']` (this one alias is unambiguous and not touched by D2); `c2_drum.maxWeight` has `aliases: []` (D2: never auto-propose `Max Load kg`); `c2_drum.capacity` no aliases (D2, no C2 source column exists for it at all); `c2_drum.emptyDrumNetWeightKg ← ['Drum Weight kg']`; `c2_dbom.materialNumber ← ['DBOM / Material No.','Material No.']`; `c2_dbom_item.componentNo ← ['Component No.']` (never `rawMaterialCode`); `c2_mbom.routingVariant ← ['Routing Variant','Variant']`, `operationNo ← ['Op. No.','Operation No.']`, `scrapPercent ← ['Scrap %','Scrap']`.
- `proposeMapping(dataType: ImportDataType, columns: ColumnProfile[], profile?: ImportProfileDTO): ProposedColumn[]` where `ProposedColumn = { sourceColumnKey: string; sourceHeader: string; targetField: string | null; confidence: number; matchReason: 'PROFILE'|'EXACT_ALIAS'|'NORMALIZED_ALIAS'|'FUZZY'|'TYPE_ONLY'|'NONE'; ambiguous: boolean; candidates: { field: string; confidence: number }[] }`. Profile match 1.0; exact alias 0.95; normalized alias 0.9; fuzzy (token Jaccard ≥ 0.6) 0.5–0.75 and always `ambiguous`; any `ambiguousAliases` hit ⇒ `ambiguous: true` regardless of score; two columns competing for one field ⇒ both ambiguous; unmatched columns ⇒ `targetField: null` (kept raw).
- `suggestDataType(sheet: SheetDiscovery): { dataType: ImportDataType; confidence: number }[]` — share of primary-key + required aliases matched.
- `type ImportProfileDTO = { id: string; code: string; name: string; dataType: ImportDataType; isBuiltIn: boolean; version: number; sheetNamePatterns: string[]; headerAliases: Record<string /*target field*/, string[]>; mapping: Record<string /*source header*/, string /*target field*/>; valueMaps: Record<string /*target field*/, Record<string, string>>; archivedAt: string | null }`
- `profileRepository`: `listProfiles(dataType?)`, `getProfile(id)`, `saveProfile(actor, input: { code?, name, dataType, sheetNamePatterns: string[], headerAliases: Record<string,string[]>, mapping: Record<string /*source header*/, string /*target field*/>, valueMaps: Record<string, Record<string,string>> }): Promise<ImportProfileDTO>` (bumps `version`, audits `IMPORT_PROFILE_SAVE`), `archiveProfile`, `ensureBuiltInProfiles()` (creates `C2_CABLE`, `C2_DRUM`, `C2_PUTUP_DRUM`, `C2_DRUM_USAGE`, `C2_DBOM`, `C2_DBOM_ITEM`, `C2_ROUTING`, `C2_MBOM` from `FIELD_CATALOG` if missing; never overwrites admin edits), `matchProfile(sheet: SheetDiscovery): { profileId: string; score: number } | null` (sheet-name pattern + header overlap ≥ 0.7).

- [ ] **Step 1: Failing tests:** `Cables sheet maps Material No. to materialNumber at 0.95`; `C2 No. never maps to customerCode` (proposal for header `C2 No.` has `targetField === 'sourceAltNo'` and no candidate `customerCode`); `Core Diameter mm proposes no target field at all for a drum sheet (D2: not even ambiguous)`; `Total Width mm proposes no target field for either outerWidth or innerWidth (D2)`; `Max Load kg proposes no target field for maxWeight (D2)`; `Core Diameter mm is still selectable manually as the source for barrel when an admin maps it explicitly`; `Component No. never proposes rawMaterialCode`; `unknown column 'Extra Note' stays unmapped (targetField null)`; `reordered columns give identical mapping` (variant fixture); `renamed column 'Mat. Number' maps by fuzzy with ambiguous=true`; DB: `saved profile is reused for renamed sheet` (save profile mapping `'Werkstoff'→'materialNumber'`, then `proposeMapping` on a sheet with header `Werkstoff` yields `matchReason 'PROFILE'`, confidence 1); `ensureBuiltInProfiles is idempotent and keeps admin edits` (edit name, rerun, name unchanged, version unchanged).
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS. **Step 5:** Register; commit `feat(import-center): field catalog, mapping proposals, import profiles`.

### Task 6: Staging job — rows, validation, duplicates, relations

**Files:** Create `stagingService.ts`, `validation.ts`, `relations.ts`, `metrics.ts`; Modify `src/server/jobs/jobQueue.ts`; Tests `validation.test.ts`, `staging.persistence.test.ts`, `jobQueue.progress.test.ts`.

**Interfaces — Consumes:** `readRows`, normalizers, `FIELD_CATALOG`, `SourceColumnMapping` rows. **Produces:**
- `jobQueue.updateJobProgress(id: string, workerId: string, progress: { stage: string; percent: number; processed: number; total: number }): Promise<void>` (only when `leaseOwner = workerId`; also extends lease) and `isCancelRequested(id: string): Promise<boolean>`.
- `validateRow(dataType: ImportDataType, normalized: Record<string, unknown>, ctx: { mode: 'stage' }): RowIssue[]` with `RowIssue = { severity: 'ERROR'|'WARNING'|'INFO'; code: string; field?: string; message: string; value?: string }`. Codes: `MISSING_REQUIRED`, `INVALID_NUMBER`, `INVALID_DATE`, `NEGATIVE_VALUE`, `UNMAPPED_STATUS_VALUE`, `VALUE_TOO_LONG` (> 500 chars), `BLOCKED_IN_SOURCE` (WARNING when Blocked is set), `STATUS_REQUIRES_REVIEW` (WARNING — D5: source `Status` is anything other than `'Valid'` with `Blocked` empty, so the row's mapped `status` normalizes to `RecordStatus.REVIEW`, never a silent `ACTIVE`), `COMPONENT_NOT_IN_RAW_MATERIAL_MASTER` (INFO — D4: `componentNo` on a `c2_dbom_item`/`c2_mbom` row has no exact match in `RawMaterial.code`; set by `buildRelations`, not `validateRow`, but surfaced the same way in Preview and the validation report).
- `mapRecordStatus(sourceStatus: string | null, blocked: unknown): { status: 'ACTIVE'|'INACTIVE'|'REVIEW'; issue?: RowIssue }` (D5, called from `validateRow` for `c2_cable`/`c2_drum` whenever `status` is a mapped target field) — `normalizeBoolean(blocked)` truthy ⇒ `{ status: 'INACTIVE' }`; else `String(sourceStatus).trim().toLowerCase() === 'valid'` ⇒ `{ status: 'ACTIVE' }`; else ⇒ `{ status: 'REVIEW', issue: { severity:'WARNING', code:'STATUS_REQUIRES_REVIEW', field:'status', value: String(sourceStatus) } }`. This function is the only place a row's `RecordStatus` is decided; nothing else in the pipeline writes `ACTIVE` by default.
- `stageSheet(batchId: string, sheetId: string, ctx: { jobId: string; workerId: string; chunkSize?: number /*2000*/ }): Promise<SheetCounts>` where `SheetCounts = { source: number; valid: number; warning: number; error: number; duplicate: number; skipped: number }` — streams rows, builds `rawJson` keyed by `sourceColumnKey` (all columns, mapped or not), `normalizedJson` keyed by target field, inserts `ImportSourceRow` + `ValidationIssue` with `createMany` per chunk; checks `isCancelRequested` and reports progress per chunk; per-chunk statement timeout 60 s (`SET LOCAL statement_timeout`); re-running on the same sheet first deletes that sheet's staged rows (idempotent restage).
- `markDuplicates(batchId, sheetId, primaryKey: string[]): Promise<number>` — SQL over `primaryKey` column; all but the first occurrence → status `DUPLICATE` + ERROR `DUPLICATE_KEY` (Cables key `materialNumber`; Drums `drumCode`; DBOM `materialNumber+variant`; Routing `materialNumber+variant`; MBOM no key ⇒ no duplicates; DBOM item `materialNumber+variant+position`).
- `buildRelations(batchId: string): Promise<Record<string, { total: number; resolved: number }>>` — relation types `CABLE_PUTUP`, `PUTUP_DRUM`, `CABLE_DRUM_USAGE`, `MATERIAL_DBOM`, `DBOM_ITEM_COMPONENT`, `MATERIAL_ROUTING`, `ROUTING_MBOM`, `MBOM_COMPONENT`, `COMPONENT_RAW_MATERIAL` (exact match only, D4); `resolved` checks targets in the same batch first, then in masters (`CableMaster.materialNumber`, `DrumMaster.drumCode`, `RawMaterial.code`).
- `metrics.ts`: `startPhase(name): () => { name; ms; rows?; rowsPerSecond?; rssMb; heapMb }` stored into `ImportBatch.metricsJson.phases[]`.
- Job handler `IMPORT_STAGE_SHEETS` payload `{ batchId: string }`: stages every sheet with `action != 'IGNORE'`, then duplicates, relations, counts, sets `lifecycleStatus` VALIDATED (or keeps DRAFT with `failureJson` on error), progress stages `READING` → `VALIDATING` → `RELATIONS` → `DONE`.

- [ ] **Step 1: Failing tests:** unit — `missing materialNumber is ERROR MISSING_REQUIRED`; `weight 'abc' is ERROR INVALID_NUMBER`; `Blocked=Yes gives WARNING BLOCKED_IN_SOURCE`; `mapRecordStatus('Valid', '') === {status:'ACTIVE'}`; `mapRecordStatus('Valid', 'Yes') === {status:'INACTIVE'}` (D5: Blocked wins over Valid); `mapRecordStatus('Defined', '') returns REVIEW with STATUS_REQUIRES_REVIEW issue, never ACTIVE`; `mapRecordStatus(null, null) returns REVIEW`. DB (real files, confirmed built-in mapping) — `stages Cables: source 14531` with `valid + warning + error + duplicate === 14531`; `DBOM Items componentNo not in RawMaster.code (e.g. 'AR01' when RawMaterial is empty in this stack) gets ValidationIssue COMPONENT_NOT_IN_RAW_MATERIAL_MASTER`; `DBOM Items componentNo seeded to match an existing RawMaterial.code resolves COMPONENT_RAW_MATERIAL with no issue`; `stages Drums: source 1639`; `Put-up to Drums: 1615 rows and PUTUP_DRUM relations resolved to Drums of same batch`; `Drums Used per Cable: 17979 rows`; `DBOM 21184, DBOM Items 164156, Routings 16931`; `rawJson keeps unmapped column values` (row 2 of Cables has `rawJson['Designation 2']` starting `(N)A2XSY`); `injected duplicate material number marked DUPLICATE` (variant fixture with a repeated real row); `injected duplicate drum code marked DUPLICATE`; `missing required in variant (blanked Material No. cell) gives ERROR`; `cancellation mid-sheet stops and leaves batch DRAFT with stage CANCELLED`; jobQueue unit — `updateJobProgress ignored for foreign worker`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS (record real counts in test-report). **Step 5:** Register; commit `feat(import-center): staging job with validation, duplicates and relations`.

### Task 7: Import Center API (structure, mapping, preview, reports)

**Files:** Create `routes.ts`, `batchService.ts`, `reports.ts`; Modify `server.ts`; Test `routes.http.test.ts` (pattern: own `express()` app + `signTestToken`, as in `src/server/increment13.bomScrap.test.ts`).

**Interfaces — Produces (all under `/api/import-center`, JSON unless noted; permission in brackets):**
- `POST /batches` [CREATE] body `{ name?: string }` → `{ batch }` (DRAFT).
- `PUT /batches/:id/files?name=<fileName>` [CREATE] raw body (`Content-Type: application/octet-stream`, `express.raw` not used — streamed by `receiveUpload`) → `{ file, discovery }`; same `sha256` already in this batch → 409 `FILE_ALREADY_IN_BATCH`.
- `GET /batches` [VIEW] `?status&page&pageSize(≤100)` → `{ batches, total }`; `GET /batches/:id` [VIEW] → `{ batch, files, sheets, counts, job }`.
- `PATCH /batches/:id/sheets/:sheetId` [CREATE] `{ action?: 'IMPORT'|'RAW_ONLY'|'IGNORE'; selectedDataType?: ImportDataType; headerRowNumber?: number; profileId?: string }` → `{ sheet, columns, proposals }`; changing header row re-profiles columns from the stored file; allowed only in DRAFT/VALIDATED (VALIDATED → DRAFT).
- `PUT /batches/:id/sheets/:sheetId/mapping` [CREATE] `{ columns: { sourceColumnKey: string; targetField: string | null; confirm: boolean; valueMap?: Record<string,string> }[] }` → `{ mapping, unresolved: { ambiguous: string[]; missingRequired: string[] } }`. Server-side checks: target field exists in `FIELD_CATALOG[dataType]`; one source per target; ambiguous proposals require `confirm: true`; returns 422 `MAPPING_INVALID` with details otherwise.
- `POST /batches/:id/sheets/:sheetId/save-profile` [IMPORT_PROFILE:MANAGE] `{ name, code? }` → `{ profile }`.
- `GET /profiles`, `GET /profiles/:id`, `PUT /profiles/:id`, `DELETE /profiles/:id` (archive) [VIEW / IMPORT_PROFILE:MANAGE].
- `POST /batches/:id/validate` [CREATE] → 202 `{ jobId }` (enqueues `IMPORT_STAGE_SHEETS`, idempotency key `stage:<batchId>:<mappingVersion>`); refused 409 `MAPPING_INCOMPLETE` while any IMPORT sheet has unconfirmed ambiguous or missing `stage`-required fields.
- `GET /batches/:id/preview?sheetId&status&page&pageSize(≤200)` [VIEW] → `{ rows: { rowNumber, status, normalized, raw, issues }[], total }` (server-paged sample, never the full sheet).
- `GET /batches/:id/relations` [VIEW] → per-type `{ total, resolved, unresolvedSample: [...20] }`.
- `GET /batches/:id/report.csv?kind=validation|rejected` [VIEW] → streamed CSV (`Content-Disposition: attachment`) with columns `sheet,rowNumber,severity,code,field,sourceColumn,value,message` (validation) or `sheet,rowNumber,<all raw columns…>,issues` (rejected = ERROR/DUPLICATE rows); written with a DB cursor in pages of 5,000.
- `GET /capabilities` [any internal] → `{ canCreate, canView, canApprove, canExecute, canRollback, canManageProfiles }` from the actor's codes (the UI uses this instead of legacy flags).
- Mount: `app.use('/api/import-center', importCenterRouter)` in `server.ts` next to the `/api/master` mount. Body JSON limit for this router stays default (100 kb); uploads bypass JSON parsing.

- [ ] **Step 1: Failing tests:** `upload real file 1 returns 7 sheets with Read Me excluded`; `manual sheet selection: PATCH 'All Materials' to action IMPORT + c2_cable returns proposals with Material No. → materialNumber`; `manual header row: PATCH headerRowNumber 4 on the title-block variant re-profiles columns from row 4`; `customer token gets 403 on every route`; `actor without CREATE cannot upload (403)`; `mapping with unknown target field → 422 MAPPING_INVALID`; `ambiguous drum mapping without confirm → 422`; `validate refused while mapping incomplete → 409 MAPPING_INCOMPLETE`; `preview pageSize 5000 is capped to 200`; `rejected report CSV has header row and only ERROR/DUPLICATE rows`; `response time: GET /batches/:id under 300 ms and preview page under 500 ms on the staged MBOM batch` (measured with `performance.now()`, numbers written to test-report).
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS. **Step 5:** Register; commit `feat(import-center): REST API for structure, mapping, preview and reports`.

### Task 8: Approval workflow and idempotency

**Files:** Modify `batchService.ts`, `routes.ts`; Test `approval.persistence.test.ts`.

**Interfaces — Produces:**
- `POST /batches/:id/submit` [CREATE] → AWAITING_APPROVAL; requires VALIDATED, `counts.source > 0`; sets `stagedFingerprint`; 409 `DUPLICATE_ACTIVE_IMPORT` (with the other batch number) when the partial unique index fires.
- `POST /batches/:id/approve` [APPROVE] `{ reason?: string }` → APPROVED; **always** refuses (no role exception, D6) when `approver.id === batch.submittedById` (403 `APPROVER_MUST_DIFFER`). Rows with ERROR are allowed at approval but shown as "will be skipped"; approval stores `approvedById/approvedBy/approvedAt/approvalReason` (existing columns) and is written to `AuditEvent` in the same transaction.
- `POST /batches/:id/reject` [APPROVE] `{ reason: string (required) }` → REJECTED.
- `POST /batches/:id/execute` [EXECUTE] body `{ approvedBatchNumber: string; workbookSha256: string }` → 202 `{ jobId }`; checks in order: batch exists and `batchNumber === approvedBatchNumber` else 409 `IMPORT_APPROVAL_REQUIRED`; status APPROVED (or FAILED retry) else 409 `IMPORT_INVALID_TRANSITION`; `workbookSha256 === stagedFingerprint` else 409 `IMPORT_FINGERPRINT_MISMATCH`; enqueues `IMPORT_EXECUTE_BATCH` with idempotency key `execute:<batchId>:<stagedFingerprint>:<attemptNo>`; sets QUEUED + `queuedJobId`.
- `POST /batches/:id/cancel` [CREATE] → CANCELLED from DRAFT/VALIDATED/AWAITING_APPROVAL/APPROVED/QUEUED (also `requestJobCancellation` on a queued job).
- Every action writes `AuditEvent { entity: 'ImportBatch', entityId: batchNumber, action: 'IMPORT_<ACTION>', newValue: { lifecycleStatus, counts, fingerprint } }` inside the same transaction (`appendServerAuditTx`).

- [ ] **Step 1: Failing tests:** `execute without approval → 409 IMPORT_APPROVAL_REQUIRED`; `execute with other batch number → 409`; `execute with wrong sha → 409 IMPORT_FINGERPRINT_MISMATCH`; `same file submitted in second batch → 409 DUPLICATE_ACTIVE_IMPORT`; `same file accepted again after first batch ROLLED_BACK`; `two concurrent submits of the same fingerprint → exactly one AWAITING_APPROVAL` (`Promise.allSettled`); `approver equal to submitter → 403 APPROVER_MUST_DIFFER`; `reject requires reason`; `each transition leaves one AuditEvent with action IMPORT_<ACTION>`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS. **Step 5:** Register; commit `feat(import-center): approval lifecycle with fingerprint and idempotency checks`.

### Task 8.5: STOP — canonical mapping and migration-impact review (mandatory checkpoint, main agent only, no subagent)

**This task has no code deliverable. Its only output is a review document, and execution of Task 9 onward must not start until the user has responded to it.** Tasks 1–8 (schema, discovery, field catalog, staging, API, approval) are all built and tested by this point, against the real three C2 files with the built-in mappings from D1–D8 above; Task 9 is where staged data first gets written into `CableMaster`/`DrumMaster` and the C2 structure tables for real. This is the last point where a mapping mistake is still cheap to fix.

**Files:** Create `docs/import-center/canonical-mapping-review.md`.

- [ ] **Step 1:** Run the full pipeline (Tasks 1–8) against the three real C2 files end to end, up through `AWAITING_APPROVAL`/`APPROVED`, but do **not** call `/execute`. Capture the real counts from `GET /batches/:id` and `/preview`: per sheet, `source/valid/warning/error/duplicate/skipped`, and per relation type `total/resolved`.
- [ ] **Step 2:** Write `canonical-mapping-review.md` with, for each of the 8 C2 data types: the final confirmed column mapping table (source header → target field, who/what confirmed it — built-in alias vs. manual), the counts from Step 1, the full list of `CREATE_REQUIRES_FIELD` rows (grouped by missing field, with counts — this is where D1's "432 cables keyed, how many new ones are stuck" and D2's "103 drums, how many new ones are stuck on `capacity`" become concrete numbers instead of a plan description), the `STATUS_REQUIRES_REVIEW` count (D5), the `COMPONENT_NOT_IN_RAW_MATERIAL_MASTER` count (D4), and the planned migration's full `CREATE TABLE`/`ALTER TABLE` list from Task 1 (so the user reviews the actual SQL that is about to run against the shared schema, not a description of it) plus every new Permission/RolePermission row.
- [ ] **Step 3:** Present this document to the user (summarize it in the chat reply, link the file) and stop — do not proceed to Task 9, do not execute any batch against real data, until the user replies. If the user asks for a mapping change, it is applied in Task 5/6 (re-run their tests) and this task's Step 1–2 are repeated before Task 9 resumes.
- [ ] **Step 4:** On the user's go-ahead, record their reply verbatim (quoted) at the top of `canonical-mapping-review.md` under a "User sign-off" heading with a timestamp, then commit `docs(import-center): canonical mapping and migration-impact review (user sign-off)`.

### Task 9: Execution job (promotion) and rollback

**Files:** Create `promotion.ts`, `rollback.ts`, `jobs.ts`; Modify `src/server/jobs/worker.ts`; Tests `promotion.persistence.test.ts`, `rollback.persistence.test.ts`, `worker.import.persistence.test.ts`.

**Interfaces — Consumes:** staged rows, confirmed mappings, `ImportRecordLink` (existing), `createImportRecordLink` pattern from `masterDataRepository.ts:1621`. **Produces:**
- `executeBatch(batchId: string, ctx: { jobId: string; workerId: string }): Promise<{ committed: Record<ImportDataType, number>; skipped: number; failed: number }>`:
  1. `PROCESSING`, stage `PROMOTING_MASTERS`: for `c2_cable` / `c2_drum` sheets, one interactive transaction (timeout 900 s) in chunks of 1,000: existing key ⇒ UPDATE only confirmed mapped non-null fields, write `ImportRecordLink { operation: 'UPDATE', beforeJson }`; new key ⇒ CREATE only if every `requiredFor:'create'` field is present (else row SKIPPED with ERROR `CREATE_REQUIRES_FIELD`, D1/D2); unmapped/extra columns ⇒ `MasterSourceAttribute`; `sourceBatch = batchNumber`.
  2. stage `WRITING_DATASETS`: for each other data type, insert rows tagged with `importBatchId` (chunks of 5,000, `createMany`), outside a single transaction; they stay invisible because readers resolve rows via `ImportDatasetVersion.activeBatchId`.
  3. stage `ACTIVATING`: one transaction sets `ImportDatasetVersion` (`previousBatchId` = old active) for each data type, marks rows `committedAt`, sets COMPLETED, writes counts/metrics/audit.
  4. On any error: delete rows of this batch from dataset tables (compensation, chunked), master transaction already rolled back, status FAILED with `failureJson`; a retry (new attempt) starts by the same compensation, so re-claim after lease expiry never double-inserts.
- `getActiveDatasetRows` helper for readers: `activeBatchIdFor(dataType): Promise<string | null>`.
- `rollbackBatch(batchId: string, actor): Promise<{ restored: number; conflicts: { entityType; entityKey; reason }[] }>` — requires COMPLETED; masters via `ImportRecordLink` (same conflict rule as `rollbackImportBatch`: current row hash ≠ `afterSha256` ⇒ conflict, no overwrite); datasets: point `activeBatchId` back to `previousBatchId` (rows of the rolled-back batch stay for audit); ROLLED_BACK; audit `IMPORT_ROLLBACK`. Endpoint `POST /batches/:id/rollback` [ROLLBACK] → 202 `{ jobId }` (job `IMPORT_ROLLBACK_BATCH`).
- Worker registers `IMPORT_STAGE_SHEETS`, `IMPORT_EXECUTE_BATCH`, `IMPORT_ROLLBACK_BATCH` in the handler `Map` and calls `heartbeat` + `updateJobProgress` per chunk.

- [ ] **Step 1: Failing tests:** `executes approved file 2 batch: DesignBom 21184, DesignBomItem 164156, Routing 16931 visible after COMPLETED`; `rows invisible while PROCESSING` (pause handler after WRITING_DATASETS via test hook, `activeBatchIdFor('c2_dbom')` still previous); `C2 cable not in CableMaster is SKIPPED with CREATE_REQUIRES_FIELD and CableMaster count unchanged`; `existing cable 10009487 updates only confirmed mapped fields and keeps a before-image link`; `drum create without capacity mapping is skipped`; `forced failure in ACTIVATING leaves no rows of the batch and status FAILED`; `lease expiry re-claim does not duplicate rows` (simulate: run handler until WRITING_DATASETS, expire lease, run again → row counts equal single run); `rollback restores master before-images and re-points datasets`; `rollback conflict when cable changed after import is reported, not overwritten`; `worker processes queued IMPORT_EXECUTE_BATCH end to end via claimNextJob`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS. **Step 5:** Register; commit `feat(import-center): durable execution, dataset versions and batch rollback`.

### Task 10: Large-file performance and concurrent-user load (main agent only, no subagent — real numbers, never estimated)

**Files:** Create `scripts/c2/benchmarkImport.ts`, `scripts/c2/loadTestConcurrentUsers.ts`; Test `largeFile.persistence.test.ts` (opt-in with `RUN_LARGE_IMPORT_TESTS=1`, registered but skipped by default with an explicit skip message).

**Interfaces — Consumes:** Tasks 2–9 (needs the real stack: Postgres + the `worker` process actually running, not mocked). **Produces:** `docs/import-center/performance-report.md` filled only from real runs — `{ file, rows, readMs, validateMs, commitMs, rowsPerSecond, peakRssMb, errorRate }` from `benchmarkImport.ts`, plus a concurrency section from `loadTestConcurrentUsers.ts`.

- [ ] **Step 1: Failing test:** `MBOM end-to-end: 425746 rows staged and committed, peak RSS < 700 MB, no single DB statement > 60 s, progress reported at least every 10 s, error rate recorded` (timeout 3,600,000 ms).
- [ ] **Step 2:** Run with `RUN_LARGE_IMPORT_TESTS=1` → FAIL/slow; tune `chunkSize` (2,000 → 5,000) and `createMany` batch size; confirm `pg` pool max is high enough for the worker plus concurrent API readers (see Step 4). **Step 3:** Run `npx tsx scripts/c2/benchmarkImport.ts data/c2-source/Energya_C2_Data_3_MBOM.xlsx` and paste real numbers into the performance report. **Step 4:** Test → PASS. **Step 5:** Commit `perf(import-center): large MBOM benchmark and tuning`.

**Concurrent-user load test (user-mandated; runs against the real local stack — `docker compose -f docker-compose.standalone.yml up -d`, `npm run worker` — never against mocks):**

- [ ] **Step 6: Write `scripts/c2/loadTestConcurrentUsers.ts`.** It: (a) signs N distinct internal actor tokens (`signTestToken`) spread across roles that hold `MASTER_DATA:IMPORT_BATCH:VIEW`, so the load represents real authenticated users, not one token hammered N times; (b) kicks off the MBOM execution batch from Task 9 (`POST /batches/:id/execute` once, already approved) so a real large import is running in the worker for the whole test duration; (c) while that batch is PROCESSING, drives N concurrent virtual users in a closed loop for a fixed duration (default 120 s) each repeatedly calling a realistic read mix against the running app: `GET /batches` (40%), `GET /batches/:id` (30%), `GET /batches/:id/preview?...` (20%), `GET /api/import-center/capabilities` (10%); (d) records, per request, start time, latency, status code, and error; (e) samples every 2 s during the run: process RSS/CPU of the `app` and `worker` containers (`docker stats --no-stream`, or `/api/admin/platform/jobs` + `pg_stat_activity` if container stats are unavailable in the environment), PostgreSQL `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database()` (connections in use), and `SELECT count(*) FROM pg_locks WHERE NOT granted` (blocked-lock count); (f) at the end, computes p50/p95/p99 latency per endpoint and overall, error rate, requests/sec, peak and average connections, peak blocked-lock count, peak CPU%/RSS of `app` and `worker`, and the MBOM batch's own `rowsPerSecond` and total duration measured concurrently with the load (compared against the solo number from Step 3, so the report shows the slowdown the concurrent users caused, if any).
- [ ] **Step 7: Run three times**, once each with `N=25`, `N=50`, `N=100` (`npx tsx scripts/c2/loadTestConcurrentUsers.ts --users 25|50|100 --duration 120`), each against a freshly re-approved MBOM batch (Task 9's fingerprint/idempotency rules mean each run needs its own batch — re-upload, re-validate, re-submit, re-approve between runs). A run is only valid for the report if the MBOM batch itself reaches COMPLETED during it; if it doesn't, extend `--duration` and rerun before recording numbers.
- [ ] **Step 8:** Append a "Concurrent-user load" section to `docs/import-center/performance-report.md` with one table per N (25/50/100): columns `endpoint, p50, p95, p99, error rate, req/s`, plus one row of `peak CPU% app, peak CPU% worker, peak RSS app (MB), peak RSS worker (MB), peak PG connections, peak blocked locks, MBOM rows/s under load, MBOM duration under load`. State plainly in the doc which numbers are measured on this machine (so the user knows these are local-stack numbers, not a production-sized server) and flag anything that regressed materially (> 2×) versus the solo Step 3 run.
- [ ] **Step 9:** Commit `perf(import-center): concurrent-user load test (25/50/100) with p50/p95/p99, resource and lock metrics`.

### Task 11: Admin Import Wizard UI

**Files:** Create `src/services/importCenterApiService.ts`, `src/components/internal/importCenter/*` (see File structure); Modify `src/components/internal/MasterDataHub.tsx` (Import Center tab → `ImportCenterPage`; legacy `MasterDataImport` + `TechnicalOfficeExcelPreImport` move under an inner "Legacy templates" tab; the "Recent import batches" table in the quality tab keeps working); Tests `src/services/importCenterApiService.test.ts`, `tests/e2e/importCenter.spec.ts` (Playwright, opt-in `RUN_E2E=1`).

**Interfaces — Consumes:** Task 7–9 endpoints. **Produces (UI behaviour pinned by the spec):**
- `importCenterApiService`: one function per endpoint; `uploadFile(batchId, file: File, onProgress: (pct:number)=>void)` uses `XMLHttpRequest` with `upload.onprogress` and sends the `File` object directly (no `FileReader`, no base64).
- `ImportCenterPage`: `BatchList` (status badge per lifecycle state, counts, created by/at, actions allowed by `/capabilities`) + "New import" opening the wizard for a batch id.
- `WizardStepper` steps in spec order: Upload → Structure (sheets table: name, rows, excluded reason, detected type + confidence, action select, header-row select shown when header confidence < 0.6 or on demand, sample grid of 20 rows) → Map columns (table: source sheet, source column, sample values (5), target field select, confidence %, required/optional, status chip PROPOSED/CONFIRMED/AMBIGUOUS/UNMAPPED, "Confirm" per ambiguous row, "Save as profile") → Relationships (per relation type: total, resolved, unresolved sample) → Validate (starts job, shows progress) → Preview (StatCards: source, valid, invalid, warnings, duplicates, skipped; server-paged row table filtered by status; download validation report / rejected rows) → Submit → Approve/Reject (visible only with `canApprove`; shows submitter, counts, fingerprint) → Execute (sends `approvedBatchNumber` + `workbookSha256` from the batch) → Monitor (polls `GET /batches/:id` every 2 s while QUEUED/PROCESSING; shows stage label, percent, rows/s) → Results (committed per data type, skipped, metrics, Rollback button when `canRollback`).
- No component keeps more than 200 rows in state; preview tables paginate server-side.

- [ ] **Step 1: Failing tests:** service unit — `uploadFile sends Blob body with octet-stream and reports progress` (mock XHR); `execute sends approvedBatchNumber and workbookSha256`. E2E (Playwright against local stack, `RUN_E2E=1`): `wizard imports file 1 Drums sheet through approval with two users`; `browser responsiveness: during MBOM upload+staging no long task > 200 ms` (PerformanceObserver `longtask`), `JS heap < 150 MB` (`performance.memory` in Chromium).
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS; `npm run check:design` → 0 violations; `npm run build` → success. **Step 5:** Register unit test; commit `feat(import-center): admin import wizard`.

### Task 12: Legacy importer fixes and regression

**Files:** Modify `src/components/internal/MasterDataImport.tsx`, `src/server/masterDataRoutes.ts`, `src/server/masterDataRepository.ts`; Test `src/server/legacyImportApproval.persistence.test.ts`.

**Interfaces — Produces:**
- Legacy UI flow becomes: POST `/api/master/imports/preview` (server, with `workbookBase64` for files ≤ 10 MB) → show server counts → "Approve" (`/imports/:batchNumber/approve`, only if user has `MASTER_DATA:IMPORT_BATCH:APPROVE` per `/api/import-center/capabilities`) → commit with `approvedBatchNumber`. Remove `mirrorBatchToLocalStorage` use.
- Server: commit also requires approved batch `status === 'PREVIEWED'`, `dataType === kind`, approval not already used (`ImportBatch` with same `approvedBatchNumber` copied and COMMITTED ⇒ 409 `IMPORT_APPROVAL_USED`); `approveImportBatch` writes `AuditEvent` (`writeAudit`), not only `appendAudit`; preview persistence failures return 500 instead of being swallowed; BOM link loop moved out of the chunk loop (bug at `masterDataRepository.ts:1374–1394`) with `sourceKey` including `processStage` and `bomVersion`.

- [ ] **Step 1: Failing tests:** `legacy commit with approval of another kind → 409`; `approval cannot be reused for a second commit → 409 IMPORT_APPROVAL_USED`; `legacy approve writes AuditEvent`; `BOM import of 1,200 lines writes 1,200 ImportRecordLinks without unique violation`.
- [ ] **Step 2–4:** Run → FAIL; implement; run → PASS; full `npm test` → passing count ≥ baseline from Task 0. **Step 5:** Register; commit `fix(master-data): complete legacy approval flow and BOM link bug`.

### Task 13: Documentation and Arabic report

**Files:** Create `docs/import-center/README.md` (startup: migrate, worker `npm run worker` or Docker `worker` service, env vars), `api.md` (every endpoint of Tasks 7–9 with request/response/errors/permission), `worker.md` (job types, payloads, progress stages, retries, cancellation, lease), `admin-guide.md` (no code: upload, structure, mapping, confirm ambiguous, profiles, validate, fix errors via rejected-rows report and re-upload, submit/approve, monitor, rollback), `schema-report.md` (tables, columns, indexes, FKs, migration name), `ui-changes.md`, `security-report.md` (permissions table, file limits, ZIP checks, audit coverage, isolation: customers get 403 on all import routes), `test-report.md` (baseline vs final counts, the 35 spec test areas → test names → result, real row counts from Task 6, timings from Tasks 7/10), `performance-report.md` (Task 10), `decisions.md` (D1–D8 with status), `changed-files.md` (generated from `git diff --stat <baseline>`), `report-ar.html` (Arabic, RTL, self-contained HTML; sections required by spec §12.15).

- [ ] **Step 1:** Write the docs from the implemented code and the real test output (numbers must come from the runs, not estimates).
- [ ] **Step 2:** Verify: every endpoint in `routes.ts` appears in `api.md` (`grep -o "router\.\(get\|post\|put\|patch\|delete\)('[^']*'" src/server/importCenter/routes.ts` vs. api.md headings); `report-ar.html` opens and has `dir="rtl"`.
- [ ] **Step 3:** Commit `docs(import-center): admin guide, API, worker, reports and Arabic summary`.

---

## Spec coverage map

§1 → Tasks 2–5, 7, 11 · §2 → Tasks 1, 6 · §3 → Tasks 5, 6, 8.5 (+ D1–D8, all locked) · §4 → Tasks 7–9, 11 · §5 → Tasks 1, 8, 9 · §6 → companion plan · §7 → Tasks 1, 6, 9 · §8 → Tasks 3, 6, 9, 10, 11 · §9 → Tasks 1, 2, 7, 8 · §10 → tests in Tasks 1–12 (items 29–30 in companion plan) · §11 → Task 1 · §12 → Task 13 (+ companion plan docs).

Checkpoint: **Task 8.5 is a hard stop.** Nothing after it (Task 9 onward) runs until the user has reviewed `docs/import-center/canonical-mapping-review.md` and replied. Task 10's concurrency load test depends on Task 9 being executable, so it also waits on that sign-off.
