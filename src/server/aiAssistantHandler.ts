import { Request, Response } from 'express';
import { GoogleGenAI } from '@google/genai';
import { resolveRequestActor } from './auth';

/** The one call this handler makes on the model client — small enough to fake in a test, never over the network. */
export interface AiAssistantModelClient {
  models: { generateContent: (args: unknown) => Promise<{ text?: string }> };
}

let aiInstance: AiAssistantModelClient | null = null;
let testClient: AiAssistantModelClient | null = null;

/** Test-only seam: replace the model client so a test can count calls with no real outbound request. Pass null to restore the real client. */
export function __setAiAssistantModelClientForTests(client: AiAssistantModelClient | null): void {
  testClient = client;
}

function getGenAI(): AiAssistantModelClient {
  if (testClient) return testClient;
  if (!aiInstance) {
    const apiKey = process.env.GEMINI_API_KEY || '';
    aiInstance = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return aiInstance;
}

export async function postAiAssistant(req: Request, res: Response) {
  if (process.env.ENABLE_AI_QUOTATION_ASSISTANT !== 'true') {
    return res.status(404).json({ error: 'Not found.' });
  }
  const actor = await resolveRequestActor(req.headers.authorization);
  if (!actor.id && !actor.email && !actor.name) {
    return res.status(401).json({ error: 'Sign in is required.', code: 'UNAUTHORIZED' });
  }
  if (actor.userType === 'customer') {
    return res.status(403).json({ error: 'Customer users cannot use the AI Assistant.', code: 'UNAUTHORIZED' });
  }
  try {
    const { prompt } = req.body;
    if (!prompt) {
      return res.status(400).json({ error: 'Prompt is required' });
    }

    const ai = getGenAI();
    const systemInstruction = `
You are the AI Engineering & Quotation Assistant for Energya Connect Platform (Energya Cables / Elsewedy Helal).
You are a senior cable manufacturing engineer and pricing specialist.
You assist internal teams with:
- Cable configuration & selection (MV 11kV-33kV, LV 1kV, HV 66kV-220kV, Control Cables)
- Automatic Cable Code generation according to IEC 60502 standards (e.g., MV-33KV-CU-3C-240-XLPE-PVC-SWA-PVC)
- Drum size optimization and waste minimization advice
- Technical data sheet (TDS) recommendations for soil, duct, or tray installations
- Direct B2B quotation budgetary suggestions

Keep your responses structured, concise, professional, and formatted in clear markdown. Provide exact cable code recommendations where relevant. You are not given current metal commodity prices: do not state or estimate a Copper or Aluminum LME price.
`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.6-flash',
      contents: `User Question: ${prompt}`,
      config: {
        systemInstruction,
        temperature: 0.7,
      },
    });

    const reply = response.text || 'No response generated from AI engine.';
    return res.json({ reply });
  } catch (error: any) {
    console.error('Gemini AI Assistant Error:', error);
    return res.status(500).json({
      error: 'Failed to generate response from AI Assistant',
      details: error.message,
    });
  }
}
