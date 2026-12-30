// tests/endocarditis.mjs — the endocarditis prophylaxis tool, in jsdom.
//
//   npm install jsdom@30.1.3 --no-save && node tests/endocarditis.mjs
//
// Pins SDCEP's Antibiotic Prophylaxis Against Infective Endocarditis, 2nd edition
// (24 March 2026, updated 16 November 2026): prophylaxis is offered to a high-risk
// patient before an extraction or oral surgery, considered before treatment that
// disturbs the gum margin or the root tip, and never needed for the rest. It is not
// recommended for a patient at moderate risk unless their cardiac team has asked for
// it. Amoxicillin 2 g by mouth, or a macrolide for a penicillin allergy; never
// clindamycin; clarithromycin never with warfarin, a statin, a calcineurin inhibitor
// or pregnancy. A child's dose is by weight, never rounded up, never above the adult's.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'endocarditis', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);

function boot() {
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/endocarditis/',
    beforeParse(win) {
      win.scrollTo = () => {}; win.print = () => { win.printed = (win.printed || 0) + 1; };
      Object.defineProperty(win.navigator, 'serviceWorker', { value: undefined, configurable: true });
      win.addEventListener('error', (e) => errors.push(e.message));
    }
  });
  const win = dom.window, doc = win.document;
  const $ = (sel) => doc.querySelector(sel);
  const click = (sel) => { const el = $(sel); if (!el) throw new Error('no element ' + sel); el.click(); };
  const plain = (s) => s.replace(/[\s\u00a0]+/g, ' ');
  const ui = {
    heart: (id) => click(`[data-heart="${id}"]`), team: () => click('[data-team="1"]'), proc: (id) => click(`[data-proc="${id}"]`),
    set: (k, v) => click(`[data-${k}="${v}"]`), check: (id) => click(`[data-check="${id}"]`),
    weight(t) { const el = $('#kg'); el.value = t; el.dispatchEvent(new win.Event('input', { bubbles: true })); },
    result: () => plain($('#result').textContent), head: () => plain(($('#result .res-head') || {}).textContent || ''),
    sec(title) { const h = [...doc.querySelectorAll('#result .plan-sec h3')].find((x) => x.textContent === title); return h ? plain(h.parentNode.querySelector('ul').textContent) : ''; },
    adult(allergy = 'no') { ui.set('age', 'adult'); ui.set('allergy', allergy); },
    child(kg, allergy = 'no') { ui.set('age', 'child'); ui.weight(String(kg)); ui.set('allergy', allergy); }
  };
  return { win, doc, $, ui, errors, click };
}

