# Canonical mapping and migration-impact review (Task 8.5 — mandatory stop gate)

**This is the hard stop the plan requires before Task 9.** Tasks 1–8 are built and tested; the run
below took all three real C2 files through the real pipeline — upload, discovery, mapping,
staging, validation, duplicate marking, relation building — at full scale, including the complete
425,746-row MBOM sheet. **Nothing was promoted into `CableMaster`, `DrumMaster`, or any other
production table.** Everything below is staged data only, in the Import Center's own tables, in a
batch (`REVIEW-1797109604177`) that still sits at `DRAFT` and will never be submitted or executed.

Raw data backing every number here: [`canonical-mapping-review-data.json`](canonical-mapping-review-data.json).

## 1. A bug this review itself caught

While staging ran, the **Drums** sheet came back with all 1,639 rows flagged
`STATUS_REQUIRES_REVIEW` — every single row, which is not plausible for real master data. The
cause: `fieldCatalog.ts` had keyed the Drum "Material Status" column as `materialStatus`, while
D5's `mapRecordStatus()` looks for a field literally named `status` (the same key `c2_cable` uses,
both feeding each table's own `status` column). With the wrong key, the normalized row never
carried a status value at all, so every row fell through to the REVIEW branch.

Fixed by renaming the field to `status` (`c2_drum.status`, alias `"Material Status"`, unchanged
business meaning) and re-staging that one sheet. Corrected: **1,602 valid / 37 warning / 0 error**
out of 1,639 — a plausible, real distribution. This is exactly the kind of thing the stop gate
exists to catch before any of it reaches `DrumMaster`; the fix and its own regression check are in
this same changeset, not deferred.

## 2. Per-sheet counts (all three real files, full scale)

| Sheet | Data type | Source rows | Valid | Warning | Error | Duplicate |
|---|---|---:|---:|---:|---:|---:|
| Cables | `c2_cable` | 14,531 | 14,493 | 15 | 21 | 2 |
| Drums | `c2_drum` | 1,639 | 1,602 | 37 | 0 | 0 |
| Put-up to Drums | `c2_putup_drum` | 1,615 | 1,615 | 0 | 0 | 0 |
| Drums Used per Cable | `c2_drum_usage` | 17,979 | 17,979 | 0 | 0 | 0 |
| DBOM | `c2_dbom` | 21,184 | 21,038 | 133 | 8 | 5 |
| DBOM Items | `c2_dbom_item` | 164,156 | 163,659 | 395 | 76 | 26 |
| Routings | `c2_routing` | 16,931 | 16,658 | 104 | 7 | 162 |
| MBOM (Preferred Routing) | `c2_mbom` | 425,746 | 416,144 | 6,647 | 150 | 2,805 |
| **Total** | | **663,781** | | | | |

Full run (every file, every sheet, relation building): **~73 minutes** (4,391,197 ms), almost all of
it the MBOM sheet alone (~68 minutes to stream, validate and stage 425,746 rows in this
environment). This is staging only; Task 9's actual promotion transaction and Task 10's dedicated
concurrency benchmark are what characterize execution-time performance, not this run.

### Validation issue counts (final, after the Drums fix)

| Code | Severity | Count |
|---|---|---:|
| `NEGATIVE_VALUE` | WARNING | 7,092 |
| `DUPLICATE_KEY` | ERROR | 3,000 |
| `STATUS_REQUIRES_REVIEW` | WARNING | 331 |
| `MISSING_REQUIRED` | ERROR | 262 |
| `BLOCKED_IN_SOURCE` | WARNING | 3 |

`NEGATIVE_VALUE` at 7,092 is almost entirely MBOM's `Scrap %`/quantity fields reading small negative
adjustment values in the real export — flagged for review, not rejected (D-level business decision
on whether negative scrap/quantity is ever legitimate is for the user to confirm; nothing in Tasks
1–8 assumes either answer).

## 3. Relations (same-batch-first, then masters; D4/D8 applied)

