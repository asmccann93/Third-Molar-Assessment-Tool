// tests/extraction-problems.mjs — problems after an extraction, in jsdom.
//
//   npm install jsdom@30.1.3 --no-save && node tests/extraction-problems.mjs
//
// Pins SDCEP's Management of Acute Dental Problems, 2nd edition (2026), and Drug
// Prescribing for Dentistry: pressure for 20 minutes, twice, but once only with a
// blood thinner; saline and never chlorhexidine in a dry socket, and no antibiotic for
// it; an antibiotic for an infection only when it is spreading, the patient is unwell
// or immunocompromised; 999 for the airway, sepsis or a stroke. With them: an
// antibiotic for an opening into the sinus (FGDP and RCS England, 2020), referral of a
// nerve injury not recovered at a month (Sheffield), and urgent referral of a socket
// not healing at 3 weeks with no cause (Dental Update, 2026).
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'extraction-problems', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);

function boot() {
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/extraction-problems/',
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
    problem: (id) => click(`[data-problem="${id}"]`), tick: (...ids) => ids.forEach((id) => click(`[data-tick="${id}"]`)),
    one: (k, v) => click(`[data-one-${k}="${v}"]`),
    result: () => plain($('#result').textContent), head: () => plain(($('#result .res-head') || {}).textContent || ''),
    level: () => (($('#result .result') || {}).className || '').replace(/.*level-/, ''),
    sec(title) { const h = [...doc.querySelectorAll('#result .plan-sec h3')].find((x) => x.textContent.indexOf(title) === 0); return h ? plain([...h.parentNode.querySelectorAll('li')].map((l) => l.textContent).join(' | ')) : ''; },
    links: () => [...doc.querySelectorAll('.plan-links a')].map((a) => a.getAttribute('href')),
    row: (id) => plain($(`[data-tick="${id}"]`).textContent)
  };
  return { win, doc, $, ui, errors };
}

section('Bleeding');
{
  const { ui, $ } = boot();
  ok('asks for the problem first', /Choose the problem/.test(ui.result()) && $('#card-detail').hidden);
  ui.problem('bleeding');
  ok('one tap gives a plan', ui.head() === 'Pressure first, then find the source', ui.head());
  ok('20 minutes on damp gauze, sitting up, without checking', /20 minutes/.test(ui.sec('If they are on the phone')) && /dampened with water/.test(ui.sec('If they are on the phone')) && /do not check it/.test(ui.sec('If they are on the phone')));
  ok('twice, for a patient on no blood thinner', /do it once more\. If that fails, see them straight away/.test(ui.sec('If they are on the phone')));
  ok('then a dressing and sutures', /oxidised cellulose or a collagen sponge/.test(ui.sec('When you see them')) && /Suture/.test(ui.sec('When you see them')));
  ok('no ibuprofen or aspirin for pain while it bleeds', /Avoid ibuprofen and aspirin/.test(ui.sec('Check')));
  ui.tick('thinner');
  ok('a blood thinner: once only', /Do this once only/.test(ui.sec('If they are on the phone')) && !/once more/.test(ui.result()));
  ok('which they keep taking', /should keep taking the blood thinner/.test(ui.sec('Check')) && ui.links().includes('/anticoagulants/'));
  ui.tick('late'); ok('days later: look for infection', /can mean infection/.test(ui.sec('Check')));
  ui.tick('child'); ok('a child: consider an underlying cause', /underlying cause/.test(ui.sec('Check')));
  ui.tick('heavy'); ok('heavy, or faint: hospital, and 999', ui.level() === 'stop' && /send the patient to hospital/.test(ui.head()) && /Call 999/.test(ui.result()));
}
{ const { ui } = boot(); ui.problem('bleeding'); ui.tick('disorder'); ok('a bleeding disorder: once only, and their team', /Do this once only/.test(ui.result()) && /the same day/.test(ui.sec('Check'))); }

