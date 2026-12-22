import { useCallback, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type ManualPackingRowBody, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';

/** R13-7A: turns a cable's Packing on or off (automatic, or the rows the engineer chose); the server answers with the new technical view. */
export interface LinePackingContext {
  token: string;
  inquiryId: string;
  onUpdated: (next: TechnicalQuotation) => void;
}

export interface LinePackingControl {
  /** The cable whose request is running. */
  busyId: string | null;
  error: string | null;
  clearError: () => void;
  set: (line: TechnicalLine, enabled: boolean, rows?: ManualPackingRowBody[]) => Promise<boolean>;
}

export function useLinePacking(ctx: LinePackingContext | null): LinePackingControl {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const set = useCallback(
    async (line: TechnicalLine, enabled: boolean, rows?: ManualPackingRowBody[]) => {
      if (!ctx) return false;
      setError(null);
      setBusyId(line.id);
      try {
        const res = await quotationFlowApi.setLinePacking(ctx.token, ctx.inquiryId, line.id, { enabled, ...(rows ? { rows } : {}) });
        ctx.onUpdated(res.technical);
        return true;
      } catch (e) {
        setError(flowErrorMessage(e, 'The packing was not changed.'));
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [ctx]
  );
  return { busyId, error, clearError: () => setError(null), set };
}
