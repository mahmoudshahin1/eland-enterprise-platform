import React from 'react';
import { useAuth } from '../../../../context/AuthContext';
import { mayViewLineCostBreakdown } from '../../../../domain/lineCostingAccess';
import { isOrdinaryQuotation } from '../../../../domain/customerRequest';

/**
 * Mirrors the server's line costing rule (src/domain/lineCostingAccess.ts) on the configurator: a Sales representative
 * on a quotation Sales made does not get the line's costing section, so it neither shows nor calls the costing runs
 * (the server refuses them). Everyone else, and records Sales did not make, keep the section.
 */
export const LineCostingGate: React.FC<{ inquiryId?: string | null; commercialMetadata: unknown; children: React.ReactNode }> = ({ inquiryId, commercialMetadata, children }) => {
  const { currentUser, hasPermission } = useAuth();
  // Decided once the signed-in user is known, so the section never calls the server before the rule is read.
  if (!currentUser) return null;
  const shown = mayViewLineCostBreakdown(
    { roles: currentUser?.roles, role: currentUser?.role, hasCostingPricing: hasPermission('costingPricing') },
    isOrdinaryQuotation({ id: inquiryId, commercialMetadata })
  );
  return shown ? <>{children}</> : null;
};