section('Pain');
{
  const { ui, $ } = boot();
  ui.problem('pain'); ok('asks what you find', /Select what you find/.test(ui.result()));
  ui.one('find', 'dry');
  ok('dry socket', ui.head() === 'Dry socket' && /usually within 10 days/.test(ui.result()));
  ok('rinsed with saline, and never chlorhexidine', /Rinse the socket with sterile saline/.test(ui.sec('Treat')) && /Do not use chlorhexidine in the socket/.test(ui.sec('Treat')));
  ok('no antibiotic, with SDCEP\'s exceptions', /Do not prescribe an antibiotic, unless infection is spreading, the patient is unwell with it, or their immune system is weakened/.test(ui.sec('Treat')));
  ok('reviewed in 24 to 48 hours', /24 to 48 hours/.test(ui.sec('Review')));
  ok('paracetamol 4 g a day at most, ibuprofen 400 mg, with who must not have it', /no more than 4 g in 24 hours/.test(ui.sec('Pain relief')) && /Ibuprofen 400 mg/.test(ui.sec('Pain relief')) && /reacted to aspirin/.test(ui.sec('Pain relief')) && /pregnant/.test(ui.sec('Pain relief')));
  ui.one('find', 'normal'); ok('a normal socket: other causes', /rule out another cause/.test(ui.head()) && /neighbouring tooth/.test(ui.sec('Look for')));
  ui.one('find', 'fracture'); ok('a changed bite: the on-call team, today', ui.level() === 'stop' && ui.head() === 'Suspect a fractured jaw' && /on-call oral and maxillofacial surgery team today/.test(ui.result()));
  ui.one('find', 'infect'); ok('signs of infection: assessed as an infection, emergency signs first', $('[data-problem="swelling"]').getAttribute('aria-pressed') === 'true' && !!$('[data-tick="airway"]'));
}

