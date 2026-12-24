# Drum data: missing drum dimensions

Workbook: `Task-8.5-Review-Workbook.xlsx` (local file). Tags: [VERIFIED_DB], [VERIFIED_SOURCE], [INFERENCE], [PENDING_BUSINESS].

## The issue

The application drum master requires five measures per drum: flange, barrel, inner width, outer width and capacity. The C2 export carries only the flange directly. 102 of the 1,639 C2 drums already exist in the application (they are complete there). The other 1,537 need barrel, inner width, outer width and capacity from you. Per your instruction nothing is guessed. [VERIFIED_DB]

## Evidence

| Finding | Number | Tag |
|---|---:|---|
| Application drums | 103 | [VERIFIED_DB] |
| C2 drums with the same drum code and flange (already in the application) | 102 | [VERIFIED_DB] |
| New C2 drums missing all four dimensions | 1,537 | [VERIFIED_DB] |
| New drums actually used (in Drums Used per Cable or Put-up to Drums) | 1,530 | [VERIFIED_SOURCE] |
| Drum "Air Coils": all dimensions 0, so flange is also missing | 1 | [VERIFIED_SOURCE] |
| Application drum not in C2 (EWD2900-9) | 1 | [VERIFIED_DB] |

The C2 export has related columns (Core Diameter, Usable Width, Total Width, Max Load) shown side by side in the workbook. On the 102 drums already in the application we observed (not a rule):

| Application field | Looks like C2 column | Agrees on |
|---|---|---|
| barrel | Core Diameter | 102 of 102 |
| inner width | Usable Width | 101 of 102 (EWD2200-1: 900 versus 1200) |
| outer width | Total Width | 84 of 102 (18 differ, e.g. EWD1100-11: 1030 versus 1000) |
| capacity | Max Load | 99 of 102 (EWD2300-11, EWD2400-3, EWD2400-71 differ) |

[INFERENCE] These are observations for you to confirm or reject.

## Decisions required

1. Provide barrel, inner width, outer width and capacity for the 1,537 new drums, starting with the 1,530 in use, either as a sheet or as a confirmed rule.
2. If a rule is confirmed: may Core Diameter, Usable Width, Total Width and Max Load be used for barrel, inner width, outer width and capacity, given the exceptions above?
3. Drum "Air Coils": is it a drum at all, or a packaging type? If a drum, provide a flange.
4. Is EWD2900-9 a renamed twin of EWD2900-8 (identical measures in C2) or a separate drum?
5. 18 drum materials are used as BOM components (spool consumption): how should they be handled?

## Sheets to open

`2 DrumMaster Matching`, `4 Missing Drum Attributes` (C2 related columns appear as "Src: ...", application values as "App: ..."), `13 Decision Register`.
