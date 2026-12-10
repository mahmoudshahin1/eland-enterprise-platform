import React from 'react';
import { useNavigate } from 'react-router-dom';
import { ReleaseQueuePanel } from '../fulfillment/ReleaseQueuePanel';
import { PageHeader } from '../ui/PageHeader';

/**
 * /internal/production (rc6): the Order release "Production release" queue (create SO-NN work orders) and the
 * orders already released to the plant. Advaris MES is not connected, so no sample shop-floor data is shown.
 */
export const ProductionMonitoring: React.FC = () => {
  const navigate = useNavigate();
  return (
    <div className="space-y-5" data-testid="production-workspace">
      <PageHeader
        title="Production"
        description="Release financially cleared orders to the plant: confirm work orders (SO-NN), drums and planned finish dates."
        actions={
          <button type="button" className="eq-btn" onClick={() => navigate('/internal/order-release?stage=TECHNICAL_RELEASE')}>
            Open Production release queue
          </button>
        }
        className="mb-0"
      />
      <ReleaseQueuePanel stage="TECHNICAL_RELEASE" title="Orders waiting for production release" />
      <ReleaseQueuePanel stage="RELEASED" title="Released to production (work orders created)" />
      <section className="eq-card border-dashed px-4 py-3" aria-label="External integration">
        <h2 className="eq-h2">Shop-floor progress (OEE, routing, scheduling)</h2>
        <p className="mt-1 text-[13px] text-[#3373b5]">
          External integration — Advaris MES is not connected. Work-order progress appears here once the MES interface is live.
        </p>
      </section>
    </div>
  );
};
