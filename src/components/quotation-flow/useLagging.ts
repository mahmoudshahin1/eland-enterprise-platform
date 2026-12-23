import { useCallback, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type TechnicalQuotation } from '../../services/quotationFlowApiService';

/** R13-7B: changes the Lagging switch (quotation, cable or drum row); the server answers with the new technical view. */
export interface LaggingContext {
  token: string;
  inquiryId: string;
  onUpdated: (next: TechnicalQuotation) => void;
}

export interface LaggingTarget {
  level: 'QUOTATION' | 'LINE' | 'DRUM';
  lineId?: string;
  drumKey?: string;
}

export interface LaggingControl {
  /** The target whose request is running (its toggle waits). */
  busy: string | null;
  error: string | null;
  clearError: () => void;
  set: (target: LaggingTarget, choice: 'ON' | 'OFF' | 'INHERIT') => Promise<boolean>;
}

export const laggingTargetKey = (t: LaggingTarget): string => `${t.level}:${t.lineId ?? ''}:${t.drumKey ?? ''}`;

export function useLagging(ctx: LaggingContext | null): LaggingControl {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = useCallback(
    async (target: LaggingTarget, choice: 'ON' | 'OFF' | 'INHERIT') => {
      if (!ctx) return false;
      setError(null);
      setBusy(laggingTargetKey(target));
      try {
        const res = await quotationFlowApi.setLagging(ctx.token, ctx.inquiryId, { ...target, choice });
        ctx.onUpdated(res.technical);
        return true;
      } catch (e) {
        setError(flowErrorMessage(e, 'The lagging was not changed.'));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [ctx]
  );
  return { busy, error, clearError: () => setError(null), set };
}
