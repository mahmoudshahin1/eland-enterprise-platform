import React, { useEffect, useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import { PlatformMode, CustomerPortalTab, InternalPortalTab } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { isInternalTabAllowed } from '../../domain/internalNavPolicy';
import { customerPathForTab, profilePathForUser } from '../../app/shellRoutes';
import { internalMenuItems } from '../../app/internalNavMenu';
import { CUSTOMER_HOME_NAV_ITEMS } from '../../app/customerPortalNav';
import { InternalNavLinks } from './InternalNavLinks';
import { COSTING_BOX_NAV_KEY, COSTING_NAV_GROUPS, COSTING_TAB_EVENT, CostingTabNavigation, CostingV3Page, costingNavKeyFor, isCostingV3Page, parseCostingTabEvent } from '../costing/v3/costingV3Nav';
import { flowActorRoles } from '../../domain/quotationFlow';
import { BrandLogo } from '../BrandLogo';
import { ENABLE_AI_QUOTATION_ASSISTANT } from '../../config/featureFlags';
import {
  FileCheck,
  FileText,
  DollarSign,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Bot,
  X,
  ShoppingCart,
  UserRound,
  LayoutGrid,
  Home,
  FolderOpen,
  Cable,
  LifeBuoy,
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
  // The Costing box (?tab=quotation_box) is not a costing page; it has its own sidebar entry.
  const [costingBoxActive, setCostingBoxActive] = useState(false);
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
    if (platformMode !== 'internal' || !jwtToken || !hasPermission('salesQuotations') || !isInternalTabAllowed('sales_orders', roles)) return;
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
    setCostingBoxActive(tab === 'quotation_box');
    if (isCostingV3Page(tab)) setCostingPage(tab);
    const onTab = (event: Event) => {
      const nav = parseCostingTabEvent((event as CustomEvent).detail);
      if (nav) {
        setCostingPage(nav.page);
        setCostingBoxActive(false);
      }
    };
    window.addEventListener(COSTING_TAB_EVENT, onTab as EventListener);
    return () => window.removeEventListener(COSTING_TAB_EVENT, onTab as EventListener);
  }, [activeInternalTab, location.search, location.key]);
  const canSeeCostingBox = flowActorRoles({ roles: currentUser?.roles || [], role: currentUser?.role || '' }).costing;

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

  // The internal menu is role-driven (internalNavPolicy) and permission-checked (internalNavMenu).
  const sidebarRoleCodes = [...(currentUser?.roles || []), currentUser?.role || ''];
  const authorizedInternalNavItems = internalMenuItems(sidebarRoleCodes, hasPermission);
  const navBadges = { sales_orders: salesOrdersCount ? `${salesOrdersCount}` : undefined };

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
              {COSTING_NAV_GROUPS.filter((group) => group.items.some((item) => !item.requiresQuotationBox || canSeeCostingBox)).map((group, gi) => {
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
                      group.items.filter((item) => !item.requiresQuotationBox || canSeeCostingBox).map((item) => {
                        const Icon = item.icon;
                        const active =
                          item.navKey === COSTING_BOX_NAV_KEY
                            ? costingBoxActive
                            : !costingBoxActive && costingNavKeyFor(costingPage) === item.navKey;
                        return (
                          <button
                            key={item.navKey}
                            type="button"
                            title={item.label}
                            onClick={() => {
                              if (item.href) {
                                setIsOpenMobile(false);
                                // Already in the Costing box: go back to its list without adding a history entry.
                                navigate(item.href, { replace: costingBoxActive });
                                return;
                              }
                              setCostingPage(item.id);
                              const url = new URL(window.location.href);
                              url.searchParams.set('tab', item.id);
                              if (costingBoxActive) {
                                // Leaving the Costing box: its selected quotation does not belong to the workspace page,
                                // and the router must see the new address so Back and later links stay in step.
                                url.searchParams.delete('inquiry');
                                navigate({ search: url.search, hash: url.hash }, { replace: true });
                              } else {
                                window.history.replaceState({}, '', url.toString());
                              }
                              setCostingBoxActive(false);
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

          {platformMode === 'internal' && (
            // Beside the Costing navigation the main menu stays reachable (it used to disappear there).
            <InternalNavLinks
              items={authorizedInternalNavItems}
              collapsed={isCollapsed}
              badges={navBadges}
              onNavigate={() => setIsOpenMobile(false)}
              groupTitle={costingNavy ? 'Main menu' : undefined}
            />
          )}

          {currentUser && platformMode !== 'customer' && (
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
