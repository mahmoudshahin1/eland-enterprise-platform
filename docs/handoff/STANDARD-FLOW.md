# Standard quotation flow (Sales > Technical Office > Costing > Sales)

Branch `wip/standard-flow-01`, from `wip/cleanup-01` (`25ce6932`). The owner approved the plan on 24 December. No merge to `main`.
The VIP customer's pages and flow stay as they are.

## Checklist
- [x] 1A Sales sends with the customer's data and at least one attachment; no cable line is needed
- [x] 1B Technical Office: the TDS is optional at Release; a cable without one is named
- [x] 1C Costing: a cable without a BOM is marked and does not stop Costing done
- [x] 1D A Sales manager can approve a price that has alarms (the reason box shows)
- [x] 1E The Sales page's totals: no fixed container freight, no metres counted as drums
- [x] 2A Discount and margin on a line and on the whole quotation (server, migration, rollback note)
- [x] 2B Discount and margin fields for Sales; the commercial offer uses them
- [x] 3A Sales sees only its own sections (no cable editing, Technical Office or container screens)
- [x] 3B My Quotations, My Orders
- [x] 3C The path line on the Sales page
- [x] 4 Full run with one account per department, e-mails kept in a local catcher
- [x] 4B Notices (bell and e-mail) on every step; Planning and the Technical Office hear about a new Sales Order
- [x] 5 Merge the 3F branch

Limits (owner): discount up to 15% (or the pricing rule's own limit); above it, or a price below cost, needs the Sales manager's
approval with a reason. Sales does not see the cost breakdown. No offer is issued with a cable whose price is zero.
Owner, later on 24 December: screens that exist are renamed or completed, not built again; before a new field or screen, check that
nothing does its job already; whatever is added is on the screen, not only in the API.

Decisions taken while building:
- Release: a cable must be chosen and its Cutting & Drums saved on every line (`linesReadyForCosting.ts`, page and server), because
  Costing done costs from them. The TDS is optional. On a quotation whose Urgent request was approved, Issue still asks for the
  uploaded TDS (owner decision D7); left for the owner.
- Release also refuses a piece longer than production makes, by line, with the limit Costing done checks (`productionLengthLimitM`); the
  automatic drum choice stays within it. VIP's drum choice is as before.
- Who reads what (26 December, `bomAccess.ts`, `lineAttachmentVisibility.ts`): the Technical Sheet is for the Technical Office, Costing and the
  administrator; costs and material prices for Costing and the administrator. Procurement reads the prices it gave, Sales the cost totals.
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
- No Costing Estimate Setting active: Costing done goes on, the line gets `ESTIMATE_SETTINGS_MISSING`, and a Sales manager approves with
  a reason. No Sales Order, agreement or release from a Sales quotation whose line has no cost or no price, on any route.
- The margin and discount Sales enters, and the texts that repeat them, are left out of every customer's answers, the VIP's included.
  A copy to a new version starts without them.
- Merged `wip/3f-01-bom-sales-vip-cost` (`9548541c`). Conflicts in `commercialProjection.ts` and `v2InquiryConfigurationRoutes.ts`: both rules kept.
- After Send back to Costing, the draft Sales makes again keeps its margin and discount and "Apply and price" is open at once.
- E-mail sending: one job per minute. A mail queued after that minute's job had run waited until another mail was queued (the Sales
  Order mails did, right after the customer's reply). It now gets the next minute's job, and after a full batch of 20 a mail that is
  due goes before one waiting for its retry.
- Approve pricing (owner, 24 December, after the first merge): a Sales manager is asked only when the discount is above the limit (the
  rule's own, else 15%), the price is below cost or under the rule's minimum margin (`MARGIN_BELOW_MINIMUM`), or the line has an alarm
  that needs a reason. Else the Price step confirms the price itself (`salesPriceNeedsManager`, mark `salesPricedBy.withinLimits`) and
  Sales issues it; no bell, no mail, no queue. A price made before this rule has no mark, so it waits for a manager until it is priced
  again. A returned offer needs a new Price. The legacy price route, the zero-price block, the region rule and VIP are unchanged.
- A returned cable (26 December, decision 4): a C2 file, a master number or an item of an attached list whose cable is on a line says so,
  with what differs, and updates that line or adds a new one as the engineer chooses (`quotationLineUpdate.ts`). The server compares the
  line again under the quotation's lock. Another length, weight or diameter takes the saved Cutting & Drums off; the container plan then
  reads as out of date. The upload the line used before leaves the approval queue.
- One approval queue (decision 5): Technical Office > Cable import lists uploads and the cables built on lines, with the quotation and the
  customer; the button on the line is the same decision. A Section Head (`technicalOfficeSectionHead.ts`) assigns, follows and decides for
  the own team only; without a team it is refused until an administrator sets one.

The whole flow again with pictures, on invented data and in one command: `docs/handoff/e2e/flowCheck/README.md`. What it found in the
application, and nothing is changed for yet, is in `docs/handoff/e2e/flowCheck/findings.mjs`.

Migrations on old data (24 December, local test database, invented customers): a database at `20261217000000` filled by the older app
version (`technical-office`, 7c01f16c) with 205 inquiries (ordinary and VIP; drafts, at each department, priced, issued, accepted,
rejected, cancelled) then took the 26 later migrations, `20261231100000_sales_margin_discount` included. Every row and every existing
column value (198 tables, 7,427 rows) stayed the same; the new columns are empty, so old quotations are priced as before. Every record
opens; every offer's price reads as stored. The migrations were applied with psql in order, not with `prisma migrate deploy`.
Rollback of the new one: the four `DROP COLUMN` lines in its file; the entered percentages are lost, prices stay.
