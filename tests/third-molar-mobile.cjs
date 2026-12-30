/*
 * Third molar tool - the summary at phone width.
 *
 *   npm install playwright --no-save
 *   node tests/third-molar-mobile.cjs
 *
 * The recorded-response row labels do not wrap, which is what keeps them out of
 * the value column on paper. The cost of that is a page that can be pushed wider
 * than a phone screen, so it is asked of the rendered page at 390px, both arches.
 *
 * Hand-run; not in CI.
 */

const { chromium } = require('playwright');
const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const ROOT = require('node:path').resolve(__dirname, '..');
const PAGE=process.env.TM_PAGE||'/third-molar/';
const T={'.html':'text/html','.js':'text/javascript','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.json':'application/json','.webmanifest':'application/manifest+json'};
let pass=0,fail=0;
const ok=(l,c,d='')=>{if(c){pass++;console.log(`  PASS  ${l}`);}else{fail++;console.log(`  FAIL  ${l}${d?'  — '+d:''}`);}};
const srv=http.createServer((q,r)=>{const u=decodeURIComponent(q.url.split('?')[0]);let f=path.join(ROOT,u);if(u.endsWith('/'))f=path.join(f,'index.html');
 if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);r.end();return;}
 r.writeHead(200,{'Content-Type':T[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r);});
srv.listen(0,'127.0.0.1',async()=>{
 const base=`http://127.0.0.1:${srv.address().port}`;
 const b=await chromium.launch();
 for (const arch of ['lower','upper']) {
  const c=await b.newContext({viewport:{width:390,height:844},deviceScaleFactor:1});
  const p=await c.newPage();
  const steps=require('./third-molar-steps.cjs');
  const ct=(t)=>steps.tap(p,t), yn=(n,v)=>steps.yesNo(p,n,v), go=()=>steps.next(p);
  await steps.install(p); await steps.begin(p,base+PAGE);
  await ct(arch==='upper'?'18 (upper right)':'38 (lower left)');await go();
  await steps.reason(p);await go();
  await yn(0,'Yes');await go();
  await ct('51+');await go();
  await yn(0,'Yes');await ct('Haemophilia or von Willebrand disease');
  await ct('A direct oral anticoagulant');await ct('Type 1 or type 2 diabetes');await go();
  await yn(0,'Yes');await yn(1,'Yes');await yn(2,'Yes');await go();
  await yn(0,'Yes');await go();
  await ct('Carious or unrestorable crown');await go();   // crown state (v1.7.0)
  await ct('Curved');await go();
  if(arch==='upper'){
    await ct('Mesio-angular');await go();
    await ct('Impacted against the distal root of the second molar');await go();
    await ct('Palatal');await go();
    await ct('projecting into or superimposed on the antrum');await go();
    await ct('Below the cervical line');await go();
    await ct('Over-erupted or unopposed');await ct('Ankylosis or hypercementosis suspected');
    await ct('Chronic periapical infection');await go();
  } else {
    await ct('Disto-angular');await go();
    await ct('Below the cervical line');await go();
    await ct('most or all of the third molar lies within the ramus');await go();
    await ct('Darkening of the root');await ct('Diversion of the inferior alveolar canal');
    await ct('Narrowing of the inferior alveolar canal');await go();
  }
  await p.waitForTimeout(400);
  const m=await p.evaluate(()=>({
    scroll: document.documentElement.scrollWidth,
    client: document.documentElement.clientWidth,
    widest: (()=>{let w=0,n='';document.querySelectorAll('#root *').forEach(el=>{const r=el.getBoundingClientRect();
      if(r.right>w){w=r.right;n=el.tagName+'.'+(el.className||'');}});return {w:Math.round(w),n};})()
  }));
  ok(`${arch} arch summary does not scroll sideways at 390px`,
    m.scroll <= m.client + 1, `scrollWidth ${m.scroll} vs ${m.client}; widest ${m.widest.w}px (${m.widest.n})`);
  await c.close();
 }
 console.log(`\n  ${pass} passed, ${fail} failed`);
 await b.close(); srv.close(); process.exit(fail===0?0:1);
});
