# Standard quotation flow (Sales > Technical Office > Costing > Sales)

Branch `wip/standard-flow-01`, from `wip/cleanup-01` (`25ce6932`). The owner approved the plan on 24 December. No merge to `main`.
The VIP customer's pages and flow stay as they are.

## Checklist
- [ ] 1A Sales sends with the customer's data and at least one attachment; no cable line is needed
- [ ] 1B Technical Office: the TDS is optional at Release; a cable without one is named
- [ ] 1C Costing: a cable without a BOM is marked and does not stop Costing done
- [ ] 1D A Sales manager can approve a price that has alarms (the reason box shows)
- [ ] 1E The Sales page's totals: no fixed container freight, no metres counted as drums
- [ ] 2A Discount and margin on a line and on the whole quotation (server, migration, rollback note)
- [ ] 2B Discount and margin fields for Sales; the commercial offer uses them
- [ ] 3A Sales sees only its own sections (no cable editing, Technical Office or container screens)
- [ ] 3B My Quotations, My Orders
- [ ] 3C The path line on the Sales page
- [ ] 4 Full run with one account per department, e-mails kept in a local catcher
- [ ] 5 Merge the 3F branch

Limits (owner): discount up to 15% (or the pricing rule's own limit); above it, or a price below cost, needs the Sales manager's
approval. Sales does not see the cost breakdown. No offer is issued with a cable whose price is zero.

Decisions taken while building block 1:
- 1B: only Release changed. On a quotation whose Urgent request was approved, Issue still asks for the uploaded TDS (owner decision D7); left for the owner.
- 1C: a cable with no BOM is saved with the alarm `BOM_MISSING`, cost 0, and cannot be approved or issued. A cable whose BOM import found two
  weights for one material (73 of the 432 official cables) also stopped Costing done; it is now costed on its current BOM, as every other costing
  screen already does, with the alarm `BOM_CONFLICT`, which a Sales manager approves with a reason.
- The Costing done notice to Sales names every cable that still misses something.
