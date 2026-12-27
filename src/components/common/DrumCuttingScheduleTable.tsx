import React, { useContext } from 'react';
import { Plus, Trash2, AlertCircle, AlertTriangle, Info, Calculator } from 'lucide-react';
import { DrumMasterRecord } from '../../types';
import { computeDrumScheduleRowMetrics, computeCableOrderLengthRange } from '../../domain/inquiryDrumSchedule';
import {
  calculateDrumCapacity,
  lengthUtilizationPercent,
  loadUtilizationPercent,
  cableWeightOnDrumKg,
  floorToNearest10,
} from '../../domain/drumCapacityCalculator';
import { maxFeasibleSingleDrumLength } from '../../domain/drumFeasibleLength';
import { DrumMasterSelect } from './DrumMasterSelect';
import { DrumDimensionTable, drumMaterialLabel } from './DrumDimensionTable';
import { AuthContext } from '../../context/AuthContext';

export interface DrumScheduleRow {
  id: string;
  drumCode: string;
  noOfDrums: number | string;
  cuttingLengthM: number | string;
  drumTolerancePercent: number | string;
  drumTolerancePositivePercent?: number | string;
  drumToleranceNegativePercent?: number | string;
}

export interface DrumScheduleSelectOption {
  drumCode: string;
  label: string;
}

export const LOCKED_DRUM_TOLERANCE_TITLE = 'Set by the line tolerance. Change it in the Cables & Requirements table.';

interface DrumCuttingScheduleTableProps {
  rows: DrumScheduleRow[];
  drums: DrumMasterRecord[];
  approxWeightKgKm: number;
  cableTolerancePercent: number | string;
  onCableToleranceChange: (value: string) => void;
  showCableTolerance?: boolean;
  asymmetricDrumTolerance?: boolean;
  /** Phase 6: the drum tolerance comes from the line tolerance set outside, so the inputs are read-only. */
  drumToleranceLocked?: boolean;
  showCableDescription?: boolean;
  cableDescription?: string;
  /** Outside diameter (mm) — enables native length/load utilization metrics. */
  cableDiameterMm?: number;
  /** Suitable-candidate options from the native capacity engine (manual mode). */
  suitableSelectOptions?: DrumScheduleSelectOption[] | null;
  /** Per-row suitable options (each line uses its own cutting length). */
  suitableSelectOptionsForRow?: (row: DrumScheduleRow) => DrumScheduleSelectOption[] | null;
  /** Placeholder when suitableSelectOptions is an empty/non-null list. */
  suitableSelectEmptyLabel?: string;
  suitableSelectEmptyLabelForRow?: (row: DrumScheduleRow) => string;
  /** Suffix for a saved drum missing from the suitable list; null = capacity not evaluated (neutral label). */
  orphanDrumSuffix?: string | null;
  /** Disable Add Drum Line until a valid Drum Plan exists. */
  addRowDisabled?: boolean;
  /** Narrow inputs and drop repeated helper text for the inquiry modal. */
  /** The longest piece production makes of the cable: 'Max usable' never reads longer than it. */
  maxPieceM?: number | null;
  compact?: boolean;
  /** The Technical Office cutting window: one header row, the drum as one sentence, tolerances one above the other. */
  design?: boolean;
  disabled?: boolean;
  onUpdateRow: (id: string, patch: Partial<DrumScheduleRow>) => void;
  onAddRow: () => void;
  onRemoveRow: (id: string) => void;
}

const StackedCell: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <td className="p-3 [&>div+div]:pt-0 [&>div]:p-1">{children}</td>
);

