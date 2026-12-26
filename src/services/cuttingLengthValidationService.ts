import { ResolvedCableStructure } from '../types';

/**
 * Determines minimum production length based on cable properties, voltage, and customer
 */
export function getMinimumProductionLength(cable: ResolvedCableStructure): number {
  const isMV = cable.voltage.includes('kV') && !cable.voltage.includes('0.6/1');
  const isArmored = cable.armour && cable.armour !== 'No Armour';
  const isHeavy = (cable.totalCableWeight || 0) > 2000;

  if (isMV || isArmored || isHeavy) {
    return 100.0; // 100 meters minimum production setup for MV/Armored/Heavy
  }
  return 50.0; // 50 meters standard minimum production run for standard LV
}

/**
 * Determines maximum continuous single-run length based on manufacturing line limits
 */
export function getMaximumContinuousLength(cable: ResolvedCableStructure): number {
  const diameter = cable.cableDiameter || 15.0;
  const weightKgKm = cable.totalCableWeight || 500.0;
  const isMV = cable.voltage.includes('kV') && !cable.voltage.includes('0.6/1');

  if (diameter > 50 || weightKgKm > 4000) {
    return 1500.0; // Heavy armored/extra-large cables: max 1,500m per continuous run
  }
  if (isMV || diameter > 30 || weightKgKm > 2000) {
    return 2500.0; // MV / Medium-heavy cables: max 2,500m per continuous run
  }
  if (diameter > 18 || weightKgKm > 800) {
    return 4000.0; // Standard LV industrial: max 4,000m continuous
  }
  return 6000.0; // Small building wire/control: max 6,000m continuous
}
