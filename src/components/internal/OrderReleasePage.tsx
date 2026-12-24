import React, { lazy } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { orderReleaseStageForRoles } from '../../domain/internalNavPolicy';

const OrderReleaseWorkspace = lazy(() => import('../fulfillment/OrderReleaseWorkspace'));
const CrmFinanceView = lazy(() => import('../crm/module/CrmFinanceView').then((m) => ({ default: m.CrmFinanceView })));

/**
 * /internal/order-release: one release page for Sales, Finance and Planning (Production and Finance views
 * merged in, feedback item 29). It opens on the stage the role works; Finance also keeps the customer credit
 * data that the financial release reads (formerly on the Finance page).
 */
export const OrderReleasePage: React.FC = () => {
  const { currentUser, hasPermission } = useAuth();
  const [searchParams] = useSearchParams();
  const roleStage = orderReleaseStageForRoles([...(currentUser?.roles || []), currentUser?.role || '']);
  const initialStage = searchParams.get('stage') ? undefined : roleStage ?? undefined;
  return (
    <div className="space-y-5">
      <OrderReleaseWorkspace initialStage={initialStage} />
      {hasPermission('financeCollections') && (
        <section className="eq-card p-0" aria-label="Customer finance data">
          <header className="border-b border-[#ccdcec] px-4 py-3">
            <h2 className="eq-h2">Customer finance data (credit &amp; overdue)</h2>
            <p className="text-[13px] text-[#3373b5]">The financial release reads the latest credit limit and overdue amount from here.</p>
          </header>
          <div className="p-4">
            <CrmFinanceView />
          </div>
        </section>
      )}
    </div>
  );
};
