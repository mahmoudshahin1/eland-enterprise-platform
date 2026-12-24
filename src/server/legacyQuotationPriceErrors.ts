/**
 * The answer of the legacy POST /quotations/:id/price route for an error the pricing threw: the status and body sent.
 * A Sales quotation priced while it was approved or issued (CONFLICT), or one already commercially approved or issued
 * (BUSINESS_RULE_REQUIRED: a new revision is priced instead), is refused with 409. B3: a Sales quotation priced by
 * someone who is not its Sales owner, a Sales manager or an administrator (FORBIDDEN) is refused with 403.
 */
export function legacyQuotationPriceErrorResponse(err: { code?: unknown; message?: unknown; blockingReasons?: unknown }): {
  status: number;
  body: Record<string, unknown>;
} {
  const message = String(err?.message ?? 'Pricing failed.');
  const code = typeof err?.code === 'string' ? err.code : undefined;
  if (code === 'PRICE_NOT_READY' || code === 'PRICING_NOT_CONFIGURED' || code === 'PRICING_RULE_CONFLICT' || code === 'PRICING_CURRENCY_MISMATCH') {
    return { status: 422, body: { error: message, code, blockingReasons: err.blockingReasons } };
  }
  if (code === 'NOT_FOUND') return { status: 404, body: { error: message } };
  if (code === 'FORBIDDEN') return { status: 403, body: { error: message, code } };
  if (code === 'CONFLICT' || code === 'BUSINESS_RULE_REQUIRED') return { status: 409, body: { error: message, code } };
  return { status: 500, body: { error: message } };
}
