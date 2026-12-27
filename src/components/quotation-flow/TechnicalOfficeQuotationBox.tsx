import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { flowRolesOf } from './ToFlowModel';
import { EngineerQuotationBox, type EngineerBoxPage } from './EngineerQuotationBox';
import { TechnicalOfficeIncomingPage } from './TechnicalOfficeIncomingPage';
import { TeamFollowUpPage } from '../dashboard/TeamFollowUpPage';
import { SharedBoxTracking } from './SharedBoxTracking';
import { FlowCountersPanel } from './FlowCounters';

export { BOX_REFRESH_MS, boxColumns } from './EngineerQuotationBox';

/**
 * The Technical Office "quotations" tab. The manager's old links redirect to his Incoming page (R3);
 * should the tab still open for him, it shows Incoming. An engineer sees the engineer box with their own work at a
 * glance (items 15, 17). `?follow=me` opens the engineer's own follow-up page (item 32), `?follow=team` a Section Head's own team.
 */
export const TechnicalOfficeQuotationBox: React.FC<{ page?: EngineerBoxPage }> = ({ page }) => {
  const { currentUser, jwtToken } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const roles = flowRolesOf(currentUser);
  if (roles.technicalOfficeManager) {
    return (
      <div className="flex flex-col gap-4 [&>*]:min-w-0">
        <FlowCountersPanel token={jwtToken || ''} audience="TECHNICAL_OFFICE" />
        <TechnicalOfficeIncomingPage />
        <SharedBoxTracking />
      </div>
    );
  }
  const follow = searchParams.get('follow');
  const setFollow = (value: string | null) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set('follow', value);
    else next.delete('follow');
    setSearchParams(next, { replace: false });
  };
  if (follow === 'me' && currentUser?.id) {
    return <TeamFollowUpPage scope="engineer" id={currentUser.id} onBack={() => setFollow(null)} />;
  }
  // A Section Head's own team; the server answers with its region and refuses anyone else.
  if (follow === 'team') {
    return <TeamFollowUpPage scope="team" onBack={() => setFollow(null)} />;
  }
  return (
    <EngineerQuotationBox
      onOpenFollowUp={() => setFollow('me')}
      onOpenTeam={() => setFollow('team')}
      page={page}
      waiting={<FlowCountersPanel token={jwtToken || ''} audience="TECHNICAL_OFFICE" />}
      shared={<SharedBoxTracking />}
    />
  );
};
