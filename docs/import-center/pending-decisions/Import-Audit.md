# Import Audit (template)

**No import into the application database has happened yet.** This document is a template. Fill it in after the real import, one section per batch. Do not pre-fill with dry-run figures; a dry run is not an import.

| Field | Value |
|---|---|
| Status | NOT IMPORTED |
| Last updated | 2026-12-13 (template created) |

## 1. Batch identity

| Field | Value |
|---|---|
| Batch number | |
| Source files and SHA-256 | |
| Profile and version | |
| Dry run batch / date / result | |
| Target database identity (name, host, port, snapshot recorded per batch) | |
| Backup file (path, size, checksum, restore test date) | |

## 2. People and approval

| Field | Value |
|---|---|
| Submitter | |
| Approver (must differ from submitter) | |
| Executor | |
| Approval date/time | |
| Permissions deployed to target before the run (yes/no, migration ids) | |

## 3. Results per entity

Reason codes are those assigned by the promotion policy (P8). Add one row per reason.

| Entity | Inserted | Updated | Held | Skipped | Reasons (code: count) |
|---|---:|---:|---:|---:|---|
| CableMaster (policy P1: expected 0 / 0) | | | | | |
| DrumMaster (policy P1: expected 0 / 0) | | | | | |
| RawMaterial (policy P1: expected 0 / 0) | | | | | |
| Cable source attributes (P4) | | | | | |
| Drum source attributes (P4) | | | | | |
| DBOM (per BOM) | | | | | |
| Routing / MBOM (per routing) | | | | | |
| Put-up to drum links (P7) | | | | | |
| Material drum usage (P7) | | | | | |
| Other | | | | | |

## 4. Quality gates

| Check | Result |
|---|---|
| Row counts reconcile (staged = inserted + updated + held + skipped) | |
| Master rows modified (must be 0) | |
| BOMs held for ERROR / DUPLICATE / NEGATIVE_VALUE / MISSING_REQUIRED | |
| BOMs promoted with status REVIEW | |
| Components flagged INFO (not in RawMaterial) | |

## 5. Performance

| Field | Value |
|---|---|
| Start / end time | |
| Duration | |
| Rows per second | |

## 6. Rollback

| Field | Value |
|---|---|
| Rollback available (batch level, administrator only) | |
| Rolled back? by whom / when / result | |
| Post-rollback master row counts equal pre-import snapshot | |

## 7. Sign-off

| Role | Name | Date |
|---|---|---|
| Technical Office Manager | | |
| System administrator | | |
