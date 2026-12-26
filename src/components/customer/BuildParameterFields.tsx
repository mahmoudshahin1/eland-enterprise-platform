import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { configuratorFieldLabel, type useCableConfigurator } from '../cable-configurator/v2/hooks/useCableConfigurator';
import {
  CONFIGURATOR_FIELD_BY_KEY,
  CONFIGURATOR_FIELDS,
  CONFIGURATOR_SECTIONS,
  CORE_COLOURS,
  type ConfiguratorFieldKey,
} from '../../domain/cableConfigurator/cableConfiguratorFields';
import { fieldApplicability, visibleOptionsFor } from '../../domain/cableConfigurator/cableConfiguratorEngine';
import { Badge } from '../ui';
import { parameterSetCount } from './buildViaParametersModel';

type ConfiguratorState = ReturnType<typeof useCableConfigurator>;

/** The numbered parameter groups. The first three stand open; a group with a problem opens by itself. */
export function BuildParameterSections({ state }: { state: ConfiguratorState }) {
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set(['fv', 'cd', 'ci']));
  const sel = state.selections;
  const facets = state.evaluation?.facets || {};
  const toggleSection = (id: string) =>
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <section className="space-y-3" aria-label="Cable parameters">
      <header>
        <h2 className="eq-h2">Cable parameters</h2>
        <p className="eq-muted" data-testid="parameters-set-count">
          {parameterSetCount(sel)} of {CONFIGURATOR_FIELDS.length} set · lists show only values that still match
          {state.evaluation?.catalogTotal != null ? ` · ${state.evaluation.catalogTotal.toLocaleString()} released cables` : ''}
        </p>
      </header>
      {state.cleared.length > 0 && (
        <p className="rounded-field bg-warning-50 px-4 py-2.5 text-[13px] text-warning-700" data-testid="cleared-notice">
          Cleared because it no longer fits your other choices: <b>{state.cleared.map(configuratorFieldLabel).join(', ')}</b>.
        </p>
      )}
      <div className="space-y-3" data-testid="parameter-sections">
        {CONFIGURATOR_SECTIONS.map((section, i) => {
          const done = section.fields.filter((k) => Boolean(sel[k])).length;
          const status = state.sections.find((x) => x.section === section.id);
          const showSectionError = Boolean(status?.hasError && (state.showAllErrors || section.fields.some((k) => state.isTouched(k))));
          const open = openSections.has(section.id) || showSectionError;
          return (
            <div key={section.id} data-testid={`parameter-section-${section.id}`} className={`eq-panel ${showSectionError ? '!border-error-500' : ''}`}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => toggleSection(section.id)}
                className="flex w-full flex-wrap items-center justify-between gap-2 rounded-panel px-[18px] py-3 text-start hover:bg-brand-50"
              >
                <span className="eq-h2">
                  {i + 1}. {section.title.replace(/^\d+\.\s*/, '')}
                </span>
                <span className="flex items-center gap-2 text-[13px] text-muted">
                  {status?.complete ? (
                    <span data-testid={`section-status-${section.id}`}>
                      <Badge tone="success">✓ Complete</Badge>
                    </span>
                  ) : showSectionError ? (
                    <span data-testid={`section-status-${section.id}`}>
                      <Badge tone="error">! Needs attention</Badge>
                    </span>
                  ) : null}
                  <span className="tabular-nums">
                    {done} / {section.fields.length}
                  </span>
                  <ChevronDown className={`h-4 w-4 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden />
                </span>
              </button>
              {open && (
                <div className="grid grid-cols-1 gap-x-4 gap-y-3 px-[18px] pb-[18px] pt-1 sm:grid-cols-2 lg:grid-cols-3">
                  {section.fields.map((key) => (
                    <ParamSelect key={key} fieldKey={key} state={state} counts={facets[key]} />
                  ))}
                  {section.id === 'ci' && (sel.coreColors?.length || 0) > 0 && (
                    <div className="col-span-full grid grid-cols-2 gap-3 border-t border-line pt-3 sm:grid-cols-4">
                      {(sel.coreColors || []).map((c, idx) => (
                        <label key={idx} className="eq-label min-w-0">
                          Core {idx + 1} colour *
                          <select className={`eq-input w-full ${c ? '!border-brand-500' : ''}`} value={c} onChange={(e) => state.setCoreColour(idx, e.target.value)}>
                            <option value="">Any</option>
                            {CORE_COLOURS.map((x) => (
                              <option key={x} value={x}>
                                {x}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}

/** One construction field: the approved values, each with how many released cables still match it. */
export function ParamSelect({
  fieldKey,
  state,
  counts,
  testId,
}: {
  fieldKey: ConfiguratorFieldKey;
  state: ConfiguratorState;
  counts?: Record<string, number>;
  testId?: string;
}) {
  const field = CONFIGURATOR_FIELD_BY_KEY[fieldKey];
  const sel = state.selections;
  const value = sel[fieldKey] ?? '';
  const notApplicable = fieldApplicability(fieldKey, sel) === 'not_applicable';
  const voltageLocked = fieldKey === 'voltage' && !sel.voltageClass;
  const options = visibleOptionsFor(fieldKey, sel);
  const matching = counts ? options.filter((o) => (counts[o] ?? 0) > 0) : options;
  const others = counts ? options.filter((o) => !((counts[o] ?? 0) > 0)) : [];
  const error = state.visibleError(fieldKey);
  return (
    <label className="eq-label min-w-0" title={field.label}>
      <span className="break-words">
        {field.label}
        {field.required ? ' *' : ''}
      </span>
      <select
        className={`eq-input w-full ${error ? '!border-error-500' : value ? '!border-brand-500' : ''}`}
        value={value}
        disabled={notApplicable || voltageLocked}
        aria-invalid={Boolean(error)}
        data-field={fieldKey}
        onChange={(e) => state.update(fieldKey, e.target.value)}
        data-testid={testId}
      >
        <option value="">{voltageLocked ? 'Choose the class first' : notApplicable ? 'Not applicable' : 'Any'}</option>
        {counts ? (
          <>
            {matching.length > 0 && (
              <optgroup label="Released cables match">
                {matching.map((o) => (
                  <option key={o} value={o}>
                    {o} ({counts[o]})
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="New design (no released cable)">
                {others.map((o) => (
                  <option key={o} value={o}>
                    {o} (new)
                  </option>
                ))}
              </optgroup>
            )}
          </>
        ) : (
          options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))
        )}
      </select>
      {error && <span className="text-[12px] font-normal text-error-600">{error}</span>}
      {!error && state.warnings?.[fieldKey] && <span className="text-[12px] font-normal text-warning-700">{String(state.warnings[fieldKey])}</span>}
    </label>
  );
}
