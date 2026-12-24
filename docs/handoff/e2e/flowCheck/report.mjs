// Writes the picture report (Arabic, made for a phone) from the last run: <E2E_WORK>/flow-check/report/index.html + img/.
import fs from 'node:fs';
import path from 'node:path';
import { WORK } from '../e2eEnv.mjs';
import { FINDINGS, NOT_COVERED } from './findings.mjs';
import { SCENARIOS } from './scenarioSteps.mjs';

const OUT = path.join(WORK, 'flow-check');
const REPORT = path.join(OUT, 'report');
const file = path.join(OUT, 'results.json');
const results = Object.values(fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {}).sort((a, b) => a.key.localeCompare(b.key));
fs.rmSync(REPORT, { recursive: true, force: true });
fs.mkdirSync(path.join(REPORT, 'img'), { recursive: true });
for (const s of results) for (const st of s.steps) if (st.shot) fs.copyFileSync(path.join(OUT, 'shots', st.shot), path.join(REPORT, 'img', st.shot));

const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const show = (v) => (typeof v === 'number' || /^\d+(\.\d+)?$/.test(v ?? '') ? Number(v).toLocaleString('en-US', { maximumFractionDigits: 2 }) : esc(v ?? '—'));
const checks = results.flatMap((s) => s.steps.flatMap((st) => st.checks.map((c) => ({ ...c, scenario: s.key, shot: st.shot }))));
const figures = checks.filter((c) => c.hand);
const same = figures.filter((c) => c.ok).length;
const failed = checks.filter((c) => !c.ok && !c.known);
const seen = new Set(checks.map((c) => c.known).filter(Boolean));
const flow = results.filter((s) => SCENARIOS[s.key]);
const data = results.filter((s) => !SCENARIOS[s.key]);
const missing = Object.keys(SCENARIOS).filter((k) => !flow.some((s) => s.key === k));
const broken = results.filter((s) => s.failed || s.error);
const complete = !broken.length && !missing.length && data.length > 0;
const codes = [...new Set(results.map((s) => `${s.code.commit}${s.code.changed ? ' + changes' : ''}`))];
const shotOf = (id) => {
  const c = checks.find((x) => x.known === id);
  if (!c) return null;
  if (c.shot) return c.shot;
  return results.find((s) => s.key === c.scenario).steps.filter((st) => st.shot).at(-1)?.shot ?? null;
};
const pic = (file, alt) => `<button class="pic" type="button" data-src="img/${esc(file)}" aria-label="تكبير: ${esc(alt)}"><img src="img/${esc(file)}" alt="${esc(alt)}" loading="lazy"></button>`;
const table = (rows, first = 'بالإيد') => `<div class="scroll" tabindex="0"><table><thead><tr><th>البند</th><th>${first}</th><th>على الشاشة</th></tr></thead><tbody>${rows.map((c) => `<tr class="${c.ok ? '' : c.known ? 'known' : 'bad'}"><td>${esc(c.name)}</td><td dir="ltr">${show(c.expected)}</td><td dir="ltr">${show(c.shown)}</td></tr>`).join('')}</tbody></table></div>`;

