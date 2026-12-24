import React from 'react';
import type { CustomCableDetailDto } from '../../services/customCableRequestApiService';
import { CableCrossSection, layersFromConstruction } from '../ui/CableCrossSection';

/** Item 16: the workbench's Design section — the cross-section and the calculated design values. */
export const DesignValuesSection: React.FC<{ detail: CustomCableDetailDto }> = ({ detail }) => {
  const r = detail.request;
  const cable = detail.cable;
  return (
    <div className="grid items-start gap-4 lg:grid-cols-2">
      <div>
        <h3 className="eq-h2 mb-2">Cross-section</h3>
        {cable ? (
          <CableCrossSection layers={layersFromConstruction(cable.attributes)} size={200} />
        ) : (
          <p className="eq-muted">Drawn once the cable construction is saved.</p>
        )}
      </div>
      <div>
        <h3 className="eq-h2 mb-2">Calculated design values</h3>
        <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-y-1.5 text-[14px]">
          <dt>Material number</dt>
          <dd className="m-0 font-semibold tabular-nums">{cable?.materialNumber || r.createdMaterialNumber || '—'}</dd>
          <dt>Overall diameter</dt>
          <dd className="m-0 tabular-nums">{cable ? `${cable.outerDiameterMm} mm` : '[mm]'}</dd>
          <dt>Total weight</dt>
          <dd className="m-0 tabular-nums">{cable ? `${cable.weightKgKm} kg/km` : '[kg/km]'}</dd>
          <dt>BOM items</dt>
          <dd className="m-0 tabular-nums">{detail.bom.length}</dd>
          <dt>Approval status</dt>
          <dd className="m-0">{cable?.approvalStatus || 'Not created'}</dd>
        </dl>
        {cable ? (
          <p className="mt-2 text-[14px]">
            <b>Description:</b> {cable.description}
          </p>
        ) : null}
      </div>
    </div>
  );
};
