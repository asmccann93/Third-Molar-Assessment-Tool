/*
 * Third molar tool - the downloaded PDF summary.
 *
 *   npm install playwright --no-save
 *   node tests/third-molar-pdf.cjs
 *
 * "Download PDF summary" is a different code path from Print: it builds the
 * document with pdf-lib rather than printing the DOM. It is the artefact that
 * leaves the building with a referral, so it gets its own checks.
 *
 * Needs poppler-utils for pdftotext. Hand-run; not in CI.
 */

const { chromium } = require('playwright');
const http=require('node:http'), fs=require('node:fs'), path=require('node:path');
const { execFileSync } = require('node:child_process');
const ROOT = require('node:path').resolve(__dirname, '..');
const PAGE=process.env.TM_PAGE||'/third-molar/';
const OUT = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'tm-pdf-'));
const T={'.html':'text/html','.js':'text/javascript','.png':'image/png','.webp':'image/webp','.woff2':'font/woff2','.json':'application/json','.webmanifest':'application/manifest+json'};
let pass=0,fail=0;
const ok=(l,c,d='')=>{if(c){pass++;console.log(`  PASS  ${l}`);}else{fail++;console.log(`  FAIL  ${l}${d?'  — '+d:''}`);}};
const srv=http.createServer((q,r)=>{const u=decodeURIComponent(q.url.split('?')[0]);let f=path.join(ROOT,u);if(u.endsWith('/'))f=path.join(f,'index.html');
 if(!f.startsWith(ROOT)||!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);r.end();return;}
 r.writeHead(200,{'Content-Type':T[path.extname(f)]||'application/octet-stream'});fs.createReadStream(f).pipe(r);});
srv.listen(0,'127.0.0.1',async()=>{
 const base=`http://127.0.0.1:${srv.address().port}`;
 const b=await chromium.launch(); const c=await b.newContext({viewport:{width:1200,height:900},acceptDownloads:true});
 const p=await c.newPage();
 const steps=require('./third-molar-steps.cjs');
 const ct=(t)=>steps.tap(p,t), yn=(n,v)=>steps.yesNo(p,n,v), go=()=>steps.next(p);
 await steps.install(p); await steps.begin(p,base+PAGE);
 await ct('38 (lower left)');await go();
 await steps.reason(p);await steps.reason(p,'Caries in the second molar');await go();
 await yn(0,'Yes');await go();
 await ct('51+');await go();
 await yn(0,'Yes');await ct('Haemophilia or von Willebrand disease');await go();
 await yn(0,'Yes');await yn(1,'Yes');await yn(2,'Yes');await go();
 await yn(0,'Yes');await go();
 await ct('Carious or unrestorable crown');await go();   // crown state (v1.7.0)
 await ct('Curved');await go();
 await ct('Disto-angular');await go();
 await ct('Below the cervical line');await go();
 await ct('most or all of the third molar lies within the ramus');await go();
 await ct('Darkening of the root');await ct('Diversion of the inferior alveolar canal');await go();
 await p.waitForTimeout(400);
 await p.locator('input[type="text"]').first().fill('Mr A McCann');
 await p.waitForTimeout(150);
 const screenFlat=(await p.locator('#root').innerText()).replace(/\s+/g,' ');

 const dl=p.waitForEvent('download',{timeout:30000});
 await ct('Download PDF summary');
 const d=await dl; const f=path.join(OUT,'download.pdf'); await d.saveAs(f);
 const text=execFileSync('pdftotext',['-layout',f,'-'],{encoding:'utf8'});
 const flat=text.replace(/\s+/g,' ');
 const npages=text.split('\f').filter(x=>x.trim()).length;
 console.log(`\nThe downloaded PDF summary\n-------------------------\n  (${npages} pages, filename ${d.suggestedFilename()})`);

 ok('the score and its three components are in the PDF',
   /Surgical Difficulty Score: 10 \/ 10/.test(flat) && /Angulation: 4/.test(flat) && /Depth: 3/.test(flat) && /Available space: 3/.test(flat), flat.slice(0,200));
 ok('the suggested provider is in the PDF', /Suggested provider: Refer to a Specialist Oral Surgeon/.test(flat), '');
 /* This case scores 10, which is already the top referral tier, so haemophilia
    has nothing to escalate. The guarantee is that the PDF does not claim an
    escalation that did not happen - the screen does not, and the two must
    agree. Escalation from a low score is covered in drive.cjs. */
 ok('the PDF claims no escalation when the score is already at the top tier',
   !/Escalated above the surgical difficulty score/.test(flat) &&
   !/Escalated above the surgical difficulty score/.test(screenFlat), '');
 ok('the assessor name and date are in the PDF', /Assessed by: Mr A McCann/.test(flat) && /Date: \d+ \w+ \d{4}/.test(flat), '');
 // A record has to say which edition of the tool wrote it. The version number gave way
 // to the two dates on 30 December 2026. Read from the source rather than hard-coded,
 // so a new date does not look like a defect and a missing one still does.
 const source = fs.readFileSync(ROOT+'/third-molar/src/bundle_entry.jsx','utf8');
 const [updated, checked] = ['UPDATED', 'CHECKED'].map((k) => (source.match(new RegExp(`${k} = "([^"]+)"`)) || [])[1]);
 ok(`the day the tool changed and the day its guidance was checked are on it (${updated}; ${checked})`,
   !!updated && !!checked && flat.includes(`Tool updated ${updated}. Guidance last checked ${checked}.`) && !/Tool version/.test(flat), flat.slice(0, 200));
 ok('so are the reasons for extraction, in words',
   /Reason for extraction: Repeated episodes of pericoronitis; caries in the second molar, or removal needed so that it can be restored/.test(flat), (flat.match(/Reason for extraction.{0,160}/) || [''])[0]);
 ok('the recorded responses are in the PDF', /Disto-angular/.test(flat) && /Class III/.test(flat) && /Darkening of the root/.test(flat), '');
 const screenFindings=(await p.locator('#root').innerText())
   .split(/SUGGESTED PROVIDER[^\n]*\n[^\n]*\n/)[1].split(/RECORDED RESPONSES/)[0]
   .split('\n').map(l=>l.trim()).filter(l=>l.length>60);
 const missing=screenFindings.filter(x=>!flat.includes(x.split(/\s+/).slice(0,8).join(' ')));
 ok(`every finding on screen is in the PDF (${screenFindings.length} of them)`,
   screenFindings.length>=10&&missing.length===0, missing.map(m=>m.slice(0,60)).join(' | '));
 ok('the disclaimer is in the PDF', /not designed to replace clinical judgement/.test(flat), '');
 ok('no text is drawn off the right edge (nothing lost to the margin)',
   !/\?\?\?/.test(flat), '');
 ok('the screen and the PDF agree on the provider',
   /Specialist Oral Surgeon/.test(screenFlat) && /Specialist Oral Surgeon/.test(flat), '');
 fs.writeFileSync(path.join(OUT,'download.txt'),text);
 console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
 await b.close(); srv.close(); process.exit(fail===0?0:1);
});
