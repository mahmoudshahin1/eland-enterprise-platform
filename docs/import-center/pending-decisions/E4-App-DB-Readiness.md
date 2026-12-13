# E4 - App DB readiness for the Import Center migrations

Date: 2026-12-13. Read-only assessment; no migration, seed or write was run against the app DB.

## 1. Identity
- App DB: docker container `energya-quotation-db`, database `energya_quotation`, PostgreSQL 18.7 (alpine), host port 5434.
- `energya-quotation-app` (port 3860) uses `db:5432/energya_quotation` (DATABASE_URL host/db name only; credentials redacted). Same database.
- Master counts: CableMaster 432, DrumMaster 103, RawMaterial 80 (as expected).

## 2. Backup (taken before any change)
- File: `C:\Users\mahmoud.mohamed\Downloads\eland-rc8-portable\docker\backups\energya_quotation-pre-import-center-20261213-124548.dump` (pg_dump -Fc, run inside the DB container)
- Size: 1,188,183 bytes
- sha256: f2b99f590e47f550f49d8a2cf25734f23f7606feb38f1120b797e10c8d95b49a
- `pg_restore --list`: 1385 TOC entries. The dump is not committed. A restore test into a scratch DB was NOT run.

## 3. Migration status
- App DB `_prisma_migrations`: 102 rows, all finished, none rolled back.
- Branch `prisma/migrations`: 108 migrations. Applied: 102. Drift (in app DB, absent from branch): none.
- Pending (6):

| # | Migration | Nature |
|---|-----------|--------|
| 1 | 20261213090000_import_center_staging | New enum values, new enum, 16 nullable columns on ImportBatch, 2 indexes (one partial unique), 13 new tables, 6 Permission rows |
| 2 | 20261213120000_import_center_fk_indexes | 2 CREATE INDEX on new tables |
| 3 | 20261213150000_rename_cable_drum_usage_to_material_drum_usage | RENAME of a table (and 4 indexes) created by #1 |
| 4 | 20261214090000_import_center_promotion_provenance | Nullable columns on new ImportSourceRow, DesignBomItem, ManufacturingBomLine (all new tables), unique indexes on new tables |
| 5 | 20261214091000_master_source_attribute_source_row | Nullable column on new MasterSourceAttribute |
| 6 | 20261214093000_design_bom_item_fk_index | CREATE INDEX on new DesignBomItem |

Current app DB state: none of the Import Center tables exist (CableDrumUsage, MaterialDrumUsage, ImportSource*, SourceColumnMapping, ValidationIssue, ImportRelation, ImportProfile, CablePutUp, PutUpDrum, DesignBom, DesignBomItem, Routing, ManufacturingBomLine, MasterSourceAttribute, SourceMaterial, ImportDatasetVersion, SourceCustomerGroupMapping). ImportBatch exists without lifecycleStatus/stagedFingerprint. Enums: RecordStatus = ACTIVE/INACTIVE/SUPERSEDED, ImportKind = cables/boms/drums/raw_materials. The 6 import-center Permission ids are absent.

`prisma migrate diff --from-url <app db, read-only session> --to-schema-datamodel prisma/schema.prisma --script` ran without a shadow DB (exit 0, 622 lines, scratchpad only, not committed). Besides the Import Center objects it shows pre-existing cosmetic drift unrelated to these migrations: `updatedAt` DROP DEFAULT on about 14 tables, DECIMAL(65,30) type widening on DrumMaster (2 cols) and MarketMetalPrice (2 cols), drop/re-add of the EpcSalesOrder FKs (same definition), 4 DROP INDEX statements (BomDuplicateObservation_cable_rm_idx, CommercialInquiryLine/CommercialQuotationLine costingCalculationId_idx, ImportBatch_workbookSha256_idx) and several index renames. These come from schema.prisma vs migration-history differences, not from the 6 pending migrations; they must NOT be applied by `db push`. Use `migrate deploy` only.

