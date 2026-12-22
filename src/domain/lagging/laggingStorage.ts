/**
 * R13-7B: where the lagging choices are kept. The quotation's own choice is one key of the quotation header's metadata, the
 * cable's choice and its drum rows' choices are one key of the line's configuration payload; both are copied with a new
 * version of the quotation, and a customer is never sent them. Pure.
 */
import { readDrumChoices, readQuotationLagging, readStoredChoice, type LaggingChoice, type QuotationLagging } from './laggingChoice';

export const QUOTATION_LAGGING_KEY = 'laggingMode';
export const LINE_LAGGING_KEY = 'lagging';

export interface LineLaggingState {
  choice: LaggingChoice;
  drumChoices: Record<string, 'ON' | 'OFF'>;
}

const asRecord = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

export function readQuotationLaggingMode(commercialMetadata: unknown): QuotationLagging {
  return readQuotationLagging(asRecord(commercialMetadata)[QUOTATION_LAGGING_KEY]);
}

/** The metadata with the quotation's choice set; OFF removes the key (a new quotation is off). */
export function withQuotationLaggingMode(commercialMetadata: unknown, mode: QuotationLagging): Record<string, unknown> {
  const next = { ...asRecord(commercialMetadata) };
  if (mode === 'ON') next[QUOTATION_LAGGING_KEY] = 'ON';
  else delete next[QUOTATION_LAGGING_KEY];
  return next;
}

export function readLineLaggingState(configurationPayload: unknown): LineLaggingState {
  const stored = asRecord(asRecord(configurationPayload)[LINE_LAGGING_KEY]);
  return { choice: readStoredChoice(stored.choice), drumChoices: readDrumChoices(stored.drums) };
}

/** The payload with the cable's lagging state set; "inherit" everywhere removes the key. */
export function withLineLaggingState(configurationPayload: unknown, state: LineLaggingState): Record<string, unknown> {
  const next = { ...asRecord(configurationPayload) };
  const hasDrums = Object.keys(state.drumChoices).length > 0;
  if (state.choice === 'INHERIT' && !hasDrums) delete next[LINE_LAGGING_KEY];
  else next[LINE_LAGGING_KEY] = { choice: state.choice, drums: state.drumChoices };
  return next;
}

/** What a customer is sent: the payload without the lagging state. Returns the same object when there is none. */
export function withoutLaggingState<T>(configurationPayload: T): T {
  const record = asRecord(configurationPayload);
  if (!(LINE_LAGGING_KEY in record)) return configurationPayload;
  const next = { ...record };
  delete next[LINE_LAGGING_KEY];
  return next as T;
}
