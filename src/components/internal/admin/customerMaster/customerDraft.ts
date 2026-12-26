/** The customer master form: its rows, the empty ones, and the two ways between the server's record and the form. */
import { useState } from 'react';
import type { MarketRegion } from '../../../../services/quotationFlowApiService';

export type CustomerRow = {
  id: string;
  code: string;
  name: string;
  legalName?: string | null;
  countryCode?: string | null;
  type: string;
  status: string;
  defaultMarketRegion?: MarketRegion | null;
  defaultCurrency: string;
  defaultIncoterm?: string | null;
  paymentTerms?: string | null;
  taxVatNumber?: string | null;
  remarks?: string | null;
  companyLogoUrl?: string | null;
  companyTagline?: string | null;
  customerGroupId?: string | null;
  classificationId?: string | null;
  segmentId?: string | null;
  paymentTermId?: string | null;
  paymentMethodId?: string | null;
};

const EMPTY_FORM = {
  code: '',
  name: '',
  legalName: '',
  countryCode: '',
  type: 'OTHER',
  defaultMarketRegion: '',
  defaultCurrency: '',
  defaultIncoterm: '',
  paymentTerms: '',
  taxVatNumber: '',
  remarks: '',
  companyLogoUrl: '',
  companyTagline: '',
  customerGroupId: '',
  classificationId: '',
  segmentId: '',
  paymentTermId: '',
  paymentMethodId: '',
};
export type CustomerForm = typeof EMPTY_FORM;

const EMPTY_ADDRESS = { code: '', name: '', addressType: 'OTHER', line1: '', line2: '', city: '', stateRegion: '', countryCode: '', postalCode: '', isDefault: false, active: true };
const EMPTY_CONTACT = { name: '', jobTitle: '', email: '', phone: '', mobile: '', department: '', isPrimary: false, active: true };
const EMPTY_DELIVERY = { countryCode: '', countryLabel: '', incotermCode: '', destinationPortCode: '', isDefault: false, active: true };
const EMPTY_MAPPING = { system: '', externalCustomerCode: '', externalName: '', mappingStatus: 'PENDING', active: true };

export type Draft<T> = T & { id?: string };
export type AddressDraft = Draft<typeof EMPTY_ADDRESS>;
export type ContactDraft = Draft<typeof EMPTY_CONTACT>;
export type DeliveryDraft = Draft<typeof EMPTY_DELIVERY>;
export type MappingDraft = Draft<typeof EMPTY_MAPPING>;

/** A server row as form text: only the fields the form has, empty where the server has none. */
function toDraft<T extends Record<string, string | boolean>>(empty: T, row: any): Draft<T> {
  const draft: Record<string, unknown> = { id: row.id };
  for (const [key, blank] of Object.entries(empty)) {
    if (key === 'active') draft[key] = row[key] !== false;
    else draft[key] = typeof blank === 'boolean' ? Boolean(row[key]) : row[key] || blank;
  }
  return draft as Draft<T>;
}

/** One list of the form (addresses, contacts, ...): add an empty row, change one row, or mark one row only. */
function useDraftRows<T extends Record<string, string | boolean>>(empty: T) {
  const [rows, setRows] = useState<Draft<T>[]>([]);
  return {
    rows,
    clear: () => setRows([]),
    load: (list: any[] | undefined) => setRows((list || []).map((row) => toDraft(empty, row))),
    add: () => setRows((prev) => [...prev, { ...empty }]),
    change: (index: number, part: Partial<T>) => setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...part } : row))),
    /** The mark (Default, Primary) belongs to one row: setting it here takes it off the others. */
    markOnly: (index: number, key: keyof T, on: boolean) => setRows((prev) => prev.map((row, i) => ({ ...row, [key]: i === index ? on : false }))),
  };
}

export function useCustomerDraft() {
  const [form, setForm] = useState<CustomerForm>(EMPTY_FORM);
  const addresses = useDraftRows(EMPTY_ADDRESS);
  const contacts = useDraftRows(EMPTY_CONTACT);
  const deliveries = useDraftRows(EMPTY_DELIVERY);
  const mappings = useDraftRows(EMPTY_MAPPING);

  return {
    form,
    addresses,
    contacts,
    deliveries,
    mappings,
    set: (key: keyof CustomerForm, value: string) => setForm((prev) => ({ ...prev, [key]: value })),
    reset: () => {
      setForm(EMPTY_FORM);
      for (const list of [addresses, contacts, deliveries, mappings]) list.clear();
    },
    load: (customer: any, detail: any) => {
      const next = { ...EMPTY_FORM };
      for (const key of Object.keys(EMPTY_FORM) as Array<keyof CustomerForm>) next[key] = customer[key] || EMPTY_FORM[key];
      setForm(next);
      addresses.load(detail.addresses);
      contacts.load(detail.contacts);
      deliveries.load(detail.deliveryPreferences);
      mappings.load(detail.externalMappings);
    },
    /** What the server saves: an empty field goes as "no value". */
    payload: () => ({
      code: form.code,
      name: form.name,
      legalName: form.legalName || null,
      countryCode: form.countryCode || null,
      type: form.type,
      defaultMarketRegion: form.defaultMarketRegion || null,
      defaultCurrency: form.defaultCurrency || undefined,
      defaultIncoterm: form.defaultIncoterm || null,
      paymentTerms: form.paymentTerms || null,
      taxVatNumber: form.taxVatNumber || null,
      remarks: form.remarks || null,
      companyLogoUrl: form.companyLogoUrl || null,
      companyTagline: form.companyTagline || null,
      customerGroupId: form.customerGroupId || null,
      classificationId: form.classificationId || null,
      segmentId: form.segmentId || null,
      paymentTermId: form.paymentTermId || null,
      paymentMethodId: form.paymentMethodId || null,
      addresses: addresses.rows,
      contacts: contacts.rows,
      deliveryPreferences: deliveries.rows,
      externalMappings: mappings.rows,
    }),
  };
}

export type CustomerDraft = ReturnType<typeof useCustomerDraft>;
