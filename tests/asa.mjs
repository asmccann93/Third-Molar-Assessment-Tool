// tests/asa.mjs — the ASA assessment, in jsdom (first added 23 December 2026).
//
//   npm install jsdom@30.1.3 --no-save && node tests/asa.mjs
//
// What this pins: one name on every screen; a short start page; the step bar
// and "N to answer" on each step; "N to answer" finding the first gap; Back and
// Continue in one pinned bar; browser Back moving between steps and back to a
// start page that offers to carry on; the under-16 stop and its way back; the
// result naming every unanswered question; and nothing stored on the device.
// And, since 26 December 2026, the grades checked against the ASA's examples.
// tests/sedation-asa-agree.mjs holds this tool and the sedation form together.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'asa-assessment', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);
const tick = (ms = 20) => new Promise((r) => setTimeout(r, ms));

function boot() {
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/asa-assessment/',
    beforeParse(win) {
      win.scrollTo = () => {};
      win.HTMLElement.prototype.scrollIntoView = function () { win.__scrolledTo = this; };
      Object.defineProperty(win.navigator, 'serviceWorker', { value: { register: () => Promise.resolve() }, configurable: true });
      win.addEventListener('error', (e) => errors.push(String(e.message)));
    }
  });
  const win = dom.window, doc = win.document;
  const $ = (s) => doc.querySelector(s);
  const text = () => $('#root').textContent.replace(/\s+/g, ' ');
  const act = (a) => $(`[data-act="${a}"]`).click();
  const answer = (q, v) => $(`[data-q="${q}"][data-v="${v}"]`).click();
  return { win, doc, $, text, act, answer, errors };
}

section('Start page');
{
  const { $, text } = boot();
  ok('one name: ASA Assessment', $('h1').textContent === 'ASA Assessment' && !/ASA physical status<\/h1>/.test(html));
  ok('one short paragraph and the age and storage note', $('#root').querySelectorAll('p.lede').length === 1 && /Adults aged 16 and over/.test(text()) && /Nothing is saved/.test(text()));
  ok('and a single Begin button', /Begin assessment/.test(text()) && !$('[data-act="restart"]'));
}

/* 30 December 2026: the version number under the title gave way to the date the
   guidance was last checked, on every screen that carries the title. */
section('Under the title');
{
  const { $, act, answer } = boot();
  const by = () => [...$('#root').querySelectorAll('.byline')].map((b) => b.textContent).join(' | ');
  const want = 'Developed by Aiden McCann | Guidance last checked 26 December 2026';
  ok('the start page says when the guidance was last checked, and shows no version number', by() === want, by());
  act('begin'); ok('so does a step', by() === want, by());
  answer('age16', 'no'); ok('and the under-16 screen', by() === want, by());
}

section('A step');
{
  const { $, text, act, answer, win } = boot();
  act('begin');
  ok('says which step of how many', /Step 1 of 6/i.test(text()));
  ok('with a bar of six segments, the first current', $('.segs').children.length === 6 && $('.segs span.on') === $('.segs').children[0]);
  ok('Back, what is left and Continue share one pinned bar', !!$('.nav.pinned [data-act="back"]') && !!$('.nav.pinned [data-act="seek"]') && !!$('.nav.pinned [data-act="next"]'));
  ok('and the count is of this step\'s questions', /2 to answer/.test($('.seekbtn').textContent), $('.seekbtn').textContent);
  act('seek');
  ok('"to answer" goes to the first unanswered question', win.__scrolledTo && win.__scrolledTo.getAttribute('data-field') === 'age16');
  answer('age16', 'yes');
  ok('answering counts down', /1 to answer/.test($('.seekbtn').textContent));
  answer('stairs', 'easy');
  ok('and says when the step is done', /All answered/.test($('.nav.pinned').textContent) && !$('.seekbtn'));
}

section('Browser Back and Forward');
{
  const { $, text, act, answer, win } = boot();
  act('begin');
  answer('age16', 'yes');
  act('next');
  ok('Continue moves to step 2', /Step 2 of 6/i.test(text()));
  win.history.back(); await tick(40);
  ok('browser Back returns to step 1', /Step 1 of 6/i.test(text()));
  ok('with the answer kept', $('[data-q="age16"][data-v="yes"]').getAttribute('aria-pressed') === 'true');
  win.history.forward(); await tick(40);
  ok('and Forward to step 2', /Step 2 of 6/i.test(text()));
  act('back'); await tick(40);
  ok('the page\'s own Back goes back the same way', /Step 1 of 6/i.test(text()));
  act('back'); await tick(40);
  ok('Back from step 1 shows the start page', !!$('[data-act="begin"]'));
  ok('which offers to carry on, or start again', /Carry on/.test($('[data-act="begin"]').textContent) && !!$('[data-act="restart"]'));
  act('begin');
  ok('and carrying on keeps what was entered', $('[data-q="age16"][data-v="yes"]').getAttribute('aria-pressed') === 'true');
}

