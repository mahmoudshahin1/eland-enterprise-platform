import { useEffect, useState } from 'react';
import { fetchOrgMe, type OrgMeView } from '../../services/orgStructureApiService';

/** The signed-in user's Technical Office scope, with whether it is still loading and why it failed. */
export interface OrgMeState {
  me: OrgMeView | null;
  loading: boolean;
  /** The refusal or network error of GET /api/org/me (null when it loaded, is loading, or there is no token). */
  error: unknown;
}

/** GET /api/org/me with its loading and error states (screens that must not guess while it loads use this). */
export function useOrgMeState(token: string | null): OrgMeState {
  const [state, setState] = useState<OrgMeState>({ me: null, loading: Boolean(token), error: null });
  useEffect(() => {
    let cancelled = false;
    if (!token) {
      // As before this hook had states: a token that goes away keeps the last scope read (nothing is loading).
      setState((s) => (s.loading || s.error ? { ...s, loading: false, error: null } : s));
      return undefined;
    }
    setState((s) => ({ ...s, loading: true, error: null }));
    fetchOrgMe(token)
      .then((view) => {
        if (!cancelled) setState({ me: view, loading: false, error: null });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ me: null, loading: false, error: error ?? new Error('Request failed.') });
      });
    return () => {
      cancelled = true;
    };
  }, [token]);
  return state;
}

/** The signed-in user's Technical Office scope (null until loaded or when the call is refused). */
export function useOrgMe(token: string | null): OrgMeView | null {
  return useOrgMeState(token).me;
}
