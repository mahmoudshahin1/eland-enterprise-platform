# Questions for the Departments

Date: 2026-12-13. Each question names its decision id and the sheet of `Unmatched-Records.xlsx` (confidential; ask IT for the file). Until you answer, the affected records are simply kept on hold; nothing is changed in the master data.

## Technical Office

| # | Question | Decision | Sheet |
|---|---|---|---|
| T1 | Who will enter the item code and customer code for the 14,099 cables, and in what order (cables with a BOM first)? Please use the two empty columns in the sheet. | DR-02 | New Cables |
| T2 | For the 617 cables matched by description only, may we show the candidate codes for you to confirm one by one? Several cables share a description. | DR-02 | Potential Cable Matches |
| T3 | Should the Engineer be allowed to change cable master data, or should the Engineer propose and the Manager approve? | DR-03 | none |
| T4 | For the 123 cables where weight or diameter differ between C2 and our master, we keep our master values and show the C2 values next to them. Is that acceptable, or should C2 win for some? | DR-04 | Cables With Differences |
| T5 | Are the 317 semi-finished cables and the 21 rows without a Material No. correctly left out of the cable master? | DR-05 | New Cables |
| T6 | Which row is correct for duplicated Material Nos (CS06, AO206F, TSS1)? What are the TPL rows and the "Rewinding" item? | DR-18 | New Cables |
| T7 | Customer-specific cable lists, customer item codes and the pinned BOM version: which do you need, and should staff be restricted to a customer's approved cables? | BD-C4, BD-C5, BD-C6 | none |

## Production

| # | Question | Decision | Sheet |
|---|---|---|---|
| P1 | Are "Air  Coils" (two spaces) and "Air Coils" the same packaging? | DR-10 | Unresolved Material-Drum Usage |
| P2 | Are length-specific coils such as "Air coil 100 m" separate packaging types? What are PSD3000, PWD09 and the LWD codes with a space? | DR-10 | Unresolved Material-Drum Usage |
| P3 | Do negative scrap percentages mean a yield factor? Are the 8 negative quantities co-products? | DR-16 | Negative Values |
| P4 | Should one customer be able to have its own drum choices for a given cable? | BD-C1 | none |

## Costing

| # | Question | Decision | Sheet |
|---|---|---|---|
| C1 | May the 6,680 negative scrap percentages be treated as valid yield factors? Until you answer, every BOM that contains one stays on hold (2,845 parent materials affected). | DR-16 | Negative Values |
| C2 | What should happen to the 396 negative element counts on wire lines? | DR-16 | Negative Values |
| C3 | Do you need scrap that differs by customer? If so, per customer or per customer and cable? | BD-C2 | none |

## Raw materials

| # | Question | Decision | Sheet |
|---|---|---|---|
| R1 | For the 573 raw components used in BOMs but missing from the raw material list: should they join it? What unit and which price source? | DR-13 | Components Not In RawMaterial |
| R2 | Is the C2 "Kind" column reliable (raw = purchased, semi = produced, finished = sold)? We do not rely on it today. | DR-12 | Components Not In RawMaterial |
| R3 | Should the 6 test raw materials (for example I8-RM-TEST-99) be removed before production? Not touched today. | DR-17 | none |
| R4 | The 451 raw rows never used in a BOM: keep, ignore or inactive? | DR-14 | none |

## Drum data

| # | Question | Decision | Sheet |
|---|---|---|---|
| D1 | Please provide barrel, outer width, inner width, capacity for 1,537 drums. The 1,530 in use come first. In what unit? | DR-07 | New Drums |
| D2 | May we use the C2 columns Core Diameter, Usable Width, Total Width and Max Load as barrel, inner width, outer width and capacity? They agree with our master for most but not all drums. | DR-07 | New Drums |
| D3 | Is "Air Coils" a drum or just a packaging type? Which flange applies? | DR-08 | New Drums |
| D4 | Is EWD2900-9 the same drum as EWD2900-8 renamed? We keep both for now. | DR-09 | App Drum Not In C2 |
