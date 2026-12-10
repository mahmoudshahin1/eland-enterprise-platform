/** Column headings of the two data tables, shared by the HTML sheet and the PDF so they cannot drift apart. */

export function electricalHeaders(tempLabel: string): string[] {
  return [
    'Size (mm²)',
    'Conductor Resistance at 20 °C (Ω/km)',
    `Conductor Resistance at ${tempLabel} °C (Ω/km)`,
    'Reactance at 50 Hz (Ω/km)',
    'Capacitance (µF/km)',
    'Charging Current (A/km)',
    'Dielectric Loss (kW/km)',
    'Current Rating In Air (A)',
    'Current Rating Laid In Ground (A)',
  ];
}

export const SPECIFICATION_HEADERS: readonly string[] = [
  'No. of Cores x Size (mm²)',
  'Approximate Overall Diameter (±1 mm)',
  'Approximate Cable Weight (kg/km) ± 15%',
  'Minimum Bending Radius (mm)',
  'Copper Screen CSA (mm²)',
  'Packing Type',
];
