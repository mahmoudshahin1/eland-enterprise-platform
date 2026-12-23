# R13 end of round: old tests follow today's screens, full regression, full click-through

Branch: `wip/r13-10b-sales-order-revisions` (the last of the stacked branches). No product code changed in this block; only tests and click-through steps.

## What was changed

Owner decisions **O34** and **O37**: the older checks were brought to today's screens. Nothing was deleted, skipped or loosened; where a screen changed, the check now looks for what the screen shows today and still checks the same thing.

| Where | What the screen does today | What the check now does |
|---|---|---|
| `CostPreview.dom.test.tsx` (O34), cases 5 and 8 | Costing done stays on when the preview finds problems; the note starts with `ALARM:`; pressing opens the confirm dialog | Asserts the button is on, the note, that nothing is sent before the dialog is confirmed, and that the note returns to normal after Refresh |
| `roleLandingAndMenu`, `navigationWiring.dom`, `managerPages.dom` | Technical Office manager tabs: Home, Incoming, Cable import. Engineer tabs: My Work, Quotation box, Packing data, Cable import, VIP Custom Cables | Expect those tab lists |
| `ToQuotationBoxes` | The Costing hub, Procurement and Planning boxes are keyed by the Late rule too (step 6L) | The source patterns say so |
| Click-through `to.mjs`, `to2.mjs`, `fullPath.mjs` | The grid says "1 drum" / "2 drums"; a container plan is recorded by **Save plan** (after **Confirm stacking**) | Checks the words and presses Save plan |
| Click-through `costing.mjs` | The Containers tile reads "N × TYPE" | Reads that |
| Click-through `roles2.mjs` | The manager lands on Home and opens Incoming by its address; Home is checked last; Admin form labels are words; Costing tabs and the metals menu item; the Procurement answer is on the page's Tracker tab; the customer is not told when an engineer is assigned (owner decision of 18 Dec) and follows the request under Custom cable requests | The checks do those things (the assignment check is now a negative check plus a check that the request is listed with its stage) |
| Click-through `sales.mjs` | The list shows a loading line before its table; the catalog's Type (armour) filter lists the catalog's own values | Waits for the table or the empty line, comes back to its address from the home page, and compares the filter with the catalog |

## Results (real numbers)

| Check | Result |
|---|---|
| `CostPreview.dom.test.tsx` | 9 of 9 |
| The four older tests above | 45/45, 9/9, 15/15, 12/12 |
| Full regression, every file of `scripts/registered-tests.txt` (689 files, one at a time, isolated test database) | 5921 tests; 5781 passed and 65 failed before the four test updates above (7 of the 65 were those); **58 fail after**, in 33 files |
| The same 33 files on the base of the round (`deb26c1`, before any R13 work, same database) | 59 fail: the same files with the same counts (one file has one fewer failure on this branch). The 58 are not caused by R13; they are listed by file in the report |
| Full click-through, default order, isolated e2e database | **984 of 988**. The 4 that fail are the Sales dashboard checks "SM3": the number on a card and the rows of the list it opens differ (see Needs Ehab) |
| `tsc --noEmit` | 42 errors, the same set as the baseline (none in changed files) |
| `npm run check:secrets`, `npm run check:design` | pass |

## Review items applied after the end-of-round runs

- Step 7A, two more items (see `R13-07.md`): the packing choices follow the engineer rule, and the verifier of a drum or container safety version is stored as the user id with the name looked up from it. Applied on the 7A branch and merged forward through the whole stack. Merging them forward showed one call site in the container study that passed the view function straight to `map`; fixed on the 8A branch (26 of 26 study database tests) and merged forward again.
- Rechecked on the last branch: `tsc` 42 errors (the baseline set); every packing and container study test (all pass); the Packing steps of the click-through 97 of 97. The full regression and the full click-through were not rerun after these small changes.

## Not done and open

1. **The fresh-database baseline-versus-final comparison is the mandatory gate** before the final production-readiness review, before R13-9 and R13-10 are approved. It was not run: the standing instruction was to defer it and never to reset `energya_dev` or any shared database. It needs an isolated, newly created database.
2. The 4 SM3 checks stay failing on purpose until a decision is made (Needs Ehab 1).

## Needs Ehab

1. **Sales dashboard against the Sales list.** For a Sales manager who has regions assigned, a card's number and the rows of the list its Show button opens differ (card 1 / list 2, 1 / 4, 3 / 7, 4 / 6 in the e2e data). Decide which is meant; the code comment of the dashboard says the list a card opens shows its number. Not changed.
2. The customer portal's "request sent" text still says the customer is notified when an engineer is assigned; the owner decided on 18 Dec that they never are. The text is in the protected customer folder; not changed.
