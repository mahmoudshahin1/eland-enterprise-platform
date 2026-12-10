# Energya Quotation 1.0.0-rc7 — changes

Built on rc6. No database migration (still 76 migrations); Docker / standalone setup unchanged (Alpine image,
postgres:18-alpine, port 3860, DB_HOST_PORT=5434, SEED_TEST_ACCOUNTS=1, prebuilt dist).

## Customer portal: the four canvas pages replace the old ones (old code deleted)

| Canvas board | Route | New file | Removed |
|---|---|---|---|
| 1b · Build via parameters | `/customer/build-cable` (`?inquiry=<id>` from an inquiry) | `customer/BuildViaParametersPage.tsx` (+ send-to-Technical-Office sheet) | embedded legacy configurator on this page |
| 6 · Submit & contract → live order | inquiry tab **Submit & contract** (step 6) | `inquiry-quotation/VipContractStep.tsx` | `ContractTypePickerModal.tsx`, `VipOrderSubmittedTrackingView.tsx` |
| Custom cable requests | `/customer/cable-requests` | `customer/CustomerCableRequestsPage.tsx` (grouped cards / table + message panel) | `CableRequestViews.tsx`, `CableRequestMessagesDrawer.tsx`, `CableRequestStepper.tsx` |
| Sales orders · production · shipments · statement | `/customer/sales-orders` | `customer/CustomerOrdersPage.tsx` | `common/SalesOrders.tsx` |

* Build via parameters: 7 collapsible sections, every list shows how many released cables still match
  (`POST /api/cables/evaluate` with `withFacets`), result card (configuration required / existing / new / invalid),
  "My selection" (released → inquiry, new designs → ONE Technical Office request with quantity + cutting per line).
* Orders page reads `GET /api/sales-orders/customer-tracking` (orders + release stage + work orders + container plan
  + finance statement). MES / carrier / ERP feeds are not connected: the page says so instead of showing fake data.

## Inquiry & quotation

* "Add Cable Line" modal = the Product Catalog table (Material No., description, voltage, conductor, size, cores,
  standard, TDS, View, Add) with the catalog filters; **Build via Parameters** opens the new page for that inquiry.
* Cable Master TDS is attached as the line's technical offer automatically (on add / material change / approve /
  issue, and back-filled when staff open older inquiries): no more "Missing Offer" for a cable whose TDS exists.
* Default columns: Tech. Status hidden (14 of 15 visible for customers).
* Drum schedule Gross Wt: empty-drum weight estimated from the drum size (same tare as the container study) when
  Drum Master has no empty weight; shown as "≈".
* Container study: header, 3D view and container count follow the SELECTED container type; "Optimal" stays a hint.
* Workflow status & lifecycle (`GET /api/inquiry-lifecycle/:id`, tab **Workflow**) on every inquiry, inside every
  sales order, and linked from Order release (`/internal/quotations?inquiry=<id>&tab=workflow`).
* Sales "New inquiry" opens RFQ intake (customer chosen from Customer Master) → same process, numbering and screens
  as a customer-created inquiry. Staff see the customer's six-step journey on VIP inquiries.
* Customer offer bar: never on a draft or a 0.00 offer, no longer sticky over the header. Issuing a 0.00 offer is
  refused by the server.
* Readable offer states ("Approved & issued · awaiting customer", …) and the hero gauge counts the four phases
  (Draft → Submitted → Approved → Order = 25 % each). An offer approved & issued by Sales marks "Approved".

## Work rules

* Managers never **Take** (Technical Office, Sales): they assign or work directly. Engineers / reps Take from the
  pool and see what is assigned to them (engineers now see the unassigned pool).
* Sales / Technical Office / Costing tasks open a full-screen task workspace (`ui/TaskWorkspace.tsx`): what to do
  now (sticky actions), section chips, facts in the middle, timeline and messages on the side.

## E-mail

* Every notification e-mail goes only to the people the step is addressed to — the same users who get the bell
  (role members of the next department, the assignee, or the customer's portal users). The fixed four-address team
  list is gone; `NOTIFICATION_EMAIL_CC` adds an optional monitoring copy. Order release hand-offs now notify Finance,
  Production planning, Sales and the customer at each step.
