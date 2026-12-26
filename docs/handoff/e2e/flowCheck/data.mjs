// Invented master data for the flow check: five cables of different kinds, their raw materials (prices per KILOGRAM),
// drums and the costing inputs. Nothing here is a real price, customer or product.
// masters.mjs enters it through the application's screens; expected.mjs works the figures out from it by hand.

export const TODAY = new Date().toISOString().slice(0, 10);
export const LME = { CU: 9800, AL: 2600 }; // USD per tonne, cash ask
export const FX = { USD: 50, EUR: 55 }; // LE per unit
export const SETTINGS = { moh: 5, fin: 2, ga: 3, insurance: 0.3 }; // percent
export const PRICING_RULE = { marginPct: 20 }; // no field on the screen for the rule's own discount limit: the application's 15% stands
/** Invented freight per container, USD, for the export customer of scenario s4 (the customer's own term is DAP): the type on the Shipping page, the rate, the types of the container study. */
export const FREIGHT = { customer: 'TC-EUR-001', name: 'Hanseatic Grid Contractors', incoterm: 'DAP', point: 'Rotterdam', rates: [["20' SD", 1500, ['20STD']], ["40' SD/HC", 2800, ['40STD', '40HQ']]] };

/** price: per kg. metal: priced from the LME. No price: scenario "a material without a price". */
export const MATERIALS = [
  { code: 'FC-CU', description: 'Copper wire rod 8 mm', type: 'METAL', metal: 'COPPER' },
  { code: 'FC-AL', description: 'Aluminium rod 9.5 mm', type: 'METAL', metal: 'ALUMINIUM' },
  { code: 'FC-XLPE', description: 'XLPE insulation compound', type: 'COMPOUND', price: 1.85, currency: 'USD' },
  { code: 'FC-PVCB', description: 'PVC bedding compound', type: 'COMPOUND', price: 0.95, currency: 'USD' },
  { code: 'FC-PVCS', description: 'PVC sheath compound', type: 'COMPOUND', price: 1.2, currency: 'USD' },
  { code: 'FC-FILL', description: 'Polypropylene filler', type: 'OTHER', price: 22, currency: 'LE' },
  { code: 'FC-SWA', description: 'Galvanized steel wire 2.5 mm', type: 'METAL', price: 62.5, currency: 'LE' },
  { code: 'FC-SEMI', description: 'Semiconducting compound', type: 'COMPOUND', price: 2.6, currency: 'EUR' },
  { code: 'FC-CUT', description: 'Copper screen tape 0.1 mm', type: 'METAL', price: 11.5, currency: 'USD' },
  { code: 'FC-LSHF', description: 'Halogen free sheath compound', type: 'COMPOUND', price: null, laterPrice: 2.4, currency: 'USD' },
];

/** Costing cost parameters per material: USD per tonne on top of the metal price, clearance in percent. */
export const PARAMETERS = [
  { code: 'FC-CU', addon: 180, clearancePct: 1 },
  { code: 'FC-AL', addon: 250, clearancePct: 1 },
];

/** The application picks a rule from the material's description (csAutoRule); the names below are the ones it looks for. */
export const SCRAP = [
  { name: 'CONDUCTOR', percent: 1, fixedM: 20 },
  { name: 'XLPE', percent: 3, fixedM: 25 },
  { name: 'SHEATH', percent: 3 },
  { name: 'SWA', percent: 2, perCutM: 5 },
  { name: 'CU_TAPE', percent: 2 },
  { name: 'SEMICON', percent: 4 },
  { name: 'OTHER', percent: 1 },
];
/** Which rule belongs to each material, written by hand from the descriptions. */
export const RULE_OF = {
  'FC-CU': 'CONDUCTOR', 'FC-AL': 'CONDUCTOR', 'FC-XLPE': 'XLPE', 'FC-PVCB': 'SHEATH', 'FC-PVCS': 'SHEATH',
  'FC-FILL': 'OTHER', 'FC-SWA': 'SWA', 'FC-SEMI': 'SEMICON', 'FC-CUT': 'CU_TAPE', 'FC-LSHF': 'SHEATH',
};

/** Millimetres and kilograms; price per empty drum in LE. FC-D12 has no price: scenario "a drum without a price". */
export const DRUMS = [
  { code: 'FC-D12', flange: 1200, barrel: 600, inner: 750, outer: 880, clearance: 50, maxLoad: 2500, empty: 95, price: null },
  { code: 'FC-D16', flange: 1600, barrel: 800, inner: 950, outer: 1120, clearance: 50, maxLoad: 4500, empty: 210, price: 5200 },
  { code: 'FC-D20', flange: 2000, barrel: 1000, inner: 1150, outer: 1350, clearance: 50, maxLoad: 7500, empty: 380, price: 9500 },
  { code: 'FC-D24', flange: 2400, barrel: 1200, inner: 1250, outer: 1480, clearance: 50, maxLoad: 11000, empty: 640, price: 14500 },
];

