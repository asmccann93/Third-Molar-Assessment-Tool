// tests/implant.mjs — the implant assessment page and its CBCT viewer core.
//
//   npm install jsdom --no-save
//   node tests/implant.mjs
//
// Offline and self-contained. The CBCT used here is a synthetic phantom built
// by this file, voxel by voxel, with known geometry: no scan of any person is
// involved, and none is needed to prove the ruler.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { dicomSlice, curvedPhantom, CURVED, onArch, zipFiles } from './phantom.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '../implant/index.html'), 'utf8');
const viewerSrc = readFileSync(join(here, '../implant/viewer.js'), 'utf8');

let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  cond ? pass++ : fail++;
  console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`);
};
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

// A device for matchMedia: its width, and what pointers it has.
const DEVICES = {
  phone: { width: 390, primaryFine: false, anyFine: false },
  desktop: { width: 1440, primaryFine: true, anyFine: true },
  touchLaptop: { width: 1280, primaryFine: false, anyFine: true },    // touchscreen laptop: screen is the primary pointer
  zoomedLaptop: { width: 820, primaryFine: true, anyFine: true },     // 1366 px laptop at 167% zoom
  ipad: { width: 1024, primaryFine: false, anyFine: false }
};
const mediaFor = (d) => (q) => {
  const w = q.match(/min-width:\s*(\d+)px/), ok = (!w || d.width >= +w[1]) &&
    (!/\(pointer: fine\)/.test(q) || d.primaryFine) && (!/any-pointer: fine/.test(q) || d.anyFine);
  return { matches: ok, media: q };
};
function boot({ desktop = false, device = null } = {}) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true,
    url: 'https://oralsurgeryassess.com/implant/',
    beforeParse(win) {
      win.scrollTo = () => {};
      if (desktop || device) win.matchMedia = mediaFor(DEVICES[device || 'desktop']);
      win.__copied = null;
      win.navigator.clipboard = { writeText: async (t) => { win.__copied = t; } };
      win.print = () => {};
    }
  });
  return { dom, win: dom.window, doc: dom.window.document, L: dom.window.__implant };
}
const $ = (doc, sel) => doc.querySelector(sel);
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));

/* ------------------------------------------------------------------ */
section('Whose tool it is, and the promise to store nothing');
{
  ok('the page is not to be indexed',
    /<meta name="robots" content="noindex, nofollow"/.test(html.replace(/<!--[\s\S]*?-->/g, '')));
  const top = boot().doc.querySelector('.own').textContent;
  ok('it says at the top whose patients it is for, and that the scan viewer is still being checked', /^For Aiden McCann\u2019s own patients only\. The scan viewer is still being checked, so measure in CS 3D Imaging or Romexis and type the figures in\.$/.test(top), top);
  ok('and nowhere that it is a preview', !/preview/i.test(html.replace(/<!--[\s\S]*?-->/g, '').replace(/\/\*[\s\S]*?\*\//g, '')));
  const code = html.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
  const stores = ['localStorage', 'sessionStorage', 'indexedDB', 'document.cookie'].filter((a) => code.includes(a));
  ok('it references no browser storage', stores.length === 0, stores.join(', '));
  const sends = ['fetch(', 'XMLHttpRequest', 'sendBeacon', 'WebSocket'].filter((a) => code.includes(a));
  ok('and has no way to send anything anywhere', sends.length === 0, sends.join(', '));
}

section('The opening page');
{
  const b = boot();
  const cover = b.doc.querySelector('#root').textContent;
  ok('it says the scan can be measured here on a computer, and typed on a phone', /On a computer, you can open the CBCT export here/.test(cover) && /On a phone, type them/.test(cover));
  ok('it no longer says the tool does not read images, and says nothing reads the scan for you', !/does not read images/.test(cover) && /Nothing reads the scan for you/.test(cover));
  ok('and that a scan is never uploaded', /never uploaded/.test(cover));
}

section('Sites');
{
  const { L } = boot();
  const s36 = L.siteInfo(36), s26 = L.siteInfo(26), s11 = L.siteInfo(11), s41 = L.siteInfo(41), s45 = L.siteInfo(45);
  ok('a lower molar is limited by the canal, which is a nerve', s36.limit.key === 'canal' && s36.limit.vital);
  ok('a lower premolar names the mental foramen', /mental foramen/.test(s45.limit.label) && s45.limit.vital);
  ok('an upper molar is limited by the sinus floor, which can be augmented', s26.limit.key === 'sinus' && !s26.limit.vital);
  ok('an upper incisor is in the aesthetic zone and limited by the nasal floor', s11.aesthetic && s11.limit.key === 'nasal');
  ok('a lower incisor is in the aesthetic zone (lower 33 to 43, confirmed 19 Dec 2026)', s41.aesthetic && s41.limit.key === 'border');
  ok('and a lower premolar is not', !s45.aesthetic && !L.siteInfo(34).aesthetic);
  ok('upper 14 to 24 and lower 33 to 43 are the whole aesthetic zone',
    [17,16,15,14,13,12,11,21,22,23,24,25,26,27,47,46,45,44,43,42,41,31,32,33,34,35,36,37].filter((t) => L.siteInfo(t).aesthetic).join() === '14,13,12,11,21,22,23,24,43,42,41,31,32,33');
  ok('lower canine and premolars, and only they, are foramen sites',
    [17,16,15,14,13,12,11,21,22,23,24,25,26,27,47,46,45,44,43,42,41,31,32,33,34,35,36,37].filter((t) => L.siteInfo(t).foramen).join() === '45,44,43,33,34,35');
}

section('Measurements');
{
  const { L } = boot();
  ok('a comma decimal is read', L.mm('6,5') === 6.5);
  ok('an empty box is "not measured", not zero', L.mm('') === null && L.mm('  ') === null);
  ok('nonsense is refused', Number.isNaN(L.mm('abc')));
  ok('an implausible figure is refused rather than used', Number.isNaN(L.mm('65')) && Number.isNaN(L.mm('0')) && Number.isNaN(L.mm('-3')));
}

section('Clearance checks');
{
  const { L } = boot();
  const D = L.FIGURES;
  const check = (a, key) => L.evaluate(a).checks.find((c) => c.key === key);

  let c = check({ tooth: 36, ht: '12', len: '10' }, 'ht');
  ok(`exactly ${D.vitalClearance} mm above the canal passes`, c && c.ok, c && c.text);
  c = check({ tooth: 36, ht: '12', len: '10.5' }, 'ht');
  ok('1.5 mm above the canal is flagged, and says to go shorter', c && !c.ok && /shorter/.test(c.text), c && c.text);

  c = check({ tooth: 26, ht: '8', len: '10' }, 'ht');
  ok('an implant 2 mm longer than the bone below the sinus is flagged as needing elevation',
    c && !c.ok && /2\.0 mm longer/.test(c.text) && /sinus floor elevation/i.test(c.text), c && c.text);
  c = check({ tooth: 26, ht: '10', len: '10' }, 'ht');
  ok('one that fits below the sinus floor passes', c && c.ok);

  c = check({ tooth: 36, md: '7', dia: '4' }, 'md');
  ok(`${D.toothClearance} mm to each tooth passes`, c && c.ok, c && c.text);
  c = check({ tooth: 36, md: '7', dia: '4.1' }, 'md');
  ok('less is flagged', c && !c.ok);

  c = check({ tooth: 36, bl: '6.5', dia: '4' }, 'bl');
  ok('1.25 mm of wall each side is flagged, shown as 1.25, and names grafting', c && !c.ok && /1\.25 mm/.test(c.text) && /Grafting/.test(c.text), c && c.text);

  const r = L.evaluate({ tooth: 36, dia: '4', len: '10' });
  ok('a blank measurement is never read as a pass: no check is made without it', r.checks.length === 0, JSON.stringify(r.checks));
  const r2 = L.evaluate({ tooth: 36, md: '7', ht: '12' });
  ok('and measurements with no proposed implant make no implant checks', r2.checks.length === 0);
  const r3 = L.evaluate({ tooth: 36, rest: '6' });
  ok(`restorative space under ${D.restorativeMin} mm is flagged without needing an implant`, r3.checks.some((x) => x.key === 'rest' && !x.ok));
  const r4 = L.evaluate({ tooth: 36, md: '65', dia: '4' });
  ok('an implausible measurement makes no check and is reported', r4.checks.length === 0 && r4.invalid.includes('md'));
}

section('Rating');
{
  const { L } = boot();
  ok('no findings is Straightforward', L.evaluate({ tooth: 36 }).rating === 'Straightforward');
  ok('the aesthetic zone adds to the score', L.evaluate({ tooth: 11 }).score === 2);
  const adv = L.evaluate({ tooth: 11, timing: 'present', placement: '1', smoking: 'light' });   // 2 + 2 + 1
  ok('a score of 5 is Advanced', adv.score === 5 && adv.rating === 'Advanced', `${adv.score} ${adv.rating}`);
  const cx = L.evaluate({ tooth: 26, timing: 'present', placement: '1', smoking: 'heavy', diabetes: 'poor', ht: '6', len: '10' });
  ok('a score of 8 or more is Complex', cx.score >= 8 && cx.rating === 'Complex', `${cx.score} ${cx.rating}`);
  const hard = L.evaluate({ tooth: 36, antires: 'cancer' });
  ok('a hard stop takes the case outside routine placement whatever the score', hard.score === 0 && hard.rating === 'Outside routine placement');
  ok('and it carries its own action (refer, here)', /Refer/.test(hard.hard[0].adv.action));
  /* On the plan the finding stands alone, so "No, or uncertain." had lost its question (29 December 2026). */
  const alone = L.SECTIONS.flatMap((s) => s.qs).flatMap((q) => (q.opts || []).filter((o) => o.hard).map((o) => o.say || o.t));
  ok('each reason a case is outside routine placement makes sense on its own', alone.length === 5 && alone.every((t) => /growth|drug|Radiotherapy|periodontitis|Sinus/.test(t) && !/^(Yes|No|None)\b/.test(t)), alone.join(' | '));
  ok('while growth still to complete says defer, not refer', /Defer/.test(L.evaluate({ tooth: 11, growth: 'no' }).hard[0].adv.action));
  const stale = L.evaluate({ tooth: 36, sinus: 'opaque' });
  ok('a finding that does not apply to the site is ignored by the assessment', !stale.advisories.some((x) => /sinus/i.test(x.q)) && stale.score === 0);
  const all = L.evaluate({});
  ok('unanswered questions are listed as not recorded, not treated as normal', all.unknown.length >= 10, String(all.unknown.length));
}

section('The figure shown never contradicts the verdict');
{
  const { L } = boot();
  const D = L.FIGURES;
  const check = (a, key) => L.evaluate(a).checks.find((c) => c.key === key);
  // Exact thresholds that floating point used to fail.
  ok('a 3.6 mm implant in a 6.6 mm gap has exactly 1.5 mm each side, and passes', check({ tooth: 36, md: '6.6', dia: '3.6' }, 'md').ok);
  ok('11.1 mm of bone and a 9.1 mm implant leave exactly 2 mm, and pass', check({ tooth: 36, ht: '11.1', len: '9.1' }, 'ht').ok);
  const c = check({ tooth: 36, md: '7', dia: '4.1' }, 'md');
  ok('1.45 mm is shown as 1.45, not rounded up to the threshold it fails', !c.ok && /1\.45 mm/.test(c.text), c.text);
  // Every one-decimal combination, both checks: the number on screen must agree with the verdict.
  const bad = [];
  for (let g = 50; g <= 90; g++) for (let d = 30; d <= 55; d++) {
    const md = (g / 10).toFixed(1), dia = (d / 10).toFixed(1);
    for (const key of ['md', 'bl']) {
      const r = check({ tooth: 36, [key]: md, dia }, key);
      const shown = parseFloat(r.text.match(/(-?\d+(\.\d+)?) mm/)[1]);
      if ((shown >= 1.5) !== r.ok) bad.push(`${key} ${md}/${dia}: shows ${shown}, ${r.ok ? 'passes' : 'fails'}`);
    }
  }
  for (let h = 60; h <= 180; h++) for (const len of ['6', '8', '10', '11.5', '13']) {
    const ht = (h / 10).toFixed(1), r = check({ tooth: 36, ht, len }, 'ht');
    const shown = parseFloat(r.text.match(/(-?\d+(\.\d+)?) mm/)[1]);
    if ((shown >= 2) !== r.ok) bad.push(`ht ${ht}/${len}: shows ${shown}, ${r.ok ? 'passes' : 'fails'}`);
  }
  ok('across every one-decimal case, the figure shown agrees with pass or fail', bad.length === 0, bad.slice(0, 3).join('; '));
  const h2 = check({ tooth: 36, ht: '11.96', len: '10' }, 'ht');
  ok('two-decimal entries are compared and shown at two decimals', !h2.ok && /1\.96 mm/.test(h2.text), h2.text);
}

section('A nerve breach is never rated straightforward');
{
  const { L } = boot();
  const r = L.evaluate({ tooth: 36, ht: '8', len: '10' });
  ok('an implant 2 mm into the canal is "Revise the proposed implant", not Straightforward',
    r.rating === 'Revise the proposed implant' && r.vitalBreach, `${r.rating} (score ${r.score})`);
  ok('and a hard stop still takes precedence', L.evaluate({ tooth: 36, ht: '8', len: '10', rt: 'jaw' }).rating === 'Outside routine placement');
  ok('an implant that clears the canal is rated normally', L.evaluate({ tooth: 36, ht: '12', len: '10' }).rating === 'Straightforward');
  ok('a sinus excess is not a nerve breach: it scores, and is rated (at least Advanced, as it needs a sinus floor elevation)',
    L.evaluate({ tooth: 26, ht: '8', len: '10' }).rating === 'Advanced' && !L.evaluate({ tooth: 26, ht: '8', len: '10' }).vitalBreach);
}

section('Nothing entered is silently ignored');
{
  const { L } = boot();
  for (const t of ['12..5', '10-12', '4.1/4.3', '6,5,1', 'about 6']) ok(`"${t}" is refused, not read as a number`, Number.isNaN(L.mm(t)));
  ok('"6.5 mm" and ".5" are read', L.mm('6.5 mm') === 6.5 && L.mm('.5') === 0.5);
  const r = L.evaluate({ ht: '9', len: '10' });
  ok('with no tooth selected, the tooth is listed as not recorded', r.unknown[0] === 'Which tooth is being replaced?');
  const t = L.planText(L.evaluate({ tooth: 36, md: '65', dia: '4' }));
  ok('an invalid measurement is named in the copied plan', /Not used, not valid measurements: Space between the adjacent teeth/.test(t), t);
  const t2 = L.planText(L.evaluate({ tooth: 26, ht: '8' }));
  ok('the copied height names what it was measured to', /Available bone height, crest to the sinus floor: 8 mm/.test(t2), t2);
  ok('a plan with nothing in it from the scan viewer has no warning about it', /^IMPLANT CASE ASSESSMENT\nSite: 26/.test(t2) && !/CHECK/.test(t2), t2.slice(0, 120));
  const border = L.evaluate({ tooth: 41, ht: '10', len: '11' }).checks.find((c) => c.key === 'ht');
  ok('a lower incisor reads "the bone above the inferior border"', /above the inferior border/.test(border.text), border.text);
}

section('What came from the scan viewer, until the viewer has been checked');
{
  /* January 2027: the form is in use, and the viewer is not to be planned from until three
     sites measured in it agree with CS 3D Imaging. So whatever it measured says so wherever
     it goes, and what was typed in does not. */
  const WARN = /The scan viewer has not been checked against CS 3D Imaging yet\. Confirm what was measured in it there, or in Romexis\./;
  const typed = { tooth: 36, ht: '14', bl: '8.1' }, ruled = { ...typed, _scan: { bl: '8.1' } };
  const { L, win, doc } = boot({ desktop: true });
  const both = (a) => { const r = L.evaluate(a); win.answers = a; return [L.planText(r), L.letterText(r)]; };
  const see = (a) => { Object.keys(win.answers).forEach((k) => delete win.answers[k]); Object.assign(win.answers, a); return both(win.answers); };
  let [plan, letter] = see(typed);
  ok('figures typed in carry no warning, in the plan or the letter', !WARN.test(plan) && !WARN.test(letter));
  [plan, letter] = see(ruled);
  ok('one measured in the viewer puts it at the head of the plan, and of the letter', /^IMPLANT CASE ASSESSMENT\nCHECK: The scan viewer/.test(plan) && /^REFERRAL FOR IMPLANT ASSESSMENT\nCHECK BEFORE SENDING: The scan viewer/.test(letter), plan.slice(0, 200));
  [plan] = see({ ...ruled, bl: '8.4' });
  ok('and it goes when the figure is typed over', !WARN.test(plan));
  const page = html.replace('var VIEWER_CHECKED = "";', 'var VIEWER_CHECKED = "5 January 2027";');
  const done = new JSDOM(page, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/implant/', beforeParse(w) { w.scrollTo = () => {}; w.matchMedia = mediaFor(DEVICES.desktop); } }).window;
  const D = done.__implant, cover = done.document.querySelector('#root').textContent;
  ok('once it has been, the page says when, and nothing warns', page !== html && done.document.querySelector('.own').textContent === 'For Aiden McCann\u2019s own patients only. Scan viewer checked against CS 3D Imaging, 5 January 2027.' &&
    !/being checked/.test(cover) && (() => { Object.assign(done.answers, ruled); return !WARN.test(D.planText(D.evaluate(done.answers))) && !WARN.test(D.letterText(D.evaluate(done.answers))); })(), done.document.querySelector('.own').textContent);
  ok('until then the opening page and the button that opens the viewer both say not to plan from it', /do not plan from it yet/.test(boot({ desktop: true }).doc.querySelector('#root').textContent) && (() => {
    const b = boot({ desktop: true }); click($(b.doc, '[data-act="begin"]')); const s = $(b.doc, '#tooth'); s.value = '36'; s.dispatchEvent(new b.win.Event('change', { bubbles: true }));
    for (let i = 0; i < 2; i++) click($(b.doc, '[data-act="next"]'));
    return /do not plan from it yet/.test($(b.doc, '.scanbox').textContent); })());
}

section('Every advisory is complete');
{
  const { L } = boot();
  const missing = [];
  L.SECTIONS.forEach((s) => s.qs.forEach((q) => (q.opts || []).forEach((o) => {
    if (o.adv && !(o.adv.risk && o.adv.action)) missing.push(q.id + '/' + o.v);
    if (o.hard && !o.adv) missing.push(q.id + '/' + o.v + ' (hard, no advice)');
  })));
  ok('every advisory has a risk and an action, and every hard stop says what to do', missing.length === 0, missing.join(', '));
}

section('The page, driven through its own controls');
{
  const { win, doc, L } = boot();
  const leaving = () => { const ev = new win.Event('beforeunload', { cancelable: true }); win.dispatchEvent(ev); return ev.defaultPrevented; };
  ok('an untouched page lets you leave', !leaving());
  click($(doc, '[data-act="begin"]'));
  const sel = $(doc, '#tooth');
  sel.value = '26'; sel.dispatchEvent(new win.Event('change', { bubbles: true }));
  ok('choosing a tooth describes the site', /sinus floor/.test(doc.getElementById('root').textContent));
  ok('an assessment in progress warns before leaving', leaving());
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  const sinusBtn = $(doc, '[data-q="sinus"][data-v="opaque"]');
  ok('an upper molar asks about the sinus', !!sinusBtn);
  click(sinusBtn);
  ok('and the advisory appears as soon as it is answered', /opacified sinus/i.test(doc.getElementById('root').textContent));
  // back to the site and change to a lower molar: the sinus finding must not follow
  click($(doc, '[data-act="back"]')); click($(doc, '[data-act="back"]'));
  const sel2 = $(doc, '#tooth');
  sel2.value = '36'; sel2.dispatchEvent(new win.Event('change', { bubbles: true }));
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  ok('a lower molar does not ask about the sinus', !$(doc, '[data-q="sinus"]'));
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  ok('and the sinus finding for the old site is gone from the plan', !/opacified/i.test(doc.getElementById('root').textContent));
  // and going back to the upper molar does not bring the old sinus answer back:
  // it was dropped, not merely hidden
  click($(doc, '[data-act="back"]')); click($(doc, '[data-act="back"]')); click($(doc, '[data-act="back"]')); click($(doc, '[data-act="back"]'));
  const sel3 = $(doc, '#tooth');
  sel3.value = '26'; sel3.dispatchEvent(new win.Event('change', { bubbles: true }));
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  ok('changing the site back does not resurrect the old sinus answer', $(doc, '[data-q="sinus"][aria-pressed="true"]') === null);
  click($(doc, '[data-act="back"]')); click($(doc, '[data-act="back"]'));
  const sel5 = $(doc, '#tooth');
  sel5.value = '36'; sel5.dispatchEvent(new win.Event('change', { bubbles: true }));
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  click($(doc, '[data-act="copy"]'));
  await tick();
  ok('Copy puts the plan on the clipboard', /IMPLANT CASE ASSESSMENT/.test(win.__copied || '') && /Site: 36/.test(win.__copied || ''));
}

section('Changing the tooth clears the old site');
{
  const { win, doc } = boot();
  const root = () => doc.getElementById('root').textContent;
  const setTooth = (t) => { const sel = $(doc, '#tooth'); sel.value = t; sel.dispatchEvent(new win.Event('change', { bubbles: true })); };
  const type = (id, v) => { const el = $(doc, '#in-' + id); el.value = v; el.dispatchEvent(new win.Event('input', { bubbles: true })); };
  click($(doc, '[data-act="begin"]'));
  setTooth('46');
  click($(doc, '[data-q="timing"][data-v="healed"]'));
  click($(doc, '[data-act="next"]'));
  click($(doc, '[data-q="smoking"][data-v="heavy"]'));
  click($(doc, '[data-act="next"]'));
  type('ht', '11');
  click($(doc, '[data-act="next"]'));
  type('len', '10');
  click($(doc, '[data-act="next"]'));
  ok('at 46, 11 mm of bone and a 10 mm implant is a nerve breach', /Revise the proposed implant/.test(root()));
  // back to the site, and change the tooth
  for (let i = 0; i < 4; i++) click($(doc, '[data-act="back"]'));
  setTooth('16');
  ok('changing the tooth says the old site\'s findings were cleared', /previous tooth were cleared/.test(root()));
  ok('and the healing answer for 46 is gone', !$(doc, '[data-q="timing"][aria-pressed="true"]'));
  click($(doc, '[data-act="next"]'));
  ok('patient factors are kept', !!$(doc, '[data-q="smoking"][data-v="heavy"][aria-pressed="true"]'));
  click($(doc, '[data-act="next"]'));
  ok('the height measured to the canal did not become a height to the sinus floor', $(doc, '#in-ht').value === '');
  click($(doc, '[data-act="next"]'));
  ok('nor did the implant planned for 46 carry over', $(doc, '#in-len').value === '');
}

section('The plan page surfaces what it could not use');
{
  const { win, doc } = boot();
  const root = () => doc.getElementById('root').textContent;
  const type = (id, v) => { const el = $(doc, '#in-' + id); el.value = v; el.dispatchEvent(new win.Event('input', { bubbles: true })); };
  click($(doc, '[data-act="begin"]'));
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  type('md', '65');
  click($(doc, '[data-act="next"]'));
  type('dia', '4');
  click($(doc, '[data-act="next"]'));
  ok('an invalid entry is named on the plan page', /Not used:.*Space between the adjacent teeth \("65"\)/.test(root()), root().slice(0, 300));
  ok('and no tooth is called out', /No tooth was selected/.test(root()));
  ok('the measurements are listed on the page, so a printout has them', /Measurements recorded/.test(root()) && /Implant diameter: 4 mm/.test(root()));
}

section('Copy never fails silently');
{
  const dom = new JSDOM(html, { runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/implant/',
    beforeParse(win) { win.scrollTo = () => {}; win.print = () => {}; } });   // no clipboard API at all
  const win = dom.window, doc = win.document;
  click($(doc, '[data-act="begin"]'));
  for (let i = 0; i < 4; i++) click($(doc, '[data-act="next"]'));
  click($(doc, '[data-act="copy"]'));
  await tick();
  const box = doc.getElementById('copy-fallback'), area = doc.getElementById('plan-text');
  ok('without a clipboard, the plan is shown to copy by hand', box && !box.hidden && /IMPLANT CASE ASSESSMENT/.test(area.value));
}

section('Keyboard focus survives an answer');
{
  const { win, doc } = boot();
  click($(doc, '[data-act="begin"]'));
  const b = $(doc, '[data-q="timing"][data-v="early"]');
  b.focus(); click(b);
  const a = doc.activeElement;
  ok('after answering, focus is on the answer just chosen, not the top of the page',
    a && a.dataset && a.dataset.q === 'timing' && a.dataset.v === 'early');
}

/* ------------------------------------------------------------------ */
/* ------------------------------------------------------------------ */
section('Clinical review of 19 December 2026: the confirmed figures');
{
  const { L } = boot();
  const D = L.FIGURES;
  const ev = (a) => L.evaluate(a);
  const check = (a, key) => ev(a).checks.find((c) => c.key === key);
  const adviceFor = (a, q) => ev(a).advisories.find((x) => x.q.startsWith(q));

  ok('the new figures are in the one list: 2.0 mm aesthetic wall, 2.0 mm to a traced loop, 5.0 mm to the foramen',
    D.wallClearanceAesthetic === 2 && D.loopClearance === 2 && D.foramenClearance === 5 && D.wallClearance === 1.5);

  // Site and patient factors.
  ok('no keratinised mucosa scores 2, less than 2 mm still scores 1', ev({ tooth: 36, km: 'none' }).score === 2 && ev({ tooth: 36, km: 'narrow' }).score === 1);
  ok('well-controlled diabetes no longer scores, and gives no advisory',
    ev({ tooth: 36, diabetes: 'ctrl' }).score === 0 && !adviceFor({ tooth: 36, diabetes: 'ctrl' }, 'Diabetes'));
  ok('poorly controlled diabetes still scores 2', ev({ tooth: 36, diabetes: 'poor' }).score === 2);
  const ar = adviceFor({ tooth: 36, antires: 'osteo' }, 'Antiresorptive');
  ok('antiresorptives for osteoporosis still score 2', ev({ tooth: 36, antires: 'osteo' }).score === 2);
  ok('and the advice covers longer use, steroids, consent, recall and denosumab',
    ar && /longer use/.test(ar.adv.risk) && /steroids/.test(ar.adv.risk) && /consent/.test(ar.adv.action) &&
    /recall/.test(ar.adv.action) && /Do not stop denosumab without the prescriber/.test(ar.adv.action), ar && ar.adv.action);
  ok('treated, stable periodontitis scores 2', ev({ tooth: 36, perio: 'stable' }).score === 2);
  const act = ev({ tooth: 36, perio: 'active' });
  ok('active periodontitis is outside routine, and names the stable endpoint',
    act.rating === 'Outside routine placement' && /4 mm or less/.test(act.hard[0].adv.action) && /bleeding on probing/.test(act.hard[0].adv.action));
  ok('poor oral hygiene scores 2, fair scores nothing', ev({ tooth: 36, oh: 'poor' }).score === 2 && ev({ tooth: 36, oh: 'fair' }).score === 0);
  ok('the maintenance question is asked', L.SECTIONS.some((s) => s.qs.some((q) => q.id === 'maint')));
  ok('not attending maintenance scores 2, with advice', ev({ tooth: 36, maint: 'no' }).score === 2 && !!adviceFor({ tooth: 36, maint: 'no' }, 'Will the patient attend'));
  ok('and an unanswered maintenance question is listed as not recorded', ev({ tooth: 36 }).unknown.some((u) => /regular maintenance/.test(u)));
  const br = adviceFor({ tooth: 36, brux: 'yes' }, 'Bruxism');
  ok('bruxism scores 2, and the advice names implant failure', ev({ tooth: 36, brux: 'yes' }).score === 2 && /implant failure/.test(br.adv.risk));

  // Bone, sinus and the two new questions.
  const thick = ev({ tooth: 26, sinus: 'thick' });
  ok('sinus mucosal thickening no longer scores, but its advice stays', thick.score === 0 && thick.advisories.some((x) => /Sinus/.test(x.q)));
  const opq = ev({ tooth: 26, sinus: 'opaque' });
  ok('an opacified sinus is outside routine, and says to treat the sinus first',
    opq.rating === 'Outside routine placement' && /treat the sinus/.test(opq.hard[0].adv.action), opq.rating);
  ok('one previous implant failure at the site scores 2, two or more score 3',
    ev({ tooth: 36, prevfail: 'once' }).score === 2 && ev({ tooth: 36, prevfail: 'twice' }).score === 3);
  ok('limited mouth opening scores 1 at a posterior site', ev({ tooth: 36, mouth: 'yes' }).score === 1);
  ok('and is not asked at an anterior one', ev({ tooth: 31, mouth: 'yes' }).score === 2 &&   // 2 = the aesthetic zone alone
    !L.SECTIONS.find((s) => s.id === 'bone').qs.find((q) => q.id === 'mouth').when(L.siteInfo(31)));

  // Bone wall: 2.0 mm each side in the aesthetic zone, 1.5 mm elsewhere.
  let c = check({ tooth: 11, bl: '8', dia: '4' }, 'bl');
  ok('at 11, 2.0 mm of wall each side passes, and says it is the aesthetic zone figure', c.ok && /needs 2\.0 mm in the aesthetic zone/.test(c.text), c.text);
  c = check({ tooth: 11, bl: '7.9', dia: '4' }, 'bl');
  ok('at 11, 1.95 mm is flagged', !c.ok && /1\.95 mm/.test(c.text), c.text);
  c = check({ tooth: 41, bl: '7.4', dia: '3.5' }, 'bl');
  ok('at a lower incisor, 1.95 mm is flagged too', !c.ok, c.text);
  c = check({ tooth: 36, bl: '7', dia: '4' }, 'bl');
  ok('at 36, 1.5 mm still passes, against 1.5 mm', c.ok && /needs 1\.5 mm\)/.test(c.text), c.text);
  const bad = [];
  for (let g = 50; g <= 100; g++) for (let d = 30; d <= 55; d++) {
    const bl = (g / 10).toFixed(1), dia = (d / 10).toFixed(1), r = check({ tooth: 21, bl, dia }, 'bl');
    const shown = parseFloat(r.text.match(/(-?\d+(\.\d+)?) mm/)[1]);
    if ((shown >= 2) !== r.ok) bad.push(`${bl}/${dia}: shows ${shown}, ${r.ok ? 'passes' : 'fails'}`);
  }
  ok('in the aesthetic zone, across every one-decimal case, the figure shown agrees with pass or fail', bad.length === 0, bad.slice(0, 3).join('; '));

  // The mental foramen, sideways.
  c = check({ tooth: 44, loop: 'traced', fd: '2' }, 'fd');
  ok('at 44, 2.0 mm from a traced loop passes', c && c.ok, c && c.text);
  c = check({ tooth: 44, loop: 'traced', fd: '1.99' }, 'fd');
  ok('1.99 mm from a traced loop is flagged, shown as 1.99', c && !c.ok && /1\.99 mm/.test(c.text), c && c.text);
  ok('and is a nerve breach: "Revise the proposed implant"', ev({ tooth: 44, loop: 'traced', fd: '1.99' }).rating === 'Revise the proposed implant');
  c = check({ tooth: 44, loop: 'none', fd: '4.99' }, 'fd');
  ok('with no loop seen, 4.99 mm from the foramen is flagged, and says why the wider margin applies',
    c && !c.ok && /needs 5\.0 mm, as no loop was traced/.test(c.text), c && c.text);
  ok('and 5.0 mm passes', check({ tooth: 44, loop: 'none', fd: '5' }, 'fd').ok);
  ok('a loop not assessed gets the 5.0 mm margin, and is listed as not recorded',
    !check({ tooth: 44, loop: 'na', fd: '4' }, 'fd').ok && ev({ tooth: 44, loop: 'na' }).unknown.some((u) => /Anterior loop/.test(u)));
  ok('an unanswered loop question gets the 5.0 mm margin too', !check({ tooth: 34, fd: '3' }, 'fd').ok);
  ok('4.996 mm is compared as shown (5.0), and passes', check({ tooth: 44, loop: 'none', fd: '4.996' }, 'fd').ok);
  ok('at 33, a breach of the foramen margin is a nerve breach although height there is limited by the inferior border',
    ev({ tooth: 33, loop: 'none', fd: '3' }).rating === 'Revise the proposed implant');
  const away = ev({ tooth: 36, fd: '1' });
  ok('away from the foramen, a distance to it is ignored: no check, not listed', !away.checks.some((x) => x.key === 'fd') && away.measures.fd === null);
  const inv = ev({ tooth: 44, fd: '65' });
  ok('an implausible distance makes no check and is reported', !inv.checks.some((x) => x.key === 'fd') && inv.invalid.includes('fd'));

  // A proposed implant near the foramen needs the sideways check before it can be rated.
  const gap = ev({ tooth: 44, ht: '14', len: '10', dia: '4' });
  ok('at 44, an implant with the apex check made but no distance to the foramen is Incomplete', /Incomplete/.test(gap.rating), gap.rating);
  ok('and the unmade check is listed, with what it needs',
    gap.unknown.some((u) => /^Not checked: Implant to the mental foramen \(needs distance from the planned implant to the nerve/.test(u)), gap.unknown.slice(-2).join(' | '));
  ok('at 33 with a low smile line, the same applies, although height there is not limited by a nerve', /Incomplete/.test(ev({ tooth: 33, smile: 'low', ht: '14', len: '10' }).rating));
  const at33 = ev({ tooth: 33, ht: '14', len: '10' });
  ok('at 33 otherwise, the aesthetic floor already rates it Advanced, and the unmade foramen check is still listed',
    at33.rating === 'Advanced' && at33.unknown.some((u) => /^Not checked: Implant to the mental foramen/.test(u)), at33.rating);
  ok('with both nerve checks made and passing, it is rated normally', ev({ tooth: 44, ht: '14', len: '10', loop: 'traced', fd: '3' }).rating === 'Straightforward');
  ok('at 36, no foramen check is asked for', !ev({ tooth: 36, ht: '14', len: '10' }).unknown.some((u) => /mental foramen/.test(u)));
  const t = L.planText(ev({ tooth: 44, loop: 'traced', fd: '3', ht: '14', len: '10' }));
  ok('the copied plan carries the distance and the check', /Distance from the planned implant to the nerve \(loop or mental foramen\): 3 mm/.test(t) &&
    /OK\s+Implant to the traced anterior loop: 3\.0 mm/.test(t), t);
}
{
  const { win, doc } = boot();
  const root = () => doc.getElementById('root').textContent;
  const setTooth = (t) => { const sel = $(doc, '#tooth'); sel.value = t; sel.dispatchEvent(new win.Event('change', { bubbles: true })); };
  const type = (id, v) => { const el = $(doc, '#in-' + id); el.value = v; el.dispatchEvent(new win.Event('input', { bubbles: true })); };
  click($(doc, '[data-act="begin"]'));
  setTooth('44');
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  ok('at 44, the bone section asks about the anterior loop and the distance to the foramen', !!$(doc, '[data-q="loop"]') && !!$(doc, '#in-fd'));
  ok('and about mouth opening and any previous failure', !!$(doc, '[data-q="mouth"]') && !!$(doc, '[data-q="prevfail"]'));
  click($(doc, '[data-q="loop"][data-v="none"]'));
  ok('choosing "not seen" shows the 5.0 mm advice at once', /at least 5\.0 mm from the foramen/.test(root()));
  type('fd', '3'); click($(doc, '[data-q="prevfail"][data-v="once"]'));
  click($(doc, '[data-act="next"]'));
  type('len', '10');
  click($(doc, '[data-act="next"]'));
  ok('on the plan page, a 3 mm distance with no loop traced is "Revise the proposed implant", naming the mental foramen',
    /Revise the proposed implant/.test(root()) && /reaches into the clearance to the mental foramen/.test(root()), root().slice(0, 400));
  ok('the plan states every clearance it used, including the aesthetic zone and the foramen',
    /2\.0 mm in the aesthetic zone/.test(root()) && /2\.0 mm from a traced anterior loop or 5\.0 mm from the mental foramen/.test(root()));
  // Back to the site, change tooth: the loop, the distance and the failure history belong to 44.
  for (let i = 0; i < 4; i++) click($(doc, '[data-act="back"]'));
  setTooth('34');
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  ok('changing the tooth clears the loop answer, the distance and the failure history',
    !$(doc, '[data-q="loop"][aria-pressed="true"]') && $(doc, '#in-fd').value === '' && !$(doc, '[data-q="prevfail"][aria-pressed="true"]'));
  for (let i = 0; i < 2; i++) click($(doc, '[data-act="back"]'));
  setTooth('11');
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  ok('at 11, neither the foramen questions nor mouth opening are asked', !$(doc, '[data-q="loop"]') && !$(doc, '#in-fd') && !$(doc, '[data-q="mouth"]'));
  for (let i = 0; i < 2; i++) click($(doc, '[data-act="back"]'));
  setTooth('36');
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]')); type('ht', '14');
  click($(doc, '[data-act="next"]')); type('len', '10');
  click($(doc, '[data-act="next"]'));
  ok('at 36, with only the apex check needed and made, the plan is rated, not incomplete',
    /Straightforward/.test(root()) && !/Incomplete/.test(root()), root().slice(0, 300));
}
{
  const { win, doc } = boot();
  const root = () => doc.getElementById('root').textContent;
  const setTooth = (t) => { const sel = $(doc, '#tooth'); sel.value = t; sel.dispatchEvent(new win.Event('change', { bubbles: true })); };
  const type = (id, v) => { const el = $(doc, '#in-' + id); el.value = v; el.dispatchEvent(new win.Event('input', { bubbles: true })); };
  click($(doc, '[data-act="begin"]'));
  setTooth('44');
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  click($(doc, '[data-act="next"]'));
  type('dia', '4'); type('len', '10');
  click($(doc, '[data-act="next"]'));
  // At 33 the height is limited by the inferior border, not a nerve: a breach of
  // the foramen margin must name the foramen, not the border.
  const b = boot();
  const broot = () => b.doc.getElementById('root').textContent;
  click($(b.doc, '[data-act="begin"]'));
  { const sel = $(b.doc, '#tooth'); sel.value = '33'; sel.dispatchEvent(new b.win.Event('change', { bubbles: true })); }
  click($(b.doc, '[data-act="next"]')); click($(b.doc, '[data-act="next"]'));
  click($(b.doc, '[data-q="loop"][data-v="none"]'));
  { const el = $(b.doc, '#in-fd'); el.value = '3'; el.dispatchEvent(new b.win.Event('input', { bubbles: true })); }
  click($(b.doc, '[data-act="next"]')); click($(b.doc, '[data-act="next"]'));
  ok('at 33, a foramen breach names the mental foramen, not the inferior border',
    /reaches into the clearance to the mental foramen\./.test(broot()) && !/clearance to the inferior border/.test(broot()), broot().slice(0, 400));
  ok('at 44 with neither nerve check made, the incomplete rating names both, and what to enter',
    /Incomplete: nerve clearance not checked/.test(root()) &&
    /the implant length against the distance to the mental foramen or canal and the distance from the implant to the mental foramen have not been checked/.test(root()) &&
    /Enter the available bone height and the implant length\. Enter the distance from the planned implant to the nerve to make the check/.test(root()),
    root().slice(0, 500));
}

/* ------------------------------------------------------------------ */
section('Surgical and prosthodontic ratings (ITI SAC structure, as published)');
{
  const { L } = boot();
  const ev = (a) => L.evaluate(a);
  // Every factor that can score belongs to a group, or it would count in neither rating.
  const missing = [];
  L.SECTIONS.forEach((s) => s.qs.forEach((q) => { if (q.opts && q.opts.some((o) => o.pts) && !L.GROUP[q.id]) missing.push(q.id); }));
  ['md', 'bl', 'ht', 'fd', 'rest'].forEach((k) => { if (!L.GROUP[k]) missing.push(k); });
  ok('every scoring question and every check belongs to a group', missing.length === 0, missing.join());
  ok('the groups follow the ITI lists: general, surgical, prosthodontic, both',
    L.GROUP.smoking === 'general' && L.GROUP.perio === 'general' && L.GROUP.prevfail === 'general' && L.GROUP.mouth === 'general' &&
    L.GROUP.km === 'surgical' && L.GROUP.timing === 'surgical' && L.GROUP.sinus === 'surgical' && L.GROUP.ht === 'surgical' && L.GROUP.fd === 'surgical' &&
    L.GROUP.brux === 'prosthetic' && L.GROUP.rest === 'prosthetic' && L.GROUP.smile === 'both');

  let r = ev({ tooth: 36, smoking: 'heavy' });
  ok('a general factor counts in both ratings', r.surgical.score === 2 && r.prosthetic.score === 2);
  r = ev({ tooth: 36, km: 'none' });
  ok('a surgical factor counts only in the surgical rating', r.surgical.score === 2 && r.prosthetic.score === 0);
  r = ev({ tooth: 36, brux: 'yes' });
  ok('a prosthodontic factor counts only in the prosthodontic rating', r.surgical.score === 0 && r.prosthetic.score === 2);
  r = ev({ tooth: 36, rest: '5' });
  ok('short restorative space is prosthodontic', r.surgical.score === 0 && r.prosthetic.score === 1);
  r = ev({ tooth: 36, ht: '11', len: '10' });
  ok('a failed bone check is surgical', r.surgical.score === 3 && r.prosthetic.score === 0);
  r = ev({ tooth: 36, km: 'none', timing: 'present', placement: '1', perio: 'stable' });
  ok('the bands apply to each rating: surgical 6 is Advanced, prosthodontic 2 is Straightforward',
    r.surgical.label === 'Advanced' && r.prosthetic.label === 'Straightforward' && r.surgical.score === 6 && r.prosthetic.score === 2);
  ok('the case rating is the higher of the two', r.rating === 'Advanced');
  r = ev({ tooth: 36, brux: 'yes', rest: '5', smoking: 'heavy', mouth: 'yes' });
  ok('and the prosthodontic rating can be the higher one', r.prosthetic.score === 6 && r.prosthetic.label === 'Advanced' && r.surgical.label === 'Straightforward' && r.rating === 'Advanced', JSON.stringify([r.surgical.score, r.prosthetic.score]));

  // The aesthetic floor: at least Advanced where the restoration margin may show.
  r = ev({ tooth: 11, smile: 'avg' });
  ok('at 11 with an average smile line, both ratings are at least Advanced although the scores are 2',
    r.surgical.label === 'Advanced' && r.prosthetic.label === 'Advanced' && r.surgical.score === 2 && r.surgical.floored && r.aestheticFloor);
  r = ev({ tooth: 11 });
  ok('an unrecorded smile line does not lift the floor', r.surgical.label === 'Advanced' && r.aestheticFloor);
  r = ev({ tooth: 11, smile: 'low' });
  ok('a low smile line (the margin will not show) lifts it: score 2 is Straightforward', r.surgical.label === 'Straightforward' && !r.aestheticFloor);
  r = ev({ tooth: 42, smile: 'high' });
  ok('the floor applies at lower incisors too (lower 33 to 43)', r.prosthetic.label === 'Advanced' && r.aestheticFloor);
  r = ev({ tooth: 36 });
  ok('and never at a posterior site', !r.aestheticFloor && r.surgical.label === 'Straightforward');
  r = ev({ tooth: 11, smile: 'high', smoking: 'heavy', km: 'none', timing: 'present', placement: '1' });
  ok('the floor never lowers a rating: a Complex score stays Complex', r.surgical.label === 'Complex' && !r.surgical.floored, r.surgical.score);

  // Copied plan, letter and page.
  const t = L.planText(ev({ tooth: 11, smile: 'avg' }));
  ok('the copied plan gives both ratings and says why the floor applies',
    /Surgical: Advanced \(score 2\); prosthodontic: Advanced \(score 2\)\. Both at least Advanced: aesthetic zone, restoration margin may show/.test(t), t);
  ok('and carries the credit line, saying the scoring is not the ITI classification',
    t.includes(L.SAC_NOTE) && /not the ITI classification/.test(L.SAC_NOTE) && /ITI SAC Classification \(2nd edition\)/.test(L.SAC_NOTE));
  ok('the referral letter carries the credit line too', L.letterText(ev({ tooth: 36 })).includes(L.SAC_NOTE));
  const hard = L.planText(ev({ tooth: 36, perio: 'active' }));
  ok('an outside-routine case still says so instead of the ratings', /Complexity: Outside routine placement/.test(hard) && !/Surgical: /.test(hard));
}
{
  const { win, doc } = boot();
  const root = () => doc.getElementById('root').textContent;
  const setTooth = (t) => { const sel = $(doc, '#tooth'); sel.value = t; sel.dispatchEvent(new win.Event('change', { bubbles: true })); };
  click($(doc, '[data-act="begin"]'));
  setTooth('36');
  click($(doc, '[data-act="next"]'));
  click($(doc, '[data-q="smoking"][data-v="heavy"]'));
  click($(doc, '[data-q="brux"][data-v="yes"]'));
  for (let i = 0; i < 3; i++) click($(doc, '[data-act="next"]'));
  ok('the plan page shows both ratings, each with the findings that count in it',
    /Surgical: Straightforward, score 2/.test(root()) && /Prosthodontic: Advanced, score 4/.test(root()), root().slice(0, 500));
  const tiles = [...doc.querySelectorAll('.tile')];
  ok('as two tiles, coloured by band: Straightforward green, Advanced amber', tiles.length === 2 && tiles[0].classList.contains('b0') && tiles[1].classList.contains('b1'));
  ok('each finding gives its points in words, not a bare "+2"', /Smoking: Smokes 10 or more a day 2 points/.test(root()) && !/\+2/.test(doc.querySelector('.card').textContent));
  const r2 = win.__implant.evaluate({ tooth: '36', timing: 'present', placement: '1' });
  ok('a question that ends in "?" takes no colon after it', r2.reasons.some((x) => /^When will the implant be placed\? At the extraction/.test(x.text)) && !r2.reasons.some((x) => /\?:/.test(x.text)));
  ok('and the credit line, in the plan itself (not only in the letter)', [...doc.querySelectorAll('p.attrib')].some((p) => p.textContent.includes('follow the ITI SAC Classification (2nd edition) as far as the ITI has published it')));
}

/* ------------------------------------------------------------------ */
section('Referral letter');
{
  const { L } = boot();
  const a = { tooth: 46, smoking: 'heavy', perio: 'stable', sinus: undefined, md: '9', bl: '8', ht: '14', dia: '4.5', len: '10', km: 'narrow', antires: 'osteo' };
  const t = L.letterText(L.evaluate(a));
  ok('the letter is headed as a referral, and a colleague reads nothing about the tool above it', /^REFERRAL FOR IMPLANT ASSESSMENT\n\nTo: /.test(t), t.slice(0, 120));
  ok('the recipient is left blank for the referrer', /\nTo: _{20,}\n/.test(t));
  ok('the patient name, date of birth, CHI and address are blank lines: the tool takes none',
    /\nPatient name: _{20,}\n/.test(t) && /\nDate of birth: _{10,} {3}CHI: _{10,}\n/.test(t) && /\nAddress: _{20,}\n/.test(t));
  ok('it is dated today, in UK form', /\nDate: \d{1,2} [A-Z][a-z]+ \d{4}\n/.test(t), (t.match(/Date: .*/) || [''])[0]);
  ok('it names the tooth and the site', /replace 46\. The site is lower posterior\. Height is limited by the inferior alveolar canal\./.test(t), (t.match(/I would be grateful.*/) || [''])[0]);
  ok('the reason for referral is filled in from the plan, with a line left for anything further',
    /\nReason for referral: A single-tooth implant to replace 46\.\nAnything further: _{20,}\n/.test(t), (t.match(/Reason for referral: .*/) || [''])[0]);
  ok('with no tooth chosen, the reason is left as a line to fill in', /\nReason for referral: _{20,}\n/.test(L.letterText(L.evaluate({}))));
  ok('it gives the rating and score, and each finding that scored',
    /Surgical: (Straightforward|Advanced|Complex) \(score \d+\); prosthodontic: (Straightforward|Advanced|Complex) \(score \d+\)/.test(t) && /- Smoking: Smokes 10 or more a day/.test(t) && /- Periodontal status: History of periodontitis, treated and stable/.test(t), t);
  ok('a finding with advice but no score is listed under other findings, once', /Other findings:\n {4}- Anticoagulant/.test(L.letterText(L.evaluate({ tooth: 46, anticoag: 'ac' }))));
  ok('a finding that scored is not listed twice', (t.match(/Smokes 10 or more a day/g) || []).length === 1);
  ok('it carries the measurements, as the referrer\'s own', /My measurements, from the CBCT and clinical examination:/.test(t) && /- Implant diameter: 4\.5 mm/.test(t));
  ok('and the checks against the implant in mind', /Checks against the implant I had in mind:/.test(t) && /- OK: Apex to the inferior alveolar canal: 4\.0 mm/.test(t), t);
  ok('and what was not recorded', /Not recorded: .*Bruxism/.test(t));
  ok('it leaves lines for the radiographs, the patient\'s agreement and the referrer\'s details',
    /Radiographs and CBCT \(enclosed, or how they will be shared\): _{20,}/.test(t) && /The patient has agreed to this referral: {2}Yes \/ No/.test(t) &&
    /Referring dentist\nGDC number: _{10,}\nPractice: _{20,}\nTelephone and email: _{20,}/.test(t));
  ok('it does not carry the consent points, which are for the treating clinician', !/consent discussion/i.test(t) && !/peri-implantitis, and the need/i.test(t));
  ok('it says the answers are the referrer\'s own and do not replace judgement', /answers and measurements are the referring dentist's own/.test(t));
  const hard = L.letterText(L.evaluate({ tooth: 46, perio: 'active' }));
  ok('a case outside routine placement says so, with the reason, instead of a score',
    /Outside routine placement, because of:\n {4}- Periodontal status: Active, untreated periodontitis/.test(hard) && !/Complexity:/.test(hard), hard);
  const none = L.letterText(L.evaluate({}));
  ok('with no tooth chosen, the letter still reads properly', /assess this patient for a single-tooth implant\./.test(none));
}
{
  const { win, doc } = boot();
  const setTooth = (t) => { const sel = $(doc, '#tooth'); sel.value = t; sel.dispatchEvent(new win.Event('change', { bubbles: true })); };
  click($(doc, '[data-act="begin"]'));
  setTooth('36');
  for (let i = 0; i < 4; i++) click($(doc, '[data-act="next"]'));
  const box = doc.getElementById('letter');
  ok('the plan page offers the referral letter, folded away', box && box.tagName === 'DETAILS' && !box.open);
  ok('the letter on the page is the letter that is copied', box && /REFERRAL FOR IMPLANT ASSESSMENT/.test(doc.getElementById('letter-text').textContent));
  click($(doc, '[data-act="copy-letter"]'));
  await new Promise((r) => setTimeout(r, 10));
  ok('Copy referral letter puts the letter, not the plan, on the clipboard',
    /^REFERRAL FOR IMPLANT ASSESSMENT/.test(win.__copied || '') && /replace 36/.test(win.__copied || ''), (win.__copied || '').slice(0, 80));
  click($(doc, '[data-act="copy"]'));
  await new Promise((r) => setTimeout(r, 10));
  ok('Copy plan to notes still copies the plan', /^IMPLANT CASE ASSESSMENT/.test(win.__copied || ''));
  let printed = false, classDuring = false;
  win.print = () => { printed = true; classDuring = doc.body.classList.contains('print-letter'); };
  click($(doc, '[data-act="print-letter"]'));
  ok('Print referral letter opens the letter and prints with the page set to print it alone',
    printed && classDuring && doc.getElementById('letter').open);
  win.dispatchEvent(new win.Event('afterprint'));
  ok('and the page goes back to printing the plan afterwards', !doc.body.classList.contains('print-letter'));
  const html = readFileSync(join(here, '..', 'implant', 'index.html'), 'utf8');
  ok('on paper, the letter mode hides everything but the letter', /body\.print-letter \.shell > \*:not\(#letter\)\{display:none !important;\}/.test(html) &&
    /body\.print-letter #letter\.noprint\{display:block !important;/.test(html));
  ok('and an ordinary print of the plan leaves the letter out', /<details id="letter" class="letter noprint">/.test(html));
}

section('Implants side by side, and the Southern Implants library');
{
  const V = await import('data:text/javascript;base64,' + Buffer.from(viewerSrc).toString('base64'));
  const imp = (x, y, axis = [0, 0, -1], d = 4, l = 10) => ({ platform: [x, y, 30], axis, diameter: d, length: l });
  ok('two upright 4.0 mm implants with axes 7 mm apart have a 3.0 mm gap', Math.abs(V.implantGap(imp(0, 0), imp(7, 0)).gap - 3) < 1e-9);
  ok('the gap ignores which one is named first', Math.abs(V.implantGap(imp(7, 0), imp(0, 0)).gap - 3) < 1e-9);
  const tilt = 10 * Math.PI / 180;
  const conv = V.implantGap(imp(0, 0, [Math.sin(tilt), 0, -Math.cos(tilt)]), imp(7, 0, [-Math.sin(tilt), 0, -Math.cos(tilt)]));
  const apexGap = 7 - 2 * 10 * Math.sin(tilt) - 4;
  ok('two converging 10° each are closest at the apices (1.53 mm)', Math.abs(conv.gap - apexGap) < 1e-6 && conv.at[0][2] < 21, conv.gap.toFixed(3));
  ok('overlapping implants give a negative gap', V.implantGap(imp(0, 0), imp(3, 0)).gap < 0);
  // Never more than the true gap: against the real cylinders' surfaces, sampled finely.
  const surface = (c) => { const pts = [], ax = c.axis, u = Math.abs(ax[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    const e1 = [ax[1] * u[2] - ax[2] * u[1], ax[2] * u[0] - ax[0] * u[2], ax[0] * u[1] - ax[1] * u[0]];
    const n1 = Math.hypot(...e1), a1 = e1.map((x) => x / n1);
    const a2 = [ax[1] * a1[2] - ax[2] * a1[1], ax[2] * a1[0] - ax[0] * a1[2], ax[0] * a1[1] - ax[1] * a1[0]];
    for (let k = 0; k <= 60; k++) for (let q = 0; q < 72; q++) { const t = c.length * k / 60, th = q * Math.PI / 36, r = c.diameter / 2;
      pts.push(c.platform.map((x, i) => x + ax[i] * t + r * (Math.cos(th) * a1[i] + Math.sin(th) * a2[i]))); }
    return pts; };
  const cases = [[imp(0, 0), imp(7, 0)], [imp(0, 0, [Math.sin(tilt), 0, -Math.cos(tilt)]), imp(7, 0, [-Math.sin(tilt), 0, -Math.cos(tilt)])],
    [imp(0, 0), { ...imp(6, 2), platform: [6, 2, 24] }]];
  ok('the gap is never more than the true gap between the cylinders (checked by sampling their surfaces)', cases.every(([a, b]) => {
    const A = surface(a), B = surface(b); let best = Infinity;
    for (const p of A) for (const q of B) { const d = Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); if (d < best) best = d; }
    return V.implantGap(a, b).gap <= best + 0.01; }));

  const L = V.LIBRARY, all = L.lines.flatMap((l) => l.models.map((m) => ({ ...m, line: l.id })));
  const it = (line, code, n) => V.libraryItem(line, code, n);
  ok('the library is Southern Implants: Deep Conical, Deep Conical INVERTA, External Hex, External Hex Co-Axis and MAX',
    L.maker === 'Southern Implants' && L.lines.map((l) => l.name).join('|') === 'Deep Conical|Deep Conical INVERTA|External Hex|External Hex Co-Axis|MAX');
  const dcc = it('dc', 'DCC40', 11);
  ok('a DCC40 11 mm is drawn at its major diameter, 4.17 mm, not the nominal 4.0', dcc && dcc.dia === 4.17 && dcc.len === 11 && /Deep Conical Ø4\.0 parallel \(DCC\), 11 mm/.test(dcc.name));
  ok('DCC30 comes only in 11, 13 and 15 mm, DCC40 from 6 mm', JSON.stringify(all.find((m) => m.code === 'DCC30').lengths) === '[11,13,15]' && all.find((m) => m.code === 'DCC40').lengths[0] === 6);
  const dccAx = it('dc', 'DCC35-12D', 11);
  ok('a DCC35 Co-Axis 11 mm is drawn at the long side of its angled platform, 11.5 mm', dccAx.len === 11.5 && dccAx.dia === 3.69 && dccAx.coAxis === 12);
  ok('an IBS (nominal 3.75) is drawn at its 4.07 mm platform, the wider part', it('ext-hex', 'IBS', 10).dia === 4.07);
  ok('no model is drawn narrower than its nominal size, except the reduced-platform Co-Axis ones the catalogue gives as 4.7 or 4.8',
    all.every((m) => { const nominal = parseFloat(m.label.replace(/^Ø/, '')); return m.widest >= nominal || /^BAR/.test(m.code); }));
  ok('every model has lengths in order, a widest diameter, and an overall length for each nominal one it gives',
    all.every((m) => m.lengths.every((x, k) => k === 0 || x > m.lengths[k - 1]) && m.widest > 0 &&
      (!m.overall || (m.overall.length === m.lengths.length && m.overall.every((o, k) => o >= m.lengths[k])))));
  const ibt = it('co-axis', 'IBT12D', 10);
  ok('a 10 mm IBT 12° Co-Axis is drawn and checked at 4.07 x 10.9 mm, its widest diameter and overall length', ibt.dia === 4.07 && ibt.len === 10.9 && ibt.coAxis === 12 && /10 mm \(10\.9 mm overall\)/.test(ibt.name));
  const inv = it('dc-inverta', 'IV-DC35-45', 11.5);
  ok('a Deep Conical INVERTA Ø3.5–4.5 is drawn at its widest, 4.5 mm', inv.dia === 4.5 && inv.len === 11.5 && /Deep Conical INVERTA Ø3\.5–4\.5, 11\.5 mm/.test(inv.name));
  ok('MAX Ø9.0 comes in 7, 9 and 11 mm', JSON.stringify(all.find((m) => m.code === 'MAX-9').lengths) === '[7,9,11]' && it('max', 'MAX-9', 11).dia === 9);
  ok('BA is taken as Ø5.0, the wider of the catalogue\'s two labels', it('ext-hex', 'BA', 10).dia === 5);
  ok('a length the model does not come in, or a model that does not exist, gives nothing', it('ext-hex', 'IBT', 12) === null && it('max', 'MAX-10', 9) === null);
}

section('Measure on the scan: the way in from the form');
{
  const toBone = (b, tooth) => {
    click($(b.doc, '[data-act="begin"]'));
    const sel = $(b.doc, '#tooth'); sel.value = tooth; sel.dispatchEvent(new b.win.Event('change', { bubbles: true }));
    click($(b.doc, '[data-act="next"]')); click($(b.doc, '[data-act="next"]'));
  };
  const phone = boot();
  toBone(phone, '36');
  ok('on a phone or tablet there is no scan button, only a note that a computer can do it',
    !$(phone.doc, '[data-act="scan"]') && /On a computer, you can open the CBCT/.test(phone.doc.getElementById('root').textContent));
  for (const [dev, shown] of [['touchLaptop', true], ['zoomedLaptop', true], ['ipad', false], ['phone', false]]) {
    const b = boot({ device: dev }); toBone(b, '36');
    ok(`${dev}: the scan button is ${shown ? 'offered' : 'not offered, with the note instead'}`,
      !!$(b.doc, '[data-act="scan"]') === shown && /On a computer, you can open the CBCT/.test(b.doc.getElementById('root').textContent) === !shown);
  }
  const pc = boot({ desktop: true });
  toBone(pc, '36');
  const btn = $(pc.doc, '[data-act="scan"]');
  ok('on a computer, the Bone and space step offers to measure on the scan', !!btn && /Measure on the scan/.test(btn.textContent));
  ok('and says the scan is not uploaded', /not uploaded/.test(pc.doc.getElementById('root').textContent));
  ok('the viewer is not loaded until asked for', !/viewer\.js/.test([...pc.doc.scripts].map((x) => x.src).join(' ')));
  ok('the page loads it by an absolute path, so /implant without the slash works too', /import\("\/implant\/viewer\.js"\)/.test(html));
  click(btn);
  await tick(50);
  ok('if the viewer cannot load, the clinician is told, and the button works again',
    /could not be loaded/.test(pc.doc.getElementById('root').textContent) && $(pc.doc, '[data-act="scan"]') && !$(pc.doc, '[data-act="scan"]').disabled);
  const keys = (t) => { const b = boot(); toBone(b, t); return b.L.scanFields(); };
  const f36 = keys('36');
  ok('at 36 the ruler can fill space, width, height to the canal, and restorative space',
    f36.map((f) => f.k).join() === 'md,bl,ht,rest' && /inferior alveolar canal/.test(f36.find((f) => f.k === 'ht').label));
  const f44 = keys('44');
  ok('at 44 it can also fill the distance to the nerve', f44.map((f) => f.k).join() === 'md,bl,ht,fd,rest');
  ok('at 16 the height is named to the sinus floor', /sinus floor/.test(keys('16').find((f) => f.k === 'ht').label));
  pc.L.scanHost.fill('bl', '7.0');
  ok('a reading put into a box appears on the form', $(pc.doc, '#in-bl').value === '7.0' && pc.L.evaluate(pc.win.eval('answers')).measures.bl === 7);
  pc.L.scanHost.fill('dia', '4.1');
  ok('the ruler cannot fill a box outside Bone and space, such as the implant diameter', pc.win.eval('answers').dia === undefined);
  pc.L.scanHost.fill('fd', '6.0');
  ok('nor a box the site does not ask (distance to the foramen at 36)', pc.win.eval('answers').fd === undefined);
  const H = pc.L.scanHost;
  ok('the viewer reads the planned implant from the form, empty boxes as nothing', JSON.stringify(H.implant()) === '{"dia":null,"len":null,"name":"","line":"","coAxis":0}');
  ok('and sets it: a valid size goes into the form', H.setImplant('dia', '4.1') === true && H.setImplant('len', '10') === true &&
    pc.win.eval('answers').dia === '4.1' && JSON.stringify(H.implant()) === '{"dia":4.1,"len":10,"name":"","line":"","coAxis":0}');
  ok('an invalid size is refused and the box left as it was', H.setImplant('len', '10-12') === false && pc.win.eval('answers').len === '10');
  ok('an empty box clears it', H.setImplant('len', '') === true && pc.win.eval('answers').len === undefined);
  ok('only the two implant boxes can be set this way', H.setImplant('bl', '9') === false && pc.win.eval('answers').bl === '7.0');
  const c36 = H.clearances();
  ok('at 36 the drawing uses 1.5 mm to the walls and teeth, and 2.0 mm beyond the apex to the canal',
    c36.wall === 1.5 && c36.tooth === 1.5 && c36.apex === 2 && /inferior alveolar canal/.test(c36.apexLabel), JSON.stringify(c36));
  ok('and 3.0 mm between adjacent implants (Tarnow), from the page\'s own figures', c36.between === 3 && pc.L.FIGURES.implantGap === 3);
  const b11 = boot({ desktop: true }); toBone(b11, '11');
  const c11 = b11.L.scanHost.clearances();
  ok('at 11, 2.0 mm to the walls (aesthetic zone) and no apical margin (nasal floor is not a vital structure)', c11.wall === 2 && c11.apex === 0, JSON.stringify(c11));
}

section('What fits, the library on the form, and where each figure came from');
{
  const libSrc = readFileSync(join(here, '../implant/library.js'), 'utf8');
  const Lib = await import('data:text/javascript;base64,' + Buffer.from(libSrc).toString('base64'));
  const b = boot({ desktop: true });
  const A = () => b.win.eval('answers');
  const typeIn = (id, v) => { const el = $(b.doc, '#in-' + id); el.focus(); el.value = v; el.dispatchEvent(new b.win.Event('input', { bubbles: true })); };
  click($(b.doc, '[data-act="begin"]'));
  click(b.doc.querySelector('[data-tooth="36"]'));
  click(b.doc.querySelector('.rail button[data-step="2"]'));
  ok('on Bone and space, before any measurement, the box says what to enter', /Enter the space between the teeth or the bone width, and enter the available bone height to see what fits/.test($(b.doc, '#fits').textContent));
  typeIn('md', '8'); typeIn('bl', '7.05'); typeIn('ht', '12.55');
  const fits = $(b.doc, '#fits').textContent;
  ok('as the measurements are typed, it shows the widest and longest implant the clearances allow',
    /diameter up to 4\.05 mm \(the bone width less 1\.5 mm each side\); length up to 10\.55 mm \(the height to the inferior alveolar canal less 2\.0 mm\)/.test(fits), fits);
  ok('to 0.01 mm, rounded down, never up: 7.057 less 3.0 is shown as 4.05', b.L.whatFits({ tooth: '36', bl: '7.057' }).dia === 4.05);
  ok('with a height but no tooth, it asks for the tooth, not the height again', /^Enter the space between the teeth or the bone width, and choose the tooth to see what fits\.$/.test(b.win.eval('(function(){var k=answers; answers={ht:"12"}; var t=whatFitsHTML(); answers=k; return t;})()')));
  ok('the box updates in place: the cursor stays in the box being typed in', b.doc.activeElement && b.doc.activeElement.id === 'in-ht');
  ok('a size shown as fitting passes the plan\'s own checks', b.L.sizeFits(4.05, 10.55) && !b.L.sizeFits(4.1, 10.5) && !b.L.sizeFits(4.0, 10.6));
  ok('the list offers nothing over the limit shown, even where the check, comparing at 0.01 mm, would pass it', b.L.evaluate({ ...A(), dia: '4.06', len: '9' }).checks.find((c) => c.key === 'bl').ok && !b.L.sizeFits(4.06, 9));
  const tight = b.L.whatFits({ tooth: '11', md: '9', bl: '7', ht: '15' });
  ok('in the aesthetic zone the wall clearance is 2.0 mm, and the narrower limit is named', tight.dia === 3 && /bone width less 2\.0 mm/.test(tight.by[0]));
  const sinus = b.L.whatFits({ tooth: '26', md: '10', bl: '9', ht: '6' });
  ok('under the sinus the length is the bone height, without a sinus lift', sinus.len === 6 && /without a sinus lift/.test(sinus.lenBy));
  const both = b.L.whatFits({ tooth: '36', md: '7', bl: '7' });
  ok('when both limits are equal, both are named', both.by.length === 2);
  ok('nothing fits is said as such, not as a negative size', /no diameter/.test((() => { const c = boot(); c.win.eval('answers.tooth = "36"; answers.md = "2.5"'); return c.win.eval('whatFitsHTML()'); })()));

  click($(b.doc, '[data-act="next"]'));
  ok('the Implant step shows the same box at the top', /diameter up to 4\.05 mm/.test($(b.doc, '#fits').textContent));
  ok('without the library loaded, the sizes are typed as before', !$(b.doc, '#lib-line') && !!$(b.doc, '#in-dia'));
  b.L.setLibrary(Lib);
  const sel = (id, v) => { const el = $(b.doc, '#' + id); el.value = v; el.dispatchEvent(new b.win.Event('change', { bubbles: true })); };
  sel('lib-line', 'dc');
  const models = [...b.doc.querySelectorAll('#lib-model option')].map((o) => o.value).filter(Boolean);
  ok('with the library loaded, only models with a size that fits are offered (no Ø4.0: it is 4.12 mm at its widest)',
    models.includes('DCT35') && !models.includes('DCT40') && !models.includes('DCC30'), models.join(' '));
  sel('lib-model', 'DCT35');
  const lens = [...b.doc.querySelectorAll('#lib-len option')].map((o) => o.value).filter(Boolean);
  ok('and only the lengths that fit (8 and 9 mm under a 10.55 mm limit)', lens.join() === '8,9', lens.join());
  sel('lib-len', '9');
  ok('choosing one fills the boxes with its widest diameter and overall length', A().dia === '3.64' && A().len === '9' && $(b.doc, '#in-dia').value === '3.64');
  ok('and names it under the picker', /Southern Implants Deep Conical Ø3\.5 tapered, 9 mm: checked at its widest, 3\.64 mm/.test($(b.doc, '.libname').textContent));
  ok('the checks on it show under the boxes, as on the plan', $(b.doc, '#impl-checks').querySelectorAll('li.ok').length === 3);
  const all = $(b.doc, '#lib-all'); all.checked = true; all.dispatchEvent(new b.win.Event('change', { bubbles: true }));
  ok('"Show sizes that do not fit too" lists every length, marking those that do not fit',
    [...b.doc.querySelectorAll('#lib-len option')].some((o) => /11 mm · does not fit/.test(o.textContent)));
  typeIn('len', '11');
  ok('typing a longer length flags the canal at once, under the boxes', /Apex to the inferior alveolar canal: 1\.55 mm \(needs 2\.0 mm\)/.test($(b.doc, "#impl-checks").textContent) &&
    $(b.doc, '#impl-checks li.flag') !== null);

  // The plan, and the copied text: the implant named only while its size stands.
  typeIn('len', '9');
  click($(b.doc, '[data-act="next"]'));
  const page = b.doc.querySelector('#root').textContent, text = b.L.planText(b.L.evaluate(A()));
  ok('the plan names the implant chosen from the library', /Implant: Southern Implants Deep Conical Ø3\.5 tapered, 9 mm, checked at its widest diameter and overall length/.test(page) &&
    /Implant: Southern Implants Deep Conical Ø3\.5 tapered, 9 mm/.test(text));
  ok('and so does the referral letter', /The implant I had in mind: Southern Implants Deep Conical/.test(b.L.letterText(b.L.evaluate(A()))));
  b.win.eval('answers.dia = "3.7"');
  ok('once its size is changed by hand, it is no longer named', !/Southern Implants/.test(b.L.planText(b.L.evaluate(A()))));

  // Measured on the scan in this tool.
  const c = boot({ desktop: true });
  c.win.eval('answers.tooth = "36"');
  c.L.scanHost.fill('bl', '6.8'); c.L.scanHost.fill('ht', '12.1');
  c.win.eval('answers.ht = "12"');
  const t2 = c.L.planText(c.L.evaluate(c.win.eval('answers')));
  ok('a measurement the ruler put in the form is marked as measured on the scan in this tool', /Bone width: 6\.8 mm \(measured on the scan in this tool\)/.test(t2), t2);
  ok('one changed by hand afterwards is not', /inferior alveolar canal: 12 mm\n/.test(t2 + '\n') && !/12 mm \(measured on the scan/.test(t2));
  c.L.scanHost.nameImplant('Southern Implants MAX Ø6.0, 7 mm', 6, 7);
  c.win.eval('answers.dia = "6"; answers.len = "7"');
  ok('the viewer can name the implant for the plan too', /Implant: Southern Implants MAX Ø6\.0, 7 mm/.test(c.L.planText(c.L.evaluate(c.win.eval('answers')))));
  click($(c.doc, '[data-act="begin"]'));
  const s2 = $(c.doc, '#tooth'); s2.value = '46'; s2.dispatchEvent(new c.win.Event('change', { bubbles: true }));
  ok('a change of tooth clears where the measurements came from and the implant\'s name', c.win.eval('answers._scan === undefined && answers.implName === undefined'));
}

section('From the plan straight to the question');
{
  const b = boot({ desktop: true });
  click($(b.doc, '[data-act="begin"]'));
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const fixes = () => [...b.doc.querySelectorAll('button.fix')];
  const toothFix = fixes().find((f) => f.dataset.focus === '.tchart .tooth');
  ok('with nothing answered, the plan offers a link to choose the tooth', !!toothFix);
  click(toothFix);
  ok('it opens the Site step with the cursor on the tooth chart', b.win.eval('step') === 0 && b.win.eval('showResult') === false && b.doc.activeElement.classList.contains('tooth'));
  click(b.doc.querySelector('[data-tooth="36"]'));
  b.win.eval('answers.md = "8"; answers.bl = "6.5"; answers.ht = "11"; answers.dia = "4.1"; answers.len = "10"; answers.rest = "ten"');
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const flagged = [...b.doc.querySelectorAll('.checks li.flag')];
  ok('a failed check carries links to change the implant or check the measurement',
    flagged.length >= 1 && flagged.every((li) => /Change the implant/.test(li.textContent) && /Check the measurement/.test(li.textContent)));
  const okLinks = [...b.doc.querySelectorAll('.checks li.ok button.fix')];
  ok('a passed check carries none', b.doc.querySelectorAll('.checks li.ok').length >= 1 && okLinks.length === 0);
  const apex = flagged.find((li) => /Apex/.test(li.textContent));
  click([...apex.querySelectorAll('button.fix')].find((f) => /Change the implant/.test(f.textContent)));
  ok('"Change the implant" on the canal check lands in the implant length box', b.win.eval('SECTIONS[step].id') === 'impl' && b.doc.activeElement.id === 'in-len');
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const wall = [...b.doc.querySelectorAll('.checks li.flag')].find((li) => /Bone left/.test(li.textContent));
  click([...wall.querySelectorAll('button.fix')].find((f) => /Check the measurement/.test(f.textContent)));
  ok('"Check the measurement" on the bone-wall check lands in the bone width box', b.win.eval('SECTIONS[step].id') === 'bone' && b.doc.activeElement.id === 'in-bl');
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const bad = fixes().find((f) => /Correct restorative space/.test(f.textContent));
  ok('a measurement that is not valid links to its box', !!bad && bad.dataset.focus === '#in-rest');
  const smoke = [...b.doc.querySelectorAll('.flaglist li')].find((li) => /^Smoking/.test(li.textContent));
  click(smoke.querySelector('button.fix'));
  ok('a question not answered links to it: Patient factors, cursor on its first answer', b.win.eval('SECTIONS[step].id') === 'pt' && b.doc.activeElement.dataset.q === 'smoking');
  click(b.doc.querySelector('[data-q="smoking"][data-v="never"]') || b.doc.querySelector('[data-q="smoking"]'));
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  b.win.eval('delete answers.len');
  click(b.doc.querySelector('.rail button[data-step="1"]')); click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const nc = [...b.doc.querySelectorAll('.flaglist li')].find((li) => /^Not checked: Apex/.test(li.textContent));
  ok('a check not made links to the figure it lacked (here the implant length)', !!nc && nc.querySelector('button.fix').dataset.focus === '#in-len', nc && nc.textContent);
  b.win.eval('answers.phenotype = "na"');
  click(b.doc.querySelector('.rail button[data-step="1"]')); click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const na = [...b.doc.querySelectorAll('.flaglist li')].find((li) => /^Soft-tissue phenotype/.test(li.textContent));
  ok('a question answered "Not assessed" is still listed, with a link to change the answer, not to answer it',
    !!na && na.querySelector('button.fix').textContent === 'Change it');
  ok('the links are not printed, and not in the copied plan', fixes().every((f) => f.classList.contains('noprint')) && !/Change the implant|Answer it|Enter it/.test(b.L.planText(b.L.evaluate(b.win.eval('answers')))));
}

section('Progress on the step bar');
{
  const b = boot({ desktop: true });
  click($(b.doc, '[data-act="begin"]'));
  const chip = (i) => b.doc.querySelector(`.rail button[data-step="${i}"]`);
  const nPt = b.L.SECTIONS[1].qs.filter((q) => !q.type).length;
  ok('each step shows how many of its questions are left, and says so to a screen reader',
    chip(1).querySelector('.left').textContent === String(nPt) && chip(1).querySelector('.vh').textContent === `, ${nPt} questions left`,
    chip(1).textContent + ' / ' + nPt);
  click(b.doc.querySelector('[data-tooth="36"]'));
  const siteLeft = +chip(0).querySelector('.left').textContent;
  click(b.doc.querySelector('[data-q="timing"][data-v="healed"]'));
  ok('answering one counts it down at once', +chip(0).querySelector('.left').textContent === siteLeft - 1);
  click(b.doc.querySelector('[data-q="timing"][data-v="present"]'));
  ok('and a question it brings up is counted at once: when the implant goes in, once the tooth is still there',
    +chip(0).querySelector('.left').textContent === siteLeft && !!b.doc.querySelector('[data-q="placement"]'));
  b.L.SECTIONS[0].qs.forEach((q) => { if (!q.type) { const o = b.doc.querySelector(`[data-q="${q.id}"]`); if (o) click(o); } });
  ok('a section with every question answered shows a tick and "complete"', !!chip(0).querySelector('.mark') && /, complete/.test(chip(0).textContent));
  ok('questions that do not apply to this site are not counted (no smile line at 36)', !chip(0).querySelector('.left'));
  const boneQs = b.L.SECTIONS[2].qs.filter((q) => !q.type && b.L.applies(q, b.L.siteInfo(36), b.win.eval('answers'))).length;
  ok('measurements, which may be left blank, are not counted: Bone and space shows only its unanswered questions', chip(2).querySelector('.left').textContent === String(boneQs), chip(2).textContent + ' vs ' + boneQs);
  ok('the implant step, which is optional, shows no count', !chip(3).querySelector('.left') && !chip(3).querySelector('.mark'));
  click(chip(3));
  const typeIn = (id, v) => { const el = $(b.doc, '#in-' + id); el.focus(); el.value = v; el.dispatchEvent(new b.win.Event('input', { bubbles: true })); };
  typeIn('dia', '4'); typeIn('len', '10');
  ok('and a tick once a diameter and length are typed, without the cursor leaving the box', !!b.doc.querySelector('.rail button[data-step="3"] .mark') && b.doc.activeElement.id === 'in-len');
}

section('Tooth chart');
{
  const b = boot({ desktop: true });
  click($(b.doc, '[data-act="begin"]'));
  const teeth = () => [...b.doc.querySelectorAll('.tchart .tooth')];
  ok('the chart offers the same 28 teeth as the list, quadrants as the clinician faces the patient',
    teeth().map((t) => t.dataset.tooth).join(' ') === '17 16 15 14 13 12 11 21 22 23 24 25 26 27 47 46 45 44 43 42 41 31 32 33 34 35 36 37' &&
    [...b.doc.querySelectorAll('#tooth option')].slice(1).map((o) => o.value).sort().join() === teeth().map((t) => t.dataset.tooth).sort().join());
  ok('each tooth is named for a screen reader, with the aesthetic zone said',
    b.doc.querySelector('[data-tooth="36"]').getAttribute('aria-label') === '36, lower left first molar' &&
    b.doc.querySelector('[data-tooth="12"]').getAttribute('aria-label') === '12, upper right lateral incisor, aesthetic zone');
  ok('the aesthetic-zone teeth are marked: upper 14 to 24, lower 33 to 43',
    teeth().filter((t) => t.classList.contains('az')).map((t) => t.dataset.tooth).sort().join(' ') === '11 12 13 14 21 22 23 24 31 32 33 41 42 43');
  b.doc.querySelector('[data-tooth="36"]').focus();
  click(b.doc.querySelector('[data-tooth="36"]'));
  ok('a tap on 36 chooses it: the answer, the list and the chart all agree', b.win.eval('answers').tooth === '36' && $(b.doc, '#tooth').value === '36' &&
    teeth().filter((t) => t.getAttribute('aria-pressed') === 'true').map((t) => t.dataset.tooth).join() === '36');
  ok('and the site line follows', /Lower posterior. Height is limited by the inferior alveolar canal/.test(b.doc.querySelector('#root').textContent));
  ok('keyboard focus stays on the tooth chosen', b.doc.activeElement && b.doc.activeElement.dataset.tooth === '36');
  b.win.eval('answers.bl = "7.0"');
  click(b.doc.querySelector('[data-tooth="46"]'));
  ok('choosing another tooth on the chart clears the old site\'s answers, as the list does', b.win.eval('answers').tooth === '46' && b.win.eval('answers').bl === undefined &&
    /cleared|changed/i.test(b.doc.querySelector('#root').textContent));
  const sel = $(b.doc, '#tooth'); sel.value = '21'; sel.dispatchEvent(new b.win.Event('change', { bubbles: true }));
  ok('choosing from the list lights the same tooth on the chart', b.doc.querySelector('[data-tooth="21"]').getAttribute('aria-pressed') === 'true' &&
    b.doc.querySelector('[data-tooth="46"]').getAttribute('aria-pressed') === 'false');
  // Drawn as both arches seen from above.
  const C = b.L.CHART, T = C.teeth;
  ok('the arches are drawn as seen: patient\'s right on the left, upper arch above the lower, incisors at the front of each',
    [11, 12, 13, 14, 15, 16, 17, 41, 42, 43, 44, 45, 46, 47].every((t) => T[t].x < 200) && [21, 27, 31, 37].every((t) => T[t].x > 200) &&
    Math.max(...[11, 17, 21, 27].map((t) => T[t].y)) < Math.min(...[31, 37, 41, 47].map((t) => T[t].y)) &&
    T[11].y < T[14].y && T[14].y < T[17].y && T[41].y > T[44].y && T[44].y > T[47].y);
  const gaps = [1, 2, 3, 4].flatMap((q) => [1, 2, 3, 4, 5, 6, 7].map((n) => {
    const a = T[q * 10 + n], c = T[q * 10 + n + 1]; return Math.hypot(a.x - c.x, a.y - c.y) - (a.w + c.w) / 2; }));
  ok('each tooth is drawn at its own width, side by side along the arch: neighbours touch but do not overlap', Math.min(...gaps) > -1.5 && Math.max(...gaps) < 4, gaps.map((g) => g.toFixed(1)).join(' '));
  ok('a molar is drawn wider than an incisor, as it is', T[36].w > 1.8 * T[31].w && T[16].w > T[11].w);
  const offs = [...b.doc.querySelectorAll('.tchart .tooth-off')];
  ok('third molars are drawn faded, hidden from screen readers, and cannot be chosen', offs.length === 4 && offs.every((g) => g.getAttribute('aria-hidden') === 'true' && !g.hasAttribute('data-tooth')));
  ok('under the chart, the tooth chosen in words', /21 · upper left central incisor/.test(b.doc.querySelector('.tchart-sel').textContent));
  click(b.doc.querySelector('[data-for="25"] .shape'));
  ok('a click on the drawn tooth, not only on its target, chooses it (a mouse is never nudged)', b.win.eval('answers').tooth === '25');
  click(b.doc.querySelector('[data-tooth="21"]'));
  const boxes = teeth().map((r) => ({ t: r.dataset.tooth, x: +r.getAttribute('x'), y: +r.getAttribute('y'), w: +r.getAttribute('width'), h: +r.getAttribute('height') }));
  const overlaps = []; boxes.forEach((a, i) => boxes.slice(i + 1).forEach((c) => { if (a.x < c.x + c.w && c.x < a.x + a.w && a.y < c.y + c.h && c.y < a.y + a.h) overlaps.push(a.t + '/' + c.t); }));
  ok('no two teeth\'s tap targets overlap, so a tap cannot be nudged onto a neighbour', overlaps.length === 0, overlaps.join(' '));
  ok('and each target sits inside its own tooth, around its centre', boxes.every((r) => { const g = T[r.t]; return Math.abs(r.x + r.w / 2 - g.x) < 0.2 && Math.abs(r.y + r.h / 2 - g.y) < 0.2 && r.w > 10 && r.h > 10; }));
  // The keyboard: Tab reaches the chart once; the arrows move; Enter chooses.
  ok('only one tooth is in the Tab order: the one chosen', teeth().filter((t) => t.getAttribute('tabindex') === '0').map((t) => t.dataset.tooth).join() === '21');
  const key = (k) => b.doc.activeElement.dispatchEvent(new b.win.KeyboardEvent('keydown', { key: k, bubbles: true }));
  b.doc.querySelector('[data-tooth="21"]').focus();
  key('ArrowRight');
  ok('the right arrow moves along the arch to the next tooth', b.doc.activeElement.dataset.tooth === '22' && b.win.eval('answers').tooth === '21');
  key('ArrowLeft'); key('ArrowLeft');
  ok('the left arrow crosses the midline (21 to 11)', b.doc.activeElement.dataset.tooth === '11');
  key('End');
  ok('End goes to the last tooth offered, skipping the third molar', b.doc.activeElement.dataset.tooth === '27');
  key('ArrowRight');
  ok('and goes no further', b.doc.activeElement.dataset.tooth === '27');
  key('ArrowDown');
  ok('the down arrow crosses to the same tooth in the lower arch (27 to 37)', b.doc.activeElement.dataset.tooth === '37');
  ok('moving never chooses: the answer is still 21, and the focus carries the Tab stop', b.win.eval('answers').tooth === '21' &&
    teeth().filter((t) => t.getAttribute('tabindex') === '0').map((t) => t.dataset.tooth).join() === '37');
  key('Enter');
  ok('Enter chooses the tooth with the focus, and the focus stays on it', b.win.eval('answers').tooth === '37' && b.doc.activeElement.dataset.tooth === '37');
  key('Home'); key(' ');
  ok('Space chooses too (Home went to 47)', b.win.eval('answers').tooth === '47');
  const rows = (id) => b.doc.querySelector(`[data-q="${id}"]`).parentNode.className;
  ok('short answers sit side by side; on a phone only a pair of very short ones does, never three that would wrap',
    / row/.test(rows('phenotype')) && !/all/.test(rows('phenotype')) && !/ row/.test(rows('timing')));
  ok('the chart is labelled by the question; the list keeps a label of its own',
    b.doc.querySelector('.tchart svg').getAttribute('aria-labelledby') === 'tooth-q' && b.doc.querySelector('label[for="tooth"]').textContent === 'Or choose from the list');
}

section('Back, Forward and the step bar');
{
  const b = boot({ desktop: true });
  const title = () => (b.doc.querySelector('#root h2, #root h1') || {}).textContent || '';
  const back = async () => { b.win.history.back(); await tick(30); };
  const fwd = async () => { b.win.history.forward(); await tick(30); };
  click($(b.doc, '[data-act="begin"]'));
  const sel = $(b.doc, '#tooth'); sel.value = '36'; sel.dispatchEvent(new b.win.Event('change', { bubbles: true }));
  click($(b.doc, '[data-act="next"]')); click($(b.doc, '[data-act="next"]'));
  const onBone = title();
  await back();
  ok('the browser\'s Back goes to the previous step, not off the page', b.win.eval('step') === 1 && b.win.eval('started') === true, title());
  ok('and keeps every answer', b.win.eval('answers').tooth === '36');
  await back(); await back();
  ok('Back from the first step goes to the cover, still with the answers', b.win.eval('started') === false && b.win.eval('answers').tooth === '36');
  await fwd(); await fwd(); await fwd();
  ok('Forward comes back through the steps to where you were', b.win.eval('step') === 2 && title() === onBone);
  ok('history holds which view, never an answer', JSON.stringify(b.win.history.state) === '{"implant":1,"started":true,"step":2,"result":false}');
  const chips = [...b.doc.querySelectorAll('.rail button')];
  ok('the step bar is a row of buttons, the current one marked', chips.length === b.L.SECTIONS.length + 1 &&
    chips.filter((c) => c.getAttribute('aria-current') === 'step').length === 1 && chips[2].getAttribute('aria-current') === 'step');
  click(chips[0]);
  ok('a chip jumps straight to its step', b.win.eval('step') === 0);
  click([...b.doc.querySelectorAll('.rail button')].pop());
  ok('the Plan chip goes to the plan', b.win.eval('showResult') === true && /Plan/.test(b.doc.querySelector('.rail button[aria-current="step"]').textContent));
  await back();
  ok('and Back from the plan returns to the step before it', b.win.eval('showResult') === false && b.win.eval('step') === 0);
  const dropped = (types) => { const e = new b.win.Event('drop', { bubbles: true, cancelable: true }); Object.defineProperty(e, 'dataTransfer', { value: { types } }); b.doc.querySelector('#root').dispatchEvent(e); return e.defaultPrevented; };
  ok('a file dropped on the form is kept from the browser, which would open it in place of the page', dropped(['Files']) && !dropped(['text/plain']));
  const len = b.win.history.length;
  click(b.doc.querySelector('.rail button[data-step="0"]'));
  ok('clicking the step you are already on adds no history entry', b.win.history.length === len && b.win.eval('step') === 0);
}

section('Zipped exports, and folders dropped on the viewer');
{
  const V = await import('data:text/javascript;base64,' + Buffer.from(viewerSrc).toString('base64'));
  const slices = curvedPhantom();
  const named = slices.map((bytes, k) => ({ name: `Export/SURNAME FORENAME/IMG${String(k + 1).padStart(4, '0')}.dcm`, bytes }));
  const junk = [{ name: 'Export/', bytes: new Uint8Array(0) }, { name: '__MACOSX/Export/._IMG0001.dcm', bytes: new Uint8Array(200) },
    { name: 'Export/.DS_Store', bytes: new Uint8Array(50) }, { name: 'Export/viewer/readme.txt', bytes: new TextEncoder().encode('read me') }];
  const asFile = (bytes, name = 'scan.zip') => new File([bytes], name);
  const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
  const readAll = async (file) => { const es = await V.listZip(file); return Promise.all(es.map((e) => V.readEntry(file, e))); };
  const err = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

  const z = asFile(await zipFiles([...named, ...junk]));
  const entries = await V.listZip(z).catch(() => []);
  ok('the central directory lists every entry, folders and junk included', entries.length === named.length + junk.length);
  const back = await Promise.all(entries.slice(0, named.length).map((e) => V.readEntry(z, e))).catch(() => []);
  ok('each deflated slice comes back byte for byte', back.length === slices.length && back.every((b, k) => same(b, slices[k])));
  let vol = null; try { vol = V.loadSeries(back, V.dicomParser); } catch (e) { /* reported below */ }
  ok('and the slices from the zip build the same volume as the files', !!vol && vol.nx === 164 && vol.ny === 90 && vol.nz === 112);
  ok('a zip is known by its first bytes even without .zip in its name', await V.isZip(asFile(await zipFiles(named.slice(0, 2)), 'export')) && !(await V.isZip(asFile(slices[0], 'IMG0001'))));

  const variants = [['stored', { method: 0 }], ['ZIP64 (archives over 4 GB)', { zip64: true }], ['sizes in data descriptors (streamed zips)', { descriptor: true }],
    ['a long archive comment', { comment: 'c'.repeat(5000) }], ['a comment holding the end-record\'s own signature', { comment: 'see PK\x05\x06 below' + ' '.repeat(40) }]];
  for (const [label, opt] of variants) {
    const f = asFile(await zipFiles(named.slice(0, 6), opt)), got = await readAll(f).catch((e) => e);
    ok(`read the same: ${label}`, Array.isArray(got) && got.length === 6 && got.every((b, k) => same(b, slices[k])), got && got.message);
  }
  const crcOk = (await import('node:zlib')).crc32(slices[3]) === V.crc32(slices[3]);
  ok('the page\'s CRC-32 agrees with Node\'s', crcOk);

  const zipped = await zipFiles(named.slice(0, 3), { method: 0 });
  const bad = zipped.slice(); bad[2000] ^= 0xff;
  const e1 = await err(() => readAll(asFile(bad)));
  ok('a damaged byte inside a slice is refused by its checksum, not loaded with wrong grey values', e1 instanceof V.ZipError && /checksum/.test(e1.message), e1 && e1.message);
  const e2 = await err(() => V.listZip(asFile(zipped.slice(0, zipped.length - 60))));
  ok('a zip cut short (an unfinished download) is refused, saying so', e2 instanceof V.ZipError && /incomplete/.test(e2.message), e2 && e2.message);
  const e3 = await err(async () => readAll(asFile(await zipFiles(named.slice(0, 1), { encrypt: true }))));
  ok('a password-protected zip is refused, with what to do', e3 instanceof V.ZipError && /password/.test(e3.message) && /Unzip it first/.test(e3.message));
  const e4 = await err(async () => readAll(asFile(await zipFiles(named.slice(0, 1), { method: 12 }))));
  ok('a compression the page cannot read is refused, with what to do', e4 instanceof V.ZipError && /compression/.test(e4.message));
  const e5 = await err(async () => V.listZip(asFile(await zipFiles(named.slice(0, 1), { disk: 1 }))));
  ok('one part of a split zip is refused, with what to do', e5 instanceof V.ZipError && /split/.test(e5.message));
  const e6 = await err(() => V.listZip(asFile(slices[0], 'scan.zip')));
  ok('a file called .zip that is not one is refused', e6 instanceof V.ZipError);

  // A dropped folder: entries the browser gives in batches, folders inside folders.
  const fileEntry = (name) => ({ isFile: true, isDirectory: false, file: (ok) => ok(new File([new Uint8Array(4)], name)) });
  const dirEntry = (kids, batch = 2) => ({ isFile: false, isDirectory: true, createReader() {
    let at = 0; return { readEntries(ok) { const b = kids.slice(at, at + batch); at += batch; setTimeout(() => ok(b), 0); } }; } });
  const tree = dirEntry([fileEntry('a'), fileEntry('b'), dirEntry([fileEntry('c'), fileEntry('d'), fileEntry('e')]), fileEntry('f'), dirEntry([])]);
  const dt = { items: [{ kind: 'file', webkitGetAsEntry: () => tree }], files: [] };
  const got = (await V.filesFromDrop(dt)).map((f) => f.name).sort().join('');
  ok('a dropped folder is walked to the bottom, through every batch the browser gives', got === 'abcdef', got);
  const flat = { items: [{ kind: 'file', webkitGetAsEntry: () => null }], files: [new File([], 'x'), new File([], 'y')] };
  ok('where the browser gives no folder entries, the dropped files themselves are used', (await V.filesFromDrop(flat)).length === 2);
}

section('CBCT viewer core, on a synthetic phantom');

// The phantom: a 7.0 mm wide ridge of bone (1200) from z 5 to 30, running at 30
// degrees to the scanner's x axis, with a canal (0) of radius 1.5 centred at z 15.
// Voxels 0.25 x 0.25 x 0.30 mm. Each voxel is the mean of 2x2x2 sub-samples, so
// edges are partial-volume as in a real scan.
function phantom() {
  const NX = 160, NY = 160, NZ = 110, PX = 0.25, PZ = 0.30, O = [-20, -20, 0];
  const A = Math.PI / 6, n = [-Math.sin(A), Math.cos(A)];
  const off = [-0.25, 0.25];
  const files = [];
  const order = [...Array(NZ).keys()].sort((a, b) => ((a * 7919) % 211) - ((b * 7919) % 211));  // not spatial
  for (const k of order) {
    const raw = new Int16Array(NX * NY);
    for (let j = 0; j < NY; j++) for (let i = 0; i < NX; i++) {
      let acc = 0;
      for (const ox of off) for (const oy of off) for (const oz of off) {
        const x = O[0] + (i + ox) * PX, y = O[1] + (j + oy) * PX, z = O[2] + (k + oz) * PZ;
        const across = x * n[0] + y * n[1];
        const ridge = Math.abs(across) <= 3.5 && z >= 5 && z <= 30;
        const canal = across * across + (z - 15) ** 2 <= 2.25;
        acc += ridge ? (canal ? 0 : 1200) : -1000;
      }
      raw[i + NX * j] = Math.round(acc / 8 + 1024);
    }
    files.push(dicomSlice({ rows: NY, cols: NX, ipp: [O[0], O[1], O[2] + k * PZ], iop: [1, 0, 0, 0, 1, 0],
      ps: [PX, PX], raw, slope: 1, intercept: -1024, instance: files.length + 1 }));
  }
  return files;
}

{
  const V = await import('data:text/javascript;base64,' + Buffer.from(viewerSrc).toString('base64'));
  const files = phantom();
  const vol = V.loadSeries(files, V.dicomParser);
  ok('slices are put in spatial order, and spacing comes from their positions', Math.abs(vol.spacing[2] - 0.3) < 1e-6 && vol.nz === 110);
  ok('no identifying value reaches anything the viewer returns',
    !/SENTINEL|19000101/.test(JSON.stringify({ ...vol, hu: undefined })));

  const crossings = (a, b, thr) => {
    const L = V.distanceMm(a, b), n = Math.round(L / 0.01), out = [];
    let prev = V.sampleMm(vol, a) >= thr;
    for (let i = 1; i <= n; i++) {
      const t = i / n, v = V.sampleMm(vol, a.map((x, k) => x + (b[k] - x) * t)) >= thr;
      if (v !== prev) out.push(t * L);
      prev = v;
    }
    return out;
  };
  const A = Math.PI / 6, across = [-Math.sin(A), Math.cos(A), 0];
  const cs = V.crossSection(vol, [0, 0, 17.5], [Math.cos(A), Math.sin(A), 0], 20, 40, 0.1);
  ok('the cross-section is cut across the ridge, not along it', Math.abs(Math.abs(cs.u[0] * across[0] + cs.u[1] * across[1]) - 1) < 1e-9);
  const w = crossings([0, 0, 25].map((c, k) => c - across[k] * 8), [0, 0, 25].map((c, k) => c + across[k] * 8), 100);
  ok('ridge width reads 7.0 mm (within 0.1)', w.length === 2 && Math.abs(w[1] - w[0] - 7) < 0.1, w.length === 2 ? (w[1] - w[0]).toFixed(3) : JSON.stringify(w));
  const crest = crossings([0, 0, 35], [0, 0, 10], 100)[0], roof = crossings([0, 0, 35], [0, 0, 10], 600)[1];
  ok('crest to canal reads 13.5 mm (within 0.1)', Math.abs(roof - crest - 13.5) < 0.1, (roof - crest).toFixed(3));
  const col = cs.w / 2 - 0.5, row = (z) => cs.h / 2 - 0.5 - (z - 17.5) / cs.step;
  ok('two points placed on the section image measure 13.5 mm exactly',
    Math.abs(V.distanceMm(V.imageToMm(cs, col, row(30)), V.imageToMm(cs, col, row(16.5))) - 13.5) < 1e-9);

  const refuse = (label, list, re) => {
    try { V.loadSeries(list, V.dicomParser); ok(label, false, 'loaded'); }
    catch (e) { ok(label, e instanceof V.ScanError && re.test(e.message), e.message); }
  };
  refuse('a series with a missing slice is refused, not stretched', files.filter((_, i) => i !== 40), /uneven/i);
  refuse('a single slice is refused', files.slice(0, 1), /one slice/i);
  const raw = new Int16Array(4);
  refuse('a compressed export is refused with a reason',
    [dicomSlice({ rows: 2, cols: 2, ipp: [0, 0, 0], iop: [1, 0, 0, 0, 1, 0], ps: [1, 1], raw, slope: 1, intercept: 0, instance: 1, ts: '1.2.840.10008.1.2.4.90' })], /compressed/i);
  refuse('a multi-frame file with no per-frame positions is refused, saying why',
    [dicomSlice({ rows: 2, cols: 2, ipp: [0, 0, 0], iop: [1, 0, 0, 0, 1, 0], ps: [1, 1], raw: new Int16Array(8), slope: 1, intercept: 0, instance: 1, extra: { frames: 2 } })], /position and spacing/i);
  refuse('files that are not DICOM are refused, and the reason given', [new TextEncoder().encode('not a scan')], /No usable CBCT slices.*not DICOM/i);

  // Small hand-made series for the edge cases: 4 x 4 pixels, n slices.
  const small = (n, { iop = [1, 0, 0, 0, 1, 0], shift = 0, bare = false } = {}) =>
    [...Array(n).keys()].map((k) => dicomSlice({ rows: 4, cols: 4, ipp: [k * shift, 0, k * 0.5], iop, ps: [0.5, 0.5],
      raw: new Int16Array(16).fill(1024), slope: 1, intercept: -1024, instance: k + 1, bare }));

  ok('the volume is held as 16-bit, not 32 (half the memory for a large scan)', vol.hu instanceof Int16Array);

  const thumb = dicomSlice({ rows: 2, cols: 2, ipp: [0, 0, 0], iop: [1, 0, 0, 0, 1, 0], ps: [1, 1],
    raw: new Int16Array(6), slope: 1, intercept: 0, instance: 999, bits: 8, samples: 3 });
  let v2 = null;
  try { v2 = V.loadSeries([...files, thumb], V.dicomParser); } catch (e) { v2 = e; }
  ok('a colour thumbnail in the folder is set aside, not fatal',
    v2 && v2.nz === 110 && v2.warnings.some((w) => /set aside/.test(w)), v2 && (v2.message || JSON.stringify(v2.warnings)));

  let v3 = null;
  try { v3 = V.loadSeries(small(3, { bare: true }), V.dicomParser); } catch (e) { v3 = e; }
  ok('files with no DICOM preamble are read', v3 && v3.nz === 3, v3 && v3.message);

  let v4 = null;
  try { v4 = V.loadSeries(small(3, { iop: [0.999, 0.017, 0, -0.017, 0.999, 0] }), V.dicomParser); } catch (e) { v4 = e; }
  ok('an orientation written to three decimals still loads', v4 && v4.nz === 3, v4 && v4.message);

  refuse('a sheared series (slices drifting sideways) is refused, not measured short', small(4, { shift: 1 }), /offset sideways/i);

  const deg = (dir) => { try { V.crossSection(vol, [0, 0, 17.5], dir, 20, 40, 0.1); return 'drew'; } catch (e) { return e instanceof V.ScanError ? e.message : 'crashed: ' + e.message; } };
  ok('two clicks on the same spot are refused, saying what to do, not drawn as NaN', /two different points/.test(deg([0, 0, 0])), deg([0, 0, 0]));
  ok('and so is a direction straight up and down', /two different points/.test(deg([0, 0, 1])), deg([0, 0, 1]));
  let rs = 'drew';
  try { V.reslice(vol, [0, 0, 17.5], [0, 0, 0], [0, 0, 1], 10, 10, 0.1); } catch (e) { rs = e instanceof V.ScanError ? 'refused' : 'crashed'; }
  ok('a plane with no direction is refused by the reslicer itself too', rs === 'refused', rs);
}

/* ------------------------------------------------------------------ */
section('Single-file (multi-frame) and lossless JPEG scans, as the CS 8100 3D exports');

// A lossless JPEG encoder (ITU T.81 process 14, predictor 1, one component),
// written here from the standard so the decoder in viewer.js is checked
// against an independent writer. One Huffman table: 17 categories, 5 bits each.
function jpegLossless(values, rows, cols, precision = 16) {
  const out = [];
  const seg = (m, body) => out.push(0xff, m, (body.length + 2) >> 8, (body.length + 2) & 255, ...body);
  out.push(0xff, 0xd8);
  seg(0xc3, [precision, rows >> 8, rows & 255, cols >> 8, cols & 255, 1, 1, 0x11, 0]);
  const bits = new Array(16).fill(0); bits[4] = 17;
  seg(0xc4, [0x00, ...bits, ...[...Array(17).keys()]]);
  seg(0xda, [1, 1, 0x00, 1, 0, 0]);
  let acc = 0, nb = 0;
  const put = (v, n) => {
    for (let i = n - 1; i >= 0; i--) {
      acc = (acc << 1) | ((v >> i) & 1); nb++;
      if (nb === 8) { out.push(acc); if (acc === 0xff) out.push(0); acc = 0; nb = 0; }
    }
  };
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const i = x + cols * y;
    const pred = y === 0 && x === 0 ? 1 << (precision - 1) : x === 0 ? values[i - cols] : values[i - 1];
    let d = (values[i] - pred) % 65536; if (d < 0) d += 65536;
    if (d > 32768) d -= 65536;                       // range -32767 .. 32768
    const mag = Math.abs(d), s = mag === 0 ? 0 : Math.floor(Math.log2(mag)) + 1;
    put(s, 5);
    if (s && s < 16) put(d > 0 ? d : d - 1 + (1 << s), s);
  }
  if (nb) put((1 << (8 - nb)) - 1, 8 - nb);
  out.push(0xff, 0xd9);
  return Uint8Array.from(out);
}

// An enhanced multi-frame DICOM, laid out as the CS 8100 3D writes it:
// orientation, pixel size and rescale shared by all frames; each frame's
// position in its own group; pixels either uncompressed or lossless JPEG with
// an empty offset table and one fragment per frame.
function dicomMulti({ rows, cols, frames, iop = [1, 0, 0, 0, 1, 0], ps, slope = 1, intercept = -1000, lossless = false,
  splitFragments = false, withOffsets = false, perFrameRescale = null, sharedRescaleToo = false, padAfterEnd = 0, trailer = null, framesTag = null, corrupt = -1, perFrameIop = null, signed = false, stored = 16, claim = null }) {
  const enc = new TextEncoder();
  const cat = (arrs) => { const n = arrs.reduce((a, b) => a + b.length, 0), o = new Uint8Array(n); let k = 0; arrs.forEach((b) => { o.set(b, k); k += b.length; }); return o; };
  const pad = (b, vr) => (b.length % 2 ? Uint8Array.from([...b, vr === 'UI' || vr === 'OB' ? 0 : 32]) : b);
  const el = (g, e, vr, v) => {
    let b;
    if (v instanceof Uint8Array) b = v;
    else if (vr === 'US') { b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, v, true); }
    else if (vr === 'UL') { b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, v, true); }
    else b = enc.encode(String(v));
    b = pad(b, vr);
    const long = ['OB', 'OW', 'UN', 'SQ', 'UT'].includes(vr);
    const h = new Uint8Array(long ? 12 : 8), dv = new DataView(h.buffer);
    dv.setUint16(0, g, true); dv.setUint16(2, e, true); h[4] = vr.charCodeAt(0); h[5] = vr.charCodeAt(1);
    if (long) dv.setUint32(8, b.length, true); else dv.setUint16(6, b.length, true);
    return cat([h, b]);
  };
  const tagHead = (g, e, n) => { const h = new Uint8Array(8), dv = new DataView(h.buffer); dv.setUint16(0, g, true); dv.setUint16(2, e, true); dv.setUint32(4, n, true); return h; };
  const item = (els) => { const body = cat(els); return cat([tagHead(0xfffe, 0xe000, body.length), body]); };
  const sq = (g, e, items) => el(g, e, 'SQ', cat(items));
  const one = (g, e, els) => sq(g, e, [item(els)]);

  const shared = item([
    one(0x0020, 0x9116, perFrameIop ? [] : [el(0x20, 0x37, 'DS', iop.join('\\'))]),
    one(0x0028, 0x9110, [el(0x18, 0x50, 'DS', '0.3'), el(0x28, 0x30, 'DS', ps.join('\\'))]),
    one(0x0028, 0x9145, perFrameRescale && !sharedRescaleToo ? [] : [el(0x28, 0x1052, 'DS', String(intercept)), el(0x28, 0x1053, 'DS', String(slope)), el(0x28, 0x1054, 'LO', 'HU')])
  ]);
  const perFrame = frames.map((fr, f) => item([
    one(0x0020, 0x9111, [el(0x20, 0x9157, 'UL', f + 1)]),
    one(0x0020, 0x9113, [el(0x20, 0x32, 'DS', fr.ipp.join('\\'))]),
    ...(perFrameIop ? [one(0x0020, 0x9116, [el(0x20, 0x37, 'DS', perFrameIop[f].join('\\'))])] : []),
    ...(perFrameRescale ? [one(0x0028, 0x9145, [el(0x28, 0x1052, 'DS', String(perFrameRescale[f][1])), el(0x28, 0x1053, 'DS', String(perFrameRescale[f][0]))])] : [])
  ]));

  let pixelEl;
  if (!lossless) {
    const T = signed ? Int16Array : Uint16Array, all = new T(rows * cols * frames.length);
    frames.forEach((fr, f) => all.set(fr.raw, f * rows * cols));
    pixelEl = el(0x7fe0, 0x10, 'OW', new Uint8Array(all.buffer));
  } else {
    const jpegs = frames.map((fr, f) => {
      let j = jpegLossless(signed ? Uint16Array.from(fr.raw, (v) => v & ((1 << stored) - 1)) : fr.raw, rows, cols, stored);
      if (f === corrupt) j = Uint8Array.from(j.subarray(0, 40));
      if (padAfterEnd) j = Uint8Array.from([...j, ...Array(padAfterEnd).fill(0)]);
      if (trailer) j = Uint8Array.from([...j, ...trailer]);
      return j.length % 2 ? Uint8Array.from([...j, 0]) : j;
    });
    const frags = [], offsets = []; let pos = 0;
    jpegs.forEach((j) => {
      offsets.push(pos);
      const parts = splitFragments ? [j.subarray(0, j.length / 2 & ~1), j.subarray(j.length / 2 & ~1)] : [j];
      parts.forEach((p) => { frags.push(cat([tagHead(0xfffe, 0xe000, p.length), p])); pos += 8 + p.length; });
    });
    const bot = new Uint8Array(withOffsets ? offsets.length * 4 : 0);
    if (withOffsets) offsets.forEach((o, i) => new DataView(bot.buffer).setUint32(i * 4, o, true));
    const h = new Uint8Array(12), dv = new DataView(h.buffer);
    dv.setUint16(0, 0x7fe0, true); dv.setUint16(2, 0x10, true); h[4] = 79; h[5] = 66; dv.setUint32(8, 0xffffffff, true);
    pixelEl = cat([h, tagHead(0xfffe, 0xe000, bot.length), bot, ...frags, tagHead(0xfffe, 0xe0dd, 0)]);
  }
  const ts = lossless ? '1.2.840.10008.1.2.4.70' : '1.2.840.10008.1.2.1';
  const meta = cat([el(2, 1, 'OB', Uint8Array.from([0, 1])), el(2, 2, 'UI', '1.2.840.10008.5.1.4.1.1.13.1.3'),
    el(2, 3, 'UI', '1.2.3.77'), el(2, 0x10, 'UI', ts)]);
  const body = cat([
    el(8, 0x16, 'UI', '1.2.840.10008.5.1.4.1.1.13.1.3'), el(8, 0x60, 'CS', 'DX'),
    el(0x10, 0x10, 'PN', 'SENTINEL^MUST-NOT-DISPLAY'), el(0x10, 0x20, 'LO', 'SENTINEL-ID'), el(0x10, 0x30, 'DA', '19000101'),
    el(0x20, 0x0e, 'UI', '1.2.3.998'),
    el(0x28, 0x02, 'US', 1), el(0x28, 0x04, 'CS', 'MONOCHROME2'), el(0x28, 0x08, 'IS', framesTag === null ? String(frames.length) : framesTag),
    el(0x28, 0x10, 'US', claim ? claim.rows : rows), el(0x28, 0x11, 'US', claim ? claim.cols : cols),
    el(0x28, 0x100, 'US', 16), el(0x28, 0x101, 'US', stored), el(0x28, 0x102, 'US', stored - 1), el(0x28, 0x103, 'US', signed ? 1 : 0),
    sq(0x5200, 0x9229, [shared]), sq(0x5200, 0x9230, perFrame),
    pixelEl
  ]);
  return cat([new Uint8Array(128), enc.encode('DICM'), el(2, 0, 'UL', meta.length), meta, body]);
}

{
  const V = await import('data:text/javascript;base64,' + Buffer.from(viewerSrc).toString('base64'));
  const load = (list) => { try { return V.loadSeries(list, V.dicomParser, V.Lossless); } catch (e) { return e; } };

  // The encoder and decoder agree exactly, including the extremes: jumps of the
  // full 16-bit range, and the difference of exactly 32768 the standard codes specially.
  {
    const R = 7, C = 9, vals = new Uint16Array(R * C);
    let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    vals.forEach((_, i) => { vals[i] = [0, 65535, 32768, 1, 65534][i % 5] ^ (rnd() < 0.3 ? Math.floor(rnd() * 65536) : 0); });
    vals[1] = vals[0] ^ 0x8000;   // a difference of exactly 32768
    const j = jpegLossless(vals, R, C), dec = new V.Lossless(), back = dec.decode(j.buffer, 0, j.length, 2);
    ok('lossless JPEG decodes to exactly the values encoded, extremes included',
      back.length === vals.length && back.every((v, i) => v === vals[i]), [...back.slice(0, 6)].join(',') + ' vs ' + [...vals.slice(0, 6)].join(','));
  }

  // The phantom again, now as ONE file of frames: small enough to run quickly.
  const NX = 64, NY = 64, NZ = 60, PX = 0.25, PZ = 0.3, O = [-8, -8, 3];
  const A = Math.PI / 6, nrm = [-Math.sin(A), Math.cos(A)];
  const order = [...Array(NZ).keys()].sort((a, b) => ((a * 7919) % 97) - ((b * 7919) % 97));  // frames not in spatial order
  const frames = order.map((k) => {
    const raw = new Uint16Array(NX * NY);
    for (let jy = 0; jy < NY; jy++) for (let ix = 0; ix < NX; ix++) {
      let accv = 0;
      for (const ox of [-0.25, 0.25]) for (const oy of [-0.25, 0.25]) for (const oz of [-0.25, 0.25]) {
        const x = O[0] + (ix + ox) * PX, y = O[1] + (jy + oy) * PX, z = O[2] + (k + oz) * PZ;
        const across = x * nrm[0] + y * nrm[1];
        const ridge = Math.abs(across) <= 3.5 && z >= 5 && z <= 17;
        const canal = across * across + (z - 9) ** 2 <= 2.25;
        accv += ridge ? (canal ? 0 : 1200) : -1000;
      }
      raw[ix + NX * jy] = Math.round(accv / 8 + 1000);
    }
    return { ipp: [O[0], O[1], O[2] + k * PZ], raw };
  });
  const plain = dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX] });
  const jpeg = dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], lossless: true });

  const vp = load([plain]), vj = load([jpeg]);
  ok('a single multi-frame file loads as a volume, frames placed by position', vp.nz === NZ && Math.abs(vp.spacing[2] - PZ) < 1e-9, vp.message);
  ok('the same scan as lossless JPEG loads identically, voxel for voxel',
    vj.nz === NZ && vj.hu.length === vp.hu.length && vj.hu.every((v, i) => v === vp.hu[i]), vj.message || (() => { let n = 0, f = -1; vj.hu.forEach((v, i) => { if (v !== vp.hu[i]) { n++; if (f < 0) f = i; } }); return n + ' differ, first ' + f + ': ' + vp.hu[f] + ' vs ' + vj.hu[f] + ' z' + Math.floor(f / (NX * NY)); })());
  ok('shared rescale is applied (air reads -1000, bone 1200)',
    Math.abs(V.sampleMm(vj, [0, 0, 11]) - 1200) < 1 && Math.abs(V.sampleMm(vj, [-7, 7, 4]) + 1000) < 1,
    V.sampleMm(vj, [0, 0, 11]) + ' / ' + V.sampleMm(vj, [-7, 7, 4]));
  const crossingsJ = (a, b, thr) => {
    const L = V.distanceMm(a, b), n = Math.round(L / 0.01), out = [];
    let prev = V.sampleMm(vj, a) >= thr;
    for (let i = 1; i <= n; i++) {
      const tt = i / n, v = V.sampleMm(vj, a.map((x, k) => x + (b[k] - x) * tt)) >= thr;
      if (v !== prev) out.push(tt * L);
      prev = v;
    }
    return out;
  };
  const acr = [-Math.sin(A), Math.cos(A), 0];
  const wj = crossingsJ([0, 0, 14].map((c, k) => c - acr[k] * 6), [0, 0, 14].map((c, k) => c + acr[k] * 6), 100);
  ok('on the JPEG scan, ridge width reads 7.0 mm (within 0.1)', wj.length === 2 && Math.abs(wj[1] - wj[0] - 7) < 0.1, JSON.stringify(wj));
  const crestJ = crossingsJ([0, 0, 20], [0, 0, 6], 100)[0], roofJ = crossingsJ([0, 0, 20], [0, 0, 6], 600)[1];
  ok('on the JPEG scan, crest to canal reads 6.5 mm (within 0.1)', Math.abs(roofJ - crestJ - 6.5) < 0.1, (roofJ - crestJ).toFixed(3));
  ok('no identifying value from a multi-frame file reaches anything returned',
    !/SENTINEL|19000101/.test(JSON.stringify({ ...vj, hu: undefined })));

  const same = (v) => v && v.hu && v.hu.length === vp.hu.length && v.hu.every((x, i) => x === vp.hu[i]);
  ok('a frame split across two fragments, with an offset table, still loads identically',
    same(load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], lossless: true, splitFragments: true, withOffsets: true })])));
  ok('split fragments with no offset table: frames are found from their JPEG markers',
    same(load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], lossless: true, splitFragments: true })])));

  const per = load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], perFrameRescale: frames.map(() => [1, -1000]) })]);
  ok('rescale given per frame, not shared, is found', same(per), per && per.message);
  const over = load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], sharedRescaleToo: true, perFrameRescale: frames.map(() => [1, -1024]) })]);
  ok('a per-frame rescale overrides the shared one', over && over.hu && over.hu.every((v, i) => v === vp.hu[i] - 24), over && over.message);
  const perIop = load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], perFrameIop: frames.map(() => [1, 0, 0, 0, 1, 0]) })]);
  ok('orientation given per frame, not shared, is found', same(perIop), perIop && perIop.message);
  const tilted = load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], perFrameIop: frames.map((_, f) => f === 5 ? [0.9, 0.43589, 0, -0.43589, 0.9, 0] : [1, 0, 0, 0, 1, 0]) })]);
  ok('one frame tilted differently from the rest is refused', tilted instanceof V.ScanError && /tilted/.test(tilted.message), tilted && tilted.message);

  const bad = load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], lossless: true, corrupt: 17 })]);
  ok('a damaged compressed frame is refused, saying so, not drawn as noise',
    bad instanceof V.ScanError && /could not be decompressed/.test(bad.message), bad && bad.message);

  const gap = load([dicomMulti({ rows: NY, cols: NX, frames: frames.filter((_, i) => i !== 11), ps: [PX, PX], lossless: true })]);
  ok('a multi-frame scan with a missing frame is refused as uneven, not stretched', gap instanceof V.ScanError && /uneven/.test(gap.message), gap && gap.message);

  const noDecoder = (() => { try { return V.loadSeries([jpeg], V.dicomParser); } catch (e) { return e; } })();
  ok('without the decoder, a JPEG file is set aside as compressed, not misread', noDecoder instanceof V.ScanError && /compressed in a format/.test(noDecoder.message), noDecoder && noDecoder.message);

  // Single-frame lossless JPEG files, one per slice (another common export).
  const perSlice = frames.filter((fr) => fr.ipp[2] < O[2] + 8 * PZ - 1e-6)
    .map((fr) => dicomMulti({ rows: NY, cols: NX, frames: [fr], ps: [PX, PX], lossless: true }));
  const vs = load(perSlice);
  ok('lossless JPEG exported one file per slice also loads', vs && vs.nz === 8, vs && vs.message);

  /* ---- the review of 20 September, evening ---- */

  // A sheared stack was refused when the frames arrived bottom-up and loaded
  // when the same bytes arrived top-down: the check compared the spatially
  // last slice against whichever one came first in the file.
  const shear = (order) => order.map((k) => dicomSlice({ rows: 4, cols: 4, ipp: [k * 1.0, 0, k * 0.5], iop: [1, 0, 0, 0, 1, 0],
    ps: [0.5, 0.5], raw: new Int16Array(16).fill(1024), slope: 1, intercept: -1024, instance: k + 1 }));
  for (const [label, order] of [['bottom-up', [0, 1, 2, 3]], ['top-down', [3, 2, 1, 0]], ['shuffled', [2, 0, 3, 1]]]) {
    const r = load(shear(order));
    ok(`a sheared series is refused whichever order the files arrive in (${label})`,
      r instanceof V.ScanError && /offset sideways/.test(r.message), r && (r.message || 'loaded'));
  }
  const shearFrames = (order) => dicomMulti({ rows: 4, cols: 4, ps: [0.5, 0.5],
    frames: order.map((k) => ({ ipp: [k * 1.0, 0, k * 0.5], raw: new Uint16Array(16).fill(1000) })) });
  for (const [label, order] of [['bottom-up', [0, 1, 2, 3]], ['top-down', [3, 2, 1, 0]]]) {
    const r = load([shearFrames(order)]);
    ok(`and in a multi-frame file whichever order the frames are written in (${label})`,
      r instanceof V.ScanError && /offset sideways/.test(r.message), r && (r.message || 'loaded'));
  }

  // A per-frame tag that is present but blank used to hide the shared value,
  // shifting every voxel by 1000 HU with no warning.
  const flat = [0, 1, 2].map((k) => ({ ipp: [0, 0, k * 0.5], raw: new Uint16Array(16).fill(1000) }));
  const hu = (opts) => { const v = load([dicomMulti({ rows: 4, cols: 4, frames: flat, ps: [0.5, 0.5], sharedRescaleToo: true, ...opts })]); return v && v.hu ? v.hu[0] : v; };
  ok('a blank per-frame rescale falls through to the shared one, not to 1 and 0',
    hu({ perFrameRescale: flat.map(() => ['  ', '  ']) }) === 0, hu({ perFrameRescale: flat.map(() => ['  ', '  ']) }));
  ok('a real per-frame rescale still wins over the shared one',
    hu({ perFrameRescale: flat.map(() => [1, -900]) }) === 100, hu({ perFrameRescale: flat.map(() => [1, -900]) }));
  ok('a blank per-frame position is refused, not read as the top-level one',
    load([dicomMulti({ rows: 4, cols: 4, frames: flat.map((f) => ({ ...f, ipp: ['  ', '  ', '  '] })), ps: [0.5, 0.5] })]) instanceof V.ScanError);

  // Two decimal places of tilt between slices is 3.6 mm out at the edge of a
  // 160 mm field, and used to be accepted.
  const flatSeries = (n, iop) => [...Array(n).keys()].map((k) => dicomSlice({ rows: 4, cols: 4, ipp: [0, 0, k * 0.5], iop,
    ps: [0.5, 0.5], raw: new Int16Array(16).fill(1024), slope: 1, intercept: -1024, instance: k + 1 }));
  ok('slices written to three decimals still load (no false refusal)', load(flatSeries(3, [0.999, 0.017, 0, -0.017, 0.999, 0])).nz === 3);
  const mixed = [dicomSlice({ rows: 4, cols: 4, ipp: [0, 0, 0], iop: [1, 0, 0, 0, 1, 0], ps: [0.5, 0.5], raw: new Int16Array(16).fill(1024), slope: 1, intercept: -1024, instance: 1 }),
    dicomSlice({ rows: 4, cols: 4, ipp: [0, 0, 0.5], iop: [0.9997, 0.0262, 0, -0.0262, 0.9997, 0], ps: [0.5, 0.5], raw: new Int16Array(16).fill(1024), slope: 1, intercept: -1024, instance: 2 }),
    dicomSlice({ rows: 4, cols: 4, ipp: [0, 0, 1], iop: [1, 0, 0, 0, 1, 0], ps: [0.5, 0.5], raw: new Int16Array(16).fill(1024), slope: 1, intercept: -1024, instance: 3 })];
  const t15 = load(mixed);
  ok('but one slice tilted by 1.5 degrees against the others is refused',
    t15 instanceof V.ScanError && /tilted/.test(t15.message), t15 && (t15.message || 'loaded'));

  // Padding after the end marker made dicom-parser miss the frame boundary.
  const padded = load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], lossless: true, splitFragments: true, padAfterEnd: 4 })]);
  ok('split fragments with padding after the end marker still load (not "damaged")', same(padded), padded && padded.message);

  // Some writers leave a trailer after the end marker. The fill bits have to go
  // before the real marker, found by reading forward from the scan header:
  // searching backwards put them after the trailer, where they do nothing and
  // the decoder loses the last pixel of the slice again.
  const trailed = load([dicomMulti({ rows: NY, cols: NX, frames, ps: [PX, PX], lossless: true, trailer: [0xff, 0xd9, 0, 0] })]);
  ok('a JPEG with a trailer after the end marker still decodes every pixel', same(trailed), trailed && trailed.message);

  // Values that cannot be used as a scan
  const zeroSlope = load([dicomMulti({ rows: 4, cols: 4, frames: flat, ps: [0.5, 0.5], perFrameRescale: flat.map(() => [0, 0]) })]);
  ok('a rescale slope of zero is refused, not drawn as one flat grey',
    zeroSlope instanceof V.ScanError && /not usable/.test(zeroSlope.message), zeroSlope && (zeroSlope.message || 'loaded'));
  for (const bad of ['abc', '0', '-2']) {
    const r = load([dicomMulti({ rows: 4, cols: 4, frames: flat, ps: [0.5, 0.5], framesTag: bad })]);
    ok(`a frame count of "${bad}" is refused, not read as a single frame`,
      r instanceof V.ScanError && /frame count/.test(r.message), r && (r.message || 'loaded'));
  }

  // The reason a file was set aside has to be the real one.
  const big = dicomSlice({ rows: 2, cols: 2, ipp: [0, 0, 0], iop: [1, 0, 0, 0, 1, 0], ps: [1, 1],
    raw: new Int16Array(4), slope: 1, intercept: 0, instance: 1, ts: '1.2.840.10008.1.2.2' });
  const be = load([big]);
  ok('a big-endian file is named as such, not called "not DICOM"',
    be instanceof V.ScanError && /big-endian/.test(be.message), be && (be.message || 'loaded'));

  // Which series wins must not depend on the order the files arrived in.
  const seriesPair = (uid, fill, n) => [...Array(n).keys()].map((k) => dicomSlice({ rows: 4, cols: 4, ipp: [0, 0, k * 0.5],
    iop: [1, 0, 0, 0, 1, 0], ps: [0.5, 0.5], raw: new Int16Array(16).fill(fill), slope: 1, intercept: 0, instance: k + 1,
    extra: {}, seriesUid: uid }));
  const A2 = seriesPair('1.2.3.aaa', 1000, 3), B2 = seriesPair('1.2.3.bbb', 2000, 3);
  const pick = (list) => { const v = load(list); return v && v.hu ? v.hu[0] : String(v); };
  ok('two series of the same size: the same one is loaded whichever order they arrive in',
    pick([...A2, ...B2]) === pick([...B2, ...A2]), pick([...A2, ...B2]) + ' vs ' + pick([...B2, ...A2]));

  const signedScan = load([dicomMulti({ rows: 4, cols: 4, lossless: true, signed: true, intercept: 0,
    frames: [0, 1, 2].map((k) => ({ ipp: [0, 0, k * 0.5], raw: new Int16Array(16).fill(-700) })), ps: [0.5, 0.5] })]);
  ok('signed pixel values survive lossless JPEG (-700 stays -700)', signedScan && signedScan.hu && signedScan.hu.every((v) => v === -700), signedScan && (signedScan.message || signedScan.hu[0]));
}

/* ------------------------------------------------------------------ */
section('Review of 25 September: checks not made, stored bits, orientation, damaged files');
{
  const { L } = boot();
  const r = L.evaluate({ tooth: 36, md: '7.5', bl: '7.5', dia: '4', len: '10', timing: 'healed' });
  ok('at a nerve site, an implant with no bone height is not rated Straightforward', r.rating !== 'Straightforward' && /Incomplete/.test(r.rating), `${r.rating} (score ${r.score})`);
  ok('and the unmade apex-to-canal check is listed as not checked', r.unknown.some((u) => /^Not checked: Apex to the inferior alveolar canal \(needs available bone height/.test(u)), r.unknown.slice(-2).join(' | '));
  const t = L.planText(r);
  ok('the copied plan carries both the incomplete rating and the unmade check',
    /Complexity: Incomplete: nerve clearance not checked/.test(t) && /Not checked: Apex to the inferior alveolar canal/.test(t), t.split('\n').filter((x) => /Complexity|Not recorded/.test(x)).join(' | '));
  const d = L.evaluate({ tooth: 36, dia: '4' });
  ok('a diameter alone lists every check it could not make, with what each needed',
    ['Clearance to each adjacent tooth (needs space between the adjacent teeth)', 'Bone left buccally and lingually (needs bone width)',
      'Apex to the inferior alveolar canal (needs implant length and available bone height']
      .every((x) => d.unknown.some((u) => u.startsWith('Not checked: ' + x))), d.unknown.filter((u) => /Not checked/.test(u)).join(' | '));
  const inv = L.evaluate({ tooth: 36, ht: '65', len: '10' });
  ok('an invalid height is named as the reason the nerve check was not made', inv.rating !== 'Straightforward' &&
    inv.unknown.some((u) => /Not checked: Apex.*\(the value entered is not valid\)/.test(u)), inv.unknown.slice(-1)[0]);
  const up = L.evaluate({ tooth: 26, dia: '4', len: '10' });
  ok('away from a nerve the rating stands, but the unmade check is still listed',
    up.rating === 'Straightforward' && up.unknown.some((u) => /^Not checked: Implant length within the bone below the sinus floor/.test(u)), up.rating);
  ok('a complete nerve check is still rated normally, with nothing listed as not checked',
    L.evaluate({ tooth: 36, ht: '12', len: '10' }).rating === 'Straightforward' &&
    !L.evaluate({ tooth: 36, ht: '12', len: '10' }).unknown.some((u) => /Not checked: Apex/.test(u)));
  ok('with no implant proposed, nothing is listed as not checked', !L.evaluate({ tooth: 36, md: '7' }).unknown.some((u) => /Not checked/.test(u)));
  const adv = L.evaluate({ tooth: 36, timing: 'present', placement: '1', smoking: 'heavy', dia: '4', len: '10' });
  ok('a higher band is not lowered by an unmade check, and the check is still listed', adv.rating === 'Advanced' && adv.unknown.some((u) => /Not checked: Apex/.test(u)), adv.rating);
}
{
  const { win, doc } = boot();
  const root = () => doc.getElementById('root').textContent;
  const setTooth = (t) => { const sel = $(doc, '#tooth'); sel.value = t; sel.dispatchEvent(new win.Event('change', { bubbles: true })); };
  const type = (id, v) => { const el = $(doc, '#in-' + id); el.value = v; el.dispatchEvent(new win.Event('input', { bubbles: true })); };
  click($(doc, '[data-act="begin"]'));
  setTooth('36');
  click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]')); click($(doc, '[data-act="next"]'));
  type('dia', '4'); type('len', '10');
  click($(doc, '[data-act="next"]'));
  ok('on the plan page, the rating shows as incomplete and the check as not made',
    /Incomplete: nerve clearance not checked/.test(root()) && /Not checked: Apex to the inferior alveolar canal/.test(root()) && !/Straightforward/.test(root().split('Complexity score so far')[0]), root().slice(0, 300));
}
{
  const V = await import('data:text/javascript;base64,' + Buffer.from(viewerSrc).toString('base64'));
  const load = (list, names) => { try { return V.loadSeries(list, V.dicomParser, V.Lossless, names); } catch (e) { return e; } };
  const three = (raw) => [0, 1, 2].map((k) => ({ ipp: [0, 0, k * 0.5], raw }));
  const first = (v) => (v && v.hu ? v.hu[0] : v && v.message);

  // BitsStored 12, signed: -700 is 0xD44 in 12 bits, which reads as 3396 if the sign is taken from bit 15.
  const s12j = load([dicomMulti({ rows: 4, cols: 4, lossless: true, signed: true, stored: 12, intercept: 0, frames: three(new Int16Array(16).fill(-700)), ps: [0.5, 0.5] })]);
  ok('12-bit signed lossless JPEG: -700 stays -700', s12j && s12j.hu && s12j.hu.every((v) => v === -700), first(s12j));
  const s12u = load([dicomMulti({ rows: 4, cols: 4, signed: true, stored: 12, intercept: 0, frames: three(new Int16Array(16).fill(-700 & 0xfff)), ps: [0.5, 0.5] })]);
  ok('12-bit signed, uncompressed, not sign-extended: -700 stays -700', s12u && s12u.hu && s12u.hu.every((v) => v === -700), first(s12u));
  const s12x = load([dicomMulti({ rows: 4, cols: 4, signed: true, stored: 12, intercept: 0, frames: three(new Int16Array(16).fill(-700)), ps: [0.5, 0.5] })]);
  ok('12-bit signed, uncompressed, already sign-extended: -700 stays -700', s12x && s12x.hu && s12x.hu.every((v) => v === -700), first(s12x));
  const u12 = load([dicomMulti({ rows: 4, cols: 4, stored: 12, intercept: -1000, frames: three(new Uint16Array(16).fill(0xf000 | 1500)), ps: [0.5, 0.5] })]);
  ok('12-bit unsigned: bits above the stored ones are ignored (1500 - 1000 = 500)', u12 && u12.hu && u12.hu.every((v) => v === 500), first(u12));

  // Values that do not fit in 16 bits are cut, and the load says so.
  const big = load([dicomMulti({ rows: 4, cols: 4, intercept: 0, frames: three(Uint16Array.from({ length: 16 }, (_, i) => (i < 8 ? 30000 : 50000))), ps: [0.5, 0.5] })]);
  ok('unsigned values above 32767 are reported when they are cut to fit',
    big && big.hu && big.hu[15] === 32767 && big.warnings.some((w) => /24 voxel values were outside the range/.test(w)), big && (big.message || JSON.stringify(big.warnings)));
  const fits = load([dicomMulti({ rows: 4, cols: 4, intercept: -10000, frames: three(new Uint16Array(16).fill(40000)), ps: [0.5, 0.5] })]);
  ok('and nothing is reported when every value fits after rescale (40000 - 10000)', fits && fits.hu && fits.hu[0] === 30000 && fits.warnings.length === 0, fits && (fits.message || JSON.stringify(fits.warnings)));

  // Up on a cross-section is the patient's up, however the slices were stacked.
  const stack = (iop, pos, n = 6) => [...Array(n).keys()].map((k) => dicomSlice({ rows: 4, cols: 4, ipp: pos(k), iop, ps: [0.5, 0.5],
    raw: new Int16Array(16).fill(1024 + 100 * k), slope: 1, intercept: -1024, instance: k + 1 }));
  const flipped = load(stack([1, 0, 0, 0, -1, 0], (k) => [0, 0, k * 0.5]));
  let cs = null; try { cs = V.crossSection(flipped, [0.75, -0.75, 1.25], [1, 0, 0], 1, 2, 0.5); } catch (e) { cs = e; }
  ok('with the stack normal pointing down (IOP 1,0,0,0,-1,0), the section is not upside down',
    cs && cs.v && cs.v[2] > 0.99 && cs.data[0] > cs.data[cs.data.length - 1], cs && (cs.message || JSON.stringify(cs.v)));
  const sag = load(stack([0, 1, 0, 0, 0, -1], (k) => [k * 0.5, 0, 0]));
  let sc = null; try { V.crossSection(sag, [1.25, 0.75, -0.75], [0, 1, 0], 1, 1, 0.5); sc = 'drew'; } catch (e) { sc = e; }
  ok('a sagittal stack is refused for cross-sections, not drawn sideways', sc instanceof V.ScanError && /not axial/.test(sc.message), sc && (sc.message || sc));
  const cor = load(stack([1, 0, 0, 0, 0, -1], (k) => [0, k * 0.5, 0]));
  let cc = null; try { V.crossSection(cor, [0.75, 1.25, -0.75], [1, 0, 0], 1, 1, 0.5); cc = 'drew'; } catch (e) { cc = e; }
  ok('and so is a coronal one', cc instanceof V.ScanError && /not axial/.test(cc.message), cc && (cc.message || cc));

  // A file cut short is named, not set aside as "not part of the scan".
  const five = stack([1, 0, 0, 0, 1, 0], (k) => [0, 0, k * 0.5], 5);
  for (const cut of [2, 40, 300]) {
    const r = load([...five.slice(0, 4), five[4].slice(0, five[4].length - cut)]);
    ok(`a DICOM file cut short by ${cut} bytes is refused and named (not loaded one slice short)`,
      r instanceof V.ScanError && /File 5 of 5 is incomplete or damaged/.test(r.message), r && (r.message || 'loaded, nz ' + r.nz));
  }
  const named = load([five[0].slice(0, 300), ...five.slice(1)], ['a.dcm', 'b.dcm', 'c.dcm', 'd.dcm', 'e.dcm']);
  ok('with file names given, the damaged file is named by its name', named instanceof V.ScanError && /"a\.dcm" is incomplete or damaged/.test(named.message), named && (named.message || 'loaded'));
  ok('a file that is not DICOM at all is still just set aside',
    (() => { const r = load([...five, new TextEncoder().encode('readme')]); return r && r.nz === 5 && r.warnings.some((w) => /set aside/.test(w)); })());

  // A header claiming a volume too big to hold is refused with a reason.
  const huge = load([dicomMulti({ rows: 4, cols: 4, lossless: true, claim: { rows: 65535, cols: 65535 }, frames: three(new Uint16Array(16).fill(1000)), ps: [0.5, 0.5] })]);
  ok('a volume over the size limit is refused with a plain reason, not a crash', huge instanceof V.ScanError && /too large for the viewer/.test(huge.message), huge && (huge.message || 'loaded'));
}

section('Planning views on a curved arch: arch, panoramic, sections, canal trace');
{
  const V = await import('data:text/javascript;base64,' + Buffer.from(viewerSrc).toString('base64'));
  const vol = V.loadSeries(curvedPhantom(), V.dicomParser);
  const F = V.scanFrame(vol);
  const { R, C, canalLingual } = CURVED;
  const sampleLine = (a, b, thr) => {   // where the grey value crosses thr, along a straight line, in mm from a
    const L = V.distanceMm(a, b), n = Math.round(L / 0.01), out = [];
    let prev = V.sampleMm(vol, a) >= thr;
    for (let i = 1; i <= n; i++) {
      const t = i / n, v = V.sampleMm(vol, a.map((x, k) => x + (b[k] - x) * t)) >= thr;
      if (v !== prev) out.push(t * L);
      prev = v;
    }
    return out;
  };
  const near = (a, b, tol) => V.distanceMm(a, b) <= tol;

  ok("the frame puts the patient's left on the right of the screen, anterior at the top", F.u[0] > 0.99 && F.v[1] < -0.99 && F.up[2] > 0.99);

  const ax = V.axialSlice(vol, F, 20, 700);
  const front = V.mmToImage(ax, onArch(0, 20)), right = V.mmToImage(ax, onArch(-70, 20));
  ok("on the axial view the front of the arch is at the top, and the patient's right on the left",
    front.j < ax.h * 0.25 && right.i < ax.w * 0.25 && Math.abs(front.off) < 1e-9, JSON.stringify({ front, right, w: ax.w, h: ax.h }));
  ok('the axial view shows bone on the ridge and air inside the arch',
    ax.data[Math.round(front.i) + ax.w * Math.round(front.j)] > 1000 && V.sampleMm(vol, [0, 5, 20]) < -900);
  ok('a pixel on the axial view converts back to the same millimetres', near(V.imageToMm(ax, front.i, front.j), onArch(0, 20), 1e-9));

  // The clinician clicks five points along the ridge on the slice at z 20, starting at the patient's left.
  const clicks = [70, 35, 0, -35, -70].map((d) => onArch(d, 20));
  const arch = V.archCurve(F, clicks, 0.2);
  const trueLen = R * 140 * Math.PI / 180;
  const radius = (p2) => Math.hypot(p2[0] - C[0], -p2[1] - C[1]);   // (a, b) = (x, -y)
  ok("the arch runs from the patient's right, whichever end the clicks started from", V.archAt(arch, 0).p[0] < -15);
  ok('the arch passes through every clicked point (within 0.05 mm)', clicks.every((c) => Math.abs(V.archParam(arch, c).depth) < 0.05));
  ok('between the clicks it stays on the ridge centre (within 0.2 mm), from only five clicks round 140°', arch.pts.every((p) => Math.abs(radius(p) - R) < 0.2),
    Math.max(...arch.pts.map((p) => Math.abs(radius(p) - R))).toFixed(3));
  const tanErr = (i) => { const p = arch.pts[i], r = radius(p), rad = [(p[0] - C[0]) / r, (p[1] + C[1]) / r];
    return Math.asin(Math.min(1, Math.abs(arch.tan[i][0] * rad[0] + arch.tan[i][1] * rad[1]))) * 180 / Math.PI; };
  const worstTan = Math.max(...arch.pts.map((_, i) => tanErr(i)));
  ok('and its direction is within 5° of the ridge everywhere, ends included (a 7 mm ridge then reads under 7.03)', worstTan < 5, worstTan.toFixed(2) + '°');
  ok('its length is right (within 1%)', Math.abs(arch.length - trueLen) / trueLen < 0.01, arch.length.toFixed(2) + ' vs ' + trueLen.toFixed(2));
  // A point added later between two others goes between them, not on the end.
  let pts = [onArch(-70, 20), onArch(70, 20)];
  pts = V.archInsert(F, pts, onArch(0, 20));
  pts = V.archInsert(F, pts, onArch(-35, 20));
  pts = V.archInsert(F, pts, onArch(35, 20));
  pts = V.archInsert(F, pts, onArch(78, 20));
  pts = V.archInsert(F, pts, onArch(-78, 20));
  const degOf = (p) => Math.round(Math.atan2(p[0] - C[0], -(p[1] - C[1])) * 180 / Math.PI);
  ok('a point clicked later goes where it belongs on the arch: between two others, or beyond an end',
    pts.map(degOf).join() === '-78,-70,-35,0,35,70,78', pts.map(degOf).join());
  const back = V.archCurve(F, clicks.slice().reverse(), 0.2);
  ok('clicking the same points in the other order gives the same arch', near([...V.archAt(back, 17).p, 0], [...V.archAt(arch, 17).p, 0], 1e-6));
  const side = V.buccalSide(arch);
  const at = V.archAt(arch, arch.length * 0.3), bdir = [-at.t[1] * side.sign, at.t[0] * side.sign];
  ok('buccal is found on the outside of the arch, and the finding is sure', side.sure &&
    radius([at.p[0] + bdir[0], at.p[1] + bdir[1]]) > R + 0.9, JSON.stringify(side));

  const sAt = (deg) => V.archParam(arch, onArch(deg, 20)).s;
  for (const deg of [-55, 0, 50]) {
    const sec = V.sectionAt(vol, arch, sAt(deg), 17.5, 24, 34, 0.1, side.sign);
    const canal = V.mmToImage(sec, onArch(deg, 15, R - canalLingual));
    ok(`at ${deg}°: the section is square to the arch (the canal centre lies in its plane)`, Math.abs(canal.off) < 0.05, canal.off.toFixed(3));
    const row = (z) => sec.h / 2 - 0.5 - (z - 17.5) / sec.step;
    const a = V.imageToMm(sec, 0, row(25)), b = V.imageToMm(sec, sec.w - 1, row(25));
    const w = sampleLine(a, b, 100);
    ok(`at ${deg}°: ridge width across the section reads 7.0 mm (within 0.1)`, w.length === 2 && Math.abs(w[1] - w[0] - 7) < 0.1, JSON.stringify(w.map((x) => x.toFixed(3))));
    // the ridge's middle on the section, in pixels from its left edge
    const mid = w.length === 2 ? (w[0] + w[1]) / 2 / sec.step : NaN;
    ok(`at ${deg}°: buccal is on the left (the canal shows 1.0 mm right of the ridge's middle)`,
      Math.abs((canal.i - mid) * sec.step - canalLingual) < 0.1, ((canal.i - mid) * sec.step).toFixed(3));
    const top = V.imageToMm(sec, canal.i, row(34)), bottom = V.imageToMm(sec, canal.i, row(10));
    const crest = sampleLine(top, bottom, 100)[0], roof = sampleLine(top, bottom, 600)[1];
    ok(`at ${deg}°: crest to canal, straight down the section, reads 13.5 mm (within 0.1)`, Math.abs(roof - crest - 13.5) < 0.1, (roof - crest).toFixed(3));
    ok(`at ${deg}°: two points placed on the section 13.5 mm apart in the patient measure 13.5 mm`,
      Math.abs(V.distanceMm(V.imageToMm(sec, canal.i, row(30)), V.imageToMm(sec, canal.i, row(16.5))) - 13.5) < 1e-9);
  }
  // Zoom: the same plane, cut off-centre and finer.
  const s0 = V.sectionAt(vol, arch, sAt(0), 17.5, 24, 34, 0.1, side.sign);
  const shifted = V.sectionAt(vol, arch, sAt(0), 17.5, 24, 34, 0.1, side.sign, 3);
  ok('a section moved 3 mm across the arch is the same plane, its centre 3 mm lingual',
    Math.abs(V.mmToImage(s0, shifted.centre).off) < 1e-9 && Math.abs(V.mmToImage(s0, shifted.centre).i - (s0.w / 2 - 0.5) - 30) < 1e-6);
  {
    const pt = onArch(0, 25, R + 3.5);              // the buccal edge of the ridge, 5 mm below the crest
    const m = V.mmToImage(s0, pt), fx = (m.i + 0.5) / s0.w - 0.5, fy = 0.5 - (m.j + 0.5) / s0.h;
    const c = V.zoomAbout(fx * 24, fy * 34, fx, fy, 24 / 3, 34 / 3);
    const z3 = V.sectionAt(vol, arch, sAt(0), 17.5 + c.up, 8, 34 / 3, 0.1 / 3, side.sign, c.across);
    const m3 = V.mmToImage(z3, pt);
    ok('zooming 3× about a point keeps that point at the same place in the view',
      Math.abs((m3.i + 0.5) / z3.w - 0.5 - fx) < 1e-6 && Math.abs(0.5 - (m3.j + 0.5) / z3.h - fy) < 1e-6, JSON.stringify({ fx, fy, m3 }));
    const row = z3.h / 2 - 0.5 - (25 - 17.5 - c.up) / z3.step;
    const w3 = sampleLine(V.imageToMm(z3, 0, row), V.imageToMm(z3, z3.w - 1, row), 100);
    ok('and the zoomed section still shows the buccal edge where it is', w3.length >= 1 && near(V.imageToMm(z3, 0, row).map((x, k) => x + (V.imageToMm(z3, z3.w - 1, row)[k] - x) * w3[0] / V.distanceMm(V.imageToMm(z3, 0, row), V.imageToMm(z3, z3.w - 1, row))), pt, 0.1));
  }
  const sw = V.sectionAt(vol, arch, sAt(0), 17.5, 24, 34, 0.1, -side.sign);
  ok('swapping the sides puts buccal on the right', V.mmToImage(sw, onArch(0, 15, R - canalLingual)).i < sw.w / 2 - 0.5 - 9);

  ok('archOffsetMm undoes archParam: arc length (within 0.02 mm), height and distance across the arch all come back',
    [[10, 18, 2.5], [40, 25, -3], [arch.length - 5, 12, 0]].every(([s0, h0, d0]) => {
      const q = V.archParam(arch, V.archOffsetMm(arch, s0, h0, d0)); return Math.abs(q.s - s0) < 0.02 && Math.abs(q.h - h0) < 1e-9 && Math.abs(q.depth - d0) < 1e-3; }));
  {
    // Grey presets on a scan-like mix: air, soft tissue, bone and a little enamel, with noise.
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const gauss = (m, sd) => m + sd * Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
    const mix = [[0.60, -1000, 40], [0.28, 40, 70], [0.11, 1100, 220], [0.01, 2600, 150]];
    const hu = new Int16Array(400000);
    for (let i = 0; i < hu.length; i++) { const r = rnd(); let acc = 0; const t = mix.find(([p]) => (acc += p) >= r) || mix[3]; hu[i] = Math.round(gauss(t[1], t[2])); }
    const P = V.greyPresets({ hu }), at = (w, x) => (x - w.lo) / (w.hi - w.lo);
    ok('"Soft tissue": air black, soft tissue mid-grey, bone white', at(P.soft, -1000) < 0 && at(P.soft, 40) > 0.25 && at(P.soft, 40) < 0.65 && at(P.soft, 1100) > 1,
      JSON.stringify(P.soft));
    ok('"Bone": soft tissue black, bone spread over the greys, enamel bright', at(P.bone, 40) < 0 && at(P.bone, 1100) > 0.15 && at(P.bone, 1100) < 0.7 && at(P.bone, 2600) > 0.85,
      JSON.stringify(P.bone));
    // The same scan with every value shifted, as another machine's export might be: the presets shift with it.
    const shifted = V.greyPresets({ hu: hu.map((x) => x + 1024) });
    ok('the presets come from the scan\'s own values, so a scan offset by 1024 gets presets offset by 1024 (within 20)',
      ['soft', 'bone'].every((k) => Math.abs(shifted[k].lo - P[k].lo - 1024) < 20 && Math.abs(shifted[k].hi - P[k].hi - 1024) < 20));
    const flat = V.greyPresets({ hu: new Int16Array(1000).fill(5) });
    ok('a scan of one value gives a usable window, not a division by zero', flat.soft.hi > flat.soft.lo && flat.bone.hi > flat.bone.lo);
  }
  const pano = V.panoramic(vol, arch, 17.5, 36, 0);
  const iFront = V.panoFromMm(pano, onArch(0, 20)).i, prow = (z) => pano.h / 2 - 0.5 - (z - 17.5) / pano.step;
  ok('the panoramic is one column per arch sample, with square pixels', pano.w === arch.pts.length && pano.step === arch.step);
  ok('a point clicked on the panoramic lies on the arch line', [0, 40, 120, pano.w - 1].every((i) => {
    const q = V.archParam(arch, V.panoToMm(pano, i, 30)); return Math.abs(q.depth) < 1e-6; }));
  ok('panoramic pixels and millimetres convert both ways', [[5, 7], [100.3, 60.6], [200, 150]].every(([i, j]) => {
    const m = V.panoFromMm(pano, V.panoToMm(pano, i, j)); return Math.abs(m.i - i) < 1e-6 && Math.abs(m.j - j) < 1e-6; }));
  ok('two points straight down the panoramic, 13.5 mm apart in the patient, measure 13.5 mm',
    Math.abs(V.distanceMm(V.panoToMm(pano, iFront, prow(30)), V.panoToMm(pano, iFront, prow(16.5))) - 13.5) < 1e-9);
  ok('the panoramic shows bone below the crest and air above it',
    pano.data[Math.round(iFront) + pano.w * Math.round(prow(28))] > 1000 && pano.data[Math.round(iFront) + pano.w * Math.round(prow(32))] < -900);
  const slab = V.panoramic(vol, arch, 17.5, 36, 10);
  const sv = slab.data[Math.round(iFront) + slab.w * Math.round(prow(25))];
  ok('a 10 mm slab averages across the 7 mm ridge, as a panoramic radiograph does', sv > 400 && sv < 700, sv.toFixed(0));
  const secF = V.sectionAt(vol, arch, Math.round(iFront) * pano.step, 17.5, 24, 34, 0.1, side.sign);
  ok('the section at a panoramic column passes through that column, at the same heights',
    near(V.imageToMm(secF, secF.w / 2 - 0.5, secF.h / 2 - 0.5 - (25 - 17.5) / secF.step), V.panoToMm(pano, Math.round(iFront), prow(25)), 1e-6));

  // Canal trace: the clinician clicks the canal centre on five sections.
  // Clicked out of order, as a clinician might: the path sorts them along the arch.
  const clicked = [0, 60, -30, 30, -60].map((d) => {
    const sec = V.sectionAt(vol, arch, sAt(d), 17.5, 24, 34, 0.1, side.sign), m = V.mmToImage(sec, onArch(d, 15, R - canalLingual));
    return V.imageToMm(sec, m.i, m.j);
  });
  const trace = V.canalPath(arch, clicked);
  ok('the drawn canal passes through every point placed, in order along the arch',
    clicked.every((c) => trace.some((p) => V.distanceMm(p, c) < 1e-9)) &&
    trace.every((p, k) => k === 0 || V.archParam(arch, p).s >= V.archParam(arch, trace[k - 1]).s - 1e-6));
  ok('and has no gap wider than 0.5 mm', trace.every((p, k) => k === 0 || V.distanceMm(p, trace[k - 1]) < 0.5));
  for (const deg of [-45, 15, 52]) {
    const sec = V.sectionAt(vol, arch, sAt(deg), 17.5, 24, 34, 0.1, side.sign), x = V.canalCrossing(trace, sec);
    ok(`the traced canal is shown where the canal is on a section between the clicks (${deg}°, within 0.2 mm)`,
      x && near(x.p, onArch(deg, 15, R - canalLingual), 0.2), x ? V.distanceMm(x.p, onArch(deg, 15, R - canalLingual)).toFixed(3) : 'none');
  }
  const high = V.sectionAt(vol, arch, sAt(15), 40, 24, 10, 0.1, side.sign);
  ok('a crossing above or below the section\'s window is not drawn on it', V.canalCrossing(trace, high) === null);
  const beyond = V.sectionAt(vol, arch, sAt(75), 17.5, 24, 34, 0.1, side.sign);
  ok('and is not shown on a section beyond the traced length', V.canalCrossing(trace, beyond) === null);
  ok('a traced point projects onto the panoramic at its height, and lingual of the arch line', (() => {
    const m = V.panoFromMm(pano, clicked[0]); return Math.abs(m.j - prow(15)) < 0.01 && Math.abs(Math.abs(m.depth) - canalLingual) < 0.05; })());

  // The planned implant: 4.0 x 10 mm, platform on the crest at the front of the arch.
  {
    const imp = { platform: onArch(0, 30), axis: [0, 0, -1], diameter: 4, length: 10 };
    const bbox = (poly, img) => {
      const mmPts = poly.map(([i, j]) => V.imageToMm(img, i, j)), cols = poly.map(([i]) => i);
      return { w: (Math.max(...cols) - Math.min(...cols)) * img.step, top: Math.max(...mmPts.map((p) => p[2])), bottom: Math.min(...mmPts.map((p) => p[2])) };
    };
    const sec = V.sectionAt(vol, arch, sAt(0), 17.5, 24, 34, 0.1, side.sign);
    const o = V.implantOnImage(imp, sec), b = bbox(o, sec);
    ok('on its own section the implant is drawn 4.0 mm wide and 10 mm long, from the platform down', o &&
      Math.abs(b.w - 4) < 0.01 && Math.abs(b.top - 30) < 1e-6 && Math.abs(b.bottom - 20) < 1e-6, JSON.stringify(b));
    const env = bbox(V.implantOnImage(imp, sec, { side: 1.5, apex: 2 }), sec);
    ok('its clearance envelope is 1.5 mm wider each side and 2 mm longer at the apex', Math.abs(env.w - 7) < 0.01 && Math.abs(env.bottom - 18) < 1e-6, JSON.stringify(env));
    const off = V.sectionAt(vol, arch, sAt(0) + 1.5, 17.5, 24, 34, 0.1, side.sign);
    const bo = bbox(V.implantOnImage(imp, off), off);
    ok('on a section 1.5 mm along the arch it is drawn as the narrower slice the plane cuts (2.65 mm)', Math.abs(bo.w - 2 * Math.sqrt(4 - 1.5 * 1.5)) < 0.05, bo.w.toFixed(3));
    ok('and on a section 2.5 mm away, where the plane misses it, not at all',
      V.implantOnImage(imp, V.sectionAt(vol, arch, sAt(0) + 2.5, 17.5, 24, 34, 0.1, side.sign)) === null);
    // Tilted 10 degrees lingually, in the plane of its section.
    const lingual = sec.u, tilt = 10 * Math.PI / 180;
    const timp = { ...imp, axis: [lingual[0] * Math.sin(tilt), lingual[1] * Math.sin(tilt), -Math.cos(tilt)] };
    const tpoly = V.implantOnImage(timp, sec), apexMm = V.imageToMm(sec, ...tpoly[Math.floor(tpoly.length / 2) - 1]);
    const apexTrue = timp.platform.map((x, k) => x + timp.axis[k] * 10);
    ok('tilted 10° lingually, its apex is drawn 1.7 mm lingual and its angle reads 10°',
      Math.abs(V.implantTilt(timp, F.up) - 10) < 1e-9 &&
      Math.abs(V.mmToImage(sec, apexTrue).i - V.mmToImage(sec, imp.platform).i - 10 * Math.sin(tilt) / 0.1) < 1e-6 &&
      Math.abs(V.distanceMm(apexMm, apexTrue) - 2) < 0.05);
    const pp = V.implantOnPano(imp, pano), cols = pp.map((x) => x[0]), rows = pp.map((x) => x[1]);
    ok('on the panoramic it spans 4.0 mm along the arch and 10 mm down from the crest',
      Math.abs((Math.max(...cols) - Math.min(...cols)) * pano.step - 4) < 0.01 &&
      Math.abs((Math.max(...rows) - Math.min(...rows)) * pano.step - 10) < 0.01 && Math.abs(Math.min(...rows) - prow(30)) < 1e-6);
    const axl = V.axialSlice(vol, F, 25, 700), c = V.implantOnAxial(imp, axl, 25, F.up), want = V.mmToImage(axl, onArch(0, 25));
    ok('on an axial slice through it, a circle of its radius where it is', c && Math.abs(c.i - want.i) < 1e-6 && Math.abs(c.j - want.j) < 1e-6 &&
      Math.abs(c.rx * axl.step - 2) < 1e-9 && Math.abs(c.ry * axl.step - 2) < 1e-9);
    const ct = V.implantOnAxial(timp, axl, 25, F.up);
    ok('tilted, an ellipse stretched by 1/cos 10°', ct && Math.abs(ct.rx / ct.ry - 1 / Math.cos(tilt)) < 1e-9);
    ok('and nothing on a slice above the platform or below the apex',
      V.implantOnAxial(imp, axl, 31, F.up) === null && V.implantOnAxial(imp, axl, 19, F.up) === null);
  }

  const short = V.archCurve(F, [onArch(-10, 20), onArch(10, 20)], 0.2), ss = V.buccalSide(short);
  ok('on a short straight arch the buccal side is a guess, flagged as one, and the guess is anterior', !ss.sure &&
    V.mmToImage(V.sectionAt(vol, short, short.length / 2, 17.5, 24, 34, 0.1, ss.sign), onArch(0, 15, R - canalLingual)).i > 120 - 0.5);
  const refusedArch = (pts) => { try { V.archCurve(F, pts, 0.2); return 'drew'; } catch (e) { return e instanceof V.ScanError ? e.message : 'crashed: ' + e.message; } };
  ok('an arch from one point is refused, saying what to do', /at least two points/.test(refusedArch([onArch(0, 20)])));
  ok('and so is one from two clicks on the same spot', /at least two points/.test(refusedArch([onArch(0, 20), onArch(0, 20)])));
  let nf = 'drew'; try { V.scanFrame({ ...vol, zDir: [1, 0, 0], xDir: [0, 1, 0], yDir: [0, 0, -1] }); } catch (e) { nf = e instanceof V.ScanError ? e.message : 'crashed'; }
  ok('a scan whose slices are not axial is refused for the planning views', /not axial/.test(nf), nf);
  const win = V.autoWindow(vol);
  ok('the starting grey window spans air to bone', win.level - win.width / 2 <= -900 && win.level + win.width / 2 >= 1100, JSON.stringify(win));
  const ramp = new Int16Array(30001).map((_, k) => -1000 + Math.floor(k / 10));
  const rw = V.autoWindow({ hu: ramp });
  ok('and runs from the 1st to the 99.5th centile of the scan\'s values', Math.abs(rw.level - rw.width / 2 - (-970)) <= 5 && Math.abs(rw.level + rw.width / 2 - 1985) <= 5, JSON.stringify(rw));
}