section('Who is offered it');
{
  const { ui, $ } = boot();
  ok('asks for the heart condition first', /Select the patient's heart condition/.test(ui.result()));
  ui.heart('valve');
  ok('then the treatment', /Select the planned treatment/.test(ui.result()));
  ok('nothing about the antibiotic until it is needed', $('#card-patient').hidden);
  ui.proc('ext');
  ok('then adult or child', /adult or a child/.test(ui.result()) && !$('#card-patient').hidden);
  ui.set('age', 'adult');
  ok('then the allergy', /allergic to penicillin/.test(ui.result()));
  ui.set('allergy', 'no');
  ok('a replaced valve before an extraction: offer it', ui.head() === 'Offer antibiotic prophylaxis', ui.head());
  ok('amoxicillin 2 g by mouth, once', /Amoxicillin 2 g by mouth, as a single dose: four 500 mg capsules/.test(ui.sec('Prescribe')));
  ok('30 to 60 minutes before, and none afterwards', /30 to 60 minutes before the treatment starts\. No dose is needed afterwards/.test(ui.sec('Prescribe')));
  ok('the risk after an extraction, for the discussion', /1 in 100 after an extraction/.test(ui.sec('Talk it over with the patient')));
}
for (const [id, words] of [['ie', 'is recommended'], ['tavi', 'is recommended'], ['chd', 'is recommended'], ['chd-shunt', 'is recommended'], ['chd-fixed', 'is recommended'], ['vad', 'is recommended'],
  ['clip', 'should be considered'], ['device', 'should be considered'], ['transplant', 'may be considered']]) {
  const { ui } = boot();
  ui.heart(id); ui.proc('surgery'); ui.adult();
  ok(`${id}: offered before oral surgery, and SDCEP's words on it ("${words}")`, ui.head() === 'Offer antibiotic prophylaxis' && ui.sec('Why').includes(`high risk. Prophylaxis ${words}.`), ui.head() + ' | ' + ui.sec('Why'));
}
for (const id of ['scale', 'exam', 'sub', 'clamp', 'endo', 'bands']) {
  const { ui } = boot();
  ui.heart('valve'); ui.proc(id); ui.adult();
  ok(`${id}: considered, not offered outright`, ui.head() === 'Consider antibiotic prophylaxis' && /It is not certain that this treatment raises the risk/.test(ui.sec('Why')), ui.head());
}
for (const id of ['la', 'supra', 'suture', 'xray', 'removable', 'fixed']) {
  const { ui, $ } = boot();
  ui.heart('valve'); ui.proc(id);
  ok(`${id}: not needed, and nothing more is asked`, ui.head() === 'Prophylaxis not needed for this treatment' && $('#card-patient').hidden, ui.head());
}
{
  const { ui } = boot();
  ui.heart('valve'); ui.proc('la'); ui.proc('scale'); ui.proc('ext'); ui.adult();
  ok('the treatment with the highest risk decides', ui.head() === 'Offer antibiotic prophylaxis');
}
for (const id of ['rheumatic', 'degen', 'bicuspid', 'pacemaker', 'hcm']) {
  const { ui, $ } = boot();
  ui.heart(id); ui.proc('ext');
  ok(`${id}: moderate risk, not recommended`, ui.head() === 'Prophylaxis not recommended' && $('#card-patient').hidden && /1 in 50,000/.test(ui.result()), ui.head());
}
{
  const { ui } = boot();
  ui.heart('pacemaker'); ui.proc('ext'); ui.team(); ui.adult();
  ok('unless the cardiac team has asked for it', ui.head() === 'Offer antibiotic prophylaxis' && /cardiac team has asked for prophylaxis, so they are treated as high risk/.test(ui.sec('Why')), ui.head());
  ok('and their choice of antibiotic may be followed', /asked for a different antibiotic, it is acceptable to follow their advice/.test(ui.sec('Check first')));
}
{
  const { ui } = boot();
  ui.heart('other'); ui.proc('ext');
  ok('a coronary stent: no increased risk', ui.head() === 'Prophylaxis not needed' && /coronary stent/.test(ui.result()));
  ui.heart('valve'); ui.adult();
  ok('but a high-risk condition alongside still counts', ui.head() === 'Offer antibiotic prophylaxis');
}
{
  const { ui, $, win } = boot();
  ui.heart('unsure'); ui.proc('ext');
  ok('condition not known: asks whether it is urgent', /Select whether the treatment is urgent/.test(ui.result()) && $('#card-patient h2').textContent === 'Urgency');
  ui.set('urgent', 'no');
  ok('not urgent: find out first', ui.head() === 'Find out the heart condition first' && !ui.sec('Prescribe'));
  ui.set('urgent', 'yes'); ui.adult();
  // SDCEP, emergency patients: ask the cardiac team, look for clinic letters, then make a
  // shared decision. It does not say to assume that the patient is at high risk.
  ok('urgent: decide with the patient, and do not assume high risk', ui.head() === 'Decide with the patient' && !/assumed/.test(ui.result()) && $('#result .result').classList.contains('level-consult'), ui.head());
  ok('asks the cardiac team and looks for a clinic letter first', /cardiac team or GP, in case they can tell you in time/.test(ui.sec('Take advice first')) && /letter from their clinic/.test(ui.sec('Take advice first')));
  ok('gives both risks, for the discussion', /1 in 100 after an extraction/.test(ui.sec('Talk it over with the patient')) && /at moderate risk it is about 1 in 50,000/.test(ui.sec('Talk it over with the patient')), ui.sec('Talk it over with the patient'));
  ok('and what to give if they choose it', /Amoxicillin 2 g by mouth/.test(ui.sec('Prescribe, if they choose to have it')) && !ui.sec('Prescribe'));
  ok('no word of an appointment before, when it is urgent', !/appointment before/.test(ui.result()) && /collect it from a pharmacy and come back/.test(ui.sec('Giving the dose')));
  ok('the copied text says it was urgent', /Heart history: A heart condition, but not known which\./.test(win.__ie.planText()) && /Planned treatment: Extraction\. Urgent\./.test(win.__ie.planText()));
  ui.check('longpen'); ui.check('longmac');
  ok('with neither antibiotic suitable: advice, still for the patient to decide', ui.head() === 'Take advice on the antibiotic' && /Decide with the patient whether to give prophylaxis/.test(ui.result()) && !ui.sec('Prescribe, if they choose to have it'), ui.head());
}

section('Which antibiotic');
{
  const { ui } = boot();
  ui.heart('valve'); ui.proc('ext'); ui.adult('yes');
  const rx = ui.sec('Prescribe');
  ok('penicillin allergy: clarithromycin or azithromycin 500 mg', /Clarithromycin 500 mg by mouth, as a single dose\./.test(rx) && /Or: azithromycin 500 mg by mouth/.test(rx) && !/Amoxicillin/.test(rx), rx);
  ok('never clindamycin', /Do not use clindamycin/.test(rx));
  for (const [c, words] of [['warfarin', 'takes warfarin'], ['statin', 'takes a statin'], ['cni', 'takes tacrolimus or ciclosporin'], ['pregnant', 'is or may be pregnant']]) {
    ui.check(c);
    ok(`${c}: azithromycin only`, /Azithromycin 500 mg/.test(ui.sec('Prescribe')) && !/Clarithromycin 500/.test(ui.sec('Prescribe')) && ui.sec('Check first').includes(`Do not prescribe clarithromycin: the patient ${words}.`), ui.sec('Check first'));
    ui.check(c);
  }
  ui.check('longmac');
  ok('already on a macrolide as well: advice first, and nothing to prescribe', ui.head() === 'Take advice on the antibiotic' && !ui.sec('Prescribe') && /Dental Medicines Advisory Service/.test(ui.sec('Take advice first')) && !ui.sec('Giving the dose'), ui.head());
}
{
  const { ui, $ } = boot();
  ui.heart('valve'); ui.proc('ext'); ui.adult('no');
  ok('the questions about macrolides are asked only when one may be used', !$('[data-check="statin"]') && !!$('[data-check="course"]'));
  ui.check('course'); ok('part-way through a course: replace one dose', /Replace one dose of the course/.test(ui.sec('Check first')));
  ui.check('warfarin'); ok('warfarin with amoxicillin: the INR', /ask for the INR to be monitored/.test(ui.sec('Check first')));
  ui.check('longpen');
  ok('a penicillin every day: a different class', /Clarithromycin|Azithromycin/.test(ui.sec('Prescribe')) && !/Amoxicillin/.test(ui.sec('Prescribe')) && /takes a penicillin every day, so an antibiotic of a different class/.test(ui.sec('Check first')), ui.sec('Prescribe'));
  ok('and the answer about an amoxicillin course no longer counts', !/part-way/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.heart('valve'); ui.proc('ext'); ui.adult('yes'); ui.check('statin'); ui.set('allergy', 'no');
  ok('changing the allergy clears an answer no longer asked', /Amoxicillin 2 g/.test(ui.sec('Prescribe')) && !/statin/.test(ui.result()));
}

section('A child\'s dose');
{
  const { win } = boot(); const d = win.__ie.childDose;
  ok('50 mg/kg to 2 g, 15 mg/kg to 500 mg, rounded down', d(50, 2000, 18) === 900 && d(50, 2000, 40) === 2000 && d(50, 2000, 60) === 2000 && d(15, 500, 18.5) === 277 && d(15, 500, 34) === 500);
}
{
  const { ui, $ } = boot();
  ui.heart('chd'); ui.proc('ext'); ui.set('age', 'child');
  ok('asks for the weight', /Enter the child's weight/.test(ui.result()));
  ui.weight('abc'); ok('refuses what is not a number', /plain number/.test(ui.result()) && $('#kg').getAttribute('aria-invalid') === 'true');
  ui.weight('400'); ok('and a weight that cannot be right', /between 2 and 150 kg/.test(ui.result()));
  ui.weight('18'); ui.set('allergy', 'no');
  ok('18 kg: amoxicillin 900 mg, with the sum shown', /Amoxicillin 900 mg by mouth, as a single dose \(50 mg\/kg for 18 kg, to a maximum of 2 g\)/.test(ui.sec('Prescribe')), ui.sec('Prescribe'));
  ui.set('allergy', 'yes');
  ok('with an allergy: 270 mg of either macrolide', /Clarithromycin 270 mg/.test(ui.sec('Prescribe')) && /azithromycin 270 mg/.test(ui.sec('Prescribe')), ui.sec('Prescribe'));
  ok('interactions are checked in the BNFC', /Check the BNFC/.test(ui.sec('Check first')));
  ui.weight('7,5'); ok('a decimal comma is read', /for 7\.5 kg/.test(ui.sec('Prescribe')), ui.sec('Prescribe'));
}

section('Every heart condition, every treatment, every answer');
{
  const { win } = boot(); const T = win.__ie, wrong = {}; let n = 0, answered = 0;
  const note = (k, d) => { wrong[k] = wrong[k] || d; };
  const hearts = T.HEART.map((h) => h.id), checks = ['longpen', 'longmac', 'course', 'recent', 'warfarin', 'statin', 'cni', 'pregnant', 'qt', 'organ'];
  const heartSets = [[]]; hearts.forEach((a, i) => { heartSets.push([a]); hearts.slice(i + 1).forEach((b) => heartSets.push([a, b])); });
  const checkSets = [[]]; checks.forEach((a, i) => { checkSets.push([a]); checks.slice(i + 1).forEach((b) => checkSets.push([a, b])); });
  const cls = Object.fromEntries(T.HEART.map((h) => [h.id, h.cls]));
  const look = (hs, team, ps, urgent, age, kg, allergy, cs) => {
    T.reset(); const S = T.S();
    hs.forEach((h) => { S.heart[h] = true; }); S.team = team; ps.forEach((p) => { S.procs[p] = true; }); Object.assign(S, { urgent, age, weight: kg, allergy }); cs.forEach((c) => { S.checks[c] = true; });
    const p = T.plan(), at = [hs.join('+'), team && 'team', ps.join('+'), urgent && `urgent ${urgent}`, age, kg && kg + ' kg', `allergy ${allergy}`, cs.join('+')].filter(Boolean).join(', ');
    n++; if (p.empty) return; answered++;
    const lines = [p.sub, ...p.why, ...p.rx, ...p.consult, ...p.checks, ...p.talk, ...p.day, ...p.decline, ...p.everyone].filter(Boolean), t = lines.join(' '), rx = p.rx.join(' ');
    if (/undefined|null|NaN/.test(t + p.headline)) note('broken text', at);
    if (new Set(lines).size !== lines.length) note('the same line twice', at);
    const high = team || hs.some((h) => typeof cls[h] === 'number'), risk = Math.max(...ps.map((x) => T.PROCS.find((q) => q.id === x).risk));
    if (risk === 0 && !/not needed/.test(p.headline)) note('offered for treatment that never needs it', at);
    if (high && risk === 2 && !/^(Offer|Take advice)/.test(p.headline)) note('high risk before surgery, not offered', at);
    if (high && risk === 1 && !/^(Consider|Take advice)/.test(p.headline)) note('high risk before gum treatment, not considered', at);
    if (!high && !hs.includes('unsure') && p.rx.length) note('prescribed for a patient not at high risk', at);
    if (!high && hs.includes('unsure') && urgent === 'yes' && risk > 0 && !/^(Decide with the patient|Take advice)/.test(p.headline)) note('an unknown condition treated as a known one', at);
    if ((p.headline === 'Decide with the patient') !== (!high && hs.includes('unsure') && urgent === 'yes' && risk > 0 && p.rx.length > 0)) note('a shared decision where the guidance is clear', at);
    if (/Amoxicillin (2 g|[\d,]+ mg) by mouth/.test(rx) && (allergy === 'yes' || cs.includes('longpen'))) note('amoxicillin when it cannot be used', at);
    if (/[Cc]larithromycin [\d,]+ mg/.test(rx) && ['warfarin', 'statin', 'cni', 'pregnant'].some((c) => cs.includes(c))) note('clarithromycin when it must not be used', at);
    if (/(larithromycin|zithromycin) [\d,]+ mg/.test(rx) && cs.includes('longmac')) note('a macrolide for a patient already on one', at);
    if (/clindamycin [\d,]+ mg/i.test(t)) note('clindamycin prescribed', at);
    for (const m of rx.matchAll(/(moxicillin|larithromycin|zithromycin) ([\d,]+) mg by mouth/g)) {
      const mg = +m[2].replace(',', ''), cap = m[1] === 'moxicillin' ? 2000 : 500, per = m[1] === 'moxicillin' ? 50 : 15;
      if (mg > cap || (age === 'child' && mg > per * +kg)) note('a dose too high', at + ' ' + m[0]);
    }
    if (p.rx.length && !p.decline.length) note('no word on declining', at);
    const copied = T.planText(); if (!copied.includes(p.headline) || /undefined|NaN/.test(copied)) note('copied text differs', at);
  };
  for (const hs of heartSets) for (const team of [false, true]) for (const ps of [['ext'], ['surgery', 'ext'], ['implant'], ['scale'], ['endo', 'clamp'], ['xray'], ['la', 'ext']])
    for (const urgent of [null, 'yes', 'no']) for (const allergy of ['no', 'yes']) look(hs, team, ps, urgent, 'adult', '', allergy, []);
  for (const cs of checkSets) for (const allergy of ['no', 'yes']) for (const ps of [['ext'], ['scale']]) for (const [age, kg] of [['adult', ''], ['child', '12.5'], ['child', '33.4'], ['child', '70']])
    for (const h of ['valve', 'transplant']) look([h], false, ps, null, age, kg, allergy, cs);
  ok(`${answered.toLocaleString('en-GB')} plans, none contradicting the guidance or itself`, Object.keys(wrong).length === 0 && answered > 10000, JSON.stringify(wrong));
}

section('Page');
{
  const { ui, win, doc, $, errors } = boot();
  ui.heart('valve'); ui.proc('ext'); ui.adult('yes'); ui.check('statin');
  const t = win.__ie.planText();
  ok('the copied text says what the plan rests on', /Heart history: Replaced heart valve/.test(t) && /Planned treatment: Extraction\./.test(t) && /Patient: adult; allergic to penicillin; a statin\./.test(t), t.slice(0, 500));
  ok('with the date the guidance was checked, and no version number', /Guidance last checked 30 December 2026\.$/.test(t) && !/v\d+\.\d/.test(t));
  ok('the printed page says it too', /Heart history: Replaced heart valve/.test($('.res-basis').textContent));
  ok('the page shows the same date', $('#checked').textContent === '30 December 2026' && /Checked against references 1 and 2 on 30 December 2026/.test(doc.body.textContent));
  $('#print').click(); ok('Print prints', win.printed === 1);
  $('#clear').click();
  ok('one tap on Clear only arms it', /Offer/.test(ui.result()) && /Tap again/.test($('#clear').textContent));
  $('#clear').click();
  ok('a second tap clears everything', /Select the patient's heart condition/.test(ui.result()) && !$('[aria-pressed="true"]') && $('#card-patient').hidden);
  const refs = [...$('.sources ol.refs').querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' '));
  ok('three numbered sources, led by SDCEP 2026, with NICE CG64', refs.length === 3 && /2nd ed\. Dundee: SDCEP; 2026 Mar 24 \[updated 2026 Nov 16/.test(refs[0]) && /CG64/.test(refs[1]), refs[0]);
  ok('the page stores nothing', !/localStorage|sessionStorage|indexedDB/.test(html.replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('no script errors', errors.length === 0, errors.join(' | '));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
