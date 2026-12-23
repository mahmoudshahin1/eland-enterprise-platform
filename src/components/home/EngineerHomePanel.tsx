import React from 'react';
import { useNavigate } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { VIP_CABLES_PATH } from '../../domain/technicalOfficeTabs';
import { quotationFlowLinks } from '../../services/quotationFlowApiService';
import { ErrorState } from '../ui/ErrorState';
import { useUiPilotR13 } from '../ui/pilot';
import { NeedsAttentionStrip } from '../dashboard/DashboardShell';
import { engineerBoxAttention } from '../dashboard/attentionModels';
import { engineerAttentionLink, engineerBoxLink } from '../dashboard/dashboardLinks';
import { EngineerLook } from '../dashboard/look/EngineerLook';
import { useEngineerDashboard } from '../dashboard/useDashboardData';
import { EngineerAtAGlance, EngineerBoxCards } from '../quotation-flow/EngineerBoxCards';

/** The engineer's follow-up page, opened from the box (item 32). */
const MY_FOLLOW_UP = '/internal/technical-office?tab=quotations&follow=me';

/**
 * A Technical Office engineer's home (R5): what needs them first (mine late, mine close to the limit, VIP requests
 * with them), the box's six cards, each opening the box on that card, and their own work at a glance.
 */
export const EngineerHomePanel: React.FC = () => {
  const navigate = useNavigate();
  const { currentUser } = useAuth();
  const stats = useEngineerDashboard();
  const s = stats.data;
  const pilot = useUiPilotR13();
  // R13-15: with the "New design" switch on, the new look (the same figures, plus Finished, Pending and Late).
  if (pilot.loading) return null;
  if (pilot.state?.enabled) return <EngineerLook stats={stats} />;
  return (
    <section className="space-y-4" aria-label="Your work" data-testid="home-engineer">
      <div className="flex justify-end">
        <button type="button" className="eq-btn2" onClick={() => void stats.refresh()} disabled={stats.loading} data-testid="home-engineer-refresh">
          <RefreshCw className={`h-3.5 w-3.5 ${stats.loading ? 'animate-spin motion-reduce:animate-none' : ''}`} aria-hidden /> Refresh
        </button>
      </div>
      {stats.error && <ErrorState title="Your counts could not be loaded" message={stats.error} next="Press Refresh to try again." />}
      {s && <NeedsAttentionStrip items={engineerBoxAttention(s).map((a) => ({ ...a, onPick: () => navigate(engineerAttentionLink(a.target, currentUser?.id)) }))} />}
      <EngineerBoxCards stats={s} cardProps={(card) => ({ onViewAll: () => navigate(engineerBoxLink(card)), viewAllLabel: 'Open list' })} />
      {s && (
        <EngineerAtAGlance
          stats={s}
          onOpenOldest={(inquiryId) => navigate(quotationFlowLinks.technicalOffice(inquiryId))}
          onOpenVip={() => navigate(VIP_CABLES_PATH)}
          onOpenFollowUp={() => navigate(MY_FOLLOW_UP)}
        />
      )}
    </section>
  );
};