/* ------------------------------------------------------------------ */
section('Placement after extraction');
{
  const { L } = boot();
  const ev = (a) => L.evaluate(a);
  ok('a tooth still present scores nothing of itself', ev({ tooth: 36, timing: 'present' }).score === 0);
  ok('immediate placement scores 2, as the healing question did; early placement 1; late none',
    ev({ tooth: 36, timing: 'present', placement: '1' }).score === 2 && ev({ tooth: 36, timing: 'present', placement: '2' }).score === 1 &&
    ev({ tooth: 36, timing: 'present', placement: '3' }).score === 1 && ev({ tooth: 36, timing: 'present', placement: '4' }).score === 0);
  ok('and it is surgical', L.GROUP.placement === 'surgical' && ev({ tooth: 36, timing: 'present', placement: '1' }).prosthetic.score === 0);
  ok('asked only while the tooth is there; unanswered, it is listed as not recorded',
    ev({ tooth: 36, timing: 'present' }).unknown.includes('When will the implant be placed?') && !ev({ tooth: 36, timing: 'healed' }).unknown.includes('When will the implant be placed?'));
  ok('an answer left from when the tooth was there counts for nothing once the site is healed', ev({ tooth: 36, timing: 'healed', placement: '1' }).score === 0);
  ok('immediate placement keeps its advisory', ev({ tooth: 36, timing: 'present', placement: '1' }).advisories.some((x) => /intact socket and primary stability/.test(x.adv.risk)));
  const opts = L.SECTIONS[0].qs.find((q) => q.id === 'placement').opts.map((o) => o.t);
  ok('it is asked before a tooth is chosen too, as it does not depend on the site', ev({ timing: 'present' }).unknown.includes('When will the implant be placed?') &&
    ev({ timing: 'present', placement: '1' }).score === 2 && !!ev({ timing: 'present' }).immediate);
  ok('its intervals come from the figures: 4 to 8 weeks, 12 to 16 weeks, 6 months or more',
    /^4 to 8 weeks after extraction/.test(opts[1]) && /^12 to 16 weeks after extraction/.test(opts[2]) && /^6 months or more after extraction/.test(opts[3]), opts.join(' | '));
}

