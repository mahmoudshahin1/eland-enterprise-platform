/**
 * The cables engineers built on a quotation's line ("Save as new cable"), in the approval queue beside the uploads: each with its quotation, its
 * fields and its BOM, added to the master or returned to its engineer here. The button on the line is a shortcut to the same decision.
 */
import React, { useState } from 'react';
import type { QuotationCableWaiting } from '../../../services/cableImportApiService';
import { quotationFlowLinks } from '../../../services/quotationFlowApiService';
import { cairoDateTime } from '../../../domain/cairoDateTime';
import { CABLE_ATTRIBUTE_HEADERS, type CableAttributeKey } from '../../../domain/cableWorkbook';
import { CableImportDecide } from './CableImportDecide';

export interface BuiltCableActions {
  onAdd: (c: QuotationCableWaiting) => Promise<unknown>;
  onReturn: (c: QuotationCableWaiting, reason: string) => Promise<unknown>;
}

const ONE = { cables: 1, drums: 0, lists: 0 };
const NONE = { cables: 0, drums: 0, lists: 0 };
/** With this many or fewer to decide, each opens with its fields and BOM on the screen. */
const OPEN_UP_TO = 5;

const Design: React.FC<{ c: QuotationCableWaiting }> = ({ c }) => (
  <div className="space-y-2" data-testid="built-cable-design">
    <dl className="m-0 flex flex-wrap gap-x-6 gap-y-1 text-[12px]">
      {[['Outer diameter', c.diameterMm ? `${c.diameterMm} mm` : 'Not given'], ['Weight', c.weightKgKm ? `${c.weightKgKm} kg/km` : 'Not given'], ...Object.entries(c.attributes ?? {}).map(([k, v]) => [CABLE_ATTRIBUTE_HEADERS[k as CableAttributeKey] ?? k, v])].map(([k, v]) => (
        <div key={k}><dt className="inline text-slate-600">{k}: </dt><dd className="m-0 inline font-semibold">{v}</dd></div>
      ))}
    </dl>
    {(c.bomLines ?? []).length === 0 ? <p className="text-[12px] text-slate-600">It has no BOM.</p> : (
      <div className="overflow-x-auto">
        <table className="eq-table text-[12px]" aria-label={`BOM of ${c.materialNumber}`}>
          <thead><tr><th>Raw material</th><th>Description</th><th>Stage</th><th className="eq-num">Quantity per km</th><th>Unit</th></tr></thead>
          <tbody>{c.bomLines.map((l, i) => <tr key={`${l.rawMaterialCode}|${i}`}><td className="font-semibold">{l.rawMaterialCode}</td><td>{l.description ?? '—'}</td><td>{l.stage.toLowerCase()}</td><td className="eq-num">{l.consumption}</td><td>{l.uom}</td></tr>)}</tbody>
        </table>
      </div>
    )}
  </div>
);

const BuiltCable: React.FC<{ c: QuotationCableWaiting; busy: boolean; startOpen: boolean; actions: BuiltCableActions }> = ({ c, busy, startOpen, actions }) => {
  const [open, setOpen] = useState(startOpen);
  return (
    <article className="border border-[#ccdcec] bg-white p-3 space-y-2" data-testid="built-cable" data-material={c.materialNumber}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <span className="font-semibold">{c.materialNumber}</span> <span>{c.description}</span>
          <span className="ml-2 text-[12px] text-slate-600">built by {c.builtBy ?? 'a Technical Office user'}{c.builtAt ? ` · ${cairoDateTime(c.builtAt)}` : ''}</span>
        </div>
        <span className="border border-[#ccdcec] px-2 py-0.5 text-[12px] font-semibold">Waiting for approval</span>
      </div>
      <p className="text-[12px] text-slate-600">
        Built on quotation <a className="font-semibold text-[#0050a2] underline" href={quotationFlowLinks.technicalOffice(c.inquiryId)}>{c.inquiryNumber}, line {c.lineNumber}</a> of {c.customerName}. The quotation goes on meanwhile.
      </p>
      <button type="button" className="text-[12px] text-[#0050a2] hover:underline" aria-expanded={open} data-testid="built-cable-show" onClick={() => setOpen(!open)}>{open ? 'Hide fields and BOM' : 'Show all fields and BOM'}</button>
      {open && <Design c={c} />}
      {c.canDecide ? (
        // The fields and the BOM come with the queue; the cable's last change goes back with the decision, so a cable saved again since is refused.
        <CableImportDecide busy={busy} reviewed reviewFailed={false} waiting={ONE} picked={NONE} anyPicked={false} opened={open ? 1 : 0} openAllUpTo={OPEN_UP_TO} paged={false} hasDrums={false} ofQuotation onApprove={() => void actions.onAdd(c)} onReject={async (reason) => { await actions.onReturn(c, reason); }} />
      ) : (
        <p className="text-[12px] text-slate-600" data-testid="built-cable-cannot-decide">{c.cannotDecide ?? 'Waiting for a Technical Office manager or Section Head.'}</p>
      )}
    </article>
  );
};

export const CablesFromQuotations: React.FC<{ cables: QuotationCableWaiting[]; busy: boolean; actions: BuiltCableActions }> = ({ cables, busy, actions }) => (
  <div className="space-y-3" data-testid="cables-from-quotations">
    <h4 className="font-semibold text-[#002f60]">Built on quotations, not in the master yet ({cables.length})</h4>
    {/* Its last change is part of the key: a cable saved again is shown anew. */}
    {cables.map((c) => <BuiltCable key={`${c.materialNumber}|${c.cableUpdatedAt}`} c={c} busy={busy} startOpen={c.canDecide && cables.length <= OPEN_UP_TO} actions={actions} />)}
  </div>
);
