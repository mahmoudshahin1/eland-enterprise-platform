import React from 'react';
import type { ActionBarAction } from '../ui/ActionBar';
import { CustomerActionBar } from './CustomerActionBar';
import { customerInquiryPrimaryAction } from './customerInquiryDetailPresentation';

/**
 * The customer inquiry screen's actions on the shared ActionBar (item 10.2): one primary action, picked
 * by customerInquiryPrimaryAction; every other action sits on the bar beside it
 * (no "More actions" menu), with Cancel set apart at the end.
 * The props are unchanged, so CommercialInquiryDetail passes the same rules as before.
 */
export function CustomerInquiryPrimaryActions({
  canEdit,
  canSave,
  canCalculate,
  canApprove,
  canSendToSales = false,
  sendToSalesLabel = 'Approve & Send to Sales',
  sendToSalesBlockedReason = null,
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
  onDiscard,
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
  /** An earlier (superseded) or cancelled version shows no Edit or Save at all. */
  editHidden?: boolean;
  /** Why Edit is disabled, shown on the button. */
  editBlockedReason?: string | null;
  canEdit: boolean;
  canSave: boolean;
  canCalculate: boolean;
  canApprove: boolean;
  canSendToSales?: boolean;
  /** An ordinary customer sends the request as it is, without Calculate and Approve. */
  sendToSalesLabel?: string;
  /** What is still missing before it can be sent, shown on the button. */
  sendToSalesBlockedReason?: string | null;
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
  /** Put the typed header back to the saved values; the page asks first. Shown only while there is something typed. */
  onDiscard?: () => void;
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
      id: 'inquiry-send-to-sales',
      tour: 'inquiry-send-to-sales',
      label: sendToSalesLabel,
      kind: primary === 'send_to_sales' ? 'primary' : 'secondary',
      hidden: !(canSendToSales && !costingLoading),
      disabled: Boolean(sendToSalesBlockedReason),
      hint: sendToSalesBlockedReason ?? undefined,
      onClick: onSendToSales,
    },
    {
      id: 'inquiry-quotation-approve',
      tour: 'inquiry-quotation-approve',
      // It opens the approval step further down; the approval itself is given there.
      label: 'Review and approve',
      kind: primary === 'approve' ? 'primary' : 'secondary',
      hidden: !canApprove,
      onClick: onApprove,
    },
    {
      id: 'inquiry-calculate',
      tour: 'inquiry-calculate',
      label: costingLoading ? 'Processing…' : calculateLabel || 'Calculate',
      kind: primary === 'calculate' ? 'primary' : 'secondary',
      disabled: calculateDisabled,
      hint: calculateDisabled ? calculateHint : undefined,
      onClick: onCalculate,
    },
    // Save stays on the bar (secondary) so typed header changes are one click from being kept.
    {
      id: 'inquiry-save',
      label: savingHeader ? 'Saving…' : 'Save',
      kind: 'secondary',
      // A locked version (sent to Sales or approved) has nothing to save: Edit makes a new version there.
      hidden: editHidden || Boolean(canCreateRevision),
      disabled: !canSave || savingHeader,
      hint: !canSave ? 'There are no unsaved changes.' : undefined,
      onClick: onSave,
    },
    { id: 'inquiry-discard', label: 'Discard', kind: 'secondary', hidden: editHidden || Boolean(canCreateRevision) || !canSave || !onDiscard, onClick: onDiscard },
    {
      // Owner decision (16 Dec): Edit is always offered until the sales order exists. On a version that was
      // sent to Sales or approved, it opens the new-version dialog (the change becomes V(n+1)).
      id: 'inquiry-edit',
      label: 'Edit',
      kind: primary === 'copy_to_new_version' ? 'primary' : 'secondary',
      hidden: editHidden,
      disabled: canCreateRevision ? false : !canEdit,
      hint: !canCreateRevision && !canEdit && editBlockedReason ? editBlockedReason : undefined,
      onClick: canCreateRevision && onCreateRevision ? onCreateRevision : onEdit,
    },
    { id: 'inquiry-discard-revision', label: 'Discard Revision', hidden: !canDiscardRevision, onClick: onDiscardRevision },
    { id: 'inquiry-copy', label: 'Copy as new inquiry', disabled: !canCopy, onClick: onCopy },
    // Cancel ends the inquiry, so it sits apart at the end of the bar.
    {
      id: 'inquiry-cancel',
      label: 'Cancel',
      kind: 'danger',
      pushRight: true,
      disabled: !canCancel,
      hint: !canCancel ? 'This inquiry cannot be cancelled now.' : undefined,
      onClick: onCancel,
    },
  ];

  // The offer decision asks for reasons, which only the shared bar does. Otherwise the actions stand in the page header:
  // the main one, Calculate and Save as buttons, the rest under More.
  const asHeader = !offerActions.some((action) => action.reason || action.render);
  const tucked = ['inquiry-edit', 'inquiry-discard-revision', 'inquiry-copy', 'inquiry-cancel'];
  return (
    <CustomerActionBar
      title="Inquiry actions"
      testId="customer-inquiry-actions"
      inHeader={asHeader}
      actions={asHeader ? actions.map((action) => ({ ...action, inMenu: action.kind !== 'primary' && tucked.includes(action.id) })) : actions}
      error={offerError}
    />
  );
}