const LEVEL = { high: 'مهم قبل التشغيل', medium: 'يتصلح بعدها', low: 'بسيط' };
const listed = Object.entries(FINDINGS).filter(([id]) => seen.has(id)).sort((a, b) => Object.keys(LEVEL).indexOf(a[1].level) - Object.keys(LEVEL).indexOf(b[1].level));
const important = listed.filter(([, f]) => f.level === 'high');
const finding = ([id, f]) => {
  const shot = f.level === 'low' ? null : shotOf(id);
  return `<article class="finding ${f.level}" id="${id}"><p class="level">${LEVEL[f.level]}</p><h3>${esc(f.title)}</h3><p>${esc(f.what)}</p><p class="fix"><b>المقترح:</b> ${esc(f.fix)}</p>${shot ? pic(shot, f.title) : ''}</article>`;
};
const scenario = (s, i) => {
  const all = s.steps.flatMap((st) => st.checks);
  const bad = all.filter((c) => !c.ok && !c.known).length + (s.error ? 1 : 0);
  const known = [...new Set(all.filter((c) => c.known).map((c) => c.known))];
  const numbers = all.filter((c) => c.hand);
  const wrong = all.filter((c) => !c.ok && !c.known);
  return `<section class="scenario" id="${esc(s.key)}"><h3>${i ? `${i}. ` : ''}${esc(s.title)}</h3>
<p class="verdict ${bad ? 'bad' : ''}">${bad ? `${bad} حاجة ماعدّتش` : `عدّى ${esc(SCENARIOS[s.key]?.end ?? '')}`}${known.length ? ` · ملاحظات: ${known.map((k) => `<a href="#${k}">${esc(FINDINGS[k]?.title ?? k)}</a>`).join('، ')}` : ''}</p>
${s.error ? `<p dir="ltr">${esc(s.error)}</p>` : ''}${wrong.length ? table(wrong, 'المطلوب') : ''}
<div class="strip" tabindex="0" aria-label="صور ${esc(s.title)}">${s.steps.filter((st) => st.shot).map((st, n) => `<figure>${pic(st.shot, st.text)}<figcaption><b>${n + 1}. ${esc(st.who)}</b> ${esc(st.text)}</figcaption></figure>`).join('')}</div>
${numbers.length ? `<details><summary>${numbers.filter((c) => c.ok).length} مطابق من ${numbers.length} حسبناهم بالإيد</summary>${table(numbers)}</details>` : ''}</section>`;
};
/** The three things the owner asked to see closely, from the first and the export quotation. */
const close = (key, test) => results.find((s) => s.key === key)?.steps.flatMap((st) => st.checks).filter((c) => c.hand && test.test(c.name)) ?? [];
const shot = (key, test) => results.find((s) => s.key === key)?.steps.find((st) => st.shot && test.test(st.text))?.shot;
const closeUp = (title, text, image, rows) => `<article class="close"><h3>${title}</h3><p>${text}</p>${image ? pic(image, title) : ''}${rows.length ? table(rows) : ''}</article>`;
const day = new Date(results.map((s) => s.at).sort().at(-1) ?? Date.now()).toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long', year: 'numeric' });
const hero = shot('s4', /container study/);