section('Immediate placement criteria');
{
  const { L } = boot();
  const base = { tooth: 11, timing: 'present', placement: '1', phenotype: 'thick', ipWalls: 'intact', ipFacial: '1.2', ipBeyond: '4', ipGap: '2.5', ipInfect: 'none', ip3d: 'yes', ipAdjacent: 'yes' };
  const ic = (a) => L.evaluate(a).immediate;
  ok('checked when the implant may go in at the extraction: placement immediate, or not yet chosen',
    !!ic(base) && !!ic({ ...base, placement: undefined }) && ic({ ...base, placement: '2' }) === null && ic({ ...base, timing: 'healed' }) === null);
  ok('eight criteria, every one met here', ic(base).items.length === 8 && ic(base).verdict === 'met' && ic(base).met === 8);
  ok('each measurement passes at its limit: a 1.0 mm facial wall, 3.0 mm beyond the socket, a 2.0 mm gap',
    ic({ ...base, ipFacial: '1', ipBeyond: '3', ipGap: '2' }).verdict === 'met');
  const under = { ipFacial: '0.99', ipBeyond: '2.99', ipGap: '1.99' };
  ok('and fails just under it, alone', Object.keys(under).every((k) => { const r = ic({ ...base, [k]: under[k] }); return r.verdict === 'no' && r.notMet.length === 1 && r.notMet[0].key === k; }));
  ok('a missing wall, thin tissue, acute infection, no 3D position or unhealthy neighbours each fail, alone',
    [['ipWalls', 'defect'], ['phenotype', 'thin'], ['ipInfect', 'acute'], ['ip3d', 'no'], ['ipAdjacent', 'no']].every(([k, v]) => ic({ ...base, [k]: v }).notMet.map((x) => x.key).join() === k));
  const chronic = ic({ ...base, ipInfect: 'chronic' });
  ok('chronic infection with no sinus tract passes, with a note to debride the socket', chronic.verdict === 'met' && /Debride the socket thoroughly/.test(chronic.items.find((i) => i.key === 'ipInfect').note));
  const part = ic({ ...base, ipWalls: 'na', ipFacial: '' });
  ok('"Not assessed" and a blank are not recorded, never met', part.verdict === 'incomplete' && part.notRecorded.map((x) => x.key).join() === 'ipWalls,ipFacial');
  ok('a criterion not met carries its risk and what to do', ic({ ...base, ipWalls: 'defect' }).notMet[0].adv.action === 'Plan early placement, with contour augmentation, instead.');
  const t = L.planText(L.evaluate({ ...base, ipWalls: 'defect' }));
  ok('the copied plan gives the verdict, then each criterion with what to do',
    /\nImmediate placement: Not met: socket walls intact\. Immediate placement is not advised without it: early placement, 4 to 8 weeks after extraction, is the usual choice\.\n  Not met: Socket walls intact \(A wall missing or dehiscent\)\. Plan early placement, with contour augmentation, instead\.\n  Met: Facial bone wall at least 1\.0 mm thick \(1\.2 mm\)\n/.test(t), t);
  const soft = L.planText(L.evaluate({ ...base, phenotype: 'thin', ipFacial: '0.8' }));
  ok('thin tissue or a thin facial wall alone can be made up for: immediate placement can still be considered, with what each needs',
    /\nImmediate placement: Not met: facial bone wall at least 1\.0 mm thick; thick soft tissue\. Immediate placement can still be considered, with what each needs below; otherwise early placement, 4 to 8 weeks after extraction\.\n/.test(soft) &&
    /Not met: Thick soft tissue \(Thin\)\. Add a connective tissue graft, or plan early placement\./.test(soft), soft);
  ok('but one that cannot be made up for, with them, is not advised', /Immediate placement is not advised without these:/.test(L.planText(L.evaluate({ ...base, phenotype: 'thin', ipAdjacent: 'no' }))));
  ok('none of it changes the rating', L.evaluate({ ...base, ipWalls: 'defect', ipFacial: '0.5' }).score === L.evaluate(base).score);
  ok('the criteria were set for 15 to 25: elsewhere the plan says to use them as a guide',
    !ic(base).elsewhere && !ic({ ...base, tooth: 25 }).elsewhere && ic({ ...base, tooth: 16 }).elsewhere && ic({ ...base, tooth: 41 }).elsewhere &&
    /These criteria were set for the front of the upper jaw \(15 to 25\)/.test(L.planText(L.evaluate({ ...base, tooth: 46 }))));
  const hidden = L.evaluate({ ...base, placement: '2', ipFacial: 'ten' });
  ok('a measurement for it is not used once early placement is chosen, nor reported as not valid', hidden.measures.ipFacial === null && !hidden.invalid.includes('ipFacial'));
  ok('while it is asked, a value that is not a measurement is reported', L.evaluate({ ...base, ipFacial: 'ten' }).invalid.includes('ipFacial'));
}

