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
  ChevronDown,
  ChevronUp,
  Bot,
  PanelLeftClose,
  PanelLeftOpen,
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

/** The menu stays open or closed as this user left it, on every page and at the next sign-in on this device. */
function collapsedKey(platformMode: PlatformMode, userId?: string): string {
  return `${SIDEBAR_COLLAPSED_STORAGE_PREFIX}${platformMode}${userId ? `.${userId}` : ''}`;
}

function readCollapsedState(platformMode: PlatformMode, userId?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (window.localStorage.getItem(collapsedKey(platformMode, userId)) ?? window.localStorage.getItem(collapsedKey(platformMode))) === '1';
  } catch {
    return false;
  }
}

function writeCollapsedState(platformMode: PlatformMode, collapsed: boolean, userId?: string) {
  try {
    window.localStorage.setItem(collapsedKey(platformMode, userId), collapsed ? '1' : '0');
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
  const [costingPage, setCostingPage] = useState<CostingV3Page>('dashboard');
  // The Costing box (?tab=quotation_box) is not a costing page; it has its own sidebar entry.
  const [costingBoxActive, setCostingBoxActive] = useState(false);
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(COSTING_NAV_GROUPS.map((g) => [g.title, g.defaultOpen !== false]))
  );
  const { currentUser, hasPermission, jwtToken } = useAuth();
  const [isCollapsed, setIsCollapsed] = useState<boolean>(() => readCollapsedState(platformMode, currentUser?.id));
  useEffect(() => setIsCollapsed(readCollapsedState(platformMode, currentUser?.id)), [platformMode, currentUser?.id]);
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

  // Closed, the menu shows icons only; the phone drawer always shows the words.
  const showText = !isCollapsed || isOpenMobile;

  const toggleCollapsed = () => {
    setIsCollapsed((prev) => {
      const next = !prev;
      writeCollapsedState(platformMode, next, currentUser?.id);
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

      {/* The side menu: a white card beside the page; closed it shows the icons only. On a phone it is a drawer. */}
      <aside
        aria-label="Main menu"
        data-closed={isCollapsed && !isOpenMobile ? 'true' : undefined}
        className={`eq-side max-lg:fixed max-lg:inset-y-0 max-lg:start-0 max-lg:z-50 max-lg:w-72 max-lg:p-3 max-lg:transition-transform lg:z-20 ${
          isOpenMobile ? 'max-lg:translate-x-0 max-lg:shadow-overlay' : 'max-lg:-translate-x-full max-lg:rtl:translate-x-full max-lg:invisible'
        }`}
      >
        <div className="mb-2 flex items-center justify-between gap-2 px-2 pt-1 lg:hidden">
          {customerChrome ? <span className="font-semibold text-ink">Customer portal</span> : <BrandLogo className="h-9" />}
          <button
            type="button"
            onClick={() => setIsOpenMobile(false)}
            className="grid h-10 w-10 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
            title="Close navigation"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <button
          type="button"
          onClick={toggleCollapsed}
          title={isCollapsed ? 'Open menu' : undefined}
          aria-label={isCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          aria-expanded={!isCollapsed}
          className="eq-side-item eq-side-toggle max-lg:hidden"
        >
          {isCollapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
          {!isCollapsed && <span className="eq-side-text">Close menu</span>}
        </button>

        <div className="eq-side-list flex-1">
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
                  className="eq-side-item"
                >
                  <Icon />
                  {showText && <span className="eq-side-text">{item.label}</span>}
                </button>
              );
            })}

          {platformMode === 'internal' && costingNavy && (
            <>
              {COSTING_NAV_GROUPS.filter((group) => group.items.some((item) => !item.requiresQuotationBox || canSeeCostingBox)).map((group, gi) => {
                const expanded = expandedGroups[group.title] !== false;
                return (
                  <div key={group.title || `g-${gi}`} className={gi > 0 ? 'mt-1' : ''}>
                    {showText && group.title && (
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedGroups((prev) => ({ ...prev, [group.title]: !expanded }))
                        }
                        className="eq-side-group flex w-full items-center justify-between rounded-field hover:text-ink"
                      >
                        <span>{group.title}</span>
                        {expanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                      </button>
                    )}
                    {(expanded || !showText) &&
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
                            aria-current={active ? 'page' : undefined}
                            className="eq-side-item"
                          >
                            <Icon />
                            {showText && <span className="eq-side-text">{item.label}</span>}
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
              collapsed={!showText}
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
              className="eq-side-item"
            >
              <UserRound />
              {showText && <span className="eq-side-text">Profile</span>}
            </NavLink>
          )}
        </div>

        {ENABLE_AI_QUOTATION_ASSISTANT && onOpenAiModal && !costingNavy && !customerChrome && (
          <button type="button" onClick={onOpenAiModal} title="AI Cable Engineering Copilot" className="eq-side-item mt-2">
            <Bot />
            {showText && <span className="eq-side-text">AI Copilot</span>}
          </button>
        )}
      </aside>
    </>
  );
};