| Relation | Total | Resolved | Notes |
|---|---:|---:|---|
| `CABLE_PUTUP` | 14,436 | 14,436 (100%) | every cable's Put-up code appears in Put-up to Drums |
| `PUTUP_DRUM` | 1,615 | 1,615 (100%) | every Put-up's drum resolves to a drum staged in this batch |
| `CABLE_DRUM_USAGE` | 17,979 | 12,211 (68%) | 5,768 reference a drum/LC type not in the Drums sheet at all (see §5, open question) |
| `MATERIAL_DBOM` | 21,171 | 21,171 (100%) | structural (the DBOM row is its own target) |
| `DBOM_ITEM_COMPONENT` | 164,054 | 140,218 (85%) | structural; "resolved" here only means a `componentNo` is present on the item |
| `MATERIAL_ROUTING` | 16,762 | 16,762 (100%) | structural |
| `ROUTING_MBOM` | 422,791 | 422,791 (100%) | every MBOM line's (material, routing variant) matches a staged Routing |
| `MBOM_COMPONENT` | 422,791 | 422,695 (99.98%) | 96 MBOM lines have no `Component No.` at all |
| `COMPONENT_RAW_MATERIAL` | 3,693 | **0 (0%)** | D4: exact `RawMaterial.code` match only — **no `RawMaterial` rows exist in this test database at all**, so this 0% is expected here, not a data-quality finding (see §5) |

## 4. What Task 9 would refuse to create, and why (D1/D2, computed read-only — nothing written)

This test database's `CableMaster` and `DrumMaster` tables are **empty** (this is an isolated
schema-only environment, never seeded with the organization's existing master data). In a real
deployment, whatever is already in those tables today would be **updated**, not blocked — this
section only describes genuinely **new** material and drum numbers.

| | Staged (non-duplicate) | Already in master (would UPDATE) | New (would attempt CREATE) |
|---|---:|---:|---:|
| Cables | 14,529 | 0 *(see caveat above)* | 14,508 |
| Drums | 1,639 | 0 *(see caveat above)* | 1,639 |

For every one of those "new" records, D1/D2 block the create outright, because the fields they
require have no source column in C2 at all:

| Data type | Missing field | Rows blocked |
|---|---|---:|
| Cable | `itemCode` | 14,508 |
| Cable | `customerCode` | 14,508 |
| Cable | `diameter` | 44 *(these 44 have a source value that failed to parse as a number, not a missing column)* |
| Cable | `weight` | 38 *(same — a parse failure, not an absent column)* |
| Drum | `barrel` | 1,639 (all) |
| Drum | `outerWidth` | 1,639 (all) |
| Drum | `innerWidth` | 1,639 (all) |
| Drum | `capacity` | 1,639 (all) |

In plain terms: **every single new drum and the overwhelming majority of new cables stay in
staging under this plan, exactly as D1/D2 intend** — none of this is silently defaulted or
invented. Nothing promotes until an admin maps `itemCode`/`customerCode` (cables) or
`barrel`/`outerWidth`/`innerWidth`/`capacity` (drums) in the Mapping step, per batch, or confirms
there is no mapping and the record stays staging-only.

## 5. Open questions for the user (not resolved by Tasks 1–8; please confirm before Task 9)

1. **Cable/Drum master is empty in every environment I can run this against.** Is there an existing
   `CableMaster`/`DrumMaster` seed (the "432 cables, 103 drums" figures mentioned for this
   project's demo stack) you want this review re-run against, so the update-vs-create split above
   reflects your real starting data rather than a from-scratch import? If so, point me at it and
   I'll re-run §4 only (it's a read-only query, a few minutes).
2. **`itemCode` and `customerCode` for 14,508 new cables**: do you have another source for these
   (an existing numbering scheme, a lookup table, a manual process) that Task 9 should be able to
   consult, or is the intended workflow genuinely "new C2 cables stay in staging until someone
   enters these two fields by hand per cable"?
