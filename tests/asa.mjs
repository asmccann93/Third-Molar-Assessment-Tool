// tests/asa.mjs — the ASA assessment, in jsdom (first added 23 December 2026).
//
//   npm install jsdom@30.1.3 --no-save && node tests/asa.mjs
//
// What this pins: one name on every screen; a short start page; the step bar
// and "N to answer" on each step; "N to answer" finding the first gap; Back and
// Continue in one pinned bar; browser Back moving between steps and back to a
// start page that offers to carry on; the under-16 stop and its way back; the
// result naming every unanswered question; and nothing stored on the device.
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

section('Result and storage');
{
  const { text, act, errors, win } = boot();
  act('begin');
  for (let i = 0; i < 6; i++) act('next');
  ok('skipping every step still reaches the result', /Physical status and sedation setting/.test(text()));
  ok('which names the unanswered questions', /22 of 22 questions were not answered/.test(text()));
  ok('nothing is written to the device', win.localStorage.length === 0 && win.sessionStorage.length === 0);
  ok('no script errors', errors.length === 0, errors.join(' | '));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
