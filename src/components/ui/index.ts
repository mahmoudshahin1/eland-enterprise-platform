/**
 * Energya Connect shared UI / design-system layer (Phase 2 foundation).
 *
 * The look is shape A (docs/design/SHAPE_A.md): which component to use for what, with examples.
 *
 * Usage:
 *   import { Button, Card, StatCard, Stepper } from '../ui';
 */
export { Button } from './Button';
export type { ButtonProps, ButtonVariant, ButtonSize } from './Button';

export { Card } from './Card';
export type { CardProps } from './Card';

export { StatCard } from './StatCard';
export type { StatCardProps, StatCardIcon } from './StatCard';

export { Badge, StageDot, StatusBadge, statusToTone } from './Badge';
export type { BadgeProps, BadgeTone, StatusBadgeProps } from './Badge';

export { Row, RowList, RowNumber } from './Row';
export type { RowProps, RowListProps } from './Row';
export { rowTone } from './rowTone';
export type { RowTone, RowState } from './rowTone';
export { Picture, PICTURES } from './Picture';
export type { PictureName } from './Picture';
export { Steps } from './Steps';
export type { StepItem } from './Steps';
export { OrderJourneyBar } from './OrderJourneyBar';
export { KeyFacts } from './KeyFacts';
export type { KeyFact } from './KeyFacts';

export { Table, THead, TBody, Tr, Th, Td } from './Table';

export { Field, Input, Select, Textarea } from './Form';
export type { FieldProps } from './Form';

export { Modal, ModalHeader, Drawer } from './Modal';
export type { OverlayProps } from './Modal';
export { FormModal } from './FormModal';
export { FormGroup } from './FormGroup';

export { PageHeader } from './PageHeader';
export type { PageHeaderProps, Breadcrumb } from './PageHeader';

export { Tabs } from './Tabs';
export type { TabsProps, TabItem } from './Tabs';

export { MobileBottomNav } from './MobileBottomNav';
export type { MobileBottomNavProps, MobileNavItem } from './MobileBottomNav';

export { CableCrossSectionIcon, WoodenDrumIcon } from './icons';


export { Stepper, resolveStepperState } from './Stepper';
export type { StepperProps, StepperStep, StepperStageState } from './Stepper';

export { VersionLabel, QuotationVersionLabel } from './VersionLabel';
export type { VersionLabelProps } from './VersionLabel';

export { ActionBar, actionButtonClass } from './ActionBar';
export type { ActionBarAction, ActionKind } from './ActionBar';


export { PermissionState } from './PermissionState';
export type { PermissionStateProps } from './PermissionState';

export { EmptyState } from './EmptyState';
export type { EmptyStateProps } from './EmptyState';

export { ErrorState } from './ErrorState';
export type { ErrorStateProps, ErrorStateKind } from './ErrorState';

export { LoadingState } from './LoadingState';
export type { LoadingStateProps } from './LoadingState';

// Re-export the official brand logo so the design system has one entry point.
export { BrandLogo } from '../BrandLogo';
export * from './NoticeDialog';
