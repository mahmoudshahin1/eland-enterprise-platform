import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { CustomerPageHero } from './CustomerPageHero';
import { useCableConfigurator } from '../cable-configurator/v2/hooks/useCableConfigurator';
import { CONFIGURATOR_FIELD_BY_KEY, type ConfiguratorFieldKey } from '../../domain/cableConfigurator/cableConfiguratorFields';
import { fieldApplicability, visibleOptionsFor } from '../../domain/cableConfigurator/cableConfiguratorEngine';
import { buildCable3DModel } from '../../domain/cable3d/cableLayerModel';
import { CableModel3D, CrossSectionSvg } from '../cable3d/CableModel3D';
import { buildResultStatus } from './buildViaParametersModel';
import { BUILD_SEED_KEY, STUDIO_STORAGE_KEY, readSession, selectionsFromStorage, writeSession } from './cableStudioStorage';

export { STUDIO_STORAGE_KEY } from './cableStudioStorage';

/**
 * /customer/cable-studio (rc8) — the cable in 3D, driven by the real configurator engine.
 * Every construction choice re-shapes the 3D model at once and is checked against the released catalog
 * (same evaluation as Build via parameters); released matches are listed with their real Ø and weight.
 */
const CONSTRUCTION_FIELDS: ConfiguratorFieldKey[] = [
  'family',
  'voltageClass',
  'voltage',
  'conductorMaterial',
  'conductorClass',
  'conductorSize',
  'cores',
  'insulation',
  'screenType',
  'armour',
  'sheathing',
  'sheathingColor',
  'standard',
];

/** IEC 60445 core colours used when the customer has not chosen them (needed for a complete configuration). */
const IEC_CORE_COLOURS: Record<number, string[]> = {
  1: ['Black'],
  2: ['Brown', 'Blue'],
  3: ['Brown', 'Black', 'Grey'],
  4: ['Brown', 'Black', 'Grey', 'Blue'],
  5: ['Green/Yellow', 'Brown', 'Black', 'Grey', 'Blue'],
};

const DEFAULT_SELECTIONS = {
  family: 'UGC Power Cable',
  standard: 'IEC 60502-1',
  voltageClass: 'LV',
  voltage: '600/1000 V (0.6/1 kV)',
  conductorMaterial: 'Copper (Cu)',
  conductorClass: 'Class 2 — Stranded',
  conductorSize: '16',
  cores: '4',
  insulation: 'XLPE',
  sheathing: 'LSHF',
  sheathingColor: 'Black',
  coreColors: ['Brown', 'Black', 'Grey', 'Blue'],
};

