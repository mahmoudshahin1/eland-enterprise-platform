/** Add Customer and Edit customer: the form of the customer master, its users and its history. */
import React from 'react';
import { Check, Plus } from 'lucide-react';
import { formatProfileDateTime } from '../../../../domain/userProfileView';
import { MARKET_REGIONS } from '../../../../services/quotationFlowApiService';
import { Button, Card } from '../../../ui';
import { CheckField, Initials, InputField, SelectField, StateBadge } from '../AdminParts';
import { codeInWords } from '../adminTypes';
import type { AddressDraft, ContactDraft, CustomerDraft, CustomerForm, MappingDraft } from './customerDraft';

type Option = { id?: string; code?: string; name?: string };

const GRID = 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3';
const CUSTOMER_TYPES: Array<[string, string]> = [
  ['EPC_CUSTOMER', 'EPC customer'],
  ['DISTRIBUTOR', 'Distributor'],
  ['UTILITY', 'Utility'],
  ['OTHER', 'Other'],
];
const ADDRESS_FIELDS: Array<[Exclude<keyof AddressDraft, 'id' | 'isDefault' | 'active'>, string]> = [
  ['code', 'Code'],
  ['name', 'Name'],
  ['addressType', 'Address type'],
  ['line1', 'Line 1'],
  ['line2', 'Line 2'],
  ['city', 'City'],
  ['stateRegion', 'State or region'],
  ['countryCode', 'Country code'],
  ['postalCode', 'Postal code'],
];
const CONTACT_FIELDS: Array<[Exclude<keyof ContactDraft, 'id' | 'isPrimary' | 'active'>, string]> = [
  ['name', 'Name'],
  ['jobTitle', 'Job title'],
  ['email', 'Email'],
  ['phone', 'Phone'],
  ['mobile', 'Mobile'],
  ['department', 'Department'],
];
const MAPPING_FIELDS: Array<[Exclude<keyof MappingDraft, 'id' | 'active'>, string]> = [
  ['system', 'System'],
  ['externalCustomerCode', 'External customer code'],
  ['externalName', 'External name'],
  ['mappingStatus', 'Mapping status'],
];

/** One row of a list inside the form. */
const Entry: React.FC<{ title?: string; children: React.ReactNode }> = ({ title, children }) => (
  <div className="space-y-3 border-b border-line pb-4 last:border-b-0 last:pb-0">
    {title && <p className="text-[14px] font-semibold text-muted">{title}</p>}
    {children}
  </div>
);

const AddButton: React.FC<{ children: React.ReactNode; onClick: () => void }> = ({ children, onClick }) => (
  <Button size="sm" variant="secondary" leadingIcon={Plus} onClick={onClick}>
    {children}
  </Button>
);

export interface CustomerMasterFormProps {
  mode: 'add' | 'edit';
  draft: CustomerDraft;
  status?: string;
  masters: any;
  users: any[];
  audit: any[];
  assignUserId: string;
  onAssignUserId: (value: string) => void;
  onAssignUser: () => void;
  busy: boolean;
  onSave: () => void;
  onDeactivate?: () => void;
  onClose: () => void;
}

