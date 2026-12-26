import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { CUSTOMER_HOME_PATH } from '../../app/shellRoutes';
import { CustomerPageHero } from './CustomerPageHero';
import { useCableConfigurator } from '../cable-configurator/v2/hooks/useCableConfigurator';
import type { ConfiguratorFieldKey } from '../../domain/cableConfigurator/cableConfiguratorFields';
import { buildCable3DModel } from '../../domain/cable3d/cableLayerModel';
import { CableModel3D, CrossSectionSvg } from '../cable3d/CableModel3D';
import { Badge, Button, Card, KeyFacts, Tabs, type KeyFact } from '../ui';
import { ParamSelect } from './BuildParameterFields';
import { buildResultStatus } from './buildViaParametersModel';
import { BUILD_SEED_KEY, STUDIO_STORAGE_KEY, readSession, selectionsFromStorage, writeSession } from './cableStudioStorage';

export { STUDIO_STORAGE_KEY } from './cableStudioStorage';

/**
 * /customer/cable-studio (rc8) — the cable in 3D, driven by the real configurator engine.
 * Every construction choice re-shapes the 3D model at once and is checked against the released catalog
 * (same evaluation as Build via parameters); released matches are listed with their real Ø and weight.
 */
const CONSTRUCTION_GROUPS: Array<{ title: string; fields: ConfiguratorFieldKey[] }> = [
  { title: 'Family and voltage', fields: ['family', 'voltageClass', 'voltage', 'standard'] },
  { title: 'Conductor and cores', fields: ['conductorMaterial', 'conductorClass', 'conductorSize', 'cores'] },
  { title: 'Layers', fields: ['insulation', 'screenType', 'armour', 'sheathing', 'sheathingColor'] },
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
  const dimensions: KeyFact[] = g
    ? [
        { label: 'Conductor Ø', value: `${g.conductorDiameterMm} mm` },
        { label: 'Insulation', value: `${g.insulationMm} mm` },
        ...(g.semiconMm > 0 ? [{ label: 'Semicon screens', value: `2 × ${g.semiconMm} mm` }] : []),
        { label: 'Core Ø', value: `${g.coreDiameterMm} mm` },
        ...(g.beddingMm > 0 ? [{ label: 'Bedding', value: `${g.beddingMm} mm` }] : []),
        ...(g.armourMm > 0 ? [{ label: 'Armour', value: `${g.armourMm} mm` }] : []),
        { label: 'Outer sheath', value: `${g.sheathMm} mm` },
        { label: 'Overall Ø', value: focused?.outerDiameterMm ? `${focused.outerDiameterMm} mm` : `≈ ${g.outerDiameterMm} mm` },
        {
          label: 'Weight',
          value: focused?.weightKgKm ? `${Math.round(focused.weightKgKm).toLocaleString('en-US')} kg/km` : `≈ ${g.weightKgKm.toLocaleString('en-US')} kg/km`,
        },
      ]
    : [];
  return (
    <div className="flex flex-col gap-[18px]" data-testid="cable-studio">
      <CustomerPageHero
        breadcrumbs={[{ label: 'Home', to: CUSTOMER_HOME_PATH }, { label: 'Product catalog', to: '/customer/products' }, { label: 'Cable Studio' }]}
        title="Cable Studio"
        subtitle="Build the cable layer by layer and see it in 3D. Every choice is checked against Energya's released cables."
        actions={
          <>
            <Button onClick={findMatch} data-testid="studio-find-match">
              Find a released match
            </Button>
            <Button variant="secondary" onClick={() => toBuild()}>
              Continue in Build via parameters
            </Button>
            <Button variant="tertiary" onClick={state.reset}>
              Reset
            </Button>
          </>
        }
      />
      <div className="grid items-start gap-[18px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <div className="min-w-0 space-y-[18px]">
          <section aria-label="Construction" data-testid="studio-construction">
            <Card title="Construction">
              <div className="space-y-5">
                {CONSTRUCTION_GROUPS.map((group) => (
                  <fieldset key={group.title}>
                    <legend className="mb-2 text-[13px] font-semibold text-muted">{group.title}</legend>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {group.fields.map((key) => (
                        <ParamSelect key={key} fieldKey={key} state={state} counts={facets[key]} testId={`studio-${key}`} />
                      ))}
                    </div>
                  </fieldset>
                ))}
              </div>
              <p className="eq-muted mt-4">
                {state.evaluation?.catalogTotal != null ? `${state.evaluation.catalogTotal.toLocaleString()} released cables checked. ` : ''}
                Numbers in brackets are released cables that still match.
              </p>
            </Card>
          </section>
        </div>

        <div className="min-w-0 space-y-[18px]">
          <Card title={<span data-testid="studio-construction-line">{state.construction || 'Choose the construction'}</span>}>
            <Tabs
              label="View"
              className="mb-3"
              activeId={view}
              onChange={(id) => setView(id as typeof view)}
              items={[
                { id: '3d', label: '3D model' },
                { id: 'section', label: 'Cross-section' },
              ]}
            />
            {view === '3d' ? (
              <CableModel3D model={model} height={420} actual={focused ? { outerDiameterMm: focused.outerDiameterMm, weightKgKm: focused.weightKgKm } : null} />
            ) : (
              <div className="flex min-h-[420px] items-center justify-center overflow-auto rounded-field bg-brand-surface">
                {model ? <CrossSectionSvg model={model} size={320} /> : <p className="eq-muted">Choose size and cores.</p>}
              </div>
            )}
            <p className="eq-muted mt-3">
              Layer thicknesses follow IEC 60502 nominal values for the chosen voltage and size (estimate). The released cable&apos;s own Ø and
              weight are shown when you pick a match.
            </p>
          </Card>

          <section aria-label="Dimensions" data-testid="studio-dimensions">
            <Card title="Dimensions">
              {g ? <KeyFacts label="Dimensions" facts={dimensions} className="[&_dl]:!grid-cols-2 sm:[&_dl]:!grid-cols-3" /> : <p className="eq-muted">Choose conductor size and cores.</p>}
            </Card>
          </section>

          <section ref={matchesRef} aria-label="Released matches" data-testid="studio-matches" className="scroll-mt-24">
            <Card title="Released match" action={<Badge tone={result.tone}>{result.label}</Badge>}>
              <p className="text-[14px]">{result.text}</p>
              {state.evaluateError && <p className="mt-1 text-[13px] text-error-600">Catalog check failed: {state.evaluateError}</p>}
              {state.showAllErrors && Object.keys(state.errors).length > 0 && (
                <ul className="mt-2 space-y-0.5 text-[13px] text-error-600">
                  {Object.entries(state.errors)
                    .slice(0, 8)
                    .map(([k, m]) => (
                      <li key={k}>• {m}</li>
                    ))}
                </ul>
              )}
              {matches.length > 0 && (
                <ul className="mt-3 divide-y divide-line rounded-field border border-line">
                  {matches.slice(0, 8).map((m) => (
                    <li
                      key={m.materialNumber}
                      className={`cursor-pointer px-3 py-2.5 text-[13px] ${focus === m.materialNumber ? 'bg-tint' : 'hover:bg-brand-50'}`}
                      onClick={() => setFocus(m.materialNumber)}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button type="button" aria-pressed={focus === m.materialNumber} className="eq-link">
                          {m.materialNumber}
                        </button>
                        <span className="tabular-nums text-muted">
                          {m.outerDiameterMm ? `Ø ${m.outerDiameterMm} mm` : ''} {m.weightKgKm ? `· ${Math.round(m.weightKgKm)} kg/km` : ''}
                        </span>
                      </div>
                      <p className="break-words">{m.description}</p>
                      {focus === m.materialNumber && (
                        <Button
                          size="sm"
                          className="mt-2"
                          onClick={(e) => {
                            e.stopPropagation();
                            toBuild({ materialNumber: m.materialNumber, description: m.description });
                          }}
                        >
                          Use this cable
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {(state.evaluation?.matchTotal ?? 0) > 8 && <p className="eq-muted mt-1">Showing 8 of {state.evaluation?.matchTotal}. Set more values to narrow.</p>}
              {result.status === 'NEW' && (
                <Button className="mt-3" onClick={() => toBuild()}>
                  Request this new design
                </Button>
              )}
            </Card>
          </section>
        </div>
      </div>
    </div>
  );
}

export default CableStudioPage;
