import React from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../../context/AuthContext';
import { PageHeader } from '../../ui/PageHeader';
import { VipCustomCablesWorkspace } from './VipCustomCablesWorkspace';

export const VIP_CABLES_PATH = '/internal/technical-office/vip-cables';

/** The path of one inquiry's build page (an inquiry id, or `request:<id>`). */
export function vipCableBuildPath(groupKey: string): string {
  return `${VIP_CABLES_PATH}/${encodeURIComponent(groupKey)}`;
}

/**
 * Routes `/internal/technical-office/vip-cables` (the list) and `/internal/technical-office/vip-cables/:groupKey`
 * (one inquiry's build page).
 */
export const VipCustomCablesRoute: React.FC = () => {
  const { jwtToken } = useAuth();
  const navigate = useNavigate();
  const { groupKey } = useParams<{ groupKey?: string }>();
  return (
    <div className="space-y-4">
      {!groupKey && (
        <PageHeader
          className="mb-0"
          breadcrumbs={[{ label: 'Technical Office' }, { label: 'VIP Custom Cables' }]}
          title="VIP Custom Cables"
          description="Eland customer cables to build, one page per inquiry."
        />
      )}
      <VipCustomCablesWorkspace
        token={jwtToken || ''}
        groupKey={groupKey || null}
        onOpenGroup={(key) => navigate(key ? vipCableBuildPath(key) : VIP_CABLES_PATH)}
        onOpenRelease={(id) => navigate(`/internal/technical-office/requests/${encodeURIComponent(id)}`)}
      />
    </div>
  );
};
