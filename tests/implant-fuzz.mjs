/* The implant form, driven at random: 100 sessions of 60 random taps, typed
   measurements (valid and not), list choices and library picks, with a fixed
   seed so a failure can be replayed (node tests/implant-fuzz.mjs <seed>).
   After every action it checks what no single scripted test pins down:
   - no "undefined", "NaN", "[object" or "Infinity" on the page, in the
     copied plan or in the referral letter, and no exception or page error;
   - no duplicate ids, and no button without a name;
   - what fits agrees with the checks: a size it shows always passes;
   - an implant is named only while its library size stands;
   - the step bar's counts equal the questions the plan lists as not
     recorded (less those answered "Not assessed", which count as answered). */
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '../implant/index.html'), 'utf8');
const libSrc = readFileSync(join(here, '../implant/library.js'), 'utf8');
const Lib = await import('data:text/javascript;base64,' + Buffer.from(libSrc).toString('base64'));
let seed = +(process.argv[2] || 2026); const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647, pickOne = (a) => a[Math.floor(rnd() * a.length)];
const problems = new Map(); const note = (k, v) => { if (!problems.has(k)) problems.set(k, v); };
const MMVALS = ['', '7', '6.5', '0', '-2', '12.55', 'ten', '4,5', ' 8 ', '100', '3.333', '1e3', '.5', '5.', '40', '40.01', '0.01'];
for (let run = 0; run < +(process.env.RUNS || 100); run++) {
  const errors = [];
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/implant/',
    beforeParse(win) { win.scrollTo = () => {}; win.print = () => {}; win.navigator.clipboard = { writeText: async () => {} };
      win.addEventListener('error', (e) => errors.push(e.message)); } });
  const win = dom.window, doc = win.document, L = win.__implant;
  if (rnd() < 0.7) L.setLibrary(Lib);
  const click = (el) => el && el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
  const act = () => {
    const r = rnd();
    const btns = [...doc.querySelectorAll('#root button, #root [data-tooth]')];
    if (r < 0.06) click(doc.querySelector('.rail button[data-step="3"]'));
    else if (r < 0.45 && btns.length) click(pickOne(btns));
    else if (r < 0.7) { const ins = [...doc.querySelectorAll('#root input[data-mm]')]; if (ins.length) { const el = pickOne(ins); el.focus(); el.value = pickOne(MMVALS); el.dispatchEvent(new win.Event('input', { bubbles: true })); } }
    else if (r < 0.8 && doc.querySelector('#lib-line')) {
      // a whole pick from the library: line, model, length
      for (const id of ['lib-line', 'lib-model', 'lib-len']) {
        const el = doc.getElementById(id); if (!el) break;
        const opts = [...el.options].filter((o) => o.value); if (!opts.length) break;
        el.value = pickOne(opts).value; el.dispatchEvent(new win.Event('change', { bubbles: true }));
      }
    }
    else if (r < 0.9) { const sels = [...doc.querySelectorAll('#root select')]; if (sels.length) { const el = pickOne(sels); const opts = [...el.options]; if (opts.length) { el.value = pickOne(opts).value; el.dispatchEvent(new win.Event('change', { bubbles: true })); } } }
    else { const cb = doc.querySelector('#lib-all'); if (cb) { cb.checked = !cb.checked; cb.dispatchEvent(new win.Event('change', { bubbles: true })); } }
  };
  win.confirm = () => true;
  const origConfirm = win.confirm;
  try {
    for (let i = 0; i < 60; i++) {
      act();
      const text = doc.querySelector('#root').textContent;
      for (const bad of ['undefined', 'NaN', '[object', 'null mm', 'Infinity']) if (text.includes(bad)) note('text contains ' + bad, text.slice(Math.max(0, text.indexOf(bad) - 120), text.indexOf(bad) + 60));
      const ids = [...doc.querySelectorAll('[id]')].map((e) => e.id); const dup = ids.filter((x, k) => ids.indexOf(x) !== k);
      if (dup.length) note('duplicate id ' + dup[0], win.eval('JSON.stringify({step, showResult})'));
      const noname = [...doc.querySelectorAll('#root button')].filter((b) => !(b.textContent.trim() || b.getAttribute('aria-label')));
      if (noname.length) note('button without a name', noname[0].outerHTML.slice(0, 120));
      const a = win.eval('answers');
      const r = L.evaluate(a);
      const pt = L.planText(r), lt = L.letterText(r);
      for (const bad of ['undefined', 'NaN', '[object']) { if (pt.includes(bad)) note('plan text contains ' + bad, pt); if (lt.includes(bad)) note('letter contains ' + bad, lt); }
      // what fits must agree with the checks
      const f = L.whatFits(a);
      if (f.dia !== null && f.dia > 0 && f.len !== null && f.len > 0 && !L.sizeFits(f.dia, f.len)) note('whatFits size fails the checks', JSON.stringify({ a, f }));
      if (f.dia !== null && f.dia > 0 && f.len !== null && f.len > 0 && L.sizeFits(f.dia + 0.1, f.len) && L.sizeFits(f.dia, f.len + 0.1)) note('whatFits not the widest/longest', JSON.stringify({ a, f }));
      // a named implant must match its size
      const nm = pt.match(/Implant: (Southern Implants[^\n]*), checked/);
      if (nm && !(a.implSize === String(a.dia) + '|' + String(a.len))) note('named implant with a changed size', JSON.stringify(a));
      // rail count must equal the plan's unknown questions per section
      const left = [...doc.querySelectorAll('.rail .left')].reduce((t, e) => t + +e.textContent, 0);
      const na = L.SECTIONS.flatMap((sec) => sec.qs).filter((q) => q.opts && q.opts.some((o) => o.unknown && o.v === a[q.id]) && (!q.when || (r.site && q.when(r.site)))).length;
      const unknownQs = r.unknown.filter((u) => !/^Not checked/.test(u)).length - na;
      if (doc.querySelector('.rail') && left !== unknownQs) note('rail count differs from not-recorded', JSON.stringify({ left, unknownQs, unk: r.unknown }));
    }
  } catch (e) { note('exception: ' + e.message, e.stack.split('\n').slice(0, 4).join(' | ')); }
  if (errors.length) note('page error: ' + errors[0], '');
}
if (problems.size) {
  console.log([...problems].map(([k, v]) => `  FAIL  ${k}\n        ${String(v).slice(0, 600)}`).join('\n'));
  process.exit(1);
}
console.log(`  PASS  ${+(process.env.RUNS || 100)} random sessions, 60 actions each (seed ${process.argv[2] || 2026}): no problems found`);