section('Immediate placement on the page');
{
  const b = boot({ desktop: true });
  click($(b.doc, '[data-act="begin"]'));
  click(b.doc.querySelector('[data-tooth="11"]'));
  click($(b.doc, '[data-q="timing"][data-v="present"]'));
  ok('with the tooth still present, the site step asks when the implant goes in', !!$(b.doc, '[data-q="placement"][data-v="1"]'));
  click($(b.doc, '[data-q="placement"][data-v="1"]'));
  click(b.doc.querySelector('.rail button[data-step="2"]'));
  ok('the bone step then has the immediate placement criteria, under their own heading',
    [...b.doc.querySelectorAll('h3.subhead')].some((h) => h.textContent === 'Immediate placement') && !!$(b.doc, '#in-ipFacial') && !!$(b.doc, '[data-q="ipWalls"]') && !!$(b.doc, '[data-q="ipAdjacent"]'));
  ok('and the ruler in the scan viewer can fill their measurements', b.L.scanFields().map((f) => f.k).filter((k) => /^ip/.test(k)).join() === 'ipFacial,ipBeyond,ipGap');
  const typeIn = (id, v) => { const el = $(b.doc, '#in-' + id); el.focus(); el.value = v; el.dispatchEvent(new b.win.Event('input', { bubbles: true })); };
  typeIn('ipFacial', '0.8');
  ok('the box under them counts the criteria as they are entered, and the cursor stays in the box',
    $(b.doc, '#ip-box').textContent === 'Immediate placement: 0 of 8 criteria met; not met: facial bone wall at least 1.0 mm thick; 7 not recorded.' &&
    b.doc.activeElement.id === 'in-ipFacial', $(b.doc, '#ip-box').textContent);
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const h = [...b.doc.querySelectorAll('h3.block')].find((x) => x.textContent === 'Immediate placement');
  const items = h ? [...h.nextElementSibling.nextElementSibling.querySelectorAll('li')] : [];
  ok('the plan lists the eight criteria: not met flagged with what to do, the rest not recorded with a link to each',
    items.length === 8 && items[1].className === 'flag' && /A thinner facial wall tends to resorb/.test(items[1].querySelector('.why').textContent) &&
    items.filter((li) => li.className === 'unk').length === 7 && items.filter((li) => li.className === 'unk').every((li) => !!li.querySelector('[data-act="fix"]')), items.map((li) => li.className).join());
  click(items[4].querySelector('[data-act="fix"]'));
  ok('"Enter it" opens the bone step at that box', b.doc.activeElement.id === 'in-ipBeyond');
  click(b.doc.querySelector('.rail button[data-step="0"]'));
  click($(b.doc, '[data-q="placement"][data-v="2"]'));
  click(b.doc.querySelector('.rail button[data-step="2"]'));
  ok('with early placement chosen instead, they are not asked, and not offered to the ruler', !$(b.doc, '#in-ipFacial') && !b.L.scanFields().some((f) => /^ip/.test(f.k)));
  ok('and the plan has no immediate placement block', b.L.evaluate(b.win.eval('answers')).immediate === null);
  click(b.doc.querySelector('.rail button[data-step="0"]'));
  click(b.doc.querySelector('[data-tooth="21"]'));
  ok('a different tooth clears the timing and the criteria with the rest of the site',
    ['timing', 'placement', 'ipFacial'].every((k) => b.win.eval('answers')[k] === undefined));
}

