import React from 'react';
import { VipCableBuildPage } from './VipCableBuildPage';
import { VipCustomCablesList } from './VipCustomCablesList';

export interface VipCustomCablesWorkspaceProps {
  token: string;
  /** The open build page (an inquiry id, or `request:<id>`); null shows the list. */
  groupKey: string | null;
  onOpenGroup: (groupKey: string | null) => void;
  onOpenRelease?: (requestId: string) => void;
}

/** VIP Custom Cables: the list grouped by inquiry, or one inquiry's build page. */
export const VipCustomCablesWorkspace: React.FC<VipCustomCablesWorkspaceProps> = ({ token, groupKey, onOpenGroup, onOpenRelease }) =>
  groupKey ? (
    <VipCableBuildPage token={token} groupKey={groupKey} onBack={() => onOpenGroup(null)} onOpenRelease={onOpenRelease} />
  ) : (
    <VipCustomCablesList token={token} onOpen={(key) => onOpenGroup(key)} />
  );
