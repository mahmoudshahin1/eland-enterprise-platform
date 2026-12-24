/**
 * Three details a customer's pages do not show (owner's answers of 24 Dec 2026, 3F questions 8, 9 and 10; docs/handoff/R13-20.md):
 *  - the shipping rate on the container study page: hidden from an ordinary customer; a VIP customer keeps it, as every price of theirs;
 *  - the number reserved for an offer that is not issued yet: "Draft", for every customer;
 *  - in the activity list, who in our company acted and the steps of our own work: hidden from every customer.
 * Internal readers get everything as it is.
 */
import type { CustomerContainerStudyVisibility } from '../domain/financialOfferCustomerProjection';
import { customerOfferNumberLabel, type OfferNumberCarrier } from '../domain/quotationDraftNumber';
import type { RequestActor } from './auth';
import { isInternalActor, isVipCustomer } from './commercialProjection';
import { getPrisma } from './db';

/** Not known to be internal or VIP means an ordinary customer. */
const isOrdinaryCustomer = (actor: RequestActor) => !isInternalActor(actor) && !isVipCustomer(actor);

/** The shipment status of an inquiry: the rate of a container and its line go. The shipment total stays: it is the shipping charge of the offer itself. */
export function shipmentStatusFor(actor: RequestActor, view: CustomerContainerStudyVisibility): CustomerContainerStudyVisibility {
  if (!isOrdinaryCustomer(actor)) return view;
  return {
    ...view,
    groups: view.groups.map((group) => ({ ...group, containers: group.containers.map((row) => ({ ...row, rate: null, total: null })) })),
  };
}

/** The container study workspace: the packing stays, the shipping cost goes. */
export function containerWorkspaceFor<T extends object>(actor: RequestActor, workspace: T): T {
  return isOrdinaryCustomer(actor) ? { ...workspace, shippingCostFinancial: null } : workspace;
}

/** An offer as the customer names it: its number once issued, "Draft" before. */
export function offerWithCustomerNumber<T extends OfferNumberCarrier>(actor: RequestActor, offer: T): T {
  return isInternalActor(actor) ? offer : { ...offer, quotationNumber: customerOfferNumberLabel(offer) };
}

/** What happened to the customer's own inquiry. An action that is not named here is a step of our own work, so a new one is hidden until it is named. */
const CUSTOMER_ACTIONS: readonly string[] = [
  'CREATE', 'UPDATE', 'SUBMIT', 'SEND_TO_SALES', 'CONFIRM_DRUM_SCHEDULE', 'V2_CREATE', 'V2_LINE_CREATE',
  'STATUS_CHANGE', 'VERSION_CREATED', 'VERSION_SUPERSEDED', 'REVISION_CREATED', 'COPIED_TO_NEW_VERSION', 'REVISION_DISCARDED', 'INQUIRY_COPIED', 'INQUIRY_APPROVED',
  'CANCEL', 'CANCELED', 'CANCEL_REQUESTED', 'CANCEL_REQUEST_CONFIRMED', 'CANCEL_REQUEST_DECLINED',
];
/** Who acted, when it was one of us. */
export const OUR_TEAM = 'Energya';

export interface ActivityEvent { action: string; actorId?: string | null; actorName?: string | null; message?: string | null }

/** `customerUserIds`: the actors that are customer accounts; they keep their name. A name with no known customer account behind it is one of ours. */
export function activityWithoutStaff<T extends ActivityEvent>(events: T[], customerUserIds: ReadonlySet<string>): T[] {
  return events.flatMap((event) => {
    if (!CUSTOMER_ACTIONS.includes(event.action)) return [];
    if (event.actorId && customerUserIds.has(event.actorId)) return [event];
    // A file one of us attached may be internal: the file list decides which ones a customer sees.
    if (event.action === 'CREATE' && event.message?.startsWith('Attached ')) return [];
    return [{ ...event, ...('actorId' in event ? { actorId: null } : {}), ...(event.actorName ? { actorName: OUR_TEAM } : {}) }];
  });
}

export async function activityFor<T extends ActivityEvent>(actor: RequestActor, events: T[]): Promise<T[]> {
  if (isInternalActor(actor)) return events;
  const ids = [...new Set(events.flatMap((event) => event.actorId ?? []))];
  const customers = ids.length ? await getPrisma()!.userAccount.findMany({ where: { id: { in: ids }, userType: 'customer' }, select: { id: true } }) : [];
  return activityWithoutStaff(events, new Set(customers.map((user) => user.id)));
}
