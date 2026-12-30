// tests/la.mjs — the local anaesthetic maximum dose calculator, in jsdom.
//
//   npm install jsdom@30.1.3 --no-save && node tests/la.mjs
//
// Pins every agent's figures as signed off in the clinical review of
// 19 December 2026, and the page behaviour that goes with them: the two
// products no longer sold in the UK are gone, mepivacaine's child dose is the
// licence's 3 mg/kg, bupivacaine is capped at 90 mg and kept out of the child
// calculation, articaine children are capped at the licence's 385 mg, every
// figure shows where it came from, and the adrenaline ceilings are labelled as
// conventional limits rather than flagged as unchecked.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'local-anaesthetic', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);

function boot(opts = {}) {
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/local-anaesthetic/',
    beforeParse(win) { win.scrollTo = () => {}; win.confirm = () => true; win.print = () => {};
      Object.defineProperty(win.navigator, 'serviceWorker', { value: undefined, configurable: true }); }
  });
  const win = dom.window, doc = win.document;
  const $ = (sel) => doc.querySelector(sel);
  const ui = {
    weight(v) { const w = $('#weight'); w.value = String(v); w.dispatchEvent(new win.Event('input', { bubbles: true })); },
    group(g) { $(`[data-group="${g}"]`).click(); },
    add(id) { const s = $('#add-agent'); s.value = id; s.dispatchEvent(new win.Event('change', { bubbles: true })); },
    plus(i, n = 2) { for (let k = 0; k < n; k++) $(`[data-plus="${i}"]`).click(); },   // half a cartridge per press
    result() { return $('#result').textContent; },
    cautions() { return $('#mix-cautions').textContent; }
  };
  // Since 23 Dec 2026 the patient group and the cardiac question start
  // unanswered. Most checks below are about figures, so they answer Adult and
  // No first, as a clinician would; { blank: true } leaves them unanswered.
  if (!opts.blank) { ui.group('adult'); $('[data-cardiac="no"]').click(); }
  return { win, doc, $, ui };
}

section('Nothing is answered for the clinician');
{
  const { doc, $, ui } = boot({ blank: true });
  ok('neither patient group nor the cardiac answer is chosen on arrival', !$('[data-group][aria-pressed="true"]') && !$('[data-cardiac][aria-pressed="true"]'));
  ui.weight(70);
  ok('a weight alone gives no dose, and says what is missing', /choose Adult or Child and answer the cardiac question/.test(ui.result()) && !/% of this patient/.test(ui.result()), ui.result());
  ui.group('adult');
  ok('then only the cardiac question', /To calculate the maximum dose, answer the cardiac question\./.test(ui.result()), ui.result());
  $('[data-cardiac="no"]').click();
  ok('once both are answered the dose appears', /of this patient/.test(ui.result()));
  ok('and the pinned answer carries the load and what is left', /% of this patient\u2019s maximum/.test($('.peek-v').textContent) && /more cartridges of lidocaine 2% with adrenaline 1:80,000$/.test($('.peek-v').textContent), $('.peek-v').textContent);
  $('#clear').click();
  ok('one tap on Clear only arms it', /of this patient/.test(ui.result()) && /Tap again/.test($('#clear').textContent));
  $('#clear').click();
  ok('the second clears, back to nothing answered', /enter the weight/.test(ui.result()) && !$('[data-group][aria-pressed="true"]') && !$('[data-cardiac][aria-pressed="true"]'), ui.result());
  ok('and the pinned answer goes', $('.peek').hidden === true);
}