export const CustomerMasterForm: React.FC<CustomerMasterFormProps> = ({ mode, draft, status, masters, users, audit, assignUserId, onAssignUserId, onAssignUser, busy, onSave, onDeactivate, onClose }) => {
  const { form, set, addresses, contacts, deliveries, mappings } = draft;
  const title = mode === 'add' ? 'Add Customer' : `Edit ${form.code}`;

  const field = (key: keyof CustomerForm, label: string, readOnly = false) => <InputField label={label} value={form[key]} readOnly={readOnly} onChange={(e) => set(key, e.target.value)} />;
  const choice = (key: keyof CustomerForm, label: string, options: Option[] | undefined) => (
    <SelectField label={label} value={form[key]} onChange={(e) => set(key, e.target.value)}>
      <option value="">Not set</option>
      {(options || []).map((opt) => (
        <option key={opt.id || opt.code} value={opt.id || opt.code || ''}>
          {opt.code ? `${opt.code} — ${opt.name}` : opt.name}
        </option>
      ))}
    </SelectField>
  );
  /** Currencies and incoterms are stored by code, not by id. */
  const byCode = (options: any[] | undefined): Option[] => (options || []).map((o) => ({ code: o.code, name: o.name }));

  return (
    <section aria-label={title} className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <nav className="eq-crumbs" aria-label="Customer path">
            <button type="button" onClick={onClose}>
              Customers
            </button>
            <span aria-hidden>/</span>
            <span>{title}</span>
          </nav>
          <h2 className="eq-h1">{title}</h2>
          {mode === 'edit' && (
            <p className="mt-1 flex flex-wrap items-center gap-2 text-[15px] text-muted">
              {form.name} <StateBadge state={status} />
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={onClose}>
            Close
          </Button>
          {onDeactivate && (
            <Button variant="secondary" disabled={busy} onClick={onDeactivate}>
              Deactivate
            </Button>
          )}
          <Button leadingIcon={Check} disabled={busy} onClick={onSave}>
            {mode === 'add' ? 'Create customer' : 'Save changes'}
          </Button>
        </div>
      </div>

      <div className={`grid items-start gap-4 ${mode === 'edit' ? 'xl:grid-cols-[minmax(0,1fr)_320px]' : ''}`}>
        <div className="min-w-0 space-y-4">
          <Card title="1. Basic information">
            <div className={GRID}>
              {field('code', 'Customer code *', mode === 'edit')}
              {field('name', 'Customer name *')}
              {field('legalName', 'Legal name')}
              {field('companyLogoUrl', 'Company logo address')}
              {field('companyTagline', 'Company tagline')}
              {field('countryCode', 'Country')}
              {choice('customerGroupId', 'Customer group', masters.groups)}
              <SelectField label="Type" value={form.type} onChange={(e) => set('type', e.target.value)}>
                {CUSTOMER_TYPES.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </SelectField>
              <SelectField
                label="Default region"
                aria-label="Default region"
                hint="New Quotation proposes this region; Sales can change it per quotation."
                value={form.defaultMarketRegion}
                onChange={(e) => set('defaultMarketRegion', e.target.value)}
              >
                <option value="">Not set</option>
                {MARKET_REGIONS.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </SelectField>
            </div>
          </Card>

          <Card title="2. Address" action={<AddButton onClick={addresses.add}>Add address</AddButton>}>
            <div className="space-y-4">
              {addresses.rows.length === 0 && <p className="eq-muted">No address yet.</p>}
              {addresses.rows.map((row, i) => (
                <Entry key={row.id || i} title={row.name || `Address ${i + 1}`}>
                  <div className={GRID}>
                    {ADDRESS_FIELDS.map(([key, label]) => (
                      <InputField key={key} label={label} value={row[key]} onChange={(e) => addresses.change(i, { [key]: e.target.value })} />
                    ))}
                  </div>
                  <CheckField checked={row.isDefault} onChange={(e) => addresses.markOnly(i, 'isDefault', e.target.checked)}>
                    Default
                  </CheckField>
                </Entry>
              ))}
            </div>
          </Card>

          <Card title="3. Contacts" action={<AddButton onClick={contacts.add}>Add contact</AddButton>}>
            <div className="space-y-4">
              {contacts.rows.length === 0 && <p className="eq-muted">No contact yet.</p>}
              {contacts.rows.map((row, i) => (
                <Entry key={row.id || i}>
                  <div className={GRID}>
                    {CONTACT_FIELDS.map(([key, label]) => (
                      <InputField key={key} label={label} value={row[key]} onChange={(e) => contacts.change(i, { [key]: e.target.value })} />
                    ))}
                  </div>
                  <CheckField checked={row.isPrimary} onChange={(e) => contacts.markOnly(i, 'isPrimary', e.target.checked)}>
                    Primary
                  </CheckField>
                </Entry>
              ))}
            </div>
          </Card>

          <Card title="4. Commercial profile">
            <div className={GRID}>
              {choice('defaultCurrency', 'Currency', byCode(masters.currencies))}
              {choice('paymentTermId', 'Payment terms', masters.paymentTerms)}
              {choice('paymentMethodId', 'Payment method', masters.paymentMethods)}
              {choice('classificationId', 'Customer classification', masters.classifications)}
              {choice('segmentId', 'Customer segment', masters.segments)}
              {choice('defaultIncoterm', 'Default incoterm (optional)', byCode(masters.incoterms))}
              {field('paymentTerms', 'Legacy payment terms text')}
              {field('taxVatNumber', 'Tax / VAT')}
              {field('remarks', 'Remarks')}
            </div>
            <p className="eq-muted mt-3">Dropdowns list only existing master records. Empty lists mean no approved values have been loaded.</p>
          </Card>

          <Card title="5. Delivery preferences" action={<AddButton onClick={deliveries.add}>Add delivery preference</AddButton>}>
            <div className="space-y-4">
              {deliveries.rows.length === 0 && <p className="eq-muted">No delivery preference yet.</p>}
              {deliveries.rows.map((row, i) => (
                <Entry key={row.id || i}>
                  <div className={GRID}>
                    <InputField label="Country code" value={row.countryCode} onChange={(e) => deliveries.change(i, { countryCode: e.target.value })} />
                    <InputField label="Country label" value={row.countryLabel} onChange={(e) => deliveries.change(i, { countryLabel: e.target.value })} />
                    <SelectField label="Incoterm" value={row.incotermCode} onChange={(e) => deliveries.change(i, { incotermCode: e.target.value })}>
                      <option value="">Not set</option>
                      {(masters.incoterms || []).map((opt: any) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.code}
                        </option>
                      ))}
                    </SelectField>
                    <SelectField label="Destination port" value={row.destinationPortCode} onChange={(e) => deliveries.change(i, { destinationPortCode: e.target.value })}>
                      <option value="">Not set</option>
                      {(masters.destinationPorts || []).map((opt: any) => (
                        <option key={opt.code} value={opt.code}>
                          {opt.code} — {opt.name}
                        </option>
                      ))}
                    </SelectField>
                  </div>
                  <CheckField checked={row.isDefault} onChange={(e) => deliveries.markOnly(i, 'isDefault', e.target.checked)}>
                    Default
                  </CheckField>
                </Entry>
              ))}
            </div>
          </Card>

          <Card title="6. External mapping" action={<AddButton onClick={mappings.add}>Add mapping</AddButton>}>
            <div className="space-y-4">
              {mappings.rows.length === 0 && <p className="eq-muted">No mapping yet.</p>}
              {mappings.rows.map((row, i) => (
                <Entry key={row.id || i}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {MAPPING_FIELDS.map(([key, label]) => (
                      <InputField key={key} label={label} value={row[key]} onChange={(e) => mappings.change(i, { [key]: e.target.value })} />
                    ))}
                  </div>
                </Entry>
              ))}
            </div>
          </Card>
        </div>

        <div className="min-w-0 space-y-4">
          {mode === 'edit' && (
            <Card title="7. Customer users">
              <div className="space-y-3">
                <ul className="divide-y divide-line text-[14px]">
                  {users.map((u) => (
                    <li key={u.id} className="flex flex-wrap items-center gap-2.5 py-2.5 first:pt-0">
                      <Initials name={u.user?.fullName} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold text-ink">{u.user?.fullName}</span>
                        <span className="eq-muted block break-all">{u.user?.email}</span>
                      </span>
                      <StateBadge state={u.status} />
                    </li>
                  ))}
                  {users.length === 0 ? <li className="eq-muted">No users assigned.</li> : null}
                </ul>
                <InputField label="Existing user account id" value={assignUserId} onChange={(e) => onAssignUserId(e.target.value)} />
                <Button size="sm" variant="secondary" onClick={onAssignUser}>
                  Assign existing user
                </Button>
              </div>
            </Card>
          )}
          <Card
            title="8. Audit and status"
            subtitle="Status is changed with Activate or Deactivate. Deactivate keeps the customer, its users and its history; its users lose portal access until it is activated again. Nothing is deleted."
          >
            <ul className="max-h-[420px] space-y-3 overflow-auto text-[14px]">
              {audit.slice(0, 12).map((event) => (
                <li key={event.id} className="border-l-[3px] border-line-strong pl-3">
                  <span className="block font-semibold text-ink">{codeInWords(event.action)}</span>
                  {event.message && <span className="block break-words text-muted">{event.message}</span>}
                  <span className="block text-[12px] text-muted">{[event.actorName, event.at && formatProfileDateTime(event.at)].filter(Boolean).join(' · ')}</span>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </section>
  );
};
