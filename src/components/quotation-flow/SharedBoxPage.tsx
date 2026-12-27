/**
 * Shared Box and Tracking as a page of its own (design s_box): the four counters, each opening its list, the two lists, and for the
 * manager the time a quotation spends in the office.
 */
import React from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { TimeInOffice } from '../dashboard/look/OfficeFlow';
import { useTechnicalOfficeManagerHome } from '../dashboard/useDashboardData';
import { LookScope } from '../dashboard/look/LookParts';
import { FlowCountersPanel } from './FlowCounters';
import { SharedBoxTracking } from './SharedBoxTracking';
import { flowRolesOf } from './ToFlowModel';

const ManagerTime: React.FC = () => {
  const { data } = useTechnicalOfficeManagerHome('week');
  if (!data) return null;
  const days = data.insights.bottleneck.departments.find((d) => d.department === 'TECHNICAL_OFFICE')?.avgDaysPerQuotation ?? null;
  return (
    <LookScope>
      <TimeInOffice days={days} range={data.insights.bottleneck.days} split={data.insights.bottleneck.officeTime} />
    </LookScope>
  );
};

export const SharedBoxPage: React.FC = () => {
  const { jwtToken, currentUser } = useAuth();
  const manager = Boolean(flowRolesOf(currentUser).technicalOfficeManager);
  return (
    <div className="space-y-5" data-testid="shared-box-page">
      <header>
        <nav className="eq-crumbs" aria-label="Where you are">
          <Link to="/internal">Home</Link>
          <span aria-hidden>/</span>
          <span>Shared Box and Tracking</span>
        </nav>
        <h1 className="eq-dash-title">Shared Box and Tracking</h1>
      </header>
      <FlowCountersPanel token={jwtToken || ''} audience="TECHNICAL_OFFICE" figures />
      <div className={manager ? 'grid items-start gap-5 lg:grid-cols-[minmax(0,3fr)_minmax(0,1fr)]' : ''}>
        <div className="min-w-0">
          <SharedBoxTracking unfolded />
        </div>
        {manager && <ManagerTime />}
      </div>
    </div>
  );
};
