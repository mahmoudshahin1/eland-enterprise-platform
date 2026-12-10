import React, { useEffect, useState } from 'react';
import { AlertTriangle, Coins, FileCheck, FileText } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DashboardStatCard } from '../common/DashboardStatCard';

type Kpis = {
  openInquiries: number;
  openQuotations: number;
  bomConflicts: number;
  unpricedRawMaterials: number;
};

export const ReportsAnalytics: React.FC = () => {
  const { jwtToken } = useAuth();
  const [kpis, setKpis] = useState<Kpis | null>(null);

  useEffect(() => {
    if (!jwtToken) return;
    fetch('/api/admin/platform/dashboard/kpis', {
      headers: { Authorization: `Bearer ${jwtToken}` },
    })
      .then((r) => r.json())
      .then((d) => setKpis(d.kpis || null))
      .catch(() => setKpis(null));
  }, [jwtToken]);

  return (
    <div className="space-y-6">
      <div className="bg-white border border-[#ccdcec] px-[22px] py-[18px]">
        <span className="block text-[12px] tracking-[0.14em] uppercase text-[#3373b5]">
          REPORT_RUNTIME_WHITELIST_MVP
        </span>
        <h1 className="eq-h1 mt-1">Reports &amp; Analytics</h1>
        <p className="text-[15px] text-black mt-1.5 max-w-4xl">
          There is no Power BI embed and no arbitrary query engine. Governed reports run as whitelist
          aggregations only (counts). Cost, metal, and LME fields are excluded. Live counts below are
          PostgreSQL KPIs for authorized internal users.
        </p>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <DashboardStatCard icon={FileText} label="Open inquiries" value={kpis?.openInquiries ?? '—'} />
        <DashboardStatCard icon={FileCheck} label="Open quotations" value={kpis?.openQuotations ?? '—'} />
        <DashboardStatCard icon={AlertTriangle} label="BOM conflicts" value={kpis?.bomConflicts ?? '—'} />
        <DashboardStatCard icon={Coins} label="Unpriced materials" value={kpis?.unpricedRawMaterials ?? '—'} />
      </div>
    </div>
  );
};
