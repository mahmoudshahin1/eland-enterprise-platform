/**
 * WhatsApp channel for quotation notifications: prepared, not connected.
 *
 * No WhatsApp account exists yet. When one does, set WHATSAPP_NOTIFICATIONS=on with the provider's
 * settings and give `sendWhatsAppMessage` a real transport. Until then every call is a no-op that
 * reports `skipped`, so the rest of the path never depends on it.
 */

export interface WhatsAppMessage {
  /** The user account the message is for; the provider looks up the phone number later. */
  userAccountId: string;
  text: string;
  /** In-app link the message points to. */
  link?: string;
}

export type WhatsAppResult = { status: 'skipped'; reason: string } | { status: 'sent' } | { status: 'failed'; reason: string };

export interface WhatsAppTransport {
  send(message: WhatsAppMessage): Promise<void>;
}

let transport: WhatsAppTransport | null = null;

/** For the day a provider is chosen (and for tests). */
export function setWhatsAppTransport(next: WhatsAppTransport | null): void {
  transport = next;
}

export function whatsAppEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.WHATSAPP_NOTIFICATIONS || '').toLowerCase() === 'on' && transport !== null;
}

export async function sendWhatsAppMessage(message: WhatsAppMessage, env: NodeJS.ProcessEnv = process.env): Promise<WhatsAppResult> {
  if (!whatsAppEnabled(env) || !transport) return { status: 'skipped', reason: 'WhatsApp is not connected yet.' };
  try {
    await transport.send(message);
    return { status: 'sent' };
  } catch (err) {
    return { status: 'failed', reason: err instanceof Error ? err.message : String(err) };
  }
}
