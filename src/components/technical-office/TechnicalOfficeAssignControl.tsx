import React, { useState } from 'react';
import { NavIcon } from '../layout/navIcons';
import { ROW_MENU_ITEM, RowMenu } from '../ui/RowMenu';
import { assignCustomCableRequestApi } from '../../services/customCableRequestApiService';

/**
 * Item 12: the one Assign control. The dispatch queue (S2), the dashboard (S1) and the request page (S3)
 * all use it, so assigning reads and works the same everywhere (the same API call as before).
 */
export interface AssignableEngineer {
  id: string;
  fullName: string;
}

export function useAssignRequest(token: string | null, onAssigned?: () => void | Promise<unknown>) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const assign = async (requestId: string, engineerId: string, label?: string) => {
    if (!engineerId) {
      setError('Select an engineer before assigning.');
      return false;
    }
    setBusyId(requestId);
    setError(null);
    setNotice(null);
    try {
      await assignCustomCableRequestApi(token, requestId, engineerId);
      setNotice(`${label || 'Request'} assigned.`);
      await onAssigned?.();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Assignment failed.');
      return false;
    } finally {
      setBusyId(null);
    }
  };

  return { assign, busyId, error, notice, setError, setNotice };
}

export const TechnicalOfficeAssignControl: React.FC<{
  requestId: string;
  requestLabel: string;
  engineers: AssignableEngineer[];
  currentAssigneeId?: string | null;
  busy?: boolean;
  /** "Assign" when unassigned, "Reassign" otherwise. */
  onAssign: (engineerId: string) => void | Promise<unknown>;
  compact?: boolean;
  /** The request page's one primary action while the request is unassigned. */
  primary?: boolean;
}> = ({ requestId, requestLabel, engineers, currentAssigneeId, busy, onAssign, compact = true, primary = false }) => {
  const [engineerId, setEngineerId] = useState('');
  const verb = currentAssigneeId ? 'Reassign' : 'Assign';
  // On a row: one button, as drawn, that opens the engineers; picking one assigns.
  if (compact) {
    return (
      <span data-row-click="ignore" data-testid={`assign-control-${requestId}`}>
        <RowMenu
          label={`${verb} engineer for ${requestLabel}`}
          textClassName={`whitespace-nowrap ${currentAssigneeId ? '' : '!border-transparent !bg-tint'}`}
          text={
            <>
              <NavIcon name="user" className="h-[18px] w-[18px]" /> {busy ? 'Assigning…' : verb}
            </>
          }
        >
          {engineers
            .filter((eng) => eng.id !== currentAssigneeId)
            .map((eng) => (
              <button key={eng.id} type="button" role="menuitem" className={ROW_MENU_ITEM} disabled={busy} onClick={() => void onAssign(eng.id)}>
                {eng.fullName}
              </button>
            ))}
        </RowMenu>
      </span>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5" data-row-click="ignore" data-testid={`assign-control-${requestId}`}>
      <select
        aria-label={`${verb} engineer for ${requestLabel}`}
        className="border border-line bg-white px-2.5 py-1.5 text-[13px]"
        value={engineerId}
        onChange={(e) => setEngineerId(e.target.value)}
      >
        <option value="">{verb} to...</option>
        {engineers
          .filter((eng) => eng.id !== currentAssigneeId)
          .map((eng) => (
            <option key={eng.id} value={eng.id}>
              {eng.fullName}
            </option>
          ))}
      </select>
      <button
        type="button"
        className={primary ? 'eq-btn' : 'eq-btn2'}
        disabled={busy || !engineerId}
        onClick={async () => {
          await onAssign(engineerId);
          setEngineerId('');
        }}
      >
        {verb}
      </button>
    </div>
  );
};
