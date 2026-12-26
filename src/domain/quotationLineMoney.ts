/**
 * The money of a quotation line. Its sellingPrice is the line's total; the price per km is on its pricing snapshot.
 * A part of the line takes its share of the total. A line with no snapshot keeps its one stored figure as before.
 */
export function quotationLineMoney(
  line: { sellingPrice?: unknown; quantity?: unknown; pricingSnapshot?: { unitSellingPrice?: unknown; finalSellingPrice?: unknown } | null },
  quantity: number = Number(line.quantity)
): { unitPrice: number | null; amount: number | null; share: number } {
  const num = (v: unknown) => (v == null || v === '' ? null : Number(v));
  const stored = num(line.sellingPrice);
  const lineQuantity = Number(line.quantity);
  const share = lineQuantity > 0 && Math.abs(quantity - lineQuantity) > 1e-9 ? quantity / lineQuantity : 1;
  const unit = num(line.pricingSnapshot?.unitSellingPrice);
  if (unit == null) return { unitPrice: stored, amount: stored == null ? null : stored * quantity, share };
  const total = num(line.pricingSnapshot?.finalSellingPrice) ?? stored;
  return { unitPrice: unit, amount: total == null ? unit * quantity : Math.round(total * share * 100) / 100, share };
}