export function DrumCuttingScheduleTable({
  rows,
  drums,
  approxWeightKgKm,
  cableTolerancePercent,
  onCableToleranceChange,
  showCableTolerance = true,
  asymmetricDrumTolerance = false,
  drumToleranceLocked = false,
  showCableDescription = false,
  cableDescription = '',
  cableDiameterMm,
  suitableSelectOptions = null,
  suitableSelectOptionsForRow,
  suitableSelectEmptyLabel = 'Select suitable drum',
  suitableSelectEmptyLabelForRow,
  orphanDrumSuffix,
  addRowDisabled = false,
  compact = false,
  maxPieceM = null,
  design = false,
  disabled = false,
  onUpdateRow,
  onAddRow,
  onRemoveRow,
}: DrumCuttingScheduleTableProps) {
  // The customer (Eland / VIP) view keeps its wording unchanged; staff read the plain footnote.
  const customerView = useContext(AuthContext)?.currentUser?.userType === 'customer';
  const totalNominalM = rows.reduce((acc, row) => {
    const drumsCount = Number(row.noOfDrums);
    const cuttingM = Number(row.cuttingLengthM);
    if (!Number.isFinite(drumsCount) || !Number.isFinite(cuttingM) || drumsCount <= 0 || cuttingM <= 0) {
      return acc;
    }
    return acc + drumsCount * cuttingM;
  }, 0);
  const cableTolerance = Number(cableTolerancePercent);
  const orderRange =
    totalNominalM > 0 && Number.isFinite(cableTolerance) && cableTolerance >= 0
      ? computeCableOrderLengthRange(totalNominalM, cableTolerance)
      : null;

  const maxFeasibleAcrossAllDrums = React.useMemo(
    () => maxFeasibleSingleDrumLength(drums, { cableDiameterMm, approxWeightKgKm }),
    [cableDiameterMm, approxWeightKgKm, drums]
  );

  const twoHeadRows = asymmetricDrumTolerance && !design;
  // The design stacks + over − in one cell; elsewhere they are two columns.
  const Both = design ? StackedCell : React.Fragment;
  const Cell = design ? ('div' as const) : ('td' as const);

  return (
    <div className="space-y-3">
      {/* The compact (inquiry modal) layout renders its own header with the Add Drum Line action. */}
      {!compact && (
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
        <div>
          <h4 className="font-semibold text-slate-900 text-sm">
            Multi-Drum Cutting Schedule Lines
          </h4>
          <p className="text-[12px] text-muted mt-0.5">
            Define distinct drum sizes, drum quantities, cutting lengths, and drum tolerances per line.
          </p>
        </div>
        <button
          type="button"
          onClick={onAddRow}
          disabled={addRowDisabled || disabled}
          title={addRowDisabled ? 'Complete a valid Drum Plan before adding another line.' : undefined}
          className="eq-btn self-start"
        >
          <Plus className="h-4 w-4" />
          Add Drum Line
        </button>
      </div>
      )}

      {maxFeasibleAcrossAllDrums && !design && (
        <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-field border border-blue-200 bg-blue-50/70 text-[13px] text-blue-900">
          <div className="flex items-center gap-2">
            <Info className="h-4 w-4 text-blue-600 shrink-0" />
            <span>
              <strong>Cable Engineering Limit:</strong> Maximum single-drum cutting length is{' '}
              <span className="font-extrabold text-blue-700">
                {Math.min(maxFeasibleAcrossAllDrums.maxLen, maxPieceM || Infinity).toLocaleString()} m
              </span>{' '}
              {maxPieceM && maxPieceM < maxFeasibleAcrossAllDrums.maxLen
                ? '(the longest piece production makes of this cable).'
                : `(based on Ø ${cableDiameterMm} mm and ${approxWeightKgKm.toLocaleString()} kg/km).`}
            </span>
          </div>
          <span className="text-[12px] text-blue-600 font-medium">
            {maxPieceM && maxPieceM < maxFeasibleAcrossAllDrums.maxLen
              ? 'Longer lengths are split on more drums.'
              : 'Lengths above this will exceed drum payload or volumetric capacity.'}
          </span>
        </div>
      )}

      {showCableTolerance && <div className="flex flex-wrap items-end gap-3 rounded-panel border border-slate-200 bg-slate-50 p-3">
        <label className="block space-y-1">
          <span className="text-[12px] font-semibold text-muted">
            Cable Tolerance <span className="text-red-500">*</span>
          </span>
          <div className="relative w-36">
            <input
              type="number"
              min={0}
              max={20}
              step={0.5}
              required
              value={cableTolerancePercent}
              disabled={disabled}
              onChange={(e) => onCableToleranceChange(e.target.value)}
              className="w-full bg-white border border-slate-300 rounded-field pl-3 pr-7 py-2 tabular-nums font-semibold text-sm text-brand-600 shadow-xs focus:ring-2 focus:ring-brand-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
            <span className="absolute right-2.5 top-2.5 text-[13px] font-semibold text-brand-500 pointer-events-none">%</span>
          </div>
        </label>
        {orderRange && (
          <div className="text-[12px] text-slate-600">
            <span className="font-semibold text-slate-800">Total Length (m):</span>{' '}
            {totalNominalM.toLocaleString()} m
            <span className="text-muted"> (cutting length × number of drums)</span>
            {' · '}
            [{orderRange.minM.toLocaleString()} m – {orderRange.maxM.toLocaleString()} m] with cable
            tolerance
          </div>
        )}
      </div>}

      <div className={design ? '-mx-[22px] overflow-x-auto' : 'overflow-x-auto border border-slate-200 rounded-panel shadow-sm'}>
        <table className={`${compact ? 'min-w-0 [&_th]:px-2! [&_th]:py-1.5! [&_td]:px-2! [&_td]:py-1.5! tabular-nums' : asymmetricDrumTolerance ? 'min-w-[1370px]' : 'min-w-[1134px]'} w-full text-left text-[13px] border-collapse ${design ? '[&_thead_tr]:!border-0 [&_thead_th]:!bg-brand-50 [&_thead_th]:!text-muted [&_thead_th]:!align-middle [&_th:first-child]:pl-[18px]! [&_td:first-child]:pl-[18px]!' : ''}`}>
          <thead>
            <tr className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
              <th rowSpan={twoHeadRows ? 2 : undefined} className="p-3 w-10 text-center align-bottom">#</th>
              {showCableDescription && (
                <th rowSpan={twoHeadRows ? 2 : undefined} className="p-3 min-w-[180px] align-bottom">Cable Description</th>
              )}
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'min-w-[300px]' : 'min-w-[440px]'}`}>Drum Type &amp; Specs</th>
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'w-24 min-w-[88px]' : 'w-36 min-w-[140px]'}`}>No. of Drums</th>
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'w-28 min-w-[104px]' : 'w-56 min-w-[200px]'}`}>Cutting Length / Drum</th>
              {asymmetricDrumTolerance ? (
                <th colSpan={design ? 1 : 2} className="px-3 pt-3 pb-1 text-center">
                  Drum Tolerance (%) {design ? '+ / −' : <span className="text-red-500">*</span>}
                </th>
              ) : (
                <th className="p-3 w-36 min-w-[130px]">
                  Drum Tolerance <span className="text-red-500">*</span>
                </th>
              )}
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'w-20 min-w-[72px]' : 'w-28 min-w-[100px]'}`}>Max usable (m)</th>
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'w-20 min-w-[64px]' : 'w-28 min-w-[95px]'}`}>Length util %</th>
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'w-20 min-w-[64px]' : 'w-28 min-w-[95px]'}`}>Load util %</th>
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'w-24 min-w-[84px]' : 'w-36 min-w-[130px]'}`}>Nominal Line (m)</th>
              <th rowSpan={twoHeadRows ? 2 : undefined} className={`p-3 align-bottom ${compact ? 'w-24 min-w-[84px]' : 'w-36 min-w-[130px]'}`}>Total Line Wt (kg)</th>
              <th rowSpan={twoHeadRows ? 2 : undefined} className="p-3 text-center w-16 align-bottom">Actions</th>
            </tr>
            {twoHeadRows && (
              <tr className="bg-slate-100 text-slate-700 font-semibold border-b border-slate-200">
                <th className={`px-3 pb-2 pt-0 text-center ${compact ? 'w-16 min-w-[64px]' : 'w-28 min-w-[108px]'}`}>+</th>
                <th className={`px-3 pb-2 pt-0 text-center ${compact ? 'w-16 min-w-[64px]' : 'w-28 min-w-[108px]'}`}>−</th>
              </tr>
            )}
          </thead>
          <tbody className="divide-y divide-slate-200 font-medium">
            {rows.map((row, index) => {
              const cuttingM = Number(row.cuttingLengthM);
              const drumCount = Number(row.noOfDrums);
              const drumTolerance = Number(row.drumTolerancePercent);
              const drumTolerancePositive = Number(row.drumTolerancePositivePercent ?? row.drumTolerancePercent);
              const drumToleranceNegative = Number(row.drumToleranceNegativePercent ?? row.drumTolerancePercent);
              const drumTolerancesReady = asymmetricDrumTolerance
                ? Number.isFinite(drumTolerancePositive) &&
                  drumTolerancePositive >= 0 &&
                  Number.isFinite(drumToleranceNegative) &&
                  drumToleranceNegative >= 0
                : Number.isFinite(drumTolerance) && drumTolerance >= 0;
              const master = drums.find((d) => d.drumCode === row.drumCode) || null;
              const metrics =
                Number.isFinite(cuttingM) &&
                cuttingM > 0 &&
                Number.isFinite(drumCount) &&
                drumCount > 0 &&
                drumTolerancesReady
                  ? computeDrumScheduleRowMetrics(
                      {
                        noOfDrums: drumCount,
                        cuttingLengthM: cuttingM,
                        drumTolerancePercent: asymmetricDrumTolerance ? drumTolerancePositive : drumTolerance,
                        drumTolerancePositivePercent: drumTolerancePositive,
                        drumToleranceNegativePercent: drumToleranceNegative,
                      },
                      approxWeightKgKm,
                      master?.capacity
                    )
                  : null;

              const capacity =
                master &&
                cableDiameterMm != null &&
                Number.isFinite(cableDiameterMm) &&
                cableDiameterMm > 0 &&
                Number.isFinite(cuttingM) &&
                cuttingM > 0
                  ? calculateDrumCapacity(
                      {
                        drumCode: master.drumCode,
                        flange: master.flange,
                        barrel: master.barrel,
                        innerWidth: master.innerWidth,
                        clearanceMm: master.clearanceMm ?? null,
                        maxLoadKg: master.maxWeight ?? null,
                        emptyDrumNetWeightKg: master.emptyDrumNetWeightKg ?? null,
                      },
                      { cableDiameterMm, approxWeightKgKm }
                    )
                  : null;

              const lengthUtil =
                capacity?.status === 'OK' && capacity.maximumUsableLengthMeters != null
                  ? lengthUtilizationPercent(cuttingM, capacity.maximumUsableLengthMeters)
                  : null;
              const cableKg =
                capacity?.cableWeightPerMeter != null
                  ? cableWeightOnDrumKg(cuttingM, capacity.cableWeightPerMeter)
                  : null;
              const loadUtil =
                cableKg != null && capacity?.permittedCablePayloadKg != null
                  ? loadUtilizationPercent(cableKg, capacity.permittedCablePayloadKg)
                  : null;

              const rowMaxM = capacity?.maximumUsableLengthMeters ?? maxFeasibleAcrossAllDrums?.maxLen ?? null;
              const isCriticalOverload = Boolean(rowMaxM && cuttingM > rowMaxM * 1.15);
              const isMildOverload = Boolean(rowMaxM && cuttingM > rowMaxM && cuttingM <= rowMaxM * 1.15);

              // Auto-split proposal if critical overload
              const currentTotalM = (drumCount > 0 ? drumCount : 1) * (cuttingM > 0 ? cuttingM : 0);
              const targetDrums =
                rowMaxM && rowMaxM > 0 ? Math.max(drumCount + 1, Math.ceil(currentTotalM / rowMaxM)) : 2;
              const targetCuttingM =
                rowMaxM && rowMaxM > 0
                  ? floorToNearest10(Math.floor(currentTotalM / targetDrums)) ||
                    Math.floor(currentTotalM / targetDrums)
                  : 0;

              return (
                <tr
                  key={row.id}
                  className="hover:bg-slate-50 transition-colors align-top"
                >
                  <td className="p-3 font-semibold text-blue-600 text-center">{index + 1}</td>
                  {showCableDescription && (
                    <td className="p-3 text-slate-700 font-semibold">{cableDescription}</td>
                  )}
                  <td className="p-3">
                    <DrumMasterSelect
                      drums={drums}
                      value={row.drumCode}
                      disabled={disabled}
                      onChange={(code) => onUpdateRow(row.id, { drumCode: code })}
                      showSpecification={false}
                      {...(orphanDrumSuffix !== undefined ? { orphanSuffix: orphanDrumSuffix } : {})}
                      options={
                        suitableSelectOptionsForRow ? suitableSelectOptionsForRow(row) : suitableSelectOptions
                      }
                      emptyLabel={
                        suitableSelectEmptyLabelForRow
                          ? suitableSelectEmptyLabelForRow(row)
                          : suitableSelectEmptyLabel
                      }
                    />
                    {master && (
                      <div className={compact ? 'mt-1.5 space-y-1' : 'mt-2 overflow-x-auto space-y-1'}>
                        {!compact && !design && (
                          <p className="text-[12px] font-semibold text-slate-600">
                            Material: {drumMaterialLabel(master)}
                          </p>
                        )}
                        {design ? (
                          <p className="max-w-[280px] text-[12px] text-muted">
                            Material: {drumMaterialLabel(master)} · Flange Ø {master.flange.toLocaleString()} · Barrel Ø {master.barrel.toLocaleString()} · Inner W {master.innerWidth.toLocaleString()} · Outer W {master.outerWidth.toLocaleString()} mm
                          </p>
                        ) : (
                          <DrumDimensionTable drum={master} />
                        )}
                      </div>
                    )}
                  </td>
                  <td className="p-3">
                    <div className={`relative ${compact ? 'w-20' : 'min-w-[120px]'}`}>
                      <input
                        type="number"
                        min={1}
                        value={row.noOfDrums}
                        disabled={disabled}
                        onChange={(e) => onUpdateRow(row.id, { noOfDrums: e.target.value })}
                        aria-label={`Number of drums for row ${index + 1}`}
                        className={`w-full bg-white border-slate-400 text-center tabular-nums font-semibold text-slate-900 focus:ring-2 focus:ring-amber-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${compact ? 'h-9 border rounded-field px-2 text-[13px]' : 'border-2 rounded-panel px-3 py-2.5 text-base shadow-xs'}`}
                        placeholder="1"
                      />
                    </div>
                  </td>
                  <td className="p-3">
                    <div className={`relative ${compact ? 'w-24' : 'min-w-[180px]'}`}>
                      <input
                        type="number"
                        min={1}
                        value={row.cuttingLengthM}
                        disabled={disabled}
                        onChange={(e) => onUpdateRow(row.id, { cuttingLengthM: e.target.value })}
                        className={`w-full bg-white tabular-nums font-semibold transition-all focus:outline-none focus:ring-2 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none ${compact ? 'h-9 border rounded-field pl-2 pr-7 text-[13px]' : 'border-2 rounded-panel pl-3 pr-8 py-2.5 text-base shadow-xs'} ${
                          isCriticalOverload
                            ? 'border-red-500 text-red-600 bg-red-50/40 focus:ring-red-400'
                            : isMildOverload
                            ? 'border-amber-500 text-amber-600 bg-amber-50/40 focus:ring-amber-400'
                            : 'border-slate-400 text-slate-900 focus:ring-blue-400'
                        }`}
                        placeholder="e.g. 1000"
                      />
                      <span className="absolute right-3 top-2.5 text-[13px] font-semibold text-muted pointer-events-none">m</span>
                    </div>
                    {isCriticalOverload && rowMaxM && (
                      <div className="mt-2 p-2.5 rounded-field bg-red-50 border border-red-200 text-[12px] text-red-700 space-y-1.5 animate-fade-in">
                        <div className="flex items-start gap-1.5 font-semibold leading-tight">
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600 mt-0.5" />
                          <span>Exceeds max drum capacity ({rowMaxM.toLocaleString()} m).</span>
                        </div>
                        {approxWeightKgKm > 0 && (
                          <p className="text-[12px] text-red-600/90 leading-tight">
                            Cable weight ({Math.round((cuttingM * approxWeightKgKm) / 1000).toLocaleString()} kg) exceeds safe drum payload.
                          </p>
                        )}
                        {targetCuttingM > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              onUpdateRow(row.id, {
                                noOfDrums: targetDrums,
                                cuttingLengthM: targetCuttingM,
                              });
                            }}
                            className="eq-btn border-late bg-late hover:bg-red-700 min-h-[34px] px-3 text-[13px] w-full mt-1"
                          >
                            <Calculator className="h-3 w-3" />
                            Auto-split into {targetDrums} drums ({targetCuttingM.toLocaleString()} m each)
                          </button>
                        )}
                      </div>
                    )}
                    {isMildOverload && rowMaxM && (
                      <div className="mt-2 p-2 rounded-field bg-amber-50 border border-amber-200 text-[12px] text-amber-800 animate-fade-in">
                        <div className="flex items-start gap-1.5 font-semibold leading-tight">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-amber-600 mt-0.5" />
                          <span>
                            Slightly exceeds standard capacity ({rowMaxM.toLocaleString()} m). Requires heavy-duty packaging confirmation.
                          </span>
                        </div>
                      </div>
                    )}
                  </td>
                  {!asymmetricDrumTolerance && (
                    <td className="p-3">
                      <div className="relative min-w-[100px]">
                        <input
                          type="number"
                          min={0}
                          max={20}
                          step={0.5}
                          required
                          aria-label={`Drum tolerance for row ${index + 1}`}
                          value={row.drumTolerancePercent}
                          disabled={disabled}
                          readOnly={drumToleranceLocked}
                          title={drumToleranceLocked ? LOCKED_DRUM_TOLERANCE_TITLE : undefined}
                          onChange={(e) => onUpdateRow(row.id, { drumTolerancePercent: e.target.value })}
                          className="w-full bg-white border border-slate-300 rounded-field pl-3 pr-7 py-2 text-sm tabular-nums font-semibold text-amber-600 shadow-xs focus:ring-2 focus:ring-amber-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                          placeholder="0"
                        />
                        {!compact && (
                          <span className="absolute right-2.5 top-2.5 text-[13px] font-semibold text-amber-500 pointer-events-none">%</span>
                        )}
                      </div>
                    </td>
                  )}
                  {asymmetricDrumTolerance && (
                    <Both>
                      <Cell className="p-3">
                        <div className={`relative ${compact ? 'w-16' : 'min-w-[88px]'}`}>
                          {!compact && (
                            <span className="absolute left-2.5 top-2.5 text-[13px] font-semibold text-amber-600 pointer-events-none">+</span>
                          )}
                          <input
                            type="number"
                            min={0}
                            max={20}
                            step={0.5}
                            required
                            aria-label={`Positive drum tolerance for row ${index + 1}`}
                            value={row.drumTolerancePositivePercent ?? row.drumTolerancePercent}
                            disabled={disabled}
                            readOnly={drumToleranceLocked}
                            title={drumToleranceLocked ? LOCKED_DRUM_TOLERANCE_TITLE : undefined}
                            onChange={(e) =>
                              onUpdateRow(row.id, {
                                drumTolerancePositivePercent: e.target.value,
                                drumTolerancePercent: e.target.value,
                              })
                            }
                            className={`w-full ${drumToleranceLocked ? 'cursor-not-allowed bg-slate-50' : 'bg-white'} border border-slate-300 rounded-field ${compact ? 'px-2' : 'pl-6 pr-7'} py-2 text-sm tabular-nums font-semibold text-amber-600 shadow-xs focus:ring-2 focus:ring-amber-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                            placeholder="0"
                          />
                          {!compact && (
                            <span className="absolute right-2.5 top-2.5 text-[13px] font-semibold text-amber-500 pointer-events-none">%</span>
                          )}
                        </div>
                      </Cell>
                      <Cell className="p-3">
                        <div className={`relative ${compact ? 'w-16' : 'min-w-[88px]'}`}>
                          {!compact && (
                            <span className="absolute left-2.5 top-2.5 text-[13px] font-semibold text-orange-600 pointer-events-none">−</span>
                          )}
                          <input
                            type="number"
                            min={0}
                            max={20}
                            step={0.5}
                            required
                            aria-label={`Negative drum tolerance for row ${index + 1}`}
                            value={row.drumToleranceNegativePercent ?? row.drumTolerancePercent}
                            disabled={disabled}
                            readOnly={drumToleranceLocked}
                            title={drumToleranceLocked ? LOCKED_DRUM_TOLERANCE_TITLE : undefined}
                            onChange={(e) => onUpdateRow(row.id, { drumToleranceNegativePercent: e.target.value })}
                            className={`w-full ${drumToleranceLocked ? 'cursor-not-allowed bg-slate-50' : 'bg-white'} border border-slate-300 rounded-field ${compact ? 'px-2' : 'pl-6 pr-7'} py-2 text-sm tabular-nums font-semibold text-orange-600 shadow-xs focus:ring-2 focus:ring-orange-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none`}
                            placeholder="0"
                          />
                          {!compact && (
                            <span className="absolute right-2.5 top-2.5 text-[13px] font-semibold text-orange-500 pointer-events-none">%</span>
                          )}
                        </div>
                      </Cell>
                    </Both>
                  )}
                  <td className="p-3 font-semibold text-slate-900">
                    {capacity?.maximumUsableLengthMeters != null
                      ? `${Math.min(capacity.maximumUsableLengthMeters, maxPieceM || Infinity).toLocaleString()} m`
                      : '—'}
                  </td>
                  <td className="p-3">
                    {lengthUtil == null ? (
                      <span className="text-muted">—</span>
                    ) : (
                      <span className="font-semibold">{lengthUtil.toFixed(1)}%</span>
                    )}
                  </td>
                  <td className="p-3">
                    {loadUtil == null ? (
                      <span className="text-muted">—</span>
                    ) : (
                      <span className="font-semibold">{loadUtil.toFixed(1)}%</span>
                    )}
                  </td>
                  <td className="p-3 font-semibold text-slate-900">
                    {metrics ? (
                      <>
                        {metrics.nominalLineM.toLocaleString()} m
                        <span className="block text-[12px] font-normal text-muted">
                          [{metrics.minLineM.toLocaleString()} m – {metrics.maxLineM.toLocaleString()} m]
                        </span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="p-3 font-semibold text-slate-900">
                    {metrics && metrics.totalLineWeightKg > 0 ? (
                      <>
                        {Math.round(metrics.totalLineWeightKg).toLocaleString()} kg
                        <span className="block text-[12px] text-muted">
                          ({Math.round(metrics.cableWeightPerDrumKg).toLocaleString()} kg/drum)
                        </span>
                      </>
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="p-3 text-center">
                    <button
                      type="button"
                      onClick={() => onRemoveRow(row.id)}
                      disabled={disabled || index === 0}
                      aria-label={`Delete drum line ${index + 1}`}
                      title={index === 0 ? 'The first drum line is required' : 'Delete drum line'}
                      className="p-1 text-muted hover:text-red-600 transition-colors disabled:opacity-30"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {approxWeightKgKm > 0 ? (
        <p className="text-[12px] text-muted">
          Cable weight = cutting length (m) × approx weight ({approxWeightKgKm.toLocaleString()} kg/km) ÷ 1000.
          {customerView
            ? 'Length / load utilization use native drum capacity (geo + MaxLoad), not Excel Capacity UOM.'
            : "Length and load use the drum's own capacity (its size and maximum load)."}{' '}
          {asymmetricDrumTolerance
            ? 'Drum Tolerance + raises the maximum line length. Drum Tolerance − lowers the minimum line length.'
            : 'Drum tolerance applies to nominal line length; cable tolerance applies to the full order length.'}
        </p>
      ) : (
        <p className="text-[12px] text-amber-600">
          Approx weight (kg/km) not configured for this cable — weight and utilization cannot be calculated.
        </p>
      )}
    </div>
  );
}

