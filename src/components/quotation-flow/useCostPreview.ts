import { useCallback, useEffect, useRef, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type CostPreview } from '../../services/quotationFlowApiService';

/**
 * Loads Costing's cost preview of one quotation, and again on Refresh preview or when reloadKey changes. Only the
 * newest request for the quotation still open may fill it.
 */
export function useCostPreview(token: string, inquiryId: string, reloadKey?: number) {
  const [preview, setPreview] = useState<CostPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const next = await quotationFlowApi.costPreview(token, inquiryId);
      if (mine === seq.current) setPreview(next);
    } catch (e) {
      if (mine !== seq.current) return;
      setPreview(null);
      setError(flowErrorMessage(e, 'The cost preview is not available right now.'));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [token, inquiryId]);

  useEffect(() => {
    setPreview(null);
  }, [inquiryId]);

  useEffect(() => {
    void load();
  }, [load, reloadKey]);

  return { preview, loading, error, refresh: load };
}
