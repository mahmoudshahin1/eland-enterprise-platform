/** A form of the V2 pages, drawn from the descriptions of its fields. */
import React, { useId, useMemo } from 'react';
import { Check } from 'lucide-react';
import { Button, Card, ErrorState, Field, Input, PermissionState } from '../ui';
import type { PlatformFieldMetadata } from '../../platform/metadata/metadataService';

export interface ErpFormPanelProps {
  title: string;
  subtitle?: string;
  fields: PlatformFieldMetadata[];
  values: Record<string, unknown>;
  onChange: (fieldCode: string, value: unknown) => void;
  onSubmit?: () => void;
  submitLabel?: string;
  readOnly?: boolean;
  permissionDenied?: boolean;
  busy?: boolean;
  error?: string | null;
  /** Hide fields the actor cannot see (field security projection). */
  visibleFieldFilter?: (field: PlatformFieldMetadata) => boolean;
}

function coerceInputType(dataType: string): string {
  const t = dataType.toLowerCase();
  if (t === 'number' || t === 'decimal' || t === 'integer') return 'number';
  if (t === 'boolean') return 'checkbox';
  if (t === 'date') return 'date';
  if (t === 'datetime') return 'datetime-local';
  return 'text';
}

export function ErpFormPanel({
  title,
  subtitle,
  fields,
  values,
  onChange,
  onSubmit,
  submitLabel = 'Save',
  readOnly,
  permissionDenied,
  busy,
  error,
  visibleFieldFilter,
}: ErpFormPanelProps) {
  const visible = useMemo(() => {
    const base = fields.filter((f) => f.visible !== false);
    const filtered = visibleFieldFilter ? base.filter(visibleFieldFilter) : base;
    return [...filtered].sort((a, b) => a.displayOrder - b.displayOrder);
  }, [fields, visibleFieldFilter]);

  const formId = useId();
  const sections = useMemo(() => {
    const map = new Map<string, PlatformFieldMetadata[]>();
    for (const f of visible) {
      const key = f.section || f.tab || 'General';
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(f);
    }
    return [...map.entries()];
  }, [visible]);

  if (permissionDenied) return <PermissionState moduleName={title} />;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit?.();
      }}
    >
      <Card
        title={title}
        subtitle={subtitle}
        footer={
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="eq-muted min-w-0 flex-1 basis-48">Metadata source: PlatformFieldDefinition overlays code manifests — not EAV storage.</p>
            {onSubmit && !readOnly && (
              <Button type="submit" leadingIcon={Check} disabled={busy}>
                {busy ? 'Saving…' : submitLabel}
              </Button>
            )}
          </div>
        }
      >
        <div className="space-y-5">
          {error && <ErrorState title="The last step failed" message={error} />}
          {sections.map(([section, sectionFields]) => (
            <fieldset key={section} className="min-w-0">
              <legend className="mb-3 text-[13px] font-semibold text-muted">{section}</legend>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-1">
                {sectionFields.map((f) => {
                  const locked = readOnly || f.readOnly;
                  const inputType = coerceInputType(f.dataType);
                  const value = values[f.fieldCode];
                  const inputId = `${formId}-${f.fieldCode}`;
                  if (inputType === 'checkbox') {
                    return (
                      <label key={f.fieldCode} className="flex items-center gap-2 text-[14px] font-semibold text-ink sm:col-span-2 xl:col-span-1">
                        <input
                          type="checkbox"
                          className="h-4 w-4"
                          checked={Boolean(value)}
                          disabled={locked}
                          onChange={(e) => onChange(f.fieldCode, e.target.checked)}
                        />
                        {f.label}
                        {f.required && <span className="text-error-500">*</span>}
                      </label>
                    );
                  }
                  return (
                    <Field key={f.fieldCode} label={f.label} required={f.required} htmlFor={inputId}>
                      <Input
                        id={inputId}
                        type={inputType}
                        value={value == null ? '' : String(value)}
                        disabled={locked}
                        required={f.required}
                        onChange={(e) =>
                          onChange(
                            f.fieldCode,
                            inputType === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value
                          )
                        }
                      />
                    </Field>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      </Card>
    </form>
  );
}
