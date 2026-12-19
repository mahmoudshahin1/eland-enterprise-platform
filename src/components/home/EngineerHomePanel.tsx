import React from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { VIP_CABLES_PATH } from '../../domain/technicalOfficeTabs';
import { quotationFlowLinks } from '../../services/quotationFlowApiService';
import { ErrorState } from '../ui/ErrorState';
import { NeedsAttentionStrip } from '../dashboard/DashboardShell';
import { engineerBoxAttention } from '../dashboard/attentionModels';
import { engineerAttentionLink, engineerBoxLink } from '../dashboard/dashboardLinks';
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
  return (
    <section className="space-y-4" aria-label="Your work" data-testid="home-engineer">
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
