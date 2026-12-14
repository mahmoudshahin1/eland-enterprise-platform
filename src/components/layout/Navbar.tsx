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
import {
  useCustomerTourGuideVisible,
  replayCustomerTourForPage,
} from '../customer/tour/CustomerTourHost';
import { resolveTourPageKey } from '../customer/tour/tourSteps';
import {
  LogOut,
  KeyRound,
  Menu,
  Bell,
  Mail,
  FileText,
  UserRound,
  CircleHelp,
  ChevronDown,
  Search,
  Compass,
} from 'lucide-react';

interface NavbarProps {
  platformMode: PlatformMode;
  setPlatformMode?: (mode: PlatformMode) => void;
  darkMode?: boolean;
  setDarkMode?: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenAiModal?: () => void;
  onToggleMobileSidebar?: () => void;
  notifications?: SystemNotification[];
  onMarkAllNotificationsRead?: () => void;
  onNotificationOpen?: (notification: SystemNotification) => void;
  customerBranding?: CustomerBranding | null;
}

export const Navbar: React.FC<NavbarProps> = ({
  platformMode,
  darkMode = false,
  setDarkMode,
  onOpenAiModal,
  onToggleMobileSidebar,
  notifications = [],
  onMarkAllNotificationsRead,
  onNotificationOpen,
  customerBranding,
}) => {
  const { currentUser, openLoginModal, logout } = useAuth();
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
    <header
      style={isCustomer && customerBranding ? { borderBottomColor: customerBranding.primary } : undefined}
      className={
        'sticky top-0 z-30 border-b border-[#ccdcec] bg-white text-black'
      }
    >
      {/* Main Bar with Brand Logo & Platform Selector */}
      <div className="max-w-full px-4 sm:px-5 lg:px-7 py-3">
        <div className="relative flex items-center justify-between gap-3">
          {/* Mobile Sidebar Toggle & Logo */}
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <button
              onClick={onToggleMobileSidebar}
              className="lg:hidden h-11 w-11 inline-flex items-center justify-center border border-[#ccdcec] bg-white text-[#0050a2] hover:bg-[#eef4fa] transition-colors"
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
                className="h-9 w-auto object-contain"
              />
            </Link>

            <div className="hidden sm:block border-s border-[#ccdcec] ps-3.5 min-w-0">
              <p className="font-bold text-[15px] leading-tight truncate" style={isCustomer && customerBranding ? { color: customerBranding.primary } : undefined}>{isCustomer && currentUser?.companyName ? currentUser.companyName : PRODUCT_NAME}</p>
              <p className="text-[12px] leading-tight truncate" style={isCustomer && customerBranding ? { color: customerBranding.secondary } : undefined}>{isCustomer && customerBranding?.tagline ? customerBranding.tagline : PLATFORM_NAME}</p>
            </div>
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
                className="inline-flex h-11 items-center gap-1.5 border border-[#ccdcec] bg-white px-3 text-[13px] font-semibold text-[#0050a2] hover:bg-[#eef4fa]"
              >
                <Compass className="h-4 w-4 text-[#0050a2]" />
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
                  <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#3373b5]" />
                  <input
                    type="search"
                    value={headerSearch}
                    onChange={(event) => setHeaderSearch(event.target.value)}
                    placeholder="Search inquiries, quotations, cables"
                    className="w-56 lg:w-[22rem] h-11 border border-[#99b9da] bg-white ps-9 pe-3 text-[14px] text-black placeholder:text-[#3373b5] focus:border-[#0050a2] focus:outline-none"
                  />
                </label>
              </form>
            )}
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
                className="h-11 w-11 inline-flex items-center justify-center border border-[#ccdcec] bg-white text-[#0050a2] hover:bg-[#eef4fa] transition-colors"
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
                    className="flex h-11 items-center gap-2 px-2 transition-colors hover:bg-[#eef4fa]"
                    title="Account menu"
                    aria-expanded={showUserMenu}
                    aria-haspopup="menu"
                  >
                    <div
                        className="w-8 h-8 flex items-center justify-center text-[12px] font-bold text-white"
                        style={isCustomer && customerBranding ? { backgroundColor: customerBranding.primary } : { backgroundColor: '#0050a2' }}
                    >
                      {currentUser.userType === 'customer'
                        ? customerInitials(currentUser.fullName)
                        : currentUser.fullName.charAt(0)}
                    </div>
                    <div className="text-left text-xs leading-tight max-w-[180px] truncate hidden sm:block">
                      <UserIdentityText
                        fullName={isCustomer ? customerHeaderName(currentUser.fullName) : currentUser.fullName}
                        jobTitle={currentUser.jobTitle}
                        role={currentUser.role}
                        roles={currentUser.roles}
                        nameClassName="text-[13px] font-semibold text-black"
                        titleClassName="text-[11px] font-medium text-[#3373b5]"
                      />
                    </div>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#3373b5]" />
                  </button>

                  {showUserMenu && (
                    <div
                      role="menu"
                      className="absolute end-0 top-full mt-2 w-72 bg-white rounded-none shadow-[0_12px_32px_rgba(10,31,66,0.18)] border border-slate-200 p-3 z-50 text-xs"
                    >
                      <div className="px-2 py-2 border-b border-slate-100 mb-2">
                        <UserIdentityText
                          fullName={currentUser.fullName}
                          jobTitle={currentUser.jobTitle}
                          role={currentUser.role}
                          roles={currentUser.roles}
                          className="w-full"
                          nameClassName="font-extrabold text-slate-900 text-xs"
                          titleClassName="text-[11px] font-medium text-slate-600 mt-0.5"
                        />
                        <p className="text-[11px] text-slate-500 truncate mt-1">{currentUser.email}</p>
                        {currentUser.companyName || currentUser.department ? (
                          <p className="text-[10px] font-semibold text-slate-400 mt-0.5">
                            {currentUser.userType === 'customer'
                              ? currentUser.companyName
                              : currentUser.department}
                          </p>
                        ) : null}
                      </div>
                      <Link
                        to={profilePathForUser(currentUser)}
                        role="menuitem"
                        onClick={() => setShowUserMenu(false)}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-none hover:bg-slate-50 text-slate-700 font-bold"
                      >
                        <UserRound className="h-4 w-4" />
                        <span>Profile</span>
                      </Link>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowUserMenu(false);
                          void logout();
                        }}
                        className="w-full flex items-center gap-2 px-3 py-2 rounded-none hover:bg-accent-50 hover:text-accent-600 text-slate-700 font-bold"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Logout</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <button
                  onClick={() => openLoginModal('login')}
                  className="px-3 py-1.5 rounded-none bg-accent-500 hover:bg-accent-600 text-white text-xs font-extrabold transition-all flex items-center gap-1.5"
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
