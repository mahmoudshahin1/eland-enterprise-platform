import fs from 'node:fs';
const o=JSON.parse(fs.readFileSync('docs/import-center/task-8.5-final/data/analysis_stats.json','utf8'));
const keys=process.argv.slice(2);
for(const k of keys){ console.log('==',k); console.log(JSON.stringify(k.split('.').reduce((a:any,p)=>a?.[p],o),null,1)); }
