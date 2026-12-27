/**
 * Owner rule: Planning sees quantities only. No price, amount or value (no cost, no credit figure), and no bill of materials.
 * A person who also has a Sales, Finance or Costing role, or is the administrator, reads what that role reads. Pure.
 */
import { normalizeRoleCodes } from './internalNavPolicy';

const READS_MONEY = new Set(['SYSTEM_ADMINISTRATOR', 'SALES_REPRESENTATIVE', 'SALES_MANAGER', 'FINANCE_USER', 'FINANCE_MANAGER', 'COSTING_USER', 'COSTING_MANAGER']);

export function seesQuantitiesOnly(roleCodes: readonly string[]): boolean {
  const roles = normalizeRoleCodes(roleCodes);
  return roles.includes('PLANNING_USER') && !roles.some((r) => READS_MONEY.has(r));
}

/** Names of a field that holds money. "costed", "priced" and counts of items are not amounts. */
const MONEY_FIELD =
  /price(?!d)|amount|cost(?!ed)|margin|mark_?-?up|credit|discount|premium|^freight(Est)?$|(total|po|line|estimated|pipeline|open|won)value|^(grand|sub)total$|^linetotal(final)?$|(products|shipment|freight|shipping|inquiry|group|export)total/i;
/** A release check that compares money: what it expects and what it found are the amounts. */
const MONEY_CHECKS = new Set(['PO_VALUE', 'CREDIT_LIMIT', 'OVERDUE']);
/** The department's own code as a key (working days per department) is a name, not a cost. */
const DEPARTMENT_KEY = 'COSTING';
const isAmount = (value: unknown) => typeof value === 'number' || (typeof value === 'string' && /^-?[\d.,]+%?$/.test(value.trim()));

/** A copy of a JSON answer (plain values only) with every money field emptied. */
export function withoutMoney(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutMoney);
  if (!value || typeof value !== 'object') return value;
  const source = value as Record<string, unknown>;
  const check = typeof source.code === 'string' && MONEY_CHECKS.has(source.code);
  return Object.fromEntries(
    Object.entries(source).map(([key, item]) => [key, (key !== DEPARTMENT_KEY && MONEY_FIELD.test(key) && isAmount(item)) || (check && ['expected', 'actual', 'detail'].includes(key)) ? null : withoutMoney(item)])
  );
}
