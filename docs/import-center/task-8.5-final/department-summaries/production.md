# Production: unresolved drum and coil usage

Workbook: `Task-8.5-Review-Workbook.xlsx` (local file). Tags: [VERIFIED_DB], [VERIFIED_SOURCE], [INFERENCE], [PENDING_BUSINESS].

## The issue

The sheet "Drums Used per Cable" is a historical log of which drum or coil each material was packed on (17,979 rows). It covers every material, not only finished cables: for example row 2 is a 3.14 mm aluminium wire on drum PWD620-1. It also contains legacy codes that are not in the current material list. [VERIFIED_SOURCE] We read this as a historical or legacy usage log. [INFERENCE]

12,211 rows link to a drum; 5,768 do not. Per your instruction these stay pending; nothing was assigned or changed.

## Evidence

| Group | Rows | Detail | Tag |
|---|---:|---|---|
| Identifier differs only in spacing | 5,206 | `Air  Coils` with two spaces (5,203) versus the drum `Air Coils`; `EWD800 -2` versus `EWD800-2` (3). The double space is in the Excel file itself | [VERIFIED_DB] [VERIFIED_SOURCE] |
| Other packaging words | 397 | `Air coil 100 m` (392), `Air coil 90 m` (2), `Air coil 200 m` (2), `Cartoon Spool 100m` (1). No such drum exists | [VERIFIED_DB] |
| Other codes not in the drum list | 165 | `PSD3000` (118), `PWD09` (9), `LWD800 -1` (8), `D-بدون` (7), several `LWD...` codes. Close codes exist (for example `PSD3000-1`) but are NOT treated as the same | [VERIFIED_DB] |
| Total unresolved | 5,768 | 21 distinct drum values, 5,391 distinct materials | [VERIFIED_DB] |

## Decisions required

1. Is `Air  Coils` (two spaces) the same packaging as `Air Coils`? If yes, the source export should be corrected, or an agreed mapping recorded.
2. Are length-specific coils (`Air coil 100 m`, `90 m`, `200 m`) separate packaging types that need their own entries, or the same as generic `Air Coils`?
3. For each of `PSD3000`, `PWD09`, `LWD800 -1`, `D-بدون` and the other LWD codes: which drum is meant, or is the drum no longer in use?
4. `EWD800 -2` (3 rows): confirm it is `EWD800-2`.
5. Confirm that this sheet is a log of all materials on drums (including wires and cores), so it is not used as a list of cables.

## Sheets to open

`5 Unresolved Cable-Drum Usage` (filter by Category, Original Drum Value), `10 Department Review Summary`, `13 Decision Register`.
