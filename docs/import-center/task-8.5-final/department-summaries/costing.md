# Costing: negative values in bills of materials

Workbook: `Task-8.5-Review-Workbook.xlsx` (local file). Tags: [VERIFIED_DB], [INFERENCE], [PENDING_BUSINESS].

## The issue

The import found 7,092 negative numbers in the design and manufacturing bills of materials. They were flagged as warnings and left exactly as they are. Neither sheet has a unit column. Per your instruction nothing was changed or reclassified. [VERIFIED_DB]

## Evidence

| Sheet | Column | Count | Tag |
|---|---|---:|---|
| DBOM Items | No. of Elements | 396 | [VERIFIED_DB] |
| MBOM | Scrap % | 6,680 | [VERIFIED_DB] |
| MBOM | Quantity | 8 | [VERIFIED_DB] |
| MBOM | Quantity incl. Scrap | 8 | [VERIFIED_DB] |
| Total | | 7,092 on 7,084 distinct rows | |

Patterns seen (our reading, not confirmed) [INFERENCE]:
- Scrap %: values from -85.934 to -0.016. In all 6,680 rows the Quantity is positive. In 6,679 the "Quantity incl. Scrap" equals Quantity x (1 + Scrap % / 100), so the numbers are consistent with each other and look like a yield gain rather than a typing error. Mostly Extrusion Insulation (4,835) and Bedding (821); mostly Compound, Additive and Conductor components.
- Negative Quantity (8 rows, all Compound or Additive such as VS02, SC01, XL08): may be returned material or by-products; three pairs sit on consecutive rows of the same operation.
- Negative No. of Elements (-1 in 392 rows, -6 in 4 rows): all Wire lines; 387 have no component number. May mark a deduction or replacement.
- 138 distinct components and 2,845 distinct parent materials are affected.

## Decisions required

1. Is a negative Scrap % ever a valid business case (yield gain)? If yes, should it be accepted as is, or capped at zero?
2. Are the 8 negative Quantity rows real co-products or returns, or errors to be corrected at source?
3. What does a negative No. of Elements on a Wire line (with no component) mean, and should those lines be corrected or removed at source?
4. Should negative values block promotion into the master data, or remain as warnings?
5. Which unit applies to MBOM quantities (the sheet has no unit column)?

## Sheets to open

`9 Negative MBOM Values` (the negative cell is highlighted; group by Sheet / Column / Issue; original columns follow as "Src: ..."), `10 Department Review Summary`, `13 Decision Register`.
