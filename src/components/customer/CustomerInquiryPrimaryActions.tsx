import React from 'react';
import type { ActionBarAction } from '../ui/ActionBar';
import { CustomerActionBar } from './CustomerActionBar';
import { customerInquiryPrimaryAction } from './customerInquiryDetailPresentation';

/**
 * The customer inquiry screen's actions on the shared ActionBar (item 10.2): one primary action, picked
 * by customerInquiryPrimaryAction; Save stays on the bar as a secondary; the rest sit in "More actions".
 * The props are unchanged, so CommercialInquiryDetail passes the same rules as before.
 */
export function CustomerInquiryPrimaryActions({
  canEdit,
  canSave,
  canCalculate,
  canApprove,
  canSendToSales = false,
  canCancel,
  canCopy,
  canCreateRevision,
  canDiscardRevision,
  calculateLabel,
  savingHeader,
  costingLoading,
  hasLines,
  onEdit,
  onSave,
  onCalculate,
  onApprove,
  onSendToSales,
  onCancel,
  onCopy,
  onCreateRevision,
  onDiscardRevision,
  editHidden = false,
  editBlockedReason,
  offerDecisionPending = false,
  offerActions = [],
  offerError = null,
}: {
  /** An issued offer waits for the customer's decision: its Accept is the screen's one primary action. */
  offerDecisionPending?: boolean;
  /** The offer decision's actions (customerOfferDecisionActions), shown while the offer waits. */
  offerActions?: ActionBarAction[];
  /** The offer decision's last error. */
  offerError?: string | null;
  /** Item 8: an approved or earlier version shows no Edit or Save at all. */
  editHidden?: boolean;
  /** Why Edit is disabled, shown on the button. */
  editBlockedReason?: string | null;
  canEdit: boolean;
  canSave: boolean;
  canCalculate: boolean;
  canApprove: boolean;
  canSendToSales?: boolean;
  canCancel: boolean;
  canCopy: boolean;
  canCreateRevision?: boolean;
  canDiscardRevision?: boolean;
  calculateLabel?: string;
  savingHeader: boolean;
  costingLoading: boolean;
  hasLines: boolean;
  onEdit: () => void;
  onSave: () => void;
  onCalculate: () => void;
  onApprove: () => void;
  onSendToSales?: () => void;
  onCancel: () => void;
  onCopy: () => void;
  onCreateRevision?: () => void;
  onDiscardRevision?: () => void;
}) {
  const primary = customerInquiryPrimaryAction({ offerDecisionPending, canCreateRevision, canSendToSales, canApprove, costingLoading });
  const calculateDisabled = !canCalculate || costingLoading || !hasLines;
  const calculateHint = !hasLines
    ? 'Add a cable line first.'
    : costingLoading
      ? 'The calculation is running.'
      : 'This version cannot be calculated now.';

  const actions: ActionBarAction[] = [
    // While an offer waits for the decision, Accept Offer (first of offerActions) is the one primary action.
    ...(offerDecisionPending ? offerActions : []),
    // The one primary action. `tour` keeps the product tour's anchors (tourSteps.ts) on these buttons.
    {
      id: 'inquiry-copy-to-new-version',
      label: 'Copy to new version',
      kind: primary === 'copy_to_new_version' ? 'primary' : 'secondary',
      hidden: !canCreateRevision,
      onClick: onCreateRevision,
    },
    {
      id: 'inquiry-send-to-sales',
      tour: 'inquiry-send-to-sales',
      label: 'Approve & Send to Sales',
      kind: primary === 'send_to_sales' ? 'primary' : 'secondary',
      inMenu: primary !== 'send_to_sales',
      hidden: !(canSendToSales && !costingLoading),
      onClick: onSendToSales,
    },
    {
      id: 'inquiry-quotation-approve',
      tour: 'inquiry-quotation-approve',
      label: 'Approve Quotation',
      kind: primary === 'approve' ? 'primary' : 'secondary',
      inMenu: primary !== 'approve',
      hidden: !canApprove,
      onClick: onApprove,
    },
    {
      id: 'inquiry-calculate',
      tour: 'inquiry-calculate',
      label: costingLoading ? 'Processing…' : calculateLabel || 'Calculate',
      kind: primary === 'calculate' ? 'primary' : 'secondary',
      inMenu: primary !== 'calculate',
      disabled: calculateDisabled,
      hint: calculateDisabled ? calculateHint : undefined,
      onClick: onCalculate,
    },
    // Save stays on the bar (secondary) so typed header changes are one click from being kept.
    {
      id: 'inquiry-save',
      label: savingHeader ? 'Saving…' : 'Save',
      kind: 'secondary',
      hidden: editHidden,
      disabled: !canSave || savingHeader,
      hint: !canSave ? 'There are no unsaved changes.' : undefined,
      onClick: onSave,
    },
    {
      id: 'inquiry-edit',
      label: 'Edit',
      inMenu: true,
      hidden: Boolean(canCreateRevision) || editHidden,
      disabled: !canEdit,
      hint: !canEdit && editBlockedReason ? editBlockedReason : undefined,
      onClick: onEdit,
    },
    {
      id: 'inquiry-cancel',
      label: 'Cancel',
      kind: 'danger',
      inMenu: true,
      disabled: !canCancel,
      hint: !canCancel ? 'This inquiry cannot be cancelled now.' : undefined,
      onClick: onCancel,
    },
    { id: 'inquiry-discard-revision', label: 'Discard Revision', inMenu: true, hidden: !canDiscardRevision, onClick: onDiscardRevision },
    { id: 'inquiry-copy', label: 'Copy', inMenu: true, disabled: !canCopy, onClick: onCopy },
  ];

  return <CustomerActionBar title="Inquiry actions" testId="customer-inquiry-actions" actions={actions} error={offerError} />;
}