section('The library implant the viewer is told about');
{
  const b = boot({ desktop: true });
  const Lib = await import('data:text/javascript;base64,' + Buffer.from(readFileSync(join(here, '../implant/library.js'), 'utf8')).toString('base64'));
  b.L.setLibrary(Lib);
  click($(b.doc, '[data-act="begin"]'));
  click(b.doc.querySelector('[data-tooth="11"]'));
  click(b.doc.querySelector('.rail button[data-step="3"]'));
  const pickIt = (id, v) => { const el = $(b.doc, '#' + id); el.value = v; el.dispatchEvent(new b.win.Event('change', { bubbles: true })); };
  pickIt('lib-line', 'co-axis'); pickIt('lib-model', 'IBR24D'); pickIt('lib-len', '13');
  const got = b.L.scanHost.implant();
  ok('a Co-Axis implant chosen on the form tells the viewer its line and its angle', got.line === 'co-axis' && got.coAxis === 24 && /Co-Axis Ø4\.0 reduced platform, 24°/.test(got.name), JSON.stringify(got));
  const el = $(b.doc, '#in-len'); el.focus(); el.value = '12'; el.dispatchEvent(new b.win.Event('input', { bubbles: true }));
  const typed = b.L.scanHost.implant();
  ok('and once a size of its own is typed, no angle and no line: it is no longer that implant', typed.coAxis === 0 && typed.line === '' && typed.name === '', JSON.stringify(typed));
  click(b.doc.querySelector('.rail button[data-step="0"]'));
  click(b.doc.querySelector('[data-tooth="12"]'));
  ok('a different tooth drops the library choice and where it came from', ['implName', 'implSize', 'implLine', 'implModel', 'implCoAxis'].every((k) => b.win.eval('answers')[k] === undefined));
  b.L.scanHost.nameImplant('Southern Implants External Hex Co-Axis Ø5.0 reduced platform, 36°, 10 mm', 4.8, 11.3, { line: 'co-axis', model: 'BAR36D', coAxis: 36 });
  b.L.scanHost.setImplant('dia', '4.8'); b.L.scanHost.setImplant('len', '11.3');
  ok('one chosen in the viewer is recorded the same way', b.L.scanHost.implant().coAxis === 36 && b.win.eval('answers').implModel === 'BAR36D');
  b.L.scanHost.nameImplant('', 4.8, 11.3);
  ok('and a size with no name clears the choice entirely', ['implName', 'implSize', 'implLine', 'implModel', 'implCoAxis'].every((k) => b.win.eval('answers')[k] === undefined));
}