section('Under 16');
{
  const { $, text, act, answer, win } = boot();
  act('begin');
  answer('age16', 'no');
  ok('stops with a reason', /Patient is under 16/.test(text()));
  win.history.back(); await tick(40);
  ok('browser Back returns to the step', /Step 1 of 6/i.test(text()));
  answer('age16', 'no');
  act('unhalt'); await tick(40);
  ok('and so does its own Back, clearing the mis-tap', /Step 1 of 6/i.test(text()) && $('[data-q="age16"][data-v="no"]').getAttribute('aria-pressed') === 'false');
}

/* A healthy adult took 31 taps on 30 December 2026, nearly all of them "None". */
section('Asked, nothing of note');
{
  const { $, text, act, answer, doc, win } = boot();
  let taps = 0;
  const tap = (sel) => { taps++; $(sel).click(); };
  const val = (id) => win.eval(`answers[${JSON.stringify(id)}]`);
  tap('[data-act="begin"]');
  ok('step 1 has no such button: age and exercise tolerance are always answered', !$('[data-act="clear"]'));
  tap('[data-q="age16"][data-v="yes"]'); tap('[data-q="stairs"][data-v="easy"]'); tap('[data-act="next"]');
  ok('step 2 offers it, with how many answers it will fill, and what it records', $('[data-act="clear"]').textContent === 'Asked, nothing of note \u00b7 9' && /Records none of these conditions\. It fills in only what is still blank\./.test(text()));
  answer('htn', 'ctrl');
  ok('a finding already recorded lowers the count', $('[data-act="clear"]').textContent === 'Asked, nothing of note \u00b7 8');
  tap('[data-act="clear"]');
  ok('one press fills the rest, never the finding', val('htn') === 'ctrl' && ['angina', 'mi', 'cva', 'stent', 'hf', 'valve', 'af'].every((q) => val(q) === 'none') && val('pace') === 'no');
  ok('the button then goes, the step reads as answered, and the keyboard is on Continue', !$('[data-act="clear"]') && /All answered/.test(text()) && doc.activeElement === $('[data-act="next"]'));
  answer('htn', 'none');
  tap('[data-act="next"]'); tap('[data-act="clear"]');
  ok('step 3: no asthma, COPD or sleep apnoea, and a non-smoker', val('asthma') === 'none' && val('copd') === 'none' && val('osa') === 'no' && val('smoke') === 'no');
  tap('[data-act="next"]');
  ok('step 4 has no such button: diabetes, height, weight and pregnancy are always answered', !$('[data-act="clear"]'));
  tap('[data-q="dm"][data-v="none"]'); tap('[data-q="preg"][data-v="na"]');
  for (const [id, v] of [['bmi-h', '178'], ['bmi-w', '74']]) { taps++; $('#' + id).value = v; $('#' + id).dispatchEvent(new win.Event('input', { bubbles: true })); }
  tap('[data-act="next"]'); tap('[data-act="clear"]'); tap('[data-act="next"]');
  tap('[data-act="clear"]');
  ok('step 6: alcohol is left for the clinician, and the keyboard goes to what is left', val('epi') === 'none' && val('othercond') === 'none' && val('alc') === undefined && doc.activeElement === $('[data-act="seek"]'));
  tap('[data-q="alc"][data-v="none"]'); tap('[data-act="next"]');
  ok('a healthy adult reaches the grade in 18 taps, with every question answered', taps === 18 && /Suggested: ASA I/.test(text()) && !/not answered/.test(text()), String(taps));
  ok('each button only ever records the answer that carries no weight', win.eval(`SECTIONS.every(function(sec){ return !sec.clear || Object.keys(sec.clear.set).every(function(id){
      var q = sec.qs.filter(function(x){ return x.id === id; })[0], o = q && q.opts.filter(function(x){ return x.v === sec.clear.set[id]; })[0];
      return o && /^(None|No)$/.test(o.t) && !o.w && !o.flag; }); })`));
}

/* Copy and Print on the result (30 December 2026). The start page had promised a
   Print button that was not there. */
section('Copying and printing the result');
{
  const { $, text, act, answer, doc, win } = boot();
  let copied = null, printed = 0;
  doc.execCommand = () => { copied = doc.querySelector('body > textarea').value; return true; };
  win.print = () => { printed++; };
  act('begin'); answer('age16', 'yes'); answer('stairs', 'easy'); act('next');
  answer('htn', 'ctrl'); act('clear'); act('next'); answer('osa', 'ctrl'); act('clear'); act('next');
  answer('dm', 'none'); answer('preg', 'no'); act('next'); act('clear'); act('next'); act('clear'); answer('alc', 'none'); act('next');
  act('print');
  ok('Print prints', printed === 1);
  act('copy');
  ok('Copy says the grade is only suggested until the clinician chooses it', /^ASA physical status assessment\n\nSuggested grade: ASA II\. Not yet confirmed by the clinician\./.test(copied) && /marked as not yet confirmed/.test($('#copy-msg').textContent), copied);
  ok('what was found is listed, and what was asked and not found', /- Aged 16 or over: yes\n/.test(copied) && /- Hypertension: diagnosed, well controlled/.test(copied) && /Asked, and none: angina; myocardial infarction; /.test(copied) && /; COPD; current smoker; diabetes; /.test(copied), copied);
  ok('what was missed is named', /Not answered: Height and weight\./.test(copied));
  ok('the sleep apnoea prompt goes with it', /Also consider:\n- Sleep apnoea/.test(copied));
  ok('no sedation setting is copied while the grade rests on a blank, as on screen', !/Sedation setting:/.test(copied) && /No sedation setting is given/.test(text()));
  $('[data-grade="2"]').click(); act('copy');
  ok('once chosen, it is recorded as confirmed, with the setting', /Grade: ASA II, confirmed by the clinician\./.test(copied) && /Sedation setting: Conscious sedation in primary care/.test(copied) && $('#copy-msg').textContent === 'Copied. Paste it into the notes.', copied);
  $('[data-grade="3"]').click(); act('copy');
  ok('a different choice says what the tool suggested', /Grade: ASA III, chosen by the clinician\. The tool suggested ASA II\./.test(copied));
  ok('with the date the guidance was checked, and no version number', /Guidance last checked 26 December 2026\.$/.test(copied) && !/\bv\d/.test(copied));
  ok('and nothing is stored', win.localStorage.length === 0 && win.sessionStorage.length === 0);
}

