/**
 * Take and the row dialogs (Assign, Delegate, Return to box) of a Technical Office list, with the
 * one-line banner that says what happened. Shared by the engineer box and the live dashboard.
 */
import React, { useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { flowErrorMessage, quotationFlowApi, type FlowAction, type FlowListRow } from '../../services/quotationFlowApiService';
import { isFlowConflict } from './ToFlowModel';

const DONE_WORDS: Partial<Record<FlowAction, string>> = { assign: 'is assigned', delegate: 'is delegated', return_to_box: 'is back in the box' };

export function useFlowRowActions(token: string, afterChange: () => Promise<void> | void) {
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [takingId, setTakingId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ row: FlowListRow; action: FlowAction } | null>(null);

  const take = async (row: FlowListRow) => {
    setNotice(null);
    setError(null);
    setTakingId(row.inquiryId);
    try {
      await quotationFlowApi.runAction(token, row.inquiryId, { action: 'take' });
      setNotice(`You took ${row.inquiryNumber} V${row.versionNo}. It is now in My work.`);
    } catch (e) {
      setError(isFlowConflict(e) ? `Someone else took ${row.inquiryNumber} first.` : flowErrorMessage(e, 'Take did not go through.'));
    } finally {
      setTakingId(null);
      await afterChange();
    }
  };

  const dialogDone = async (action: FlowAction) => {
    const row = dialog?.row;
    setDialog(null);
    setError(null);
    if (row) setNotice(`${row.inquiryNumber} V${row.versionNo} ${DONE_WORDS[action] ?? 'is updated'}.`);
    await afterChange();
  };

  const banner = (
    <>
      {error && <ErrorState title="That step did not go through" message={error} next="The list was refreshed." />}
      {notice && !error && (
        <div role="status" className="border border-[#ccdcec] bg-[#f4f8fc] px-4 py-2.5 text-[13px] text-[#0050a2]">
          {notice}
        </div>
      )}
    </>
  );

  return {
    takingId,
    take,
    dialog,
    openDialog: (row: FlowListRow, action: FlowAction) => setDialog({ row, action }),
    closeDialog: () => setDialog(null),
    dialogDone,
    banner,
  };
}
