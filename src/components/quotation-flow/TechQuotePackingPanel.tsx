import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Package } from 'lucide-react';
import { Modal, WINDOW_PHONE_LIST } from '../ui/Modal';
import type { TechnicalLine } from '../../services/quotationFlowApiService';
import { TechQuotePackingManual } from './TechQuotePackingManual';
import { alarmsOf, dash, heightText, packingIsOn, packingKindWord, PACKING_OFF_TEXT, palletsText, weightText } from './techQuotePackingModel';
import type { LinePackingControl } from './useLinePacking';

/**
 * R13-7A: what the Packing button of a cable worked out, under the cable: the spools, coils or drums with their pieces and
 * pallets, the weights, and the alarms (a missing rule, weight or pallet figure is an alarm, never a stop). The engineer may
 * choose the packing by hand. No price is shown.
 */
export const TechQuotePackingPanel: React.FC<{
  line: TechnicalLine;
  token: string;
  inquiryId: string;
  canEdit: boolean;
  control: LinePackingControl;
  /** The window's foot: the actions of the hand choice are drawn there. */
  foot?: HTMLElement | null;
  onCloseWindow?: () => void;
}> = ({ line, token, inquiryId, canEdit, control, foot, onCloseWindow }) => {
  const packing = line.packing;
  // A packing already chosen by hand opens with its rows, ready to change.
  const [choosing, setChoosing] = useState(() => canEdit && packingIsOn(line.packing) && line.packing?.plan?.source === 'MANUAL');
  const on = packingIsOn(packing);
  const plan = packing?.plan ?? null;
  const { alarms, notices } = alarmsOf(packing);

  const toggle = canEdit && foot !== undefined && (
    <button type="button" className="eq-btn2" disabled={control.busyId === line.id} aria-pressed={on} onClick={() => void control.set(line, !on)} data-testid="techquote-packing-window-toggle">
      Packing: {on ? 'On' : 'Off'}
    </button>
  );
  const close = onCloseWindow && (
    <button type="button" className="eq-btn2" onClick={onCloseWindow}>
      {on && choosing ? 'Cancel' : 'Close'}
    </button>
  );

  return (
    <section className="space-y-4 text-[13px] text-ink" data-testid="techquote-packing-panel" aria-label={`Packing of line ${line.lineNumber}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[15px] font-semibold text-ink">Packing</h4>
        {on && canEdit && (
          <button type="button" className="eq-btn2" onClick={() => setChoosing(true)} disabled={control.busyId === line.id} data-testid="techquote-packing-choose">
            Choose by hand
          </button>
        )}
      </div>
      {!on && <p className="text-muted" data-testid="techquote-packing-off">{PACKING_OFF_TEXT}</p>}
      {control.errorOf(line.id, 'panel') && (
        <p className="text-late" role="alert" data-testid="techquote-packing-error">
          {control.errorOf(line.id, 'panel')}
        </p>
      )}
      {on && plan && plan.rows.length > 0 && (
        <div className="-mx-[22px]" data-testid="techquote-packing-plan">
          <div className="overflow-x-auto">
            <table className={`eq-table text-[13px] ${WINDOW_PHONE_LIST}`}>
              <thead>
                <tr>
                  <th>Packing</th>
                  <th>Type</th>
                  <th className="!text-right">Piece length (m)</th>
                  <th className="!text-right">Pieces</th>
                  <th className="!text-right">Per pallet</th>
                  <th>Pallets</th>
                  <th className="!text-right">Loaded height (mm)</th>
                </tr>
              </thead>
              <tbody>
                {plan.rows.map((r, i) => (
                  <tr key={`${r.code}-${i}`} data-testid="techquote-packing-row">
                    <td data-label="Packing" className="font-semibold">{r.label || r.code}</td>
                    <td data-label="Type">{packingKindWord(r)}</td>
                    <td data-label="Piece length (m)" className="eq-num">{dash(r.pieceLengthM)}</td>
                    <td data-label="Pieces" className="eq-num">
                      {dash(r.pieces)}
                      {r.lastPieceLengthM ? ` (last ${r.lastPieceLengthM} m)` : ''}
                    </td>
                    <td data-label="Per pallet" className="eq-num">{dash(r.piecesPerPallet)}</td>
                    <td data-label="Pallets">{palletsText(r)}</td>
                    <td data-label="Loaded height (mm)" className="eq-num">{heightText(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-line px-[22px] pt-3 text-muted" data-testid="techquote-packing-totals">
            {plan.totalPieces !== null ? `${plan.totalPieces} pieces` : ''}
            {plan.totalPallets !== null ? `, ${plan.totalPallets} pallet${plan.totalPallets === 1 ? '' : 's'}` : ''}. Weight: cable {weightText(plan.cableWeightKg)}, packing {weightText(plan.packingWeightKg)}, pallets {weightText(plan.palletWeightKg)}, total {weightText(plan.totalWeightKg)}
            {plan.weightComplete ? '' : ' (incomplete)'}. {plan.finality === 'FINAL' ? 'Final.' : 'Provisional.'}
          </p>
        </div>
      )}
      {on && (!plan || plan.rows.length === 0) && !choosing && (
        <p data-testid="techquote-packing-none">
          No automatic packing for this cable. Choose it by hand, or leave the cable on its drums.
        </p>
      )}
      {on && (alarms.length > 0 || notices.length > 0) && (
        <div className="flex items-start gap-3 rounded-panel bg-warning-50 px-5 py-4">
          <AlertTriangle className="mt-0.5 h-4 w-4 flex-none text-warning-700" aria-hidden />
          <div>
            {alarms.length > 0 && (
              <ul className="list-disc pl-5" data-testid="techquote-packing-alarms">
                {alarms.map((a) => (
                  <li key={a.code}>Alarm: {a.message}</li>
                ))}
              </ul>
            )}
            {notices.length > 0 && (
              <ul className="list-disc pl-5" data-testid="techquote-packing-notices">
                {notices.map((a) => (
                  <li key={a.code}>Notice: {a.message}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
      {on && choosing && canEdit ? (
        <TechQuotePackingManual line={line} token={token} inquiryId={inquiryId} control={control} onClose={() => setChoosing(false)} foot={foot} toggle={toggle} />
      ) : (
        foot && createPortal(<>{toggle}{close}</>, foot)
      )}
    </section>
  );
};

/** The design's way to the packing of a cable: a button in the open row, and the panel in a window. */
export const TechQuotePackingWindow: React.FC<Omit<React.ComponentProps<typeof TechQuotePackingPanel>, 'foot' | 'onCloseWindow'>> = (props) => {
  const [open, setOpen] = useState(false);
  const [foot, setFoot] = useState<HTMLDivElement | null>(null);
  const { line } = props;
  const on = packingIsOn(line.packing);
  const length = line.requestedLengthMeters;
  const subject = [
    `Line ${line.lineNumber}`,
    line.description,
    length ? `${Number(length).toLocaleString('en-US')} m` : null,
    line.weightKgPerKm ? `${Number(line.weightKgPerKm).toLocaleString('en-US')} kg/km` : null,
  ].filter(Boolean).join(' · ');
  return (
    <>
      <div className="flex justify-end">
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setOpen(true)} data-testid="techquote-packing-open">
          <Package className="h-3.5 w-3.5" aria-hidden /> Packing
        </button>
      </div>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={
          <>
            Packing
            <span className="block text-[13px] font-normal text-muted">{subject}</span>
            <span className="eq-chip mt-1.5" data-tone={on ? 'ok' : undefined}>Packing: {on ? 'On' : 'Off'}</span>
          </>
        }
        footer={
          <>
            <p className="mr-auto max-w-[400px] text-[13px] text-muted">
              Press Packing: {on ? 'On to turn it off' : 'Off to turn it on'}. Lagging is for drums only: spools, coils and pallets have none.
            </p>
            <div ref={setFoot} className="flex flex-wrap items-center justify-end gap-2 max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5 max-sm:[&>button]:justify-center max-sm:[&>button]:min-h-11 max-sm:[&>button:last-of-type:nth-of-type(odd)]:col-span-2" />
          </>
        }
        widthClassName="max-w-[1180px]"
        keepOnOutsidePress
      >
        <TechQuotePackingPanel {...props} foot={foot} onCloseWindow={() => setOpen(false)} />
      </Modal>
    </>
  );
};
