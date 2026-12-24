import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ClipboardList,
  Coins,
  Info,
  Plus,
  Search,
  ShieldCheck,
  Truck,
  User,
} from 'lucide-react';
import { CommercialInquiryDto, fetchMarketMetalQuotesForDate, formatInquiryStatus } from '../../services/commercialInquiryApiService';
import {
  applyInquiryCurrencyChange,
  applyPublishedMetalQuotesToForm,
  applySelectedDeliveryCombination,
  metalPriceFieldNote,
  CURRENCY_OPTIONS,
  InquiryHeaderFormState,
  metalRateEditPatch,
  ORGANIZATION_OPTIONS,
  PAYMENT_TERM_OPTIONS,
  TRANSACTION_TYPE_OPTIONS,
} from '../../services/inquiryHeaderFormService';
import { useAuth } from '../../context/AuthContext';
import { InquiryFieldDefinition } from '../../services/inquiryFieldManifest';
import { StatusBadge } from '../ui/Badge';
import {
  formatInquiryProcessLabel,
  readInquiryProcessFromMetadata,
} from '../../domain/inquiryProcessResolver';
import { canCalculateInquiry } from '../../domain/inquiryProcessCommands';
import { buildApprovedMasterSelectState, CUSTOMER_MASTER_DESTINATION_NOT_CONFIGURED_MESSAGE } from '../../domain/inquiryContainerStudyPresentation';
import {
  deliveryCombinationKey,
  matchCustomerDestinationPort,
} from '../../domain/customerDeliveryCombination';
import { requiredMetalsForLines } from '../../domain/inquiryRequiredMetals';
import { recordNoun } from '../../domain/salesQuotationNumber';

interface InquiryHeaderFormProps {
  form: InquiryHeaderFormState;
  inquiry: CommercialInquiryDto;
  visibleFields: InquiryFieldDefinition[];
  isEditable: boolean;
  /** The customer's header was fixed at Approve & Send to Sales: only the PO reference and notes stay open. */
  headerLocked?: boolean;
  /** When true, Cu/Al rates are locked (quotation already issued). */
  quotationIssued?: boolean;
  isCustomer: boolean;
  /** Staff, Sales quotation: where the quotation is now on its path, shown in place of the record status. */
  statusText?: string | null;
  canNewVersion?: boolean;
  onChange: (patch: Partial<InquiryHeaderFormState>) => void;
  onNewVersion?: () => void;
  expandSignal?: number;
  destinationPorts?: Array<{ code: string; name: string }>;
  incotermMasters?: Array<{ code: string; name: string; active?: boolean }>;
  deliveryCombinations?: Array<{
    countryCode: string;
    countryLabel: string;
    incotermCode: string;
    destinationPortCode: string;
    destinationPortName: string;
    isDefault?: boolean;
  }>;
  allMasterPorts?: Array<{ code: string; name: string; countryCode: string }>;
  showReturnToContainerStudy?: boolean;
  onReturnToContainerStudy?: () => void;
  customerProfile?: {
    customerCode?: string | null;
    companyName?: string | null;
    email?: string | null;
    phone?: string | null;
  };
}

const inputClass =
  'w-full bg-white border border-slate-200 rounded-none px-3 py-2 text-xs text-slate-800 font-medium placeholder-slate-400 outline-none transition-colors focus:border-blue-500 focus:ring-1 focus:ring-blue-500';
const readOnlyClass =
  'w-full rounded-none border border-slate-200 px-3 py-2 bg-slate-50 text-xs font-medium text-slate-700 select-all';
const metalInputClass =
  'w-full bg-white border border-slate-200 rounded-none px-3 py-2.5 text-sm text-slate-900 font-semibold outline-none transition-colors focus:border-blue-500 focus:ring-1 focus:ring-blue-500';
const uomFixedClass =
  'shrink-0 rounded-none border border-slate-200 px-2.5 py-2 text-center text-xs font-semibold bg-slate-100 text-slate-600';

function isVisible(fields: InquiryFieldDefinition[], id: string): boolean {
  return fields.some((f) => f.id === id);
}

const HeaderField: React.FC<{
  label: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}> = ({ label, children, className = '' }) => (
  <div className={`min-w-0 space-y-1 ${className}`}>
    <label className="block text-[11px] font-semibold text-slate-600 leading-tight">
      {label}
    </label>
    {children}
  </div>
);

