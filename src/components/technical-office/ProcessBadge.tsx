import React from 'react';
import { Badge } from '../ui/Badge';

/** VIP / Standard marker of a request (an em dash for requests created before the process snapshot). */
export const ProcessBadge: React.FC<{ processCode: string | null | undefined }> = ({ processCode }) => {
  if (processCode === 'VIP_FAST_TRACK') return <Badge tone="info">VIP</Badge>;
  if (processCode === 'STANDARD_WORKFLOW') return <Badge>Standard</Badge>;
  return <span className="text-[13px] text-muted">—</span>;
};
