import { useCallback, useEffect, useRef, useState } from 'react';
import { customerReplyApi, fileToBase64, type CustomerReplyBody, type CustomerReplyStateDto } from '../../services/customerReplyApiService';
import type { CustomerDecision } from '../../domain/customerDecisionOnBehalf';

export interface CustomerReplyForm {
  decision: CustomerDecision;
  customerReference: string;
  customerDecisionDate: string;
  reason: string;
  file: File | null;
}

/**
 * B2, part of the Sales quotation page's data (useSalesQuotationPage): the customer's reply to the issued offer as
 * the server states it (may this user record it, may it be closed as lost, what was recorded), and the two steps.
 * Asked of the server once Costing is done on the current version (`enabled`); the server says whether the offer is
 * issued and what this user may do, and checks every rule again.
 */
export function useCustomerReply(options: {
  token: string;
  inquiryId: string;
  enabled: boolean;
  /** Bumped after a step on the page: the reply is asked again. */
  reloadSignal?: number;
  onChanged: () => void | Promise<void>;
}) {
  const { token, inquiryId, enabled, reloadSignal = 0, onChanged } = options;
  const [state, setState] = useState<CustomerReplyStateDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The reply could not be loaded (the page still works: no reply steps are offered). */
  const [loadError, setLoadError] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    const mine = ++seq.current;
    if (!token || !enabled) {
      setState(null);
      setLoadError(null);
      return;
    }
    try {
      const next = await customerReplyApi.get(token, inquiryId);
      if (mine !== seq.current) return;
      setState(next);
      setLoadError(null);
    } catch {
      // The page still works without it: no reply steps are offered.
      if (mine !== seq.current) return;
      setState(null);
      setLoadError("The customer's reply could not be loaded. Reload the page to try again.");
    }
  }, [token, inquiryId, enabled]);

  useEffect(() => {
    void load();
  }, [load, reloadSignal]);
  useEffect(() => setError(null), [inquiryId]);

  const run = useCallback(
    async (call: () => Promise<CustomerReplyStateDto>): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        setState(await call());
        await onChanged();
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : 'The customer reply could not be saved.');
        return false;
      } finally {
        setBusy(false);
      }
    },
    [onChanged]
  );

  const record = useCallback(
    (form: CustomerReplyForm) =>
      run(async () => {
        const body: CustomerReplyBody = { decision: form.decision, reason: form.reason.trim() || undefined };
        if (form.decision === 'ACCEPT') {
          body.customerReference = form.customerReference.trim();
          body.customerDecisionDate = form.customerDecisionDate;
        }
        if (form.file) body.attachment = { fileName: form.file.name, mimeType: form.file.type, contentBase64: await fileToBase64(form.file) };
        return customerReplyApi.record(token, inquiryId, body);
      }),
    [run, token, inquiryId]
  );

  const closeAsLost = useCallback((reason: string) => run(() => customerReplyApi.closeAsLost(token, inquiryId, reason)), [run, token, inquiryId]);

  return { state, loadError, busy, error, clearError: () => setError(null), reload: load, record, closeAsLost };
}

export type CustomerReplyData = ReturnType<typeof useCustomerReply>;
