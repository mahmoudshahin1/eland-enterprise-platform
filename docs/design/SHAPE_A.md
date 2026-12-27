# The approved look (shape A)

Approved by the owner on 26 December 2026. One look for every screen: staff, customer and VIP. This page says which
shared piece to use for what. If a piece exists here, use it; do not draw a second one in a screen.

## Before you start on a screen

1. Keep the data, the API calls, the permissions and every `data-testid`. The look changes, the work does not.
2. Colours, corners and letters come from the tokens. After merging older code run
   `node scripts/design/applyShapeA.mjs`: it moves old class names to the new ones and changes nothing else.
3. `npm run check:design` must pass. It stops hex colours in class names, square or odd corners, capitals, wide spacing.

## Tokens (`src/index.css`)

| For | Use |
| --- | --- |
| Text | `text-ink`, quieter `text-muted`, a link `eq-link` |
| The page and a card | the page is `bg-brand-surface`, a card is white with `border-line` |
| Corners | card `rounded-panel` (16), button `rounded-btn` (20), field `rounded-field` (11), chip `rounded-chip`, dialog `rounded-dialog` |
| Late, and nothing else | `text-late`, `bg-late-tint` |
| Returned | `text-returned`, `bg-returned-tint` |
| Close to its limit | `text-near`, `bg-near-tint` |
| Procurement, copper | `text-copper`, `bg-copper-tint` |
| Font | Figtree everywhere, from our own server (`public/fonts`). Sentence case, 14px body, 13px labels, nothing under 12px |

## Which piece for what

| On the screen | Piece | From |
| --- | --- | --- |
| Top of a page: path, title, one main button | `PageHeader` (stands on the page, no box) | `components/ui` |
| Group of fields or facts | `Card` (`title`, `subtitle`, `action`) | `components/ui` |
| Facts about a record | `KeyFacts` | `components/ui` |
| List of quotations, orders, cases, requests as a table | `<Table raised>` and `<Tr tone={rowTone({ late, returned, … })}>` | `components/ui` |
| The same list as cards or lines | `RowList`, `Row`, `RowNumber` | `components/ui` |
| Any other table | `Table`; a figure column takes `numeric` | `components/ui` |
| State of a record | `StatusBadge`, `Badge tone="late" / "returned" / "near"` | `components/ui` |
| Steps of a quotation, request or order | `Steps`; customer orders `OrderJourneyBar` | `components/ui` |
| Buttons | `Button`: `primary` once on a screen, then `secondary`, then `tertiary` | `components/ui` |
| Fields | `Field`, `Input`, `Select`, `Textarea` | `components/ui` |
| Tabs | `Tabs` | `components/ui` |
| Dialog, side panel | `Modal`, `Drawer` | `components/ui` |
| Empty, error, no access | `EmptyState`, `ErrorState`, `PermissionState` | `components/ui` |
| Number card on a dashboard | `DashboardStatCard` with `picture`, `tone`, `turn` | `components/common` |
| Realistic icon (dashboards and card titles only) | `<Picture name="…" />` | `components/ui` |

## Dashboard shapes (`components/dashboard/DashboardCharts.tsx`)

Each question has its own shape, so two cards beside each other never look alike.

| Question | Shape |
| --- | --- |
| Where do the quotations wait now | `StageTiles` |
| Open against late, or who holds what | `Ring` |
| How many each person or group has | `BarList` |
| How the total splits, on one line | `StackedBar` |
| How many days something waited | `DayPage` with `dayPage(days, allowed)` |
| What came in and went out, day by day | `DayTable` |
| A count over many days | `ColumnTrend` |
| How much is finished | `DoneMeter` |

Put a chart in `ChartFrame`: it gives the title and the "Show table" switch. A department always has its own colour:
`DEPARTMENT_COLORS` (Sales, Technical Office, Procurement, Costing).
A dashboard shows its reader's own department only.

## The page frame (`components/layout`)

The header strip runs across the top. The side menu stands under it on the left: open with icons and names, or closed
with icons only, and it stays as that user left it on this device. On a phone it is a drawer, and customers also have
the bottom bar. Screens draw nothing of this themselves.

## Row motion

Rows of a `RowList` and of a raised `Table` lean slightly after the pointer. `startRowMotion()` runs once in the staff and customer shell (`App.tsx`), not yet in the V2 shells;
a screen only uses the shared row. A dialog opened from a row belongs outside the list. It is off for people who asked their device for less motion.

## 3D and hover effects

| What the design does under the pointer | Use |
|---|---|
| A quotation, order or case row lifts, leans and takes the light | `eq-row` with `data-tone` (or `RowList`, a raised `Table`) |
| A day calendar leans | `DayPage` inside a `button` |
| A key figure card lifts | `eq-panel eq-lift eq-stat` (or `FigureCard`) |
| A 3D drawing in a page head: cable (cart), containers, drums master | `<Art3D kind="cable" />`, `"ship"`, `"drums"` from `components/ui/art3d/Art3D` |

Pages use the whole window: no `max-w-*` with `mx-auto` around a page. `.eq-main` gives the margins.

## Words

Screen text is English and in sentence case. Write what the person can do or must know. No internal codes, no API or
table names.
