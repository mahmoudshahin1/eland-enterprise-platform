/**
 * Adverse (C2) as a cable data source: prepared, not connected.
 *
 * The Technical Office will one day read cable data (description, cores, size, diameter, weight) from
 * Adverse/C2. Today the Cable Master in this app is the only source. This interface is where the link
 * goes: set ADVERSE_CABLE_SOURCE=on and register a client with `setAdverseCableClient`. Until then
 * `lookupAdverseCable` answers `not_connected` and screens keep using the Cable Master.
 */

export interface AdverseCableRecord {
  itemCode: string;
  description: string;
  description2?: string | null;
  voltage?: string | null;
  conductorMaterial?: string | null;
  size?: string | null;
  cores?: string | null;
  colorCoding?: string | null;
  diameterMm?: number | null;
  weightKgPerKm?: number | null;
}

export interface AdverseCableClient {
  findByItemCode(itemCode: string): Promise<AdverseCableRecord | null>;
}

export type AdverseLookup = { status: 'not_connected' } | { status: 'found'; record: AdverseCableRecord } | { status: 'not_found' } | { status: 'failed'; reason: string };

let client: AdverseCableClient | null = null;

export function setAdverseCableClient(next: AdverseCableClient | null): void {
  client = next;
}

export function adverseCableSourceEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return String(env.ADVERSE_CABLE_SOURCE || '').toLowerCase() === 'on' && client !== null;
}

export async function lookupAdverseCable(itemCode: string, env: NodeJS.ProcessEnv = process.env): Promise<AdverseLookup> {
  if (!adverseCableSourceEnabled(env) || !client) return { status: 'not_connected' };
  try {
    const record = await client.findByItemCode(itemCode);
    return record ? { status: 'found', record } : { status: 'not_found' };
  } catch (err) {
    return { status: 'failed', reason: err instanceof Error ? err.message : String(err) };
  }
}
