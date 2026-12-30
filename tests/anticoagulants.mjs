// tests/anticoagulants.mjs — the anticoagulants and antiplatelets planner, in jsdom.
//
//   npm install jsdom@30.1.3 --no-save && node tests/anticoagulants.mjs
//
// Pins the plan to SDCEP's Management of Dental Patients Taking Anticoagulants
// or Antiplatelet Drugs (2nd edition, 2022): procedures unlikely to bleed are
// treated without interruption; for procedures likely to bleed, DOACs are left
// alone at low risk and timed around a higher-risk procedure (twice-daily drugs
// miss the morning dose, once-daily drugs wait until 4 hours after haemostasis);
// warfarin turns on an INR of 4 measured within 24 (or 72, stable) hours; a
// prophylactic LMWH is left alone and a treatment dose goes to the prescriber;
// antiplatelets are never interrupted; an anticoagulant with an antiplatelet,
// a listed condition or medicine, or a patient whose anticoagulation must not be
// interrupted sends the clinician to take advice instead of an answer.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'anticoagulants', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);

function boot() {
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/anticoagulants/',
    beforeParse(win) {
      win.scrollTo = () => {}; win.print = () => {};
      Object.defineProperty(win.navigator, 'serviceWorker', { value: undefined, configurable: true });
      win.addEventListener('error', (e) => errors.push(e.message));
    }
  });
  const win = dom.window, doc = win.document;
  const $ = (sel) => doc.querySelector(sel);
  const click = (sel) => { const el = $(sel); if (!el) throw new Error('no element ' + sel); el.click(); };
  const ui = {
    drug: (id) => click(`[data-drug="${id}"]`),
    proc: (id) => click(`[data-proc="${id}"]`),
    pt: (id) => click(`[data-pt="${id}"]`),
    riva: (v) => click(`[data-riva="${v}"]`),
    edox: (v) => click(`[data-edox="${v}"]`),
    lmwh: (v) => click(`[data-lmwh="${v}"]`),
    inrWhen: (v) => click(`[data-inrwhen="${v}"]`),
    inr(v) { const i = $('#inr'); i.value = String(v); i.dispatchEvent(new win.Event('input', { bubbles: true })); },
    result: () => $('#result').textContent.replace(/\s+/g, ' '),
    head: () => ($('#result .res-head') || {}).textContent || '',
    plan: () => win.__ac.plan()
  };
  return { win, doc, $, ui, errors };
}

