import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { ChevronDown, ChevronRight, FilePlus2 } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { dayGreeting, homeGreeting, homePlanFor, type HomePlan } from '../../domain/homePage';
import { useUiPilotR13 } from '../dashboard/look/LookParts';
import { HomeHead } from '../dashboard/look/LookParts';
import { NavIcon } from '../layout/navIcons';
import { canViewCompanyOverview } from '../../domain/internalNavPolicy';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab } from '../../app/shellRoutes';
import { AccessRestricted } from '../common/AccessRestricted';
import { PageHeader } from '../ui/PageHeader';
import { InternalDashboard } from '../internal/InternalDashboard';
import { SalesDashboard } from '../dashboard/SalesDashboard';
import { TechnicalOfficeManagerDashboard } from '../quotation-flow/TechnicalOfficeManagerDashboard';
import { EngineerHomePanel } from './EngineerHomePanel';
import { DepartmentHomePanel } from './DepartmentHomePanel';

/**
 * /internal: every internal user's one home page (R5), in place of the company overview and the role's own dashboard.
 * It puts the role's own work first (the rules of homePlanFor: the TO manager's Dashboard, the engineer's box cards,
 * the Sales dashboard, the department's counts and waiting box), with one button to the role's work page, and folds
 * the read-only company overview under it. With no work of its own (administrator, Auditor, Report viewer) the company
 * overview is the page; the administrator's home also folds the Sales dashboard ("Sales").
 */
export const HomePage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { currentUser, hasPermission } = useAuth();
  const roles = [...(currentUser?.roles || []), currentUser?.role || ''];
  const plan = homePlanFor(roles);
  const workPath = plan.workPage ? `${internalPathForTab(plan.workPage.page.tab)}${plan.workPage.page.search}` : null;
  // R13-1: the whole-company fold/page is for management only; every other role sees only its own work above.
  const canSeeOverview = canViewCompanyOverview(roles);
  const work = workPanel(plan, workPath, hasPermission);
  // The Sales home is the Sales dashboard: one title for the page, the greeting beside what it shows.
  const sales = plan.work === 'sales' && Boolean(work);
  const department = Boolean(work) && ['costing', 'procurement', 'planning', 'finance'].includes(plan.work ?? '');

  const pilot = useUiPilotR13();
  // In the new look these three homes draw their own head (title, line and buttons), as in the design.
  const ownHead = Boolean(work) && (plan.work === 'technical_office_manager' || plan.work === 'technical_office_engineer' || plan.work === 'sales');
  const newLook = ownHead && Boolean(pilot.state?.enabled);

  // The TO manager's follow-up pages (an engineer, a team, the whole office) open in place of his home.
  if (plan.work === 'technical_office_manager' && work && searchParams.get('follow')) return work;
  if (!work && !canSeeOverview) return <AccessRestricted moduleName="Home" />;

  return (
    <div className="space-y-4" data-testid="home-page" data-work={plan.work ?? 'overview'}>
      {/* A department's home draws its own head, with Refresh beside the way to its box. */}
      {!(ownHead && pilot.loading) && !newLook && !department && (work || !canSeeOverview) && (
      <PageHeader
        className="mb-0"
        title={sales ? 'Sales dashboard' : homeGreeting(currentUser?.fullName)}
        description={sales ? `${homeGreeting(currentUser?.fullName)}. ${plan.intro}` : plan.intro}
        actions={
          work && (plan.newQuotation || workPath) ? (
            <>
              {plan.newQuotation && (
                <button type="button" className="eq-btn" onClick={() => navigate(INTERNAL_NEW_INQUIRY_PATH)} data-testid="home-new-quotation">
                  <FilePlus2 className="h-4 w-4" aria-hidden /> New Quotation
                </button>
              )}
              {workPath && plan.workPage && (
                <button type="button" className={plan.newQuotation ? 'eq-btn2' : 'eq-btn'} onClick={() => navigate(workPath)} data-testid="home-open-work">
                  {plan.workPage.label}
                </button>
              )}
            </>
          ) : undefined
        }
      />
      )}
      {newLook ? (
        <HomeHead.Provider
          value={{
            title: plan.work === 'technical_office_manager' ? dayGreeting(currentUser?.fullName) : sales ? 'Sales dashboard' : 'My work',
            line: plan.work === 'technical_office_manager' ? 'Technical Office dashboard.' : undefined,
            buttons: (
              <>
                {plan.newQuotation && (
                  <button type="button" className="eq-btn" onClick={() => navigate(INTERNAL_NEW_INQUIRY_PATH)} data-testid="home-new-quotation">
                    <NavIcon name="plus" className="h-[18px] w-[18px]" /> New Quotation
                  </button>
                )}
                {!sales && workPath && plan.workPage && (
                  <button type="button" className={`eq-btn ${plan.work === 'technical_office_engineer' ? 'max-sm:w-full' : ''}`} onClick={() => navigate(workPath)} data-testid="home-open-work">
                    <NavIcon name="inbox" className="h-[18px] w-[18px]" /> {plan.work === 'technical_office_engineer' ? 'Open the box' : plan.workPage.label}
                  </button>
                )}
              </>
            ),
          }}
        >
          {work}
        </HomeHead.Provider>
      ) : (
        work
      )}
      {/* With no work of its own the company overview is the page, and the administrator's Sales fold closes it. */}
      {!work && canSeeOverview && <InternalDashboard head={{ title: homeGreeting(currentUser?.fullName), description: plan.intro }} />}
      {plan.salesFold && hasPermission('salesQuotations') && (
        <HomeFold title="Sales" summary="Every Sales quotation and where each one is now." testId="home-sales" card>
          <SalesDashboard />
        </HomeFold>
      )}
      {canSeeOverview && work && (
        <HomeFold title="Across the company" summary="Where the work stands in every department today. Read-only." testId="home-company-overview">
          <InternalDashboard />
        </HomeFold>
      )}
    </div>
  );
};

/** The role's own work, from the existing dashboards; null when the overview is the page or the permission is missing. */
function workPanel(plan: HomePlan, workPath: string | null, has: (key: 'technicalOffice' | 'salesQuotations') => boolean): React.ReactElement | null {
  switch (plan.work) {
    case 'technical_office_manager':
      return has('technicalOffice') ? <TechnicalOfficeManagerDashboard /> : null;
    case 'technical_office_engineer':
      return has('technicalOffice') ? <EngineerHomePanel /> : null;
    case 'sales':
      return has('salesQuotations') ? <SalesDashboard /> : null;
    case 'costing':
    case 'procurement':
    case 'planning':
    case 'finance':
      return <DepartmentHomePanel plan={plan} workPath={workPath ?? '/internal'} />;
    default:
      return null;
  }
}

/**
 * A section of the home page folded until opened; its content mounts (and loads) only then: the company overview under
 * the role's own work, and the administrator's Sales dashboard.
 */
const HomeFold: React.FC<{ title: string; summary: string; testId: string; children: React.ReactNode; card?: boolean }> = ({ title, summary, testId, children, card }) => {
  const [open, setOpen] = useState(false);
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <section className={`space-y-3 ${card ? 'eq-panel px-5 py-3.5' : 'border-t border-line pt-4'}`} aria-label={title} data-testid={testId}>
      <button type="button" className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-ink hover:text-brand-500" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Icon className="h-4 w-4" aria-hidden /> {title}
      </button>
      {open ? children : <p className={`text-[13px] text-slate-700 ${card ? '!mt-0 pl-[22px]' : ''}`}>{summary}</p>}
    </section>
  );
};
