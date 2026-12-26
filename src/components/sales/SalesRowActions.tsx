import React from 'react';
import type { SalesRequestDto } from '../../services/salesWorkbenchApiService';
import { BTN_PRIMARY, BTN_SECONDARY } from '../custom-cable/customCableButtonStyles';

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
    <div className="flex flex-wrap items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      {actions.canAssign && (
        <select
          aria-label={`Assign ${request.inquiryNumber} to`}
          className="h-9 rounded-field border border-slate-300 bg-white px-2 text-[11px]"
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
        <button type="button" className={BTN_PRIMARY} disabled={busy} onClick={onTake}>
          Take
        </button>
      )}
      {actions.canRelease && (
        <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={onRelease}>
          Release
        </button>
      )}
    </div>
  );
};
