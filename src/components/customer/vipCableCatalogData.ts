export type ContainerType = '20STD' | '40STD' | '40HQ' | '40OT';

export interface ContainerSpec {
  name: string;
  dims: string;
  maxPayloadKg: number;
  volumeM3: number;
  maxDrums: number;
  freightEst: number;
}

export const CONTAINER_SPECS: Record<ContainerType, ContainerSpec> = {
  '20STD': {
    name: "20' Standard Box (20STD)",
    dims: '5.90 × 2.35 × 2.39 m',
    maxPayloadKg: 28000,
    volumeM3: 33.2,
    maxDrums: 6,
    freightEst: 2100,
  },
  '40STD': {
    name: "40' Standard Box (40STD)",
    dims: '12.03 × 2.35 × 2.39 m',
    maxPayloadKg: 26500,
    volumeM3: 67.7,
    maxDrums: 12,
    freightEst: 3800,
  },
  '40HQ': {
    name: "40' High Cube (40HQ)",
    dims: '12.03 × 2.35 × 2.70 m',
    maxPayloadKg: 26500,
    volumeM3: 76.4,
    maxDrums: 14,
    freightEst: 4200,
  },
  '40OT': {
    name: "40' Open Top (40OT)",
    dims: '12.03 × 2.35 × 2.39 m',
    maxPayloadKg: 26000,
    volumeM3: 67.7,
    maxDrums: 12,
    freightEst: 4500,
  },
};
