import React, { useEffect, useRef, useState } from 'react';
import {
  CommercialInquiryLineDto,
  resolveInquiryLineTotalLengthMeters,
  updateCommercialInquiryLine,
} from '../../services/commercialInquiryApiService';
import { parseInquiryDrumSchedule } from '../../domain/inquiryDrumSchedule';
import { constructionFromLine, estimateCableGeometry } from '../../domain/cableGeometryEstimate';
import { resolveLineTolerance } from '../../domain/drumScheduleSummary';
import { DrumSelectionWorkflowPanel, type DrumPlanControl } from '../common/DrumSelectionWorkflowPanel';
import type { DrumScheduleRow } from '../common/DrumCuttingScheduleTable';
import type { DrumMasterRecord } from '../../types';

export function resolveLineCableEngineering(line: CommercialInquiryLineDto): {
  cableDiameterMm: number;
  approxWeightKgKm: number;
} {
  const payload = line.configurationPayload || {};
  const diameter = Number(
    payload.outerDiameterMm ?? payload.cableDiameterMm ?? payload.diameter ?? payload.estimatedDiameterMm
  );
  const weight = Number(payload.approxWeightKgKm ?? payload.weightKgKm ?? payload.weight);
  return {
    cableDiameterMm: Number.isFinite(diameter) && diameter > 0 ? diameter : 0,
    approxWeightKgKm: Number.isFinite(weight) && weight > 0 ? weight : 0,
  };
}

/**
 * rc8: like resolveLineCableEngineering, but a line without a stored Ø / weight (a new design waiting for the
 * Technical Office) gets the IEC 60502 estimate from its construction, so drum fill and weights can be shown.
 */
export function resolveLineCableEngineeringWithEstimate(line: CommercialInquiryLineDto): {
  cableDiameterMm: number;
  approxWeightKgKm: number;
} {
  const own = resolveLineCableEngineering(line);
  if (own.cableDiameterMm > 0 && own.approxWeightKgKm > 0) return own;
  const g = estimateCableGeometry(constructionFromLine(line as never));
  return {
    cableDiameterMm: own.cableDiameterMm || g?.outerDiameterMm || 0,
    approxWeightKgKm: own.approxWeightKgKm || g?.weightKgKm || 0,
  };
}

export function resolveLineCableTolerancePercent(line: CommercialInquiryLineDto): string {
  const fromSchedule = parseInquiryDrumSchedule(line.drumSchedule)?.cableTolerancePercent;
  if (fromSchedule != null && Number.isFinite(fromSchedule) && fromSchedule >= 0) {
    return String(fromSchedule);
  }
  const fromLine = Number(line.cableTolerancePercent);
  if (Number.isFinite(fromLine) && fromLine >= 0) return String(fromLine);
  return '';
}

export function scheduleToRows(line: CommercialInquiryLineDto): DrumScheduleRow[] {
  const schedule = parseInquiryDrumSchedule(line.drumSchedule);
  if (schedule?.rows.length) {
    return schedule.rows.map((row, index) => ({
      id: `pkg-${line.id}-${index + 1}`,
      drumCode: row.drumCode,
      noOfDrums: row.noOfDrums,
      cuttingLengthM: row.cuttingLengthM,
      drumTolerancePercent: row.drumTolerancePositivePercent ?? row.drumTolerancePercent,
      drumTolerancePositivePercent: row.drumTolerancePositivePercent ?? row.drumTolerancePercent,
      drumToleranceNegativePercent: row.drumToleranceNegativePercent ?? row.drumTolerancePercent,
    }));
  }
  const qty = Number(line.requestedQuantity);
  const cut = Number(line.cuttingLengthMeters);
  const hasCut = Number.isFinite(cut) && cut > 0;
  const hasDrum = Boolean(line.drumType?.trim());
  return [
    {
      id: `pkg-${line.id}-1`,
      drumCode: line.drumType || '',
      noOfDrums: Number.isFinite(qty) && qty > 0 ? qty : 1,
      cuttingLengthM: hasCut ? cut : '',
      drumTolerancePercent: hasCut || hasDrum ? '0' : '',
      drumTolerancePositivePercent: hasCut || hasDrum ? '0' : '',
      drumToleranceNegativePercent: hasCut || hasDrum ? '0' : '',
    },
  ];
}

