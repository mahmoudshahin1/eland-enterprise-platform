/**
 * B3 (Ehab's approval, 19 Dec): on a Sales quotation, Create draft, Price (and Price again), Issue and Create Sales
 * Order belong to the quotation's Sales owner. The legitimate exceptions are the ones the app already gives a Sales
 * manager over a quotation they do not own (Record customer reply, Close as lost, Copy to new version on the path,
 * the Sales workbench's Generate / Send): a Sales manager or a system administrator may act too. Approve pricing is
 * not here: it stays governed by D2 (never the owner or the pricer) and B4 (the quotation's region).
 * Pure rules: the server loads the owners and asks here; the screen shows what the server answered.
 */

import { normalizeRoleCodes } from './internalNavPolicy';

export type SalesOfferOwnerStep = 'CREATE_DRAFT' | 'PRICE' | 'ISSUE' | 'CREATE_SALES_ORDER';

const STEP_WORDS: Record<SalesOfferOwnerStep, string> = {
  CREATE_DRAFT: 'create the offer draft',
  PRICE: 'price the offer',
  ISSUE: 'issue the offer',
  CREATE_SALES_ORDER: 'create the Sales Order',
};

/** The one line the Sales screens show a Sales user who may not make, price or issue this offer. */
export const SALES_OFFER_OWNER_ONLY =
  "Only the quotation's Sales owner or a Sales manager creates, prices and issues this offer and creates its Sales Order.";

export interface SalesOfferOwnerActor {
  id?: string | null;
  roles?: readonly string[] | null;
  role?: string | null;
}

/** A Sales manager or a system administrator: the existing exceptions over a quotation they do not own. */
export function salesOfferOwnerExempt(actor: SalesOfferOwnerActor | null | undefined): boolean {
  if (!actor) return false;
  const roles = new Set(normalizeRoleCodes([...(actor.roles || []), actor.role || '']));
  return roles.has('SALES_MANAGER') || roles.has('SYSTEM_ADMINISTRATOR');
}

/**
 * Why this person may not take this step on this Sales quotation, or null when they may. Never fails open: a person
 * the server cannot name is refused, whatever their role.
 */
export function salesOfferOwnerRefusal(input: {
  step: SalesOfferOwnerStep;
  actor: SalesOfferOwnerActor | null | undefined;
  ownerUserIds: readonly string[];
}): string | null {
  const id = input.actor?.id || null;
  const words = STEP_WORDS[input.step];
  if (!id) return `We could not tell who you are. Sign in again to ${words}.`;
  if (salesOfferOwnerExempt(input.actor)) return null;
  if (input.ownerUserIds.includes(id)) return null;
  return `Only the quotation's Sales owner or a Sales manager can ${words}.`;
}
