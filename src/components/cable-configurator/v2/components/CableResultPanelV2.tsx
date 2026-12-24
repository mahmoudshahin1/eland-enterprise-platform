import React from 'react';
import { AlertTriangle, CheckCircle2, ListChecks, Send, XCircle } from 'lucide-react';
import { Button } from '../../../ui/Button';
import { Badge } from '../../../ui/Badge';
import type { CableConfiguratorState } from '../hooks/useCableConfigurator';

/**
 * Validation result of the configurator (legacy builder result block):
 * not valid yet → the error list and "Validate all fields"; valid with catalog matches → the matching cables first,
 * then "Request custom cable anyway"; valid without a match → Send to Technical Office.
 */

interface CableResultPanelV2Props {
  state: CableConfiguratorState;
  /** Selecting a matched catalog cable (inquiry line / downstream sections). */
  onSelectMatch?: (materialNumber: string) => void;
  /** Present only when the configurator runs for an inquiry the request can be attached to. */
  onSendToTechnicalOffice?: (requestAnyway: boolean) => void;
  /** When set, replaces "Send to Technical Office" with "Add to Queue" (batch mode). */
  onAddToQueue?: (requestAnyway: boolean) => void;
  /** Labels for the onAddToQueue buttons; default "Add to Queue" / "Add to queue anyway". */
  queueLabels?: { add: string; anyway: string };
}

const panel = 'p-4 rounded-none border bg-white';

const fmt = (value: number | null, digits = 0) =>
  value == null || !Number.isFinite(value) || value <= 0 ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: digits });

const ConstructionLine: React.FC<{ text: string }> = ({ text }) => (
  <div>
    <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-500">Generated engineering construction</p>
    <p className="text-xs font-mono p-2.5 rounded-none bg-slate-50 border border-slate-200 text-slate-900">
      {text || '—'}
    </p>
  </div>
);

const NoInquiryNote = () => (
  <p className="text-[12px] text-slate-500">Open the configurator from an inquiry line to send this cable to the Technical Office.</p>
);