export const InquiryHeaderForm: React.FC<InquiryHeaderFormProps> = ({
  form,
  inquiry,
  visibleFields,
  isEditable: canSave,
  headerLocked = false,
  quotationIssued = false,
  isCustomer,
  statusText = null,
  canNewVersion,
  onChange,
  onNewVersion,
  expandSignal,
  destinationPorts: _destinationPorts = [],
  allMasterPorts = [],
  incotermMasters = [],
  deliveryCombinations = [],
  showReturnToContainerStudy = false,
  onReturnToContainerStudy,
  customerProfile,
}) => {
  const isEditable = canSave && !headerLocked;
  // UX-1a2: only VIP Fast Track may edit Cu/Al; Standard always read-only; locked after Issue.
  const metalRatesEditable = isEditable && canCalculateInquiry(inquiry) && !quotationIssued;
  let jwtToken: string | null = null;
  try {
    jwtToken = useAuth().jwtToken;
  } catch {
    jwtToken = null;
  }
  const formRef = useRef(form);
  formRef.current = form;
  const requestedMetalDate = useRef('');
  const [headerExpanded, setHeaderExpanded] = useState(true);
  const [remarksExpanded, setRemarksExpanded] = useState(false);
  const show = (id: string) => isVisible(visibleFields, id);

  useEffect(() => {
    if (expandSignal && expandSignal > 0) {
      setHeaderExpanded(true);
      setRemarksExpanded(true);
    }
  }, [expandSignal]);
  const statusLabel = (!isCustomer && statusText) || formatInquiryStatus(inquiry.status);
  // Item 6: a Sales quotation's header reads "Quotation Header"; a customer's (VIP) inquiry keeps "Inquiry Header".
  const headerTitle = `${recordNoun(inquiry.commercialMetadata)} Header`;
  const inquiryProcess = readInquiryProcessFromMetadata(inquiry.commercialMetadata);
  const processLabel = inquiryProcess
    ? formatInquiryProcessLabel(inquiryProcess.processCode)
    : 'Standard Workflow';

  const collapsedSummary = useMemo(() => {
    const cu = form.copperPriceRate ? `Cu ${form.copperPriceRate}` : 'Cu —';
    const al = form.aluminiumPriceRate ? `Al ${form.aluminiumPriceRate}` : 'Al —';
    return [form.currency || '—', cu, al, statusLabel].join(' · ');
  }, [form.aluminiumPriceRate, form.copperPriceRate, form.currency, statusLabel]);

  const incotermSelect = useMemo(
    () =>
      buildApprovedMasterSelectState({
        currentValue: form.incoterms,
        records: incotermMasters,
      }),
    [form.incoterms, incotermMasters]
  );
  const incotermConfigured = incotermSelect.configured;
  const selectedDeliveryKey = useMemo(() => {
    const requested = form.destinationPortCode || form.deliveryDestination;
    const match =
      deliveryCombinations.find((row) => deliveryCombinationKey(row) === requested) ||
      matchCustomerDestinationPort(requested, deliveryCombinations);
    return match ? deliveryCombinationKey(match) : '';
  }, [deliveryCombinations, form.deliveryDestination, form.destinationPortCode]);
  const destinationConfigured = Boolean(selectedDeliveryKey);
  const selectedDeliveryCombo = deliveryCombinations.find((row) => deliveryCombinationKey(row) === selectedDeliveryKey);
  const selectedCountryCode = form.destinationCountryCode || selectedDeliveryCombo?.countryCode || '';
  const countryOptions = useMemo(() => {
    if (deliveryCombinations.length > 0) {
      const seen = new Map<string, string>();
      for (const row of deliveryCombinations) {
        if (!seen.has(row.countryCode)) seen.set(row.countryCode, row.countryLabel);
      }
      return [...seen.entries()].map(([countryCode, countryLabel]) => ({ countryCode, countryLabel }));
    }
    // Fall back to all master ports when no customer-specific combinations exist
    const seen = new Map<string, string>();
    for (const p of allMasterPorts) {
      if (!seen.has(p.countryCode)) seen.set(p.countryCode, p.countryCode);
    }
    return [...seen.entries()].map(([countryCode, countryLabel]) => ({ countryCode, countryLabel }));
  }, [deliveryCombinations, allMasterPorts]);
  const portOptions = useMemo(() => {
    if (deliveryCombinations.length > 0) {
      const seen = new Map<string, { code: string; name: string; countryCode: string }>();
      for (const row of deliveryCombinations) {
        if (selectedCountryCode && row.countryCode !== selectedCountryCode) continue;
        if (!seen.has(row.destinationPortCode)) {
          seen.set(row.destinationPortCode, {
            code: row.destinationPortCode,
            name: row.destinationPortName,
            countryCode: row.countryCode,
          });
        }
      }
      return [...seen.values()];
    }
    // Fall back to all master ports
    return allMasterPorts.filter((p) => !selectedCountryCode || p.countryCode === selectedCountryCode);
  }, [deliveryCombinations, selectedCountryCode, allMasterPorts]);
  const destinationCountryLabel =
    countryOptions.find((row) => row.countryCode === selectedCountryCode)?.countryLabel ||
    selectedDeliveryCombo?.countryLabel ||
    '';
  const deliveryFocused = Boolean(showReturnToContainerStudy);
  const defaultedDeliveryFor = useRef<string | null>(null);
  const requiredMetals = useMemo(
    () =>
      requiredMetalsForLines(
        (inquiry.lines || []).map((line) => ({
          conductor: line.conductor,
          cableDescription: line.cableDescription,
        }))
      ),
    [inquiry.lines]
  );
  const requiredMetalsRef = useRef(requiredMetals);
  requiredMetalsRef.current = requiredMetals;

  const publishedQuotePatch = (
    quotes: {
      copper: { id: string; quoteDate: string; cashAsk: number } | null;
      aluminium: { id: string; quoteDate: string; cashAsk: number } | null;
    }
  ) =>
    applyPublishedMetalQuotesToForm(
      formRef.current,
      {
        copper: quotes.copper ? { ...quotes.copper, threeMonthAsk: null } : null,
        aluminium: quotes.aluminium ? { ...quotes.aluminium, threeMonthAsk: null } : null,
      },
      requiredMetalsRef.current
    );

  const onMetalPriceDateChange = (value: string) => {
    const requestKey = value || 'latest';
    requestedMetalDate.current = requestKey;
    onChange({ metalPriceDate: value });
    if (!isEditable || !jwtToken) return;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
    void fetchMarketMetalQuotesForDate(jwtToken, date)
      .then((quotes) => {
        if (requestedMetalDate.current !== requestKey) return;
        const patch = publishedQuotePatch(quotes);
        if (Object.keys(patch).length > 0) onChange(patch);
      })
      .catch(() => undefined);
  };

  useEffect(() => {
    if (!isEditable || !jwtToken) return;
    const needsCopper = requiredMetals.copper && !form.copperPriceRate;
    const needsAluminium = requiredMetals.aluminium && !form.aluminiumPriceRate;
    if (!needsCopper && !needsAluminium) return;
    const requestedDate = /^\d{4}-\d{2}-\d{2}$/.test(form.metalPriceDate) ? form.metalPriceDate : '';
    const key = `${inquiry.id}|${requestedDate}|${form.copperPriceRate}|${form.aluminiumPriceRate}|${requiredMetals.copper}|${requiredMetals.aluminium}`;
    if (requestedMetalDate.current === `loaded:${key}`) return;
    requestedMetalDate.current = `loaded:${key}`;
    void fetchMarketMetalQuotesForDate(jwtToken, requestedDate || undefined)
      .then((quotes) => {
        if (requestedMetalDate.current !== `loaded:${key}`) return;
        const patch = publishedQuotePatch(quotes);
        if (Object.keys(patch).length > 0) onChange(patch);
      })
      .catch(() => undefined);
  }, [
    form.aluminiumPriceRate,
    form.copperPriceRate,
    form.metalPriceDate,
    inquiry.id,
    isEditable,
    jwtToken,
    onChange,
    requiredMetals.aluminium,
    requiredMetals.copper,
  ]);

  const metalNote = (metal: 'copper' | 'aluminium') => {
    const required = metal === 'copper' ? requiredMetals.copper : requiredMetals.aluminium;
    const note = metalPriceFieldNote(form, metal, { required });
    if (!note.text) return null;
    return (
      <div
        className={
          note.tone === 'warn'
            ? 'text-[10px] font-semibold text-amber-800 bg-amber-50 px-2 py-0.5 rounded-none border border-amber-200'
            : note.tone === 'muted'
              ? 'text-[10px] font-semibold text-slate-500 bg-slate-50 px-2 py-0.5 rounded-none border border-slate-200'
              : 'text-[10px] font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-none border border-emerald-200'
        }
      >
        {note.text}
      </div>
    );
  };

  const metalLabel = (label: string, required: boolean) => (
    <>
      {label}
      {required ? <span className="text-red-500"> *</span> : null}
    </>
  );

  useEffect(() => {
    if (!isEditable) return;
    if (defaultedDeliveryFor.current === inquiry.id) return;
    if (form.deliveryDestination || form.destinationPortCode) {
      defaultedDeliveryFor.current = inquiry.id;
      return;
    }
    if (deliveryCombinations.length === 0) return;
    const preferred = deliveryCombinations.find((row) => row.isDefault) || deliveryCombinations[0];
    defaultedDeliveryFor.current = inquiry.id;
    onChange({
      ...applySelectedDeliveryCombination(preferred),
      destinationCountryCode: preferred.countryCode,
    });
  }, [
    deliveryCombinations,
    form.deliveryDestination,
    form.destinationPortCode,
    inquiry.id,
    isEditable,
    onChange,
  ]);

  // Section 1: Commercial Details
  const renderCommercialDetails = () => {
    const hasAny = [
      'transactionType',
      'inquiryDate',
      'customerReference',
      'customerName',
      'organization',
      'contactPerson',
      'salesAgent',
      'projectName',
    ].some(show);

    if (!hasAny) return null;

    return (
      <div className="bg-white border border-slate-200 rounded-none p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100">
            <Building2 className="h-4 w-4 text-brand-600" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-brand-800">
              Commercial Details
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {show('transactionType') && (
              <HeaderField
                label={
                  <>
                    Transaction Type <span className="text-red-500">*</span>
                  </>
                }
              >
                {isEditable ? (
                  <select
                    value={form.transactionType}
                    onChange={(e) => onChange({ transactionType: e.target.value })}
                    className={inputClass}
                  >
                    {TRANSACTION_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className={readOnlyClass}>{form.transactionType}</div>
                )}
              </HeaderField>
            )}

            {show('inquiryDate') && (
              <HeaderField
                label={
                  <>
                    Trx Date <span className="text-red-500">*</span>
                  </>
                }
              >
                {isEditable ? (
                  <input
                    type="date"
                    value={form.inquiryDate}
                    onChange={(e) => onChange({ inquiryDate: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.inquiryDate || '—'}</div>
                )}
              </HeaderField>
            )}

            {show('customerReference') && (
              <HeaderField
                label={
                  <>
                    Ref. No <span className="text-red-500">*</span>
                  </>
                }
              >
                {canSave ? (
                  <input
                    type="text"
                    value={form.customerReference}
                    onChange={(e) => onChange({ customerReference: e.target.value })}
                    className={`${inputClass} font-mono font-bold text-blue-700`}
                  />
                ) : (
                  <div className={`${readOnlyClass} font-mono font-bold text-blue-700`}>
                    {form.customerReference || '—'}
                  </div>
                )}
              </HeaderField>
            )}

            {show('customerName') && (
              <HeaderField
                label={
                  <>
                    Customer <span className="text-red-500">*</span>
                  </>
                }
              >
                <div className="flex items-center gap-1.5">
                  {isEditable && !isCustomer ? (
                    <input
                      type="text"
                      value={form.customerName}
                      onChange={(e) => onChange({ customerName: e.target.value })}
                      className={`${inputClass} font-bold`}
                    />
                  ) : (
                    <div className={`${readOnlyClass} font-bold`}>{form.customerName}</div>
                  )}
                  {isEditable && !isCustomer && (
                    <button
                      type="button"
                      title="Add New Customer"
                      className="p-2 bg-emerald-600 text-white rounded-none hover:bg-emerald-700 shrink-0"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </HeaderField>
            )}

            {show('organization') && (
              <HeaderField
                label={
                  <>
                    Organization <span className="text-red-500">*</span>
                  </>
                }
              >
                {isEditable ? (
                  <select
                    value={form.organization}
                    onChange={(e) => onChange({ organization: e.target.value })}
                    className={inputClass}
                  >
                    {ORGANIZATION_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className={readOnlyClass}>{form.organization}</div>
                )}
              </HeaderField>
            )}

            {show('contactPerson') && (
              <HeaderField label="Contact Person">
                {isEditable ? (
                  <input
                    type="text"
                    value={form.contactPerson}
                    onChange={(e) => onChange({ contactPerson: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.contactPerson || '—'}</div>
                )}
              </HeaderField>
            )}

            {show('salesAgent') && (
              <HeaderField label="Sales Agent">
                {isEditable ? (
                  <input
                    type="text"
                    value={form.salesAgent}
                    onChange={(e) => onChange({ salesAgent: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.salesAgent || '—'}</div>
                )}
              </HeaderField>
            )}

            {show('projectName') && (
              <HeaderField label="Project Name" className="sm:col-span-2">
                {isEditable ? (
                  <input
                    type="text"
                    value={form.projectName}
                    onChange={(e) => onChange({ projectName: e.target.value })}
                    className={`${inputClass} font-semibold`}
                  />
                ) : (
                  <div className={`${readOnlyClass} font-semibold`}>
                    {form.projectName || '—'}
                  </div>
                )}
              </HeaderField>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Section 2: Pricing & Currency
  const renderPricingAndCurrency = () => {
    const hasAny = [
      'currency',
      'exchangeRate',
      'rawMaterialCurrency',
      'rawMaterialExchangeRate',
      'copperPriceRate',
      'aluminiumPriceRate',
    ].some(show);

    if (!hasAny) return null;


    return (
      <div className="bg-white border border-slate-200 rounded-none p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100">
            <Coins className="h-4 w-4 text-brand-600" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-brand-800">
              Pricing & Currency
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {show('currency') && (
              <HeaderField
                label={
                  <>
                    Currency <span className="text-red-500">*</span>
                  </>
                }
              >
                {isEditable ? (
                  <select
                    value={form.currency}
                    onChange={(e) => onChange(applyInquiryCurrencyChange(form, e.target.value))}
                    className={inputClass}
                  >
                    {CURRENCY_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className={readOnlyClass}>{form.currency}</div>
                )}
              </HeaderField>
            )}

            {show('exchangeRate') && (
              <HeaderField label="Exchange Rate">
                {isEditable ? (
                  <input
                    type="number"
                    step="any"
                    value={form.exchangeRate}
                    onChange={(e) => onChange({ exchangeRate: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.exchangeRate || '—'}</div>
                )}
              </HeaderField>
            )}

            {show('rawMaterialCurrency') && (
              <HeaderField label="Raw Material Currency">
                <div className={readOnlyClass}>{form.currency}</div>
              </HeaderField>
            )}

            {show('rawMaterialExchangeRate') && (
              <HeaderField label="Raw Material Exchange Rate">
                {isEditable ? (
                  <input
                    type="number"
                    step="any"
                    value={form.rawMaterialExchangeRate}
                    onChange={(e) => onChange({ rawMaterialExchangeRate: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.rawMaterialExchangeRate || '—'}</div>
                )}
              </HeaderField>
            )}

            {show('copperPriceRate') && (
              <HeaderField
                label={metalLabel('Copper Price', requiredMetals.copper)}
              >
                {metalRatesEditable ? (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={form.copperPriceRate}
                        onChange={(e) =>
                          onChange(
                            metalRateEditPatch('copper', e.target.value, form.originalSystemDefaultCopperRate, {
                              marketPriceId: form.copperMarketPriceId,
                              marketQuoteDate: form.copperMarketQuoteDate,
                            })
                          )
                        }
                        className={metalInputClass}
                      />
                      <span className={uomFixedClass}>USD/MT</span>
                    </div>
                    {metalNote('copper')}
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className={readOnlyClass}>
                      {form.copperPriceRate ? `${form.copperPriceRate} USD/MT` : '—'}
                    </div>
                    {metalNote('copper')}
                  </div>
                )}
              </HeaderField>
            )}

            {show('aluminiumPriceRate') && (
              <HeaderField
                label={metalLabel('Aluminium Price', requiredMetals.aluminium)}
              >
                {metalRatesEditable ? (
                  <div className="space-y-1">
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        step="any"
                        min="0"
                        value={form.aluminiumPriceRate}
                        onChange={(e) =>
                          onChange(
                            metalRateEditPatch('aluminium', e.target.value, form.originalSystemDefaultAluminiumRate, {
                              marketPriceId: form.aluminiumMarketPriceId,
                              marketQuoteDate: form.aluminiumMarketQuoteDate,
                            })
                          )
                        }
                        className={metalInputClass}
                      />
                      <span className={uomFixedClass}>USD/MT</span>
                    </div>
                    {metalNote('aluminium')}
                  </div>
                ) : (
                  <div className="space-y-1">
                    <div className={readOnlyClass}>
                      {form.aluminiumPriceRate ? `${form.aluminiumPriceRate} USD/MT` : '—'}
                    </div>
                    {metalNote('aluminium')}
                  </div>
                )}
              </HeaderField>
            )}
          </div>
        </div>

        <div className="mt-3 pt-2.5 border-t border-slate-100 flex items-start gap-1.5 text-[11px] text-blue-700 bg-blue-50/70 p-2 rounded-none">
          <Info className="h-3.5 w-3.5 shrink-0 mt-0.5 text-blue-600" />
          <span>
            {metalRatesEditable
              ? 'System LME defaults are inherited. VIP customers may override these prices for this inquiry only (global LME is unchanged).'
              : quotationIssued
                ? 'Metal prices are locked after the quotation was issued.'
                : 'System LME defaults are inherited. Metal price override is available on VIP Fast Track inquiries only.'}
          </span>
        </div>
      </div>
    );
  };

  // Section 3: Delivery Information
  const renderDeliveryInformation = () => {
    const hasAny = [
      'incoterms',
      'deliveryDestination',
      'requestedDeliveryDate',
      'salesComments',
    ].some(show);

    if (!hasAny) return null;

    return (
      <div
        id="inquiry-delivery-information"
        data-delivery-information="true"
        className={`bg-white border rounded-none p-4 flex flex-col justify-between ${
          deliveryFocused ? 'border-amber-400 ring-2 ring-amber-300' : 'border-slate-200'
        }`}
      >
        <div>
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100">
            <Truck className="h-4 w-4 text-brand-600" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-brand-800">
              Delivery Information
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-3 text-xs">
            {show('incoterms') && (
              <HeaderField
                label={
                  <>
                    Incoterm <span className="text-red-500">*</span>
                  </>
                }
              >
                {isEditable ? (
                  <select
                    value={incotermSelect.selectedCode}
                    onChange={(e) => {
                      const code = e.target.value;
                      onChange({ incoterms: code, deliveryTerms: code });
                    }}
                    className={`${inputClass} font-semibold text-slate-900`}
                    data-incoterm-master-select="true"
                  >
                    <option value="">Select Incoterm</option>
                    {incotermSelect.options.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <div className={readOnlyClass}>
                    {incotermConfigured
                      ? incotermSelect.options.find((opt) => opt.value === incotermSelect.selectedCode)?.label ||
                        incotermSelect.selectedCode
                      : incotermSelect.unresolvedCurrent
                        ? `${incotermSelect.unresolvedCurrent} — Not Configured`
                        : 'Not Configured'}
                  </div>
                )}
                {!incotermConfigured ? (
                  <p className="text-[11px] text-amber-800">
                    {incotermSelect.unresolvedCurrent
                      ? `${incotermSelect.unresolvedCurrent} — Not Configured. Select an approved Incoterm Master record.`
                      : 'Incoterm must be selected from the approved Incoterm Master.'}
                  </p>
                ) : null}
                {incotermMasters.length === 0 ? (
                  <p className="text-[11px] text-slate-500">No approved Incoterm Master records are available.</p>
                ) : null}
              </HeaderField>
            )}

            {show('deliveryDestination') && (
              <>
                <HeaderField label="Country">
                  {isEditable && countryOptions.length > 0 ? (
                    <select
                      value={selectedCountryCode}
                      onChange={(e) =>
                        onChange({
                          destinationCountryCode: e.target.value,
                          destinationPortCode: '',
                          deliveryDestination: '',
                        })
                      }
                      className={`${inputClass} font-semibold text-slate-900`}
                      data-destination-country-select="true"
                    >
                      <option value="">Select country</option>
                      {countryOptions.map((row) => (
                        <option key={row.countryCode} value={row.countryCode}>
                          {row.countryLabel}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div className={readOnlyClass}>{destinationCountryLabel || '—'}</div>
                  )}
                </HeaderField>
                <HeaderField label="Destination Port">
                  {isEditable && portOptions.length > 0 ? (
                    <select
                      value={form.destinationPortCode}
                      onChange={(e) => {
                        const port = portOptions.find((row) => row.code === e.target.value);
                        onChange({
                          destinationPortCode: port?.code || '',
                          destinationCountryCode: port?.countryCode || selectedCountryCode,
                          deliveryDestination: port?.name || '',
                        });
                      }}
                      className={`${inputClass} font-semibold text-slate-900`}
                      data-destination-port-master-select="true"
                      data-customer-master-destination={destinationConfigured ? 'configured' : 'not-configured'}
                    >
                      <option value="">Select destination port</option>
                      {portOptions.map((row) => (
                        <option key={row.code} value={row.code}>
                          {row.name}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <div
                      className={readOnlyClass}
                      data-destination-port-master-select="true"
                      data-customer-master-destination={destinationConfigured ? 'configured' : 'not-configured'}
                    >
                      {form.destinationPortCode || form.deliveryDestination || CUSTOMER_MASTER_DESTINATION_NOT_CONFIGURED_MESSAGE}
                    </div>
                  )}
                </HeaderField>
              </>
            )}

            {show('requestedDeliveryDate') && (
              <HeaderField label="Delivery Date">
                {isEditable ? (
                  <input
                    type="date"
                    value={form.requestedDeliveryDate}
                    onChange={(e) => onChange({ requestedDeliveryDate: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.requestedDeliveryDate || '—'}</div>
                )}
              </HeaderField>
            )}

            {show('salesComments') && (
              <HeaderField label="Sales Comments">
                {isEditable ? (
                  <textarea
                    rows={2}
                    value={form.salesComments}
                    onChange={(e) => onChange({ salesComments: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.salesComments || '—'}</div>
                )}
              </HeaderField>
            )}
          </div>
          {showReturnToContainerStudy && onReturnToContainerStudy ? (
            <button
              type="button"
              onClick={onReturnToContainerStudy}
              className="mt-3 inline-flex items-center px-3 py-1.5 rounded-none border border-blue-300 bg-blue-50 text-blue-800 font-bold hover:bg-blue-100"
              data-return-to-container-study="true"
            >
              Return to Container Study
            </button>
          ) : null}
        </div>
      </div>
    );
  };
  const renderStatusAndOwnership = () => {
    const hasAny = ['status', 'versionNo', 'quotationOwner', 'notes'].some(show);
    if (!hasAny) return null;

    return (
      <div className="bg-white border border-slate-200 rounded-none p-4 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-2 pb-3 mb-3 border-b border-slate-100">
            <ShieldCheck className="h-4 w-4 text-brand-600" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-brand-800">
              Status & Ownership
            </h3>
          </div>

          <div className="grid grid-cols-1 gap-3 text-xs">
            {show('status') && (
              <HeaderField label="Status">
                <div className="py-1">
                  {!isCustomer && statusText ? (
                    <span className="text-xs font-semibold text-[#002f60]" data-testid="header-status-where-now">
                      {statusText}
                    </span>
                  ) : (
                    <StatusBadge status={inquiry.status} label={statusLabel} />
                  )}
                </div>
              </HeaderField>
            )}

            <HeaderField label="Process">
              <div className="py-1">
                <span className="inline-flex items-center rounded-none border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
                  {processLabel}
                </span>
              </div>
            </HeaderField>

            {show('versionNo') && (
              <HeaderField label="Version No">
                <div className="flex items-center gap-1.5">
                  <input
                    type="number"
                    readOnly
                    value={form.versionNo}
                    className={`${readOnlyClass} font-bold`}
                  />
                  {canNewVersion && onNewVersion && (
                    <button
                      type="button"
                      onClick={onNewVersion}
                      className="px-2.5 py-2 bg-brand-600 hover:bg-brand-700 text-white rounded-none font-bold text-xs shrink-0 shadow flex items-center gap-1"
                      title="Create new inquiry version"
                    >
                      <Plus className="h-3 w-3" />
                      <span>Version</span>
                    </button>
                  )}
                </div>
              </HeaderField>
            )}

            {show('quotationOwner') && (
              <HeaderField label="Quotation Owner">
                {isEditable ? (
                  <input
                    type="text"
                    value={form.quotationOwner}
                    onChange={(e) => onChange({ quotationOwner: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.quotationOwner || '—'}</div>
                )}
              </HeaderField>
            )}

            {show('notes') && (
              <HeaderField label="Remarks">
                {canSave ? (
                  <textarea
                    rows={2}
                    value={form.notes}
                    onChange={(e) => onChange({ notes: e.target.value })}
                    className={inputClass}
                  />
                ) : (
                  <div className={readOnlyClass}>{form.notes || '—'}</div>
                )}
              </HeaderField>
            )}
          </div>
        </div>
      </div>
    );
  };

  const customerCardClass =
    'rounded-none border border-slate-200/80 bg-white p-4 min-w-0 flex flex-col justify-start';
  const customerTitleClass = 'flex items-center gap-2 pb-2 mb-3 border-b border-slate-100 font-display text-sm font-bold text-brand-600';
  const customerInputClass =
    'w-full h-9 bg-white border border-slate-200 rounded-none px-3 text-[13px] text-slate-800 font-medium placeholder-slate-400 outline-none transition-all focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20';
  const customerReadOnlyClass =
    'w-full h-9 flex items-center rounded-none border border-slate-200/80 px-3 bg-[#F1F4F9] text-[13px] font-medium text-slate-700 select-all';
  const customerMetalInputClass =
    'w-full h-9 bg-white border border-amber-300 rounded-none px-3 text-[13px] text-slate-900 font-semibold tabular-nums outline-none transition-all focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20';
  const paymentTermOptions = Array.from(
    new Set([...PAYMENT_TERM_OPTIONS, form.paymentTerms].filter((value) => String(value || '').trim()))
  );

  if (isCustomer) {
    return (
      <div className="space-y-4">
        <div id="inquiry-header" className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              onClick={() => setHeaderExpanded((open) => !open)}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-bold text-slate-700 hover:text-brand-700 rounded-none hover:bg-slate-100 transition-colors"
              aria-expanded={headerExpanded}
              aria-label={`Toggle ${headerTitle}`}
            >
              <ClipboardList className="h-4 w-4 text-brand-600" />
              <span>{headerTitle}</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-slate-400 transition-transform duration-200 ${headerExpanded ? 'rotate-180' : ''}`}
              />
            </button>
          </div>
          {headerExpanded && (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-4 items-start xl:grid-cols-4">
              <section className={customerCardClass}>
                <div className={customerTitleClass}>
                  <User className="h-4 w-4 text-brand-500" />
                  <h3 className="text-sm font-bold font-display text-brand-500">Customer Information</h3>
                </div>
                <div className="space-y-2.5">
                  <HeaderField
                    label={
                      <>
                        Customer <span className="text-red-500">*</span>
                      </>
                    }
                  >
                    <div className="relative">
                      <div className={`${customerReadOnlyClass} font-semibold pr-8`}>
                        {customerProfile?.companyName || form.customerName || '—'}
                      </div>
                      <Search className="h-3.5 w-3.5 text-slate-400 absolute end-2.5 top-1/2 -translate-y-1/2" />
                    </div>
                  </HeaderField>
                  <HeaderField label="Customer Code">
                    <div className={`${customerReadOnlyClass} font-mono`}>{customerProfile?.customerCode || inquiry.customerId || '—'}</div>
                  </HeaderField>
                  {show('contactPerson') && (
                    <HeaderField label="Contact Person">
                      {isEditable ? (
                        <input
                          type="text"
                          value={form.contactPerson}
                          onChange={(e) => onChange({ contactPerson: e.target.value })}
                          className={customerInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.contactPerson || '—'}</div>
                      )}
                    </HeaderField>
                  )}
                  <HeaderField label="Email">
                    <div className={customerReadOnlyClass}>{customerProfile?.email || '—'}</div>
                  </HeaderField>
                  <HeaderField label="Phone">
                    <div className={customerReadOnlyClass}>
                      {customerProfile?.phone ||
                        (typeof inquiry.commercialMetadata?.contactPhone === 'string'
                          ? inquiry.commercialMetadata.contactPhone
                          : '') ||
                        '—'}
                    </div>
                  </HeaderField>
                  {show('salesAgent') && (
                    <HeaderField label="Sales Agent">
                      {isEditable ? (
                        <input
                          type="text"
                          value={form.salesAgent}
                          onChange={(e) => onChange({ salesAgent: e.target.value })}
                          className={customerInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.salesAgent || '—'}</div>
                      )}
                    </HeaderField>
                  )}
                </div>
              </section>

              <section className={customerCardClass}>
                <div className={customerTitleClass}>
                  <ClipboardList className="h-4 w-4 text-brand-500" />
                  <h3 className="text-sm font-bold font-display text-brand-500">Project & Inquiry Information</h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
                  {show('transactionType') && (
                    <HeaderField label="Transaction Type">
                      {isEditable ? (
                        <select
                          value={form.transactionType}
                          onChange={(e) => onChange({ transactionType: e.target.value })}
                          className={customerInputClass}
                        >
                          {TRANSACTION_TYPE_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className={customerReadOnlyClass}>{form.transactionType}</div>
                      )}
                    </HeaderField>
                  )}
                  <HeaderField label="Inquiry No.">
                    <div className={`${customerReadOnlyClass} font-mono font-bold text-brand-600`}>{inquiry.inquiryNumber}</div>
                  </HeaderField>
                  {show('inquiryDate') && (
                    <HeaderField
                      label={
                        <>
                          Transaction Date <span className="text-red-500">*</span>
                        </>
                      }
                    >
                      {isEditable ? (
                        <input
                          type="date"
                          value={form.inquiryDate}
                          onChange={(e) => onChange({ inquiryDate: e.target.value })}
                          className={customerInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.inquiryDate || '—'}</div>
                      )}
                    </HeaderField>
                  )}
                  {show('projectName') && (
                    <HeaderField
                      label={
                        <>
                          Project Name / Reference <span className="text-red-500">*</span>
                        </>
                      }
                      className="sm:col-span-2"
                    >
                      {isEditable ? (
                        <input
                          type="text"
                          value={form.projectName}
                          onChange={(e) => onChange({ projectName: e.target.value })}
                          className={customerInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.projectName || '—'}</div>
                      )}
                    </HeaderField>
                  )}
                  <HeaderField label="End User" className="sm:col-span-2">
                    {isEditable ? (
                      <input
                        type="text"
                        value={form.endUser}
                        onChange={(e) => onChange({ endUser: e.target.value })}
                        className={customerInputClass}
                      />
                    ) : (
                      <div className={customerReadOnlyClass}>{form.endUser || '—'}</div>
                    )}
                  </HeaderField>
                  {show('customerReference') && (
                    <HeaderField label="Customer RFQ No.">
                      {isEditable ? (
                        <input
                          type="text"
                          value={form.customerReference}
                          onChange={(e) => onChange({ customerReference: e.target.value })}
                          className={customerInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.customerReference || '—'}</div>
                      )}
                    </HeaderField>
                  )}
                  <HeaderField label="Customer PO / Tender No.">
                    {isEditable ? (
                      <input
                        type="text"
                        value={form.customerPoTenderNo}
                        onChange={(e) => onChange({ customerPoTenderNo: e.target.value })}
                        className={customerInputClass}
                      />
                    ) : (
                      <div className={customerReadOnlyClass}>{form.customerPoTenderNo || '—'}</div>
                    )}
                  </HeaderField>
                  <HeaderField
                    label={
                      <>
                        Inquiry Type <span className="text-red-500">*</span>
                      </>
                    }
                    className="sm:col-span-2"
                  >
                    <select
                      aria-label="Inquiry Type"
                      value={form.inquiryKind === 'TECHNICAL' ? 'TECHNICAL' : 'PRICE'}
                      disabled={!isEditable}
                      onChange={(e) => onChange({ inquiryKind: e.target.value === 'TECHNICAL' ? 'TECHNICAL' : 'PRICE' })}
                      className={customerInputClass}
                    >
                      <option value="PRICE">Price Inquiry</option>
                      <option value="TECHNICAL">Technical Inquiry</option>
                    </select>
                  </HeaderField>
                </div>
              </section>

              <section className={customerCardClass} data-customer-pricing-card="true">
                <div className={customerTitleClass}>
                  <Coins className="h-4 w-4 text-brand-500" />
                  <h3 className="text-sm font-bold font-display text-brand-500">Pricing & Currency</h3>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2.5">
                  {show('currency') && (
                    <HeaderField label="Currency" className="sm:col-span-2">
                      {isEditable ? (
                        <select
                          value={form.currency}
                          onChange={(e) => onChange(applyInquiryCurrencyChange(form, e.target.value))}
                          className={customerInputClass}
                        >
                          {CURRENCY_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className={customerReadOnlyClass}>{form.currency}</div>
                      )}
                    </HeaderField>
                  )}
                  {show('rawMaterialCurrency') && (
                    <HeaderField label="Raw Material Currency" className="sm:col-span-2">
                      <div className={customerReadOnlyClass}>{form.rawMaterialCurrency || form.currency}</div>
                    </HeaderField>
                  )}
                  {show('copperPriceRate') && (
                    <HeaderField label={metalLabel('Copper Price (MT)', requiredMetals.copper)}>
                      {metalRatesEditable ? (
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={form.copperPriceRate}
                          onChange={(e) =>
                            onChange(
                              metalRateEditPatch('copper', e.target.value, form.originalSystemDefaultCopperRate, {
                                marketPriceId: form.copperMarketPriceId,
                                marketQuoteDate: form.copperMarketQuoteDate,
                              })
                            )
                          }
                          className={customerMetalInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.copperPriceRate || '—'}</div>
                      )}
                      <div className="mt-1">{metalNote('copper')}</div>
                    </HeaderField>
                  )}
                  {show('aluminiumPriceRate') && (
                    <HeaderField label={metalLabel('Aluminum Price (MT)', requiredMetals.aluminium)}>
                      {metalRatesEditable ? (
                        <input
                          type="number"
                          step="any"
                          min="0"
                          value={form.aluminiumPriceRate}
                          onChange={(e) =>
                            onChange(
                              metalRateEditPatch('aluminium', e.target.value, form.originalSystemDefaultAluminiumRate, {
                                marketPriceId: form.aluminiumMarketPriceId,
                                marketQuoteDate: form.aluminiumMarketQuoteDate,
                              })
                            )
                          }
                          className={customerMetalInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.aluminiumPriceRate || '—'}</div>
                      )}
                      <div className="mt-1">{metalNote('aluminium')}</div>
                    </HeaderField>
                  )}
                  <HeaderField label="Metal Price Date" className="sm:col-span-2">
                    {isEditable ? (
                      <input
                        type="date"
                        value={form.metalPriceDate}
                        onChange={(e) => onMetalPriceDateChange(e.target.value)}
                        className={customerInputClass}
                      />
                    ) : (
                      <div className={customerReadOnlyClass}>{form.metalPriceDate || '—'}</div>
                    )}
                  </HeaderField>
                  <HeaderField label="Price Basis" className="sm:col-span-2">
                    <div className={customerReadOnlyClass}>{form.priceBasis || 'LME'}</div>
                  </HeaderField>
                </div>
              </section>

              <section
                id="inquiry-delivery-information"
                data-delivery-information="true"
                className={`${customerCardClass} ${
                  deliveryFocused ? 'border-amber-400 ring-2 ring-amber-300' : ''
                }`}
              >
                <div className={customerTitleClass}>
                  <Truck className="h-4 w-4 text-brand-500" />
                  <h3 className="text-sm font-bold font-display text-brand-500">Delivery & Commercial</h3>
                </div>
                <div className="space-y-2.5">
                  <HeaderField
                    label={
                      <>
                        Required Quotation Date <span className="text-red-500">*</span>
                      </>
                    }
                  >
                    {isEditable ? (
                      <input
                        type="date"
                        value={form.requiredQuotationDate}
                        onChange={(e) => onChange({ requiredQuotationDate: e.target.value })}
                        className={customerInputClass}
                      />
                    ) : (
                      <div className={customerReadOnlyClass}>{form.requiredQuotationDate || '—'}</div>
                    )}
                  </HeaderField>
                  {show('requestedDeliveryDate') && (
                    <HeaderField label="Target Delivery Date">
                      {isEditable ? (
                        <input
                          type="date"
                          value={form.requestedDeliveryDate}
                          onChange={(e) => onChange({ requestedDeliveryDate: e.target.value })}
                          className={customerInputClass}
                        />
                      ) : (
                        <div className={customerReadOnlyClass}>{form.requestedDeliveryDate || '—'}</div>
                      )}
                    </HeaderField>
                  )}
                  {show('deliveryDestination') && (
                    <>
                      <HeaderField label="Country">
                        {isEditable && countryOptions.length > 0 ? (
                          <select
                            value={selectedCountryCode}
                            onChange={(e) =>
                              onChange({
                                destinationCountryCode: e.target.value,
                                destinationPortCode: '',
                                deliveryDestination: '',
                              })
                            }
                            className={customerInputClass}
                            data-destination-country-select="true"
                          >
                            <option value="">Select country</option>
                            {countryOptions.map((row) => (
                              <option key={row.countryCode} value={row.countryCode}>
                                {row.countryLabel}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className={customerReadOnlyClass}>{destinationCountryLabel || '—'}</div>
                        )}
                      </HeaderField>
                      <HeaderField label="Destination Port">
                        {isEditable && portOptions.length > 0 ? (
                          <select
                            value={form.destinationPortCode}
                            onChange={(e) => {
                              const port = portOptions.find((row) => row.code === e.target.value);
                              onChange({
                                destinationPortCode: port?.code || '',
                                destinationCountryCode: port?.countryCode || selectedCountryCode,
                                deliveryDestination: port?.name || '',
                              });
                            }}
                            className={customerInputClass}
                            data-destination-port-master-select="true"
                          >
                            <option value="">Select destination port</option>
                            {portOptions.map((row) => (
                              <option key={row.code} value={row.code}>
                                {row.name}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <div className={customerReadOnlyClass} data-destination-port-master-select="true">
                            {form.destinationPortCode ||
                              form.deliveryDestination ||
                              CUSTOMER_MASTER_DESTINATION_NOT_CONFIGURED_MESSAGE}
                          </div>
                        )}
                      </HeaderField>
                    </>
                  )}
                  {show('incoterms') && (
                    <HeaderField label="Incoterm">
                      {isEditable ? (
                        <select
                          value={incotermSelect.selectedCode}
                          onChange={(e) => {
                            const code = e.target.value;
                            onChange({ incoterms: code, deliveryTerms: code });
                          }}
                          className={customerInputClass}
                          data-incoterm-master-select="true"
                        >
                          <option value="">Select Incoterm</option>
                          {incotermSelect.options.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className={customerReadOnlyClass}>
                          {incotermConfigured
                            ? incotermSelect.options.find((opt) => opt.value === incotermSelect.selectedCode)?.label ||
                              incotermSelect.selectedCode
                            : 'Not Configured'}
                        </div>
                      )}
                    </HeaderField>
                  )}
                  {show('paymentTerms') && (
                    <HeaderField label="Payment Terms">
                      {isEditable ? (
                        <select
                          value={form.paymentTerms}
                          onChange={(e) => onChange({ paymentTerms: e.target.value })}
                          className={customerInputClass}
                        >
                          <option value="">Select</option>
                          {paymentTermOptions.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <div className={customerReadOnlyClass}>{form.paymentTerms || '—'}</div>
                      )}
                    </HeaderField>
                  )}
                  <HeaderField label="Delivery Address">
                    {isEditable ? (
                      <input
                        type="text"
                        value={form.deliveryAddress}
                        onChange={(e) => onChange({ deliveryAddress: e.target.value })}
                        className={customerInputClass}
                      />
                    ) : (
                      <div className={customerReadOnlyClass}>{form.deliveryAddress || '—'}</div>
                    )}
                  </HeaderField>
                  {showReturnToContainerStudy && onReturnToContainerStudy ? (
                    <button
                      type="button"
                      onClick={onReturnToContainerStudy}
                      className="inline-flex items-center px-3.5 py-2 rounded-none border border-brand-200 bg-brand-50 text-brand-800 font-bold hover:bg-brand-100 transition-colors shadow-2xs"
                      data-return-to-container-study="true"
                    >
                      Return to Container Study
                    </button>
                  ) : null}
                </div>
              </section>
            </div>
          )}
        </div>

        <div className="rounded-none border border-slate-200 bg-white overflow-hidden">
          <button
            type="button"
            onClick={() => setRemarksExpanded((open) => !open)}
            className="w-full flex items-center justify-between px-6 py-4 text-left hover:bg-slate-50/80 transition-colors"
            aria-expanded={remarksExpanded}
          >
            <span className="text-sm font-bold font-display text-slate-900">Customer Requirements & Special Conditions</span>
            <ChevronDown className={`h-4 w-4 text-brand-600 transition-transform duration-200 ${remarksExpanded ? 'rotate-180' : ''}`} />
          </button>
          {remarksExpanded && show('notes') && (
            <div className="px-6 pb-5 pt-1">
              <HeaderField label="Requirements & Special Instructions">
                {isEditable ? (
                  <textarea
                    rows={3}
                    value={form.notes}
                    onChange={(e) => onChange({ notes: e.target.value })}
                    placeholder="Add packaging, testing, marking or any special conditions…"
                    className={customerInputClass}
                  />
                ) : (
                  <div className={customerReadOnlyClass}>{form.notes || 'No special conditions provided.'}</div>
                )}
              </HeaderField>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="bg-white border border-slate-200 rounded-none overflow-hidden shadow-sm">
      <button
        type="button"
        onClick={() => setHeaderExpanded((open) => !open)}
        className="w-full flex items-center justify-between px-5 py-3.5 text-left bg-slate-50/50 hover:bg-slate-50 border-b border-slate-100 transition-colors"
        aria-expanded={headerExpanded}
      >
        <div className="flex items-center gap-2">
          <div className="p-1 rounded-none bg-brand-100 text-brand-700">
            <Building2 className="h-4 w-4" />
          </div>
          <span className="text-xs font-bold uppercase tracking-wider text-brand-800">
            {headerTitle}
          </span>
          {!headerExpanded && (
            <span className="ml-2 text-xs font-medium text-slate-500">
              {collapsedSummary}
            </span>
          )}
        </div>
        <ChevronDown
          className={`h-4 w-4 text-slate-400 transition-transform duration-200 ${
            headerExpanded ? '' : '-rotate-90'
          }`}
        />
      </button>

      {headerExpanded && (
        <div className="p-5 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-4 bg-slate-50/30">
          {renderCommercialDetails()}
          {renderPricingAndCurrency()}
          {renderDeliveryInformation()}
          {renderStatusAndOwnership()}
        </div>
      )}
    </div>
  );
};
