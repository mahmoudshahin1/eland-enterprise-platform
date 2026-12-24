import React from 'react';
import { LoadingState } from '../ui/LoadingState';
import { useUiPilotR13 } from '../ui/pilot/useUiPilotR13';
import { TechnicalOfficeQuotationPage } from './TechnicalOfficeQuotationPage';
import { TechnicalOfficeQuotationPilot } from './TechnicalOfficeQuotationPilot';

/**
 * R13-11 (D9): the route's Technical Office quotation screen. The pilot design when the user's "New design" switch is on
 * (on by default for internal users, with the admin kill switch above it); the classic page, unchanged, when it is off,
 * and also when the switch could not be read. While the switch loads, the same loading text the classic page uses.
 */
export const TechnicalOfficeQuotationEntry: React.FC<{ inquiryId: string }> = ({ inquiryId }) => {
  const pilot = useUiPilotR13();
  if (pilot.loading) return <LoadingState text="Opening the quotation…" />;
  if (pilot.state?.enabled) return <TechnicalOfficeQuotationPilot inquiryId={inquiryId} />;
  return <TechnicalOfficeQuotationPage inquiryId={inquiryId} />;
};

export default TechnicalOfficeQuotationEntry;
