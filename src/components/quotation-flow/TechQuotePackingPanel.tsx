import React, { useState } from 'react';
import { Package } from 'lucide-react';
import { Modal } from '../ui/Modal';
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
}> = ({ line, token, inquiryId, canEdit, control }) => {
  const [choosing, setChoosing] = useState(false);
  const packing = line.packing;
  const on = packingIsOn(packing);
  const plan = packing?.plan ?? null;
  const { alarms, notices } = alarmsOf(packing);

  return (
    <section className="border border-line bg-brand-surface p-2.5 text-[12px]" data-testid="techquote-packing-panel" aria-label={`Packing of line ${line.lineNumber}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-[12px] font-bold text-brand-500">Packing</h4>
        {on && canEdit && !choosing && (
          <button type="button" className="eq-btn2" onClick={() => setChoosing(true)} disabled={control.busyId === line.id} data-testid="techquote-packing-choose">
            Choose by hand
          </button>
        )}
      </div>
      {!on && <p className="mt-1 text-slate-600" data-testid="techquote-packing-off">{PACKING_OFF_TEXT}</p>}
      {control.errorOf(line.id, 'panel') && (
        <p className="mt-1 text-accent-700" role="alert" data-testid="techquote-packing-error">
          {control.errorOf(line.id, 'panel')}
        </p>
      )}
      {on && plan && plan.rows.length > 0 && (
        <div className="mt-2 overflow-x-auto" data-testid="techquote-packing-plan">
          <table className="eq-table w-full text-[12px]">
            <thead>
              <tr>
                <th className="text-left">Packing</th>
                <th className="text-left">Type</th>
                <th className="text-right">Piece length (m)</th>
                <th className="text-right">Pieces</th>
                <th className="text-right">Per pallet</th>
                <th className="text-left">Pallets</th>
                <th className="text-right">Loaded height (mm)</th>
              </tr>
            </thead>
            <tbody>
              {plan.rows.map((r, i) => (
                <tr key={`${r.code}-${i}`} data-testid="techquote-packing-row">
                  <td className="font-semibold">{r.label || r.code}</td>
                  <td>{packingKindWord(r)}</td>
                  <td className="text-right">{dash(r.pieceLengthM)}</td>
                  <td className="text-right">
                    {dash(r.pieces)}
                    {r.lastPieceLengthM ? ` (last ${r.lastPieceLengthM} m)` : ''}
                  </td>
                  <td className="text-right">{dash(r.piecesPerPallet)}</td>
                  <td>{palletsText(r)}</td>
                  <td className="text-right">{heightText(r)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-1 text-slate-700" data-testid="techquote-packing-totals">
            {plan.totalPieces !== null ? `${plan.totalPieces} pieces` : ''}
            {plan.totalPallets !== null ? `, ${plan.totalPallets} pallet${plan.totalPallets === 1 ? '' : 's'}` : ''}. Weight: cable {weightText(plan.cableWeightKg)}, packing {weightText(plan.packingWeightKg)}, pallets {weightText(plan.palletWeightKg)}, total {weightText(plan.totalWeightKg)}
            {plan.weightComplete ? '' : ' (incomplete)'}. {plan.finality === 'FINAL' ? 'Final.' : 'Provisional.'}
          </p>
        </div>
      )}
      {on && (!plan || plan.rows.length === 0) && !choosing && (
        <p className="mt-1 text-slate-700" data-testid="techquote-packing-none">
          No automatic packing for this cable. Choose it by hand, or leave the cable on its drums.
        </p>
      )}
      {on && alarms.length > 0 && (
        <ul className="mt-2 space-y-0.5" data-testid="techquote-packing-alarms">
          {alarms.map((a) => (
            <li key={a.code} className="font-semibold text-accent-700">
              Alarm: {a.message}
            </li>
          ))}
        </ul>
      )}
      {on && notices.length > 0 && (
        <ul className="mt-1 space-y-0.5" data-testid="techquote-packing-notices">
          {notices.map((a) => (
            <li key={a.code} className="text-slate-700">
              Notice: {a.message}
            </li>
          ))}
        </ul>
      )}
      {on && choosing && canEdit && <TechQuotePackingManual line={line} token={token} inquiryId={inquiryId} control={control} onClose={() => setChoosing(false)} />}
    </section>
  );
};

/** The design's way to the packing of a cable: a button in the open row, and the panel in a window. */
export const TechQuotePackingWindow: React.FC<React.ComponentProps<typeof TechQuotePackingPanel>> = (props) => {
  const [open, setOpen] = useState(false);
  const { line } = props;
  return (
    <>
      <div className="flex justify-end">
        <button type="button" className="eq-btn2 inline-flex items-center gap-1" onClick={() => setOpen(true)} data-testid="techquote-packing-open">
          <Package className="h-3.5 w-3.5" aria-hidden /> Packing
        </button>
      </div>
      <Modal open={open} onClose={() => setOpen(false)} title={`Packing of a cable · line ${line.lineNumber}`} widthClassName="max-w-5xl" keepOnOutsidePress>
        <TechQuotePackingPanel {...props} />
      </Modal>
    </>
  );
};
