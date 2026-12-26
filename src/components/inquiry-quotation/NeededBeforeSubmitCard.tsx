import React from 'react';
import { Check } from 'lucide-react';
import { collectInquirySubmitMissingItems, type InquirySubmitMissingItem } from '../../services/inquiryHeaderFormService';
import type { RequiredInquiryMetals } from '../../domain/inquiryRequiredMetals';
import { Badge } from '../ui/Badge';
import { Card } from '../ui/Card';

export interface SubmitNeed extends InquirySubmitMissingItem {
  done: boolean;
}

/**
 * Everything Submit asks for, done or still missing. Both sides come from the check behind the "Missing Information"
 * window (collectInquirySubmitMissingItems): what it lists for an empty inquiry is what is asked, and what it lists for
 * this one is what is missing, so the card can never say something else than Submit does.
 */
export function submitNeeds(missing: readonly InquirySubmitMissingItem[], requiredMetals: RequiredInquiryMetals, hasLines: boolean): SubmitNeed[] {
  const asked = collectInquirySubmitMissingItems({ requiredMetals, mappedLinesNeedingCalc: hasLines ? [{ lineNumber: 0 }] : [] });
  const left = new Map(missing.map((item) => [item.code, item]));
  const listed = asked.map((item) => ({ ...(left.get(item.code) ?? { code: item.code, label: item.label }), done: !left.has(item.code) }));
  const others = missing.filter((item) => !asked.some((a) => a.code === item.code)).map((item) => ({ ...item, done: false }));
  return [...listed, ...others];
}

export const NeededBeforeSubmitCard: React.FC<{
  missing: readonly InquirySubmitMissingItem[];
  requiredMetals: RequiredInquiryMetals;
  hasLines: boolean;
  className?: string;
}> = ({ missing, requiredMetals, hasLines, className }) => {
  const needs = submitNeeds(missing, requiredMetals, hasLines);
  const done = needs.filter((n) => n.done).length;
  return (
    <Card title="Needed before you submit" action={<Badge tone="info">{`${done} of ${needs.length}`}</Badge>} className={className} data-testid="needed-before-submit">
      <ul className="space-y-3 text-[14px]">
        {needs.map((need) => (
          <li key={need.code} className="flex items-start gap-2.5" data-state={need.done ? 'done' : 'missing'}>
            <span
              aria-hidden
              className={`mt-px grid h-5 w-5 shrink-0 place-items-center rounded-full border-2 ${need.done ? 'border-success-500 bg-success-500 text-white' : 'border-line-strong bg-white'}`}
            >
              {need.done && <Check className="h-3 w-3" strokeWidth={3} />}
            </span>
            <div className="min-w-0 break-words">
              <p className="font-semibold text-ink">
                {need.label}
                <span className="sr-only">{need.done ? ' (done)' : ' (missing)'}</span>
              </p>
              {need.detail && <p className="text-[13px] text-muted">{need.detail}</p>}
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
};
