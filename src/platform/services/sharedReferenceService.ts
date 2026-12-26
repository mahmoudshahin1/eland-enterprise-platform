/**
 * Shared reference / cross-module read helpers.
 * Reads only via published ownership matrix — no write ownership invented here.
 */


export const SHARED_REFERENCE_BOUNDARY = {
  moduleId: 'PLATFORM' as const,
  role: 'SHARED_READ' as const,
  notes: 'Consumers read masters through owning module APIs; platform does not own business meaning.',
} as const;
