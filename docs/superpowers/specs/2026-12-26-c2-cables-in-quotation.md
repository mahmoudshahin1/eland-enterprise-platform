# C2 cables in the quotation: what the system must have

Agreed with the owner on 25 and 26 December 2026. Base branch: local `wip/c2-bulk-cables`, one step
on top of `origin/wip/standard-flow-01` (`5bf8ce72`). The steps to build it: [the plan](../plans/2026-12-26-c2-cables-in-quotation.md).
This file says **what must be there**. It does not design the screens: the building agent designs them in the app's existing look and
shows them to the owner for approval before connecting them (plan, Task 0).

## The path

1. Sales sends the quotation with attachments only.
2. Technical Office adds the cables on the quotation: numbers already in the Cable Master, or the BOM and TDS files made in C2.
3. Technical Office does cutting lengths, drums and the container study, then releases.
4. Costing sees cables, BOMs, drums, containers and prices, asks Procurement for a missing price, and finishes.
5. The quotation returns to Sales, who issues the offer and, on acceptance, the Sales Order.
6. At any time, beside this path, a Technical Office manager or Section Head presses **Add to master** for each new cable.

Nothing in steps 2 to 5 waits for step 6.

## Decisions (owner)

| # | Decision |
|---|---|
| D1 | No live link to C2 now. The link, when it comes, replaces only the file upload. |
| D2 | The system itself understands the BOM Excel, also when its layout changes. No external AI reads BOM files. |
| D3 | A cable not yet in the master never stops the quotation: not Release, not Costing done, not the offer, not the Sales Order. Only its entry into the Cable Master waits. |
| D4 | Technical Office managers and Section Heads may add to the master, also what they uploaded themselves. |
| D5 | If the BOM is changed at Add to master after pricing, the price stays and Costing and Sales see an alert. They decide whether to price again. |
| D6 | A file whose BOM differs from the master's: the engineer sees the difference and chooses. The quotation goes on with that choice. The master changes only when a manager or Section Head approves it, as a new version. |
| D7 | A missing material price is asked from Procurement with one button. The quotation stays at Costing. |
| D8 | Freight is its own line of the quotation at Costing, not spread on cables. |
| D9 | Our drum schedule stays; Packing Type and the drum's dimensions are added. The C2 drum schedule PDF is not read. |
| D11 | Tapes used by the m2 are priced by the kg, with the weight of one m2 of each tape. |
| D12 | Rules that may still change are changed on the Administration page and work at once on the server. Later they move to each department, where only its manager changes them. |
| D10 | Existing screens are completed; no duplicate screen is built. All screen text is English. The VIP flow does not change. Sales never sees a BOM. |

## Rules chosen in planning (the owner may change them)

- R0 On **Upload and add to master**, a change to a cable already in the master does not go in at once: it waits in the queue, where the
  difference is shown. New cables go in at once.
- R1 The same material several times in one BOM is added up (the sample has VI14 three times: 32.4 kg).
- R2 A material code we do not have enters marked new, with the file's description; it does not refuse the file. It is added to Raw
  Materials, without a price, when the cable is added. Costing sees it as a missing price.
- R3 The system suggests which Sales item and length a cable belongs to; the engineer confirms. No length found: the engineer types it.
- R4 **Return to engineer** needs a reason. It does not remove the cable from the quotation.
- R5 A cable added to the master becomes a shared cable, as the cable import does today.
- R6 Until a tape's weight per m2 is entered it is costed with an approximate one, by its thickness: 0.08 kg up to 0.20 mm, 0.10 up to
  0.35 mm, 0.16 above (owner, 26 December, to test the whole path). Costing sees a warning naming each. The approximation can be changed or
  turned off in Administration; off, the tape is left out and the offer needs a Sales manager. The figures come from suppliers' published
  data for similar tapes (0.5 mm about 160 g/m2, 0.25 mm about 100), not from Energya's supplier: **no real offer should rest on them.** 293 of the 432 official cables use 16 tapes
  by the m2, of 5 kinds by material and thickness (woven 0.15 and 0.24, non-woven 0.11 and 0.5, semi-conductive 0.5). A calculation from
  the official cable weights was tried and is not reliable: the weights must come from the supplier's data.
- R7 A new drum still needs approval before it is used, because its load limit is a safety matter. It enters through the existing
  Drums sheet of the cable import, and D4 applies: a manager or Section Head may approve their own. The owner did not object on 26 December; it works this way today.

## The reader

Built: `src/domain/cableLibrary/bomFileReader.ts` with its tests. Its rules:

- Reads every sheet by content, never by cell address or column order. Arabic and English labels. One or many cables per file.
- A cable number is 8 digits. A material line holds a material code, a quantity above zero and a unit (kg, m2, pcs) in its row or column header.
- Known codes come from Raw Materials. An unknown code in the same column as known codes, with a quantity and a unit, is kept and marked new.
- Row numbering (a constant step such as 10, 20, 30) is never a quantity. Price, scrap and position columns are never quantities.
- The kg lines are added up and compared with the cable weight written in the file; more than 3% apart needs a check.
- It never guesses: no unit, no weight, two columns that both fit, or a difference means **Please check** with the reason in words.

Results of the first trial version, 26 December (invented layouts made from the 432 official cables). The built one was measured again
on 8,629 cables: none read wrong and shown as right, no description from another cable; diameters checked on 1,082, none wrong:

| | Cables |
|---|---|
| Undamaged cables read (10,000 files) | 16,045 |
| Right, no question | 10,495 (65%) |
| Right, asked to confirm | 4,496 (28%) |
| Needs the engineer to correct it | 1,054 (7%) |
| Wrong but shown as right | 0 |
| Damaged on purpose (quantity x10 or /10, or an unknown code) | 1,938: 1,932 stopped, 6 shown with a note |