section('Result and storage');
{
  const { text, act, errors, win } = boot();
  act('begin');
  for (let i = 0; i < 6; i++) act('next');
  ok('skipping every step still reaches the result', /Physical status and sedation setting/.test(text()));
  ok('which names the unanswered questions', /23 of 23 questions were not answered/.test(text()));
  ok('nothing is written to the device', win.localStorage.length === 0 && win.sessionStorage.length === 0);
  ok('no script errors', errors.length === 0, errors.join(' | '));
}

section('Grades, against the ASA\u2019s examples');
{
  const { win, act, answer, text } = boot();
  const grade = (a, b = {}) => {
    win.__a = JSON.stringify({ a, b: { h: '', w: '', ...b } });
    win.eval('answers = JSON.parse(window.__a).a; bmi = JSON.parse(window.__a).b');
    return JSON.parse(win.eval('JSON.stringify(computeSuggestion())'));
  };
  let r = grade({ osa: 'ctrl' });
  ok('sleep apnoea on CPAP is ASA II, not a normal healthy patient', r.grade === 2 && /ASA III/.test(r.flags[0]));
  r = grade({ osa: 'sev' });
  ok('severe or uncontrolled: ASA III, with a prompt to refer', r.grade === 3 && /Refer, or get anaesthetic advice first/.test(r.flags[0]));
  ok('suspected and not investigated: ASA II', grade({ osa: 'susp' }).grade === 2);
  r = grade({ copd: 'mild' });
  ok('COPD is ASA III, with a note that II can be reasonable if it is mild', r.grade === 3 && /COPD that does not limit the patient may reasonably be graded II/.test(r.soften), r.soften);
  r = grade({ copd: 'mild', mi: 'old' });
  ok('but not when something else is ASA III as well', r.grade === 3 && r.soften === '');
  ok('on long-term home oxygen: ASA IV', grade({ copd: 'o2' }).grade === 4);
  r = grade({ stairs: 'house' });
  ok('needing help with self-care is ASA III, with a prompt to consider IV', r.grade === 3 && /consider ASA IV/.test(r.flags[0]));
  ok('moderate valve disease and stage 4 kidney disease can be recorded: ASA III', grade({ valve: 'mod' }).grade === 3 && grade({ ckd: 'sev' }).grade === 3);
  ok('a pacemaker can be softened to II', /pacemaker .* may reasonably be graded II/.test(grade({ pace: 'pace' }).soften));
  r = grade({ pace: 'icd' });
  ok('a defibrillator cannot, and asks about IV', r.grade === 3 && r.soften === '' && /Consider ASA IV/.test(r.flags[0]));
  ok('social drinking is ASA II; none or very little is ASA I', grade({ alc: 'within' }).grade === 2 && grade({ alc: 'none' }).grade === 1);
  ok('a condition the tool does not list still counts', grade({ othercond: 'mild' }).grade === 2 && grade({ othercond: 'mod' }).grade === 3 && grade({ othercond: 'life' }).grade === 4);
  r = grade({ preg: 'yes' });
  ok('pregnancy: ASA II, and sedation is usually put off', r.grade === 2 && /usually put off until after the birth/.test(r.flags[0]));
  ok('BMI from 35 is prompted', grade({}, { h: '170', w: '101.2' }).flags.length === 1 && grade({}, { h: '170', w: '98' }).flags.length === 0);

  // Every question answered, on screen, for a patient whose only finding is CPAP.
  act('begin');
  win.eval('answers = {}; bmi = { h: "175", w: "72" }; SECTIONS.forEach(function (s) { s.qs.forEach(function (q) { if (q.opts) answers[q.id] = q.opts[0].v; }); }); answers.osa = "ctrl"; step = 5; render()');
  act('next');
  ok('the result shows the grade, the setting and what to deal with first',
    /Suggested: ASA II/.test(text()) && /usually suitable for adults aged 16 and over/.test(text()) && /Deal with the points below first/.test(text()) && /Also consider.*Sleep apnoea/.test(text()), text().slice(0, 600));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
