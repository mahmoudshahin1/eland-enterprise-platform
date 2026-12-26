/**
 * What the inquiry form and the inquiry list call their fields, and which of them they show. It writes a layer over
 * the fields the program already has; it adds no field and changes no table.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import type { PlatformFieldMetadata } from '../../platform/metadata/metadataService';
import { Badge, Card, ErrorState, Field, PermissionState, Select } from '../ui';
import { ErpFormPanel } from './ErpFormPanel';
import { ErpListPanel } from './ErpListPanel';

const ENTITIES = ['INQUIRY', 'INQUIRY_LINE', 'CUSTOMER'] as const;
const fieldKey = (field: PlatformFieldMetadata) => `${field.entityCode}:${field.fieldCode}`;

export function PlatformFieldMetadataAdmin() {
  const { jwtToken, currentUser } = useAuth();
  const token = jwtToken || (typeof localStorage !== 'undefined' ? localStorage.getItem('jwt_access_token') : null);
  const isCustomer = currentUser?.userType === 'customer';
  const [entity, setEntity] = useState<(typeof ENTITIES)[number]>('INQUIRY');
  const [fields, setFields] = useState<PlatformFieldMetadata[]>([]);
  const [selected, setSelected] = useState<PlatformFieldMetadata | null>(null);
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const editor = useRef<HTMLDivElement>(null);

  const headers = useMemo(
    () => ({
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    }),
    [token]
  );

  const load = useCallback(async () => {
    if (!token || isCustomer) return;
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(`/api/v2/metadata/fields?entity=${encodeURIComponent(entity)}`, { headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || `Failed to load metadata (${res.status})`);
        return;
      }
      setFields(data.fields || []);
    } finally {
      setLoading(false);
    }
  }, [entity, headers, isCustomer, token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!selected) return;
    setValues({
      label: selected.label,
      description: selected.description || '',
      visible: selected.visible,
      required: selected.required,
      displayOrder: selected.displayOrder,
      helpText: selected.helpText || '',
      section: selected.section || '',
    });
    // On a narrow screen the editor stands under the long list: bring it into view.
    editor.current?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  if (isCustomer) return <PermissionState moduleName="the field settings" />;

  const editorFields: PlatformFieldMetadata[] = [
    {
      entityCode: 'PLATFORM',
      fieldCode: 'label',
      label: 'Label',
      dataType: 'string',
      required: true,
      readOnly: false,
      visible: true,
      customerVisible: false,
      displayOrder: 1,
      section: 'Form & grid',
      source: 'CODE_MANIFEST',
    },
    {
      entityCode: 'PLATFORM',
      fieldCode: 'section',
      label: 'Section',
      dataType: 'string',
      required: false,
      readOnly: false,
      visible: true,
      customerVisible: false,
      displayOrder: 2,
      section: 'Form & grid',
      source: 'CODE_MANIFEST',
    },
    {
      entityCode: 'PLATFORM',
      fieldCode: 'displayOrder',
      label: 'Order',
      dataType: 'number',
      required: false,
      readOnly: false,
      visible: true,
      customerVisible: false,
      displayOrder: 3,
      section: 'Form & grid',
      source: 'CODE_MANIFEST',
    },
    {
      entityCode: 'PLATFORM',
      fieldCode: 'visible',
      label: 'Visible on form/list',
      dataType: 'boolean',
      required: false,
      readOnly: false,
      visible: true,
      customerVisible: false,
      displayOrder: 4,
      section: 'Form & grid',
      source: 'CODE_MANIFEST',
    },
    {
      entityCode: 'PLATFORM',
      fieldCode: 'required',
      label: 'Required',
      dataType: 'boolean',
      required: false,
      readOnly: Boolean(selected?.systemProtected),
      visible: true,
      customerVisible: false,
      displayOrder: 5,
      section: 'Form & grid',
      source: 'CODE_MANIFEST',
    },
    {
      entityCode: 'PLATFORM',
      fieldCode: 'description',
      label: 'Description',
      dataType: 'string',
      required: false,
      readOnly: false,
      visible: true,
      customerVisible: false,
      displayOrder: 6,
      section: 'Form & grid',
      source: 'CODE_MANIFEST',
    },
  ];

  return (
    <div className="space-y-5">
      <p className="max-w-4xl text-[14px]">
        Low-code overlays PlatformFieldDefinition on typed inquiry/customer columns. Changes apply to the commercial inquiry form and inquiry list immediately. Protected cost fields cannot be
        exposed to customers.
      </p>
      {error && !selected && <ErrorState title="The fields could not be loaded" message={error} />}
      <div className={`grid items-start gap-5 ${selected ? 'xl:grid-cols-[minmax(0,1fr)_380px]' : ''}`}>
        <div className="min-w-0 space-y-5">
          <Card>
            <Field label="Entity" htmlFor="field-entity" className="max-w-sm">
              <Select
                id="field-entity"
                value={entity}
                onChange={(e) => {
                  setSelected(null);
                  setEntity(e.target.value as (typeof ENTITIES)[number]);
                }}
              >
                {ENTITIES.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </Select>
            </Field>
          </Card>
          <ErpListPanel<PlatformFieldMetadata>
            title="Configured fields (runtime catalog)"
            subtitle="List/grid labels and visibility come from this catalog."
            rows={fields}
            rowKey={fieldKey}
            selectedKey={selected ? fieldKey(selected) : null}
            loadingMessage={loading ? 'Loading the fields…' : null}
            columns={[
              { id: 'fieldCode', header: 'Key', accessor: (r) => r.fieldCode },
              { id: 'label', header: 'Label', accessor: (r) => r.label },
              { id: 'visible', header: 'Visible', accessor: (r) => <Badge tone={r.visible ? 'success' : 'neutral'}>{r.visible ? 'Yes' : 'No'}</Badge> },
              { id: 'order', header: 'Order', numeric: true, accessor: (r) => String(r.displayOrder) },
              { id: 'source', header: 'Source', accessor: (r) => (r.source === 'CODE_MANIFEST' ? r.source : <Badge tone="info">{r.source}</Badge>) },
            ]}
            onRowClick={(row) => setSelected(row)}
            searchFilter={(row, q) =>
              `${row.fieldCode} ${row.label}`.toLowerCase().includes(q.toLowerCase())
            }
          />
        </div>
        {selected && (
          <div ref={editor} className="min-w-0 scroll-mt-24 xl:sticky xl:top-[90px]">
            <ErpFormPanel
              title={`Edit ${selected.entityCode}.${selected.fieldCode}`}
              subtitle={selected.systemProtected ? 'Protected field — customer visibility cannot be enabled.' : undefined}
              fields={editorFields}
              values={values}
              busy={busy}
              error={error}
              onChange={(code, value) => setValues((prev) => ({ ...prev, [code]: value }))}
              onSubmit={async () => {
                setBusy(true);
                setError(null);
                try {
                  const res = await fetch('/api/admin/platform/fields', {
                    method: 'POST',
                    headers,
                    body: JSON.stringify({
                      entityCode: selected.entityCode,
                      fieldCode: selected.fieldCode,
                      label: String(values.label || selected.label),
                      dataType: selected.dataType,
                      description: values.description,
                      section: values.section || selected.section,
                      visible: Boolean(values.visible),
                      required: Boolean(values.required),
                      displayOrder: Number(values.displayOrder ?? selected.displayOrder),
                      customerVisible: selected.customerVisible,
                      readOnly: selected.readOnly,
                    }),
                  });
                  const data = await res.json().catch(() => ({}));
                  if (!res.ok) {
                    setError(data.error || `Save failed (${res.status})`);
                    return;
                  }
                  await load();
                } finally {
                  setBusy(false);
                }
              }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
