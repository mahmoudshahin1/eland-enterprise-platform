import React from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { flowRolesOf } from './ToFlowModel';
import { EngineerQuotationBox } from './EngineerQuotationBox';
import { TechnicalOfficeAssignScreen } from './TechnicalOfficeAssignScreen';
import { TeamFollowUpPage } from '../dashboard/TeamFollowUpPage';

export { BOX_REFRESH_MS, boxColumns } from './EngineerQuotationBox';

/**
 * The Technical Office "quotations" tab. The manager sees the Assign screen (Sales quotations and VIP
 * requests together, items 1, 19, 34); an engineer sees the engineer box with their own work at a
 * glance (items 15, 17). `?follow=me` opens the engineer's own follow-up page (item 32).
 */
export const TechnicalOfficeQuotationBox: React.FC = () => {
  const { currentUser } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();
  const roles = flowRolesOf(currentUser);
  if (roles.technicalOfficeManager) return <TechnicalOfficeAssignScreen />;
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
  return <EngineerQuotationBox onOpenFollowUp={() => setFollow('me')} />;
};
