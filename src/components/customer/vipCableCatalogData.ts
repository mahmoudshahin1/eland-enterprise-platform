export interface VipCableItem {
  code: string;
  name: string;
  std: string;
  voltage: string;
  cores: number;
  size: string;
  od: number;
  weightKgKm: number;
  copperWeightKgKm: number;
  category: 'LV' | 'MV' | 'CONTROL';
  description: string;
}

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

export const DEFAULT_VIP_CABLES: VipCableItem[] = [
  // --- BS 5467 4-Core Armoured Cables (0.6/1kV) ---
  {
    code: '10009530',
    name: '4x70 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '70 mm²',
    od: 34.8,
    weightKgKm: 3450,
    copperWeightKgKm: 2480,
    category: 'LV',
    description: 'Armoured British Standard Low Voltage power cable for underground and duct installation.',
  },
  {
    code: '10009531',
    name: '4x95 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '95 mm²',
    od: 39.2,
    weightKgKm: 4620,
    copperWeightKgKm: 3360,
    category: 'LV',
    description: 'Heavy power transmission cable with galvanized steel wire armor for high mechanical protection.',
  },
  {
    code: '10009525',
    name: '4x16 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '16 mm²',
    od: 21.2,
    weightKgKm: 1180,
    copperWeightKgKm: 614,
    category: 'LV',
    description: 'Standard 4-core armoured industrial feeder cable BS 5467.',
  },
  {
    code: '10009526',
    name: '4x25 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '25 mm²',
    od: 25.0,
    weightKgKm: 1720,
    copperWeightKgKm: 960,
    category: 'LV',
    description: 'Medium power 4-core armoured submain cable with XLPE insulation and PVC outer jacket.',
  },
  {
    code: '10009527',
    name: '4x35 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '35 mm²',
    od: 27.5,
    weightKgKm: 2240,
    copperWeightKgKm: 1344,
    category: 'LV',
    description: 'Armoured power cable conforming to BS 5467 specification for commercial installations.',
  },
  {
    code: '10009528',
    name: '4x50 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '50 mm²',
    od: 30.5,
    weightKgKm: 2750,
    copperWeightKgKm: 1920,
    category: 'LV',
    description: '4-core shaped or stranded copper conductor cable with galvanized steel wire armour.',
  },
  {
    code: '10009532',
    name: '4x120 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '120 mm²',
    od: 43.1,
    weightKgKm: 5650,
    copperWeightKgKm: 4608,
    category: 'LV',
    description: 'High capacity 4-core industrial feeder cable for main distribution switchboards.',
  },
  {
    code: '10009533',
    name: '4x150 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '150 mm²',
    od: 47.6,
    weightKgKm: 6950,
    copperWeightKgKm: 5760,
    category: 'LV',
    description: 'Heavy duty armoured LV power cable with BASEC approval.',
  },
  {
    code: '10009534',
    name: '4x185 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '185 mm²',
    od: 52.8,
    weightKgKm: 8550,
    copperWeightKgKm: 7104,
    category: 'LV',
    description: 'Extra heavy armoured cable for power stations and infrastructure networks.',
  },
  {
    code: '10009535',
    name: '4x240 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '240 mm²',
    od: 59.5,
    weightKgKm: 11100,
    copperWeightKgKm: 9216,
    category: 'LV',
    description: 'Primary feeder cable with multi-wire galvanized steel armor and class 2 copper conductor.',
  },
  {
    code: '10009536',
    name: '4x300 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '300 mm²',
    od: 65.4,
    weightKgKm: 13700,
    copperWeightKgKm: 11520,
    category: 'LV',
    description: 'High power 300mm2 armoured cable for heavy electrical utility distribution.',
  },

  // --- BS 5467 3-Core Armoured Cables (0.6/1kV) ---
  {
    code: '10009514',
    name: '3x70 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 3,
    size: '70 mm²',
    od: 32.1,
    weightKgKm: 3100,
    copperWeightKgKm: 2016,
    category: 'LV',
    description: '3-core armoured cable for 3-phase motor and transformer connections.',
  },
  {
    code: '10009515',
    name: '3x95 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 3,
    size: '95 mm²',
    od: 36.4,
    weightKgKm: 4100,
    copperWeightKgKm: 2736,
    category: 'LV',
    description: '3-phase power armoured cable conforming to BS 5467.',
  },
  {
    code: '10009516',
    name: '3x120 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 3,
    size: '120 mm²',
    od: 40.2,
    weightKgKm: 5050,
    copperWeightKgKm: 3456,
    category: 'LV',
    description: '3-core armoured power cable for heavy industrial plant feeds.',
  },
  {
    code: '10009518',
    name: '3x185 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 3,
    size: '185 mm²',
    od: 49.2,
    weightKgKm: 7550,
    copperWeightKgKm: 5328,
    category: 'LV',
    description: 'Heavy duty 3-core armoured power supply cable.',
  },
  {
    code: '10009519',
    name: '3x240 mm² Cu / XLPE / SWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 3,
    size: '240 mm²',
    od: 55.4,
    weightKgKm: 9750,
    copperWeightKgKm: 6912,
    category: 'LV',
    description: 'High capacity 3-phase sub-station distribution cable.',
  },

  // --- BS 5467 Single Core Armoured (AWA) Cables ---
  {
    code: '10009503',
    name: '1x95 mm² Cu / XLPE / AWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '95 mm²',
    od: 21.8,
    weightKgKm: 1420,
    copperWeightKgKm: 912,
    category: 'LV',
    description: 'Single core non-magnetic Aluminum Wire Armoured (AWA) power cable.',
  },
  {
    code: '10009506',
    name: '1x185 mm² Cu / XLPE / AWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '185 mm²',
    od: 28.2,
    weightKgKm: 2550,
    copperWeightKgKm: 1776,
    category: 'LV',
    description: 'High ampacity single core AWA cable for AC circuits without eddy current losses.',
  },
  {
    code: '10009508',
    name: '1x300 mm² Cu / XLPE / AWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '300 mm²',
    od: 34.6,
    weightKgKm: 3980,
    copperWeightKgKm: 2880,
    category: 'LV',
    description: 'Single core aluminum wire armoured power feeder for utility switchboards.',
  },
  {
    code: '10009509',
    name: '1x400 mm² Cu / XLPE / AWA / PVC 0.6/1kV',
    std: 'BS 5467',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '400 mm²',
    od: 39.2,
    weightKgKm: 5050,
    copperWeightKgKm: 3840,
    category: 'LV',
    description: 'Extra heavy single core high-current substation feeder cable.',
  },

  // --- BS 6724 LSOH Low Smoke Zero Halogen Armoured ---
  {
    code: '10009620',
    name: '4x70 mm² Cu / XLPE / SWA / LSOH 0.6/1kV',
    std: 'BS 6724',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '70 mm²',
    od: 35.2,
    weightKgKm: 3510,
    copperWeightKgKm: 2480,
    category: 'LV',
    description: 'Low Smoke Zero Halogen (LSOH) armoured cable for public buildings, tunnels and rail.',
  },
  {
    code: '10009621',
    name: '4x95 mm² Cu / XLPE / SWA / LSOH 0.6/1kV',
    std: 'BS 6724',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '95 mm²',
    od: 39.8,
    weightKgKm: 4700,
    copperWeightKgKm: 3360,
    category: 'LV',
    description: 'BS 6724 LSOH armoured cable for fire safety and sensitive electronic environments.',
  },
  {
    code: '10009622',
    name: '4x150 mm² Cu / XLPE / SWA / LSOH 0.6/1kV',
    std: 'BS 6724',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '150 mm²',
    od: 48.2,
    weightKgKm: 7080,
    copperWeightKgKm: 5760,
    category: 'LV',
    description: 'LSOH armoured power cable for hospital, data centre and underground infrastructure.',
  },

  // --- IEC 60502-1 Low Voltage Cables (N2XH / NYY) ---
  {
    code: '10009487',
    name: '1x16 mm² Cu / XLPE / LSHF 0.6/1kV (N2XH)',
    std: 'IEC 60502-1',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '16 mm²',
    od: 10.9,
    weightKgKm: 268,
    copperWeightKgKm: 142,
    category: 'LV',
    description: 'Single core low smoke halogen-free flexible copper power cable.',
  },
  {
    code: '10009488',
    name: '1x25 mm² Cu / XLPE / LSHF 0.6/1kV (N2XH)',
    std: 'IEC 60502-1',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '25 mm²',
    od: 12.4,
    weightKgKm: 374,
    copperWeightKgKm: 222,
    category: 'LV',
    description: 'Single core industrial feeder cable with flame retardant halogen-free insulation.',
  },
  {
    code: '10009489',
    name: '1x35 mm² Cu / XLPE / LSHF 0.6/1kV (N2XH)',
    std: 'IEC 60502-1',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '35 mm²',
    od: 13.5,
    weightKgKm: 477,
    copperWeightKgKm: 310,
    category: 'LV',
    description: 'High conductivity copper conductor cable conforming to IEC 60502-1 standards.',
  },
  {
    code: '10009491',
    name: '1x70 mm² Cu / XLPE / LSHF 0.6/1kV (N2XH)',
    std: 'IEC 60502-1',
    voltage: '0.6/1 kV',
    cores: 1,
    size: '70 mm²',
    od: 16.8,
    weightKgKm: 830,
    copperWeightKgKm: 672,
    category: 'LV',
    description: 'Unarmoured halogen-free power cable for indoor tray and conduit installations.',
  },
  {
    code: '10009493',
    name: '4x16 mm² Cu / XLPE / LSHF 0.6/1kV (N2XH)',
    std: 'IEC 60502-1',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '16 mm²',
    od: 20.2,
    weightKgKm: 985,
    copperWeightKgKm: 614,
    category: 'LV',
    description: '4-core unarmoured halogen-free power cable for commercial installations.',
  },
  {
    code: '10009498',
    name: '4x35 mm² Cu / XLPE / LSHF 0.6/1kV (N2XH)',
    std: 'IEC 60502-1',
    voltage: '0.6/1 kV',
    cores: 4,
    size: '35 mm²',
    od: 26.5,
    weightKgKm: 1880,
    copperWeightKgKm: 1344,
    category: 'LV',
    description: '4-core halogen free low smoke power cable IEC 60502-1.',
  },
];

