/**
 * Test cables left in Cable Master by automated tests (e.g. `04B9-CABLE-*` from
 * cableBomPersistenceRemediation.test.ts) must never appear in customer-facing catalogs.
 *
 * Policy (Gate B): exclude them from customer queries only. Cable Master rows are NOT
 * deleted or deactivated, and internal users still see the full master.
 */
export const TEST_CABLE_MATERIAL_NUMBER_PREFIXES = ['04B9-'] as const;

export function isTestCableMaterialNumber(materialNumber: string | null | undefined): boolean {
  if (!materialNumber) return false;
  const upper = materialNumber.trim().toUpperCase();
  return TEST_CABLE_MATERIAL_NUMBER_PREFIXES.some((p) => upper.startsWith(p));
}

/**
 * Single source of truth for "this Cable Master row is test/fixture data". Every catalog that must hide
 * test cables (customer Products catalog, configurator cable list, search) uses excludeTestCablesWhere(),
 * so the counts of those screens cannot drift apart.
 */
export const TEST_CABLE_CATALOG_MATERIAL_PREFIXES = [
  '04B9-',
  'TEST-',
  'B46-',
  'ACS-',
  'CV2-',
  'CAT-',
  'I3-',
  'I4-',
  'I6-',
  'I7-',
  'I8-',
  'I10-',
  'I13',
] as const;
export const TEST_CABLE_CATALOG_CUSTOMER_CODES = ['04B9-TEST', 'CV2-TEST'] as const;
export const TEST_CABLE_CATALOG_DESCRIPTION_TOKENS = [
  '04B9',
  'audit cable',
  'isolation cable',
  'test cable',
  'test-owned',
] as const;

type TestCableClause =
  | { materialNumber: { startsWith: string; mode: 'insensitive' } }
  | { customerCode: string }
  | { description: { contains: string; mode: 'insensitive' } };

/** Prisma-compatible CableMaster where-fragment that excludes test cables. */
export function excludeTestCablesWhere(): { NOT: TestCableClause[] } {
  return {
    NOT: [
      ...TEST_CABLE_CATALOG_MATERIAL_PREFIXES.map((prefix) => ({
        materialNumber: { startsWith: prefix, mode: 'insensitive' as const },
      })),
      ...TEST_CABLE_CATALOG_CUSTOMER_CODES.map((customerCode) => ({ customerCode })),
      ...TEST_CABLE_CATALOG_DESCRIPTION_TOKENS.map((token) => ({
        description: { contains: token, mode: 'insensitive' as const },
      })),
    ],
  };
}
