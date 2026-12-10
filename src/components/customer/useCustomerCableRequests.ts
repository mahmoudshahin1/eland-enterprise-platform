import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { listCustomerCableRequestsApi, type CustomerCableRequestDto } from '../../services/customerCableRequestApiService';

/** Loads the signed-in customer's custom cable requests (TCRs). */
export function useCustomerCableRequests() {
  const { jwtToken } = useAuth();
  const [requests, setRequests] = useState<CustomerCableRequestDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reload = useCallback(async () => {
    if (!jwtToken) return;
    try {
      setRequests(await listCustomerCableRequestsApi(jwtToken));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your custom cable requests.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { token: jwtToken, requests, loading, error, reload };
}