interface InquiryDrumPlanWorkflowProps {
  inquiryId: string;
  line: CommercialInquiryLineDto;
  drums: DrumMasterRecord[];
  jwtToken?: string | null;
  cableDiameterMm?: number;
  approxWeightKgKm?: number;
  onConfirmed?: () => void;
  readOnly?: boolean;
  controlRef?: React.MutableRefObject<DrumPlanControl | null>;
}

export function resolveDrumRowReseed<T>(input: {
  lineChanged: boolean;
  dirty: boolean;
  confirmSucceeded: boolean;
  localRows: T[];
  serverRows: T[];
}): { rows: T[]; dirty: boolean } {
  if (input.lineChanged || input.confirmSucceeded || !input.dirty) {
    return { rows: input.serverRows, dirty: false };
  }
  return { rows: input.localRows, dirty: true };
}

export const InquiryDrumPlanWorkflow: React.FC<InquiryDrumPlanWorkflowProps> = ({
  inquiryId,
  line,
  drums,
  jwtToken,
  cableDiameterMm = 0,
  approxWeightKgKm = 0,
  onConfirmed,
  readOnly = false,
  controlRef,
}) => {
  const [rows, setRows] = useState<DrumScheduleRow[]>(() => scheduleToRows(line));
  const [cableTolerancePercent, setCableTolerancePercent] = useState(() =>
    resolveLineCableTolerancePercent(line)
  );
  const dirtyRef = useRef(false);
  const confirmReseedRef = useRef(false);
  const prevLineIdRef = useRef<string | null>(null);

  useEffect(() => {
    const lineChanged = prevLineIdRef.current !== line.id;
    prevLineIdRef.current = line.id;
    const decision = resolveDrumRowReseed({
      lineChanged,
      dirty: dirtyRef.current,
      confirmSucceeded: confirmReseedRef.current,
      localRows: rows,
      serverRows: scheduleToRows(line),
    });
    confirmReseedRef.current = false;
    dirtyRef.current = decision.dirty;
    setRows(decision.rows);
    if (lineChanged || !decision.dirty) {
      setCableTolerancePercent(resolveLineCableTolerancePercent(line));
    }
    // Local row edits must not re-run this effect. It reads the rows from the render that observed the line change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [line]);

  const storedSchedule = parseInquiryDrumSchedule(line.drumSchedule);

  return (
    <DrumSelectionWorkflowPanel
      cableCode={line.materialNumber || ''}
      cableDescription={line.cableDescription || ''}
      cableDiameterMm={cableDiameterMm}
      approxWeightKgKm={approxWeightKgKm}
      drums={drums}
      jwtToken={jwtToken}
      inquiryId={inquiryId}
      lineId={line.id}
      initialLifecycleStatus={storedSchedule?.lifecycleStatus || null}
      readOnly={readOnly}
      controlRef={controlRef}
      compact
      initialTotalRequiredM={resolveInquiryLineTotalLengthMeters(line)}
      onTotalRequiredCommit={
        jwtToken && !readOnly
          ? async (totalM) => {
              // Stores the required total only. The drum rows stay as the user left them.
              await updateCommercialInquiryLine(jwtToken, inquiryId, line.id, { requestedLengthMeters: totalM });
            }
          : undefined
      }
      tolerance={resolveLineTolerance(line)}
      savedRows={scheduleToRows(line)}
      rows={rows}
      cableTolerancePercent={cableTolerancePercent}
      onCableToleranceChange={setCableTolerancePercent}
      onRowsChange={(next) => {
        dirtyRef.current = true;
        confirmReseedRef.current = false;
        setRows(next);
      }}
      onPlanValidityChange={() => undefined}
      onDrumPlanConfirmed={() => {
        confirmReseedRef.current = true;
        onConfirmed?.();
      }}
      error={null}
    />
  );
};
