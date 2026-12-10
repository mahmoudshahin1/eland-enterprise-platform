/** Client for commercial pricing approval (Increment 12 / COSTING_MANAGER). */

async function parseError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string; message?: string };
    return body.error || body.message || `Request failed (${res.status})`;
  } catch {
    return `Request failed (${res.status})`;
  }
}

/** POST /api/quotations/:id/approve-pricing — requires COMMERCIAL.PRICING_RULE.APPROVE. */
export async function approveQuotationPricing(
  token: string,
  quotationId: string,
  body: Record<string, unknown> = {}
): Promise<unknown> {
  const res = await fetch(`/api/quotations/${encodeURIComponent(quotationId)}/approve-pricing`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(await parseError(res));
  return res.json();
}