section('Angles, in the viewer core');
{
  const V = await import('data:text/javascript;base64,' + Buffer.from(viewerSrc).toString('base64'));
  ok('three points at a right angle read 90°, and an arm of no length gives no reading',
    Math.abs(V.angleAt([10, 0, 0], [0, 0, 0], [0, 0, -7]) - 90) < 1e-9 && V.angleAt([0, 0, 0], [0, 0, 0], [1, 0, 0]) === null);
  ok('points in a line read 0° or 180°, never NaN, even where rounding puts the cosine past 1',
    V.angleAt([0.3, 0.7, 1.1], [0, 0, 0], [0.6, 1.4, 2.2]) === 0 && Math.abs(V.angleAt([1.1, 2.3, 3.7], [0, 0, 0], [-2.2, -4.6, -7.4]) - 180) < 1e-5);
  ok('the angle between two implant axes is between their lines: 0° when given opposite ways, 90° at most',
    V.axisAngle([0, 0, -1], [0, 0, 1]) === 0 && Math.abs(V.axisAngle([0, 0, -1], [Math.sin(0.1), 0, -Math.cos(0.1)]) - 0.1 * 180 / Math.PI) < 1e-9 && V.axisAngle([1, 0, 0], [0, 1, 0]) === 90);
  const u = [1, 0, 0], up = [0, 0, 1], tilt = (deg) => [Math.sin(deg * Math.PI / 180), 0, -Math.cos(deg * Math.PI / 180)];
  ok('crown angle: an implant whose apex leans 10° lingually under an upright crown is 10° buccal of it', Math.abs(V.crownAngle(tilt(10), [0, 0, -1], u, up) - 10) < 1e-9);
  ok('the crown axis may be given either way along it', Math.abs(V.crownAngle(tilt(10), [0, 0, 1], u, up) - 10) < 1e-9 && Math.abs(V.crownAngle(tilt(10), tilt(-5).map((x) => -x), u, up) - 15) < 1e-9);
  ok('and leaning the other way, it is negative: palatal or lingual of the crown axis', Math.abs(V.crownAngle(tilt(-4), tilt(8), u, up) + 12) < 1e-9);
  ok('a tilt along the arch is left out: the angle is buccolingual only', Math.abs(V.crownAngle([Math.sin(0.2) * 0.6, Math.sin(0.2) * 0.8, -Math.cos(0.2)], [0, 0, -1], u, up) -
    Math.atan2(Math.sin(0.2) * 0.6, Math.cos(0.2)) * 180 / Math.PI) < 1e-9);
  const c17 = V.coAxisCorrections(17), c18 = V.coAxisCorrections(18), c40 = V.coAxisCorrections(40);
  ok('what each Co-Axis angle leaves: at 17° buccal, 12° leaves 5° buccal and 24° 7° palatal, so 12° is nearest',
    JSON.stringify(c17.options.map((o) => o.leaves)) === '[5,-7,-19]' && c17.nearest.deg === 12);
  ok('on a tie (18°: 6° either side), the nearest is the one that leaves the access palatal', c18.nearest.deg === 24 && c40.nearest.deg === 36);
  const co = V.coAxisOptions();
  ok('the library\'s Co-Axis angles: 12° in three lines, 24° and 36° in External Hex Co-Axis only, each line named once',
    JSON.stringify(co) === JSON.stringify([{ deg: 12, lines: ['Deep Conical', 'Deep Conical INVERTA', 'External Hex Co-Axis'] }, { deg: 24, lines: ['External Hex Co-Axis'] }, { deg: 36, lines: ['External Hex Co-Axis'] }]), JSON.stringify(co));
}

