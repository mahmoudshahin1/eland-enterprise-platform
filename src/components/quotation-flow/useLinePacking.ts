import { useCallback, useState } from 'react';
import { flowErrorMessage, quotationFlowApi, type ManualPackingRowBody, type TechnicalLine, type TechnicalQuotation } from '../../services/quotationFlowApiService';

/** R13-7A: turns a cable's Packing on or off (automatic, or the rows the engineer chose); the server answers with the new technical view. */
export interface LinePackingContext {
  token: string;
  inquiryId: string;
  onUpdated: (next: TechnicalQuotation) => void;
}

/** Where a refusal is shown: beside the cable's Packing button (the button was pressed), or in its packing panel (a choice made there). */
export type PackingErrorPlace = 'button' | 'panel';

export interface LinePackingControl {
  /** The cable whose request is running. */
  busyId: string | null;
  /** The last refusal of this cable's request at that place, else null. A refusal belongs to its own cable and place only. */
  errorOf: (lineId: string, place: PackingErrorPlace) => string | null;
  clearError: () => void;
  /** `from` says where the request was made, so the refusal is shown there (and not only inside an open row). */
  set: (line: TechnicalLine, enabled: boolean, rows?: ManualPackingRowBody[], from?: PackingErrorPlace) => Promise<boolean>;
}

export function useLinePacking(ctx: LinePackingContext | null): LinePackingControl {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<{ lineId: string; place: PackingErrorPlace; text: string } | null>(null);
  const set = useCallback(
    async (line: TechnicalLine, enabled: boolean, rows?: ManualPackingRowBody[], from: PackingErrorPlace = 'panel') => {
      if (!ctx) return false;
      setError(null);
      setBusyId(line.id);
      try {
        const res = await quotationFlowApi.setLinePacking(ctx.token, ctx.inquiryId, line.id, { enabled, ...(rows ? { rows } : {}) });
        ctx.onUpdated(res.technical);
        return true;
      } catch (e) {
        setError({ lineId: line.id, place: from, text: flowErrorMessage(e, 'The packing was not changed.') });
        return false;
      } finally {
        setBusyId(null);
      }
    },
    [ctx]
  );
  const errorOf = useCallback((lineId: string, place: PackingErrorPlace) => (error && error.lineId === lineId && error.place === place ? error.text : null), [error]);
  return { busyId, errorOf, clearError: () => setError(null), set };
}
