import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { CostingWorkspaceShell } from '../costing/v3/CostingWorkspaceShell';
import { CustomCableQueue } from '../custom-cable/CustomCableQueue';
import { resolveTechnicalOfficeLanding } from '../../domain/technicalOfficeLanding';
import { StaffApprovePricingControl } from '../inquiry-quotation/StaffApprovePricingControl';

export const CostingHub: React.FC = () => {
  const { jwtToken, hasPermission } = useAuth();
  // Notification deep links: ?request=<TCR id>. Pricing deep link: ?approvePricing=<quotationId>.
  const [searchParams] = useSearchParams();
  const { requestId } = resolveTechnicalOfficeLanding(null, searchParams.get('request'));
  const approvePricingId = searchParams.get('approvePricing');
  const pricingStatus = searchParams.get('pricingStatus') || 'PRICING_APPROVAL_REQUIRED';
  // FIX-2b: deep-link Approve Pricing must stay above the Costing workspace (which is tall and
  // previously pushed the control out of the first viewport / Playwright visibility check).
  const showApprovePricing = Boolean(approvePricingId) && hasPermission('costingPricing');
  return (
    <div className="space-y-4">
      {showApprovePricing ? (
        <div className="sticky top-0 z-20 -mx-1 px-1 pb-1">
          <StaffApprovePricingControl
            jwtToken={jwtToken}
            quotationId={approvePricingId}
            commercialPricingStatus={pricingStatus || 'PRICING_CALCULATED'}
          />
        </div>
      ) : null}
      <CustomCableQueue stage="costing" focusRequestId={requestId} />
      <CostingWorkspaceShell token={jwtToken} />
    </div>
  );
};
