/**
 * The data of the manager's Assign screen: the cards (one summary read), one page of the merged list
 * for the chosen card, source and filters, and Assign for both kinds of row.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { flowErrorMessage, quotationFlowApi } from '../../services/quotationFlowApiService';
import { assignCustomCableRequestApi } from '../../services/customCableRequestApiService';
import { technicalOfficeDashboardApi, type AssignPage, type AssignRow, type AssignSource, type AssignView } from '../../services/technicalOfficeDashboardApiService';
import { useAssignSummary } from '../dashboard/useDashboardData';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { filterKey, filterQuery, type FlowFilterValue } from './ToFlowModel';

export const ASSIGN_PAGE_SIZE = 25;
export const ASSIGN_REFRESH_MS = 30_000;
const ASSIGN_TOPICS = [liveTopics.quotations, liveTopics.requests];

export function useAssignScreen(token: string, view: AssignView, source: AssignSource | '', filter: FlowFilterValue) {
  const summary = useAssignSummary();
  const [page, setPage] = useState(1);
  const [data, setData] = useState<AssignPage | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ticket = useRef(0);

  const load = useCallback(
    async (p: number) => {
      if (!token) return;
      const mine = ++ticket.current;
      setLoading(true);
      setError(null);
      try {
        const q = filterQuery(filter);
        const next = await technicalOfficeDashboardApi.assignList(token, {
          view,
          source,
          page: p,
          pageSize: ASSIGN_PAGE_SIZE,
          search: q.search,
          region: q.region,
          priority: q.priority,
          customer: q.customer,
          refNo: q.refNo,
          dateFrom: q.dateFrom,
          dateTo: q.dateTo,
          salesUserId: q.salesUserId,
          engineerId: q.engineerId,
          hasAttachments: q.hasAttachments,
        });
        if (mine === ticket.current) setData(next);
      } catch (e) {
        if (mine === ticket.current) setError(flowErrorMessage(e, 'The list could not be loaded.'));
      } finally {
        if (mine === ticket.current) setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, view, source, filterKey(filter)]
  );

  useEffect(() => {
    setPage(1);
    void load(1);
  }, [load]);
  useLiveRefresh(ASSIGN_TOPICS, () => void load(page), { fallbackMs: ASSIGN_REFRESH_MS, enabled: Boolean(token) });

  const goTo = (p: number) => {
    setPage(p);
    void load(p);
  };
  const refresh = async () => {
    await Promise.all([summary.refresh(), load(page)]);
  };

  /** Sales: the path's Assign step; VIP: each request of the row still with the office. */
  const assign = async (row: AssignRow, engineerId: string, comment: string) => {
    try {
      if (row.kind === 'SALES' && row.inquiryId) {
        await quotationFlowApi.runAction(token, row.inquiryId, { action: 'assign', targetUserId: engineerId, ...(comment ? { comment } : {}) });
      } else {
        for (const id of row.requestIds) await assignCustomCableRequestApi(token, id, engineerId);
      }
    } catch (e) {
      throw new Error(flowErrorMessage(e, 'Assign did not go through.'));
    } finally {
      await refresh();
    }
  };

  return { summary, data, loading, error, page, goTo, refresh, assign };
}
