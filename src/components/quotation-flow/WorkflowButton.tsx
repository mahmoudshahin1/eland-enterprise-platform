import React, { useCallback, useEffect, useState } from 'react';
import { GitBranch } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { quotationFlowApi, type QuotationFlowDetail } from '../../services/quotationFlowApiService';
import { Modal } from '../ui/Modal';
import { WorkflowPanel } from './WorkflowPanel';

const errorText = (e: unknown) => (e instanceof Error ? e.message : 'Could not load the workflow.');

/** Loads one quotation's flow while the Workflow window is open (mounted); opening another version reloads it. */
function useWorkflowDetail(inquiryId: string) {
  const { jwtToken } = useAuth();
  const [shownId, setShownId] = useState(inquiryId);
  const [detail, setDetail] = useState<QuotationFlowDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (!jwtToken) return;
    setError(null);
    try {
      setDetail(await quotationFlowApi.detail(jwtToken, shownId));
    } catch (e) {
      setDetail(null);
      setError(errorText(e));
    }
  }, [jwtToken, shownId]);
  useEffect(() => {
    void load();
  }, [load]);
  return { detail, error, openVersion: setShownId };
}

const WorkflowBody: React.FC<{ inquiryId: string }> = ({ inquiryId }) => {
  const { detail, error, openVersion } = useWorkflowDetail(inquiryId);
  if (error) return <p className="text-[14px] text-error-600" role="alert">{error}</p>;
  if (!detail) return <p className="text-[14px] text-muted">Loading the workflow…</p>;
  return <WorkflowPanel flow={detail} onOpenVersion={openVersion} />;
};

/**
 * The Workflow button for Sales, the Technical Office and Costing: opens a window that shows where the quotation
 * came from, where it went at each step, who has it now, with the times and how long each step took.
 */
export const WorkflowButton: React.FC<{ inquiryId: string; label?: string; compact?: boolean; className?: string }> = ({
  inquiryId,
  label = 'Workflow',
  compact = false,
  className,
}) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        className={className ?? (compact ? 'eq-btn2 min-h-[34px] px-3 text-[13px]' : 'eq-btn2')}
        onClick={(e) => {
          e.stopPropagation();
          setOpen(true);
        }}
        data-testid="workflow-button"
        title="Where this quotation came from, where it went and who has it now"
      >
        <GitBranch className={`${compact ? '' : 'mr-1 '}inline h-4 w-4`} aria-hidden />
        {/* On a list row (`compact`) only the picture shows; the word stays for screen readers. */}
        <span className={compact ? 'sr-only' : undefined}>{label}</span>
      </button>
      <WorkflowModal inquiryId={inquiryId} open={open} onClose={() => setOpen(false)} />
    </>
  );
};

/** The Workflow window alone, for a screen that opens it from a menu. */
export const WorkflowModal: React.FC<{ inquiryId: string; open: boolean; onClose: () => void }> = ({ inquiryId, open, onClose }) => (
  <Modal open={open} onClose={onClose} title="Workflow" widthClassName="max-w-5xl">
    {open && <WorkflowBody inquiryId={inquiryId} />}
  </Modal>
);