section('Before anything is chosen');
{
  const { ui } = boot();
  ok('asks for the medication first', /Select the patient's medication/.test(ui.result()));
  ui.drug('apixaban');
  ok('then for the procedure', /Select the planned procedure/.test(ui.result()));
}

section('Procedures unlikely to cause bleeding');
{
  const { ui } = boot();
  ui.drug('warfarin'); ui.proc('resto-supra');
  ok('are treated without interrupting medication, whatever the drug', ui.head() === 'Treat without interrupting medication', ui.head());
  ok('with no INR demanded for a supragingival restoration', !/Check the INR/.test(ui.result()));
  ui.proc('la-idb');
  ok('an inferior dental block stays in this group', ui.head() === 'Treat without interrupting medication');
  ok('but on warfarin it carries the INR caveat for an unstable patient',
    /check the INR first and give the block only if it is below 4/.test(ui.result()));
  ok('and the advice to prefer infiltration where it will work', /prefer it to a regional block/.test(ui.result()));
}

section('DOACs');
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('simple-ext');
  ok('a low-risk procedure: no interruption', ui.head() === 'Treat without interrupting medication', ui.head());
  ok('with sutures and packing strongly considered', /Strongly consider packing the socket and suturing/.test(ui.result()));
  ok('and paracetamol rather than an NSAID afterwards', /paracetamol for pain/.test(ui.result()));
  ui.proc('flap');
  ok('a higher-risk procedure: adjust the dose', ui.head() === 'Adjust the dose on the day', ui.head());
  ok('apixaban (twice daily): miss the morning dose, take the evening dose',
    /Miss the morning dose of apixaban on the day of treatment\. Take the usual evening dose/.test(ui.result()));
  ok('but no earlier than 4 hours after bleeding has stopped',
    /Take the usual evening dose, but no earlier than 4 hours after bleeding has stopped/.test(ui.result()));
  ok('and back to the usual schedule the next day, missing no further doses',
    /From the next day, take every dose as usual\. Do not miss further doses/.test(ui.result()));
  ok('with a call to the practice if bleeding starts again', /If bleeding starts again, before or after the dose is taken, contact the practice/.test(ui.result()));
  ok('and the urgent case: later in the day if the morning dose was already taken',
    /already taken a morning dose, carry it out later in the day where possible/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('simple-ext'); ui.pt('vte');
  ok('after a recent DVT or PE: wait for the standard dose before bleeding treatment',
    /higher dose for the first 1 to 3 weeks/.test(ui.result()) && /until they are on the standard dose/.test(ui.result()));
  ui.proc('simple-ext'); ui.proc('flap');
  ok('and no dose change for a higher-risk procedure, so no urgent-dose note either',
    ui.head() === 'Seek advice before treating' && !/already taken a morning dose/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('rivaroxaban'); ui.riva('pm'); ui.proc('flap');
  ok('an evening once-daily dose has no morning dose to worry about', !/already taken a morning dose/.test(ui.result()));
  ok('a flap procedure may be judged less invasive', /may be treated as low risk/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('rivaroxaban'); ui.proc('complex-ext');
  ok('once-daily rivaroxaban asks when it is taken before advising', /Select when the patient takes rivaroxaban/.test(ui.result()));
  ui.riva('am');
  ok('morning dose: delay until 4 hours after bleeding has stopped',
    /Delay the morning dose of rivaroxaban until 4 hours after bleeding has stopped/.test(ui.result()));
  ui.riva('pm');
  ok('evening dose: as usual, but no earlier than 4 hours after haemostasis',
    /Take the usual evening dose of rivaroxaban, but no earlier than 4 hours after bleeding has stopped/.test(ui.result()));
  ui.riva('bd');
  ok('twice-daily rivaroxaban is outside the standard advice, so take advice', ui.head() === 'Seek advice before treating' &&
    /assumes once-daily dosing/.test(ui.result()), ui.head());
}
{
  const { ui } = boot();
  ui.drug('edoxaban'); ui.proc('biopsy'); ui.edox('am');
  ok('edoxaban follows the once-daily rule', /Delay the morning dose of edoxaban until 4 hours/.test(ui.result()));
  ok('and erythromycin is flagged for a dose discussion if prescribed', /Erythromycin raises edoxaban levels/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('dabigatran'); ui.proc('flap'); ui.pt('valve');
  ok('a metal valve: no missed dose, take advice instead', ui.head() === 'Seek advice before treating' &&
    /must not be interrupted, so do not ask them to miss or delay a dose/.test(ui.result()) &&
    !/Miss the morning dose/.test(ui.result()), ui.result().slice(0, 300));
}

section('Warfarin and the INR');
{
  const { ui } = boot();
  ui.drug('warfarin'); ui.proc('simple-ext');
  ok('no INR yet: check it first', ui.head() === 'Check the INR before treating' && /ideally within 24 hours/.test(ui.result()), ui.head());
  ui.inr('2.6');
  ok('an INR without a date asks when it was measured', /Select when the INR was measured/.test(ui.result()));
  ui.inrWhen('24h');
  ok('2.6 in the last 24 hours: treat without interrupting', ui.head() === 'Treat without interrupting medication' && /The INR is 2.6, which is below 4/.test(ui.result()), ui.result().slice(0, 200));
  ui.inrWhen('72h');
  ok('72 hours with a stable INR is still acceptable', ui.head() === 'Treat without interrupting medication');
  ui.inrWhen('old');
  ok('older, or unstable: recheck', ui.head() === 'Check the INR before treating' && /Recheck the INR/.test(ui.result()));
  ui.inrWhen('24h'); ui.inr('3.9');
  ok('3.9 is still below the threshold', ui.head() === 'Treat without interrupting medication');
  ui.inr('4');
  ok('4.0 delays invasive treatment', ui.head() === 'Delay invasive treatment' && /If treatment is urgent, refer the patient to secondary care/.test(ui.result()), ui.head());
  ok('and the anticoagulation service or GP is told', /Tell the patient's anticoagulation service or GP/.test(ui.result()));
  ui.inr('4.8'); ui.proc('flap');
  ok('and so does 4.8 for a higher-risk procedure', ui.head() === 'Delay invasive treatment');
  ui.inr('abc');
  ok('a non-number is refused, not guessed', /Enter the INR as a number/.test(ui.result()));
  ui.inr('2,4');
  ok('a decimal comma is read as a point', ui.head() === 'Treat without interrupting medication', ui.head());
  ok('metronidazole and miconazole are flagged for prescribing',
    /Metronidazole markedly increases/.test(ui.result()) && /Miconazole, including the oral gel/.test(ui.result()));
}

section('Low molecular weight heparins');
{
  const { ui } = boot();
  ui.drug('enoxaparin'); ui.proc('simple-ext');
  ok('dose not stated: take advice', ui.head() === 'Seek advice before treating' && /prophylactic or a treatment dose/.test(ui.result()));
  ui.lmwh('proph');
  ok('prophylactic: treat without interrupting', ui.head() === 'Treat without interrupting medication', ui.head());
  ui.lmwh('treat');
  ok('treatment dose: ask the prescriber', ui.head() === 'Seek advice before treating' && /treatment dose/.test(ui.result()));
}

section('Antiplatelets');
{
  const { ui } = boot();
  ui.drug('aspirin'); ui.proc('flap');
  ok('aspirin alone: never interrupted, even for a higher-risk procedure', ui.head() === 'Treat without interrupting medication', ui.head());
  ok('local measures rather than routine packing and sutures', /Use local measures to stop bleeding as needed/.test(ui.result()) &&
    !/Strongly consider packing/.test(ui.result()));
  ui.drug('clopidogrel');
  ok('dual antiplatelet therapy: still not interrupted', ui.head() === 'Treat without interrupting medication');
  ok('but prolonged bleeding is expected, and packing and sutures come back', /Dual antiplatelet therapy prolongs bleeding/.test(ui.result()) &&
    /Strongly consider packing/.test(ui.result()));
}

section('Combinations and patient factors');
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.drug('clopidogrel'); ui.proc('simple-ext');
  ok('an anticoagulant with an antiplatelet: take advice', ui.head() === 'Seek advice before treating' &&
    /written advice from the patient's cardiologist/.test(ui.result()), ui.head());
  ok('noting that a short combination course may allow treatment to wait', /only 3 to 4 weeks/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('warfarin'); ui.drug('dalteparin'); ui.proc('simple-ext'); ui.inr('2.5'); ui.inrWhen('24h'); ui.lmwh('proph');
  ok('two anticoagulants (bridging): take advice', ui.head() === 'Seek advice before treating' && /bridging/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('simple-ext'); ui.pt('liver');
  ok('liver disease: ask the GP or specialist first', ui.head() === 'Seek advice before treating' && /liver disease/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('simple-ext'); ui.pt('ssri');
  ok('an SSRI: a caution, with the prescriber to ask if more is needed',
    ui.head() === 'Treat without interrupting medication' && /SSRIs or SNRIs/.test(ui.result()) && /If you need more information, ask the prescriber/.test(ui.result()), ui.head());
}
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('simple-ext'); ui.pt('bleedhx'); ui.pt('remote'); ui.pt('timelimited');
  ok('bleeding history, distance and a set course are cautions, not a refusal', ui.head() === 'Treat without interrupting medication');
  ok('each is named', /Prolonged bleeding in the past/.test(ui.result()) && /long way from emergency care/.test(ui.result()) &&
    /delay it until the course has finished where possible/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('warfarin'); ui.proc('flap'); ui.inr('5'); ui.inrWhen('24h'); ui.drug('aspirin');
  ok('a high INR outranks the advice to consult', ui.head() === 'Delay invasive treatment');
}

section('A dose change is never an instruction while advice is still to be taken');
{
  const { ui, win } = boot();
  ui.drug('apixaban'); ui.drug('aspirin'); ui.proc('flap');
  const t = win.__ac.planText();
  ok('an anticoagulant with an antiplatelet: the timing depends on the advice', ui.head() === 'Seek advice before treating' &&
    /Only if the advice agrees, tell the patient/.test(ui.result()) && /Only if the advice agrees, tell the patient:/.test(t) && !/\nTell the patient:/.test(t), t);
}
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('flap');
  ok('with nothing to ask about, it is an instruction', !/Only if the advice agrees/.test(ui.result()) && /Tell the patient/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('warfarin'); ui.drug('apixaban'); ui.proc('flap'); ui.inr('4.6'); ui.inrWhen('24h');
  ok('an INR of 4 or above: no dose instruction for a day that is put off', ui.head() === 'Delay invasive treatment' && !/Miss the morning dose/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('flap'); ui.pt('valve'); ui.pt('vte'); ui.pt('cardioversion');
  ok('what the patient has reads as a sentence', /The patient has a prosthetic metal heart valve, has had a pulmonary embolism or deep vein thrombosis in the last 3 months and is anticoagulated for cardioversion\. Anticoagulation must not be interrupted/.test(ui.result()), ui.result().slice(0, 500));
}

section('Every combination of one or two drugs');
{
  const { win } = boot();
  const drugs = win.DRUGS.map((d) => d.id), sets = [];
  drugs.forEach((a, i) => { sets.push([a]); drugs.slice(i + 1).forEach((b) => sets.push([a, b])); });
  const vka = ['warfarin', 'acenocoumarol', 'phenindione'], lmwh = ['dalteparin', 'enoxaparin', 'tinzaparin'];
  const wrong = {}; let answered = 0; const note = (k, d) => { wrong[k] = wrong[k] || d; };
  for (const set of sets) for (const proc of ['la-idb', 'simple-ext', 'flap']) for (const pt of [null, ...win.PATIENT.map((x) => x.id)])
    for (const riva of set.includes('rivaroxaban') ? ['am', 'pm', 'bd'] : [null]) for (const edox of set.includes('edoxaban') ? ['am', 'pm'] : [null])
      for (const [inr, when] of set.some((d) => vka.includes(d)) ? [['', null], ['2.5', '24h'], ['3.9', 'old'], ['4', '24h']] : [['', null]])
        for (const dose of set.some((d) => lmwh.includes(d)) ? ['proph', 'treat', 'unsure', null] : [null]) {
          win.reset(); const S = win.S;
          set.forEach((d) => { S.drugs[d] = true; }); S.procs[proc] = true; if (pt) S.patient[pt] = true;
          Object.assign(S, { rivaTime: riva, edoxTime: edox, inr, inrWhen: when, lmwhDose: dose });
          const r = win.plan(), at = [set.join('+'), proc, pt, riva, edox, inr && `INR ${inr} ${when}`, dose].filter(Boolean).join(', ');
          if (r.empty) continue; answered++;
          const lines = [r.sub, ...r.consult, ...r.before, ...r.day, ...r.during, ...r.cautions, ...r.after, ...r.prescribing].filter(Boolean), t = lines.join(' ');
          const change = r.day.some((x) => /^(Miss|Delay)/.test(x));
          if (/undefined|null|NaN|ssris|snris|nsaids/.test(t)) note('broken text', at);
          if (new Set(lines).size !== lines.length) note('the same line twice', at);
          if (change && r.consult.length && !r.dayIfAgreed) note('take advice first, yet an instruction to change a dose', at);
          if (r.level !== 'consult' && r.level !== 'adjust' && r.day.length) note('a dose instruction under a plan that has none', at);
          if (r.level === 'adjust' && !r.day.length) note('adjust the dose, with no instruction', at);
          if (S.patient.valve && change) note('a dose change with a metal valve', at);
          if (set.every((d) => win.DRUGS.find((x) => x.id === d).cls === 'ap') && proc !== 'la-idb' && !(pt && win.PATIENT.find((x) => x.id === pt).grp === 'cond') && r.level !== 'ok') note('antiplatelets alone not treated through', at);
        }
  ok(`${answered.toLocaleString('en-GB')} plans, none contradicting itself`, Object.keys(wrong).length === 0 && answered > 8000, JSON.stringify(wrong));
}

section('If you prescribe');
{
  const { ui } = boot();
  ui.drug('apixaban'); ui.proc('bpe');
  ok('carbamazepine is to be avoided with apixaban, dabigatran or rivaroxaban', /Avoid it with apixaban, dabigatran or rivaroxaban/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('clopidogrel'); ui.proc('bpe');
  ok('omeprazole and fluconazole are to be avoided with clopidogrel', /Fluconazole and omeprazole may reduce it too, and should be avoided/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('warfarin'); ui.proc('bpe');
  ok('fluconazole raises the INR to a clinically important degree', /Fluconazole also causes a clinically important rise in the INR/.test(ui.result()));
  ok('metronidazole and other antibiotics: tell the patient and the anticoagulation service', /Metronidazole/.test(ui.result()) && /anticoagulation service/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('ticagrelor'); ui.proc('bpe');
  ok('ticagrelor: clarithromycin and carbamazepine to be avoided', /Clarithromycin raises ticagrelor levels/.test(ui.result()) && /Carbamazepine lowers ticagrelor levels/.test(ui.result()));
}
{
  const { ui, $ } = boot();
  ui.drug('warfarin');
  ok('the INR question explains what stable means', /no weekly monitoring and no reading above 4 in the last 2 months/.test($('#drug-detail').textContent));
}

section('Sources');
{
  const { $ } = boot();
  const refs = [...document_refs($)];
  ok('the sources are numbered and name the 2nd edition (2022)', refs.length === 3 && /2nd ed\. Dundee: SDCEP; 2022/.test(refs[0]));
  ok('with section numbers for what each part of the tool rests on', /Section 5/.test(refs[0]) && /Section 9/.test(refs[0]));
  ok('and a link to the guidance', !!$('.sources a[href="https://www.sdcep.org.uk/published-guidance/anticoagulants-and-antiplatelets/"]'));
}
function document_refs($) { return [...$('.sources ol.refs').querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' ')); }

section('Page');
{
  const { ui, win, doc, errors } = boot();
  ui.drug('apixaban'); ui.proc('flap');
  const t = win.__ac.planText();
  ok('the copied plan carries the headline and the dose instruction', /Adjust the dose on the day/.test(t) && /Miss the morning dose of apixaban/.test(t));
  ok('and the date the guidance was checked, with no version number', /Guidance last checked 24 December 2026\.$/.test(t) && !/v\d+\.\d/.test(t) && doc.querySelector('#checked').textContent === '24 December 2026', t.slice(-160));
  doc.querySelector('#clear').click();
  ok('one tap on Clear only arms it', !/Select the patient/.test(ui.result()) && /Tap again/.test(doc.querySelector('#clear').textContent));
  ok('the pinned answer shows while the plan is out of view', !!doc.querySelector('.peek') && /\S/.test(doc.querySelector('.peek-v').textContent));
  doc.querySelector('#clear').click();
  ok('a second tap clears everything', /Select the patient's medication/.test(ui.result()) && !doc.querySelector('[aria-pressed="true"]'));
  ok('the page stores nothing', !/localStorage|sessionStorage|indexedDB/.test(html.replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('no script errors', errors.length === 0, errors.join(' | '));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
