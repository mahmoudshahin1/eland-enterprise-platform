import { useCallback, useEffect, useState } from 'react';
import { cableLibraryApi, type VipBuildGroup } from '../../../services/cableLibraryApiService';
import { flowErrorMessage } from '../../../services/quotationFlowApiService';
import type { CustomCableMatchPrefill } from '../../../domain/designBomCableMatch';
import { liveTopics } from '../../../domain/liveTopics';
import { useLiveRefresh } from '../../../services/live/useLiveRefresh';
import { fetchTeamEngineers } from '../../../services/orgStructureApiService';
import { useOrgMeState } from '../useOrgMe';

export interface VipEditor {
  requestId: string;
  prefill: CustomCableMatchPrefill | null;
  basedOn: string | null;
}

/**
 * The VIP Custom Cables build page's data: the inquiry's cables (requested parameters, rematch, history,
 * uploaded designs), the open cable editor, and one runner for every action so the page reloads after it.
 */
export function useVipCableBuild(token: string, groupKey: string) {
  const [group, setGroup] = useState<VipBuildGroup | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editor, setEditor] = useState<VipEditor | null>(null);
  // B1: an unheld cable is assigned by the Tech Lead or a supervisor (self-claiming is disabled on the server).
  // While GET /api/org/me or the engineer list loads the assign control shows nothing; a failed call is shown.
  const orgMe = useOrgMeState(token || null);
  const canAssign = Boolean(orgMe.me?.isSupervisor);
  const [engineers, setEngineers] = useState<Array<{ userId: string; name: string }>>([]);
  const [engineersSettled, setEngineersSettled] = useState(false);
  const [engineersError, setEngineersError] = useState<string | null>(null);
  useEffect(() => {
    if (!canAssign || !token) return undefined;
    let cancelled = false;
    setEngineersSettled(false);
    setEngineersError(null);
    fetchTeamEngineers(token)
      .then((list) => {
        if (!cancelled) setEngineers(list);
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setEngineers([]);
        setEngineersError(flowErrorMessage(e, 'The engineers you can assign could not be loaded.'));
      })
      .finally(() => {
        if (!cancelled) setEngineersSettled(true);
      });
    return () => {
      cancelled = true;
    };
  }, [canAssign, token]);
  const assignLoading = orgMe.loading || (canAssign && !engineersSettled);
  const assignError = orgMe.error ? flowErrorMessage(orgMe.error, 'Your Technical Office scope could not be loaded.') : engineersError;

  const load = useCallback(async () => {
    if (!token || !groupKey) return;
    setLoading(true);
    try {
      setGroup(await cableLibraryApi.vipGroup(token, groupKey));
    } catch (e) {
      setError(flowErrorMessage(e, 'The cables of this inquiry could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }, [token, groupKey]);

  useEffect(() => {
    setEditor(null);
    void load();
  }, [load]);

  // Live refresh (item 8): changes by others to this inquiry's (or request's) cables reload the page,
  // but not while an action runs or the cable editor is open.
  const liveTopic = groupKey.startsWith('request:') ? liveTopics.request(groupKey.slice('request:'.length)) : liveTopics.quotation(groupKey);
  useLiveRefresh([liveTopic], () => void load(), { enabled: Boolean(token && groupKey), paused: busy || editor !== null });

  /** Runs an action, shows its outcome and reloads the page's cables. */
  const run = async <T,>(done: string | ((result: T) => string), fn: () => Promise<T>, opts: { reload?: boolean } = {}) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await fn();
      setNotice(typeof done === 'function' ? done(result) : done);
      if (opts.reload !== false) await load();
      return true;
    } catch (e) {
      setError(flowErrorMessage(e, 'That step did not go through.'));
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** "Use this": the editor opens with the chosen cable's values (and its BOM where it has one). */
  const openFromCandidate = (requestId: string, source: Parameters<typeof cableLibraryApi.vipPrefill>[1], candidateId: string) =>
    run(
      'The cable editor is filled from the chosen cable. Give the new cable its own material number, check the values and save.',
      async () => {
        const res = await cableLibraryApi.vipPrefill(token, source, candidateId);
        setEditor({ requestId, prefill: res.prefill, basedOn: res.basedOn });
      },
      { reload: false }
    );

  return { group, loading, busy, error, setError, notice, setNotice, editor, setEditor, load, run, openFromCandidate, canAssign, engineers, assignLoading, assignError };
}
