import React from 'react';
import type { CustomerRequestStage } from '../../domain/customerRequestStage';

export type CustomerRequestStageValue = CustomerRequestStage | string | null;
export type LoadCustomerRequestStage = (inquiryId: string) => Promise<CustomerRequestStageValue | undefined>;

/**
 * The stage shown in "Where your request is". The inquiry read carries it (customerStage); an action's answer
 * (Calculate, Send to Sales, ...) does not, so after one the stage is read again from the server through
 * `loadStage`. `refreshKey` changes with every new inquiry object the page holds. Until the new stage arrives the
 * last one read for this request stays on screen; a failed read keeps it too.
 */
export function useCustomerRequestStage(input: {
  inquiryId: string;
  given: CustomerRequestStageValue | undefined;
  refreshKey?: unknown;
  loadStage?: LoadCustomerRequestStage;
}): CustomerRequestStageValue {
  const { inquiryId, given, refreshKey, loadStage } = input;
  const [known, setKnown] = React.useState<{ inquiryId: string; stage: CustomerRequestStageValue } | null>(
    given !== undefined ? { inquiryId, stage: given } : null
  );
  // Read through a ref: a loader passed inline must not read the stage again on every render.
  const loadRef = React.useRef(loadStage);
  loadRef.current = loadStage;
  React.useEffect(() => {
    if (given !== undefined) {
      setKnown({ inquiryId, stage: given });
      return;
    }
    const load = loadRef.current;
    if (!load) return;
    let live = true;
    load(inquiryId)
      .then((stage) => {
        if (live && stage !== undefined) setKnown({ inquiryId, stage });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
    // refreshKey: a new inquiry object (an action's answer) reads the stage again.
  }, [inquiryId, given, refreshKey]);
  if (given !== undefined) return given;
  return known?.inquiryId === inquiryId ? known.stage : null;
}
