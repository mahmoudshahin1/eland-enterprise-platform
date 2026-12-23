import { useCallback, useEffect, useState } from 'react';
import { HttpError } from '../../../api/httpClient';

/** R13-7A: loads a packing / safety list and runs one change at a time; a refusal shows the server's own words. */
export function messageOf(e: unknown, fallback: string): string {
  if (e instanceof HttpError) {
    const body = e.body as { error?: string } | undefined;
    return body?.error || e.message || fallback;
  }
  return e instanceof Error && e.message ? e.message : fallback;
}

export function useLoaded<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const reload = useCallback(async () => {
    try {
      setData(await load());
      setError(null);
    } catch (e) {
      setError(messageOf(e, 'The list did not load.'));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    void reload();
  }, [reload]);
  /** Runs a change, then reloads. Returns true when the server accepted it. */
  const run = useCallback(
    async (change: () => Promise<unknown>, failure: string) => {
      setBusy(true);
      setError(null);
      try {
        await change();
        await reload();
        return true;
      } catch (e) {
        setError(messageOf(e, failure));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [reload]
  );
  return { data, error, busy, run, reload, setError };
}