## 4. Compatibility with the live rc8 app
rc8 sources: `eland-rc8-portable/prisma/schema.prisma`, `src/`, `server.ts`. rc8's own prisma/migrations ends at 20261212220000 (a strict prefix of the branch).
- rc8 schema has none of the Import Center tables/columns/enum values (grep for CableDrumUsage, MaterialDrumUsage, ImportSource*, ImportProfile, DesignBom, PutUpDrum, CablePutUp, ManufacturingBomLine, MasterSourceAttribute, ImportDatasetVersion, SourceMaterial, stagedFingerprint, staged_workbook: no matches). Its ImportBatch model (schema.prisma:560) and RecordStatus/ImportKind enums (lines 12, 35) are the old shapes. Its only `lifecycleStatus` hit (line 1444) is an unrelated V2 model; `rawMaterialCode` hits are on other, existing models.
- rc8 touches ImportBatch only through Prisma client calls in `src/server/masterDataRepository.ts` (findMany/findUnique/create/update, lines ~1025-1700). Prisma queries name columns explicitly, so extra nullable columns are ignored. No raw SQL against ImportBatch was found.
- rc8 `docker/entrypoint.sh:12` runs `npx prisma migrate deploy` on boot with its own (shorter) migrations folder. `migrate deploy` does not fail because the DB holds extra applied migrations. Not tested here.

| Migration | Classification | Evidence |
|---|---|---|
| 1 staging | ADDITIVE-SAFE for rc8 | Only adds enum values, nullable ImportBatch columns, new tables, a partial unique index that applies only when lifecycleStatus is non-null (legacy and rc8 rows are NULL), permission rows with ON CONFLICT. No rc8 code reads or writes any of these. Caveat: enum values REVIEW/staged_workbook only matter if a row ever holds them; only the new branch code writes them. After rc8 runs `prisma generate` the old enum lists stay valid for existing data. |
| 2 fk_indexes | ADDITIVE-SAFE | Indexes on new tables only. |
| 3 rename | ADDITIVE-SAFE for rc8 | Renames a table that rc8 does not know and that migration 1 creates in the same deploy run (hence "never deployed" is true). Requires migration 1 to be applied first, which migrate deploy guarantees by order. |
| 4 promotion_provenance | ADDITIVE-SAFE | Nullable columns and unique indexes on tables created by migration 1 only. rc8's existing DesignBomItem-like models (it has no DesignBomItem) are unaffected. |
| 5 source_row | ADDITIVE-SAFE | Nullable column on a new table. |
| 6 design_bom_item_fk_index | ADDITIVE-SAFE | Index on a new table. |

No migration is classified BREAKS rc8 or UNKNOWN. No NOT NULL additions on existing tables, no drops, no renames of rc8-visible objects.

## 5. Data check (counts only)
- Rows in tables the pending migrations touch: none of the new tables exist, so 0 rows by definition (CableDrumUsage, ImportSourceRow, DesignBom: tables absent).
- ImportBatch (existing, only altered additively): 4 legacy rows, preserved by the migrations.
- Permission rows with id like `master-data-import-%`: 0.

## 6. Recommendation
1. Backup exists (section 2). Optionally rehearse first: restore the dump into a scratch Postgres and run `prisma migrate deploy` from the branch there, then smoke-test rc8 against it.
2. All 6 pending migrations are additive for rc8, so applying them to the live DB while rc8 keeps running is low risk. Apply with `prisma migrate deploy` from the branch (never `db push` or `migrate dev`, because of the cosmetic drift in section 3).
3. Preferred rollout: deploy the branch build as a SECOND container (different port) against the same DB after the migrations, verify Import Center there, and leave rc8 on 3860 until satisfied. Do not point two app versions at the DB with RUN_SEED enabled for both without checking the seed's behavior.
4. Rollback: restore from the dump (stop apps, pg_restore into a fresh DB, repoint), since migrations contain no down scripts. Untested.
5. Not verified here: actual execution of the migrations, rc8 behavior after migration, restore of the dump.

## 7. Rehearsal results (2026-12-13, scratch DB only)
Nothing was written to `energya-quotation-db` / `energya-quotation-app` (read-only inspection only). Scratch container `eland-rehearsal-db` (postgres:18-alpine, 127.0.0.1:5436) was removed afterwards.

