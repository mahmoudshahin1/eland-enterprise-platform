import React from 'react';
import type { CustomCableDetailDto } from '../../services/customCableRequestApiService';
import { humanize } from './designWorkbenchPresentation';

/** Item 16: the workbench's bill of materials, layer by layer. */
export const BomTable: React.FC<{ rows: CustomCableDetailDto['bom'] }> = ({ rows }) =>
  rows.length === 0 ? (
    <p className="eq-muted">No BOM yet. Build the cable to add materials layer by layer.</p>
  ) : (
    <div className="overflow-x-auto">
      <table className="eq-table min-w-[620px]">
        <thead>
          <tr>
            <th>Layer</th>
            <th>Raw material code</th>
            <th>Material</th>
            <th>Quantity</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((b, i) => (
            <tr key={`${b.rawMaterialCode}-${b.processStage}-${i}`}>
              <td>{b.processStage ? humanize(b.processStage.toLowerCase()) : '—'}</td>
              <td className="tabular-nums">{b.rawMaterialCode}</td>
              <td>{b.rawMaterialName || <span className="eq-chip bg-[#fcddd7] text-black">Not in raw materials</span>}</td>
              <td className="tabular-nums">
                {b.quantity} {b.unit}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
