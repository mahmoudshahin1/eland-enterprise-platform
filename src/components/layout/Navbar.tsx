import React, { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { PlatformMode, SystemNotification } from '../../types';
import { PLATFORM_NAME, PRODUCT_NAME } from '../../config/productBrand';
import { useAuth } from '../../context/AuthContext';
import { UNIFIED_LOGIN_PATH } from '../../auth/loginRoutes';
import { customerPathForTab, defaultHomePath, profilePathForUser } from '../../app/shellRoutes';
import { customerHeaderName, customerInitials } from '../../app/customerPortalNav';
import type { CustomerBranding } from '../../app/customerBranding';
import { UserIdentityText } from '../common/UserIdentityText';
import { NotificationCenter } from './NotificationCenter';
import { NavIcon } from './navIcons';
import { HeaderSearch } from './HeaderSearch';
import {
  useCustomerTourGuideVisible,
  replayCustomerTourForPage,
} from '../customer/tour/CustomerTourHost';
import { resolveTourPageKey } from '../customer/tour/tourSteps';
import {
  KeyRound,
  Menu,
  Bell,
  Mail,
  FileText,
  CircleHelp,
  ChevronDown,
  Search,
  Compass,
} from 'lucide-react';

interface NavbarProps {
  platformMode: PlatformMode;
  setPlatformMode?: (mode: PlatformMode) => void;
  onOpenAiModal?: () => void;
  onToggleMobileSidebar?: () => void;
  notifications?: SystemNotification[];
  onMarkAllNotificationsRead?: () => void;
  onNotificationOpen?: (notification: SystemNotification) => void;
  customerBranding?: CustomerBranding | null;
}

export const Navbar: React.FC<NavbarProps> = ({
  platformMode,
  onOpenAiModal,
  onToggleMobileSidebar,
  notifications = [],
  onMarkAllNotificationsRead,
  onNotificationOpen,
  customerBranding,
}) => {
  const { currentUser, logout } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const showTourGuide = useCustomerTourGuideVisible();
  const [showUserMenu, setShowUserMenu] = useState<boolean>(false);
  const [headerSearch, setHeaderSearch] = useState('');
  const userMenuRef = useRef<HTMLDivElement>(null);

  const isCustomer = platformMode === 'customer';

  useEffect(() => {
    if (!showUserMenu) return;
    const onPointerDown = (event: MouseEvent) => {
      if (userMenuRef.current && !userMenuRef.current.contains(event.target as Node)) {
        setShowUserMenu(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [showUserMenu]);

  return (
    <header className="eq-top" style={isCustomer && customerBranding ? { borderBottomColor: customerBranding.primary } : undefined}>
      <div className="max-w-full py-2 pl-3 pr-2 sm:pl-5 sm:pr-3.5 min-h-[62px] grid content-center">
        <div className="relative flex items-center justify-between gap-3">
          {/* Mobile Sidebar Toggle & Logo */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              onClick={onToggleMobileSidebar}
              className="grid h-11 w-11 shrink-0 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500 lg:hidden"
              title="Open Navigation Menu"
            >
              <Menu className="h-5 w-5" />
            </button>

            <Link
              to={currentUser ? defaultHomePath(currentUser) : UNIFIED_LOGIN_PATH}
              className="inline-flex min-w-0"
              title="Home"
            >
              <img
                src={isCustomer && customerBranding?.logoUrl ? customerBranding.logoUrl : '/brand/energya-logo-header.png'}
                alt={isCustomer && currentUser?.companyName ? currentUser.companyName : 'Energya Cables, Elsewedy Helal'}
                draggable={false}
                className="h-[46px] w-auto object-contain max-sm:h-9"
              />
            </Link>

            {isCustomer && (
              <div className="hidden sm:block border-s border-line ps-3.5 min-w-0">
                <p className="font-bold text-[15px] leading-tight truncate" style={customerBranding ? { color: customerBranding.primary } : undefined}>{currentUser?.companyName || PRODUCT_NAME}</p>
                <p className="text-[12px] leading-tight truncate" style={customerBranding ? { color: customerBranding.secondary } : undefined}>{customerBranding?.tagline || PLATFORM_NAME}</p>
              </div>
            )}
          </div>

          {/* Right Header Controls (Notification Bell, Theme Toggle & Logged In User) */}
          <div className={`flex items-center shrink-0 ${isCustomer ? 'gap-2.5' : 'gap-2.5'}`}>
            {isCustomer && showTourGuide && (
              <button
                type="button"
                data-tour="tour-guide"
                title="Guide"
                aria-label="Guide"
                onClick={() => {
                  const page = resolveTourPageKey(location.pathname) || 'home';
                  if (currentUser?.id) replayCustomerTourForPage(page, currentUser.id);
                }}
                className="eq-btn2"
              >
                <Compass className="h-4 w-4 text-brand-500" />
                Guide
              </button>
            )}
            {isCustomer && (
              <form
                className="hidden md:block"
                role="search"
                onSubmit={(event) => {
                  event.preventDefault();
                  navigate(customerPathForTab('price_estimation'), {
                    state: { q: headerSearch.trim() },
                  });
                }}
              >
                <label className="relative block">
                  <span className="sr-only">Search inquiries</span>
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" />
                  <input
                    type="search"
                    value={headerSearch}
                    onChange={(event) => setHeaderSearch(event.target.value)}
                    placeholder="Search inquiries, quotations, cables"
                    className="eq-input h-11 w-56 !rounded-btn !border-transparent !bg-brand-50 ps-10 pe-4 lg:w-[22rem]"
                  />
                </label>
              </form>
            )}
            {!isCustomer && currentUser && <HeaderSearch />}
            {/* Notification Center: All / Unread / Action required, one "Open & Act" per row */}
            <NotificationCenter
              notifications={notifications}
              audience={isCustomer ? 'customer' : 'internal'}
              onMarkAllRead={onMarkAllNotificationsRead}
              onOpen={onNotificationOpen}
            />

            {isCustomer && (
              <Link
                to={customerPathForTab('support')}
                className="grid h-11 w-11 place-items-center rounded-btn text-muted hover:bg-tint hover:text-brand-500"
                title="Help & support"
                aria-label="Help & support"
              >
                <CircleHelp className="h-[18px] w-[18px]" />
              </Link>
            )}

            {/* User Login & Authentication Status Bar */}
            <div className="flex items-center gap-2 ps-1">
              {currentUser ? (
                <div className="relative flex items-center gap-2" ref={userMenuRef}>
                  <button
                    type="button"
                    onClick={() => {
                      setShowUserMenu((open) => !open);
                    }}
                    className="flex h-11 items-center gap-2 rounded-btn px-2 transition-colors hover:bg-tint"
                    title="Account menu"
                    aria-expanded={showUserMenu}
                    aria-haspopup="menu"
                  >
                    <div
                        className="grid h-8 w-8 place-items-center rounded-full bg-tint text-[12.5px] font-semibold text-brand-500"
                        style={isCustomer && customerBranding ? { backgroundColor: customerBranding.primary, color: '#ffffff' } : undefined}
                    >
                      {customerInitials(currentUser.fullName)}
                    </div>
                    <div className="text-start text-xs leading-tight max-w-[180px] truncate hidden sm:block">
                      <UserIdentityText
                        fullName={isCustomer ? customerHeaderName(currentUser.fullName) : currentUser.fullName}
                        jobTitle={currentUser.jobTitle}
                        role={currentUser.role}
                        roles={currentUser.roles}
                        nameClassName="text-[13px] font-semibold text-ink"
                        titleClassName="text-[12px] text-muted"
                      />
                    </div>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" />
                  </button>

                  {showUserMenu && (
                    <div
                      role="menu"
                      className="absolute end-0 top-full z-50 mt-2 w-72 rounded-panel border border-line bg-white p-1.5 text-[14px] shadow-overlay"
                    >
                      <div className="mb-1.5 flex items-center gap-2.5 border-b border-line px-2.5 pb-2.5 pt-2">
                        <span aria-hidden className="grid h-8 w-8 flex-none place-items-center rounded-full bg-tint text-[12.5px] font-semibold text-brand-500">{customerInitials(currentUser.fullName)}</span>
                        <UserIdentityText
                          fullName={currentUser.fullName}
                          jobTitle={currentUser.jobTitle}
                          role={currentUser.role}
                          roles={currentUser.roles}
                          className="min-w-0 flex-1"
                          nameClassName="text-[14px] font-semibold text-ink"
                          titleClassName="text-[12px] text-muted"
                        />
                      </div>
                      <Link
                        to={profilePathForUser(currentUser)}
                        role="menuitem"
                        onClick={() => setShowUserMenu(false)}
                        className="flex min-h-10 w-full items-center gap-2.5 rounded-field px-2.5 text-start font-medium text-ink hover:bg-tint"
                      >
                        <NavIcon name="user" className="h-[18px] w-[18px] text-muted" />
                        <span>Profile</span>
                      </Link>
                      {isCustomer && (
                        <Link
                          to={customerPathForTab('support')}
                          role="menuitem"
                          onClick={() => setShowUserMenu(false)}
                          className="flex min-h-10 w-full items-center gap-2.5 rounded-field px-2.5 text-start font-medium text-ink hover:bg-tint"
                        >
                          <NavIcon name="help" className="h-[18px] w-[18px] text-muted" />
                          <span>Help & Support</span>
                        </Link>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowUserMenu(false);
                          void logout();
                        }}
                        className="mt-1.5 flex min-h-10 w-full items-center gap-2.5 rounded-field border-t border-line px-2.5 text-start font-medium text-late hover:bg-tint"
                      >
                        <NavIcon name="out" className="h-[18px] w-[18px]" />
                        <span>Logout</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  onClick={() => navigate('/login')}
                  className="eq-btn"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>Login / Auth</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </header>
  );
};
