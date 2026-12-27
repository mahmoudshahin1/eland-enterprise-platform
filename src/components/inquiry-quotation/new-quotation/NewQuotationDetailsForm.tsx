import React from 'react';
import { Calendar, FileText, Flag, Folder, MapPin, User, type LucideIcon } from 'lucide-react';
import { MARKET_REGIONS, REGION_LABEL, type MarketRegion } from '../../../services/quotationFlowApiService';
import type { IntakeCustomerOption } from '../../../services/rfqIntakeApiService';
import { Card } from '../../ui/Card';
import { CustomerPicker } from './CustomerPicker';
import { StepTitle } from './StepTitle';
import type { CustomerSearchState } from './useNewQuotation';
import { neededByWarning, todayIso, type DetailsAction, type DetailsTextField, type NewQuotationDetails } from './newQuotationModel';

/** A labelled control with a required marker and a hint or warning line under it. */
const FormField: React.FC<{
  label: string;
  required?: boolean;
  hint?: React.ReactNode;
  warning?: string | null;
  className?: string;
  /** A picture at the start of the control (the control then keeps room for it with !pl-10). */
  icon?: LucideIcon;
  children: React.ReactNode;
}> = ({ label, required, hint, warning, className = '', icon: Icon, children }) => (
  <label className={`eq-label ${className}`}>
    <span className="font-semibold">
      {label}
      {required && <span className="text-accent-700" aria-hidden> *</span>}
    </span>
    {Icon ? (
      <span className="relative block">
        <Icon className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-brand-500" aria-hidden />
        {children}
      </span>
    ) : (
      children
    )}
    {warning ? (
      <span className="text-[12px] font-normal text-accent-700">{warning}</span>
    ) : hint ? (
      <span className="text-[12px] font-normal text-muted">{hint}</span>
    ) : null}
  </label>
);

interface Props {
  details: NewQuotationDetails;
  dispatch: (a: DetailsAction) => void;
  customerQuery: string;
  onCustomerQuery: (q: string) => void;
  customerOptions: IntakeCustomerOption[];
  customerSearchState: CustomerSearchState;
  onRetryCustomerSearch: () => void;
}

export function regionHint(details: NewQuotationDetails): string {
  if (details.region.source === 'customer') return "From the customer's default region. You can change it.";
  const customerDefault = details.customer?.defaultMarketRegion;
  if (details.region.source === 'sales' && customerDefault && details.region.region && details.region.region !== customerDefault) {
    return `Chosen for this quotation. Customer default: ${REGION_LABEL[customerDefault]}.`;
  }
  if (details.customer && !details.customer.defaultMarketRegion && !details.region.region) return 'This customer has no default region. Needed to send to the Technical Office.';
  return 'Needed to send to the Technical Office.';
}

/** Section 1 of New Quotation: who the quotation is for and how it is routed. */
export const NewQuotationDetailsForm: React.FC<Props> = ({
  details,
  dispatch,
  customerQuery,
  onCustomerQuery,
  customerOptions,
  customerSearchState,
  onRetryCustomerSearch,
}) => {
  const text = (field: DetailsTextField) => ({
    value: details[field],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => dispatch({ type: 'setText', field, value: e.target.value }),
  });
  const customer = details.customer;
  const isVip = customer?.defaultInquiryProcessCode === 'VIP_FAST_TRACK';
  const facts = customer
    ? [
        { label: 'Workflow', value: `Standard sales-led workflow${isVip ? ' (VIP fast track applies only to inquiries the customer creates)' : ''}` },
        { label: 'Payment', value: customer.paymentTerms },
        { label: 'Currency', value: customer.defaultCurrency },
      ].filter((f) => f.value)
    : [];

  return (
    <Card title={<StepTitle no={1}>Customer and request</StepTitle>} role="region" aria-label="Customer and request" data-testid="intake-details">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <div className={`eq-label sm:col-span-2 xl:col-span-3${customer ? ' rounded-field border border-line bg-brand-50 p-3.5' : ''}`}>
          <span>
            Customer<span className="text-accent-700" aria-hidden> *</span>
          </span>
          <CustomerPicker
            customer={customer}
            query={customerQuery}
            onQuery={onCustomerQuery}
            options={customerOptions}
            searchState={customerSearchState}
            onRetry={onRetryCustomerSearch}
            onPick={(c) => dispatch({ type: 'pickCustomer', customer: c })}
            onClear={() => dispatch({ type: 'clearCustomer' })}
          />
          {facts.length > 0 && (
            <dl className="m-0 flex flex-wrap gap-x-8 gap-y-2" data-testid="intake-customer-terms">
              {facts.map((f) => (
                <div key={f.label} className="min-w-0">
                  <dt className="text-[12px] font-normal text-muted">{f.label}</dt>
                  <dd className="m-0 break-words text-[13px] font-semibold text-ink">{f.value}</dd>
                </div>
              ))}
            </dl>
          )}
        </div>
        <FormField label="Contact" icon={User} hint={customer ? undefined : 'Filled from the customer’s primary contact.'}>
          <input className="eq-input w-full !pl-10" {...text('contact')} />
        </FormField>
        <FormField label="Needed by" icon={Calendar} required warning={neededByWarning(details.neededBy)}>
          <input type="date" className="eq-input w-full !pl-10" min={todayIso()} aria-required {...text('neededBy')} />
        </FormField>
        <FormField label="Priority" icon={Flag}>
          <select
            aria-label="Priority"
            className={`eq-input w-full !pl-10${details.priority === 'URGENT' ? ' border-accent-500 font-semibold text-accent-700' : ''}`}
            value={details.priority}
            onChange={(e) => dispatch({ type: 'setPriority', priority: e.target.value === 'URGENT' ? 'URGENT' : 'NORMAL' })}
          >
            <option value="NORMAL">Normal</option>
            <option value="URGENT">Urgent</option>
          </select>
        </FormField>
        <FormField label="Project" icon={Folder}>
          <input className="eq-input w-full !pl-10" {...text('project')} />
        </FormField>
        <FormField label="Customer inquiry ref" icon={FileText}>
          <input className="eq-input w-full !pl-10" {...text('enquiryRef')} />
        </FormField>
        <FormField label="Region" icon={MapPin} hint={regionHint(details)}>
          <select
            aria-label="Region"
            className="eq-input w-full !pl-10"
            value={details.region.region}
            onChange={(e) => dispatch({ type: 'setRegion', region: e.target.value as MarketRegion | '' })}
          >
            <option value="">Choose later…</option>
            {MARKET_REGIONS.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </FormField>
        <FormField label="Notes for the team" className="sm:col-span-2 xl:col-span-3">
          <textarea rows={2} className="eq-input" {...text('notes')} />
        </FormField>
      </div>
    </Card>
  );
};
