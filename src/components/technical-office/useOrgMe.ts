import { useEffect, useState } from 'react';
import { fetchOrgMe, type OrgMeView } from '../../services/orgStructureApiService';

/** The signed-in user's Technical Office scope (null until loaded or when the call is refused). */
export function useOrgMe(token: string | null): OrgMeView | null {
  const [me, setMe] = useState<OrgMeView | null>(null);
  useEffect(() => {
    let cancelled = false;
    if (!token) return undefined;
    fetchOrgMe(token)
      .then((view) => {
        if (!cancelled) setMe(view);
      })
      .catch(() => {
        if (!cancelled) setMe(null);
      });
    return () => {
      cancelled = true;
    };
  }, [token]);
  return me;
}
