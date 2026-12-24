# Import Engine Capability Verification (read-only)

Branch `feat/enterprise-admin`, HEAD `1787f96`. Scope: C2 Schema-Flexible Import Engine, plan `docs/superpowers/plans/2026-12-12-c2-import-center.md` (tasks 0-13, 8.5), spec `docs/superpowers/specs/2026-12-12-c2-import-center-spec.md`. No code, schema or DB was modified. Review findings R-1..R-5 are referenced, not re-derived.

Classification rule: IMPLEMENTED AND VERIFIED = running code reachable end to end + a test I ran this session (or committed log) that proves it. A model alone is not "implemented".

## 1. Capability table

| # | Capability | Class | One-line reason |
|---|---|---|---|
| 1a | Jobs/sessions | PARTIALLY | `ImportBatch` (lifecycle, progress, failureJson) + generic `BackgroundJob` queue exist and are tested; no dedicated ImportJob model; execute/rollback jobs do not exist |
| 1b | Uploaded file metadata + original file storage | VERIFIED | `ImportSourceFile` + `StoredFile`, SHA-256, file on disk under `.storage/` |
| 1c | Sheets, columns, extracted rows | VERIFIED | `ImportSourceSheet.columnsJson`, `ImportSourceRow.rawJson` (every column kept), staged at full scale in committed log |
| 1d | Mapping profiles / entity definitions | VERIFIED | `ImportProfile`, `SourceColumnMapping`, code-defined `FIELD_CATALOG` (8 data types) |
| 1e | Relationships between entities | PARTIALLY | `ImportRelation` built by `relations.ts` and queryable, but `sourceRowId` is always NULL (R-1) and no promotion consumes them |
| 1f | Validation issues + import reports | VERIFIED | `ValidationIssue`; `reports.ts` validation/rejected CSV; D4 INFO issue missing (R-2) |
| 1g | Source-row provenance + audit history | PARTIALLY | Staging provenance (`ImportSourceRow.rowNumber/rawJson`) and `AuditEvent` per transition work; `sourceRowId` columns on promotion tables and `ImportRecordLink` for Import Center are never written (no promotion) |
| 2a | Upload from Eland UI | NOT IMPLEMENTED | API only (`PUT /api/import-center/batches/:id/files`); no Import Center UI (Task 11 not started) |
| 2b | Async backend processing in the running app | NOT IMPLEMENTED | `POST /validate` enqueues `IMPORT_STAGE_SHEETS`, but `worker.ts` handler map has only HEALTHCHECK, C2_IMPORT_EXECUTE, EMAIL_OUTBOX_DRAIN; `runStageSheetsJob` is called only from tests; a queued job would fail as unknown type. Also the running app on 3860 is built from `eland-rc8-portable`, not this branch |
| 2c | Original workbook + extracted data preserved | VERIFIED | Stored file + `ImportSourceRow.rawJson`; `staging.persistence.test.ts` |
| 3 | Schema-flexible extraction | PARTIALLY | See evidence 3; tested on real C2 files and variants; limited to alias/fuzzy header matching, no value-based detection |
| 4a | Auto suggestions with confidence | VERIFIED | `proposeMapping` (reason + confidence), `suggestDataType` |
| 4b | User correction | PARTIALLY | `PUT .../mapping` API tested; no UI |
| 4c | Reusable saved profiles | VERIFIED (API) | `profileRepository.ts`, `POST .../save-profile`, `GET/DELETE /profiles`; persistence tests pass; no UI |
| 4d | Cable itemCode vs customerCode vs Material No. | VERIFIED | `fieldCatalog.ts` c2_cable: `materialNumber` (L59, key), `itemCode` (L92) and `customerCode` (L99) have empty aliases, `rejectedAliases: ['C2 No.','Customer Group']` |
| 5a | Staging + validation | VERIFIED | `stagingService.ts`, `validation.ts` |
| 5b | Dry run | NOT IMPLEMENTED | No dry-run concept in plan, spec or code (grep: 0 hits). "Validate/Preview" is the nearest equivalent (staging + preview, writes nothing to masters) |
| 5c | Duplicate detection | VERIFIED | `markDuplicates`; DUPLICATE_KEY; `DUPLICATE_ACTIVE_IMPORT` on same fingerprint |
| 5d | Explicit approval (maker-checker) | VERIFIED | `approveBatch` / `APPROVER_MUST_DIFFER`; `approval.persistence.test.ts` |
| 5e | Chunked import of approved records into masters | NOT IMPLEMENTED | `executeBatch` only enqueues `IMPORT_EXECUTE_BATCH`; no handler, no `promotion.ts` (Task 9) |
| 5f | sourceRowId / full provenance on imported records | NOT IMPLEMENTED | Columns exist (`CablePutUp.sourceRowId` etc.) but nothing writes them |
| 5g | Idempotent re-import | PARTIALLY | Idempotent *staging* (tested) and *submit/execute enqueue* (fingerprint, idempotency key); idempotent promotion not built |
| 5h | Safe retry of failed imports | PARTIALLY | FAILED->QUEUED transition and attempt-key design exist in `lifecycle.ts`/plan; compensation + retry not built |
| 6 | Import Wizard UI | NOT IMPLEMENTED | Task 11 not started |