export function CableStudioPage() {
  const navigate = useNavigate();
  const { jwtToken } = useAuth();
  const state = useCableConfigurator(jwtToken, {
    withFacets: true,
    initial: () => {
      const stored = selectionsFromStorage(readSession(STUDIO_STORAGE_KEY));
      return Object.keys(stored).length ? stored : (DEFAULT_SELECTIONS as never);
    },
  });
  const [view, setView] = useState<'3d' | 'section'>('3d');
  const [focus, setFocus] = useState<string | null>(null);
  const matchesRef = useRef<HTMLElement | null>(null);
  const sel = state.selections;
  const facets = state.evaluation?.facets || {};
  const model = useMemo(() => buildCable3DModel(sel), [sel]);
  const matches = state.evaluation?.matches || [];
  const focused = matches.find((m) => m.materialNumber === focus) || null;
  const result = buildResultStatus({
    verdict: state.verdict,
    pending: state.catalogPending || state.evaluating,
    matchTotal: state.evaluation?.matchTotal ?? 0,
    partialMatchTotal: state.evaluation?.partialMatchTotal ?? null,
  });

  // Core colours follow IEC 60445 until the customer picks them, so the configuration can be matched at once.
  const coresN = Number.parseInt(String(sel.cores || ''), 10);
  useEffect(() => {
    const iec = IEC_CORE_COLOURS[coresN];
    if (!iec) return;
    const current = sel.coreColors || [];
    iec.forEach((c, i) => {
      if (!current[i]) state.setCoreColour(i, c);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coresN, (sel.coreColors || []).length]);

  const toBuild = (pick?: { materialNumber: string; description: string }) => {
    writeSession(BUILD_SEED_KEY, { selections: sel, pick: pick || null });
    navigate('/customer/build-cable');
  };
  const findMatch = () => {
    state.validateAll();
    window.setTimeout(() => matchesRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60);
  };

  const g = model?.geometry;
  return (
    <div className="flex flex-col gap-4" data-testid="cable-studio">
      <CustomerPageHero
        title="Cable Studio"
        subtitle="Build the cable layer by layer and see it in 3D. Every choice is checked against Energya's released cables."
        actions={
          <>
            <button type="button" className="eq-btn2" onClick={state.reset}>
              Reset
            </button>
            <button type="button" className="eq-btn2" onClick={() => toBuild()}>
              Continue in Build via parameters
            </button>
            <button type="button" className="eq-btn" onClick={findMatch} data-testid="studio-find-match">
              Find a released match
            </button>
          </>
        }
      />
      <div className="grid items-start gap-3 xl:grid-cols-[300px_minmax(0,1fr)_300px]">
        <section className="eq-card flex flex-col gap-2.5 p-4" aria-label="Construction" data-testid="studio-construction">
          <h2 className="eq-h2">Construction</h2>
          {CONSTRUCTION_FIELDS.map((key) => (
            <StudioSelect key={key} fieldKey={key} state={state} counts={facets[key]} />
          ))}
          <p className="eq-muted">
            {state.evaluation?.catalogTotal != null ? `${state.evaluation.catalogTotal} released cables checked. ` : ''}
            Numbers in brackets = released cables that still match.
          </p>
        </section>

        <section className="eq-card flex min-w-0 flex-col gap-2 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2 px-1">
            <h2 className="eq-h2 font-mono text-[15px]" data-testid="studio-construction-line">
              {state.construction || 'Choose the construction'}
            </h2>
            <div role="tablist" aria-label="View" className="flex">
              {(
                [
                  ['3d', '3D model'],
                  ['section', 'Cross-section'],
                ] as const
              ).map(([k, l]) => (
                <button
                  key={k}
                  role="tab"
                  type="button"
                  aria-selected={view === k}
                  onClick={() => setView(k)}
                  className={`border px-3 py-1.5 text-[13px] ${view === k ? 'border-[#002f60] bg-[#002f60] text-white' : 'border-[#99b9da] bg-white'}`}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
          {view === '3d' ? (
            <CableModel3D model={model} height={460} actual={focused ? { outerDiameterMm: focused.outerDiameterMm, weightKgKm: focused.weightKgKm } : null} />
          ) : (
            <div className="flex min-h-[460px] items-center justify-center bg-[#f4f7fb]">
              {model ? <CrossSectionSvg model={model} size={400} /> : <p className="eq-muted">Choose size and cores.</p>}
            </div>
          )}
          <p className="eq-muted px-1">
            Layer thicknesses follow IEC 60502 nominal values for the chosen voltage and size (estimate). The released cable's own Ø and
            weight are shown when you pick a match.
          </p>
        </section>

        <aside className="flex flex-col gap-3">
          <section className="eq-card p-4" aria-label="Dimensions" data-testid="studio-dimensions">
            <h2 className="eq-h2">Dimensions</h2>
            {g ? (
              <dl className="mt-2 grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 text-[13px]">
                <dt>Conductor Ø</dt>
                <dd className="text-right tabular-nums">{g.conductorDiameterMm} mm</dd>
                <dt>Insulation</dt>
                <dd className="text-right tabular-nums">{g.insulationMm} mm</dd>
                {g.semiconMm > 0 && (
                  <>
                    <dt>Semicon screens</dt>
                    <dd className="text-right tabular-nums">2 × {g.semiconMm} mm</dd>
                  </>
                )}
                <dt>Core Ø</dt>
                <dd className="text-right tabular-nums">{g.coreDiameterMm} mm</dd>
                {g.beddingMm > 0 && (
                  <>
                    <dt>Bedding</dt>
                    <dd className="text-right tabular-nums">{g.beddingMm} mm</dd>
                  </>
                )}
                {g.armourMm > 0 && (
                  <>
                    <dt>Armour</dt>
                    <dd className="text-right tabular-nums">{g.armourMm} mm</dd>
                  </>
                )}
                <dt>Outer sheath</dt>
                <dd className="text-right tabular-nums">{g.sheathMm} mm</dd>
                <dt className="font-semibold">Overall Ø</dt>
                <dd className="text-right font-semibold tabular-nums">
                  {focused?.outerDiameterMm ? `${focused.outerDiameterMm} mm` : `≈ ${g.outerDiameterMm} mm`}
                </dd>
                <dt className="font-semibold">Weight</dt>
                <dd className="text-right font-semibold tabular-nums">
                  {focused?.weightKgKm ? `${Math.round(focused.weightKgKm).toLocaleString('en-US')} kg/km` : `≈ ${g.weightKgKm.toLocaleString('en-US')} kg/km`}
                </dd>
              </dl>
            ) : (
              <p className="eq-muted mt-2">Choose conductor size and cores.</p>
            )}
          </section>

          <section ref={matchesRef} className="eq-card p-4" aria-label="Released matches" data-testid="studio-matches" style={{ borderLeft: `4px solid ${result.color}` }}>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="eq-h2">Released match</h2>
              <span className="eq-chip" style={{ background: result.bg, color: result.fg }}>
                {result.label}
              </span>
            </div>
            <p className="mt-1 text-[13px]">{result.text}</p>
            {state.evaluateError && <p className="mt-1 text-[12px] text-[#b93a22]">Catalog check failed: {state.evaluateError}</p>}
            {state.showAllErrors && Object.keys(state.errors).length > 0 && (
              <ul className="mt-2 space-y-0.5 text-[12px] text-[#9e2e19]">
                {Object.entries(state.errors)
                  .slice(0, 8)
                  .map(([k, m]) => (
                    <li key={k}>• {m}</li>
                  ))}
              </ul>
            )}
            {matches.length > 0 && (
              <ul className="mt-2 divide-y divide-[#ccdcec] border border-[#ccdcec]">
                {matches.slice(0, 8).map((m) => (
                  <li
                    key={m.materialNumber}
                    className={`cursor-pointer px-2.5 py-2 text-[12.5px] ${focus === m.materialNumber ? 'bg-[#eef4fa]' : 'hover:bg-[#f5f8fc]'}`}
                    onClick={() => setFocus(m.materialNumber)}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <b className="font-mono">{m.materialNumber}</b>
                      <span className="tabular-nums text-[#3373b5]">
                        {m.outerDiameterMm ? `Ø ${m.outerDiameterMm} mm` : ''} {m.weightKgKm ? `· ${Math.round(m.weightKgKm)} kg/km` : ''}
                      </span>
                    </div>
                    <p className="text-[12px]">{m.description}</p>
                    {focus === m.materialNumber && (
                      <button
                        type="button"
                        className="eq-btn mt-1.5"
                        onClick={(e) => {
                          e.stopPropagation();
                          toBuild({ materialNumber: m.materialNumber, description: m.description });
                        }}
                      >
                        Use this cable
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {(state.evaluation?.matchTotal ?? 0) > 8 && <p className="eq-muted mt-1">Showing 8 of {state.evaluation?.matchTotal}. Set more values to narrow.</p>}
            {result.status === 'NEW' && (
              <button type="button" className="eq-btn3 mt-2 w-full" onClick={() => toBuild()}>
                Request this new design
              </button>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}

function StudioSelect({
  fieldKey,
  state,
  counts,
}: {
  fieldKey: ConfiguratorFieldKey;
  state: ReturnType<typeof useCableConfigurator>;
  counts?: Record<string, number>;
}) {
  const field = CONFIGURATOR_FIELD_BY_KEY[fieldKey];
  const sel = state.selections;
  const value = sel[fieldKey] ?? '';
  const na = fieldApplicability(fieldKey, sel) === 'not_applicable';
  const locked = fieldKey === 'voltage' && !sel.voltageClass;
  const options = visibleOptionsFor(fieldKey, sel);
  const error = state.visibleError(fieldKey);
  return (
    <label className="eq-label">
      {field.label}
      {field.required ? ' *' : ''}
      <select
        className="eq-input"
        value={value}
        disabled={na || locked}
        aria-invalid={Boolean(error)}
        onChange={(e) => state.update(fieldKey, e.target.value)}
        style={{ borderColor: error ? '#f05335' : value ? '#0050a2' : '#99b9da', borderWidth: value ? 2 : 1 }}
        data-testid={`studio-${fieldKey}`}
      >
        <option value="">{locked ? 'Choose the class first' : na ? 'Not applicable' : 'Any'}</option>
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
            {counts ? ((counts[o] ?? 0) > 0 ? ` (${counts[o]})` : ' (new)') : ''}
          </option>
        ))}
      </select>
      {error && <span className="text-[11px] text-[#b93a22]">{error}</span>}
    </label>
  );
}

export default CableStudioPage;
