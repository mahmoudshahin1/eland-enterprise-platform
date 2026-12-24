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
- [ ] 4B Notices (bell and e-mail) on every step; Planning and the Technical Office hear about a new Sales Order
- [ ] 5 Merge the 3F branch

Limits (owner): discount up to 15% (or the pricing rule's own limit); above it, or a price below cost, needs the Sales manager's
approval with a reason. Sales does not see the cost breakdown. No offer is issued with a cable whose price is zero.
Owner, later on 24 December: screens that exist are renamed or completed, not built again; before a new field or screen, check that
nothing does its job already; whatever is added is on the screen, not only in the API.

Decisions taken while building:
- Release: a cable must be chosen and its Cutting & Drums saved on every line (`linesReadyForCosting.ts`, page and server), because
  Costing done costs from them. The TDS is optional. On a quotation whose Urgent request was approved, Issue still asks for the
  uploaded TDS (owner decision D7); left for the owner.
- Costing: a cable with no BOM is saved with the alarm `BOM_MISSING`, cost 0, and cannot be approved or issued. A cable whose BOM
  import found two weights for one material (73 of the 432 official cables) also stopped Costing done; it is costed on its current BOM,
  as every other costing screen does, with the alarm `BOM_CONFLICT`, which a Sales manager approves with a reason. The Costing done
  notice to Sales names every cable that still misses something.
- Send back to Costing (`return_to_costing`): after Costing done, the quotation's Sales owner or a Sales manager sends it back when the
  missing BOM or price is in. The unissued draft offer is removed, because its lines describe the old costing; Create draft makes it
  again with the same margin and discount. An issued offer is copied to a new version instead.
- Margin and discount: nothing on the quotation did this before (the pricing rules hold a margin and a discount limit; the Sales Order
  line has a printed discount; `requestedDiscountPercentage` was an API parameter with no field, not saved). They are saved on the
  quotation and on its lines (migration `20261231100000`). Margin is on the price: price = cost / (1 - margin). A line's value wins
  over the quotation's. Nothing entered: the pricing rule decides, as before. Copy to new version starts without them; Revise keeps them.
- Sales pages: the drums, container and workflow sections are the Technical Office's; old links to them open Replies & progress.
  My Quotations and My Orders are the existing lists with the Sales names; My Orders starts on the user's own orders for a
  representative (`mySalesOrders.ts`).
- Notices: every step already had its bell and e-mail (`quotationFlowNotifications.ts`). Added: the Sales owner hears that the pricing
  is approved, and the Technical Office hears about a Sales Order made from a quotation Sales made (Planning already did). VIP
  notices are unchanged. Real sending needs `MAIL_TRANSPORT` and the mail server's settings; without them mails stay in the outbox.
- Found on the full run (24 December) and fixed: the cost preview said Costing done would refuse a quotation it accepts when no
  Costing Estimate Setting is active (the line now says what is missing); "Where now" stayed on "waiting for the customer" after
  the customer accepted and after the Sales Order; the alarms list still asked for an approval on an issued offer; "Send to
  Costing" (a question) stood beside "Send back to Costing", so it is left out there and a question goes in the quotation chat.
  My Orders shows Sales the date, quotation, customer PO, number of cables and total, in place of the D365 and origin columns.