section('Sinus floor elevation');
{
  const { L } = boot();
  const sp = (ht, len) => L.evaluate({ tooth: 16, ht, len }).sinus;
  ok('only at an upper posterior site, and only with the bone height measured',
    !!sp('6', '10') && L.evaluate({ tooth: 36, ht: '6', len: '10' }).sinus === null && L.evaluate({ tooth: 13, ht: '6', len: '10' }).sinus === null && L.evaluate({ tooth: 16 }).sinus === null);
  ok('an implant within the bone needs none', sp('11', '10').approach === 'none' && sp('11', '10').lines[0] === 'None needed: the 10.0 mm implant fits within the 11.0 mm of bone below the sinus floor.');
  ok('6 mm of bone and a 10 mm implant: 4 mm of gain, transcrestal, with the implant at the same time',
    sp('6', '10').approach === 'crestal' && sp('6', '10').gain === 4 && /^A transcrestal elevation, with the implant placed at the same time: 4\.0 mm of gain, from 6\.0 mm of bone\.$/.test(sp('6', '10').lines[0]));
  ok('5.0 mm of bone and 4.0 mm of gain: the transcrestal route at both its limits', sp('5', '9').approach === 'crestal');
  ok('6 mm of bone and an 11 mm implant: 5 mm of gain is more than the transcrestal route gives, so a lateral window, implant at the same time',
    sp('6', '11').approach === 'lateral' && /5\.0 mm of gain is more than the 4\.0 mm a transcrestal elevation gives/.test(sp('6', '11').lines[0]));
  ok('4.5 mm of bone is too little for the transcrestal route: lateral window, implant at the same time',
    sp('4.5', '8').approach === 'lateral' && /4\.5 mm of bone is less than the 5\.0 mm a transcrestal elevation needs/.test(sp('4.5', '8').lines[0]));
  ok('4.0 mm of bone still holds an implant placed with the lateral window', sp('4', '10').approach === 'lateral');
  ok('3.99 mm of bone: staged, the graft first and the implant 6 to 8 months later', sp('3.99', '10').approach === 'staged' && /the graft first, and the implant 6 to 8 months later/.test(sp('3.99', '10').lines[0]));
  ok('from 6 mm of bone, a short implant is offered in place of the elevation',
    sp('6', '11').lines[1] === 'Or no elevation, with a short implant: up to 6.0 mm fits the bone as it is.' && !sp('5.5', '11').lines.some((l) => /short implant/.test(l)));
  ok('with no implant length yet, what each length would need',
    /^None needed for an implant up to 7\.0 mm long\. Up to 11\.0 mm, a transcrestal elevation with the implant at the same time; longer, a lateral window\.$/.test(sp('7', null).lines[0]) &&
    /^An implant longer than 4\.5 mm needs a lateral window elevation/.test(sp('4.5', null).lines[0]) && sp('3', null).approach === 'staged' && !sp('7', null).decided);
  ok('it adds no points: the bone height check scores as before, and the grafting floor lifts the band instead', L.evaluate({ tooth: 16, ht: '6', len: '10' }).score === 3);
}

