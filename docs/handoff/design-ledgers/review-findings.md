# Reviewer findings (Opus). Part 1, commit 723473ee
Read in full: handover, SHAPE_A, E2-SCREENS, STANDARD-FLOW, checklist. Mockup opened (403 of 471 screens draw).
- Design copy incomplete: pages/a.js and pages/m.js are 404, so 68 screens (all a_*, m_*) are blank.
- VIP inquiry (draft, 1920): opened, layout close to design. Esc does not close More; outside click does.
- Register v_inquiries: Filters, Export Excel, Clear filters, card icons missing against the design.
- Version chip is in a monospace font (one font rule: Figtree).
- BLOCKER price: VIP Recalculate leaves the old offer. INQ26-00002, clicked Recalculate (200, "Calculation complete"): quotation lines/snapshots = (amount) + (amount) + (amount) = (amount); screen and current FinancialOfferSnapshot (26 Dec 20:07) still (amount), and "Approve & Send to Sales" is offered. Cause: financialOfferSnapshotRepository.ts ~684-698 reuses the offer when pins (snapshot ids) are equal, but snapshots are upserted in place, so ids never change. Line 3 unit price also shown = its 7.5 km total (old offer line).
- HIGH: Ordinary customer SO26-00009 (EXW): Products Subtotal "-", Sea Freight (40HQ) 0.00, Grand Total (amount).
- PASS: cutting window read-only on a locked inquiry (0 enabled inputs, Add/Delete off); Calculate/Save/Edit off there; TDS Download All gave 6 of 6 files; outside click closes More.
- MEDIUM: at 1440 the cable table is 1334 in 1066 px (1100: 726), row actions out of sight. No page overflow at 1440/1100/390.
- MEDIUM: cutting window has no role=dialog and Esc does not close it.
- LOW: 404 workflows/by-entity on every inquiry open; <p> inside <p> on Help & Support.

# Part 2, commit e835d575 (Standard flow first)
Opened by browser: t_incoming, t_quote + cutting window (QUO26-00012), c_box, o_procurement (both EMPTY), o_planning, s_home, s_new, s_quotations, squote (QUO26-00013). Pairs in review/cmp.
- HIGH t_quote: header not as design: 7 step buttons in a row + Release last and off; design = Release (primary), Hold, Send to Procurement, More. Progress bar card and "Quotation from Sales" card are squeezed into one box. Red filled "Rematch item lists" (red is for late only).
- MEDIUM t_cutting: Esc does not close it; shows two limits together ((amount) m longest piece, (amount) m maximum).
- MEDIUM c_box: no page title/breadcrumb, content touches the menu, menu differs; filters not a separate card. o_procurement/o_planning filters not in their own card.
- MEDIUM squote: 401 + 403 on destination ports for a Sales representative.
- Only INQ26-00002 has offer <> quotation of the 10 current offers (the one recalculated).
- Not tested: row tints and menus in the Costing/Procurement boxes (no rows); zip download (no file on any line).
- t_incoming: opened; search, VIP filter, More filters and the Assign window work by clicks; look matches (Status/Due/Region/Engineer are plain selects). NOT approved yet: the row "..." menu was not clicked (my script hit the profile menu, which does not close on Esc).
APPROVED SO FAR: none.

# Re-check, commit f8c87384 (27 Dec)
APPROVED (opened, clicked, pair saved): t_incoming, t_assign, t_quote, t_release, c_box, s_new, s_offer_approve, s_offer_ready, s_issued, s_reply, o_release (list only), v_inquiries, i_inquiry.
NOT APPROVED: ccost and c_done (layout), t_cutting (Esc after Save), order release steps o_po/o_finance/o_production (not opened).
Whole ordinary path by clicks: QUO26-00015 New Quotation > Send > Assign > Use this x2 > cutting saved; QUO26-00012 cutting > Release > Costing done > draft > price > manager approval > Issue > Approve offer > SO26-00010 ((amount) at every step, km lines 1 and 1).
Fixed and verified: VIP recalculation (amount) = quotation; line 3 unit (amount); EXW totals; ports 401/403 gone; customer cutting window is a dialog and closes on Esc; row menu.
MUST FIX before video: ccost header (Costing done primary, Calculate, Return, More; route bar; Versions/Progress/History below or closed).
LOWER: Esc ignored in TO cutting window right after Save; s_new says 3 of 3 while the region blocks Send; s_reply has optional PO and "Record reply" (design: required PO, "Approve offer"); order approval date shows 26 Dec at 01:13 on 27 Dec (UTC); key-fact icons, card icons, cable drawings missing.
