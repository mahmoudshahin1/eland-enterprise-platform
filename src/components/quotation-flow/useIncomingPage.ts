/**
 * The data of the manager's Incoming page (R3): the engineers' load for the Assign dialog (one summary
 * read), one page of the merged list for the chosen status, due, type and filters, and the row steps:
 * Take (Sales) and Assign (both kinds of row).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { flowErrorMessage, quotationFlowApi } from '../../services/quotationFlowApiService';
import { assignCustomCableRequestApi } from '../../services/customCableRequestApiService';
import { technicalOfficeDashboardApi, type AssignDue, type AssignPage, type AssignReceived, type AssignRow, type AssignSource, type AssignView } from '../../services/technicalOfficeDashboardApiService';
import { useAssignSummary } from '../dashboard/useDashboardData';
import { liveTopics } from '../../domain/liveTopics';
import { useLiveRefresh } from '../../services/live/useLiveRefresh';
import { filterKey, filterQuery, isFlowConflict, type FlowFilterValue } from './ToFlowModel';
import { vipAssignOutcome } from './AssignModel';

export const INCOMING_PAGE_SIZE = 25;
export const INCOMING_REFRESH_MS = 30_000;
const INCOMING_TOPICS = [liveTopics.quotations, liveTopics.requests];

export interface IncomingQuery {
  view: AssignView;
  due: AssignDue | '';
  source: AssignSource | '';
  filter: FlowFilterValue;
  holder: string | null;
  sentBefore: string | null;
  received?: AssignReceived | '';
}

export function useIncomingPage(token: string, query: IncomingQuery) {
  const { view, due, source, filter, holder, sentBefore, received = '' } = query;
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
          due,
          source,
          page: p,
          pageSize: INCOMING_PAGE_SIZE,
          search: q.search,
          // The Technical Office lists have no "no region" filter (the Sales list's NONE).
          region: q.region === 'NONE' ? '' : q.region,
          priority: q.priority,
          customer: q.customer,
          refNo: q.refNo,
          dateFrom: q.dateFrom,
          dateTo: q.dateTo,
          salesUserId: q.salesUserId,
          engineerId: q.engineerId,
          hasAttachments: q.hasAttachments,
          holder: holder ?? undefined,
          sentBefore: sentBefore ?? undefined,
          received: received || undefined,
        });
        if (mine === ticket.current) {
          setData(next);
          // The server stops at its deepest page: show the page it served.
          if (next.page !== p) setPage(next.page);
        }
      } catch (e) {
        if (mine === ticket.current) setError(flowErrorMessage(e, 'The list could not be loaded.'));
      } finally {
        if (mine === ticket.current) setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [token, view, due, source, filterKey(filter), holder, sentBefore, received]
  );

  useEffect(() => {
    setPage(1);
    void load(1);
  }, [load]);
  useLiveRefresh(INCOMING_TOPICS, () => void load(page), { fallbackMs: INCOMING_REFRESH_MS, enabled: Boolean(token) });

  const goTo = (p: number) => {
    setPage(p);
    void load(p);
  };
  const refresh = async () => {
    await Promise.all([summary.refresh(), load(page)]);
  };

  /**
   * Sales: the path's Assign step. VIP: each request of the row the workflow lets be assigned; every
   * one is tried, and a partial result says which requests did not move and why.
   */
  const assign = async (row: AssignRow, engineerId: string, comment: string) => {
    try {
      if (row.kind === 'SALES' && row.inquiryId) {
        try {
          await quotationFlowApi.runAction(token, row.inquiryId, { action: 'assign', targetUserId: engineerId, ...(comment ? { comment } : {}) });
        } catch (e) {
          throw new Error(flowErrorMessage(e, 'Assign did not go through.'));
        }
        return;
      }
      const ids = row.assignableRequestIds;
      const failures: Array<{ requestNumber: string; message: string }> = [];
      for (const [i, id] of ids.entries()) {
        try {
          await assignCustomCableRequestApi(token, id, engineerId);
        } catch (e) {
          failures.push({ requestNumber: row.requestNumbers[row.requestIds.indexOf(id)] ?? `Request ${i + 1}`, message: flowErrorMessage(e, 'not assigned') });
        }
      }
      const outcome = vipAssignOutcome(ids.length, failures);
      if (!outcome.ok) throw new Error(outcome.message ?? 'Assign did not go through.');
    } finally {
      await refresh();
    }
  };

  /** Take a Sales quotation from the box; a conflict (someone took it first) says so in plain words. */
  const take = async (row: AssignRow) => {
    if (!row.inquiryId) return;
    try {
      await quotationFlowApi.runAction(token, row.inquiryId, { action: 'take' });
    } catch (e) {
      throw new Error(isFlowConflict(e) ? `Someone else took ${row.number} first.` : flowErrorMessage(e, 'Take did not go through.'));
    } finally {
      await refresh();
    }
  };

  return { summary, data, loading, error, page, goTo, refresh, assign, take };
}