/**
 * Adapt any raw MasterCableCatalogItem from PostgreSQL into a safe VipCableItem
 */
export function adaptMasterCableToVipCable(raw: any): VipCableItem {
  const code = String(raw.cableCode || raw.code || raw.id || '10009530');
  const desc = String(raw.description || raw.name || 'Standard Copper Cable');
  const voltageClass = raw.voltageClass === 'MV' ? 'MV' : 'LV';
  
  let std = 'BS 5467';
  if (desc.includes('BS 6724') || desc.includes('LSOH')) std = 'BS 6724';
  else if (desc.includes('IEC 60502-2') || desc.includes('6/10') || desc.includes('11kV')) std = 'IEC 60502-2';
  else if (desc.includes('IEC 60502-1') || desc.includes('N2XH')) std = 'IEC 60502-1';
  else if (desc.includes('BS 5467') || desc.includes('SWA')) std = 'BS 5467';

  let cores = 4;
  if (raw.cores === '1C' || desc.includes('1X') || desc.includes('1x') || desc.includes('Single')) cores = 1;
  else if (raw.cores === '3C' || desc.includes('3X') || desc.includes('3x')) cores = 3;
  else if (raw.cores === '4C' || desc.includes('4X') || desc.includes('4x')) cores = 4;

  const size = raw.crossSectionMm2 ? `${raw.crossSectionMm2} mm²` : '70 mm²';
  const od = Number(raw.outerDiameterMm) || 34.8;
  const weightKgKm = Number(raw.approxWeightKgKm) || 3450;
  const copperWeightKgKm = Math.round(weightKgKm * 0.72);

  return {
    code,
    name: desc,
    std,
    voltage: voltageClass === 'MV' ? '6/10 kV' : '0.6/1 kV',
    cores,
    size,
    od,
    weightKgKm,
    copperWeightKgKm,
    category: voltageClass,
    description: desc,
  };
}
