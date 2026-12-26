import React, { useCallback, useEffect, useState } from 'react';
import { flowErrorMessage, quotationFlowApi } from '../../services/quotationFlowApiService';
import { flowActorRoles } from '../../domain/quotationFlow';
import { CABLE_MARK_TEXT, type CableMark } from '../../domain/cableLibrary/cableMark';
import { Badge } from '../ui/Badge';

/** Only a role of the quotation path may read the marks (the server answers 403 to the others, so they are not asked). */
export const mayReadCableMarks = (user: { roles?: readonly string[]; role?: string | null } | null | undefined): boolean =>
  Object.values(flowActorRoles(user ?? {})).some(Boolean);

/**
 * The cables of a quotation (or of its order) that stand apart from the Cable Master, for every department. Nothing is drawn when there
 * is none. `onPriceAgain`: Costing holds the quotation, so it may price the corrected design here.
 */
export const CableMarks: React.FC<{ token: string; inquiryId: string; reloadKey?: number; onPriceAgain?: () => void }> = ({ token, inquiryId, reloadKey, onPriceAgain }) => {
  const [marks, setMarks] = useState<CableMark[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    // The marks are beside the page's own work: when they cannot be read, the page goes on without them.
    setMarks((await quotationFlowApi.cableMarks(token, inquiryId).catch(() => ({ marks: [] }))).marks ?? []);
  }, [token, inquiryId]);
  useEffect(() => void load(), [load, reloadKey]);
  const priceAgain = async () => {
    setBusy(true);
    setError(null);
    try {
      await quotationFlowApi.priceCorrectedDesign(token, inquiryId);
      await load();
      onPriceAgain!();
    } catch (e) {
      setError(flowErrorMessage(e, 'The corrected design could not be used. Try again.'));
    } finally {
      setBusy(false);
    }
  };
  if (!marks.length) return null;
  const states = (Object.keys(CABLE_MARK_TEXT) as Array<CableMark['state']>).filter((s) => marks.some((m) => m.state === s));
  return (
    <section className="eq-panel eq-panel-pad space-y-2 text-[14px]" aria-label="Cables and the Cable Master" data-testid="cable-marks">
      {states.map((state) => (
        <div key={state} className="flex flex-wrap items-center gap-2" data-testid={`cable-marks-${state}`}>
          <Badge tone={CABLE_MARK_TEXT[state].tone}>{CABLE_MARK_TEXT[state].label}</Badge>
          <span className="min-w-0 break-words font-semibold text-ink">{marks.filter((m) => m.state === state).map((m) => m.materialNumber).join(', ')}</span>
          <span className="text-muted">{CABLE_MARK_TEXT[state].about}</span>
          {state === 'DESIGN_CHANGED' && onPriceAgain && (
            <button type="button" className="eq-btn2" disabled={busy} onClick={() => void priceAgain()} data-testid="cable-marks-price-again">Price with the new design</button>
          )}
        </div>
      ))}
      {error && <p className="text-error-600" role="alert">{error}</p>}
    </section>
  );
};
