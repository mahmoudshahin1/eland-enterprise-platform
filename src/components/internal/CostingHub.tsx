import React, { useEffect, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { CostingWorkspaceShell } from '../costing/v3/CostingWorkspaceShell';
import { CustomCableQueue } from '../custom-cable/CustomCableQueue';
import { resolveTechnicalOfficeLanding } from '../../domain/technicalOfficeLanding';
import { StaffApprovePricingControl } from '../inquiry-quotation/StaffApprovePricingControl';
import { flowActorRoles } from '../../domain/quotationFlow';
import { DepartmentQuotationBox } from '../quotation-flow/DepartmentQuotationBox';
import { parseCostingScope } from '../quotation-flow/DeptBoxModel';
import { Tabs } from '../ui/Tabs';
import { COSTING_TAB_EVENT, isCostingV3Page } from '../costing/v3/costingV3Nav';

/** `?tab=quotation_box` opens the Costing box (the link in the path's notifications; the Costing landing page). */
export const COSTING_QUOTATION_BOX_TAB = 'quotation_box';

type CostingHubView = 'workspace' | 'quotation_box';

export const CostingHub: React.FC = () => {
  const { jwtToken, hasPermission, currentUser } = useAuth();
  // Notification deep links: ?request=<TCR id>. Pricing deep link: ?approvePricing=<quotationId>.
  const [searchParams, setSearchParams] = useSearchParams();
  const { requestId } = resolveTechnicalOfficeLanding(null, searchParams.get('request'));
  const approvePricingId = searchParams.get('approvePricing');
  const pricingStatus = searchParams.get('pricingStatus') || 'PRICING_APPROVAL_REQUIRED';
  // FIX-2b: deep-link Approve Pricing must stay above the Costing workspace (which is tall and
  // previously pushed the control out of the first viewport / Playwright visibility check).
  const showApprovePricing = Boolean(approvePricingId) && hasPermission('costingPricing');

  // Technical Office path: Costing users (and administrators) also get the quotation box.
  const canSeeQuotationBox = flowActorRoles({ roles: currentUser?.roles || [], role: currentUser?.role || '' }).costing;
  const tabParam = searchParams.get('tab');
  const inquiryParam = searchParams.get('inquiry');
  const scopeParam = parseCostingScope(searchParams.get('scope'));
  const lateParam = searchParams.get('late') === '1';
  const [view, setView] = useState<CostingHubView>(() => (tabParam === COSTING_QUOTATION_BOX_TAB && canSeeQuotationBox ? 'quotation_box' : 'workspace'));
  const locationKey = useLocation().key;
  // The view follows the address: a notification link (or the sidebar's Costing box entry) followed while the
  // page is open switches to the box, and Back/Forward to a costing page (or no tab) switches to the workspace.
  useEffect(() => {
    if (tabParam === COSTING_QUOTATION_BOX_TAB && canSeeQuotationBox) setView('quotation_box');
    else if (!tabParam || isCostingV3Page(tabParam)) setView('workspace');
  }, [tabParam, inquiryParam, canSeeQuotationBox, locationKey]);
  // A costing page picked in the sidebar while the box is open switches back to the workspace.
  useEffect(() => {
    const onTab = () => setView('workspace');
    window.addEventListener(COSTING_TAB_EVENT, onTab);
    return () => window.removeEventListener(COSTING_TAB_EVENT, onTab);
  }, []);

  const selectView = (next: CostingHubView) => {
    setView(next);
    const params = new URLSearchParams(searchParams);
    if (next === 'quotation_box') params.set('tab', COSTING_QUOTATION_BOX_TAB);
    else {
      params.delete('tab');
      params.delete('inquiry');
    }
    setSearchParams(params, { replace: true });
  };

  const selectInquiry = (id: string | null) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', COSTING_QUOTATION_BOX_TAB);
    if (id) params.set('inquiry', id);
    else params.delete('inquiry');
    setSearchParams(params, { replace: true });
  };

  const workspace = (
    <>
      {showApprovePricing ? (
        <div className="sticky top-0 z-20 -mx-1 px-1 pb-1">
          <StaffApprovePricingControl
            jwtToken={jwtToken}
            quotationId={approvePricingId}
            commercialPricingStatus={pricingStatus || 'PRICING_CALCULATED'}
          />
        </div>
      ) : null}
      {/* ?inquiry=<id> without the box tab (a notification that stored only the inquiry) opens that inquiry's request. */}
      <CustomCableQueue stage="costing" focusRequestId={requestId} focusInquiryId={tabParam === COSTING_QUOTATION_BOX_TAB ? null : inquiryParam} />
      <CostingWorkspaceShell token={jwtToken} />
    </>
  );

  if (!canSeeQuotationBox) {
    return <div className="space-y-4">{workspace}</div>;
  }

  return (
    <div className="space-y-4">
      <Tabs
        className="eq-panel px-1"
        label="Costing sections"
        activeId={view}
        onChange={(id) => selectView(id as CostingHubView)}
        items={[
          { id: 'workspace', label: 'Costing workspace' },
          { id: 'quotation_box', label: 'Costing box' },
        ]}
      />
      {view === 'workspace' ? (
        workspace
      ) : (
        <DepartmentQuotationBox key={`${scopeParam}:${lateParam}`} department="costing" initialScope={scopeParam} initialLate={lateParam} selectedId={inquiryParam} onSelect={selectInquiry} />
      )}
    </div>
  );
};
