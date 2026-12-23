/**
 * The optional AI step of cable matching (R13-9, D10). OFF by default (ENABLE_AI_CABLE_PARSE must be exactly "true").
 *
 * What it may do: read ONE item description and return the cable parameters it states (conductor, cores, size, voltage, insulation,
 * armour, sheath, standard...). What it never does: choose a cable, approve anything or bind anything: its answer only gives the same
 * matcher more parameters to compare (the text parser's own readings win where both state a value). What it is given: the description
 * text and nothing else: no customer, no quotation number, no prices, no BOM, no other line. It is only called for an item the text
 * parser could not read (no cores or no size), so a clear item never leaves the server.
 */
import { GoogleGenAI } from '@google/genai';
import { cleanCableParams, CABLE_PARAM_FIELDS, type CableParams } from '../../domain/cableLibrary/cableParameters';

export interface CableAiModelClient {
  models: { generateContent: (args: unknown) => Promise<{ text?: string }> };
}

let testClient: CableAiModelClient | null = null;
let realClient: CableAiModelClient | null = null;

/** Test-only seam: a fake model client that counts calls and sees what would be sent. Pass null to restore the real client. */
export function __setCableAiModelClientForTests(client: CableAiModelClient | null): void {
  testClient = client;
}

export function aiCableParseEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ENABLE_AI_CABLE_PARSE === 'true';
}

function client(): CableAiModelClient {
  if (testClient) return testClient;
  if (!realClient) realClient = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' }) as unknown as CableAiModelClient;
  return realClient;
}

const KEYS = CABLE_PARAM_FIELDS.map((f) => f.key).join(', ');

/** What the model is told (a fixed instruction) and what it is given (the description). Exported so a test can check exactly what leaves. */
export const AI_CABLE_PARSE_INSTRUCTION = `You read one cable description and return the cable parameters it states, as a single JSON object with only these keys: ${KEYS}. conductor is CU or AL; cores and sizeMm2 are numbers; voltage is the Uo/U pair in kV such as "0.6/1". Leave out any key the description does not state. Return JSON only. Do not choose a cable.`;

export function aiCableParseRequest(description: string): { model: string; contents: string; config: { systemInstruction: string; temperature: number } } {
  return { model: 'gemini-3.6-flash', contents: description, config: { systemInstruction: AI_CABLE_PARSE_INSTRUCTION, temperature: 0 } };
}

/**
 * The parameters the model read from one description, or null when the step is off (no call is made), the description is empty or the answer
 * cannot be used. Never throws: a failure only means the item has no extra parameters.
 */
export async function aiParseDescription(description: string): Promise<CableParams | null> {
  if (!aiCableParseEnabled()) return null;
  const text = String(description || '').replace(/\s+/g, ' ').trim().slice(0, 500);
  if (!text) return null;
  try {
    const response = await client().models.generateContent(aiCableParseRequest(text));
    const raw = String(response.text ?? '').replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const parsed = JSON.parse(raw) as unknown;
    const params = cleanCableParams(parsed);
    return Object.keys(params).length ? params : null;
  } catch {
    return null;
  }
}
