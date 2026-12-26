# Energya Connect — Shared UI / Design System (Phase 2 foundation)

This folder holds the shared pieces of the approved look (shape A, 26 December 2026). **Which piece to use for what:
`docs/design/SHAPE_A.md`.** Every screen uses these; a change here changes the whole app.

## Import surface

```ts
import { Button, Card, StatCard, Badge, Table, Field, Modal, PageHeader, Tabs, MobileBottomNav, Stepper, PermissionState, EmptyState, ErrorState } from '../ui';
```

## What's here

| Primitive | Notes |
| --- | --- |
| `Button` | `primary` / `secondary` / `tertiary` / `accent` per the UI Kit. |
| `Card` | White card with a light border and shadow, optional header/footer. |
| `StatCard` | **Re-export** of `DashboardStatCard` (one source of truth). |
| `Badge` / `StatusBadge` | Semantic tones; `statusToTone()` mirrors `CostingUiPrimitives.statusTone`. |
| `Table` (+ `THead`/`TBody`/`Tr`/`Th`/`Td`) | Calm table; `raised` with `Tr tone` for quotations, orders and cases. |
| `RowList` / `Row` / `RowNumber` | The same raised rows without a table. `rowTone()` picks the colour. |
| `Steps` | Steps of a quotation, request or order. |
| `Picture` | Realistic icon for dashboards and card titles. |
| `Field` / `Input` / `Select` / `Textarea` | Consistent form controls. |
| `Modal` / `ModalHeader` / `Drawer` | Overlays with a shared header. |
| `PageHeader` | Path, title, description and actions, on the page itself. |
| `Tabs` | Underline tab bar (controlled). |
| `MobileBottomNav` | Fixed bottom nav, `md:hidden`. |
| `Stepper` | Journey stages only (`not_started`…`complete`); never complete without artifact. **Unwired.** |
| `PermissionState` | Denied access copy. Does not replace `AccessRestricted`. **Unwired.** |
| `EmptyState` / `ErrorState` | Empty + honest `NOT_IMPLEMENTED` / `NOT_CONNECTED`. **Unwired.** |

## Design tokens

In `src/index.css` `@theme`; the shared classes (`eq-*`) are in `src/styles/shape-a.css`. Font: Figtree.

## Icons

Generic glyphs come from the already-installed **lucide-react**. Cable-specific
glyphs lucide lacks are bespoke 24×24 `currentColor` SVGs: `WoodenDrumIcon`
(reused from `common/`) and `CableCrossSectionIcon`.
