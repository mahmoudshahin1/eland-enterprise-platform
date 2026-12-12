# Import Center — test report

## Baseline (Task 0, recorded 2026-12-12)

Environment: an isolated local PostgreSQL 18 container (`eland-enterprise-platform-db`, port 5435,
volume `eland-enterprise-platform-devdb18`) with all 102 pre-existing migrations applied via
`npx prisma migrate deploy`, **no application seed run** (no `prisma/seed.ts`, no
`importAllMasters.ts`, no costing seed). This is deliberate: the shared demo stack the user is
already running (`energya-quotation-db`, port 5434) was never touched by this work.

Command: `npm test` (= `node scripts/runRegisteredTests.mjs`, 315 registered test files at the time
of this run).

| | Count |
|---|---|
| Test files run | 315 |
| Test files with at least one failure | 32 |
| Individual tests passed | 2,329 |
| Individual tests failed | 49 |

**All 32 failing files predate this work** (none of them are files this plan's Tasks 0–3 created or
modified). Spot-checked one in detail —
`src/server/approvedMasterDataImport.test.ts` fails on
`assert.ok(stamp.stamped >= 1)` because `CableMaster` is empty in this unseeded dev database (the
test expects official cables `10009487`/`10009492` to already exist, which only happens after
`importAllMasters.ts` has run once against real source data). The same root cause — missing seed
data, not a code defect — plausibly explains most of the other 31 failing files (several share the
`increment*.test.ts` naming pattern used for incremental features that assume seeded reference
data). This was not verified file-by-file; treat the 32/49 counts as **this environment's** floor,
not a statement that the branch has 49 genuine bugs.

**Regression floor going forward:** no test that passed in this baseline run may start failing
because of Import Center work. A currently-failing file remaining failing, for the same
already-diagnosed reason, is not a regression.

## Task 1 — staging schema, lifecycle, permissions

Run against the same dev database, after `npx prisma migrate deploy` applied the new
`20261213090000_import_center_staging` migration and `npx prisma migrate status` reported
"Database schema is up to date".

| File | Tests | Result |
|---|---|---|
| `src/server/importCenter/lifecycle.test.ts` | 7 | 7/7 pass (confirmed to genuinely fail first, with the module temporarily renamed away) |
| `src/server/importCenter/schema.persistence.test.ts` | 6 | 6/6 pass (one test had a real bug in its own assertion, found and fixed before the final run) |

`tsc --noEmit`: adding `RecordStatus.REVIEW` caused one new error in
`src/server/costingFormulaRepository.ts` (a hand-written literal type no longer covered every
`RecordStatus` value). Fixed with `narrowVariableStatus()`. Confirmed by diffing the full error
list before and after: exactly that one line changed, the same 51 pre-existing, unrelated `tsc`
errors remain untouched.

## Task 2 — file intake

| File | Tests | Result |
|---|---|---|
| `src/server/importCenter/fileIntake.test.ts` | 6 | 6/6 pass, including against the real `Energya_C2_Data_1_Cables_Drums.xlsx` and `Energya_C2_Data_3_MBOM.xlsx` files |
| `src/services/importFileSecurity.test.ts` (pre-existing, now registered) | 2 | 2/2 pass, unchanged behavior after extracting its ZIP-parsing into reusable, limit-parameterized helpers |

`tsc --noEmit`: zero new errors (diffed against the Task 1 run).

## Task 3 — streaming workbook reader and normalizers

| File | Tests | Result |
|---|---|---|
| `src/server/importCenter/normalize.test.ts` | 17 | 17/17 pass |
| `src/server/importCenter/workbookReader.test.ts` | 6 | 6/6 pass, including a full streaming count of the real MBOM sheet's 425,746 data rows with RSS growth measured under 300 MB (see note below) |

`tsc --noEmit`: zero new errors.

**Known, disclosed limitation found while building this (not assumed, discovered by running the
code against the real files):** exceljs's streaming `WorkbookReader` reports its emitted sheets as
`"Sheet1"`, `"Sheet2"`, ... (the physical `xl/worksheets/sheetN.xml` part names), not the names
declared in `xl/workbook.xml`. Real sheet names come from a separate, cheap metadata-only pass
(`XLSX.read(buffer, {bookSheets:true})`, which reads only `xl/workbook.xml` and never touches row
data) and are matched to exceljs's row-streaming output by position. This holds for all three real
C2 files (verified by a dedicated cross-check test comparing each sheet's first header cell against
its declared name) because none of their sheets were manually reordered in Excel after creation. If
a future workbook had reordered tabs, physical and declared order could diverge; this is called out
in `workbookReader.ts`'s own comments as something discovery (Task 4) should be able to catch via
its own header-confidence check, not something silently trusted.
