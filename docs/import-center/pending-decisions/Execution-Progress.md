# Execution Progress

Date: 2026-12-13. Percentages are deliberately conservative. Basis: a phase counts as complete only when its deliverables exist, are tested in DEV, and nothing in it is waiting on another phase. Nothing has been imported into the application database.

| Phase | Scope | Status | % | Basis |
|---|---|---|---:|---|
| Task 8.5 | Final review: baseline reconciliation, matching against the application master, findings R-1..R-7, decision register | Done | 100 | Review package delivered and reviewed; reviewer decisions received |
| E1 | Technical fixes R-1 (source row link), R-2 (INFO issue), R-3 (target DB snapshot per batch), R-4 (`MATERIAL_DRUM_USAGE` / `MaterialDrumUsage`), R-5 (least-privilege grants) | Done in DEV | 100 | Commits 030e09f, d0f1b0a, 189fbaa, 7b5bff7, 5227bc8. Deployment to the application DB is not part of E1 and is in E4 |
| E2 | Pending-decisions folder: classification, business decisions, data quality, unmatched workbook, questions, audit template | Done by this delivery, awaiting reviewer | 90 | Documents written; 10% held back until the reviewer accepts the classification |
| E3 | Promotion engine (policy P1..P11), dry run, batch rollback | In progress | 30 | Policy defined and agreed. Code is being written in parallel. No dry run on the full data has been accepted and no rollback has been exercised on real volumes |
| E4 | Deployment of migrations and permission grants to the application DB; backup and restore test; first real import | In progress | 60 | Live DB: 6 migrations applied (108 finished), identity seed applied (142 permissions, 14 Import Center grants), masters unchanged (432/103/80), backup taken and verified, app health OK (section 8 of E4-App-DB-Readiness.md). Live worker replaced on 2026-12-14 by the branch worker (`energya-quotation:import-center-rc1`, claim filter by registered type), keyset-index migration applied (109 finished), masters unchanged, rollback container kept (see `E6-Worker-Swap.md`). Open: the live app is still rc8 (needs the same image before the Import Center UI/API is available), compose file not yet updated; first real import not started |
| E5 | Import Wizard UI (upload, mapping, review, dry run, approval, rollback) | Pending | 0 | Not started |
| E6 | Performance (425k-row MBOM, throughput, memory, concurrency) | Pending | 0 | Not started; the 425k-row workbook was not re-read for the investigations [UNVERIFIED] |

Overall: not reported as one number; with E3 to E6 open, the import cannot run on production data.

## What remains

1. Reviewer accepts the classification (E2).
2. Business answers: DR-02, DR-03, DR-07, DR-08, DR-13, DR-16 and BD-C1, C2, C4, C5, C6 (see `Business-Decisions.md`). DR-16 holds the largest share of BOMs.
3. Finish the promotion engine, dry-run report and batch rollback (E3); every dry run must be approved before execution (P10).
4. Deploy migrations and permissions, take and test a backup, then run the import (E4); fill in `Import-Audit.md`.
5. Build the Import Wizard (E5) and run performance tests (E6).
6. Open technical items: R-6 (test fixtures, no instruction given), R-7 (documentation only), BD-C3 and BD-C7 (snapshotting scrap and drum specs).
