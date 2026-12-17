import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { flowActorRoles } from '../../domain/quotationFlow';
import { AccessRestricted } from '../common/AccessRestricted';
import { PageHeader } from '../ui/PageHeader';
import { SalesDashboard } from './SalesDashboard';

/**
 * /internal/sales-dashboard: where Sales reps and Sales managers land (item 18). The company overview
 * stays at /internal for everyone.
 */
export const SalesDashboardPage: React.FC = () => {
  const { currentUser, hasPermission } = useAuth();
  const sales = flowActorRoles({ roles: currentUser?.roles || [], role: currentUser?.role || '' }).sales;
  if (!sales || !hasPermission('salesQuotations')) return <AccessRestricted moduleName="Sales dashboard" />;
  return (
    <div className="space-y-4">
      <PageHeader className="mb-0" title="Sales dashboard" />
      <SalesDashboard />
    </div>
  );
};
