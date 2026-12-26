import React from 'react';
import { configuratorFieldLabel, type useCableConfigurator } from '../cable-configurator/v2/hooks/useCableConfigurator';
import { Badge, Button, KeyFacts, Td, Th } from '../ui';
import type { ReleasedPick } from './BuildLineQuantity';
import type { buildResultStatus } from './buildViaParametersModel';

/**
 * Result of the configuration (port of the legacy builder result block, rc8): not valid yet → every issue and
 * "Validate all fields"; checking; released matches (weight, Ø) with "Request a new design anyway"; valid new design
 * with construction, warnings and the summary.
 */
export function BuildResultPanel({
  state,
  result,
  matches,
  released,
  onSelectMatch,
  onAddDesign,
}: {
  state: ReturnType<typeof useCableConfigurator>;
  result: ReturnType<typeof buildResultStatus>;
  matches: Array<{ materialNumber: string; description: string; weightKgKm?: number | null; outerDiameterMm?: number | null }>;
  released: ReleasedPick[];
  onSelectMatch: (materialNumber: string, description: string) => void;
  onAddDesign: (requestAnyway: boolean) => void;
}) {
  const sel = state.selections;
  const issues = Object.entries(state.errors);
  const warnings = Object.entries(state.warnings || {});
  const notValid = state.verdict === 'INCOMPLETE' || state.verdict === 'INVALID';
  const fmt = (v: number | null | undefined, d = 0) =>
    v == null || !Number.isFinite(Number(v)) || Number(v) <= 0 ? '—' : Number(v).toLocaleString('en-US', { maximumFractionDigits: d });
  const validateAll = () => {
    state.validateAll();
    window.setTimeout(() => {
      const el = document.querySelector('[data-testid="build-via-parameters-page"] [aria-invalid="true"]') as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    }, 80);
  };
  const focusField = (key: string) => {
    state.validateAll();
    window.setTimeout(() => {
      const el = document.querySelector(`[data-field="${key.startsWith('coreColors') ? 'cores' : key}"]`) as HTMLElement | null;
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus();
    }, 80);
  };

  return (
    // Once the customer asked for the check, what is missing stands above the fields.
    <section
      className={`eq-panel eq-panel-pad ${notValid && state.showAllErrors ? 'order-first !border-error-500' : ''}`}
      aria-label="Result"
      data-testid="build-result"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="eq-h2">Result</h2>
          <Badge tone={result.tone}>{result.label}</Badge>
        </div>
        {notValid && (
          <Button variant="secondary" size="sm" onClick={validateAll} data-testid="validate-all">
            Validate all fields
          </Button>
        )}
      </div>
      <p className="mt-1.5 text-[14px]">{result.text}</p>

      {notValid && issues.length > 0 && (
        <div className="mt-3 rounded-field bg-error-50 p-3" data-testid="build-issues">
          <p className="text-[13px] font-semibold text-error-600">
            Configuration not valid yet — {state.verdict === 'INCOMPLETE' ? 'required parameters are missing' : 'engineering rules are violated'} ({issues.length} issue
            {issues.length === 1 ? '' : 's'})
          </p>
          <ul className="mt-1.5 grid grid-cols-1 gap-x-6 gap-y-0.5 text-[13px] text-error-600 lg:grid-cols-2">
            {issues.slice(0, 14).map(([key, message]) => (
              <li key={key}>
                <button type="button" className="text-left hover:underline" onClick={() => focusField(key)}>
                  • {message}
                </button>
              </li>
            ))}
          </ul>
          {issues.length > 14 && <p className="mt-1 text-[12px] text-muted">and {issues.length - 14} more</p>}
        </div>
      )}

      {state.evaluateError && !notValid && (
        <p className="mt-2 text-[13px] text-error-600">Catalog check failed: {state.evaluateError}</p>
      )}

      {matches.length > 0 && (
        <div className="-mx-[18px] mt-3">
          <div className="overflow-x-auto">
            <table className="eq-table min-w-[560px]">
              <thead>
                <tr>
                  <Th>Material no.</Th>
                  <Th>Description</Th>
                  <Th numeric>Weight kg/km</Th>
                  <Th numeric>Ø mm</Th>
                  <Th><span className="sr-only">Action</span></Th>
                </tr>
              </thead>
              <tbody>
                {matches.map((m) => {
                  const picked = released.some((r) => r.materialNumber === m.materialNumber);
                  return (
                    <tr key={m.materialNumber}>
                      <Td className="font-semibold">{m.materialNumber}</Td>
                      <Td className="break-words">{m.description}</Td>
                      <Td numeric>{fmt(m.weightKgKm)}</Td>
                      <Td numeric>{fmt(m.outerDiameterMm, 1)}</Td>
                      <Td numeric>
                        <Button variant="secondary" size="sm" disabled={picked} title={picked ? 'In your selection' : undefined} onClick={() => onSelectMatch(m.materialNumber, m.description)}>
                          {picked ? 'Selected' : 'Select'}
                        </Button>
                      </Td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {(state.evaluation?.matchTotal ?? 0) > matches.length && (
            <p className="eq-muted mt-1 px-[18px]">
              Showing {matches.length} of {state.evaluation?.matchTotal}. Set more parameters to narrow the list.
            </p>
          )}
        </div>
      )}

      {(result.status === 'NEW' || result.status === 'EXISTING') && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          <div>
            <h3 className="text-[13px] font-semibold text-muted">Generated engineering construction</h3>
            <p className="mt-1 break-words text-[15px] font-semibold text-ink">{state.construction || '—'}</p>
          </div>
          {warnings.length > 0 && (
            <ul className="rounded-field bg-warning-50 px-3 py-2 text-[13px] text-warning-700" data-testid="build-warnings">
              {warnings.map(([k, w]) => (
                <li key={k}>
                  <b>{configuratorFieldLabel(k)}:</b> {String(w)}
                </li>
              ))}
            </ul>
          )}
          <KeyFacts
            label="Construction summary"
            facts={[
              { label: 'Family & voltage', value: [sel.family, sel.voltage].filter(Boolean).join(' · ') || '—' },
              {
                label: 'Conductor',
                value: [sel.conductorMaterial, sel.conductorSize && `${sel.conductorSize} mm²`, sel.cores && `${sel.cores} cores`].filter(Boolean).join(' · ') || '—',
              },
              { label: 'Screen & armour', value: `${sel.screenType || 'None'} / ${sel.armour || 'None'}` },
              { label: 'Sheath & CPR', value: `${sel.sheathing || '—'}${sel.sheathingColor ? ` (${sel.sheathingColor})` : ''} · ${sel.cprClass || 'N/A'}` },
            ]}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            {result.status === 'EXISTING' && <span className="text-[13px] text-muted">None of the released cables is what you need?</span>}
            <Button
              variant={result.status === 'NEW' ? 'primary' : 'secondary'}
              onClick={() => onAddDesign(result.status === 'EXISTING')}
              data-testid="add-design"
            >
              {result.status === 'NEW' ? 'Add to new-design request' : 'Request custom cable anyway'}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
