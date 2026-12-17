/** Test data for the cable build component tests: library candidates and history as the server sends them. */
import type { CableHistory, RematchCandidate } from '../../domain/cableLibrary/cableRematch';

export const emptyHistory: CableHistory = { timesSeen: 0, identicalCount: 0, differentCount: 0, quotationCount: 0, vipRequestCount: 0, customers: [], items: [] };

export const seenTwice: CableHistory = {
  timesSeen: 2,
  identicalCount: 1,
  differentCount: 1,
  quotationCount: 1,
  vipRequestCount: 1,
  customers: [{ name: 'Eland Cables', count: 2 }],
  items: [],
};

export function candidate(over: Partial<RematchCandidate> = {}): RematchCandidate {
  return {
    source: 'CABLE_MASTER',
    id: '10023456',
    materialNumber: '10023456',
    description: 'CU/XLPE/SWA/PVC 0.6/1 kV 4x240 mm2',
    params: { conductor: 'CU', cores: 4, sizeMm2: 240, voltage: '0.6/1' },
    matchPercent: 100,
    exact: true,
    coreMatch: true,
    matched: ['Conductor', 'Cores', 'Size', 'Voltage'],
    differences: [],
    unknown: [],
    ...over,
  };
}

export const c2Candidate = candidate({
  source: 'C2_LIBRARY',
  id: 'dbom-1',
  materialNumber: 'C2-4X240',
  description: 'Cu / XLPE / SWA / PVC 0.6/1 kV 4X240 mm2',
  matchPercent: 82,
  exact: false,
  differences: [{ key: 'armour', label: 'Armour', requested: 'SWA', candidate: 'AWA' }],
});
