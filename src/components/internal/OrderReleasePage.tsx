import React, { lazy, useState } from 'react';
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
  const [orderOpen, setOrderOpen] = useState(false);
  return (
    <div className="space-y-5">
      <OrderReleaseWorkspace initialStage={initialStage} onOrderOpen={setOrderOpen} />
      {hasPermission('financeCollections') && !orderOpen && (
        <section className="space-y-3" aria-label="Customer finance data">
          <header>
            <h2 className="eq-h2">Customer finance data (credit &amp; overdue)</h2>
            <p className="eq-muted">The financial release reads the latest credit limit and overdue amount from here.</p>
          </header>
          <CrmFinanceView />
        </section>
      )}
    </div>
  );
};
