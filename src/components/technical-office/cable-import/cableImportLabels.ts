/** The words the cable import screen uses for states and fields. */
export const STATUS_LABEL: Record<string, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  APPROVED_APPLIED: 'Approved: applied (new cable or new cable version)',
  APPROVED_NOT_APPLIED: 'Approved: waiting to be applied as a new cable version',
};

export const FIELD_NAMES: Record<string, string> = { description: 'Designation', family: 'Family', voltage: 'Voltage', conductor: 'Conductor', conductorSize: 'Size', cores: 'Cores', insulation: 'Insulation', screen: 'Screen', armour: 'Armour', sheath: 'Sheath', standard: 'Standard', diameter: 'Outer diameter', weight: 'Weight' };
