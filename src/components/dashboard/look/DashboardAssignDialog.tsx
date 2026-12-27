import React from 'react';
import { quotationFlowApi, flowErrorMessage, type MarketRegion } from '../../../services/quotationFlowApiService';
import type { DashboardWorkRow } from '../../../services/dashboardStatesApiService';
import type { AssignRow } from '../../../services/technicalOfficeDashboardApiService';
import { AssignDialog } from '../../quotation-flow/AssignParts';
import { engineerChoices } from '../../quotation-flow/AssignModel';
import { useAssignSummary } from '../useDashboardData';

/** Assign and Reassign on the dashboard open the same window as on Incoming, with each engineer's open and late work. */
export const DashboardAssignDialog: React.FC<{
  token: string;
  row: DashboardWorkRow;
  onClose: () => void;
  onDone: (engineerName: string) => void;
}> = ({ token, row, onClose, onDone }) => {
  const summary = useAssignSummary();
  // The window suggests the least loaded engineer of the region, so it opens once the counts are here.
  if (!summary.data && !summary.error) return null;
  const marketRegion = row.marketRegion as MarketRegion | null;
  const asRow = { kind: 'SALES', number: row.number, customerName: row.customerName, marketRegion, requestIds: [], assigneeId: row.holderUserId } as unknown as AssignRow;
  return (
    <AssignDialog
      row={asRow}
      choices={engineerChoices(summary.data, { marketRegion, assigneeId: row.holderUserId })}
      onClose={onClose}
      onConfirm={async (engineerId, comment) => {
        try {
          await quotationFlowApi.runAction(token, row.inquiryId, { action: 'assign', targetUserId: engineerId, ...(comment ? { comment } : {}) });
        } catch (e) {
          throw new Error(flowErrorMessage(e, 'Assign did not go through.'));
        }
        onDone(summary.data?.engineers.find((e) => e.id === engineerId)?.name ?? 'the engineer');
      }}
    />
  );
};
