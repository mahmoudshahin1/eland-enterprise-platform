export function customerShippingIsRestricted(
  policies: readonly Array<{ shippingPolicy?: string | null }>,
): boolean {
  return policies.length > 0 && policies.every((customer) => customer.shippingPolicy === 'RESTRICTED');
}
