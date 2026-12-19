/**
 * Take ownership (B1): a Sales representative takes an unowned Sales quotation of their own region, without waiting
 * for a Sales manager's Change owner. Pure rule: the server loads the facts and asks here; the list row and the
 * quotation page show Take only when this allows it.
 */

export type TakeOwnershipRefusalCode = 'FORBIDDEN' | 'INVALID_STATE' | 'CONFLICT';

export interface TakeOwnershipFacts {
  /** The reader is a Sales representative (has the role). */
  isSalesRepresentative: boolean;
  /** The reader is a Sales manager or an administrator: they name the owner with Change owner instead. */
  canChangeOwner: boolean;
  /** Market regions of the reader's active Sales teams. */
  actorRegions: readonly string[];
  /** The quotation's market region, or null when it has none. */
  quotationRegion: string | null;
  /** The quotation's status (a cancelled or closed quotation is not taken). */
  status: string;
  /** A VIP (Eland) inquiry keeps its own flow and is never taken here. */
  vip: boolean;
  /** The quotation is on the Sales path (canJoinPath). */
  onSalesPath: boolean;
  /** Its Sales owners today (decideSalesOwners); empty when nobody owns it. */
  ownerUserIds: readonly string[];
}

export const TAKE_OWNERSHIP_REPS_ONLY = 'Only a Sales representative takes a quotation. A Sales manager uses Change owner.';
export const TAKE_OWNERSHIP_ALREADY_OWNED = 'This quotation already has a Sales owner. Ask your Sales manager to change the owner.';
export const TAKE_OWNERSHIP_NO_REGION = 'This quotation has no region yet. Ask your Sales manager to assign it.';
export const TAKE_OWNERSHIP_NO_TEAM = 'You are not in a Sales team of a region, so you cannot take quotations.';
export const TAKE_OWNERSHIP_OTHER_REGION = 'This quotation belongs to another region. Only its own region\'s Sales team takes it.';

/** Why the reader may not take this quotation, or null when they may. */
export function takeOwnershipRefusal(facts: TakeOwnershipFacts): { message: string; code: TakeOwnershipRefusalCode } | null {
  if (!facts.isSalesRepresentative || facts.canChangeOwner) return { message: TAKE_OWNERSHIP_REPS_ONLY, code: 'FORBIDDEN' };
  if (facts.vip) return { message: 'Eland (VIP) inquiries keep their own flow.', code: 'INVALID_STATE' };
  if (facts.status === 'CANCELLED' || facts.status === 'CLOSED') {
    return { message: `This quotation is ${facts.status.toLowerCase()}.`, code: 'INVALID_STATE' };
  }
  if (!facts.onSalesPath) return { message: 'This quotation is not on the Sales path.', code: 'INVALID_STATE' };
  if (facts.ownerUserIds.length > 0) return { message: TAKE_OWNERSHIP_ALREADY_OWNED, code: 'CONFLICT' };
  if (!facts.quotationRegion) return { message: TAKE_OWNERSHIP_NO_REGION, code: 'FORBIDDEN' };
  if (facts.actorRegions.length === 0) return { message: TAKE_OWNERSHIP_NO_TEAM, code: 'FORBIDDEN' };
  if (!facts.actorRegions.includes(facts.quotationRegion)) return { message: TAKE_OWNERSHIP_OTHER_REGION, code: 'FORBIDDEN' };
  return null;
}

/** Whether the reader's roles make them a Sales representative (role codes as the session carries them). */
export function isSalesRepresentative(actor: { roles?: readonly string[]; role?: string | null } | null | undefined): boolean {
  if (!actor) return false;
  return [...(actor.roles || []), actor.role || ''].some((r) => String(r).trim().toUpperCase().replace(/[\s-]+/g, '_') === 'SALES_REPRESENTATIVE');
}

/** The bell for the region's Sales managers: who took which quotation (it only informs). */
export function planTakeOwnershipNotices(input: {
  inquiryId: string;
  label: string;
  customerName: string | null;
  regionLabel: string | null;
  actorUserId: string;
  actorName: string;
  managerUserIds: readonly string[];
  link: string;
}): Array<{ userAccountId: string; title: string; message: string; eventCode: string; link: string }> {
  const customer = input.customerName ? ` for ${input.customerName}` : '';
  const region = input.regionLabel ? ` (${input.regionLabel})` : '';
  return [...new Set(input.managerUserIds)]
    .filter((id) => id !== input.actorUserId)
    .map((userAccountId) => ({
      userAccountId,
      title: `${input.actorName} took ${input.label}`,
      message: `${input.actorName} is now the Sales owner of ${input.label}${customer}${region}. Nobody owned it before.`,
      eventCode: 'SALES_OWNER_TAKEN',
      link: input.link,
    }));
}