3. **Drum `capacity`, and the `barrel`/`outerWidth`/`innerWidth` mapping (D2)**: C2 has no column at
   all for capacity. Is there a formula (e.g. derived from flange/width) your team already uses
   elsewhere in this codebase that Task 9 should offer as a suggested value for an admin to confirm
   per drum, or should every new drum wait for fully manual entry?
4. **5,768 `CABLE_DRUM_USAGE` relations don't resolve** (a cable's "Drums Used per Cable" row names
   a drum/LC type like `COIL` or a code that is not itself a Drum No. in the Drums sheet). Is this
   expected (coils/non-drum put-up types legitimately have no Drum Master row), or does it indicate
   the Drums sheet export is incomplete?
5. **`COMPONENT_RAW_MATERIAL` is 0% resolved only because this test database has no `RawMaterial`
   rows at all** — this needs re-running once there is real raw-material master data to compare
   against; it is not a statement that no C2 component numbers match real raw material codes.
6. **Negative values (7,092, mostly MBOM)**: confirm whether any of these represent a real
   business case (e.g. a correction/credit line) that should be accepted as-is, versus all of them
   being data-entry issues that should block promotion as errors rather than warnings.

## 6. Migration impact (the actual SQL that will run against the shared schema)

Already applied to this test database (Task 1, migration
`prisma/migrations/20261213090000_import_center_staging/migration.sql`), additive only:

- **18 new tables**: `ImportSourceFile`, `ImportSourceSheet`, `ImportSourceRow`,
  `SourceColumnMapping`, `ValidationIssue`, `ImportRelation`, `ImportProfile`, `CablePutUp`,
  `PutUpDrum`, `CableDrumUsage`, `DesignBom`, `DesignBomItem`, `Routing`, `ManufacturingBomLine`,
  `SourceMaterial`, `MasterSourceAttribute`, `ImportDatasetVersion`, `SourceCustomerGroupMapping`.
- **2 additive enum values**: `RecordStatus.REVIEW` (D5), `ImportKind.staged_workbook`.
- **1 new enum**: `ImportLifecycleStatus`.
- **16 additive columns** on the existing `ImportBatch` table (lifecycle/approval/fingerprint
  fields); nothing existing was dropped, renamed, or retyped.
- **1 partial unique index** (`ImportBatch_active_fingerprint_key`) enforcing the one-active-import-
  per-fingerprint rule (D6/Task 8), verified under a real concurrent-request race.
- **6 new permission rows** (`MASTER_DATA:IMPORT_BATCH:{CREATE,VIEW,APPROVE,EXECUTE,ROLLBACK}`,
  `MASTER_DATA:IMPORT_PROFILE:MANAGE`), granted to `SYSTEM_ADMINISTRATOR` (all),
  `TECHNICAL_OFFICE_MANAGER` (VIEW/CREATE/APPROVE), `COSTING_MANAGER` (VIEW).

No existing table's columns were dropped or retyped; no existing row was deleted or rewritten by
this migration. `D8` (`SourceMaterial`) and every C2 promotion-target table are deliberately **not**
foreign-keyed to `CableMaster` — confirmed by a direct schema query, not just by code review.

## 7. What this review does not cover yet

- Task 9's actual promotion transaction (writing confirmed-mapped fields into `CableMaster`/
  `DrumMaster`, writing `ImportRecordLink` before-images, activating `ImportDatasetVersion` for the
  structural tables) has not been built or run. Everything above is what Task 9 **would** do,
  computed read-only against the staged data.
- Task 10's concurrent-user load test (25/50/100 users) has not been run.
- The companion customer-assignment plan (mapping C2 Customer Group to `Customer`, bulk cable/drum
  assignment) has not been started.

---

## User sign-off

*(Filled in once the user has reviewed this document and replied. Task 9 does not start before
this section is filled in with their actual words, quoted, and a timestamp.)*
