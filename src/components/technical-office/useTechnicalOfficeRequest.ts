import { useCallback, useEffect, useState } from 'react';
import {
  assignCustomCableRequestApi,
  getCustomCableDetailApi,
  transitionCustomCableRequestApi,
  type CustomCableDetailDto,
} from '../../services/customCableRequestApiService';
import { chaseRequestApi, escalateRequestApi, fetchSectionHeadDashboard, resolveEscalationApi } from '../../services/technicalOfficeV3ApiService';
import type { AssignableEngineer } from './TechnicalOfficeAssignControl';

export type RequestTransition = 'mark_cable_created' | 'approve' | 'return_to_engineer' | 'reject' | 'cancel';

const DONE: Record<RequestTransition, string> = {
  mark_cable_created: 'Submitted for Tech Lead approval.',
  approve: 'Approved and sent to costing.',
  return_to_engineer: 'Returned to the engineer.',
  reject: 'Request rejected.',
  cancel: 'Request cancelled.',
};

/**
 * Item 16: the request page's data and actions (S3), kept out of the page component. The API calls are
 * the same as before; only the reasons now come from the page's own reason box instead of a browser prompt.
 */
export function useTechnicalOfficeRequest(token: string | null, requestId: string, loadEngineers: boolean) {
  const [detail, setDetail] = useState<CustomCableDetailDto | null>(null);
  const [engineers, setEngineers] = useState<AssignableEngineer[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token || !requestId) return;
    setLoading(true);
    setError(null);
    try {
      setDetail(await getCustomCableDetailApi(token, requestId));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Request not found or inaccessible.');
    } finally {
      setLoading(false);
    }
  }, [token, requestId]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!token || !loadEngineers) return;
    fetchSectionHeadDashboard(token)
      .then((res) => setEngineers(res.engineers || []))
      .catch(() => setEngineers([]));
  }, [token, loadEngineers]);

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(done);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'The action did not complete.');
    } finally {
      setBusy(false);
    }
  };

  return {
    detail,
    request: detail?.request ?? null,
    engineers,
    loading,
    busy,
    error,
    notice,
    load,
    setError,
    setNotice,
    transition: (action: RequestTransition, reason?: string) =>
      run(() => transitionCustomCableRequestApi(token || '', requestId, action, reason), DONE[action]),
    assign: (engineerId: string) => run(() => assignCustomCableRequestApi(token, requestId, engineerId), 'Request assigned.'),
    chase: () => run(() => chaseRequestApi(token, requestId, 'Manual chase from S3'), 'Chase recorded.'),
    escalate: (reason: string) => run(() => escalateRequestApi(token, requestId, reason), 'Escalation opened.'),
    resolveEscalation: (note: string) => run(() => resolveEscalationApi(token, requestId, 'UNBLOCKED', note), 'Escalation resolved.'),
  };
}
