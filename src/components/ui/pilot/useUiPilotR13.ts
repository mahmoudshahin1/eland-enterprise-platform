/**
 * R13-2 (D9): whether the signed-in user sees the UI_PILOT_R13 pilot look, and their own switch. One-shot load
 * (this is a rendering preference, not live dashboard data): it does not need a polling refresh.
 */
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../../context/AuthContext';
import { httpClient } from '../../../api/httpClient';

export interface UiPilotR13State {
  /** The resolved switch: the admin kill switch first, then the user's own override, true by default. */
  enabled: boolean;
  /** The user's own override: true/false they set it, or null to follow the admin-wide default. */
  mine: boolean | null;
  /** The admin-wide default (the kill switch's current position). */
  default: boolean;
}

async function fetchUiPilotR13(token: string): Promise<UiPilotR13State> {
  return httpClient.get<UiPilotR13State>('/api/admin/platform/ui-pilot-r13', { token });
}

async function putUiPilotR13Mine(token: string, mine: boolean | null): Promise<UiPilotR13State> {
  return httpClient.put<UiPilotR13State>('/api/admin/platform/ui-pilot-r13/mine', { mine }, { token });
}

export function useUiPilotR13() {
  const { jwtToken } = useAuth();
  const token = jwtToken || '';
  const [state, setState] = useState<UiPilotR13State | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    fetchUiPilotR13(token)
      .then((s) => !cancelled && setState(s))
      .catch(() => !cancelled && setState(null))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [token]);

  const setMine = useCallback(
    async (mine: boolean | null) => {
      if (!token) return;
      const next = await putUiPilotR13Mine(token, mine);
      setState(next);
    },
    [token]
  );

  return { state, loading, setMine };
}