1. Restore: dump sha256 verified (f2b99f59...b95b49a). `pg_restore` into scratch `energya_quotation`: CableMaster 432, DrumMaster 103, RawMaterial 80, `_prisma_migrations` 102. PASS.
2. `prisma migrate deploy` from the branch (DATABASE_URL pointed at 127.0.0.1:5436, target checked against `docker port` first): all 6 pending migrations applied, 108/108 finished, none rolled back. 16 new tables present (CablePutUp, DesignBom, DesignBomItem, ImportDatasetVersion, ImportProfile, ImportRelation, ImportSourceRow, ManufacturingBomLine, MasterSourceAttribute, MaterialDrumUsage, PutUpDrum, Routing, SourceColumnMapping, SourceCustomerGroupMapping, SourceMaterial, ValidationIssue); `CableDrumUsage` absent; `MaterialDrumUsage` present; 6 Import Center Permission rows; ImportBatch still 4 rows; masters still 432/103/80. PASS.
3. `ensureIdentitySeed()` run twice: Permission total 142 (unchanged), 14 role-grants of the Import Center permissions (SYSTEM_ADMINISTRATOR 6, TECHNICAL_OFFICE_MANAGER 5 = VIEW/CREATE/APPROVE/EXECUTE + IMPORT_PROFILE MANAGE, TECHNICAL_OFFICE_ENGINEER 2 = VIEW/CREATE, COSTING_MANAGER 1 = VIEW), matching `src/domain/permissionCatalog.ts`. Role (14), UserAccount (24), UserRole (24) counts unchanged; UserAccount and UserRole row hashes unchanged; non-import Permission (136) and non-import RolePermission (366) hashes unchanged. Role rows differ only in `updatedAt` (the seed's upsert bumps it on every run; hash excluding `updatedAt` equals the live DB's). Second run produced no further change except that `updatedAt`. PASS (idempotent).
4. rc8 boot tolerance: image `energya-quotation:1.0.0-rc8` run as `eland-rehearsal-rc8` (127.0.0.1:3870, same env as live except DATABASE_URL, fresh temp storage). Boot log: `102 migrations found in prisma/migrations` / `No pending migrations to apply.` / `Migrations applied.`, then it listened on 3860. `/api/health` 200 `{"ok":true,...,"database":{"ok":true,"postgresql":true,"prisma":true}}`, `/` 200, `/api/master/drums`, `/api/master/cables`, `/api/auth/me` 401 (auth required; not logged in, no credentials used). No error lines in the log; masters and migrations unchanged afterwards (432/103/80, 108). PASS. Notes: the image's own startup is `scripts/deployStartup.mjs` (migrate deploy, costing seed which skipped because a setting exists, then server); it did not run `prisma/seed.ts` or the test-account seed even though RUN_SEED=1 / SEED_TEST_ACCOUNTS=1 are set, so the portable `docker/entrypoint.sh` in the folder is not what this image runs. Docker reported no Health block for the container (the live healthcheck comes from compose), so health was judged by `/api/health`. A first attempt failed only because the container could not reach `db` (network alias missed); it was discarded and redone.
5. Branch build smoke test (`npx tsx server.ts`, PORT 3871, scratch DB): started and listened; `/api/health` 200; `GET /api/import-center/batches` 401 and `/api/import-center/profiles` 401 (route wired, auth enforced); unknown subpath 404. (A Vite HMR "port 24678 in use" warning is unrelated.) PASS.
6. Teardown: both rehearsal containers, the temp network, the temp storage folder, env files and the branch server process were removed; `docker ps` shows only the pre-existing containers; the dump sha256 re-verified unchanged.

Not covered: a user login against rc8 or the branch (no credentials used), applying the migrations to the live DB, the Import Center UI. Verdict: GO to apply the 6 migrations to the live DB with `prisma migrate deploy` (never `db push`), after a fresh backup.

## 8. Live deployment (2026-12-13)
Applied to the live `energya_quotation` (container `energya-quotation-db`, host port 5434). Containers `energya-quotation-app`, `-worker` and `-db` were not stopped, restarted or rebuilt. No staging, import, `db push`, `migrate dev` or reset was run.

