// Pull evidence from the DEV staging batch + APP RawMaterial (SELECT only) into a local cache.
import { psqlJson, currentDb, DEV, APP, cacheFile, wj } from './lib';
const BATCH = `(select id from "ImportBatch" where "batchNumber" like 'REVIEW-%' order by id limit 1)`;
console.log('DEV db:', currentDb(DEV), '| APP db:', currentDb(APP));
const rowsOf = (dt: string) => `"ImportSourceRow" r join "ImportSourceSheet" s on s.id=r."sheetId" where r."batchId"=${BATCH} and s."selectedDataType"='${dt}' and r.status<>'DUPLICATE'`;

// distinct material numbers per parent sheet (non-DUPLICATE rows, as relations.ts uses)
for (const [dt, key] of [['c2_dbom', 'dbom'], ['c2_routing', 'routing'], ['c2_mbom', 'mbom'], ['c2_dbom_item', 'dbomitem']] as const) {
  const r = psqlJson<{ m: string; n: number }>(DEV, `select r."normalizedJson"->>'materialNumber' m, count(*) n from ${rowsOf(dt)} group by 1`);
  wj(cacheFile(`parents_${key}.json`), r); console.log(key, 'distinct parents', r.length);
}
// per distinct componentNo across DBOM Items + MBOM (exactly the set relations.ts uses)
const comps = psqlJson(DEV, `
with u as (
  select 'c2_dbom_item' dt, s."sheetName", r."rowNumber", r.id, r."normalizedJson" nj from ${rowsOf('c2_dbom_item')}
  union all
  select 'c2_mbom', s."sheetName", r."rowNumber", r.id, r."normalizedJson" from ${rowsOf('c2_mbom')}
), c as (select * from u where nj->>'componentNo' is not null and nj->>'componentNo'<>'')
select nj->>'componentNo' component_no,
  count(*) filter (where dt='c2_dbom_item') dbom_item_lines,
  count(*) filter (where dt='c2_mbom') mbom_lines,
  count(distinct nj->>'materialNumber') parent_count,
  (array_agg(distinct nj->>'materialNumber'))[1:5] parent_sample,
  (array_agg(distinct nj->>'componentDesignation') filter (where nj->>'componentDesignation' is not null))[1:3] designations,
  (array_agg(distinct nj->>'componentType') filter (where nj->>'componentType' is not null)) component_types,
  (array_agg(distinct nj->>'materialType') filter (where nj->>'materialType' is not null)) material_types,
  (array_agg(distinct nj->>'layerPart') filter (where nj->>'layerPart' is not null)) layer_parts,
  min(id) first_row_id
from c group by 1 order by 1`);
wj(cacheFile('components.json'), comps); console.log('distinct components', comps.length);
// first occurrence row (lowest rowNumber) per component, separately for DBOM Items and MBOM
for (const [dt, file] of [['c2_dbom_item', 'components_first_dbom.json'], ['c2_mbom', 'components_first_mbom.json']] as const) {
  const first = psqlJson(DEV, `
select distinct on (nj->>'componentNo') nj->>'componentNo' component_no, "sheetName" sheet, "rowNumber" row_number, nj->>'materialNumber' parent, nj->>'variant' variant, nj->>'routingVariant' routing_variant, nj->>'position' position, nj->>'operationNo' operation_no, nj->>'quantity' quantity, nj->>'quantityInclScrap' qty_incl_scrap, nj->>'forQuantity' for_quantity, nj->>'elementCount' element_count, nj->>'componentDesignation' designation, nj->>'componentType' component_type
from (select s."sheetName", r."rowNumber", r.id, r."normalizedJson" nj from ${rowsOf(dt)}) x
where nj->>'componentNo' is not null and nj->>'componentNo'<>''
order by nj->>'componentNo', "rowNumber"`);
  wj(cacheFile(file), first); console.log(file, first.length);
}
const rel = psqlJson(DEV, `select "fromKey", resolved from "ImportRelation" where "batchId"=${BATCH} and "relationType"='COMPONENT_RAW_MATERIAL'`);
wj(cacheFile('relations.json'), rel); console.log('relations', rel.length, 'resolved', rel.filter((x: any) => x.resolved).length);
wj(cacheFile('dev_rawmaterial.json'), psqlJson(DEV, `select * from "RawMaterial"`));
wj(cacheFile('app_rawmaterial.json'), psqlJson(APP, `select * from "RawMaterial"`));
wj(cacheFile('app_cablemaster_keys.json'), psqlJson(APP, `select "materialNumber" from "CableMaster"`));
console.log('done');
