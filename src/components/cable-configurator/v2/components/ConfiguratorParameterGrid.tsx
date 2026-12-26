import React from 'react';
import { CheckCircle2, AlertCircle } from 'lucide-react';
import {
  CONFIGURATOR_FIELD_BY_KEY,
  CONFIGURATOR_SECTIONS,
  CORE_COLOURS,
  MAX_COLOURED_CORES,
  type ConfiguratorField,
} from '../../../../domain/cableConfigurator/cableConfiguratorFields';
import { fieldApplicability, visibleOptionsFor } from '../../../../domain/cableConfigurator/cableConfiguratorEngine';
import type { CableConfiguratorState } from '../hooks/useCableConfigurator';

/** The 28 governed parameters in their 7 legacy sections, with per-field errors and warnings. */

const selectBase =
  'w-full h-9 px-2.5 text-[13px] rounded-field border bg-white text-slate-900 outline-none ' +
  'focus:ring-2 focus:ring-brand-200 disabled:bg-slate-50 disabled:text-slate-400 disabled:cursor-not-allowed';

const borderFor = (error?: string, warning?: string) =>
  error
    ? 'border-error-500 focus:border-error-500'
    : warning
      ? 'border-warning-500 focus:border-warning-500'
      : 'border-slate-300 focus:border-brand-500';

interface FieldMessageProps {
  error?: string;
  warning?: string;
  hint?: string;
}

const FieldMessage: React.FC<FieldMessageProps> = ({ error, warning, hint }) => {
  if (error) return <p className="mt-1 text-[11px] leading-snug text-error-600">{error}</p>;
  if (warning) return <p className="mt-1 text-[11px] leading-snug text-warning-700">{warning}</p>;
  if (hint) return <p className="mt-1 text-[11px] leading-snug text-slate-500">{hint}</p>;
  return null;
};

const ParameterSelect: React.FC<{ field: ConfiguratorField; state: CableConfiguratorState }> = ({ field, state }) => {
  const { selections } = state;
  const applicability = fieldApplicability(field.key, selections);
  const notApplicable = applicability === 'not_applicable';
  const voltageLocked = field.key === 'voltage' && !selections.voltageClass;
  const error = state.visibleError(field.key);
  const warning = state.warnings[field.key];
  const required = applicability === 'required' || applicability === 'conditional';
  const id = `cfg-${field.key}`;

  return (
    <div className="min-w-0">
      <label htmlFor={id} className="block mb-1 text-[11px] font-semibold text-slate-600 truncate" title={field.label}>
        <span className="tabular-nums text-slate-400">{field.no}.</span> {field.label}
        {required && <span className="text-error-500"> *</span>}
      </label>
      <select
        id={id}
        value={selections[field.key] ?? ''}
        disabled={notApplicable || voltageLocked}
        aria-invalid={Boolean(error)}
        onChange={(e) => state.update(field.key, e.target.value)}
        className={`${selectBase} ${borderFor(error, warning)}`}
      >
        <option value="">{voltageLocked ? 'Choose the class first' : '-- Select --'}</option>
        {visibleOptionsFor(field.key, selections).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
      <FieldMessage error={error} warning={warning} hint={notApplicable ? 'Not applicable for this construction.' : undefined} />
    </div>
  );
};

const CoreColourInputs: React.FC<{ state: CableConfiguratorState }> = ({ state }) => {
  const colours = state.selections.coreColors ?? [];
  if (colours.length === 0) return null;
  const cores = Number.parseInt(state.selections.cores ?? '', 10);
  return (
    <div className="col-span-full pt-2.5 mt-0.5 border-t border-slate-200/80">
      <p className="mb-1.5 text-[11px] font-semibold text-slate-600">
        Core identification <span className="tabular-nums text-slate-400">({colours.length} of {cores})</span>
        {cores > MAX_COLOURED_CORES && <span className="font-normal text-slate-500"> — cores above {MAX_COLOURED_CORES} are numbered</span>}
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-x-3 gap-y-2">
        {colours.map((colour, index) => {
          const key = `coreColors.${index + 1}`;
          const error = state.visibleError(key);
          return (
            <div key={key} className="min-w-0">
              <label htmlFor={`cfg-${key}`} className="block mb-1 text-[11px] text-slate-500 tabular-nums">
                Core {index + 1} colour <span className="text-error-500">*</span>
              </label>
              <select
                id={`cfg-${key}`}
                value={colour}
                aria-invalid={Boolean(error)}
                onChange={(e) => state.setCoreColour(index, e.target.value)}
                className={`${selectBase} ${borderFor(error)}`}
              >
                <option value="">-- Select --</option>
                {CORE_COLOURS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <FieldMessage error={error} />
            </div>
          );
        })}
      </div>
    </div>
  );
};

export const ConfiguratorParameterGrid: React.FC<{ state: CableConfiguratorState }> = ({ state }) => (
  <div className="space-y-3">
    {CONFIGURATOR_SECTIONS.map((section) => {
      const status = state.sections.find((s) => s.section === section.id);
      const showError = Boolean(status?.hasError && section.fields.some((k) => state.isTouched(k)));
      return (
        <section
          key={section.id}
          id={`cfg-section-${section.id}`}
          className="p-4 rounded-panel border border-slate-200/80 bg-white"
        >
          <header className="flex items-start justify-between gap-3 mb-3">
            <div className="min-w-0">
              <h4 className="text-[13px] font-bold text-slate-900">{section.title}</h4>
              <p className="text-[11px] text-slate-500">{section.description}</p>
            </div>
            {status?.complete ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-success-600 shrink-0">
                <CheckCircle2 className="h-3.5 w-3.5" /> Complete
              </span>
            ) : showError ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-error-600 shrink-0">
                <AlertCircle className="h-3.5 w-3.5" /> Needs attention
              </span>
            ) : null}
          </header>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-x-4 gap-y-2.5 items-start">
            {section.fields.map((key) => (
              <ParameterSelect key={key} field={CONFIGURATOR_FIELD_BY_KEY[key]} state={state} />
            ))}
            {section.id === 'ci' && <CoreColourInputs state={state} />}
          </div>
        </section>
      );
    })}
  </div>
);
