import { useCallback, useEffect, useRef, useState } from 'react';
import {
  flowErrorMessage,
  quotationFlowApi,
  type BomScrapInput,
  type CostPreview,
  type DrumStandardLengthInput,
} from '../../services/quotationFlowApiService';

/**
 * Costing's cost preview of one quotation, run on request (Run preview): the server runs the Costing done checks
 * and costing as a dry run. Opening another quotation, or refreshing the box (reloadKey), drops the preview, since
 * what it was worked out from may have changed. Only the newest run for the quotation still open may fill it.
 */
export function useCostPreview(token: string, inquiryId: string, reloadKey?: number) {
  const [preview, setPreview] = useState<CostPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savingScrap, setSavingScrap] = useState(false);
  const [scrapError, setScrapError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    seq.current += 1;
    setPreview(null);
    setError(null);
    setLoading(false);
    setScrapError(null);
  }, [inquiryId, reloadKey]);

  const run = useCallback(async () => {
    const mine = ++seq.current;
    setLoading(true);
    setError(null);
    try {
      const next = await quotationFlowApi.costPreview(token, inquiryId);
      if (mine === seq.current) setPreview(next);
    } catch (e) {
      if (mine !== seq.current) return;
      setPreview(null);
      setError(flowErrorMessage(e, 'The cost preview could not be worked out. Try again.'));
    } finally {
      if (mine === seq.current) setLoading(false);
    }
  }, [token, inquiryId]);

  /** Saves one of Costing's scrap inputs, then works the preview out again with it. A refusal is shown instead. */
  const saveThenRun = useCallback(
    async (save: () => Promise<unknown>, failed: string) => {
      setSavingScrap(true);
      setScrapError(null);
      try {
        await save();
      } catch (e) {
        setScrapError(flowErrorMessage(e, failed));
        return;
      } finally {
        setSavingScrap(false);
      }
      await run();
    },
    [run]
  );

  /** Costing's scrap choice for one BOM line. */
  const saveScrap = useCallback(
    (lineId: string, input: BomScrapInput) =>
      saveThenRun(() => quotationFlowApi.setBomScrap(token, inquiryId, lineId, input), 'The scrap choice could not be saved. Try again.'),
    [token, inquiryId, saveThenRun]
  );

  /** Costing's standard production length of one drum row. */
  const saveDrumLength = useCallback(
    (lineId: string, input: DrumStandardLengthInput) =>
      saveThenRun(
        () => quotationFlowApi.setDrumStandardLength(token, inquiryId, lineId, input),
        'The standard production length could not be saved. Try again.'
      ),
    [token, inquiryId, saveThenRun]
  );

  return { preview, loading, error, run, savingScrap, scrapError, saveScrap, saveDrumLength };
}
