/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { lastCustomerListPath } from './components/customer/customerListMemory';
import { customerTabFromFilter } from './components/common/salesOrdersViewModel';
import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { PlatformMode, CustomerPortalTab, InternalPortalTab, SystemNotification, SalesOrderStatus } from './types';
import { AuthProvider, useAuth } from './context/AuthContext';
import { isInternalNavItemHidden } from './domain/technicalOfficeHiddenModules';
import { focusedHomeTab, isInternalTabAllowed } from './domain/internalNavPolicy';
import { resolveNotificationTarget } from './domain/notificationNavigation';
import { LoginModal } from './components/auth/LoginModal';
import LoginPage from './auth/LoginPage';
import { RequireAuth } from './auth/RequireAuth';
import { LOGIN_PATHS, UNIFIED_LOGIN_PATH, platformModeForUser } from './auth/loginRoutes';
import {
  customerPathForTab,
  customerTabFromPath,
  customerInquiryIdFromPath,
  customerInquiryDetailPath,
  firstAuthorizedInternalTab,
  INTERNAL_TAB_PERMISSION,
  internalPathForTab,
  internalTabFromPath,
  isProfilePath,
  resolveAuthenticatedShellKind,
  resolveShellNavigation,
} from './app/shellRoutes';
import { V2Shell } from './components/v2/V2Shell';
import { V2CustomerProductShell } from './components/v2/V2CustomerProductShell';
import { V2InternalProductShell } from './components/v2/V2InternalProductShell';
import { Navbar } from './components/layout/Navbar';
import { Sidebar } from './components/layout/Sidebar';
import { BackButton } from './components/layout/BackButton';
import { CustomerTourHost } from './components/customer/tour/CustomerTourHost';
import { Footer } from './components/layout/Footer';
import { RouteFallback } from './components/common/RouteFallback';
import { AccessRestricted } from './components/common/AccessRestricted';
import { MobileBottomNav } from './components/ui/MobileBottomNav';
import { LayoutDashboard, Calculator, Menu as MenuIcon } from 'lucide-react';

const CustomerDashboard = lazy(() => import('./components/customer/CustomerDashboard').then((m) => ({ default: m.CustomerDashboard })));
const CustomerInquiryDetail = lazy(() => import('./components/customer/CustomerInquiryDetail').then((m) => ({ default: m.CustomerInquiryDetail })));
const CableConfiguratorHub = lazy(() => import('./components/cable-configurator/CableConfiguratorHub').then((m) => ({ default: m.CableConfiguratorHub })));
const PriceEstimation = lazy(() => import('./components/customer/PriceEstimation').then((m) => ({ default: m.PriceEstimation })));
const TdsDocumentLibrary = lazy(() => import('./components/customer/TdsDocumentLibrary').then((m) => ({ default: m.TdsDocumentLibrary })));
const SupportCenter = lazy(() => import('./components/customer/SupportCenter').then((m) => ({ default: m.SupportCenter })));
const CustomerCableRequestsPage = lazy(() => import('./components/customer/CustomerCableRequestsPage').then((m) => ({ default: m.CustomerCableRequestsPage })));
const BuildViaParametersPage = lazy(() => import('./components/customer/BuildViaParametersPage'));
const CableStudioPage = lazy(() => import('./components/customer/CableStudioPage'));
const CustomerProductsPage = lazy(() => import('./components/customer/CustomerProductsPage').then((m) => ({ default: m.CustomerProductsPage })));
const CustomerOrdersPage = lazy(() => import('./components/customer/CustomerOrdersPage').then((m) => ({ default: m.CustomerOrdersPage })));
const CommercialFulfillmentWorkspace = lazy(() => import('./components/fulfillment/CommercialFulfillmentWorkspace').then((m) => ({ default: m.CommercialFulfillmentWorkspace })));

