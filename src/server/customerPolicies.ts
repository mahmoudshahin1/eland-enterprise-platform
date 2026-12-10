import { issue } from '../platform/errors/domainError';

export const CUSTOMER_POLICY_VALUES = {
  catalog: ['OPEN', 'ASSIGNED_ONLY'],
  drum: ['STANDARD', 'ASSIGNED_ONLY'],
  shipping: ['STANDARD', 'RESTRICTED'],
  accessory: ['STANDARD', 'RESTRICTED'],
} as const;

export function normalizeCustomerPolicy(kind: keyof typeof CUSTOMER_POLICY_VALUES, value: unknown, fallback: string) {
  const normalized = String(value ?? fallback).trim().toUpperCase();
  if (!(CUSTOMER_POLICY_VALUES[kind] as readonly string[]).includes(normalized)) {
    throw issue('VALIDATION_FAILED', `Invalid customer ${kind} policy: ${normalized}`);
  }
  return normalized;
}
