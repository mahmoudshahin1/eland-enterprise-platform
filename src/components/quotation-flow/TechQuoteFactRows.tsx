import React from 'react';
import type { KeyFact } from '../ui/KeyFacts';
import type { QuotationFlowDetail, TechnicalQuotation } from '../../services/quotationFlowApiService';
import { PriorityBadge } from './FlowBits';
import { techQuoteHeaderFacts } from './TechQuoteHeaderModel';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Cairo' }) : null);
const day = (isoDate: string) => new Date(`${isoDate}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * The facts of a Sales quotation at the top of the Technical Office page (who sent it and when, customer, destination,
 * needed-by with the working days left, priority, reference, project, version, cables, engineer, where now): one list for
 * the classic header and the pilot header (R13-11), so both always say the same thing.
 */
export function techQuoteFactRows(detail: QuotationFlowDetail, technical: TechnicalQuotation, now: Date): { facts: ReturnType<typeof techQuoteHeaderFacts>; rows: KeyFact[] } {
  const facts = techQuoteHeaderFacts(detail, technical, now);
  const sentAt = when(facts.sent.at);
  const rows: KeyFact[] = [
    {
      label: 'Sent by Sales',
      value: facts.sent.byName ?? '—',
      hint: sentAt ? `on ${sentAt}` : 'Not sent yet',
      testId: 'techquote-fact-sent',
    },
    {
      label: 'Customer',
      value: facts.customer ?? '—',
      hint: facts.contactPerson ? `Contact: ${facts.contactPerson}` : undefined,
      testId: 'techquote-fact-customer',
    },
    { label: 'Destination', value: facts.destination ?? '—', testId: 'techquote-fact-destination' },
    {
      label: 'Needed by',
      value: facts.neededBy ? day(facts.neededBy.date) : 'No date given',
      hint: facts.neededBy?.hint,
      tone: facts.neededBy?.tone,
      testId: 'techquote-fact-needed-by',
    },
    { label: 'Priority', value: <PriorityBadge priority={facts.priority} />, testId: 'techquote-fact-priority' },
    { label: 'Customer reference', value: facts.customerReference ?? '—', testId: 'techquote-fact-reference' },
    { label: 'Project', value: facts.project ?? '—', testId: 'techquote-fact-project' },
    { label: 'Version', value: facts.version, testId: 'techquote-fact-version' },
    { label: 'Cables', value: String(facts.cables), testId: 'techquote-fact-cables' },
    { label: 'Engineer', value: facts.engineer ?? 'Not taken yet', testId: 'techquote-fact-engineer' },
    { label: 'Where now', value: facts.whereNow, testId: 'techquote-fact-where' },
  ];

  return { facts, rows };
}