1. Identity before: `current_database()` = energya_quotation; CableMaster 432, DrumMaster 103, RawMaterial 80; `_prisma_migrations` 102 finished, 0 rolled back; ImportBatch 4 rows; 177 public tables.
2. Backup taken immediately before: `C:\Users\mahmoud.mohamed\Downloads\eland-rc8-portable\docker\backups\energya_quotation-pre-migrate-20261213-131414.dump`, 1,188,183 bytes, sha256 `4552c1b15aeb2a90a6b2c5c8fab0b01ce8257f77652fc8b14bdc72cf062203a5` (same inside the container and after `docker cp`); `pg_restore --list` reads it (1400 entries).
3. `pg_stat_activity`: only idle sessions (no open transaction); no locks on `ImportBatch` or `Permission`.
4. `prisma migrate deploy` from `feat/enterprise-admin` with DATABASE_URL / DATABASE_URL_UNPOOLED set inline for that command only (target confirmed first with a `current_database()` query through the same URL = energya_quotation, port 5434; `migrate status` listed exactly the 6 pending). Output: "108 migrations found", applied 20261213090000_import_center_staging, 20261213120000_import_center_fk_indexes, 20261213150000_rename_cable_drum_usage_to_material_drum_usage, 20261214090000_import_center_promotion_provenance, 20261214091000_master_source_attribute_source_row, 20261214093000_design_bom_item_fk_index; "All migrations have been successfully applied."
5. Verification after migrate: `_prisma_migrations` 108 finished, 0 rolled back. Public tables 177 -> 195 (+18): the 16 named tables plus `ImportSourceFile` and `ImportSourceSheet` (the two extra tables, created by the staging migration). `MaterialDrumUsage` present, `CableDrumUsage` absent (it was already absent before; the rename migration did not need to move data). Masters still 432/103/80 and the content hash unchanged (SHA-256 over full-row JSON of the three master tables ordered by row text, identical SQL before and after: `9663cc75abd303925a1163b451060a70c4e3f038bb4b534eb035408d7a5aacaf`). ImportBatch 4 rows. The migrations also inserted the 6 Import Center Permission rows (136 -> 142), with no role grants yet.
6. `ensureIdentitySeed()` run once through `tsx` against the live DB (target asserted = energya_quotation): Permission 142 (6 Import Center codes: IMPORT_BATCH CREATE/VIEW/APPROVE/EXECUTE/ROLLBACK, IMPORT_PROFILE MANAGE); 14 role grants (SYSTEM_ADMINISTRATOR 6, TECHNICAL_OFFICE_MANAGER 5, TECHNICAL_OFFICE_ENGINEER 2, COSTING_MANAGER 1), identical to the rehearsal. Role 14, UserAccount 24, UserRole 24 unchanged; UserAccount+UserRole hash unchanged; non-import Permission (136) hash `90109ee9...ecb5b6b` and non-import RolePermission (366) hash `35cfb898...d078c72` unchanged; Role hash excluding `updatedAt` unchanged.
7. Health: `GET http://localhost:3860/api/health` -> 200, `database.ok` true. `docker logs --since` the migration window for app and worker: 0 lines containing "error".
8. Worker compatibility (read-only; the rc8 worker's source was read from the image with `docker exec cat`, and `dist/worker.cjs` contains no IMPORT_STAGE_SHEETS / IMPORT_DRY_RUN / IMPORT_EXECUTE_BATCH / IMPORT_ROLLBACK_BATCH handler):
   - Claim: rc8 `src/server/jobs/jobQueue.ts:59-94` `claimNextJob` reads table `BackgroundJob` (QUEUED with runAfter due, or RUNNING with expired lease) with no filter on `type`; `worker.ts:56-64` looks the type up in its handler map and, if missing, calls `failJob(..., "No handler registered for job type X")`. `failJob` (`jobQueue.ts:110-127`) re-queues with backoff 1/5/15/60 min until `attempts >= maxAttempts`, then FAILED. It does not skip or crash. The poll is every 2 s (`worker.ts:53`).
   - Branch: `src/server/jobs/jobQueue.ts:59-94` (claim, unchanged, still no type filter), `jobRunner.ts:313-321` (same unknown-type failure), handlers for the four IMPORT_* types at `jobRunner.ts:261-287`.
   - Conclusion: yes, the rc8 worker can and will claim the four IMPORT_* job types, and mark them failed. Enqueue defaults to maxAttempts 5 (`jobQueue.ts:38`), so stage / dry-run / execute jobs bounce back to QUEUED up to 4 times and are FAILED on the 5th rc8 claim; `IMPORT_ROLLBACK_BATCH` is enqueued with `maxAttempts: 1` (`batchService.ts:684`), so one rc8 claim fails it permanently. While a branch worker also runs, the two workers race for each job, and every rc8 claim burns an attempt and writes `lastError`.
   - Safest mitigation (proposal only, not done): (a) add a job-type allowlist to the branch `claimNextJob` (e.g. a `types` argument passed from `runOnce` using `registeredJobTypes()`), so a worker only claims types it has a handler for; (b) the rc8 worker cannot be changed in place, so until the live worker is replaced by the branch build, run imports only with the rc8 worker stopped (or replace it with a branch-built worker image), and run the branch worker with the allowlist. A queue/lane column would need another migration and is not needed if (a) is done. Until then, do not enqueue Import Center jobs while `energya-quotation-worker` is the rc8 image.

Rollback command (not run): stop app and worker, then restore the step-2 dump: `docker exec -i energya-quotation-db pg_restore -U <db user> -d energya_quotation --clean --if-exists --single-transaction < <dump path above>`.
