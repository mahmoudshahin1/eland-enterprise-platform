import type { CableAuthorityConfigDto, CableAuthorityMatchDto } from './cableAuthorityApi';
import type { CableRecordV2, SelectionStateV2 } from '../components/cable-configurator/v2/types';

export type CableConfigInputV2 = CableAuthorityConfigDto;

export type CableMasterSnapshotV2 = CableAuthorityMatchDto;

/**
 * Normalizes numeric sizes for conductor and screens
 */
export function parseNumber(val: string | number | undefined): number {
  if (typeof val === 'number') return val;
  if (!val) return 0;
  const match = val.toString().match(/\d+(\.\d+)?/);
  return match ? parseFloat(match[0]) : 0;
}

export function selectionsToConfig(selections: SelectionStateV2): CableConfigInputV2 {
  return {
    customerCode: selections.customerCode,
    itemCode: selections.itemCode,
    materialNumber: selections.materialNumber,
    family: selections.family,
    voltage: selections.voltage,
    conductor: selections.conductorMaterial,
    conductorSize: selections.conductorSize,
    cores: selections.coresCount || selections.cores,
    insulation: selections.insulation,
    screen: selections.screenType,
    armour: selections.armour,
    sheath: selections.sheathing,
  };
}

export function recordsToSnapshots(records: CableRecordV2[]): CableMasterSnapshotV2[] {
  return records.map((rec) => ({
    id: rec.id,
    materialNumber: rec.materialNumber,
    itemCode: rec.itemCode,
    customerCode: rec.customerCode,
    description: rec.description,
    family: rec.family,
    voltage: rec.voltage,
    conductor: rec.conductorMaterial,
    conductorSize: rec.conductorSize,
    cores: String(rec.coresCount ?? rec.cores),
    insulation: rec.insulation,
    screen: rec.screenType,
    armour: rec.armour,
    sheath: rec.sheathing,
    status: 'ACTIVE',
    approvalStatus: rec.approvedStatus,
    diameter: rec.outerDiameterMm,
  }));
}
