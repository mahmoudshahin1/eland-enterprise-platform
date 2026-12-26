/**
 * "Before you issue" (pure): the steps from Costing to the issued offer of a Sales quotation, each done, waiting for the
 * reader or still ahead. It repeats the server's own answers (readiness reasons, pricing alarms, who approves); it works
 * no rule out itself, so it never names a limit the page was not given.
 */
import { pricingAlarmText } from '../../../../domain/pricingAlarms';
import { approveStepView, approveWaitingText, groupReasons } from './quotationSectionSteps';
import type { V2QuotationOffer } from './useV2QuotationOffer';

export interface ChecklistItem {
  key: string;
  title: string;
  /** The reason or what follows, under the title. */
  note?: string | null;
  state: 'done' | 'now' | 'later';
  /** What stands in the way (shown in the warning colour). */
  blocked?: boolean;
}

export type OfferChecklistInput = Pick<V2QuotationOffer, 'quotation' | 'pricingApproval' | 'pricingAlarm' | 'readiness' | 'step' | 'priceTermsChanged'>;

type AlarmLines = NonNullable<OfferChecklistInput['pricingAlarm']>['hardBlockedLines'];

/** "Line 2: The price is below the cost.", one sentence per cable. */
export function alarmLineTexts(lines: AlarmLines, currency: string | null | undefined): string[] {
  return lines.map((l) => `Line ${l.lineNumber}: ${l.codes.map((c) => pricingAlarmText(c, currency)).join(' ')}`);
}

const shortList = (texts: readonly string[]): string | null => (texts.length ? `${texts[0]}${texts.length > 1 ? ` And ${texts.length - 1} more.` : ''}` : null);

export function offerChecklist(offer: OfferChecklistInput): ChecklistItem[] {
  const { quotation, pricingApproval, pricingAlarm, readiness, step, priceTermsChanged } = offer;
  if (step === 'DONE') return [];
  const currency = quotation?.currency;
  const priced = step === 'APPROVE' || step === 'ISSUE';
  const hard = alarmLineTexts(pricingAlarm?.hardBlockedLines ?? [], currency);
  const alarms = alarmLineTexts(pricingAlarm?.approvalRequiredLines ?? [], currency);
  const reasons = readiness && !readiness.ready ? groupReasons(readiness.blockingReasons).flatMap((g) => g.reasons.map((r) => (g.title ? `${g.title}: ${r}` : r))) : [];
  /** Why the step now cannot be pressed: the fixed blocks first, then the readiness reasons. */
  const blockedBy = shortList(priced && hard.length ? hard : reasons);
  const view = approveStepView(step, pricingApproval);

  const lines = quotation?.lines ?? [];
  const known = lines.length > 0 && lines.every((l) => l.costingCalculationId !== undefined);
  const costed = lines.filter((l) => l.costingCalculationId).length;
  const items: ChecklistItem[] = [
    known && costed < lines.length
      ? { key: 'costed', title: `${costed} of ${lines.length} cables costed`, state: 'now', blocked: true }
      : { key: 'costed', title: known ? (lines.length === 1 ? 'The cable is costed' : `All ${lines.length} cables costed`) : 'Costing finished', state: 'done' },
  ];
  const now = (item: Omit<ChecklistItem, 'state'>, orElse?: string): ChecklistItem => ({ ...item, state: 'now', note: blockedBy ?? item.note ?? orElse, blocked: Boolean(blockedBy) });

  if (step === 'CREATE_DRAFT') {
    return [...items, now({ key: 'draft', title: 'Create the draft' }), { key: 'price', title: 'Price', note: 'After the draft', state: 'later' }, { key: 'issue', title: 'Issue the offer', note: 'After the price', state: 'later' }];
  }
  items.push({ key: 'draft', title: 'Draft created', state: 'done' });
  if (step === 'PRICE') {
    return [...items, now({ key: 'price', title: 'Price', note: 'Margin and discount per cable, or for all cables' }), { key: 'issue', title: 'Issue the offer', note: 'After the price', state: 'later' }];
  }

  const returned = quotation?.commercialOfferStatus === 'RETURNED';
  if (returned && !priceTermsChanged) {
    return [
      ...items,
      { key: 'price', title: 'Returned: change it if needed, then price again', note: quotation?.quotationReturnReason, state: 'now', blocked: true },
      { key: 'approve', title: 'Approve pricing', note: 'After the new price', state: 'later' },
      { key: 'issue', title: 'Issue the offer', note: 'After the approval', state: 'later' },
    ];
  }
  items.push({ key: 'price', title: 'Priced', note: priceTermsChanged ? 'With the earlier numbers' : null, state: 'done' });
  if (priceTermsChanged) {
    return [...items, { key: 'terms', title: 'Apply the new numbers', note: 'Press Apply and price', state: 'now' }, { key: 'issue', title: 'Issue the offer', note: 'After Apply and price', state: 'later' }];
  }
  if (step === 'APPROVE') {
    if (view === 'REPRICE') items.push({ key: 'approve', title: 'Price again', note: pricingApproval?.refusedReason, state: 'now' });
    else if (view === 'WAITING') items.push({ ...now({ key: 'approve', title: 'Sales manager approves' }, approveWaitingText(pricingApproval)) });
    else items.push(now({ key: 'approve', title: 'Approve pricing', note: shortList(alarms) }));
    return [...items, { key: 'issue', title: 'Issue the offer', note: 'After the approval', state: 'later' }];
  }
  items.push(
    pricingApproval?.applies && pricingApproval.managerNeeded === false
      ? { key: 'approve', title: 'Sales manager', note: 'Not needed within the limits', state: 'done' }
      : { key: 'approve', title: 'Pricing approved', state: 'done' }
  );
  return [...items, now({ key: 'issue', title: 'Issue the offer' })];
}
