import fs from 'node:fs';
const o=JSON.parse(fs.readFileSync('docs/import-center/task-8.5-final/data/analysis_stats.json','utf8'));
const c=o.codeVsColumns; 
for(const k of Object.keys(c)){ const v=c[k]; if(v.equal||v.equalCI||v.appValueContainedInC2Value||v.c2ValueContainedInAppValue||v.samePrefix5) console.log(k, JSON.stringify(v)); }
console.log('n per', Object.values(c)[0]);
console.log(o.materialNoEqualsItemCode, o.exactApp, JSON.stringify(o.customerCodeDistinct), o.itemCodeDistinctCount);
console.log(JSON.stringify(o.customerCodeTokenInDesignation,null,1));
console.log(JSON.stringify(o.itemCodePatternSample,null,1));
console.log(JSON.stringify(o.officialSourceCheck), JSON.stringify(o.officialDrumCheck));
