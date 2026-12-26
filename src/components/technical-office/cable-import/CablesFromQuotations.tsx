/** The cables engineers built on quotations and that are not in the Cable Master yet. The quotations go on; the cable is added from its quotation, where its BOM is shown. */
import React from 'react';
import type { QuotationCableWaiting } from '../../../services/cableImportApiService';
import { quotationFlowLinks } from '../../../services/quotationFlowApiService';
import { cairoDateTime } from '../../../domain/cairoDateTime';

export const CablesFromQuotations: React.FC<{ cables: QuotationCableWaiting[]; canAdd: boolean }> = ({ cables, canAdd }) => (
  <section className="border border-[#ccdcec] bg-white p-3 space-y-2" data-testid="cables-from-quotations">
    <h3 className="font-bold text-[#002f60]">Built on quotations, not in the master yet ({cables.length})</h3>
    <p className="text-[12px] text-slate-600">The quotations go on meanwhile. {canAdd ? 'Open one to look at the cable and add it to the master.' : 'A manager or Section Head adds them.'}</p>
    <div className="overflow-x-auto">
      <table className="eq-table text-[12px]">
        <thead>
          <tr><th>Cable</th><th>Description</th><th>Quotation</th><th>Customer</th><th>Built by</th></tr>
        </thead>
        <tbody>
          {cables.map((c) => (
            <tr key={c.materialNumber}>
              <td className="font-semibold">{c.materialNumber}</td>
              <td>{c.description}</td>
              <td><a className="font-semibold text-[#0050a2] underline" href={quotationFlowLinks.technicalOffice(c.inquiryId)}>{c.inquiryNumber}, line {c.lineNumber}</a></td>
              <td>{c.customerName}</td>
              <td>{c.builtBy ?? '—'}{c.builtAt ? ` · ${cairoDateTime(c.builtAt)}` : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  </section>
);