export const CableResultPanelV2: React.FC<CableResultPanelV2Props> = ({ state, onSelectMatch, onSendToTechnicalOffice, onAddToQueue, queueLabels }) => {
  const queueAction = onAddToQueue ?? onSendToTechnicalOffice;
  const sendLabel = onAddToQueue ? queueLabels?.add ?? 'Add to Queue' : 'Send to Technical Office';
  const sendAnywayLabel = onAddToQueue ? queueLabels?.anyway ?? 'Add to queue anyway' : 'Request custom cable anyway';
  const { verdict, evaluation, selections } = state;

  if (verdict === 'INCOMPLETE' || verdict === 'INVALID') {
    const messages = Object.entries(state.errors);
    const scrollToFirstError = () => {
      state.validateAll();
      window.setTimeout(() => document.querySelector('[aria-invalid="true"]')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50);
    };
    return (
      <div className={`${panel} border-error-100`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <XCircle className="h-5 w-5 text-error-600 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-slate-900">Configuration not valid yet</h3>
              <p className="text-[12px] text-slate-500 tabular-nums">
                {verdict === 'INCOMPLETE' ? 'Required parameters are missing.' : 'Engineering rules are violated.'} {messages.length} issue
                {messages.length === 1 ? '' : 's'}.
              </p>
            </div>
          </div>
          <Button variant="secondary" size="sm" leadingIcon={ListChecks} onClick={scrollToFirstError}>
            Validate all fields
          </Button>
        </div>
        <ul className="mt-3 grid grid-cols-1 lg:grid-cols-2 gap-x-6 gap-y-1 text-[12px] text-error-700 list-disc pl-5">
          {messages.slice(0, 12).map(([key, message]) => (
            <li key={key}>{message}</li>
          ))}
        </ul>
        {messages.length > 12 && <p className="mt-1 text-[11px] text-slate-500 tabular-nums">and {messages.length - 12} more</p>}
      </div>
    );
  }

  if (!evaluation) {
    return (
      <div className={`${panel} border-slate-200/80 space-y-3`}>
        <p className="text-[13px] text-slate-600">
          {state.evaluateError ? `Catalog check failed: ${state.evaluateError}` : 'Configuration is valid. Checking the catalog for an existing cable…'}
        </p>
        <ConstructionLine text={state.construction} />
      </div>
    );
  }

  if (verdict === 'EXISTING_MATCH') {
    return (
      <div className={`${panel} border-success-100 space-y-3`}>
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="h-5 w-5 text-success-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 tabular-nums">
              {evaluation.matchTotal.toLocaleString('en-US')} approved cable{evaluation.matchTotal === 1 ? '' : 's'} match this configuration
            </h3>
            <p className="text-[12px] text-slate-500">Select one to use it at once — no Technical Office needed.</p>
          </div>
        </div>
        <div className="overflow-x-auto rounded-none border border-slate-200">
          <table className="w-full text-[13px]">
            <thead className="bg-slate-50 text-[11px] uppercase tracking-wide text-slate-500">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Material No.</th>
                <th className="px-3 py-2 text-left font-semibold">Description</th>
                <th className="px-3 py-2 text-right font-semibold">Weight kg/km</th>
                <th className="px-3 py-2 text-right font-semibold">Ø mm</th>
                {onSelectMatch && <th className="px-3 py-2" />}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {evaluation.matches.map((match) => (
                <tr key={match.materialNumber}>
                  <td className="px-3 py-2 font-mono tabular-nums text-brand-700 whitespace-nowrap">{match.materialNumber}</td>
                  <td className="px-3 py-2 text-slate-800">{match.description}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt(match.weightKgKm)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{fmt(match.outerDiameterMm, 1)}</td>
                  {onSelectMatch && (
                    <td className="px-3 py-2 text-right">
                      <Button size="sm" onClick={() => onSelectMatch(match.materialNumber)}>
                        Select
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-3">
          {queueAction ? (
            <>
              <span className="text-[12px] text-slate-500">None of them is what you need?</span>
              <Button variant="secondary" size="sm" leadingIcon={Send} onClick={() => queueAction(true)}>
                {sendAnywayLabel}
              </Button>
            </>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className={`${panel} border-brand-200 space-y-3`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-2.5">
          <CheckCircle2 className="h-5 w-5 text-brand-600 shrink-0 mt-0.5" />
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">Valid configuration — no existing Cable Master record</h3>
              <Badge tone="warning">New cable required</Badge>
            </div>
            <p className="text-[12px] text-slate-500">
              Engineering parameters pass all IEC / BS checks. No material number exists yet; the Technical Office creates it.
            </p>
          </div>
        </div>
        {queueAction ? (
          <Button size="sm" leadingIcon={Send} onClick={() => queueAction(false)}>
            {sendLabel}
          </Button>
        ) : (
          <NoInquiryNote />
        )}
      </div>
      <ConstructionLine text={state.construction} />
      {Object.keys(state.warnings).length > 0 && (
        <div className="flex items-start gap-2 text-[12px] text-warning-700">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{Object.values(state.warnings).join(' ')}</span>
        </div>
      )}
      <dl className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 text-[12px]">
        {[
          ['Family & Voltage', [selections.family, selections.voltage].filter(Boolean).join(' · ')],
          ['Conductor', [selections.conductorMaterial, selections.conductorSize && `${selections.conductorSize} mm²`].filter(Boolean).join(' · ')],
          ['Screen & Armour', `${selections.screenType || 'None'} / ${selections.armour || 'None'}`],
          ['Sheathing & CPR', `${selections.sheathing || '—'}${selections.sheathingColor ? ` (${selections.sheathingColor})` : ''} · ${selections.cprClass || 'N/A'}`],
        ].map(([label, value]) => (
          <div key={label} className="p-2.5 rounded-none bg-slate-50 border border-slate-200">
            <dt className="text-[11px] text-slate-500">{label}</dt>
            <dd className="font-semibold text-slate-900 tabular-nums">{value || '—'}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};