Counts (24 rows): IMPLEMENTED AND VERIFIED 11 (1b, 1c, 1d, 1f, 2c, 4a, 4c, 4d, 5a, 5c, 5d); PARTIALLY IMPLEMENTED 7 (1a, 1e, 1g, 3, 4b, 5g, 5h); NOT IMPLEMENTED 6 (2a, 2b, 5b, 5e, 5f, 6).

## 2. Evidence notes

**Models** (`prisma/schema.prisma`; migrations `20261213090000_import_center_staging`, `20261213120000_import_center_fk_indexes`): `ImportBatch` L579, `ImportSourceFile` L668, `ImportSourceSheet` L686, `ImportSourceRow` L716, `SourceColumnMapping`, `ValidationIssue`, `ImportRelation` L784, `ImportProfile` L804, `CablePutUp` L827, `PutUpDrum` L840, `CableDrumUsage` L858, `DesignBom` L877, `DesignBomItem` L897, `Routing` L917, `ManufacturingBomLine` L936, `SourceMaterial` L963, `MasterSourceAttribute` L975, `ImportDatasetVersion` L987, `SourceCustomerGroupMapping` L996. `StoredFile` L5417, `BackgroundJob` L5467, `AuditEvent` L1008. Grep shows no application code (non-test) writes `CablePutUp`, `DesignBom`, `ImportDatasetVersion` etc.: they are targets for Task 9.

**API** (`src/server/importCenter/routes.ts`, mounted `server.ts:114` at `/api/import-center`): GET `/capabilities`; POST/GET `/batches`; GET `/batches/:id`; PUT `/batches/:id/files`; PATCH `/batches/:id/sheets/:sheetId`; PUT `.../mapping`; GET `.../unresolved`; POST `.../save-profile`; GET/GET/DELETE `/profiles`; POST `/validate`, `/submit`, `/approve`, `/reject`, `/execute`, `/cancel`; GET `/preview`, `/relations`, `/report.csv`. No `/rollback` route (Task 9). Permissions in `src/domain/permissionCatalog.ts` L130-135 (IMPORT_BATCH CREATE/VIEW/APPROVE/EXECUTE/ROLLBACK, IMPORT_PROFILE MANAGE).

**Worker** (`src/server/jobs/worker.ts` L10-46): handler map = HEALTHCHECK, C2_IMPORT_EXECUTE (legacy), EMAIL_OUTBOX_DRAIN. Handler signature takes only `payload`; `jobs.ts` header comment says it will be widened in Task 9. `batchService.ts:326-363` `startValidate` enqueues `IMPORT_STAGE_SHEETS` and sets `queuedJobId`; nothing executes it. `docker-compose.standalone.yml` runs `dist/worker.cjs` as `energya-quotation-worker`, so once wired and built, a worker exists in the deployment. `jobs.ts` also uses `updateJobProgress` from `jobQueue.ts` (heartbeat/progress exists).

