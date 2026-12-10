# Energya Quotation 1.0.0-rc8 — changes

rc8 answers the 19-screenshot review of rc7. One data migration (77 in total).

## Customer — Build via parameters (`/customer/build-cable`)

- **Validation of the original configurator is back**: the issue list ("Configuration not valid yet — n issues"),
  **Validate all fields** (shows every error, opens the sections with errors and jumps to the first one), red fields,
  each section marked **Complete** or **Needs attention**, the "Cleared because it no longer fits" notice, per-field
  warnings, released matches with **weight kg/km and Ø mm**, **Request custom cable anyway**, the construction line
  and the summary (family & voltage, conductor, screen & armour, sheath & CPR). Clicking an issue jumps to its field.
- **Add vs. Send**: "Add to inquiry" is only for released cables (they have a material number and a price). A new
  design shows why it cannot be added and goes through **Send N designs in one request**; it joins the inquiry as a
  line at once and is priced when released.
- **One quantity rule** (sidebar, Send-to-Technical-Office sheet, server):
  **Total length (m)** always; **Drums** and **Cutting (m)** optional. Drums × cutting fills an empty total. When
  drums × cutting ≠ total, a pop-up asks: change the total to drums × cutting, or keep the total and let Energya
  plan the drums. Live line under each cable: "3 drums × 2,000 m = 6,000 m" / "Energya plans the drums".
- **3D preview** of the current configuration in the sidebar; "Open in Cable Studio (3D)".

## Server — quantity of Technical Office lines

- `POST /api/inquiries/:id/technical-office-requests` accepts `totalLengthMeters`, `drums`, `cuttingLengthMeters`.
  The line stores **drums in `requestedQuantity`** (1 until planned), metres in `requestedLengthMeters`, cutting in
  `cuttingLengthMeters`, UoM `M`. Half plans and drums × cutting ≠ total are rejected (422). The legacy `quantity`
  (km) still works. Root cause of "15 km → 15 drums × 2,000 m = 30,000 m" removed.
- Migration `20261210090000_to_line_length_semantics`: TO lines that still had km in the drums column (no cutting,
  no schedule) are set to 1 drum, metres unchanged.
- Drum schedule cell: an unplanned line reads **To be planned** (was "1 × 15,000m (Wood Reel 220)").

## 3D cable model

- `src/domain/cable3d/cableLayerModel.ts`: one parametric model per cable from conductor, size, cores, class,
  voltage, insulation, screen, armour, sheath and colours (IEC 60502 build-up, IEC 60445 core colours). Every cable —
  existing or new — gets its model; it is rebuilt from the data, so it is never stale.
- `CableModel3D` (three.js, loaded on demand): stripped-back cut-away with stranded conductors, semicon layers, copper
  tape / wire screens, fillers, bedding, steel / aluminium wire or tape armour, glossy sheath; morphs smoothly on every
  change; drag to turn, scroll to zoom; layer legend; estimated Ø and weight (real values when a released cable is
  picked). Without WebGL a cross-section drawing is shown.
- **Cable Studio** rebuilt on the real configurator engine: the Construction panel uses the same options and
  catalog counts as Build via parameters; **Find a released match** runs the real catalog evaluation and lists the
  released cables with their Ø and weight; "Use this cable" / "Request this new design" hand over to Build via
  parameters.
- **TDS viewer**: interactive 3D model above the sheet. **TDS preview and PDF**: the cut-away is now drawn as lit 3D
  cylinders with elliptical cut faces, cores fanning out, armour lay and strand ends.

## Drum Schedule PDF (redesigned)

Navy header with quotation, customer, inquiry; summary cards (lines, drums, total length, cable weight, gross weight,
drum types); per line a 3D-style drawing of its main drum (flange Ø, width, barrel) next to the drum table: code,
type, drums, cutting, total, tolerance, max load, empty weight, **cable kg per drum**, **gross kg per drum**, **drum
fill %** (cutting ÷ maximum usable length for this cable, flange clearance and max load applied; red above 100 %);
drum marking box; notes; page numbers. Cable Ø / weight from the Cable Master, estimated (marked *) for new designs.

## Inquiry screens

- **Notices are centred pop-ups** (`NoticeDialog`): icon, title, message; successes close by themselves with a timer
  bar, warnings and errors wait for OK. Used for all inquiry messages, customer orders and the offer decision.
- **Select cable**: checkbox column, select all on the page, "n cables selected — Add n to this inquiry".
- **Cutting length & drum selection → Done**: when metres are left over or missing, a pop-up explains it and offers
  "Put the remaining m on drums" (same drum and cutting as the last row, a shorter drum for the remainder) or
  "Change the order total". OK applies it and closes once the plan is confirmed.
- New designs without Cable Master values use the estimated Ø / weight in the drum window (fill and weights shown).
- **TDS** column: when the TDS is the technical offer only the TDS PDF button is shown.
- **Delivery / port**: the approved Eland delivery combinations are loaded at every start (`LOAD_DELIVERY_MASTERS=1`).
- **Container study**: the best container (lowest freight, then fewest and fullest containers) is chosen
  automatically and follows every change of the drums; a manual choice switches this off ("Choose the best container
  automatically" brings it back). Drum weights use the estimated cable weight and the Drum Master dimensions, so drums
  share containers.
- Grand-total card readable (white on blue).

## Sales task

- **Offer readiness** checklist on top: delivery terms, released cables, drum plan, drum prices, costing, payment
  terms, offer issued, Sales Order — each with status and where to fix it.
- **Confirm Sales Order & send document** in one click (confirms the draft SO, then approves its document and e-mails
  it to the customer). The two ERP steps stay separate records (order booked / order acknowledgement sent).
- Secondary actions in **Other actions**, each with one line on when to use it (draft quotation, return to customer,
  confirm SO only, mark won, send back to Costing / Technical Office, mark lost).
- Costing warnings: one message per cause with **How to fix** (assumed drum plan → confirm drums; no drum price →
  Drum Master unit price).

## Sales orders

- SO lines show **length in km (m)** (were drum counts labelled "M"); the SO PDF orders in KM.
- Customer Sales orders: the selected order shows its lines (cable, ordered length, drums × cutting, amount).
- Quotation numbers always show their version (`QUO26-00001 V1`).

## E-mail

E-mail is built in and **off until configured**: `MAIL_TRANSPORT=smtp` + `SMTP_*`, or `MAIL_TRANSPORT=outlook` +
`MAIL_BRIDGE_TOKEN` with `scripts/outlook-mail-bridge.ps1` (the example file said `outlook-bridge`, which the server
never accepted). The log prints `[email] ON/OFF` at start. Mails stored while e-mail was off are never sent later.

## Tests

New: `src/domain/rc8Domain.test.ts`, `src/components/costing/costsheet/costWarnings.rc8.test.ts`, rc8 case in
`customCableRequestService.test.ts`; TDS and drum schedule PDF tests pass on the new drawings.
