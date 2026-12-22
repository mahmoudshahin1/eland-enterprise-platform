/** R13-2 (D9): the UI_PILOT_R13 pilot component library's public surface — foundation only (see DesignPreviewPage). */
export { PilotProvider } from './PilotProvider';
export { Card, SolidCard } from './Card';
export { KpiHero, KpiChip } from './Kpi';
export { AreaTrend, RingGauge, Donut } from './Charts';
export type { DonutSlice } from './Charts';
export { DataTable } from './DataTable';
export type { DataTableColumn } from './DataTable';
export { PeriodSwitch } from './PeriodSwitch';
export type { PeriodOption } from './PeriodSwitch';
export { PageHeader } from './PageHeader';
export { StatusPill } from './StatusPill';
export type { StatusTone } from './StatusPill';
export { SkeletonCard } from './SkeletonCard';
export { ReadOnlyBanner } from './ReadOnlyBanner';
export { useUiPilotR13 } from './useUiPilotR13';
export type { UiPilotR13State } from './useUiPilotR13';
export { PILOT_MOTION_EASE, PILOT_MOTION_FAST_MS, prefersReducedMotion } from './motion';
