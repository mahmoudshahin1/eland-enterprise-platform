import React from 'react';
import type { CustomCableState } from '../../../domain/customCableWorkflow';
import { awaitsAssignment, canOfferTakeOrAssign } from '../../../domain/customCableQueueRules';

export interface VipCableAssignControlProps {
  state: CustomCableState;
  holderUserId: string | null;
  /** Tech Lead / supervisor / administrator (the server decides; this only mirrors it). */
  canAssign: boolean;
  engineers: ReadonlyArray<{ userId: string; name: string }>;
  /** GET /api/org/me or the engineer list is still loading: nothing is shown yet (no guessing). */
  loading: boolean;
  /** Why the user's scope or the engineer list could not be loaded. */
  error: string | null;
  busy: boolean;
  onAssign: (engineerUserId: string) => void;
}

/**
 * B1: an unheld VIP cable is assigned, never self-claimed (the server refuses Take for everyone). A Tech Lead or
 * supervisor picks the engineer; everyone else sees that the cable waits for assignment.
 */
export const VipCableAssignControl: React.FC<VipCableAssignControlProps> = ({ state, holderUserId, canAssign, engineers, loading, error, busy, onAssign }) => {
  if (!awaitsAssignment(state, holderUserId) || loading) return null;
  if (error) {
    return (
      <span role="alert" className="text-[12px] text-red-700" data-testid="vip-assign-error">
        {error}
      </span>
    );
  }
  if (canOfferTakeOrAssign(state, holderUserId, { canDistribute: canAssign }) && engineers.length > 0) {
    return (
      <select
        aria-label="Assign to engineer"
        data-testid="vip-assign"
        className="min-h-[36px] border border-[#0050a2] bg-white px-2 text-[13px] font-semibold text-[#0050a2]"
        value=""
        disabled={busy}
        onChange={(e) => {
          if (e.target.value) onAssign(e.target.value);
        }}
      >
        <option value="">Assign to…</option>
        {engineers.map((eng) => (
          <option key={eng.userId} value={eng.userId}>
            {eng.name}
          </option>
        ))}
      </select>
    );
  }
  return (
    <span className="text-[12px] text-slate-600" data-testid="vip-awaits-assignment">
      {canAssign ? 'No engineer of your teams is available to assign this cable to.' : 'Waiting for the Tech Lead or a supervisor to assign this cable.'}
    </span>
  );
};
