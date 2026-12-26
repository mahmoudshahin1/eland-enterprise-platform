import React, { useEffect, useState } from 'react';
import { Footer } from '../layout/Footer';
import { Navbar } from '../layout/Navbar';
import { Sidebar } from '../layout/Sidebar';
import { startRowMotion } from '../ui/rowMotion';
import { useStaffNotifications } from './useStaffNotifications';

/** The page frame of the V2 pages: the same header strip, side menu and footer as every other staff page. */
export function V2Frame({ children }: { children: React.ReactNode }) {
  const [menuOpen, setMenuOpen] = useState(false);
  const { notifications, markAllRead, open } = useStaffNotifications();
  // The raised rows of every list lean after the pointer (ui/rowMotion.ts).
  useEffect(() => startRowMotion(), []);

  return (
    <div className="min-h-screen bg-brand-surface font-sans text-ink">
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[99] focus:rounded-btn focus:bg-white focus:px-4 focus:py-2 focus:shadow-overlay">
        Skip to the page
      </a>
      <Navbar
        platformMode="internal"
        onToggleMobileSidebar={() => setMenuOpen((isOpen) => !isOpen)}
        notifications={notifications}
        onMarkAllNotificationsRead={markAllRead}
        onNotificationOpen={open}
      />
      <div className="flex items-start">
        <Sidebar platformMode="internal" activeCustomerTab="dashboard" activeInternalTab="overview" isOpenMobile={menuOpen} setIsOpenMobile={setMenuOpen} />
        <div className="flex min-w-0 flex-1 flex-col">
          <main id="main" className="min-w-0 flex-1 bg-brand-surface p-4 sm:p-5 lg:px-6 lg:py-5">
            <div className="mx-auto w-full max-w-[1680px]">{children}</div>
          </main>
          <Footer platformMode="internal" />
        </div>
      </div>
    </div>
  );
}