const InternalDashboard = lazy(() => import('./components/internal/InternalDashboard').then((m) => ({ default: m.InternalDashboard })));
const TechnicalOffice = lazy(() => import('./components/internal/TechnicalOffice').then((m) => ({ default: m.TechnicalOffice })));
const TechnicalOfficeRequestDetailS3 = lazy(() => import('./components/technical-office/TechnicalOfficeRequestDetailS3').then((m) => ({ default: m.TechnicalOfficeRequestDetailS3 })));
const CostingHub = lazy(() => import('./components/internal/CostingHub').then((m) => ({ default: m.CostingHub })));
const ProductionMonitoring = lazy(() => import('./components/internal/ProductionMonitoring').then((m) => ({ default: m.ProductionMonitoring })));
const SalesQuotations = lazy(() => import('./components/internal/SalesQuotations').then((m) => ({ default: m.SalesQuotations })));
const FinanceCollections = lazy(() => import('./components/internal/FinanceCollections').then((m) => ({ default: m.FinanceCollections })));
const AdministrationHub = lazy(() => import('./components/internal/AdministrationHub').then((m) => ({ default: m.AdministrationHub })));
const MasterDataHub = lazy(() => import('./components/internal/MasterDataHub').then((m) => ({ default: m.MasterDataHub })));
const ReportsAnalytics = lazy(() => import('./components/internal/ReportsAnalytics').then((m) => ({ default: m.ReportsAnalytics })));
const CrmModule = lazy(() => import('./components/crm/module/CrmModule').then((m) => ({ default: m.CrmModule })));
const CustomerServiceDesk = lazy(() => import('./components/internal/CustomerServiceDesk').then((m) => ({ default: m.CustomerServiceDesk })));
const LogisticsWorkspace = lazy(() => import('./components/internal/LogisticsWorkspace').then((m) => ({ default: m.LogisticsWorkspace })));
const OrderReleaseWorkspace = lazy(() => import('./components/fulfillment/OrderReleaseWorkspace'));
const AuditTrailPage = lazy(() => import('./components/internal/AuditTrailPage'));
const DepartmentWorkspaces = lazy(() => import('./components/internal/DepartmentWorkspaces').then((m) => ({ default: m.DepartmentWorkspaces })));

import { AiAssistantWidget } from './components/ai/AiAssistantWidget';
import { ENABLE_AI_QUOTATION_ASSISTANT } from './config/featureFlags';
const UserProfilePage = lazy(() => import('./components/profile/UserProfilePage').then((m) => ({ default: m.UserProfilePage })));
import { ErrorBoundary } from './components/common/ErrorBoundary';
import { resolveCustomerBranding, type CustomerBranding } from './app/customerBranding';

type CustomerNavState = {
  inquiryId?: string;
  status?: string;
  orderStatus?: SalesOrderStatus;
  q?: string;
};