**3. Schema-flexible extraction.** No hardcoded data-sheet names: `discovery.ts` `NAME_EXCLUSIONS` (L59-67) only excludes Read Me / Instructions / Metadata / Notes (English + Arabic) plus a content heuristic (`classifyExclusion`); every other sheet is profiled. `detectHeaderRow` finds the header row in the first rows (confidence < 0.6 -> manual choice; PATCH `headerRowNumber`, test "manually chosen header row (4)" in `routes.http.test.ts`). Columns matched by header text, not position (`columnMatcher.ts` `proposeMapping`: PROFILE, EXACT_ALIAS, NORMALIZED_ALIAS, FUZZY, TYPE_ONLY), so reordered/renamed/extra columns work; unmapped columns stay in `rawJson` (and become `MasterSourceAttribute` at promotion, Task 9). New sheets are discovered automatically. Material No. found across sheets: all c2 types alias `Material No.` (`fieldCatalog.ts` L63, L299, L335, L366, L435, L472). Entity type: `suggestDataType` (`columnMatcher.ts` L213) scores the share of primary-key/required fields whose aliases match headers; stored as `detectedDataType` (`batchService.ts` L121-132). Relationships: `relations.ts` types CABLE_PUTUP, PUTUP_DRUM, CABLE_DRUM_USAGE, MATERIAL_DBOM, DBOM_ITEM, DBOM_ITEM_COMPONENT, MATERIAL_ROUTING, ROUTING_MBOM, MBOM_COMPONENT, COMPONENT_RAW_MATERIAL, resolved by key lookup (fixed relation map, not discovered). Limits: detection depends on header aliases only (no content-based or learned detection); a differently worded header falls to FUZZY/TYPE_ONLY or manual mapping; relationship graph is fixed to the 8 catalog types; R-3 (lookups hit the DATABASE_URL DB), R-4 (CABLE_DRUM_USAGE is material-to-drum usage).

**Maker-checker and idempotency** (`batchService.ts`): `submitBatch` L430 (fingerprint, partial unique index, `DUPLICATE_ACTIVE_IMPORT`), `approveBatch` L478 (`APPROVER_MUST_DIFFER`), `rejectBatch` L518, `executeBatch` L556 (approved batch number + `workbookSha256` vs `stagedFingerprint`, idempotency key, enqueue only), `cancelBatch` L591; each writes `AuditEvent` via `appendServerAuditTx`.

**UI.** `src/components/internal/MasterDataHub.tsx` L222 has an "Import Center" tab label, but it renders the legacy flow (`MasterDataImport.tsx` -> `/api/master/imports/commit`, `masterDataApiService.ts` L104-141). Grep of `src/` finds no consumer of `/api/import-center`. The legacy flow is fixed-format and is not schema-flexible.

**Plan vs requested wizard** (Upload, Structure Detection, Mapping, Relationships, Validation, Dry Run, Approval, Import Report). Task 11 steps: Upload, Structure, Map columns, Relationships, Validate, Preview, Submit, Approve/Reject, Execute, Monitor, Results. Gap: there is no "Dry Run" step. Preview after Validate shows staged counts/issues (nothing written to masters), which is the closest equivalent; a true dry run (simulated create/update/skip counts against master tables, e.g. `CREATE_REQUIRES_FIELD` projection) is not in the plan or spec and is not coded. "Import Report" maps to Task 11 "Results" + `report.csv` (validation/rejected only; no committed-results report until Task 9).

## 3. Tests (this session, dev DB port 5435, `node node_modules/tsx/dist/cli.mjs --test <file>` from repo root)

| File | Result |
|---|---|
| fileIntake.test.ts | 6/6 pass |
| workbookReader.test.ts | 6/6 pass |
| discovery.test.ts | 11/11 pass |
| columnMatcher.test.ts | 13/13 pass |
| normalize.test.ts | 17/17 pass |
| validation.test.ts | 12/12 pass |
| lifecycle.test.ts | 7/7 pass |
| jobs.test.ts | 2/2 pass |
| schema.persistence.test.ts | 6/6 pass |
| profileRepository.persistence.test.ts | 7/7 pass |
| approval.persistence.test.ts | 10/10 pass |
| routes.http.test.ts | 7/7 pass |

NOT run: `staging.persistence.test.ts` (full-scale file 1 and MBOM staging, very slow, per instruction); its results are taken from the committed log `docs/import-center/test-report.md` and Task 8.5 package (stages 21,184 DBOM / 164,156 DBOM items / 16,931 routings; test names at L160-L307). Any claim resting on that file is "committed log, not re-run".

