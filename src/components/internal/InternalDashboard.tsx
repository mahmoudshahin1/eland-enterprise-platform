import React, { useEffect, useState } from 'react';
import { INQUIRY_STAGE_LABELS, inquiryStageColorVar, type InquiryStage } from '../../domain/inquiryStage';
import { useNavigate } from 'react-router-dom';
import { InternalPortalTab } from '../../types';
import { fetchMyWorkflowTasks, type MyWorkflowTask } from '../../services/workflowApiService';
import { useAuth } from '../../context/AuthContext';
import { INTERNAL_NEW_INQUIRY_PATH, internalPathForTab } from '../../app/shellRoutes';
import {
  FileText,
  FilePlus2,
  FileCheck,
  Users,
  Wrench,
  AlertTriangle,
  Coins,
  FileSpreadsheet,
  BarChart3,
  TrendingUp,
  PieChart as PieChartIcon,
  Bell,
  Activity,
  ArrowUpRight,
  ShieldAlert,
} from 'lucide-react';
import {
  Card,
  StatCard,
  Button,
  Badge,
} from '../ui';
import {
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Tooltip,
} from 'recharts';

interface InternalDashboardProps {
  onNavigateTab: (tab: InternalPortalTab) => void;
}

export const InternalDashboard: React.FC<InternalDashboardProps> = ({ onNavigateTab }) => {
  const { jwtToken, currentUser, hasPermission } = useAuth();
  const navigate = useNavigate();
  const [kpis, setKpis] = useState<{
    activeCustomers: number;
    openInquiries: number;
    openQuotations: number;
    bomConflicts: number;
    unpricedRawMaterials: number;
    technicalOfficeRequests: number;
    pendingApprovals: number;
    inquiryByStatus: Array<{ status: string; count: number }>;
    inquiryByStage?: Array<{ stage: InquiryStage; count: number }>;
  } | null>(null);

  const [tasks, setTasks] = useState<MyWorkflowTask[]>([]);

  useEffect(() => {
    if (!jwtToken) return;
    fetch('/api/admin/platform/dashboard/kpis', {
      headers: { Authorization: `Bearer ${jwtToken}` },
    })
      .then((r) => r.json())
      .then((d) => setKpis(d.kpis || null))
      .catch(() => setKpis(null));
    void fetchMyWorkflowTasks(jwtToken).then(setTasks).catch(() => setTasks([]));
  }, [jwtToken]);

  // Item 9.2: the chart series are the five inquiry stages, in the same stage tints as the cards and
  // the status dots (one rule: src/domain/inquiryStage.ts). Cancelled inquiries have left the journey.
  const salesOrdersByStatus = (kpis?.inquiryByStage || [])
    .filter((row) => row.count > 0)
    .map((row) => ({
      name: INQUIRY_STAGE_LABELS[row.stage],
      value: row.count,
      color: inquiryStageColorVar(row.stage),
    }));

  const inquiryTotal = (kpis?.inquiryByStage || []).reduce((sum, row) => sum + row.count, 0);

  return (
    <div className="space-y-6">
      {tasks.length > 0 && (
        <Card className="p-4 border border-slate-200">
          <h2 className="text-sm font-bold text-slate-900 mb-2">My Tasks</h2>
          <ul className="space-y-1.5 text-xs text-slate-700">
            {tasks.slice(0, 8).map((task) => (
              <li key={task.id} className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  className="text-left hover:underline"
                  onClick={() =>
                    navigate(internalPathForTab('sales_quotations'), { state: { inquiryId: task.entityId } })
                  }
                >
                  {task.title}
                </button>
                <span className="font-mono text-slate-500">{task.currentStepCode}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {/* Internal home header (redesign: Main) */}
      <section className="relative overflow-hidden bg-[#0050a2] text-white px-[26px] py-6">
        <img
          src="/customer-home/hero-drums.jpg"
          alt=""
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-[0.22]"
        />
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <span className="block text-[12px] tracking-[0.14em] text-[#ccdcec]">INTERNAL WORKSPACE · HOME</span>
            <h1 className="mt-1 text-[30px] font-normal uppercase leading-tight text-white">
              Welcome back{currentUser?.fullName ? `, ${currentUser.fullName.split(' ')[0]}` : ''}
            </h1>
            <p className="mt-1.5 text-[15px] text-[#eef4fa] max-w-3xl">
              Sales, Technical Office, Costing, Production and Finance on one platform.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="eq-btn3" onClick={() => onNavigateTab('sales_quotations')}>
              <FileText className="h-4 w-4" aria-hidden />
              Quotations
            </button>
            {hasPermission('salesQuotations') && (
              <button type="button" className="eq-btn2" onClick={() => navigate(INTERNAL_NEW_INQUIRY_PATH)} data-testid="dashboard-new-inquiry">
                <FilePlus2 className="h-4 w-4" aria-hidden />
                New Quotation
              </button>
            )}
            <button type="button" className="eq-btn2" onClick={() => onNavigateTab('master_data')}>
              <FileSpreadsheet className="h-4 w-4" aria-hidden />
              Master data import
            </button>
            <button type="button" className="eq-btn2" onClick={() => onNavigateTab('reports_analytics')}>
              <BarChart3 className="h-4 w-4" aria-hidden />
              Reports
            </button>
          </div>
        </div>
      </section>

      {/* Live KPI metrics from PostgreSQL */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 sm:gap-4">
        <div className="h-full">
          <StatCard
            icon={FileText}
            label="Open Inquiries"
            value={kpis?.openInquiries ?? '—'}
            onViewAll={() => onNavigateTab('sales_quotations')}
          />
        </div>
        <div className="h-full">
          <StatCard
            icon={FileCheck}
            label="Open Quotations"
            value={kpis?.openQuotations ?? '—'}
            onViewAll={() => onNavigateTab('sales_quotations')}
          />
        </div>
        <div className="h-full">
          <StatCard
            icon={Users}
            label="Active Customers"
            value={kpis?.activeCustomers ?? '—'}
            onViewAll={() => onNavigateTab('master_data')}
          />
        </div>
        <div className="h-full">
          <StatCard
            icon={Wrench}
            label="TO Requests"
            value={kpis?.technicalOfficeRequests ?? '—'}
            onViewAll={() => onNavigateTab('technical_office')}
          />
        </div>
        <div className="h-full">
          <StatCard
            icon={AlertTriangle}
            label="BOM Conflicts"
            value={kpis?.bomConflicts ?? '—'}
            onViewAll={() => onNavigateTab('master_data')}
          />
        </div>
        <div className="h-full">
          <StatCard
            icon={Coins}
            label="Unpriced Materials"
            value={kpis?.unpricedRawMaterials ?? '—'}
            onViewAll={() => onNavigateTab('costing_pricing')}
          />
        </div>
      </div>

      {/* Main Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sales Orders by Status Donut */}
        <div className="lg:col-span-4">
          <Card
            title={
              <span className="flex items-center gap-2 uppercase tracking-wider text-xs">
                <PieChartIcon className="h-4 w-4 text-brand-600" />
                Inquiries by Stage
              </span>
            }
            className="h-full flex flex-col justify-between"
          >
            <div className="h-56 relative my-2">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={salesOrdersByStatus}
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={78}
                    paddingAngle={3}
                    dataKey="value"
                  >
                    {salesOrdersByStatus.map((entry, idx) => (
                      <Cell key={`c-${idx}`} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f2c5c',
                      borderRadius: '8px',
                      color: '#fff',
                      border: 'none',
                      fontSize: '12px',
                    }}
                  />
                </PieChart>
              </ResponsiveContainer>
              <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                <span className="text-2xl font-extrabold font-display text-slate-900">
                  {inquiryTotal || '—'}
                </span>
                <span className="text-[10px] text-slate-500 uppercase font-semibold tracking-wider">
                  Active inquiries
                </span>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs pt-3 border-t border-slate-100">
              {salesOrdersByStatus.map((s) => (
                <div key={s.name} className="flex items-center gap-2 bg-slate-50/60 p-1.5 rounded-none border border-slate-100">
                  <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                  <span className="text-slate-600 font-medium truncate text-[11px]">{s.name}:</span>
                  <span className="font-bold text-slate-900 ms-auto text-[11px] font-mono">{s.value}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
};