function CustomerPortalPages({
  selectedCableCode,
  onAddNotification,
  notifications,
}: {
  selectedCableCode: string;
  onAddNotification: (notif: SystemNotification) => void;
  notifications?: SystemNotification[];
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const customerTab = customerTabFromPath(location.pathname) ?? 'dashboard';
  const inquiryDetailId = customerInquiryIdFromPath(location.pathname);
  const [pendingInquiryId, setPendingInquiryId] = useState<string | undefined>();
  const [pendingInquiryStatus, setPendingInquiryStatus] = useState<string | undefined>();
  const [pendingOrderStatus, setPendingOrderStatus] = useState<SalesOrderStatus | undefined>();
  const [pendingSearch, setPendingSearch] = useState<string | undefined>();

  useEffect(() => {
    const state = (location.state || {}) as CustomerNavState;
    if (state.inquiryId) setPendingInquiryId(state.inquiryId);
    const isQuotationsRoute = location.pathname === '/customer/quotations';
    setPendingInquiryStatus(
      isQuotationsRoute ? 'QUOTED' : typeof state.status === 'string' ? state.status : ''
    );
    setPendingOrderStatus(state.orderStatus);
    setPendingSearch(typeof state.q === 'string' ? state.q : undefined);
  }, [location.key, location.state, location.pathname]);

  const goCustomerTab = (tab: CustomerPortalTab, options?: CustomerNavState) => {
    if (options?.status === 'QUOTED') {
      navigate('/customer/quotations', { state: options });
    } else {
      navigate(customerPathForTab(tab), { state: options });
    }
  };

  return (
    <>
      {inquiryDetailId ? (
        <ErrorBoundary fallbackTitle="Inquiry Workspace Notice">
          <CustomerInquiryDetail
            inquiryId={inquiryDetailId}
            onBack={() => navigate(lastCustomerListPath() || customerPathForTab('price_estimation'), { state: { restoreList: true } })}
          />
        </ErrorBoundary>
      ) : (
        <>
      {customerTab === 'dashboard' && (
        <CustomerDashboard
          onNavigateTab={goCustomerTab}
          selectedCableCode={selectedCableCode}
          notifications={notifications}
        />
      )}
      {customerTab === 'products' && <CustomerProductsPage />}
      {customerTab === 'build_cable' && <BuildViaParametersPage />}
      {customerTab === 'cable_studio' && <CableStudioPage />}
      {customerTab === 'price_estimation' && (
        <PriceEstimation
          onNavigateTab={goCustomerTab}
          selectedCableCode={selectedCableCode}
          onAddNotification={onAddNotification}
          initialInquiryId={pendingInquiryId}
          initialStatus={pendingInquiryStatus}
          initialSearch={pendingSearch}
          onInitialInquiryConsumed={() => setPendingInquiryId(undefined)}
          onInitialStatusConsumed={() => setPendingInquiryStatus(undefined)}
          onInitialSearchConsumed={() => setPendingSearch(undefined)}
        />
      )}
      {customerTab === 'cable_requests' && <CustomerCableRequestsPage />}
      {customerTab === 'sales_orders' && (
        <CustomerOrdersPage initialFilter={customerTabFromFilter(pendingOrderStatus || 'All')} />
      )}
      {customerTab === 'tds_library' && <TdsDocumentLibrary />}
      {customerTab === 'support' && <SupportCenter />}
        </>
      )}
    </>
  );
}

function InternalPortalPages({
  onAddNotification,
  onSetGeneratedCableCode,
}: {
  onAddNotification: (notif: SystemNotification) => void;
  onSetGeneratedCableCode: (code: string) => void;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const { hasPermission, currentUser } = useAuth();
  const internalTab = internalTabFromPath(location.pathname) ?? 'overview';

  const goInternalTab = (tab: InternalPortalTab) => {
    navigate(internalPathForTab(tab));
  };

  // Focused workspaces (Technical Office, Costing): a blocked module redirects to the role's home.
  const s3Match = useMatch('/internal/technical-office/requests/:id');
  const workspaceRoles = [...(currentUser?.roles || []), currentUser?.role || ''];
  if (!isInternalTabAllowed(internalTab, workspaceRoles)) {
    const home = focusedHomeTab(workspaceRoles);
    if (home) return <Navigate to={internalPathForTab(home)} replace />;
  }

  return (
    <>
      {(internalTab === 'overview') &&
        (hasPermission('overview') ? (
          <InternalDashboard onNavigateTab={goInternalTab} />
        ) : (
          <AccessRestricted moduleName="Internal Overview Dashboard" />
        ))}

      {internalTab === 'technical_office' &&
        (hasPermission('technicalOffice') ? (
          s3Match?.params?.id ? (
            <TechnicalOfficeRequestDetailS3 requestId={s3Match.params.id} />
          ) : (
            <TechnicalOffice />
          )
        ) : (
          <AccessRestricted moduleName="Technical Office & Cable Specs" />
        ))}

      {internalTab === 'cable_configurator' && isInternalNavItemHidden('cable_configurator', [...(currentUser?.roles || []), currentUser?.role || '']) && (
        <AccessRestricted moduleName="Cable Parameters" />
      )}

      {internalTab === 'cable_configurator' && !isInternalNavItemHidden('cable_configurator', [...(currentUser?.roles || []), currentUser?.role || '']) && (
        <CableConfiguratorHub
          onNavigateTab={(tab) => {
            if (tab === 'price_estimation') {
              goInternalTab('sales_quotations');
            }
          }}
          onSetGeneratedCableCode={onSetGeneratedCableCode}
        />
      )}

      {internalTab === 'costing_pricing' &&
        (hasPermission('costingPricing') ? (
          <CostingHub />
        ) : (
          <AccessRestricted moduleName="Costing Configuration" />
        ))}

      {internalTab === 'orders_production' &&
        (hasPermission('ordersProduction') ? (
          <ProductionMonitoring />
        ) : (
          <AccessRestricted moduleName="Production & Orders Monitoring" />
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

      {internalTab === 'finance_collections' &&
        (hasPermission('financeCollections') ? (
          <FinanceCollections />
        ) : (
          <AccessRestricted moduleName="Finance & Collections Ledger" />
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

      {internalTab === 'reports_analytics' &&
        (hasPermission('reportsAnalytics') ? (
          <ReportsAnalytics />
        ) : (
          <AccessRestricted moduleName="Reports & Power BI Analytics" />
        ))}

      {internalTab === 'crm' &&
        (hasPermission('salesQuotations') ? (
          <CrmModule onOpenInquiry={(id) => navigate(internalPathForTab('sales_quotations'), { state: { inquiryId: id } })} />
        ) : (
          <AccessRestricted moduleName="CRM" />
        ))}

      {internalTab === 'departments' && <DepartmentWorkspaces />}

      {internalTab === 'order_release' &&
        (hasPermission('salesQuotations') || hasPermission('financeCollections') || hasPermission('ordersProduction') ? (
          <OrderReleaseWorkspace />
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

/**
 * Presentation-only mobile bottom nav for the customer portal. It reuses the
 * design-system `MobileBottomNav` primitive and routes to the SAME customer
 * destinations already exposed in the sidebar; the trailing "Menu" item opens
 * the existing off-canvas sidebar so every remaining destination stays reachable
 * on small screens (nothing is hidden by width). No routes/permissions change.
 */
function CustomerBottomNav({
  activeTab,
  onOpenMenu,
}: {
  activeTab: CustomerPortalTab;
  onOpenMenu: () => void;
}) {
  const navigate = useNavigate();
  const go = (tab: CustomerPortalTab, state?: { status?: string }) =>
    navigate(customerPathForTab(tab), { state: state || {} });
  const items = [
    { id: 'dashboard', label: 'Home', icon: LayoutDashboard, onClick: () => go('dashboard') },
    { id: 'price_estimation', label: 'Inquiry / Quotation', icon: Calculator, onClick: () => go('price_estimation') },
    { id: 'menu', label: 'More', icon: MenuIcon, onClick: onOpenMenu },
  ];
  const activeId = activeTab === 'dashboard' || activeTab === 'price_estimation' ? activeTab : 'menu';
  return <MobileBottomNav items={items} activeId={activeId} />;
}

function AuthenticatedShell() {
  const { currentUser, hasPermission, jwtToken } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [darkMode, setDarkMode] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [notifications, setNotifications] = useState<SystemNotification[]>([]);
  const [customerBranding, setCustomerBranding] = useState<CustomerBranding | null>(null);
  const [selectedCableCode, setSelectedCableCode] = useState(
    'MV-33KV-CU-3C-240-XLPE-PVC-SWA-PVC'
  );

  const shellMode: PlatformMode = platformModeForUser(currentUser!);
  const onProfile = isProfilePath(location.pathname);
  const customerTab = customerTabFromPath(location.pathname) ?? 'dashboard';
  const internalTab = internalTabFromPath(location.pathname) ?? 'overview';

  useEffect(() => {
    if (!jwtToken || currentUser?.userType !== 'customer') {
      setCustomerBranding(null);
      return;
    }
    let cancelled = false;
    void fetch('/api/customer/profile', { headers: { Authorization: `Bearer ${jwtToken}` } })
      .then((response) => (response.ok ? response.json() : null))
      .then((body) => {
        if (!cancelled) setCustomerBranding(resolveCustomerBranding(body?.profile));
      })
      .catch(() => {
        if (!cancelled) setCustomerBranding(resolveCustomerBranding(null));
      });
    return () => { cancelled = true; };
  }, [currentUser?.userType, jwtToken]);

  useEffect(() => {
    if (!currentUser || currentUser.userType !== 'internal') return;
    if (isProfilePath(location.pathname)) return;
    const targetPerm = INTERNAL_TAB_PERMISSION[internalTab];
    if (targetPerm && !hasPermission(targetPerm)) {
      navigate(internalPathForTab(firstAuthorizedInternalTab(hasPermission)), { replace: true });
    }
    // hasPermission is stable for a given user; omit it to avoid re-running every render.
  }, [currentUser, internalTab, navigate, location.pathname]);

  useEffect(() => {
    const onToggle = () => setIsMobileSidebarOpen((open) => !open);
    window.addEventListener('energya-toggle-mobile-sidebar', onToggle);
    return () => window.removeEventListener('energya-toggle-mobile-sidebar', onToggle);
  }, []);

  useEffect(() => {
    if (!jwtToken) return;
    let cancelled = false;

    const loadNotifications = () => {
      void fetch('/api/notifications', { headers: { Authorization: `Bearer ${jwtToken}` } })
        .then((r) => r.json())
        .then((body) => {
          if (cancelled || !Array.isArray(body.notifications)) return;
          setNotifications((prev) => {
            const server = (body.notifications as Array<{
              id: string;
              title: string;
              message: string;
              timestamp: string;
              read: boolean;
              type?: string;
              refNo?: string;
              entityType?: string | null;
              entityId?: string | null;
              link?: string | null;
              eventCode?: string | null;
            }>).map((n) => ({
              id: n.id,
              title: n.title,
              message: n.message,
              timestamp: n.timestamp,
              read: n.read,
              type: (n.type as SystemNotification['type']) || 'system',
              refNo: n.refNo,
              entityType: n.entityType,
              entityId: n.entityId,
              link: n.link,
              eventCode: n.eventCode,
            }));
            const localOnly = prev.filter((p) => !server.some((s) => s.id === p.id));
            return [...server, ...localOnly];
          });
        })
        .catch(() => undefined);
    };

    loadNotifications();
    const interval = setInterval(loadNotifications, 10000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [jwtToken]);

  const handleAddNotification = (notif: SystemNotification) => {
    setNotifications((prev) => [notif, ...prev]);
  };

  const handleMarkAllNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
    if (!jwtToken) return;
    void fetch('/api/notifications/read-all', {
      method: 'POST',
      headers: { Authorization: `Bearer ${jwtToken}`, 'Content-Type': 'application/json' },
    }).catch(() => undefined);
  };

  const handleNotificationOpen = (notification: SystemNotification) => {
    if (jwtToken) {
      void fetch(`/api/notifications/${encodeURIComponent(notification.id)}/read`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${jwtToken}`, 'Content-Type': 'application/json' },
      }).catch(() => undefined);
    }
    setNotifications((prev) => prev.map((n) => (n.id === notification.id ? { ...n, read: true } : n)));
    const target = resolveNotificationTarget(notification, shellMode === 'customer' ? 'customer' : 'internal');
    switch (target.kind) {
      case 'path':
        navigate(target.path, target.inquiryId ? { state: { inquiryId: target.inquiryId } } : undefined);
        return;
      case 'customer_inquiry':
        navigate(customerInquiryDetailPath(target.inquiryId));
        return;
      case 'internal_inquiry':
        navigate(internalPathForTab('sales_quotations'), { state: { inquiryId: target.inquiryId } });
        return;
      default:
        return;
    }
  };

  const costingWorkspace = shellMode !== 'customer' && internalTab === 'costing_pricing' && !onProfile;
  // rc6: the Costing workspace shows the same top bar (and Notification Center) as every other module.
  const navbar = (
    <Navbar
      platformMode={shellMode}
      darkMode={darkMode}
      setDarkMode={setDarkMode}
      onToggleMobileSidebar={() => setIsMobileSidebarOpen(!isMobileSidebarOpen)}
      notifications={notifications}
      onMarkAllNotificationsRead={handleMarkAllNotificationsRead}
      onNotificationOpen={handleNotificationOpen}
      customerBranding={customerBranding}
    />
  );
  const sidebar = (
    <Sidebar
      platformMode={shellMode}
      activeCustomerTab={customerTab}
      activeInternalTab={internalTab}
      isOpenMobile={isMobileSidebarOpen}
      setIsOpenMobile={setIsMobileSidebarOpen}
    />
  );
  const main = (
    <main
      className={`flex-1 min-w-0 ${
        shellMode === 'customer'
          ? 'p-4 sm:p-6 lg:px-7 lg:py-6 space-y-6 bg-brand-surface pb-20 md:pb-6 overflow-x-hidden'
          : internalTab === 'costing_pricing' && !onProfile
            ? 'p-0 bg-brand-surface'
            : 'p-4 sm:p-5 lg:px-7 lg:py-6 space-y-5 bg-brand-surface'
      }`}
    >
      <div className={costingWorkspace ? '' : 'w-full mx-auto max-w-[1680px]'}>
        <BackButton
          platformMode={shellMode}
          className={costingWorkspace && !onProfile ? 'px-4 pt-3 sm:px-5 lg:px-7' : 'mb-3'}
        />
        <Suspense fallback={<RouteFallback />}>
        {onProfile ? (
          <UserProfilePage />
        ) : shellMode === 'customer' ? (
          <CustomerPortalPages
            selectedCableCode={selectedCableCode}
            onAddNotification={handleAddNotification}
            notifications={notifications}
          />
        ) : (
          <InternalPortalPages
            onAddNotification={handleAddNotification}
            onSetGeneratedCableCode={setSelectedCableCode}
          />
        )}
        </Suspense>
      </div>
    </main>
  );

  return (
    <div
      style={shellMode === 'customer' && customerBranding ? ({ '--customer-brand-primary': customerBranding.primary, '--customer-brand-secondary': customerBranding.secondary } as React.CSSProperties) : undefined}
      className={`min-h-screen ${
        shellMode === 'customer'
          ? 'customer-portal bg-brand-surface text-brand-800'
          : 'bg-brand-surface text-black'
      } flex flex-row font-sans transition-colors duration-200 selection:bg-blue-500 selection:text-white`}
    >
      {shellMode === 'customer' ? (
        <>
          {sidebar}
          <div className="flex-1 flex flex-col min-w-0">
            {navbar}
            {main}
            <CustomerTourHost />
            {ENABLE_AI_QUOTATION_ASSISTANT && <AiAssistantWidget onSetCableCode={setSelectedCableCode} />}
            <CustomerBottomNav
              activeTab={customerTab}
              onOpenMenu={() => setIsMobileSidebarOpen(true)}
            />
            <Footer platformMode={shellMode} />
          </div>
        </>
      ) : (
        <>
          {sidebar}
          <div className="flex-1 flex flex-col min-w-0">
            {navbar}
            {main}
            {!costingWorkspace && <Footer platformMode={shellMode} />}
          </div>
          {ENABLE_AI_QUOTATION_ASSISTANT && <AiAssistantWidget onSetCableCode={setSelectedCableCode} />}
        </>
      )}
    </div>
  );
}

function PublicLoginRoute() {
  const { currentUser, isSessionReady } = useAuth();
  const location = useLocation();

  if (!isSessionReady) {
    return (
      <div className="min-h-screen bg-white text-slate-800 font-sans flex items-center justify-center">
        <p className="text-sm text-slate-500">Restoring your session…</p>
      </div>
    );
  }

  if (currentUser) {
    const decision = resolveShellNavigation({
      isAuthenticated: true,
      user: currentUser,
      pathname: location.pathname,
    });
    if (decision.action === 'redirect') {
      return <Navigate to={decision.to} replace />;
    }
  }

  return <LoginPage />;
}

function AuthenticatedApp() {
  const { currentUser } = useAuth();
  const location = useLocation();

  const decision = resolveShellNavigation({
    isAuthenticated: Boolean(currentUser),
    user: currentUser,
    pathname: location.pathname,
  });

  if (decision.action === 'redirect') {
    return <Navigate to={decision.to} replace />;
  }

  const shellKind = resolveAuthenticatedShellKind(location.pathname);
  if (shellKind === 'v2_customer') {
    return <V2CustomerProductShell />;
  }
  if (shellKind === 'v2_internal') {
    return <V2InternalProductShell />;
  }
  if (shellKind === 'v2_platform') {
    return <V2Shell />;
  }

  return <AuthenticatedShell />;
}

function AppContent() {
  return (
    <>
      <Routes>
        <Route path={UNIFIED_LOGIN_PATH} element={<PublicLoginRoute />} />
        <Route path={LOGIN_PATHS.customer} element={<PublicLoginRoute />} />
        <Route path={LOGIN_PATHS.users} element={<PublicLoginRoute />} />
        <Route path={LOGIN_PATHS.admin} element={<PublicLoginRoute />} />
        <Route
          path="/*"
          element={
            <RequireAuth>
              <AuthenticatedApp />
            </RequireAuth>
          }
        />
      </Routes>
      {/* Overlay login (Navbar / AccessRestricted); standalone page login is LoginPage */}
      <LoginModal />
    </>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppContent />
      </AuthProvider>
    </BrowserRouter>
  );
}
