import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { PlatformMode, CustomerPortalTab, InternalPortalTab, ModulePermissions } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { isInternalNavItemHidden } from '../../domain/technicalOfficeHiddenModules';
import { isInternalTabAllowed, isV2PlatformAllowed, type InternalNavTab } from '../../domain/internalNavPolicy';
import { INTERNAL_NEW_INQUIRY_PATH, customerPathForTab, internalPathForTab, profilePathForUser } from '../../app/shellRoutes';
import { CUSTOMER_HOME_NAV_ITEMS } from '../../app/customerPortalNav';
import { isFocusedWorkspaceUser } from '../../domain/internalNavPolicy';
import { COSTING_NAV_GROUPS, COSTING_TAB_EVENT, CostingTabNavigation, CostingV3Page, costingNavKeyFor, isCostingV3Page, parseCostingTabEvent } from '../costing/v3/costingV3Nav';
import { BrandLogo } from '../BrandLogo';
import { ENABLE_AI_QUOTATION_ASSISTANT } from '../../config/featureFlags';
import {
  LayoutDashboard,
  Calculator,
  Box,
  CreditCard,
  Truck,
  Receipt,
  FileCheck,
  FileText,
  Headphones,
  BarChart3,
  Cpu,
  DollarSign,
  FileSpreadsheet,
  FilePlus2,
  Factory,
  Coins,
  FileUp,
  PieChart,
  Users,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  UserCheck,
  Bot,
  X,
  ShoppingCart,
  Sparkles,
  UserRound,
  LayoutGrid,
  Home,
  FolderOpen,
  Cable,
  LifeBuoy,
  Globe,
  PackageCheck,
  History,
} from 'lucide-react';

interface SidebarProps {
  platformMode: PlatformMode;
  activeCustomerTab: CustomerPortalTab;
  activeInternalTab: InternalPortalTab;
  isOpenMobile: boolean;
  setIsOpenMobile: (open: boolean) => void;
  onOpenAiModal?: () => void;
}

const SIDEBAR_COLLAPSED_STORAGE_PREFIX = 'energya.sidebar.collapsed.';

function readCollapsedState(platformMode: PlatformMode): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(`${SIDEBAR_COLLAPSED_STORAGE_PREFIX}${platformMode}`) === '1';
  } catch {
    return false;
  }
}

function writeCollapsedState(platformMode: PlatformMode, collapsed: boolean) {
  try {
    window.localStorage.setItem(`${SIDEBAR_COLLAPSED_STORAGE_PREFIX}${platformMode}`, collapsed ? '1' : '0');
  } catch {
    /* ignore quota / private mode */
  }
}

