import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Coins, Cpu, DollarSign, Factory, FileSpreadsheet, LifeBuoy, ShieldCheck, Truck, type LucideIcon } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { internalPathForTab } from '../../app/shellRoutes';
import type { InternalPortalTab, ModulePermissions } from '../../types';
import { fetchCustomerServiceSummary } from '../../services/customerServiceApiService';
import { PageHeader } from '../ui';

type Dept = {
  id: string;
  name: string;
  icon: LucideIcon;
  purpose: string;
  permission: keyof ModulePermissions;
  links: Array<{ label: string; tab: InternalPortalTab }>;
  countKey?: 'tcrOpen' | 'casesOpen';
  countLabel?: string;
};

const DEPARTMENTS: Dept[] = [
  {
    id: 'sales',
    name: 'Sales',
    icon: FileSpreadsheet,
    purpose: 'Inquiries, quotations, customer decisions and sales orders.',
    permission: 'salesQuotations',
    links: [
      { label: 'Sales quotations', tab: 'sales_quotations' },
      { label: 'Sales orders', tab: 'sales_orders' },
      { label: 'CRM', tab: 'crm' },
    ],
  },
  {
    id: 'technical',
    name: 'Technical Office',
    icon: Cpu,
    purpose: 'Custom cable requests (TCR): review, design, assign an existing cable or release a new one.',
    permission: 'technicalOffice',
    links: [
      { label: 'Technical Office', tab: 'technical_office' },
      { label: 'Cable parameters', tab: 'cable_configurator' },
    ],
    countKey: 'tcrOpen',
    countLabel: 'open requests',
  },
  {
    id: 'service',
    name: 'Customer Service',
    icon: LifeBuoy,
    purpose: 'Complaints and support cases from the portal and the support chat.',
    permission: 'salesQuotations',
    links: [{ label: 'Customer service desk', tab: 'customer_service' }],
    countKey: 'casesOpen',
    countLabel: 'cases to handle',
  },
  {
    id: 'costing',
    name: 'Costing',
    icon: DollarSign,
    purpose: 'Raw material and metal prices, BOM and scrap, pricing rules and costing readiness.',
    permission: 'costingPricing',
    links: [{ label: 'Costing configuration', tab: 'costing_pricing' }],
  },
  {
    id: 'production',
    name: 'Production',
    icon: Factory,
    purpose: 'Orders released for production planning and progress.',
    permission: 'ordersProduction',
    links: [{ label: 'Production monitoring', tab: 'orders_production' }],
  },
  {
    id: 'logistics',
    name: 'Logistics',
    icon: Truck,
    purpose: 'Container studies, dispatch and shipping cost.',
    permission: 'ordersProduction',
    links: [{ label: 'Logistics & dispatch', tab: 'shipments_logistics' }],
  },
  {
    id: 'finance',
    name: 'Finance',
    icon: Coins,
    purpose: 'Order release checks, invoices and collections.',
    permission: 'financeCollections',
    links: [{ label: 'Finance & collections', tab: 'finance_collections' }],
  },
  {
    id: 'admin',
    name: 'Administration',
    icon: ShieldCheck,
    purpose: 'Users, roles and permissions, customers and master data.',
    permission: 'userManagement',
    links: [
      { label: 'Administration', tab: 'user_management' },
      { label: 'Master data', tab: 'master_data' },
    ],
  },
];

/** One entry point per department. Opens the existing modules; adds no new business rules. */
export function DepartmentWorkspaces() {
  const { hasPermission, jwtToken } = useAuth();
  const navigate = useNavigate();
  const [counts, setCounts] = useState<{ tcrOpen?: number; casesOpen?: number }>({});

  useEffect(() => {
    if (!jwtToken) return;
    if (hasPermission('salesQuotations')) {
      void fetchCustomerServiceSummary(jwtToken)
        .then((s) => setCounts((c) => ({ ...c, casesOpen: s.open + s.inProgress })))
        .catch(() => undefined);
    }
    if (hasPermission('technicalOffice')) {
      void fetch('/api/technical-office/requests', { headers: { Authorization: `Bearer ${jwtToken}` } })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { requests?: Array<{ canonicalStatus: string }> } | null) => {
          if (!d?.requests) return;
          const open = d.requests.filter((r) => ['DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED'].includes(r.canonicalStatus)).length;
          setCounts((c) => ({ ...c, tcrOpen: open }));
        })
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jwtToken]);

  return (
    <div className="space-y-4">
      <PageHeader title="Department Workspaces" description="Each department's work in one place. Tiles you have no access to are shown greyed out." />
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {DEPARTMENTS.map((d) => {
          const allowed = hasPermission(d.permission);
          const n = d.countKey ? counts[d.countKey] : undefined;
          return (
            <section
              key={d.id}
              aria-label={d.name}
              className={`flex flex-col gap-3 border border-slate-200 border-t-4 bg-white p-4 ${allowed ? 'border-t-brand-500' : 'border-t-slate-300 opacity-60'}`}
            >
              <div className="flex items-start justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 font-semibold text-brand-700">
                  <d.icon className="h-5 w-5" aria-hidden /> {d.name}
                </h2>
                {allowed && n != null ? (
                  <span className="text-right"><span className="block text-2xl text-slate-900">{n}</span><span className="text-[11px] text-slate-500">{d.countLabel}</span></span>
                ) : null}
              </div>
              <p className="text-sm text-slate-700">{d.purpose}</p>
              <div className="mt-auto flex flex-wrap gap-2">
                {d.links.map((l) => (
                  <button
                    key={l.tab}
                    type="button"
                    disabled={!allowed}
                    onClick={() => navigate(internalPathForTab(l.tab))}
                    className="border border-brand-500 px-3 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 disabled:cursor-not-allowed disabled:border-slate-300 disabled:text-slate-400"
                  >
                    {l.label}
                  </button>
                ))}
              </div>
              {!allowed ? <p className="text-[11px] text-slate-500">No access with your role.</p> : null}
            </section>
          );
        })}
      </div>
    </div>
  );
}
