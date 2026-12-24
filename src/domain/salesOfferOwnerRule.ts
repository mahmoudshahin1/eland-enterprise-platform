/**
 * B3 (Ehab's approval, 19 Dec): on a Sales quotation, Create draft, Price (and Price again), Issue and Create Sales
 * Order belong to the quotation's Sales owner. The legitimate exceptions kept are the ones the app already gives a
 * Sales manager (and a system administrator) over a quotation they do not own:
 * - the Sales workbench's Generate (Create draft) and Send (Issue): "the assigned Sales user or a Sales manager"
 *   (src/server/salesWorkbenchService.ts, MANAGER_ROLES and runQuotationStep);
 * - Record customer reply and Close as lost: "the quotation's Sales owner or a Sales manager", where a Sales manager
 *   includes a system administrator (src/domain/customerDecisionOnBehalf.ts, src/server/customerReplyOnBehalfService.ts);
 * - Copy to new version on the path (copyOnPathRefusedReason in src/domain/quotationFlow.ts);
 * - Change owner (canChangeSalesOwner in src/domain/quotationSalesOwner.ts).
 * Approve pricing is not here: it stays governed by D2 (never the owner or the pricer) and B4 (the quotation's region).
 * Pure rules: the server loads the owners and asks here; the screen shows what the server answered.
 */

import { normalizeRoleCodes } from './internalNavPolicy';

export type SalesOfferOwnerStep = 'CREATE_DRAFT' | 'PRICE' | 'ISSUE' | 'CREATE_SALES_ORDER' | 'SO_AMENDMENT' | 'RETURN_TO_COSTING';

const STEP_WORDS: Record<SalesOfferOwnerStep, string> = {
  CREATE_DRAFT: 'create the offer draft',
  PRICE: 'price the offer',
  ISSUE: 'issue the offer',
  RETURN_TO_COSTING: 'send the quotation back to Costing',
  CREATE_SALES_ORDER: 'create the Sales Order',
  SO_AMENDMENT: 'approve the Sales Order amendment',
};

/**
 * R13-10B (D5): approving a Sales Order Amendment is the Sales owner's alone. Unlike the steps above there is NO exception for a Sales manager or
 * a system administrator, and the rule covers every quotation that has a Sales owner (not only the Sales quotations of the D2 scope).
 */
export const OWNER_ONLY_STEPS: ReadonlySet<SalesOfferOwnerStep> = new Set<SalesOfferOwnerStep>(['SO_AMENDMENT']);

/** The one line the Sales screens show a user who may not make, price or issue this offer or create its Sales Order. */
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
  if (!OWNER_ONLY_STEPS.has(input.step) && salesOfferOwnerExempt(input.actor)) return null;
  if (input.ownerUserIds.includes(id)) return null;
  if (OWNER_ONLY_STEPS.has(input.step)) return "Only the quotation's Sales owner can approve the Sales Order amendment (not a Sales manager, another Sales representative, the Head of Sales or an administrator).";
  return `Only the quotation's Sales owner or a Sales manager can ${words}.`;
}

/** What the screens read: whether the rule covers this record, whether this user may act, and why not. */
export interface SalesOfferOwnerView {
  /** False when the rule does not cover this record (an Eland (VIP) or customer inquiry): the screen keeps its steps. */
  applies: boolean;
  canAct: boolean;
  refusedReason: string | null;
}

export const SALES_OFFER_OWNER_NOT_COVERED: SalesOfferOwnerView = { applies: false, canAct: true, refusedReason: null };

/**
 * The line a screen shows beside a Create draft, Price, Issue or Create Sales Order button the server would refuse,
 * or null when the button works (or the server did not say: it still checks on the step).
 */
export function salesOfferOwnerBlockedReason(view: SalesOfferOwnerView | null | undefined): string | null {
  if (!view || !view.applies || view.canAct) return null;
  return view.refusedReason?.trim() || SALES_OFFER_OWNER_ONLY;
}
