export function customerShippingIsRestricted(
  policies: ReadonlyArray<{ shippingPolicy?: string | null }>,
): boolean {
  return policies.length > 0 && policies.every((customer) => customer.shippingPolicy === 'RESTRICTED');
}
