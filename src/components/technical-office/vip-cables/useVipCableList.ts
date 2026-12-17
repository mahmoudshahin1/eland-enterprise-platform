import { useCallback, useEffect, useMemo, useState } from 'react';
import { listCustomCableWorkbench, type CustomCableRequestDto } from '../../../services/customCableRequestApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import { filterVipGroups, groupVipRequests, type VipBuildPhase } from '../../../domain/cableLibrary/vipCableGroups';

/**
 * The VIP Custom Cables list: the caller's Technical Office requests (an engineer's own, a manager's whole
 * office), grouped by inquiry, with a phase filter and a search.
 */
export function useVipCableList(token: string) {
  const [requests, setRequests] = useState<CustomCableRequestDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [phase, setPhase] = useState<VipBuildPhase | 'ALL'>('TO_BUILD');
  const [query, setQuery] = useState('');

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      setRequests((await listCustomCableWorkbench(token, 'technical_office')).requests);
    } catch (e) {
      setError(flowErrorMessage(e, 'Your VIP custom cables could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const groups = useMemo(() => groupVipRequests(requests), [requests]);
  const visible = useMemo(() => filterVipGroups(groups, phase, query), [groups, phase, query]);
  const counts = useMemo(
    () => ({
      ALL: groups.length,
      TO_BUILD: groups.filter((g) => g.openCount > 0).length,
      WAITING: groups.filter((g) => g.waitingCount > 0).length,
      DONE: groups.filter((g) => g.doneCount > 0).length,
    }),
    [groups]
  );

  return { groups, visible, counts, loading, error, phase, setPhase, query, setQuery, load };
}