section('Planned grafting lifts the surgical rating');
{
  const { L } = boot();
  const ev = (a) => L.evaluate(a);
  let r = ev({ tooth: 16, ht: '8', len: '10' });
  ok('a transcrestal elevation with the implant: surgical at least Advanced, raised for grafting, though the score is 3',
    r.surgical.score === 3 && r.surgical.label === 'Advanced' && r.surgical.raisedBy.join() === 'grafting with the implant' && r.prosthetic.label === 'Straightforward' && !r.prosthetic.floored);
  r = ev({ tooth: 16, ht: '4.5', len: '10' });
  ok('a lateral window with the implant: at least Advanced too', r.sinus.approach === 'lateral' && r.surgical.label === 'Advanced');
  r = ev({ tooth: 16, ht: '3', len: '10' });
  ok('a staged sinus graft: at least Complex', r.sinus.approach === 'staged' && r.surgical.label === 'Complex' && r.surgical.raisedBy.join() === 'grafting first' && r.rating === 'Complex');
  ok('even before an implant length is entered, if any implant would need one', ev({ tooth: 16, ht: '3' }).surgical.label === 'Complex');
  ok('guided bone regeneration with the implant: Advanced; a ridge grafted first, or vertical grafting: Complex',
    ev({ tooth: 36, gbr: 'inside' }).surgical.label === 'Advanced' && ev({ tooth: 36, gbr: 'outside' }).surgical.label === 'Advanced' &&
    ev({ tooth: 36, gbr: 'narrow' }).surgical.label === 'Complex' && ev({ tooth: 36, gbr: 'vertical' }).surgical.label === 'Complex');
  ok('no graft, or none needed, no floor', ev({ tooth: 36, gbr: 'none' }).surgical.label === 'Straightforward' && ev({ tooth: 16, ht: '11', len: '10' }).surgical.label === 'Straightforward' &&
    ev({ tooth: 36 }).graftFloor === null);
  r = ev({ tooth: 36, gbr: 'inside', smoking: 'heavy', diabetes: 'poor', km: 'none', prevfail: 'once' });
  ok('the floor never lowers a rating, and is not given as the reason when the score is already above it', r.surgical.label === 'Complex' && !r.surgical.floored);
  r = ev({ tooth: 11, gbr: 'inside' });
  ok('in the aesthetic zone, the one reason that lifted it is the one given', r.surgical.label === 'Advanced' && r.surgical.raisedBy.join() === 'aesthetic zone');
  ok('the copied plan says why, and that it is this tool\'s rule',
    /Surgical: Complex \(score 3\); prosthodontic: Straightforward \(score 0\)\. Surgical at least Complex: a graft heals before the implant goes in, or the grafting is vertical \(this tool's rule\)/.test(L.planText(ev({ tooth: 16, ht: '3', len: '10' }))));
  ok('so does the letter', /Surgical at least Advanced: grafting at the same time as the implant \(this tool's rule\)/.test(L.letterText(ev({ tooth: 36, gbr: 'inside' }))));
  const b = boot({ desktop: true });
  click($(b.doc, '[data-act="begin"]'));
  click(b.doc.querySelector('[data-tooth="36"]'));
  click(b.doc.querySelector('.rail button[data-step="2"]'));
  click($(b.doc, '[data-q="gbr"][data-v="narrow"]'));
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const tiles = [...b.doc.querySelectorAll('.tile')].map((t) => t.textContent);
  ok('the plan\'s tile says it was raised, and why', /Complex.*score 0, raised: grafting first/.test(tiles[0]) && /Straightforward/.test(tiles[1]), tiles.join(' | '));
  ok('and the line under the tiles says it is this tool\'s rule', /a graft heals before the implant goes in, or the grafting is vertical \(this tool's rule\)\./.test(b.doc.querySelector('.gradesub').textContent));
}

section('Type 1A is complex');
{
  const { L } = boot();
  const ev = (a) => L.evaluate(a);
  let r = ev({ tooth: 11, timing: 'present', placement: '1', loading: 'A', smile: 'low' });
  ok('immediate placement with immediate loading: surgical at least Complex, raised for Type 1A, though the score is 4',
    r.surgical.score === 4 && r.surgical.label === 'Complex' && r.surgical.raisedBy.join() === 'Type 1A' && r.rating === 'Complex');
  ok('the ITI is named as its source, in the copied plan and the letter',
    /Surgical at least Complex: immediate placement with immediate loading \(Type 1A\) is a complex procedure in the ITI SAC Classification/.test(L.planText(r)) &&
    /\(Type 1A\) is a complex procedure in the ITI SAC Classification/.test(L.letterText(r)));
  ok('immediate placement with early or conventional loading is not lifted by it', ev({ tooth: 36, timing: 'present', placement: '1', loading: 'B' }).surgical.label === 'Straightforward' &&
    ev({ tooth: 36, timing: 'present', placement: '1', loading: 'C' }).type1aFloor === null);
  ok('nor immediate loading at a healed site (Type 4A)', ev({ tooth: 36, timing: 'healed', loading: 'A' }).type1aFloor === null);
  ok('nor an answer left from when immediate placement was planned', ev({ tooth: 36, timing: 'present', placement: '2', loading: 'A' }).type1aFloor === null);
  r = ev({ tooth: 36, timing: 'present', placement: '1', loading: 'A', gbr: 'inside' });
  ok('with grafting at the same time too, the reason given is the one that set the band', r.surgical.label === 'Complex' && r.surgical.raisedBy.join() === 'Type 1A');
  r = ev({ tooth: 36, timing: 'present', placement: '1', loading: 'A', gbr: 'narrow' });
  ok('a graft that heals first makes it late placement, so the graft is the reason, not Type 1A', r.type1aFloor === null && r.surgical.raisedBy.join() === 'grafting first' && r.timeline.type === '4A');
  ok('the prosthodontic rating is not lifted', ev({ tooth: 36, timing: 'present', placement: '1', loading: 'A' }).prosthetic.label === 'Straightforward');
}

section('Bone grafting');
{
  const { L } = boot();
  const g = (a) => L.evaluate({ tooth: 36, ...a }).gbr;
  ok('no defect and no failed width check: nothing to show', g({ gbr: 'none' }) === null && g({}) === null);
  ok('a defect inside the ridge contour: guided bone regeneration at the same time, held by the walls',
    g({ gbr: 'inside' }).text === 'Guided bone regeneration at the same time as the implant: a particulate graft under a resorbable membrane, held by the bone walls.' && !g({ gbr: 'inside' }).staged);
  ok('outside the contour: at the same time, with a membrane that keeps its shape', !g({ gbr: 'outside' }).staged && /keeps its shape/.test(g({ gbr: 'outside' }).text));
  ok('a ridge too narrow or too low: grafted first, the implant 6 to 9 months later; vertical grafting suggests referral',
    g({ gbr: 'narrow' }).staged && /6 to 9 months later/.test(g({ gbr: 'narrow' }).text) && g({ gbr: 'vertical' }).staged && /referral/.test(g({ gbr: 'vertical' }).text));
  ok('asked at every site; "Not assessed" is listed as not recorded', L.evaluate({ tooth: 36, gbr: 'na' }).unknown.includes('Bone defect at the planned implant, on the CBCT') && L.evaluate({ tooth: 11 }).unknown.includes('Bone defect at the planned implant, on the CBCT'));
  const narrow = { bl: '6', dia: '4' };
  ok('a failed bone width check with no defect recorded says so, and asks for it when unanswered',
    /but no defect was recorded: check the defect/.test((g({ ...narrow, gbr: 'none' }) || { notes: [] }).notes[0]) && /record the defect to see the grafting approach/.test((g(narrow) || { notes: [] }).notes[0]));
  ok('with a defect recorded, no note', g({ ...narrow, gbr: 'inside' }).notes.length === 0);
  ok('it adds no points: the grafting floor lifts the band instead', L.evaluate({ tooth: 36, gbr: 'vertical' }).score === 0);
}

section('Timeline');
{
  const { L } = boot();
  const tl = (a) => L.evaluate({ tooth: 11, ...a }).timeline;
  ok('nothing until the healing stage or the loading is recorded', tl({}) === null);
  let t = tl({ timing: 'present', placement: '1', loading: 'A' });
  ok('immediate placement and loading: two visits, Type 1A, scientifically and clinically validated on the 2026 evidence',
    t.steps.length === 2 && t.steps[0].text === 'Extraction and implant placement at the same visit, with a graft in the gap between the implant and the facial wall.' &&
    /within a week of placement/.test(t.steps[1].text) && t.type === '1A' && t.doc === 'SCV' &&
    t.typeText === 'Type 1A, immediate placement with immediate loading: scientifically and clinically validated (ITI classification, evidence updated 2026).', JSON.stringify(t));
  ok('immediate loading carries its conditions', t.notes.some((n) => n.text === 'Immediate loading needs an insertion torque over 35 Ncm, or an ISQ over 70, no direct occlusal contact, and no parafunction.'));
  t = tl({ timing: 'present', placement: '2', loading: 'C' });
  ok('early placement, conventional loading: extraction, the implant 4 to 8 weeks later, the restoration after 2 months; Type 2-3C, validated',
    t.steps.length === 3 && t.steps[0].text === 'Extraction.' && t.steps[1].text === 'Implant placement, 4 to 8 weeks after extraction.' &&
    t.steps[2].text === 'The restoration, more than 2 months after placement (conventional loading).' && t.type === '2-3C' && t.doc === 'SCV');
  ok('on the 2026 evidence, early placement with early loading is clinically documented only, and with immediate loading validated',
    tl({ timing: 'present', placement: '3', loading: 'B' }).doc === 'CD' && tl({ timing: 'early', loading: 'A' }).doc === 'SCV');
  ok('immediate placement with early loading is clinically documented, and noted as the least consistent',
    tl({ timing: 'present', placement: '1', loading: 'B' }).doc === 'CD' && tl({ timing: 'present', placement: '1', loading: 'B' }).notes.some((n) => /least consistent survival/.test(n.text)));
  ok('every combination is in the table, with a name for its level', ['1', '2-3', '4'].every((p) => ['A', 'B', 'C'].every((l) => {
    const x = tl(p === '1' ? { timing: 'present', placement: '1', loading: l } : p === '4' ? { timing: 'healed', loading: l } : { timing: 'early', loading: l });
    return x.doc && /: (scientifically and clinically validated|clinically documented) \(ITI classification, evidence updated 2026\)\.$/.test(x.typeText); })));
  t = tl({ timing: 'present', placement: '4', loading: 'C' });
  ok('late placement after extraction: ridge preservation to consider', /ridge preservation to consider/.test(t.steps[0].text) && t.steps[1].text === 'Implant placement, 6 months or more after extraction.' && t.type === '4C');
  ok('a healed site: the implant, then the restoration; Type 4A is validated', tl({ timing: 'healed', loading: 'A' }).steps.length === 2 && tl({ timing: 'healed', loading: 'A' }).doc === 'SCV');
  t = tl({ tooth: 16, timing: 'healed', ht: '3', len: '10', loading: 'C' });
  ok('a staged sinus graft goes first, and the implant 6 to 8 months after it',
    t.steps.length === 3 && t.steps[0].text === 'A lateral window sinus floor elevation.' && t.steps[1].text === 'Implant placement, 6 to 8 months after the graft.', JSON.stringify(t.steps));
  t = tl({ timing: 'present', placement: '1', gbr: 'narrow', loading: 'C' });
  ok('immediate placement with a graft to heal first: the timeline is for late placement, and says why',
    t.effP === '4' && t.type === '4C' && t.notes.some((n) => /cannot go in at the extraction with a graft to heal first/.test(n.text)) && t.steps[1].text === 'Ridge augmentation, once the extraction site has healed.');
  t = tl({ tooth: 16, timing: 'healed', ht: '3', len: '10', gbr: 'narrow', loading: 'C' });
  ok('two grafts that heal first: the longer healing time', t.steps[0].text === 'A lateral window sinus floor elevation and ridge augmentation.' && t.steps[1].text === 'Implant placement, 6 to 9 months after the graft.');
  ok('a graft at the same time is part of the placement visit',
    tl({ tooth: 16, timing: 'healed', ht: '6', len: '10', gbr: 'inside', loading: 'C' }).steps[0].text === 'Implant placement, with a transcrestal sinus floor elevation and guided bone regeneration.');
  ok('immediate loading with bruxism recorded: conventional loading advised',
    tl({ timing: 'healed', loading: 'A', brux: 'yes' }).notes.some((n) => n.adv && /^Bruxism was recorded/.test(n.adv.risk) && n.adv.action === 'Choose conventional loading.'));
  ok('early loading after a lateral window: conventional loading advised; after a transcrestal elevation, not',
    tl({ tooth: 16, timing: 'healed', ht: '4.5', len: '10', loading: 'B' }).notes.some((n) => n.adv && /substantial bone augmentation/.test(n.adv.risk)) &&
    !tl({ tooth: 16, timing: 'healed', ht: '6', len: '10', loading: 'B' }).notes.some((n) => n.adv && /substantial/.test(n.adv.risk)));
  ok('and with patient factors that make healing less predictable', tl({ timing: 'healed', loading: 'B', diabetes: 'poor', smoking: 'heavy' }).notes.find((n) => n.adv).adv.risk === 'Healing is less predictable with poorly controlled diabetes and heavy smoking.');
  ok('conventional loading brings none of these notes', tl({ timing: 'healed', loading: 'C', brux: 'yes', diabetes: 'poor' }).notes.length === 0);
  t = tl({ timing: 'present' });
  ok('a choice not yet made is a step to make, with a link to it', t.steps.some((s) => s.fix === 'placement') && t.steps.some((s) => s.fix === 'loading') && t.type === null);
  ok('the loading is optional: left blank, it is not listed as not recorded', !L.evaluate({ tooth: 11 }).unknown.includes('Planned loading'));
  ok('none of it changes the rating', L.evaluate({ tooth: 36, timing: 'healed', loading: 'A', brux: 'yes' }).score === L.evaluate({ tooth: 36, timing: 'healed', brux: 'yes' }).score);
}

section('The copied plan, the letter and the plan page');
{
  const b = boot({ desktop: true }), L = b.L;
  const r = L.evaluate({ tooth: 16, timing: 'healed', ht: '3', len: '10', gbr: 'narrow', loading: 'C' }), t = L.planText(r), lt = L.letterText(r);
  ok('the copied plan has the augmentation and the timeline',
    /\nBone augmentation:\n  Sinus floor elevation: A lateral window elevation, staged/.test(t) && /\n  Bone grafting: Ridge augmentation first/.test(t) &&
    /\nTimeline:\n  1\. A lateral window sinus floor elevation and ridge augmentation\.\n  2\. Implant placement, 6 to 9 months after the graft\.\n  3\. The restoration, more than 2 months after placement \(conventional loading\)\.\n  Type 4C, late placement with conventional loading: scientifically and clinically validated \(ITI classification, evidence updated 2026\)\./.test(t), t);
  ok('so does the letter, as the proposed timeline', /\n  Proposed timeline:\n    1\. A lateral window sinus floor elevation and ridge augmentation\.\n/.test(lt), lt);
  ok('and the letter\'s reason for referral says what is asked for',
    /\nReason for referral: A single-tooth implant to replace 16, with a staged lateral window sinus floor elevation and ridge augmentation first\.\n/.test(lt), (lt.match(/Reason for referral: .*/) || [''])[0]);
  ok('immediate placement is named in the reason too', /Reason for referral: A single-tooth implant to replace 11, with immediate placement at the extraction\./.test(L.letterText(L.evaluate({ tooth: 11, timing: 'present', placement: '1' }))));
  click($(b.doc, '[data-act="begin"]'));
  click(b.doc.querySelector('[data-tooth="11"]'));
  click($(b.doc, '[data-q="timing"][data-v="present"]'));
  click($(b.doc, '[data-q="placement"][data-v="1"]'));
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const tlH = [...b.doc.querySelectorAll('h3.block')].find((x) => x.textContent === 'Timeline');
  const steps = tlH ? [...tlH.nextElementSibling.querySelectorAll('li')] : [];
  ok('the plan page shows the timeline, the loading still to choose', steps.length === 2 && /The restoration: the loading has not been chosen\./.test(steps[1].textContent), steps.map((s) => s.textContent).join(' / '));
  click(steps[1].querySelector('[data-act="fix"]'));
  ok('"Choose it" opens the implant step at the loading question', b.doc.activeElement.dataset.q === 'loading');
  ok('where the loading sits under its own heading, after the checks on the implant', [...b.doc.querySelectorAll('h3.subhead')].some((x) => x.textContent === 'Timeline') && !!$(b.doc, '#impl-checks'));
}

section('Images in the plan');
{
  const b = boot({ desktop: true });
  click($(b.doc, '[data-act="begin"]'));
  click(b.doc.querySelector('[data-tooth="21"]'));
  const H = b.L.scanHost, px = 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQ==';
  ok('the viewer hands the plan an image, and the plan counts it', H.addImage({ src: px, caption: 'Site 21. Cross-section, 12.0 mm along the arch.' }) === 1 && b.L.shotCount() === 1);
  ok('only an image held in the page: a link, script or nothing is refused',
    H.addImage({ src: 'javascript:alert(1)', caption: 'x' }) === 0 && H.addImage({ src: 'https://example.com/a.png' }) === 0 && H.addImage(null) === 0 && b.L.shotCount() === 1);
  for (let k = 0; k < 10; k++) H.addImage({ src: px, caption: 'View ' + k });
  ok('the plan holds 8 at most', b.L.shotCount() === 8 && H.imageRoom() === 0);
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  const imgs = [...b.doc.querySelectorAll('.shots:not(.letter-shots) img')];
  ok('the plan shows them, with their captions', imgs.length === 8 && imgs.every((i) => i.src === px) &&
    b.doc.querySelector('.shots figcaption').textContent.startsWith('Site 21. Cross-section, 12.0 mm along the arch.'));
  ok('and the letter holds them for printing, hidden on screen', b.doc.querySelectorAll('#letter .letter-shots img').length === 8 && /\.letter-shots\{display:none;\}/.test(html) && /body\.print-letter \.letter-shots\{display:grid/.test(html));
  const a = b.win.eval('answers');
  ok('the copied plan and the letter say how many there are',
    /\nImages: 8 from the scan, in the printed plan\.\n/.test(b.L.planText(b.L.evaluate(a))) && /\n  Images from the scan: 8 \(they print with this letter from the tool\)\.\n/.test(b.L.letterText(b.L.evaluate(a))));
  click($(b.doc, '[data-act="shot-remove"][data-i="0"]'));
  ok('"Remove" takes one off, and the cursor goes to the next one\'s Remove', b.L.shotCount() === 7 && b.doc.activeElement.dataset.act === 'shot-remove' && b.doc.activeElement.dataset.i === '0');
  for (let k = 0; k < 7; k++) click($(b.doc, '[data-act="shot-remove"]'));
  ok('with the last one gone, the block goes and the cursor goes to the plan\'s heading', b.L.shotCount() === 0 && !b.doc.querySelector('.shots') && b.doc.activeElement.classList.contains('res'));
  H.addImage({ src: px, caption: 'x' });
  click(b.doc.querySelector('.rail button[data-step="0"]'));
  click(b.doc.querySelector('[data-tooth="22"]'));
  ok('a different tooth clears them, and says so', b.L.shotCount() === 0 && /proposed implant and images recorded for the previous tooth were cleared/.test(b.doc.body.textContent));
  H.addImage({ src: px, caption: 'x' });
  click(b.doc.querySelector('.rail button[data-step="plan"]'));
  click($(b.doc, '[data-act="restart"]'));
  ok('Start again clears them', b.L.shotCount() === 0);
}

console.log(`\n${'='.repeat(46)}\n  ${pass} passed, ${fail} failed\n${'='.repeat(46)}\n`);
process.exit(fail ? 1 : 0);
