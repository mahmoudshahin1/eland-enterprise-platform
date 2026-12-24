// Shared: compute per-row evidence signals for All Materials.
import fs from 'node:fs';
import { readWorkbookSheet, cacheFile, norm } from './lib';
const J = (n: string) => JSON.parse(fs.readFileSync(cacheFile(n), 'utf8'));
export function loadAll() {
  const am = readWorkbookSheet('All Materials');
  const cables = readWorkbookSheet('Cables');
  const drums = readWorkbookSheet('Drums');
  const usage = readWorkbookSheet('Drums Used per Cable');
  const putup = readWorkbookSheet('Put-up to Drums');
  const mk = (a: any[]) => new Set<string>(a.map((x) => x.m ?? x.materialNumber).filter(Boolean));
  const dbom = mk(J('parents_dbom.json')), routing = mk(J('parents_routing.json')), mbom = mk(J('parents_mbom.json')), dbomitem = mk(J('parents_dbomitem.json'));
  const comps: any[] = J('components.json');
  const compMap = new Map<string, any>(comps.map((c) => [c.component_no, c]));
  const app: any[] = J('app_rawmaterial.json'); const dev: any[] = J('dev_rawmaterial.json');
  const cableApp = new Set<string>(J('app_cablemaster_keys.json').map((x: any) => x.materialNumber));
  const cableSet = new Set(cables.map((r) => String(r['Material No.'])));
  const drumSet = new Set(drums.map((r) => String(r['Drum No.'])));
  const usageSet = new Set(usage.map((r) => String(r['Material No.'])));
  return { am, cables, drums, usage, putup, dbom, routing, mbom, dbomitem, comps, compMap, app, dev, cableApp, cableSet, drumSet, usageSet };
}
export function signalsFor(r: any, L: ReturnType<typeof loadAll>) {
  const m = r['Material No.'] == null ? null : String(r['Material No.']);
  const c = m ? L.compMap.get(m) : undefined;
  return {
    hasMaterialNo: m !== null,
    inCablesSheet: !!m && L.cableSet.has(m),
    inDrumsSheet: !!m && L.drumSet.has(m),
    inDrumsUsedPerCable: !!m && L.usageSet.has(m),
    dbomHeader: !!m && L.dbom.has(m),
    dbomItemsParent: !!m && L.dbomitem.has(m),
    routingParent: !!m && L.routing.has(m),
    mbomParent: !!m && L.mbom.has(m),
    producedInHouse: !!m && (L.dbom.has(m) || L.dbomitem.has(m) || L.routing.has(m) || L.mbom.has(m)),
    usedAsComponent: !!c,
    usedAsComponentCount: c ? c.dbom_item_lines + c.mbom_lines : 0,
    inAppCableMaster: !!m && L.cableApp.has(m),
    inAppRawMaterialExact: !!m && L.app.some((x) => x.code === m),
  };
}