section('The agents, as signed off on 19 December 2026');
{
  const { win } = boot();
  const A = win.AGENTS, lim = (id, kg, child) => win.anaestheticLimit(win.agentById(id), kg, child);
  ok('six agents: the two not sold in the UK (prilocaine 4% plain, mepivacaine 2% with adrenaline) are gone',
    A.map((a) => a.id).join() === 'lido2adr80,artic4adr100,artic4adr200,prilo3fely,mepi3plain,bupi05adr200', A.map((a) => a.id).join());
  ok('every adult and child figure is signed off, none left as unchecked teaching', A.every((a) => a.verified && a.childVerified && a.source !== 'teaching'));
  const adult70 = Object.fromEntries(A.map((a) => [a.id, lim(a.id, 70, false).maxMg]));
  ok('a 70 kg adult: lidocaine 490, articaine 490, prilocaine 400, mepivacaine 300, bupivacaine 90 mg',
    adult70.lido2adr80 === 490 && adult70.artic4adr100 === 490 && adult70.artic4adr200 === 490 &&
    adult70.prilo3fely === 400 && adult70.mepi3plain === 300 && Math.abs(adult70.bupi05adr200 - 90) < 1e-9, JSON.stringify(adult70));
  ok('bupivacaine: 2 mg/kg below 45 kg, 90 mg at and above it', Math.abs(lim('bupi05adr200', 40, false).maxMg - 80) < 1e-9 && lim('bupi05adr200', 45, false).maxMg === 90 && lim('bupi05adr200', 100, false).maxMg === 90);
  ok('mepivacaine and lidocaine caps still govern heavy adults (300 and 500 mg at 120 kg)', lim('mepi3plain', 120, false).maxMg === 300 && lim('lido2adr80', 120, false).maxMg === 500);
  const child20 = Object.fromEntries(A.map((a) => [a.id, lim(a.id, 20, true)]));
  ok('a 20 kg child: lidocaine 88, articaine 100, prilocaine 120, mepivacaine 60 mg (3 mg/kg, the licence)',
    Math.abs(child20.lido2adr80.maxMg - 88) < 1e-9 && child20.artic4adr100.maxMg === 100 && child20.prilo3fely.maxMg === 120 && child20.mepi3plain.maxMg === 60,
    JSON.stringify(Object.fromEntries(Object.entries(child20).map(([k, v]) => [k, v.maxMg]))));
  ok('bupivacaine has no child allowance, and says so rather than showing zero', child20.bupi05adr200.notForChildren === true && child20.bupi05adr200.maxMg === 0);
  ok('articaine in children stops at the licence cap of 385 mg (a heavy 80 kg child would otherwise get 400)', lim('artic4adr100', 80, true).maxMg === 385 && lim('artic4adr200', 80, true).maxMg === 385);
  ok('and an adult of the same weight still gets the adult cap of 500 mg', lim('artic4adr100', 80, false).maxMg === 500);
  ok('the adrenaline ceilings are unchanged: 200 µg, and 40 µg with cardiac disease', win.adrenalineCeiling(false) === 200 && win.adrenalineCeiling(true) === 40);
  ok('the page version is current (0.15.0 carried the 19 Dec figures; 0.16.0 is the 23 Dec ease-of-use change; 0.16.1 a wording change; 0.16.2 the minus button)', win.APP_VERSION === '0.16.2');
}

