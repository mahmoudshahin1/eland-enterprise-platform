/** The internal product pages (/v2/internal): a home with its sections, and Commercial. */
import React from 'react';
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { FolderOpen, Home, LayoutGrid } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { INTERNAL_HOME_PATH, V2_HOME_PATH, V2_INTERNAL_HOME_PATH } from '../../app/shellRoutes';
import { InquiryQuotationWorkspace } from '../inquiry-quotation/InquiryQuotationWorkspace';
import { EmptyState, PageHeader } from '../ui';
import { V2Frame } from './V2Frame';

const NAV = [
  { to: V2_INTERNAL_HOME_PATH, label: 'Home', icon: Home, end: true, hint: undefined },
  {
    to: `${V2_INTERNAL_HOME_PATH}/commercial`,
    label: 'Commercial',
    icon: FolderOpen,
    end: false,
    hint: 'Automatic processing, financial offers, and quotation approve / issue.',
  },
];

function navActive(pathname: string, to: string, end?: boolean): boolean {
  const path = pathname.replace(/\/+$/, '') || '/';
  if (end) return path === to;
  return path === to || path.startsWith(`${to}/`);
}

function OtherVersions() {
  return (
    <>
      <Link to={V2_HOME_PATH} className="eq-btn2">
        <LayoutGrid className="h-4 w-4" aria-hidden />
        Platform navigator
      </Link>
      <Link to={INTERNAL_HOME_PATH} className="eq-btn2">
        <Home className="h-4 w-4" aria-hidden />
        Current version
      </Link>
    </>
  );
}

function InternalHome() {
  const { pathname } = useLocation();
  return (
    <>
      <PageHeader
        title="ENERGYA CONNECT — Internal"
        description="Open Commercial to review automatic processing, financial offers, and quotation approve / issue."
        actions={<OtherVersions />}
      />
      <h2 className="eq-h2 mb-3">ENERGYA CONNECT</h2>
      <nav className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label="Internal product">
        {NAV.map(({ to, label, icon: Icon, end, hint }) => {
          const active = navActive(pathname, to, end);
          return (
            <Link key={to} to={to} aria-current={active ? 'page' : undefined} className="eq-panel eq-panel-in eq-lift eq-panel-pad flex items-start gap-3">
              <span className="grid h-10 w-10 shrink-0 place-items-center rounded-field bg-tint text-brand-500" aria-hidden>
                <Icon className="h-5 w-5" />
              </span>
              <span className="min-w-0">
                <b className={`font-semibold ${active ? 'text-ink' : 'text-brand-500'}`}>{label}</b>
                {hint && <span className="mt-0.5 block text-[13px] text-muted">{hint}</span>}
              </span>
            </Link>
          );
        })}
      </nav>
    </>
  );
}

/** Above a section: the way back to the home, and to the other versions. */
function SectionBar() {
  const { pathname } = useLocation();
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <nav className="eq-tabs no-scrollbar flex min-w-0 flex-1 basis-60 overflow-x-auto border-b border-line" aria-label="Internal product">
        {NAV.map(({ to, label, end }) => (
          <Link key={to} to={to} aria-current={navActive(pathname, to, end) ? 'page' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap gap-2">
        <OtherVersions />
      </div>
    </div>
  );
}

export function V2InternalProductShell() {
  const { currentUser } = useAuth();

  if (!currentUser || currentUser.userType !== 'internal') {
    return <Navigate to={INTERNAL_HOME_PATH} replace />;
  }

  return (
    <V2Frame>
      <Routes>
        <Route path="/v2/internal" element={<InternalHome />} />
        <Route
          path="/v2/internal/commercial"
          element={
            <>
              <SectionBar />
              <div className="space-y-4">
                <InquiryQuotationWorkspace title="Commercial" />
              </div>
            </>
          }
        />
        <Route
          path="/v2/internal/*"
          element={
            <>
              <SectionBar />
              <EmptyState
                title="Internal workspace"
                hint="This page is not available yet. Use the current internal portal or the platform navigator for live work."
              />
            </>
          }
        />
      </Routes>
    </V2Frame>
  );
}
