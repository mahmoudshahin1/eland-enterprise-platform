import { useCallback, useEffect, useState } from 'react';
import { HttpError } from '../../api/httpClient';
import { calculateInquiryLineCost, fetchInquiryLineCosting, type CostingRunOverrides } from '../../services/commercialInquiryApiService';
import { asCostSheetPreview, type CostSheetPreviewDto } from '../costing/costsheet/costSheetPreviewTypes';

interface Args {
  token: string | null;
  inquiryId: string | null;
  lineId: string | null;
  /** True when the line already has a stored costing calculation (its snapshot is shown until a new run). */
  lineCosted: boolean;
  /** Called after a run that stored a calculation, so the queue can refresh. */
  onCalculated: () => void;
}

/** Calculate / read-stored-result state of the Costing drawer. A blocked run keeps its gates so the reasons stay visible. */
export function useCostingRun({ token, inquiryId, lineId, lineCosted, onCalculated }: Args) {
  const [preview, setPreview] = useState<CostSheetPreviewDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [costedNow, setCostedNow] = useState(false);

  useEffect(() => {
    setPreview(null);
    setError(null);
    setCostedNow(false);
    if (!token || !inquiryId || !lineId || !lineCosted) return;
    let cancelled = false;
    fetchInquiryLineCosting(token, inquiryId, lineId)
      .then((stored) => {
        if (!cancelled) setPreview(asCostSheetPreview(stored.breakdown));
      })
      .catch(() => {
        // The stored snapshot is a convenience; a new Calculate run shows the same data.
      });
    return () => {
      cancelled = true;
    };
  }, [token, inquiryId, lineId, lineCosted]);

  const calculate = useCallback(
    async (overrides: CostingRunOverrides) => {
      if (!token || !inquiryId || !lineId) return;
      setBusy(true);
      setError(null);
      try {
        const { result } = await calculateInquiryLineCost(token, inquiryId, lineId, overrides);
        setPreview(asCostSheetPreview(result));
        setCostedNow(true);
        onCalculated();
      } catch (err) {
        setCostedNow(false);
        if (err instanceof HttpError) {
          const body = err.body as { result?: unknown } | undefined;
          const blocked = asCostSheetPreview(body?.result);
          if (blocked) setPreview(blocked);
        }
        setError(err instanceof Error ? err.message : 'Costing could not be calculated.');
      } finally {
        setBusy(false);
      }
    },
    [token, inquiryId, lineId, onCalculated]
  );

  return { preview, busy, error, costed: lineCosted || costedNow, calculate };
}
