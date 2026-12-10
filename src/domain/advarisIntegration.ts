/**
 * Advaris Integration & Outbox Abstraction for VIP Flow (Phase 3A).
 * Note: There is NO live HTTP connection to Advaris (status remains NOT_CONNECTED).
 *
 * NOT DURABLE: the queue below is an in-process Map and is lost on server restart.
 * NOT WIRED: no caller uses this adapter yet; there is no Advaris API spec.
 * A persistent outbox table and the real transport wait for the Advaris specification.
 */

export type AdvarisOutboxState = 'QUEUED' | 'SENT' | 'FAILED';

export interface VipAdvarisOfferPayload {
  inquiryId: string;
  inquiryNumber: string;
  customerId: string;
  customerCode?: string;
  customerName?: string;
  cableMaterialNumber: string;
  cableDescription: string;
  totalLengthMeters: number;
  currency: string;
  copperRateUsdMt?: number;
  aluminumRateUsdMt?: number;
  totalOfferAmount: number;
  totalPriceUsd?: number;
  unitPricePerMeter: number;
  drumType?: string;
  drumCount?: number;
  containerType?: string;
  submittedAt: string;
  items?: Array<{
    materialNumber: string;
    description: string;
    quantityMeters: number;
    unitPrice: number;
    drumType?: string;
    drumCount?: number;
  }>;
}

export interface AdvarisOutboxEntry {
  id: string;
  inquiryId: string;
  state: AdvarisOutboxState;
  payload: VipAdvarisOfferPayload;
  attemptCount: number;
  lastAttemptAt?: string;
  errorMessage?: string;
  externalReference?: string;
  createdAt: string;
  updatedAt: string;
}

export interface IAdvarisOutboxAdapter {
  submitOfferToOutbox(payload: VipAdvarisOfferPayload): Promise<{
    ok: boolean;
    outboxId: string;
    state: AdvarisOutboxState;
    message: string;
  }>;
}

/**
 * Standard In-Memory / Decoupled Outbox Adapter.
 * Does not make external HTTP requests (No live Advaris API spec exists).
 */
export class DecoupledAdvarisOutboxAdapter implements IAdvarisOutboxAdapter {
  private static outboxQueue: Map<string, AdvarisOutboxEntry> = new Map();

  async submitOfferToOutbox(payload: VipAdvarisOfferPayload): Promise<{
    ok: boolean;
    outboxId: string;
    state: AdvarisOutboxState;
    message: string;
  }> {
    const outboxId = `adv-outbox-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const now = new Date().toISOString();

    const entry: AdvarisOutboxEntry = {
      id: outboxId,
      inquiryId: payload.inquiryId,
      state: 'QUEUED',
      payload,
      attemptCount: 0,
      createdAt: now,
      updatedAt: now,
    };

    DecoupledAdvarisOutboxAdapter.outboxQueue.set(outboxId, entry);

    return {
      ok: true,
      outboxId,
      state: 'QUEUED',
      message: `Offer successfully enqueued to Advaris Outbox (Tracking ID: ${outboxId}). Integration status: NOT_CONNECTED (Awaiting external queue processor).`,
    };
  }

  static getQueue(): AdvarisOutboxEntry[] {
    return Array.from(this.outboxQueue.values());
  }

  static getEntry(id: string): AdvarisOutboxEntry | undefined {
    return this.outboxQueue.get(id);
  }
}

export const defaultAdvarisOutboxAdapter = new DecoupledAdvarisOutboxAdapter();
