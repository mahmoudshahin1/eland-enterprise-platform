function u(t){if(!(t!=null&&t.quotationNumber))return"";const o=Number(t.versionNo);return Number.isFinite(o)&&o>0?`${t.quotationNumber} V${o}`:t.quotationNumber}export{u as q};
