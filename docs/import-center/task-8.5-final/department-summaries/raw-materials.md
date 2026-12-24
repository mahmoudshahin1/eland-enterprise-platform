# Raw materials: can the All Materials sheet feed the RawMaterial master?

Workbook: `Task-8.5-Review-Workbook.xlsx` (local file). Tags: [VERIFIED_DB], [VERIFIED_SOURCE], [INFERENCE], [PENDING_BUSINESS].

## The issue

The bills of materials name 3,693 distinct components. The earlier review reported 0 resolved against raw material master, but that compared with a test database holding 3 test rows. Against the real application master (80 rows: 74 official plus 6 test leftovers) 74 components match exactly. [VERIFIED_DB] You asked us to investigate All Materials (29,628 rows) as a source; nothing was created or promoted.

## Evidence

C2 gives each material a "Kind": finished 16,933, provision 5,594, semi 4,362, raw 2,739. [VERIFIED_SOURCE]

| Proposed category (our reading) [INFERENCE] | Rows |
|---|---:|
| Finished cable | 16,741 |
| Other (provision: dies and tooling) | 5,594 |
| Semi-finished | 4,287 |
| Packaging or drum | 1,638 |
| Raw material candidates | 1,098 (647 used in BOMs, 451 never used in a staged BOM) |
| Unclear | 270 |

BOM components by outcome [VERIFIED_DB]:

| Outcome | Components |
|---|---:|
| Raw, exists in the application RawMaterial (exact code) | 74 (60,751 DBOM lines, 143,179 MBOM lines) |
| Raw, but no application RawMaterial row | 573 |
| Semi-finished (must not become raw material) | 3,008 |
| Packaging or drum | 18 |
| Unclear | 20 |

The realistic ceiling is about 647 purchasable components (74 + 573). The C2 export gives code and description but not unit of measure (required), price, supplier or copper/aluminium class. 6 of the 80 application rows are test leftovers (I8-RM-TEST-99, I11-RM-COPPER, I12-RM-COPPER-01, I13D..., I13E-RM-CU, I13F-RM-CU).

## Decisions required

1. Is C2 "Kind" the authority (raw = purchased, semi = produced, finished = sold, provision = tooling)? Its meaning is inferred, not documented. [PENDING_BUSINESS]
2. Should the 573 raw components used in BOMs but not in the master be added, with which unit of measure and which price source?
3. The 451 raw rows never used in a BOM: keep, ignore, or mark inactive?
4. Confirm the 5,594 provision rows (dies and tooling) are out of scope.
5. The pseudo-item "Rewinding" (used in 250 lines): a service, not a material?
6. Drum-type rows (1,639, Kind raw) stay with the drum master; confirm.
7. Who supplies copper/aluminium classification?
8. Remove the 6 test rows from the application database before production?

## Sheets to open

`6 All Materials Types`, `7 Suspected RawMaterials`, `8 Unresolved Component-RawMat`, `12 Technical Findings` (R-6), `13 Decision Register`.
