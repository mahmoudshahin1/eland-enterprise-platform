import React from 'react';
import type { SalesRequestDto } from '../../services/salesWorkbenchApiService';
import { Button } from '../ui/Button';

interface Props {
  request: SalesRequestDto;
  salesUsers: Array<{ userId: string; name: string }>;
  busy: boolean;
  onAssign: (userId: string) => void;
  onTake: () => void;
  onRelease: () => void;
}

/** Row / card actions. Assign and Take exist only while the request is unassigned; Release only for the holder or a manager. */
export const SalesRowActions: React.FC<Props> = ({ request, salesUsers, busy, onAssign, onTake, onRelease }) => {
  const { actions } = request;
  return (
    <div className="flex flex-wrap items-center gap-2" onClick={(e) => e.stopPropagation()}>
      {actions.canAssign && (
        <select
          aria-label={`Assign ${request.inquiryNumber} to`}
          className="eq-input max-w-[170px]"
          value=""
          disabled={busy}
          onChange={(e) => e.target.value && onAssign(e.target.value)}
        >
          <option value="">Assign to...</option>
          {salesUsers.map((u) => (
            <option key={u.userId} value={u.userId}>
              {u.name}
            </option>
          ))}
        </select>
      )}
      {actions.canTake && (
        <Button variant="secondary" disabled={busy} onClick={onTake}>
          Take
        </Button>
      )}
      {actions.canRelease && (
        <Button variant="secondary" disabled={busy} onClick={onRelease}>
          Release
        </Button>
      )}
    </div>
  );
};
