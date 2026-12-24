import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import {
  listSalesUsersApi,
  listSalesWorkbenchApi,
  salesActionApi,
  type SalesDetailDto,
  type SalesRequestDto,
} from '../../services/salesWorkbenchApiService';
import type { SalesAction } from '../../domain/salesWorkbench';
import type { SalesStatusCounts } from '../../domain/salesStatusGroups';

const DONE: Record<SalesAction, string> = {
  assign: 'Request assigned.',
  take: 'Request taken.',
  release: 'Request released.',
  mark_won: 'Marked as won.',
  mark_lost: 'Marked as lost.',
  return_to_costing: 'Returned to Costing.',
  return_to_technical_office: 'Returned to Technical Office.',
};

/** List, counts, Sales users and guarded actions of the Sales workbench (errors carry the server message, e.g. the 409 lock text). */
export function useSalesWorkbench(onCounts?: (counts: SalesStatusCounts) => void) {
  const { jwtToken } = useAuth();
  const [requests, setRequests] = useState<SalesRequestDto[]>([]);
  const [counts, setCounts] = useState<SalesStatusCounts | null>(null);
  const [salesUsers, setSalesUsers] = useState<Array<{ userId: string; name: string }>>([]);
  const [canAssign, setCanAssign] = useState(false);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  /** Loads the list; `quiet` (a live refresh) keeps the current rows on screen instead of a loading state. */
  const load = useCallback(async (quiet = false) => {
    if (!jwtToken) return;
    if (!quiet) setLoading(true);
    try {
      const data = await listSalesWorkbenchApi(jwtToken);
      setRequests(data.requests);
      setCounts(data.statusCounts);
      setCanAssign(data.canAssign);
      onCounts?.(data.statusCounts);
      setError(null);
      setForbidden(false);
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status === 403) setForbidden(true);
      else setError(err instanceof Error ? err.message : 'Could not load the Sales requests.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken, onCounts]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!jwtToken) return;
    listSalesUsersApi(jwtToken).then(setSalesUsers).catch(() => setSalesUsers([]));
  }, [jwtToken]);

  /** Runs one action; resolves with the refreshed detail or null when it failed (the message is in `error`). */
  const act = useCallback(
    async (id: string, action: SalesAction, body: { userId?: string; reason?: string } = {}): Promise<SalesDetailDto | null> => {
      if (!jwtToken) return null;
      setBusyId(id);
      setError(null);
      setNotice(null);
      try {
        const detail = await salesActionApi(jwtToken, id, action, body);
        setNotice(DONE[action]);
        await load();
        return detail;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'The action failed.');
        await load();
        return null;
      } finally {
        setBusyId(null);
      }
    },
    [jwtToken, load]
  );

  return { token: jwtToken, requests, counts, salesUsers, canAssign, loading, forbidden, error, setError, notice, busyId, load, act };
}