section('Where each figure comes from, on screen');
{
  const { win, doc, $, ui } = boot();
  ui.weight(70);
  const refs = () => [...doc.querySelectorAll('#result section')].pop().textContent;
  // Each figure row of the references card: the agent, and what follows its figure.
  const cited = () => Object.fromEntries([...[...doc.querySelectorAll('#result section')].pop().querySelectorAll('.hr-row')]
    .filter((r) => r.children.length === 2).map((r) => {
      const v = r.children[1], sup = v.querySelector('sup');
      return [r.children[0].textContent.trim(), sup ? 'ref ' + sup.textContent : v.textContent.replace(/^.*mg/, '').trim() || v.textContent.trim()];
    }));
  const ca = cited();
  ok('adults: lidocaine cites the BNF (1), articaine the Septanest licence (2), prilocaine the Citanest licence (3), mepivacaine the Scandonest licence (4), bupivacaine its dental label (5)',
    ca['Lidocaine 2%'] === 'ref 1' && ca['Articaine 4%'] === 'ref 2' && ca['Prilocaine 3%'] === 'ref 3' && ca['Mepivacaine 3% plain'] === 'ref 4' && ca['Bupivacaine 0.5%'] === 'ref 5', JSON.stringify(ca));
  const r = refs();
  ok('the reference list runs BNF, Septanest, Citanest, Scandonest, the bupivacaine label, AAPD, then the two SPS pages, in that order',
    ['British National Formulary', 'Septanest', 'Citanest', 'Scandonest', 'Vivacaine', 'American Academy of Pediatric Dentistry', 'Managing interactions', 'Considering interactions']
      .reduce((at, t) => { const i = r.indexOf(t, at); return i === -1 ? Infinity : i; }, 0) !== Infinity);
  ok('prilocaine says it is kept below its licence (600 mg), so the stricter figure is not mistaken for an error', /licence allows up to 600 mg in a healthy adult/.test(r));
  ok('and does not repeat the licence\'s "10 cartridges": ten of 2.2 ml hold 660 mg', !/10 cartridges/.test(r));
  ok('the adrenaline ceilings are labelled conventional limits, not from a UK source', /conventional limits from North American teaching, not from a UK source/.test(r));
  ok('StatPearls, no longer the source of any figure, is no longer listed', !/StatPearls/.test(r));
  ui.group('child');
  const rc = refs(), cc = cited();
  ok('children: lidocaine cites the AAPD (6), articaine and mepivacaine their licences (2, 4), prilocaine the clinical lead, bupivacaine "not for children" on its label (5)',
    cc['Lidocaine 2%'] === 'ref 6' && cc['Articaine 4%'] === 'ref 2' && cc['Mepivacaine 3% plain'] === 'ref 4' &&
    cc['Prilocaine 3%'] === "(clinical lead's figure)" && cc['Bupivacaine 0.5%'] === 'ref 5' &&
    /Bupivacaine 0\.5%\s*not for children/.test(rc), JSON.stringify(cc));
  ok('children: lidocaine cites the AAPD, articaine its licence with the note that it is kept below it',
    /licence allows 7 mg\/kg up to 385 mg from four years; this tool keeps 5 mg\/kg/.test(rc));
  ok('prilocaine in children is shown as the clinical lead\'s figure, with no reference number', /6 mg\/kg, max 400 mg \(clinical lead's figure\)/.test(rc), rc.match(/Prilocaine[^A-Z]*/)?.[0]);
  ok('bupivacaine reads "not for children" among the figures', /Bupivacaine0?\.?5?%?\s*not for children/.test(rc) || /Bupivacaine.{0,20}not for children/.test(rc));
  ok('the group is defined on screen: child means under 12', /Child means under 12/.test(doc.body.textContent));
}

section('Nothing left flagged as unchecked');
{
  const ids = ['lido2adr80', 'artic4adr100', 'artic4adr200', 'prilo3fely', 'mepi3plain', 'bupi05adr200'];
  for (const group of ['adult', 'child']) {
    const { ui, win } = boot();
    ui.weight(group === 'child' ? 25 : 70);
    // the first row is lidocaine; add the rest with a cartridge each (bupivacaine adult only)
    ids.slice(1).forEach((id) => { if (!(group === 'child' && id === 'bupi05adr200')) ui.add(id); });
    if (group === 'child') ui.group('child');
    [...Array(win.state.mix.length).keys()].forEach((i) => ui.plus(i, 1));
    ok(`${group}: every agent in the mix, and no "not yet checked" warning anywhere`, !/Not yet checked/.test(ui.result()) && !/not yet checked/i.test(ui.result()));
  }
}

section('Bupivacaine and children');
{
  const { ui, win, doc } = boot();
  ui.weight(30); ui.group('child');
  const opt = doc.querySelector('#add-agent option[value="bupi05adr200"]');
  ok('in the child calculation bupivacaine cannot be added', opt && opt.disabled && /not for children/.test(opt.textContent));
  ok('its row under "still available" reads "not for children"', /Bupivacaine 0\.5% with adrenaline 1:200,000\s*not for children/.test(ui.result()));
  const b = boot();
  b.ui.weight(30); b.ui.add('bupi05adr200'); b.ui.plus(1, 2); b.ui.group('child');
  const res = b.ui.result();
  ok('switched to Child with bupivacaine already counted: Stop, and why', /Stop/.test(res) && /an agent not for children has been counted/.test(res) &&
    /not recommended for children under twelve/.test(res) && /change the patient to adult if they are twelve or over/.test(res), res.slice(0, 300));
  ok('its working line says not for children rather than a percentage of nothing', /Bupivacaine 0\.5% 11 mg: not for children/.test(res));
  ok('and its child note is shown with the other cautions', /not recommended for children under twelve/.test(b.ui.cautions()));
  b.ui.group('adult');
  ok('back to Adult, it counts normally against its 60 mg (2 mg/kg x 30 kg)', /Bupivacaine 0\.5% 11 of 60 mg = 18%/.test(b.ui.result()), b.ui.result().match(/Bupivacaine[^%]*%/)?.[0]);
}

section('Mepivacaine in children');
{
  const { ui } = boot();
  ui.weight(20); ui.group('child'); ui.add('mepi3plain'); ui.plus(1, 2);
  ok('one cartridge (66 mg) in a 20 kg child is over the licence maximum of 60 mg', /Mepivacaine 3% plain 66 of 60 mg = 110%/.test(ui.result()));
  ok('and the under-four contraindication is shown', /contraindicated below four years of age \(about 20 kg\)/.test(ui.cautions()));
}

/* Pressed at nought, the minus did nothing and looked as if it should. */
section('Plus and minus');
{
  const { ui, doc } = boot();
  ui.weight(70);
  const minus = () => doc.querySelector('[data-minus="0"]'), plus = () => doc.querySelector('[data-plus="0"]');
  ok('with nothing given, the minus is greyed out', minus().disabled);
  plus().focus(); plus().click();
  ok('half a cartridge on, it can be pressed', !minus().disabled);
  ok('and the keyboard is still on the plus, though the row was drawn again', doc.activeElement === plus());
  minus().focus(); minus().click();
  ok('taken off again, it is greyed out, and the keyboard moves to the plus', minus().disabled && doc.activeElement === plus());
}

console.log(`\n${'='.repeat(46)}\n  ${pass} passed, ${fail} failed\n${'='.repeat(46)}\n`);
process.exit(fail ? 1 : 0);
