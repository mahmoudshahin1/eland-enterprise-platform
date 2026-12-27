/**
 * Owner decision (24 Dec): the price keeps being calculated as before when data is missing, and the VIP (Eland)
 * customer and Sales are told in words. Nothing is blocked, no approval is asked, and no other internal alarm is shown.
 * Read from the alarm codes stored on the quotation lines. Pure domain.
 */
import { canCalculateInquiry } from './inquiryProcessCommands';
import { ALARM_DRUM_PRICE_MISSING, ALARM_FALLBACK_0PCT_MARGIN, ALARM_FX_NOT_CONFIGURED, ALARM_QUOTE_FX_NOT_CONFIGURED, asAlarmCodeArray, quoteRateMissingText } from './pricingAlarms';

export interface PricedQuotationFacts {
  currency?: string | null;
  lines?: ReadonlyArray<{ lineNumber?: number; alarmCodes?: unknown; sellingPrice?: unknown }> | null;
}

import { missingCarriageWarnings } from './salesTerms';

const NO_RULE_LEAD = 'No approved pricing rule';

/** What a customer reads of the warnings: never that the price carries no margin (it is Energya's business). */
export const customerPriceWarnings = (warnings: readonly string[]): string[] => warnings.filter((w) => !w.startsWith(NO_RULE_LEAD));

/** The warnings of a priced quotation, one sentence each; empty when nothing was missing. */
export function missingDataPriceWarnings(quotation: PricedQuotationFacts | null | undefined): string[] {
  // A line without a price yet (it is still with the Technical Office) has nothing to warn about.
  const priced = (quotation?.lines ?? []).filter((line) => line.sellingPrice !== null);
  const linesWith = (code: string) => priced.filter((line) => asAlarmCodeArray(line.alarmCodes).includes(code));
  const warnings: string[] = [];
  const noRule = linesWith(ALARM_FALLBACK_0PCT_MARGIN);
  if (noRule.length > 0) {
    const numbers = noRule.map((line) => Number(line.lineNumber)).sort((a, b) => a - b);
    const which = noRule.length === priced.length ? '' : ` (${numbers.length === 1 ? 'line' : 'lines'} ${numbers.join(', ')})`;
    warnings.push(`${NO_RULE_LEAD}${which}: this price is the cost, with no margin.`);
  }
  if (linesWith(ALARM_QUOTE_FX_NOT_CONFIGURED).length > 0) {
    warnings.push(`${quoteRateMissingText(quotation?.currency)} Check before using this price.`);
  }
  return warnings;
}

/** The warnings of a VIP (Eland) quotation; none for any other quotation (a Sales quotation keeps its alarm approval). */
export function vipQuotationPriceWarnings(
  quotation: (PricedQuotationFacts & { inquiry?: { commercialMetadata?: unknown } | null }) | null | undefined
): string[] {
  return quotation?.inquiry && canCalculateInquiry(quotation.inquiry) ? missingDataPriceWarnings(quotation) : [];
}

/**
 * What staff read besides, never the customer (the owner's 24 December rule gives the VIP its warnings above and no other): on a VIP
 * quotation also a drum without a price and a missing exchange rate, and on every quotation what the chosen delivery still waits for.
 */
export function staffPriceWarnings(
  quotation: (PricedQuotationFacts & { inquiry?: { commercialMetadata?: unknown } | null }) | null | undefined
): string[] {
  if (!quotation?.inquiry) return [];
  const carriage = missingCarriageWarnings(quotation.inquiry.commercialMetadata, quotation.currency);
  if (!canCalculateInquiry(quotation.inquiry)) return carriage;
  const priced = (quotation.lines ?? []).filter((line) => line.sellingPrice !== null);
  const has = (code: string) => priced.some((line) => asAlarmCodeArray(line.alarmCodes).includes(code));
  const warnings = missingDataPriceWarnings(quotation);
  // Said once: the quotation currency's own sentence already names the missing rate.
  if (has(ALARM_FX_NOT_CONFIGURED) && !has(ALARM_QUOTE_FX_NOT_CONFIGURED)) warnings.push('An exchange rate is missing: part of the cost is not in this price.');
  if (has(ALARM_DRUM_PRICE_MISSING)) warnings.push('A drum has no price: the drums are not fully in this price.');
  return [...warnings, ...(priced.length ? carriage : [])];
}