- With 40% of the codes hidden, 14,991 of 16,045 (93%) were still read right; every cable with a hidden code asked for a check.
- The owner's real file (10010362) reads completely: 11 materials, 248.3 kg against 248 written. With only our 74 official codes the
  8 others are marked new.
- **Limits.** Only one real file was tested. A small typing mistake (under 3% of the weight), or one in an m2 or pcs line, cannot be
  seen by the weight. The engineer's review stays.

## What each screen must have

### 0. Bulk upload: Technical Office, Cable import (built)

`/internal/technical-office?tab=cable-import`. All BOM Excel files and TDS PDFs together, or TDS PDFs alone for cables already in the
master, or the template (which also holds drums).

- **Upload** keeps them in the queue. **Upload and add to master** (managers, Section Heads) adds the new cables at once.
- **Not taken** lists each cable left out, with the reason. Cables whose only trouble is the weight can be taken as they are.
- Trial on an empty database: 432 BOM files and their TDS in one upload; 392 cables added, all 392 equal to the source, in about 13 seconds.
  The other 40 stopped because their written weight does not agree with their own materials.
- For the building agent: only the look may still be improved, and a progress count for the Excel files.

### 0b. Business rules: Administration, Platform settings (built)

- Switches: a quotation waits for the Cable Master (off); managers and Section Heads add their own uploads (on).
- Figures: BOM file weight difference (3%), shortfall with m2 materials (30%).
- Approximate tape weights: on or off, and one figure for each of three thickness ranges.
- Weight of one m2 of each tape, with the number of cables using it, those without a weight first. Every change is audited.
- To do later (D12): the same section in each department, for its manager.

### 1. Technical Office, quotation, Cables: Add cable (built: tab "C2 cables")
Existing: `TechQuoteAddCable` (All cables, Specs & Rematch, Upload files).

- One field that takes many master numbers at once (pasted from Excel, one per line or separated by commas or spaces).
- One place to drop all files together: BOM Excel files and TDS PDFs.
- After reading, a review list, one row per cable:
  - number, description, number of materials, weight in the file and weight added up, diameter, TDS file name or "No TDS";
  - state: **New cable**, **In master**, **In master, BOM differs**, **Please check** (with the reason in words);
  - Sales item (suggested, can be changed) and required length (suggested or typed);
  - open the row: the BOM with code, description, quantity, unit; new materials marked; quantity, unit and code can be corrected; the source file can be opened.
- For **BOM differs**: both BOMs side by side with added, removed and changed lines, and the choice **Use master BOM** / **Use file BOM**.
- Files that were not used, each with its reason. A TDS that matched no cable can be matched by hand.
- One button that adds all ready cables. Rows that still need something say what, and do not stop the others.

States to design: empty, reading, review, some rows need a check, adding, added, error, read-only (another engineer holds the quotation).

### 2. Technical Office, quotation, Cables: after adding (built, without the count on Release)
Existing: `TechQuoteCableGrid`.

- Each cable: number, description, length, tolerance, drums, TDS, and a mark **Not in master yet**, **New BOM waiting** or **Returned** (with the reason).
- The BOM can be opened from the row. Cutting, drums, container and Release work as for any cable.
- Release is open, and says how many cables are not in the master yet (information, not a stop).

### 3. Manager and Section Head: Add to master (built)
Existing: Cable import, Approval queue (`TechnicalOfficeCableImport`). The same action also from the quotation, for all its cables at once.

- Each waiting cable: number, description, quotation and customer, who uploaded it and when, new cable or changed BOM, TDS, new materials.
- The full BOM, and for a change the difference with the master.
- The BOM can be corrected before adding. A new material must have a description and a unit.
- **Add to master** (one, several, all) and **Return to engineer** with a reason.
- After adding: cable, BOM, TDS and new materials are each in their place in the master, and the quotation's mark disappears.

### 4. Costing: Cost preview (built)
Existing: `CostPreviewPanel`.

- As today: every cable's BOM with quantity, scrap, price and price state; drums; metal prices; exchange rates; totals.
- Mark **Not in master yet** on such a cable, and **New material** on its lines.
- Missing prices: beside typing a price, **Ask for price** for all or chosen materials, with an optional note. Then each shows Asked (when), Answered (price, by whom).
- Freight: containers, rate, total, as one line of the quotation, included in the quotation total. When it is not known it says so, never 0.
- Alert when a cable's BOM changed after pricing, with what changed, and **Price again**.

### 5. Procurement: price requests (built)
Existing: Procurement box.

- A list of open requests: material code, description, unit, quotation, asked by, when, note.
- Fields per material: price, currency, per tonne or per kg, supplier (optional). It applies from the quotation's date. One Save for several.
- **Cannot supply a price**, with a reason. Procurement sees no cost, margin or selling price.

### 6. Sales and Planning (built)
- Sales: the mark **Not in master yet** and the alert **The cable's design changed after pricing**. No material, no quantity.
- Sales Order and Planning: the mark **Not in master yet** on the line. It does not stop the order.

### 7. Drum schedule (screen and PDF, built)
- Added: Packing Type (Steel, Wooden, Wooden Fumigated), and flange x barrel x width of each drum.

### Notices (bell and e-mail, as existing steps)
- To managers and Section Heads: cables waiting for the master (one notice per upload). To the engineer: added, or returned with the reason.
- To Procurement: prices asked. To Costing: prices answered. To Costing and the quotation's Sales owner: BOM changed after pricing.