fs.writeFileSync(path.join(REPORT, 'index.html'), `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>تجربة الفلو بالصور</title>
<meta name="claude:search" content="Picture report of a full test run of the cable quotation flow on invented data: eight scenarios from Sales to Technical Office, Costing and back, screenshots of each step, hand-calculated cost, drum and container figures beside the screen's, and the findings to decide on. Arabic, test report, QA walkthrough.">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&display=swap">
<style>
:root{color-scheme:light dark;--bg:light-dark(#fff,#071524);--ink:light-dark(#0c2238,#e8f0f8);--blue:light-dark(#0050a2,#0a4a8c);--link:light-dark(#0050a2,#8fc3ff);--soft:light-dark(#e6eff8,#102a43);--hot:light-dark(#c93a1e,#ff8a6e);--line:light-dark(#b9cfe4,#28455f)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}html{scroll-padding-top:16px}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.7 "IBM Plex Sans Arabic",Tahoma,sans-serif;overflow-x:clip}
.band{padding:clamp(28px,4vw,56px) max(5vw,16px)}.in{max-width:1180px;margin:auto}pre{max-width:100%}
.top{background:var(--blue);color:#fff}.top .in{display:grid;gap:24px;grid-template-columns:minmax(0,1fr)}
h1{font-size:clamp(30px,5vw,48px);line-height:1.2;margin:0 0 12px;text-wrap:balance}h2{font-size:clamp(24px,3.4vw,34px);line-height:1.3;margin:0 0 8px}h3{font-size:20px;line-height:1.45;margin:0 0 6px}
p{margin:0 0 10px;max-width:66ch}a{color:var(--link)}
.nums{display:flex;flex-wrap:wrap;gap:12px 32px;margin:20px 0 0;padding:0;list-style:none}.nums b{display:block;font-size:34px;line-height:1.1}
.soft{background:var(--soft)}
nav{display:flex;gap:10px;overflow-x:auto;padding:14px max(5vw,16px);border-bottom:1px solid var(--line)}nav a{flex:none;padding:8px 14px;border:1px solid var(--line);text-decoration:none;min-height:44px;display:flex;align-items:center}
.grid{display:grid;gap:28px;grid-template-columns:minmax(0,1fr);margin-top:22px}
.finding .level{font-size:14px;margin:0;font-weight:600}.finding.high .level{color:var(--hot)}.fix{color:var(--ink)}
.pic{display:block;width:100%;padding:0;border:1px solid var(--line);background:#fff;cursor:zoom-in;aspect-ratio:4/3;overflow:hidden}.pic img{display:block;width:100%;height:100%;object-fit:cover;object-position:top}
.top .pic{aspect-ratio:16/11}.top .pic img{object-position:50% 34%}
.pic:focus-visible,summary:focus-visible,nav a:focus-visible,.strip:focus-visible,dialog button:focus-visible{outline:3px solid var(--hot);outline-offset:2px}
.scenario{margin-top:36px}.verdict{font-weight:600}.verdict.bad{color:var(--hot)}
.strip{display:flex;gap:14px;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:10px}.strip figure{flex:none;width:min(82vw,420px);margin:0;scroll-snap-align:start}figcaption{padding-top:8px;font-size:15px;line-height:1.6}
details{margin-top:12px}summary{cursor:pointer;min-height:44px;display:flex;align-items:center;font-weight:600;color:var(--link)}
.scroll{overflow-x:auto;margin-top:10px}table{border-collapse:collapse;width:100%;font-size:14px;font-variant-numeric:tabular-nums}th,td{padding:7px 8px;border-bottom:1px solid var(--line);text-align:start;vertical-align:top}td[dir=ltr]{text-align:right}.known td{color:var(--hot);font-weight:600}.bad td{background:var(--hot);color:#fff}
pre{direction:ltr;text-align:left;overflow-x:auto;padding:14px;background:var(--bg);border:1px solid var(--line);font-size:14px}
dialog{width:100vw;height:100dvh;max-width:none;max-height:none;border:0;padding:0;background:#0b1622}dialog .view{height:100%;overflow:auto;-webkit-overflow-scrolling:touch}dialog img{display:block;width:100%;max-width:1100px;margin:auto;cursor:zoom-in}dialog img.big{width:240%;max-width:none;cursor:zoom-out}
dialog button{position:fixed;inset-block-start:12px;inset-inline-start:12px;min-height:44px;padding:8px 18px;border:0;background:#fff;color:#0c2238;font:600 16px "IBM Plex Sans Arabic",Tahoma,sans-serif}
@media(min-width:860px){.top .in{grid-template-columns:minmax(0,1fr) minmax(0,1fr);align-items:center}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.three{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
</style></head><body>
<header class="band top"><div class="in"><div><h1>${complete ? 'الفلو بيكمّل من السيلز لحد الـ Sales Order' : broken.length ? 'في خطوات ماعدّتش في التجربة' : 'التجربة ماكملتش كل السيناريوهات'}</h1>
${broken.length ? `<p>ماعدّاش: ${broken.map((s) => esc(s.title)).join('، ')}.</p>` : ''}${missing.length ? `<p>ماتشغّلش: ${missing.map((k) => esc(SCENARIOS[k].title)).join('، ')}.</p>` : ''}
<p>${important.length ? `بس في ${important.length} حاجات لازم تتصلح أو تاخدوا فيها قرار قبل الشغل الحقيقي.` : 'ومفيش ملاحظة مهمة مفتوحة.'} التجربة على داتا وهمية: 5 كابلات و4 درامات وأسعار بالكيلو، يوم ${esc(day)}.</p>
<ul class="nums"><li><b>${flow.filter((s) => !s.failed && !s.error).length} من ${Object.keys(SCENARIOS).length}</b>سيناريو عدّى كل خطواته</li><li><b>${same} من ${figures.length}</b>رقم واختيار مطابق للحساب بالإيد</li><li><b>${checks.filter((c) => c.ok).length} من ${checks.length}</b>فحص طلع زي المتوقع</li></ul></div>
${hero ? pic(hero, 'الـ container study لطلب التصدير') : ''}</div></header>
<nav aria-label="أقسام التقرير"><a href="#decide">الملاحظات</a><a href="#close">التسعير والدرامات والـ containers</a>${flow.map((s, i) => `<a href="#${esc(s.key)}">${i + 1}. ${esc(s.title.split(/[:،]/)[0])}</a>`).join('')}<a href="#again">إعادة التجربة</a></nav>
<main>
<div class="band" id="decide"><div class="in"><h2>اللي طلع من التجربة</h2><p>السيستم نفسه ماتغيّرش فيه حاجة، دي ملاحظات بس. دوس على أي صورة تكبرها.</p><div class="grid">${listed.map(finding).join('')}</div></div></div>
<div class="band soft" id="close"><div class="in"><h2>التسعير والدرامات والـ containers عن قرب</h2><p>كل رقم اتحسب بالإيد من نفس الداتا، برا السيستم، واتحط جنب رقم الشاشة. الأحمر هو الفرق.</p><div class="grid three">
${closeUp('شكل التسعير عند الكوستنج', 'كل كابل: المعدن، وباقي الخامات، والهالك، والدرامات، والمصاريف.', shot('s1', /كل كابل بالـ BOM وسعر الكيلو/), close('s1', /^الكابل 2:/))}
${closeUp('حساب الدرامات', 'السيستم بيختار الدرام من مقاسه وحمولته والسماحية. الحساب بالإيد ماشي بنفس قواعد الاختيار دي.', shot('s4', /قسّمهم على درامات/), [...close('s1', /^درامات/), ...close('s4', /^درامات/)])}
${closeUp('الـ container study', 'طلب تصدير 19.2 كيلومتر. الدرام اللي قطره 2.4 متر محتاج container عالي. الحساب بالإيد بنفس قواعد الرص، والسيستم نفسه كاتب على الخطة إنها مبدئية.', hero, close('s4', /container|عدد الدرامات|الوزن الإجمالي/))}
</div></div></div>
<div class="band"><div class="in"><h2>السيناريوهات بالصور</h2><p>اسحب الصور بالجنب.</p>${flow.map((s, i) => scenario(s, i + 1)).join('')}${data.map((s) => scenario(s, 0)).join('')}</div></div>
<div class="band soft" id="again"><div class="in"><h2>إعادة التجربة</h2><p>أمر واحد بيمسح داتابيز التجربة ويعملها من الأول، ويدخّل الداتا من الشاشات، ويمشي كل السيناريوهات ويكتب التقرير ده. هيتشغّل بعد كل خطوة تنضيف عشان نتأكد إن مفيش حاجة ضاعت. مابيشتغلش غير على داتابيز تجربة محلية اسمها بينتهي بـ _e2e.</p><pre>docs/handoff/e2e/flowCheck/run.sh</pre><p>نسخة السيستم: <span dir="ltr">${codes.map(esc).join(' / ')}</span>${codes.length > 1 ? ' (النتايج من أكتر من نسخة)' : ''}</p><p><b>اللي التجربة مغطتهوش:</b> ${NOT_COVERED.map(esc).join('، ')}.</p></div></div>
</main>
<dialog id="zoom"><button type="button" id="shut">إغلاق</button><div class="view"><img id="full" alt=""></div></dialog>
<script>{const d=document.getElementById('zoom'),f=document.getElementById('full');document.addEventListener('click',e=>{const b=e.target.closest('.pic');if(!b)return;f.src=b.dataset.src;f.alt=b.querySelector('img').alt;f.className='';d.showModal();d.querySelector('.view').scrollTo(0,0)});f.addEventListener('click',()=>f.classList.toggle('big'));document.getElementById('shut').addEventListener('click',()=>d.close())}</script>
</body></html>`);
console.log(`report: ${path.join(REPORT, 'index.html')} · figures ${same}/${figures.length} · findings ${[...seen].sort().join(', ')}${failed.length ? ` · NEW DIFFERENCES ${failed.length}` : ''}`);
