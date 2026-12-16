import React, { useCallback, useEffect, useState } from 'react';
import { ErrorState } from '../ui/ErrorState';
import { useNavigate } from 'react-router-dom';
import { Clock, Eye, RefreshCw, Wrench } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { fetchEngineerMyWork } from '../../services/technicalOfficeV3ApiService';
import { safeCustomerDisplayName } from '../../domain/safeDisplayLabels';
import { UserIdentityText } from '../common/UserIdentityText';

export const TechnicalOfficeMyWorkS6: React.FC<{
  onOpenDesign?: (requestId: string) => void;
}> = ({ onOpenDesign }) => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<{ activeEditing: any[]; awaitingApprovalReadOnly: any[] } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!jwtToken) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchEngineerMyWork(jwtToken);
      setData({
        activeEditing: res.activeEditing || [],
        awaitingApprovalReadOnly: res.awaitingApprovalReadOnly || [],
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load My Work.');
    } finally {
      setLoading(false);
    }
  }, [jwtToken]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading && !data) {
    return <div className="eq-card eq-panel-pad text-[14px]">Loading assigned and delegated work...</div>;
  }

  return (
    <div className="space-y-5">
      {error && <ErrorState title="Your assigned work could not be loaded" message={error} next="Reload the page to try again." />}

      <section className="eq-card p-0">
        <header className="border-b border-[#ccdcec] px-4 py-3 flex items-center justify-between">
          <div>
            <h2 className="eq-h2">Active Editing Queue</h2>
            <p className="text-[12px] text-[#3373b5]">Assigned requests and active delegated work</p>
          </div>
          <button type="button" className="eq-btn2" onClick={() => void load()}>
            <RefreshCw className="h-3.5 w-3.5" aria-hidden /> Refresh
          </button>
        </header>
        <div className="divide-y divide-[#e6eef7]">
          {(data?.activeEditing || []).map((item) => (
            <div key={item.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    className="font-bold text-[#0050a2] hover:underline"
                    onClick={() => navigate(`/internal/technical-office/requests/${encodeURIComponent(item.id)}`)}
                  >
                    {item.requestNumber}
                  </button>
                  <span className="px-2 py-0.5 text-[11px] bg-[#f4f8fc] border border-[#ccdcec] text-[#0050a2]">
                    {item.displayStatus}
                  </span>
                  {item.isDelegated && (
                    <span className="px-2 py-0.5 text-[11px] bg-[#fff4eb] border border-[#f05335] text-[#f05335] font-semibold">
                      Delegated
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-black">
                  Customer: {safeCustomerDisplayName({ name: item.customerName })} · SLA: {item.sla?.elapsedHours ?? 0}h / 24h
                </p>
                {item.assignedToName && (
                  <UserIdentityText fullName={item.assignedToName} role={item.assignedToRole} jobTitle={item.assignedToJobTitle} />
                )}
              </div>
              <div className="flex items-center gap-2">
                {onOpenDesign && (
                  <button type="button" className="eq-btn2" onClick={() => onOpenDesign(item.id)}>
                    <Wrench className="h-3.5 w-3.5" aria-hidden /> Design Workbench
                  </button>
                )}
                {/* Item 10.2: one primary action per screen; opening a request is a row action. */}
                <button
                  type="button"
                  className="eq-btn2"
                  onClick={() => navigate(`/internal/technical-office/requests/${encodeURIComponent(item.id)}`)}
                >
                  Open Request
                </button>
              </div>
            </div>
          ))}
          {(data?.activeEditing || []).length === 0 && (
            <p className="p-6 text-center text-[13px] eq-muted">No active editing requests assigned or delegated to you.</p>
          )}
        </div>
      </section>

      <section className="eq-card p-0">
        <header className="border-b border-[#ccdcec] px-4 py-3 flex items-center gap-2">
          <Clock className="h-4 w-4 text-[#3373b5]" aria-hidden />
          <div>
            <h2 className="eq-h2">Submitted — awaiting Tech Lead approval</h2>
            <p className="text-[12px] text-[#3373b5]">Technical content is read-only until Tech Lead approval or return</p>
          </div>
        </header>
        <div className="divide-y divide-[#e6eef7]">
          {(data?.awaitingApprovalReadOnly || []).map((item) => (
            <div key={item.id} className="p-4 flex flex-wrap items-center justify-between gap-3 bg-[#f9fbfd]">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="font-bold text-[#0050a2]">{item.requestNumber}</span>
                  <span className="px-2 py-0.5 text-[11px] bg-[#f4f8fc] border border-[#ccdcec]">Read-Only</span>
                  {item.isDelegated && (
                    <span className="px-2 py-0.5 text-[11px] bg-[#fff4eb] border border-[#f05335] text-[#f05335]">
                      Delegated
                    </span>
                  )}
                </div>
                <p className="text-[13px] text-black">Customer: {safeCustomerDisplayName({ name: item.customerName })}</p>
              </div>
              <button
                type="button"
                className="eq-btn2"
                onClick={() => navigate(`/internal/technical-office/requests/${encodeURIComponent(item.id)}`)}
              >
                <Eye className="h-3.5 w-3.5" aria-hidden /> View Request (Read-Only)
              </button>
            </div>
          ))}
          {(data?.awaitingApprovalReadOnly || []).length === 0 && (
            <p className="p-5 text-center text-[13px] eq-muted">No submitted requests awaiting Tech Lead approval.</p>
          )}
        </div>
      </section>
    </div>
  );
};
