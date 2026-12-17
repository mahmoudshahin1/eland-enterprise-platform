import React, { lazy } from 'react';
import { Navigate, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router-dom';
import type { InternalPortalTab, SystemNotification } from '../types';
import { useAuth } from '../context/AuthContext';
import { isFocusedWorkspaceUser, isInternalTabAllowed } from '../domain/internalNavPolicy';
import { VIP_CABLES_PATH } from '../domain/technicalOfficeTabs';
import { AccessRestricted } from '../components/common/AccessRestricted';
import { internalHomePathForRoles, internalPathForTab, internalTabFromPath, retiredInternalPageRedirect } from './shellRoutes';

const CommercialFulfillmentWorkspace = lazy(() => import('../components/fulfillment/CommercialFulfillmentWorkspace').then((m) => ({ default: m.CommercialFulfillmentWorkspace })));
const InternalDashboard = lazy(() => import('../components/internal/InternalDashboard').then((m) => ({ default: m.InternalDashboard })));
const TechnicalOffice = lazy(() => import('../components/internal/TechnicalOffice').then((m) => ({ default: m.TechnicalOffice })));
const TechnicalOfficeRequestDetailS3 = lazy(() => import('../components/technical-office/TechnicalOfficeRequestDetailS3').then((m) => ({ default: m.TechnicalOfficeRequestDetailS3 })));
const VipCustomCablesRoute = lazy(() => import('../components/technical-office/vip-cables/VipCustomCablesRoute').then((m) => ({ default: m.VipCustomCablesRoute })));
const TechnicalOfficeQuotationPage = lazy(() => import('../components/quotation-flow/TechnicalOfficeQuotationPage').then((m) => ({ default: m.TechnicalOfficeQuotationPage })));
const CostingHub = lazy(() => import('../components/internal/CostingHub').then((m) => ({ default: m.CostingHub })));
const SalesQuotations = lazy(() => import('../components/internal/SalesQuotations').then((m) => ({ default: m.SalesQuotations })));
const AdministrationHub = lazy(() => import('../components/internal/AdministrationHub').then((m) => ({ default: m.AdministrationHub })));
const MasterDataHub = lazy(() => import('../components/internal/MasterDataHub').then((m) => ({ default: m.MasterDataHub })));
const CrmModule = lazy(() => import('../components/crm/module/CrmModule').then((m) => ({ default: m.CrmModule })));
const CustomerServiceDesk = lazy(() => import('../components/internal/CustomerServiceDesk').then((m) => ({ default: m.CustomerServiceDesk })));
const LogisticsWorkspace = lazy(() => import('../components/internal/LogisticsWorkspace').then((m) => ({ default: m.LogisticsWorkspace })));
const OrderReleasePage = lazy(() => import('../components/internal/OrderReleasePage').then((m) => ({ default: m.OrderReleasePage })));
const AuditTrailPage = lazy(() => import('../components/internal/AuditTrailPage'));
const SalesDashboardPage = lazy(() => import('../components/dashboard/SalesDashboardPage').then((m) => ({ default: m.SalesDashboardPage })));
const DepartmentBoxPage = lazy(() => import('../components/internal/DepartmentBoxPage').then((m) => ({ default: m.DepartmentBoxPage })));

/**
 * The internal pages, one per tab of the address (the shell around them is in App.tsx). Every role has its
 * own menu (internalNavPolicy): a page outside it redirects to the role's own home, and a retired page's
 * old link goes to where its content lives now.
 */
export function InternalPortalPages({
  onAddNotification,
}: {
  onAddNotification: (notif: SystemNotification) => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { hasPermission, currentUser } = useAuth();
  const internalTab = internalTabFromPath(location.pathname) ?? 'overview';

  const goInternalTab = (tab: InternalPortalTab) => {
    navigate(internalPathForTab(tab));
  };

  // Every role has its own menu (internalNavPolicy): a page outside it redirects to the role's own home,
  // and a retired page's old link goes to where its content lives now.
  const s3Match = useMatch('/internal/technical-office/requests/:id');
  const toQuotationMatch = useMatch('/internal/technical-office/quotations/:id');
  const vipCablesMatch = useMatch(`${VIP_CABLES_PATH}/*`);
  const workspaceRoles = [...(currentUser?.roles || []), currentUser?.role || ''];
  const homePath = internalHomePathForRoles(workspaceRoles);
  const retiredTarget = retiredInternalPageRedirect(internalTab, location.search, homePath);
  if (retiredTarget) return <Navigate to={retiredTarget} replace />;
  if (!isInternalTabAllowed(internalTab, workspaceRoles) && isFocusedWorkspaceUser(workspaceRoles)) {
    return <Navigate to={homePath} replace />;
  }

  return (
    <>
      {(internalTab === 'overview') &&
        (hasPermission('overview') ? (
          <InternalDashboard onNavigateTab={goInternalTab} />
        ) : (
          <AccessRestricted moduleName="Internal Overview Dashboard" />
        ))}

      {internalTab === 'sales_dashboard' && <SalesDashboardPage />}

      {internalTab === 'technical_office' &&
        (hasPermission('technicalOffice') ? (
          s3Match?.params?.id ? (
            <TechnicalOfficeRequestDetailS3 requestId={s3Match.params.id} />
          ) : toQuotationMatch?.params?.id ? (
            <TechnicalOfficeQuotationPage inquiryId={toQuotationMatch.params.id} />
          ) : vipCablesMatch ? (
            // VIP Custom Cables (item 20): the list, and one inquiry's build page (an inquiry id or request:<id>).
            <Routes>
              <Route path={VIP_CABLES_PATH} element={<VipCustomCablesRoute />} />
              <Route path={`${VIP_CABLES_PATH}/:groupKey`} element={<VipCustomCablesRoute />} />
            </Routes>
          ) : (
            <TechnicalOffice />
          )
        ) : (
          <AccessRestricted moduleName="Technical Office & Cable Specs" />
        ))}

      {/* The internal Cable Parameters (cable builder) page is retired: its old links open the inquiries page.
          The customer "Build via Parameters" flow is separate and unchanged. */}
      {internalTab === 'cable_configurator' && <Navigate to={internalPathForTab('sales_quotations')} replace />}

      {internalTab === 'costing_pricing' &&
        (hasPermission('costingPricing') ? (
          <CostingHub />
        ) : (
          <AccessRestricted moduleName="Costing Configuration" />
        ))}

      {internalTab === 'shipments_logistics' &&
        (hasPermission('ordersProduction') ? (
          <LogisticsWorkspace />
        ) : (
          <AccessRestricted moduleName="Logistics & Dispatch" />
        ))}

      {internalTab === 'sales_quotations' &&
        (hasPermission('salesQuotations') ? (
          <SalesQuotations onAddNotification={onAddNotification} />
        ) : (
          <AccessRestricted moduleName="Sales & CRM Quotations" />
        ))}

      {internalTab === 'sales_orders' &&
        (hasPermission('salesQuotations') ? (
          <CommercialFulfillmentWorkspace />
        ) : (
          <AccessRestricted moduleName="Sales Orders Management" />
        ))}

      {internalTab === 'user_management' &&
        (hasPermission('userManagement') ? (
          <AdministrationHub />
        ) : (
          <AccessRestricted moduleName="User Security & RBAC Administration" />
        ))}

      {internalTab === 'master_data' &&
        (hasPermission('masterData') ? (
          <MasterDataHub />
        ) : (
          <AccessRestricted moduleName="Master Data Excel Import" />
        ))}

      {internalTab === 'crm' &&
        (hasPermission('salesQuotations') ? (
          <CrmModule onOpenInquiry={(id) => navigate(internalPathForTab('sales_quotations'), { state: { inquiryId: id } })} />
        ) : (
          <AccessRestricted moduleName="CRM" />
        ))}

      {internalTab === 'procurement_box' && <DepartmentBoxPage department="procurement" />}
      {internalTab === 'planning_box' && <DepartmentBoxPage department="planning" />}

      {internalTab === 'order_release' &&
        (hasPermission('salesQuotations') || hasPermission('financeCollections') || hasPermission('ordersProduction') ? (
          <OrderReleasePage />
        ) : (
          <AccessRestricted moduleName="Order Release" />
        ))}

      {internalTab === 'audit_trail' &&
        (hasPermission('userManagement') || hasPermission('salesQuotations') || hasPermission('financeCollections') || hasPermission('reportsAnalytics') || hasPermission('costingPricing') ? (
          <AuditTrailPage />
        ) : (
          <AccessRestricted moduleName="Audit Trail" />
        ))}

      {internalTab === 'customer_service' &&
        (hasPermission('salesQuotations') ? (
          <CustomerServiceDesk />
        ) : (
          <AccessRestricted moduleName="Customer Service Desk" />
        ))}
    </>
  );
}
