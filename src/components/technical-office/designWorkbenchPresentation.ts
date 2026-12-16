/**
 * Item 16: the design workbench's display helpers, kept out of its components so the request page (S3)
 * and the workbench sections read the requested parameters the same way.
 */
const LABEL: Record<string, string> = {
  family: 'Family', voltage: 'Voltage', standard: 'Standard', conductor: 'Conductor material', conductorSize: 'Cores × size',
  cores: 'Cores', insulation: 'Insulation', screen: 'Screen', armour: 'Armour', sheath: 'Outer sheath', sheathColour: 'Sheath colour', coreColour: 'Core colours',
};

export const humanize = (k: string) =>
  LABEL[k] || k.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

/** The requested parameters, whatever shape the request stored (configurator selections, imported workbook or search). */
export function requestedParameters(configuration: unknown): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const visit = (o: unknown, depth: number) => {
    if (!o || typeof o !== 'object' || Array.isArray(o) || depth > 2) return;
    for (const [k, v] of Object.entries(o as Record<string, unknown>)) {
      if (v == null || v === '') continue;
      if (typeof v === 'object') visit(v, depth + 1);
      else if (!/id$|token|kind|version/i.test(k)) out.push([humanize(k), String(v)]);
    }
  };
  visit(configuration, 0);
  return out.slice(0, 45);
}