export const Sidebar: React.FC<SidebarProps> = ({
  platformMode,
  activeCustomerTab,
  activeInternalTab,
  isOpenMobile,
  setIsOpenMobile,
  onOpenAiModal,
}) => {
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => readCollapsedState(platformMode));
  const [costingPage, setCostingPage] = useState<CostingV3Page>('dashboard');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(COSTING_NAV_GROUPS.map((g) => [g.title, g.defaultOpen !== false]))
  );
  const { currentUser, hasPermission, jwtToken } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const costingNavy = platformMode === 'internal' && activeInternalTab === 'costing_pricing';

  const [salesOrdersCount, setSalesOrdersCount] = useState<number | null>(null);
  useEffect(() => {
    // Only roles that see the Sales Orders entry ask for its badge (no 403 noise for TO / Costing users).
    const roles = [...(currentUser?.roles || []), currentUser?.role || ''];
    if (platformMode !== 'internal' || !jwtToken || !hasPermission('salesQuotations') || isFocusedWorkspaceUser(roles)) return;
    let cancelled = false;
    fetch('/api/sales-orders', { headers: { Authorization: `Bearer ${jwtToken}` } })
      .then((r) => r.json() as Promise<{ salesOrders?: unknown[] }>)
      .then((data) => {
        if (!cancelled) setSalesOrdersCount(Array.isArray(data.salesOrders) ? data.salesOrders.length : null);
      })
      .catch(() => { if (!cancelled) setSalesOrdersCount(null); });
    return () => { cancelled = true; };
  }, [platformMode, jwtToken]);
  const customerChrome = platformMode === 'customer';
  const quotedNavActive =
    activeCustomerTab === 'price_estimation' &&
    Boolean((location.state as { status?: string } | null)?.status === 'QUOTED');

  const toggleCollapsed = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      writeCollapsedState(platformMode, next);
      return next;
    });
  };

  React.useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    if (isCostingV3Page(tab)) setCostingPage(tab);
    const onTab = (event: Event) => {
      const nav = parseCostingTabEvent((event as CustomEvent).detail);
      if (nav) setCostingPage(nav.page);
    };
    window.addEventListener(COSTING_TAB_EVENT, onTab as EventListener);
    return () => window.removeEventListener(COSTING_TAB_EVENT, onTab as EventListener);
  }, [activeInternalTab]);

  const customerNavIcons: Record<(typeof CUSTOMER_HOME_NAV_ITEMS)[number]['id'], React.ElementType> = {
    home: Home,
    products: LayoutGrid,
    my_inquiries: FolderOpen,
    cable_requests: Cable,
    quotations: FileCheck,
    orders: ShoppingCart,
    documents: FileText,
    support: LifeBuoy,
  };

  // Internal Portal Navigation Items mapped to permission claims.
  // `group` is presentation-only: it organizes the SAME items into labeled
  // sections. Destinations, permissionKeys, order, labels and badges are unchanged.
  const internalNavItems: {
    id: InternalPortalTab;
    label: string;
    icon: React.ElementType;
    permissionKey: keyof ModulePermissions;
    badge?: string;
    group: string;
    /** Shown when the user holds ANY of these permissions (instead of permissionKey). */
    anyOf?: (keyof ModulePermissions)[];
    /** Entries that open a page inside a module (the staff new-inquiry page) carry their own key and path. */
    key?: string;
    path?: string;
  }[] = [
    { id: 'overview', label: 'Internal Dashboard', icon: BarChart3, permissionKey: 'overview', group: 'Overview' },
    { id: 'departments', label: 'Department Workspaces', icon: LayoutGrid, permissionKey: 'overview', group: 'Overview' },
    { id: 'technical_office', label: 'Technical Office', icon: Cpu, permissionKey: 'technicalOffice', group: 'Engineering' },
    // Sales starts a quotation for a customer (New Quotation, Standard path); replaces the retired Cable Parameters entry.
    { id: 'sales_quotations', key: 'new_inquiry', path: INTERNAL_NEW_INQUIRY_PATH, label: 'New Quotation', icon: FilePlus2, permissionKey: 'salesQuotations', group: 'Commercial' },
    { id: 'costing_pricing', label: 'Costing Configuration', icon: DollarSign, permissionKey: 'costingPricing', group: 'Commercial' },
    { id: 'sales_quotations', label: 'Sales Quotations', icon: FileSpreadsheet, permissionKey: 'salesQuotations', group: 'Commercial' },
    { id: 'crm', label: 'CRM', icon: Users, permissionKey: 'salesQuotations', group: 'Commercial' },
    { id: 'customer_service', label: 'Customer Service Desk', icon: LifeBuoy, permissionKey: 'salesQuotations', group: 'Commercial' },
    { id: 'sales_orders', label: 'Sales Orders', icon: ShoppingCart, permissionKey: 'salesQuotations', badge: salesOrdersCount ? `${salesOrdersCount}` : undefined, group: 'Commercial' },
    { id: 'order_release', label: 'Order Release', icon: PackageCheck, permissionKey: 'overview', anyOf: ['salesQuotations', 'financeCollections', 'ordersProduction'], group: 'Operations' },
    { id: 'orders_production', label: 'Production Monitoring', icon: Factory, permissionKey: 'ordersProduction', group: 'Operations' },
    { id: 'shipments_logistics' as any, label: 'Logistics & Dispatch', icon: Truck, permissionKey: 'ordersProduction', group: 'Operations' },
    { id: 'finance_collections', label: 'Finance & Collections', icon: Coins, permissionKey: 'financeCollections', group: 'Finance' },
    { id: 'master_data', label: 'Master Data', icon: FileUp, permissionKey: 'masterData', group: 'Administration' },
    { id: 'reports_analytics', label: 'Power BI Analytics', icon: PieChart, permissionKey: 'reportsAnalytics', group: 'Administration' },
    { id: 'audit_trail', label: 'Audit Trail', icon: History, permissionKey: 'overview', anyOf: ['userManagement', 'salesQuotations', 'financeCollections', 'reportsAnalytics'], group: 'Administration' },
    { id: 'user_management', label: 'Administration', icon: Users, permissionKey: 'userManagement', group: 'Administration' },
  ];

  // Filter internal items based on user's authorized access claims (Overview always accessible)
  const sidebarRoleCodes = [...(currentUser?.roles || []), currentUser?.role || ''];
  const authorizedInternalNavItems = internalNavItems.filter(
    (item) =>
      !isInternalNavItemHidden(item.id, sidebarRoleCodes) &&
      isInternalTabAllowed(item.id as InternalNavTab, sidebarRoleCodes) &&
      (item.anyOf
        ? item.anyOf.some((k) => hasPermission(k))
        : item.permissionKey === 'overview' || hasPermission(item.permissionKey))
  );

  return (
    <>
      {/* Mobile Drawer Overlay Backdrop */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 bg-brand-900/60 z-40 lg:hidden"
          onClick={() => setIsOpenMobile(false)}
        />
      )}

      {/* Main Sidebar Wrapper */}
      <aside
        className={`fixed top-0 bottom-0 start-0 z-40 transition-all duration-300 ease-in-out flex flex-col lg:static lg:z-auto ${
          isOpenMobile ? 'translate-x-0 w-64 rtl:-translate-x-0' : '-translate-x-full rtl:translate-x-full lg:translate-x-0 lg:rtl:translate-x-0'
        } ${
          customerChrome
            ? `${isCollapsed ? 'lg:w-20' : 'lg:w-[14.5rem]'} bg-[#002f60] text-white lg:sticky lg:top-0 lg:h-screen lg:min-h-screen overflow-hidden`
            : `${isCollapsed ? 'lg:w-20' : 'lg:w-[14.5rem]'} bg-[#002f60] text-white lg:sticky lg:top-0 lg:h-screen lg:min-h-screen overflow-hidden`
        }`}
      >
        {customerChrome ? (
          <div className={`pt-5 pb-2 ${isCollapsed ? 'px-2' : 'px-3'}`}>
            <div className={`flex items-center pb-3 ${isCollapsed ? 'justify-center' : 'justify-between gap-2 px-2'}`}>
              {isCollapsed ? (
                <span className="text-[11px] font-semibold tracking-[0.18em] text-[#99b9da]">EQ</span>
              ) : (
                <span className="text-[11px] font-semibold tracking-[0.18em] text-[#99b9da]">CUSTOMER PORTAL</span>
              )}
              <button
                onClick={() => setIsOpenMobile(false)}
                className="lg:hidden p-1.5 rounded-none text-white/80 hover:text-white bg-white/10 shrink-0"
                title="Close navigation"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <button
              type="button"
              onClick={toggleCollapsed}
              title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!isCollapsed}
              className="hidden lg:flex items-center justify-center w-full py-1.5 text-xs font-semibold transition-colors text-[#99b9da] hover:text-white hover:bg-[#003d7c] border border-[#003d7c]"
            >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4 rtl:-scale-x-100" />
              ) : (
                <div className="flex items-center gap-2">
                  <ChevronLeft className="h-4 w-4 rtl:-scale-x-100" />
                  <span>Collapse</span>
                </div>
              )}
            </button>
          </div>
        ) : (
          <>
            <div className={`flex p-4 border-b border-white/10 lg:hidden ${isCollapsed ? 'justify-center' : ''}`}>
              <BrandLogo className={isCollapsed ? 'h-7' : 'h-9'} onDark />
            </div>
            <div className="flex items-center justify-between p-4 border-b border-white/10 lg:hidden">
              <span className="font-display font-extrabold text-sm text-white">
                Navigation Menu
              </span>
              <button
                onClick={() => setIsOpenMobile(false)}
                className="p-1.5 rounded-none text-white/80 hover:text-white bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </>
        )}

        {platformMode !== 'customer' && (
        <div className={`pt-5 pb-3 ${isCollapsed ? 'px-2 text-center' : 'px-[22px]'}`}>
          {!costingNavy && (
            <span className="block text-[11px] font-semibold tracking-[0.18em] text-[#99b9da]">
              {isCollapsed ? 'EQ' : 'INTERNAL WORKSPACE'}
            </span>
          )}
          {costingNavy ? (
            <div className={`flex items-center ${isCollapsed ? 'justify-center' : 'gap-2.5'}`}>
              <div className="w-8 h-8 rounded-none bg-accent-500 flex items-center justify-center shrink-0 shadow-sm">
                <DollarSign className="h-4 w-4 text-white" strokeWidth={2.5} />
              </div>
              {!isCollapsed && (
                <p className="font-display text-[13px] font-extrabold text-white leading-tight tracking-wide uppercase">
                  Production Costing
                </p>
              )}
            </div>
          ) : !isCollapsed ? (
            <div className="hidden">
              <div
                className={`w-8 h-8 rounded-none flex items-center justify-center text-xs font-black shadow-sm shrink-0 ${
                  platformMode === 'customer'
                    ? 'bg-white/15 text-white'
                    : 'bg-accent-600 text-white'
                }`}
              >
                {currentUser?.fullName ? currentUser.fullName.charAt(0) : 'E'}
              </div>
              <div className="min-w-0 flex-1">
                <p className="font-extrabold text-sm truncate text-white">
                  {currentUser?.fullName || (platformMode === 'customer' ? 'Customer' : 'Energya User')}
                </p>
                <div className="flex items-center gap-1 text-[10px] font-medium truncate text-white/70">
                  <ShieldCheck className="h-3 w-3 text-emerald-500 shrink-0" />
                  <span className="truncate">
                    {currentUser?.role || 'Guest'}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="hidden">
              <div
                className={`w-8 h-8 rounded-none flex items-center justify-center text-xs font-black shadow-sm ${
                  'bg-accent-500 text-white'
                }`}
                title={currentUser?.fullName || 'User'}
              >
                {currentUser?.fullName ? currentUser.fullName.charAt(0) : 'E'}
              </div>
            </div>
          )}
        </div>
        )}

        {/* Sidebar Nav Links Body */}
        <div className="flex-1 overflow-y-auto py-2 space-y-0.5 no-scrollbar">
          {false && !isCollapsed && platformMode !== 'customer' && !costingNavy && (
            <div className="px-2 py-1 flex items-center justify-between text-[11px] font-extrabold uppercase text-white/40">
              <span>Authorized Modules</span>
              <span className="text-[10px] bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded-none font-mono font-bold">
                {`${authorizedInternalNavItems.length} Allowed`}
              </span>
            </div>
          )}

          {/* CUSTOMER PORTAL ITEMS */}
          {customerChrome &&
            CUSTOMER_HOME_NAV_ITEMS.map((item) => {
              const Icon = customerNavIcons[item.id];
              const isQuotedItem = item.id === 'quotations';
              const isInquiryList = item.id === 'my_inquiries';
              const path = isQuotedItem ? '/customer/quotations' : customerPathForTab(item.tab);
              const active =
                !item.suppressActive &&
                (isQuotedItem
                  ? location.pathname === '/customer/quotations' || quotedNavActive
                  : isInquiryList
                    ? // Inquiry / Quotation is one page: active on both of its tabs.
                      activeCustomerTab === 'price_estimation' || location.pathname === '/customer/quotations'
                    : activeCustomerTab === item.tab);
              const go = () => {
                navigate(path, { state: item.navState || {} });
                setIsOpenMobile(false);
              };
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={go}
                  title={item.label}
                  aria-label={item.label}
                  aria-current={active ? 'page' : undefined}
                  data-tour={
                    item.id === 'products'
                      ? 'nav-products'
                      : item.id === 'my_inquiries'
                        ? 'nav-inquiries'
                        : item.id === 'orders'
                          ? 'nav-sales-orders'
                          : undefined
                  }
                  className={`group w-full flex items-center ${
                    isCollapsed ? 'justify-center px-2' : 'gap-3 px-[22px]'
                  } py-2 text-[14px] transition-colors ${
                    active
                      ? 'bg-[#0050a2] text-white font-semibold'
                      : 'text-white hover:bg-[#003d7c]'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${active ? 'text-white' : 'text-[#99b9da] group-hover:text-white'}`} />
                  {!isCollapsed && <span className="truncate">{item.label}</span>}
                </button>
              );
            })}

          {platformMode === 'internal' && costingNavy && (
            <>
              {COSTING_NAV_GROUPS.map((group, gi) => {
                const expanded = expandedGroups[group.title] !== false;
                return (
                  <div key={group.title || `g-${gi}`} className={gi > 0 ? 'mt-1' : ''}>
                    {!isCollapsed && group.title && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroups((prev) => ({ ...prev, [group.title]: !expanded }))
                        }
                        className="w-full px-3 pt-2.5 pb-1 flex items-center justify-between text-[10px] uppercase tracking-wider text-white/50 font-bold hover:text-white/70"
                      >
                        <span>{group.title}</span>
                        {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                    )}
                    {(expanded || isCollapsed) &&
                      group.items.map((item) => {
                        const Icon = item.icon;
                        const active = costingNavKeyFor(costingPage) === item.navKey;
                        return (
                          <button
                            key={item.navKey}
                            type="button"
                            title={item.label}
                            onClick={() => {
                              if (item.href) {
                                setIsOpenMobile(false);
                                navigate(item.href);
                                return;
                              }
                              setCostingPage(item.id);
                              const url = new URL(window.location.href);
                              url.searchParams.set('tab', item.id);
                              window.history.replaceState({}, '', url.toString());
                              window.dispatchEvent(
                                new CustomEvent<CostingTabNavigation>(COSTING_TAB_EVENT, {
                                  detail: { page: item.id, intent: item.intent },
                                })
                              );
                              setIsOpenMobile(false);
                            }}
                            className={`w-full flex items-center ${
                              isCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
                            } py-2 text-[13px] font-medium transition-colors border-s-4 ${
                              active
                                ? 'bg-[#0050a2] text-white border-[#f05335] font-semibold'
                                : 'text-white hover:bg-[#003d7c] border-transparent'
                            }`}
                          >
                            <Icon className="h-4 w-4 shrink-0" />
                            {!isCollapsed && <span className="truncate text-left">{item.label}</span>}
                          </button>
                        );
                      })}
                  </div>
                );
              })}
            </>
          )}

          {platformMode === 'internal' &&
            !costingNavy &&
            authorizedInternalNavItems.map((item, idx) => {
              const Icon = item.icon;
              const path = item.path || internalPathForTab(item.id);
              const showGroupHeader =
                !isCollapsed && (idx === 0 || authorizedInternalNavItems[idx - 1].group !== item.group);
              return (
                <div key={item.key || item.id}>
                {showGroupHeader && (
                  <div className="px-[22px] pt-3.5 pb-1 text-[11px] font-semibold uppercase tracking-[0.16em] text-[#99b9da]">
                    {item.group}
                  </div>
                )}
                <NavLink
                  to={path}
                  end={path === '/internal'}
                  onClick={() => {
                    setIsOpenMobile(item.id === 'costing_pricing' ? isOpenMobile : false);
                  }}
                  title={item.label}
                  className={({ isActive }) =>
                    `group relative w-full flex items-center ${
                      isCollapsed ? 'justify-center px-2' : 'justify-between px-[22px]'
                    } py-2 text-[14px] transition-colors ${
                      isActive
                        ? 'bg-[#0050a2] text-white font-semibold shadow-[inset_4px_0_0_#f05335]'
                        : 'text-white hover:bg-[#003d7c]'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <div className="flex items-center gap-3 truncate">
                        <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-[#99b9da] group-hover:text-white'}`} />
                        {!isCollapsed && <span className="truncate">{item.label}</span>}
                      </div>

                      {!isCollapsed && item.badge && (
                        <span
                          className={`text-[11px] font-semibold px-1.5 py-0.5 tabular-nums ${
                            isActive ? 'bg-white text-[#0050a2]' : 'bg-[#f05335] text-black'
                          }`}
                        >
                          {item.badge}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
                </div>
              );
            })}

          {platformMode === 'internal' && !costingNavy && isV2PlatformAllowed(sidebarRoleCodes) && (
            <NavLink
              to="/v2"
              onClick={() => setIsOpenMobile(false)}
              title="V2 Platform"
              className={({ isActive }) =>
                `group relative w-full flex items-center ${
                  isCollapsed ? 'justify-center px-2' : 'justify-between px-[22px]'
                } py-2 text-[14px] transition-colors ${
                  isActive
                    ? 'bg-[#0050a2] text-white font-semibold shadow-[inset_4px_0_0_#f05335]'
                    : 'text-white hover:bg-[#003d7c]'
                }`
              }
            >
              {({ isActive }) => (
                <>
                  <div className="flex items-center gap-3 truncate">
                    <LayoutGrid className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-[#99b9da] group-hover:text-white'}`} />
                    {!isCollapsed && <span className="truncate">V2 Platform</span>}
                  </div>
                </>
              )}
            </NavLink>
          )}

          {currentUser && !costingNavy && platformMode !== 'customer' && (
            <NavLink
              to={profilePathForUser(currentUser)}
              onClick={() => setIsOpenMobile(false)}
              title="Profile"
              className={({ isActive }) =>
                `w-full flex items-center ${
                  isCollapsed ? 'justify-center px-2' : 'justify-between px-[22px]'
                } py-2 text-[14px] transition-colors ${
                  platformMode === 'customer'
                    ? isActive
                      ? 'bg-white text-brand-800 shadow-sm'
                      : 'text-white/80 hover:bg-white/10 hover:text-white'
                    : costingNavy
                      ? isActive
                        ? 'bg-white/15 text-white shadow-sm'
                        : 'text-white/80 hover:bg-white/10 hover:text-white'
                      : isActive
                        ? 'bg-[#0050a2] text-white font-semibold shadow-[inset_4px_0_0_#f05335]'
                        : 'text-white hover:bg-[#003d7c]'
                }`
              }
            >
              {({ isActive }) => (
                <div className="flex items-center gap-3 truncate">
                  <UserRound
                    className={`h-4 w-4 shrink-0 ${
                      platformMode === 'customer'
                        ? isActive
                          ? 'text-accent-500'
                          : 'text-white/70'
                        : isActive || costingNavy
                          ? 'text-white'
                          : 'text-white/60'
                    }`}
                  />
                  {!isCollapsed && <span className="truncate">Profile</span>}
                </div>
              )}
            </NavLink>
          )}
        </div>

        {/* Customer tagline / Internal AI Copilot & Collapse Toggle Footer */}
        <div
          className={`p-3 space-y-2 ${
            customerChrome
              ? `${isCollapsed ? 'px-3 pb-4 pt-3' : 'pt-4 pb-4 px-[22px]'}`
              : `${isCollapsed ? 'px-3 pb-4 pt-3' : 'pt-4 pb-4 px-[22px]'}`
          }`}
        >
          {customerChrome && !isCollapsed && (
            <p className="text-[12px] leading-normal text-[#99b9da]">Energya Business Platform</p>
          )}
          {ENABLE_AI_QUOTATION_ASSISTANT && onOpenAiModal && !costingNavy && !customerChrome && (
            <button
              onClick={onOpenAiModal}
              title="AI Cable Engineering Copilot"
              className="w-full flex items-center justify-center gap-2 py-2 text-white text-[13px] font-semibold border border-[#0050a2] hover:bg-[#003d7c] transition-colors"
            >
              <Bot className="h-4 w-4 text-[#99b9da] shrink-0" />
              {!isCollapsed && <span>AI Copilot</span>}
            </button>
          )}

          {!customerChrome && (
            <button
              type="button"
              onClick={toggleCollapsed}
              title={isCollapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!isCollapsed}
              className="hidden lg:flex items-center justify-center w-full py-1.5 text-xs font-semibold transition-colors text-[#99b9da] hover:text-white hover:bg-[#003d7c] border border-[#003d7c]"
            >
              {isCollapsed ? (
                <ChevronRight className="h-4 w-4 rtl:-scale-x-100" />
              ) : (
                <div className="flex items-center gap-2">
                  <ChevronLeft className="h-4 w-4 rtl:-scale-x-100" />
                  <span>Collapse</span>
                </div>
              )}
            </button>
          )}
          {!customerChrome && !isCollapsed && (
            <p className="text-[12px] leading-normal text-[#99b9da]">Energya Business Platform</p>
          )}
        </div>
      </aside>
    </>
  );
};
