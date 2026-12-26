/**
 * Customer master service boundary (modular monolith).
 * Single authority: Customer module — no duplicate customer model.
 * Preserves customerScope / isolation via existing admin APIs.
 */

import { ownershipForEntity } from '../dataOwnershipMatrix';

export const CUSTOMER_MASTER_BOUNDARY = {
  moduleId: 'CUSTOMER' as const,
  entities: ['Customer', 'CustomerUser', 'CustomerAddress', 'CustomerContact', 'CustomerExternalMapping', 'CustomerDeliveryCombination'] as const,
  writeApiPrefixes: ['/api/admin/customers', '/api/admin/customer-users'] as const,
  isolation: 'customerScope on commercial reads; admin customer CRUD is GLOBAL internal',
  ownership: {
    Customer: ownershipForEntity('Customer'),
    CustomerUser: ownershipForEntity('CustomerUser'),
  },
} as const;

export function assertCustomerWriteOwner(callerModuleId: string): boolean {
  return callerModuleId === CUSTOMER_MASTER_BOUNDARY.moduleId;
}
