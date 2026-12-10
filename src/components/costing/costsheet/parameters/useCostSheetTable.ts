import { useCallback, useEffect, useState } from 'react';
import { listCostSheetTable, saveCostSheetRow, type CostSheetTablePath } from '../../../../services/costSheetParametersApiService';

/** Loads one CostSheet parameter table and saves single rows; `saving` is the key of the row being saved. */
export function useCostSheetTable<T>(token: string | null, path: CostSheetTablePath, initial: T) {
  const [data, setData] = useState<T>(initial);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await listCostSheetTable<T>(token, path));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the table.');
    } finally {
      setLoading(false);
    }
  }, [token, path]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = useCallback(
    async (key: string, body: Record<string, unknown>): Promise<boolean> => {
      setSaving(key);
      setError(null);
      setNotice(null);
      try {
        setData(await saveCostSheetRow<T>(token, path, body));
        setNotice('Saved.');
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save.');
        return false;
      } finally {
        setSaving(null);
      }
    },
    [token, path]
  );

  return { data, loading, error, notice, saving, save };
}