section('Swelling or infection');
{
  const { ui, $ } = boot();
  ui.problem('swelling');
  ok('nothing spreading: drain it, no antibiotic', ui.head() === 'Drain it. No antibiotic is needed yet' && !ui.sec('Prescribe') && !$('[data-tick="pen"]'), ui.head());
  ok('cellulitis is not cut into', /Do not cut into a firm, diffuse swelling \(cellulitis\)/.test(ui.sec('Treat')));
  ok('and endocarditis prophylaxis is checked first', /endocarditis prophylaxis/.test(ui.sec('Treat')) && ui.links().includes('/endocarditis/'));
  ui.tick('face');
  ok('spreading: an antibiotic', ui.head() === 'Drain it, and prescribe an antibiotic' && /Phenoxymethylpenicillin 500 mg \(two 250 mg tablets\) four times a day, for 5 days/.test(ui.sec('Prescribe')), ui.sec('Prescribe'));
  ok('or amoxicillin 500 mg three times a day', /amoxicillin 500 mg three times a day, for 5 days/.test(ui.sec('Prescribe')));
  ok('marked facial swelling: phone the on-call team', /If the facial swelling is marked, phone the on-call/.test(ui.sec('Take advice the same day')));
  ok('reviewed at 3 days, and stopped if settled', /about 3 days/.test(ui.sec('Review')) && /can stop/.test(ui.sec('Review')));
  ui.tick('pen');
  ok('penicillin allergy: metronidazole 400 mg three times a day, no alcohol', /Metronidazole 400 mg three times a day, for 5 days\. No alcohol during the course, or for 48 hours/.test(ui.sec('Prescribe')) && !/enicillin 500|amoxicillin/.test(ui.sec('Prescribe')), ui.sec('Prescribe'));
  ui.tick('warfarin');
  ok('and warfarin: ask, not metronidazole', /Ask a pharmacist/.test(ui.sec('Prescribe')) && !/Metronidazole 400/.test(ui.sec('Prescribe')), ui.sec('Prescribe'));
  ui.tick('pen'); ok('warfarin with a penicillin: the INR', /INR/.test(ui.sec('Prescribe')) && /Phenoxymethylpenicillin/.test(ui.sec('Prescribe')));
  ui.tick('child'); ok('under 18: these are not their doses', /under 18, and these are adult doses\. Use the BNFC/.test(ui.sec('Prescribe')));
  ui.tick('face'); ok('no longer spreading: the antibiotic and its questions go', !ui.sec('Prescribe') && !$('[data-tick="pen"]'));
  ui.tick('face'); ok('and their answers with them', !/INR|under 18/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.problem('swelling'); ui.tick('immune');
  ok('immunocompromised alone: consider one', ui.head() === 'Drain it, and consider an antibiotic' && /lowers the threshold/.test(ui.result()), ui.head());
  ui.tick('unwell'); ok('unwell: prescribe, and take advice', ui.head() === 'Drain it, and prescribe an antibiotic' && /patient is unwell with the infection, phone/.test(ui.sec('Take advice')));
}
for (const [id, head] of [['airway', 'Emergency: call 999'], ['sepsis', 'Emergency: call 999'], ['deep', 'Emergency: send the patient to hospital now'], ['trismus', 'Emergency: send the patient to hospital now']]) {
  const { ui, $ } = boot();
  ui.problem('swelling'); ui.tick('face'); ui.tick(id);
  ok(`${id}: ${head}`, ui.head() === head && ui.level() === 'stop' && !ui.sec('Prescribe') && !$('[data-tick="pen"]'), ui.head());
}
{
  const { ui } = boot(); ui.problem('swelling'); ui.tick('sepsis');
  ok('sepsis: oxygen, and flat if they feel faint', /Give high-flow oxygen, and stay with them\. Lay them flat if they feel faint/.test(ui.result()) && !/upright/.test(ui.result()));
  ui.tick('airway'); ok('the airway at risk: upright, never flat', /Keep them sitting upright/.test(ui.result()) && !/flat/.test(ui.result()));
}

section('Numbness');
{
  const { ui } = boot();
  ui.problem('numb'); ok('asks how long', /how long it is since/.test(ui.result()));
  ui.one('when', 'early'); ok('and whether it is coming back', /coming back/.test(ui.result()));
  ui.one('back', 'yes'); ok('under a month and recovering: review at a month', /refer if it is not back to normal at 1 month/.test(ui.head()) && ui.level() === 'adjust');
  ui.one('back', 'no'); ok('under a month and not recovering: refer early', ui.head() === 'Examine it now, and refer early');
  ui.one('when', 'late'); ui.one('back', 'yes'); ok('a month or more, even if improving: refer now', ui.head() === 'Refer to a specialist unit now', ui.head());
  ok('the nerves by name', /inferior alveolar nerve/.test(ui.result()) && /lingual nerve/.test(ui.result()) && !/tongue nerve|dental nerve/i.test(ui.result()));
  ok('tests, and the other side', /Test light touch, sharp and blunt, and two-point discrimination, and compare the other side/.test(ui.sec('Examine and record')));
  // Aiden asked on 31 December 2026 for this line to say only that. Do not add to it without asking him.
  ok('tell the patient what has happened, and no more than that', /what has happened/.test(ui.sec('Tell the patient')) && !/sorry|what will happen next|Record what you said/i.test(ui.result()));
  ui.one('when', 'early'); ui.tick('burn'); ok('burning or painful: refer now, whatever else', ui.head() === 'Refer to a specialist unit now');
  ui.tick('press'); ok('a root on the nerve: urgently, by phone', ui.head() === 'Refer urgently, by phone' && ui.level() === 'stop' && /A root or a piece of bone/.test(ui.sec('Why it cannot wait')) && !/has been cut/.test(ui.result()));
  ui.tick('cut'); ok('a cut nerve too', /cut may need to be repaired/.test(ui.sec('Why it cannot wait')));
  ui.tick('stroke'); ok('signs of a stroke come before everything', ui.head() === 'Emergency: call 999' && /stroke/.test(ui.result()));
}

section('Opening into the sinus');
{
  const { ui, doc } = boot();
  ui.problem('sinus'); ok('asks how wide', /how wide/.test(ui.result()));
  ok('and warns against the nose-blowing test where it is asked', /Do not ask the patient to blow against a pinched nose/.test(doc.querySelector('#card-detail').textContent));
  ui.one('size', 'small'); ok('under 5 mm: close it, and check within 2 weeks', ui.head() === 'Close it now, and check it within 2 weeks' && /figure-of-eight/.test(ui.sec('Treat')));
  ok('with an antibiotic to prevent sinusitis', /Phenoxymethylpenicillin 500 mg four times a day, for 5 days/.test(ui.sec('Prescribe')));
  ok('a decongestant for 7 days at most, with its cautions', /no more than 7 days\. Check the BNF first if they have high blood pressure, heart disease or diabetes, or take an antidepressant/.test(ui.sec('Prescribe')));
  ui.tick('pen'); ok('penicillin allergy: doxycycline 200 mg then 100 mg, or clarithromycin', /Doxycycline 200 mg on the first day, then 100 mg once a day for 4 more days\. Not in pregnancy or breastfeeding, or under 12/.test(ui.sec('Prescribe')) && /clarithromycin 500 mg twice a day, for 5 days/.test(ui.sec('Prescribe')) && !/Phenoxymethyl/.test(ui.result()), ui.sec('Prescribe'));
  ui.one('size', 'large'); ok('5 mm or more: a specialist within 24 to 48 hours', ui.head() === 'Refer urgently, by phone' && /24 to 48 hours/.test(ui.result()));
  ui.tick('old'); ok('open for over a week: refer, not as an emergency', ui.head() === 'Refer to oral surgery' && ui.level() === 'consult' && !ui.sec('Prescribe'));
  ui.tick('sinusitis'); ok('with signs of sinusitis: treat it', /for the sinusitis/.test([...doc.querySelectorAll('#result h3')].map((h) => h.textContent).join()));
  ui.tick('root'); ok('a root in the sinus: urgently, and not searched for', ui.head() === 'Refer urgently, by phone' && /Do not search for the root/.test(ui.result()));
}

section('Socket not healing');
{
  const { ui } = boot();
  ui.problem('healing'); ok('asks how long', /how long it is since/.test(ui.result()));
  ui.one('weeks', 'under3'); ok('under 3 weeks: a cause, and seen again', /see them again at 3 weeks/.test(ui.head()) && ui.level() === 'adjust');
  ui.one('weeks', 'mid'); ok('3 weeks and no cause: urgently', ui.head() === 'Find the cause, or refer urgently' && ui.level() === 'stop' && /Cancer can look like/.test(ui.result()));
  ui.tick('drug'); ok('an MRONJ drug, before 8 weeks: review', /refer if it has not healed by 8 weeks/.test(ui.head()) && ui.links().includes('/mronj/') && /Do not stop or change the drug/.test(ui.result()));
  ui.tick('bone'); ok('or refer sooner, if bone is showing and it is not healing', ui.head() === 'Suspect MRONJ: refer' && /Do not wait for 8 weeks/.test(ui.result()));
  ui.one('weeks', 'under3'); ok('bone showing in the first 3 weeks: seen again at 3', /See them again at 3 weeks\. If bone is still showing then, refer/.test(ui.sec('Review')), ui.sec('Review'));
  ui.tick('bone'); ui.one('weeks', 'over8'); ok('after 8 weeks: suspect MRONJ', ui.head() === 'Suspect MRONJ: refer' && /Yellow Card/.test(ui.result()));
  ui.tick('bone'); ok('bone showing: chlorhexidine mouthwash, and the denture out', /0\.2% chlorhexidine mouthwash, unless they have ever reacted/.test(ui.sec('Meanwhile')) && /Leave out any denture/.test(ui.sec('Meanwhile')));
  ui.tick('rt'); ok('radiotherapy: suspect osteoradionecrosis', ui.head() === 'Suspect osteoradionecrosis: refer urgently' && ui.level() === 'stop');
  // Scottish referral guidelines, 2025: red, or mixed red and white. A white patch alone is not on the list.
  ok('the patches are those in the referral guideline', /red or mixed red and white patch/.test(ui.row('lump')) && !/red or white/.test(ui.row('lump')), ui.row('lump'));
  ui.tick('lump'); ok('a lump or ulcer at 3 weeks or more: suspected cancer, before all else', ui.head() === 'Refer as an urgent suspicion of cancer' && ui.level() === 'stop');
}
{ const { ui } = boot(); ui.problem('healing'); ui.tick('rt'); ui.one('weeks', 'under3'); ok('radiotherapy, early: the specialist team now', ui.head() === 'Ask the specialist team for advice now', ui.head()); }

section('Every problem, every tick and every answer');
{
  const { win } = boot(); const T = win.__xp, wrong = {}; let n = 0, answered = 0;
  const note = (k, d) => { wrong[k] = wrong[k] || d; };
  for (const P of T.PROBLEMS) {
    const A = T.ASK[P.id], ticks = (A.groups || []).flatMap((g) => g.rows.map((r) => r.id)), ones = A.one || [];
    let combos = [{}]; ones.forEach((q) => { combos = combos.flatMap((c) => [null, ...q.opts.map((o) => o[0])].map((v) => ({ ...c, [q.key]: v }))); });
    for (let m = 0; m < 2 ** ticks.length; m++) for (const one of combos) {
      if (one.find === 'infect') continue;                    // moves to the infection questions
      T.choose(P.id); const S = T.S(); ticks.forEach((t, i) => { if (m >> i & 1) S.ticks[t] = true; }); S.one = { ...one };
      const t = S.ticks, p = T.plan(), at = [P.id, ...Object.keys(t), ...Object.entries(one).filter((e) => e[1]).map((e) => e.join(' '))].join(', ');
      n++; if (p.empty) { if (!ones.some((q) => !one[q.key])) note('nothing to show, though every question is answered', at); continue; }
      answered++;
      const lines = [p.sub, ...p.sections.flatMap((s) => s[1])], text = lines.join(' ');
      if (/undefined|null|NaN|\btrue\b|\bfalse\b/.test(text + p.headline)) note('broken text', at);
      if (new Set(lines).size !== lines.length) note('the same line twice', at);
      if (new Set(p.sections.map((s) => s[0])).size !== p.sections.length) note('the same heading twice', at);
      if (!p.sections.length || p.sections.some((s) => !s[1].length)) note('an empty section', at);
      if (P.id === 'swelling') {
        if ((t.airway || t.sepsis) && p.headline !== 'Emergency: call 999') note('the airway or sepsis without 999', at);
        if ((t.deep || t.trismus) && p.level !== 'stop') note('a deep infection not sent to hospital', at);
        const emergency = t.airway || t.sepsis || t.deep || t.trismus, needs = t.face || t.unwell || t.immune, given = p.sections.some((s) => s[0] === 'Prescribe');
        if (given !== !!(needs && !emergency)) note('an antibiotic given, or not, against the guidance', at);
      }
      if (P.id === 'numb' && t.stroke && !/call 999/.test(p.headline)) note('a stroke without 999', at);
      if (P.id === 'bleeding' && t.heavy && p.level !== 'stop') note('heavy bleeding not sent to hospital', at);
      if (P.id === 'healing' && t.lump && one.weeks !== 'under3' && !/suspicion of cancer/.test(p.headline)) note('suspected cancer not referred', at);
      if (t.pen && /(Phenoxymethylpenicillin|[Aa]moxicillin) 500/.test(text)) note('a penicillin with an allergy to it', at);
      if (t.warfarin && /Metronidazole 400/.test(text)) note('metronidazole with warfarin', at);
      if (/co-amoxiclav|clindamycin \d/i.test(text)) note('an antibiotic SDCEP does not start with', at);
      const copied = T.planText(); if (!copied.includes(p.headline) || !copied.includes('Problem: ' + P.name) || /undefined/.test(copied)) note('copied text differs', at);
    }
  }
  ok(`${answered.toLocaleString('en-GB')} plans, none contradicting the guidance or itself`, Object.keys(wrong).length === 0 && answered > 1000, JSON.stringify(wrong));
}

section('Page');
{
  const { ui, win, doc, $, errors } = boot();
  ok('all six problems are offered', [...doc.querySelectorAll('[data-problem]')].length === 6);
  ui.problem('swelling'); ui.tick('face', 'pen');
  const t = win.__xp.planText();
  ok('the copied text says what the plan rests on', /Problem: Swelling or infection\./.test(t) && /Findings: Swelling of the face, or swollen glands; Allergic to penicillin\./.test(t), t.slice(0, 300));
  ok('with the date the guidance was checked, and no version number', /Guidance last checked 30 December 2026\.$/.test(t) && !/v\d+\.\d/.test(t));
  ok('the printed page says it too', /Findings: Swelling of the face/.test($('.res-basis').textContent));
  ui.problem('bleeding');
  ok('a new problem starts clean', !$('#card-detail [aria-pressed="true"]') && !win.__xp.S().ticks.pen);
  ui.tick('thinner'); ui.problem('bleeding'); ok('tapping the same problem again keeps its answers', !!win.__xp.S().ticks.thinner);
  ok('the page shows the date it was checked', $('#checked').textContent === '30 December 2026' && /Checked against these sources on 30 December 2026/.test(doc.body.textContent));
  $('#print').click(); ok('Print prints', win.printed === 1);
  $('#clear').click(); ok('one tap on Clear only arms it', /Pressure first/.test(ui.result()));
  $('#clear').click(); ok('a second tap clears everything', /Choose the problem/.test(ui.result()) && !$('[aria-pressed="true"]') && $('#card-detail').hidden);
  const refs = [...$('.sources ol.refs').querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' '));
  ok('thirteen numbered sources, led by SDCEP, each saying what it is used for', refs.length === 13 && /Management of acute dental problems/.test(refs[0]) && refs.every((r) => /Used for:/.test(r)), String(refs.length));
  ok('the page stores nothing', !/localStorage|sessionStorage|indexedDB/.test(html.replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('no script errors', errors.length === 0, errors.join(' | '));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