const cable = (materialNumber, fields, bom) => ({ materialNumber, ...fields, bom });
/** Diameter mm, weight kg/km, BOM kg per km. */
export const CABLES = [
  cable('99000001', { c2: 'FC-LV-CU-4X70', designation: 'Cu / XLPE / PVC 0.6/1 kV 4X70 mm2 IEC 60502-1', family: 'LV', voltage: '0.6/1 kV', conductor: 'Cu', size: '70', cores: 4, insulation: 'XLPE', screen: '', armour: '', sheath: 'PVC', diameter: 34, weight: 3250, standard: 'IEC 60502-1' },
    [['FC-CU', 2480, 'CONDUCTOR'], ['FC-XLPE', 175, 'INSULATION'], ['FC-FILL', 130, 'ASSEMBLY'], ['FC-PVCS', 465, 'SHEATH']]),
  cable('99000002', { c2: 'FC-LV-AL-4X120-SWA', designation: 'Al / XLPE / SWA / PVC 0.6/1 kV 4X120 mm2 IEC 60502-1', family: 'LV', voltage: '0.6/1 kV', conductor: 'Al', size: '120', cores: 4, insulation: 'XLPE', screen: '', armour: 'SWA', sheath: 'PVC', diameter: 47, weight: 3980, standard: 'IEC 60502-1' },
    [['FC-AL', 1310, 'CONDUCTOR'], ['FC-XLPE', 270, 'INSULATION'], ['FC-FILL', 260, 'ASSEMBLY'], ['FC-PVCB', 320, 'BEDDING'], ['FC-SWA', 1270, 'ARMOUR'], ['FC-PVCS', 550, 'SHEATH']]),
  cable('99000003', { c2: 'FC-MV-CU-1X240', designation: 'Cu / XLPE / CTS / PVC 18/30 kV 1X240 mm2 IEC 60502-2', family: 'MV', voltage: '18/30 kV', conductor: 'Cu', size: '240', cores: 1, insulation: 'XLPE', screen: 'CTS', armour: '', sheath: 'PVC', diameter: 46, weight: 3850, standard: 'IEC 60502-2' },
    [['FC-CU', 2190, 'CONDUCTOR'], ['FC-SEMI', 210, 'SCREEN'], ['FC-XLPE', 720, 'INSULATION'], ['FC-CUT', 190, 'SCREEN'], ['FC-PVCS', 540, 'SHEATH']]),
  cable('99000004', { c2: 'FC-CTRL-12X2.5', designation: 'Cu / PVC / PVC 0.6/1 kV 12X2.5 mm2 IEC 60502-1', family: 'CONTROL', voltage: '0.6/1 kV', conductor: 'Cu', size: '2.5', cores: 12, insulation: 'PVC', screen: '', armour: '', sheath: 'PVC', diameter: 19, weight: 640, standard: 'IEC 60502-1' },
    null),
  cable('99000005', { c2: 'FC-LV-CU-3X35-LSHF', designation: 'Cu / XLPE / LSHF 0.6/1 kV 3X35 mm2 IEC 60502-1', family: 'LV', voltage: '0.6/1 kV', conductor: 'Cu', size: '35', cores: 3, insulation: 'XLPE', screen: '', armour: '', sheath: 'LSHF', diameter: 26, weight: 1420, standard: 'IEC 60502-1' },
    [['FC-CU', 930, 'CONDUCTOR'], ['FC-XLPE', 90, 'INSULATION'], ['FC-FILL', 90, 'ASSEMBLY'], ['FC-LSHF', 310, 'SHEATH']]),
];
/** Scenario "a BOM with two weights": a second weight for the sheath of the medium voltage cable. */
export const BOM_CONFLICT = { material: '99000003', raw: 'FC-PVCS', weights: [540, 610] };
/** The BOM that arrives later for the control cable. */
export const LATE_BOM = { material: '99000004', bom: [['FC-CU', 285, 'CONDUCTOR'], ['FC-PVCB', 215, 'INSULATION'], ['FC-PVCS', 140, 'SHEATH']] };
/** A cable the Technical Office builds on the quotation because it is not in the Cable Master. */
export const NEW_CABLE = { material: '99000006', description: 'Cu / EPR / PVC 0.6/1 kV 3X50 mm2 flexible service', diameter: 31, weight: 2100,
  parameters: [['Cable Family', 'UGC Power Cable'], ['Voltage Level', 'LV'], ['Voltage Rating', /0\.6\/1/], ['Standard', /60502-1/], ['Conductor Material', 'Copper (Cu)'], ['Construction Class', /Class 5/], ['Conductor Size', '50'], ['No. of Cores', '3'], ['Insulation Material', 'EPR'], ['Outer Sheath (Jacket)', 'PVC']],
  bom: [['FC-CU', 1330, 'CONDUCTOR'], ['FC-XLPE', 260, 'INSULATION'], ['FC-PVCS', 510, 'SHEATH']] };