All 12 files run: 0 failures, 0 skipped (real C2 fixtures were present).

## 4. Remaining work (plan task numbers)

| Order | Work | Plan task | Depends on |
|---|---|---|---|
| A | Fix R-1: set `ImportRelation.sourceRowId` in `relations.ts` (+ test) | Task 6 follow-up | none |
| B | Fix R-2: add D4 INFO `COMPONENT_NOT_IN_RAW_MATERIAL_MASTER` | Task 6 follow-up | none |
| C | Fix R-3: relation/master lookups bound to the batch's target DB (explicit prisma handle / documented single-DB rule) | Task 6 follow-up | none |
| D | Fix R-4: rename/relabel CABLE_DRUM_USAGE as material-to-drum usage (catalog, relations, UI labels) | Task 5/6 follow-up | none |
| E | User sign-off on Task 8.5 review (already presented) and any mapping changes from it | Task 8.5 | A-D if mapping changes |
| F | Widen worker handler signature to `{jobId, workerId}`; register `IMPORT_STAGE_SHEETS` (wires `runStageSheetsJob`) | Task 9 (worker part), pull forward | none |
| G | Wizard steps 1-3 UI (Upload, Structure, Map) + `importCenterApiService.ts` + Import Center tab in `MasterDataHub.tsx` | Task 11 (first part) | F |
| H | Remaining wizard steps (Relationships, Validate, Preview, Submit, Approve, Execute, Monitor, Results) | Task 11 | G, and I for Execute/Results |
| I | `promotion.ts`: `executeBatch` job, chunks, `ImportRecordLink`, dataset versions, `sourceRowId` writes, compensation/retry | Task 9 | E (sign-off), F, A (sourceRowId for relations) |
| J | `rollback.ts` + `POST /batches/:id/rollback` + `IMPORT_ROLLBACK_BATCH` | Task 9 | I |
| K | Dry run (new, not in plan): `POST /batches/:id/dry-run` computing would-create/update/skip per data type + wizard step; recommended between Validate and Submit | new task (suggest 9.0 or 11 add-on) | I design (shares promotion decision logic) |
| L | Task 10 performance and concurrency (MBOM 425,746 rows, 25/50/100 users) | Task 10 | I, H |
| M | Deploy: apply migrations `20261213090000`, `20261213120000` and seed Import Center permissions/role grants (R-5) to the application DB; build image from this branch (the app on 3860 is `energya-quotation-app` from `eland-rc8-portable`); rebuild worker image (`dist/worker.cjs`) | new task (deployment); relates to Task 1 permissions, Task 12 | F, G |
| N | Legacy importer fixes and regression | Task 12 | H |
| O | Docs and Arabic report | Task 13 | all |
| P | Customer-assignment UI plan (companion), independent of import | companion plan Tasks 1-5 | none (separate stream) |

## 5. Milestones (task sequences)

**M1: user uploads an Excel file in Eland and sees extracted data.** Needs: F (worker registration so `IMPORT_STAGE_SHEETS` runs; for upload + Structure + Mapping steps alone, upload/discovery run inside the HTTP request, so F is only needed once Validate is clicked) -> G (wizard steps 1-3: Upload, Structure, Mapping, plus sample grid) -> (optionally the Validate/Preview part of H to show staged rows) -> M (migrations, permissions R-5, image built from this branch with worker). Minimal sequence: **G -> M** for upload + detected sheets/columns/samples; **F + G + preview part of H + M** to see staged, validated rows. Fixes A-D should precede user-facing release but do not block.

**M2: full import into the real application database.** Sequence: A, B, C, D -> E (sign-off) -> F -> I -> J -> K (dry run, if adopted) -> G, H -> M (apply to app DB, with a DB backup first) -> L (performance, concurrency) -> a controlled real import using maker-checker with two users.

## 6. Open points for the reviewer

- R-5 means any Import Center route returns 403 for real users on the app DB until permissions are seeded there.
- `.storage/` path persistence in the container (volume mount) must be confirmed during M before relying on "original file preserved".
