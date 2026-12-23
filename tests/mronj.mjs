// tests/mronj.mjs — the MRONJ risk assessment, in jsdom.
//
//   npm install jsdom@30.1.3 --no-save && node tests/mronj.mjs
//
// Pins the risk groups of SDCEP's Oral Health Management of Patients at Risk of
// MRONJ (2017, extant 2024): low risk is a bisphosphonate for under 5 years, or
// denosumab, for a non-malignant bone disease without systemic steroids; higher
// risk is 5 years or more, steroids alongside, any of these drugs for cancer, or
// a previous MRONJ. A bisphosphonate ever taken counts as current; denosumab
// counts for 9 months. Calcium and vitamin D alone carry no risk. The advice
// never suggests stopping the drug or prophylactic antibiotics.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'mronj', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);

function boot() {
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/mronj/',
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
    set: (k, v) => click(`[data-${k}="${v}"]`),
    radio: () => click('[data-radio="1"]'),
    result: () => $('#result').textContent.replace(/\s+/g, ' '),
    head: () => ($('#result .res-head') || {}).textContent || '',
    // the common case: osteoporosis, no steroids, no previous MRONJ, established
    benign(extra = {}) {
      ui.set('reason', 'benign');
      if (extra.years) ui.set('bpyears', extra.years);
      if (extra.dmab) ui.set('dmab', extra.dmab);
      ui.set('steroids', extra.steroids || 'no');
      ui.set('previous', extra.previous || 'no');
      ui.set('stage', extra.stage || 'established');
    }
  };
  return { win, doc, $, ui, errors };
}

section('Questions are asked in order');
{
  const { ui } = boot();
  ok('asks for the drug history first', /Select the patient's drug history/.test(ui.result()));
  ui.drug('alendronate');
  ok('then what the drug is for', /Select what the drug is for/.test(ui.result()));
  ui.set('reason', 'benign');
  ok('then, for osteoporosis, how long', /how long the patient has taken bisphosphonates/.test(ui.result()));
  ui.set('bpyears', 'under5');
  ok('then steroids', /steroid tablets or injections/.test(ui.result()));
  ui.set('steroids', 'no');
  ok('then a previous MRONJ', /had MRONJ before/.test(ui.result()));
  ui.set('previous', 'no');
  ok('then whether the drug is starting', /starting the drug or already taking it/.test(ui.result()));
}

section('Low risk');
{
  const { ui } = boot();
  ui.drug('alendronate'); ui.benign({ years: 'under5' });
  ok('a bisphosphonate under 5 years for osteoporosis, no steroids: low risk', ui.head() === 'Low risk of MRONJ', ui.head());
  ok('extractions in primary care after consent', /Carry out straightforward extractions and other procedures that affect bone in primary care/.test(ui.result()));
  ok('figures for osteoporosis are given', /1 in 1,000 to 1 in 10,000/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('prolia'); ui.benign({ dmab: 'yes' });
  ok('denosumab for osteoporosis, no steroids: low risk', ui.head() === 'Low risk of MRONJ', ui.head());
  ok('with the advice to time a non-urgent procedure before the next injection', /month before the next denosumab injection/.test(ui.result()));
}

section('Higher risk');
{
  const { ui } = boot();
  ui.drug('risedronate'); ui.benign({ years: '5plus' });
  ok('5 years or more: higher risk', ui.head() === 'Higher risk of MRONJ' && /5 years or more raise the risk/.test(ui.result()), ui.head());
  ok('alternatives to extraction come first', /look for an alternative that avoids it/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('alendronate'); ui.benign({ years: 'under5', steroids: 'yes' });
  ok('steroids alongside: higher risk', ui.head() === 'Higher risk of MRONJ' && /Systemic steroids/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('alendronate'); ui.benign({ years: 'unsure' });
  ok('duration not known: treated as higher risk until found out', ui.head() === 'Higher risk of MRONJ' && /not known/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('zoledronic'); ui.set('reason', 'cancer'); ui.set('previous', 'no'); ui.set('stage', 'established');
  ok('any of these drugs for cancer: higher risk, with no duration question', ui.head() === 'Higher risk of MRONJ' && /for cancer/.test(ui.result()));
  ok('and cancer figures, not osteoporosis ones', /about 1 in 100/.test(ui.result()) && !/1 in 10,000/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('alendronate'); ui.benign({ years: 'under5', previous: 'yes' });
  ok('a previous MRONJ: higher risk whatever the indication', ui.head() === 'Higher risk of MRONJ' && /had MRONJ before/.test(ui.result()));
  ok('with specialist advice to consider', /oral surgery or special care dentistry specialist/.test(ui.result()));
}
{
  const { ui } = boot();
  ui.drug('bevacizumab'); ui.set('reason', 'cancer'); ui.set('previous', 'no'); ui.set('stage', 'starting');
  ok('an anti-angiogenic for cancer: higher risk', ui.head() === 'Higher risk of MRONJ');
  ok('starting the drug: dental fitness first, ideally before it starts', /as dentally fit as is feasible/.test(ui.result()) &&
    /before the drug starts/.test(ui.result()));
}

section('Denosumab stopped more than 9 months ago');
{
  const { ui } = boot();
  ui.drug('prolia'); ui.benign({ dmab: 'no' });
  ok('no longer counts on its own', ui.head() === 'No increased risk from these drugs now', ui.head());
  ui.drug('alendronate'); ui.set('bpyears', 'under5');
  ok('but a bisphosphonate ever taken still does', ui.head() === 'Low risk of MRONJ', ui.head());
}

section('No risk, and uncertain risk');
{
  const { ui } = boot();
  ui.drug('calcium');
  ok('calcium and vitamin D alone: no increased risk', ui.head() === 'No increased risk of MRONJ');
  ui.drug('alendronate');
  ok('choosing a real drug clears the supplements-only option', !ui.result().includes('Calcium and vitamin D supplements on their own'));
}
{
  const { ui } = boot();
  ui.drug('romosozumab'); ui.set('previous', 'no'); ui.set('stage', 'established');
  ok('a drug with only a possible link: risk not established, cautious approach', ui.head() === 'Risk not established' &&
    /more cautious approach/.test(ui.result()), ui.head());
}

section('What it never advises');
{
  const { ui } = boot();
  ui.drug('zoledronic'); ui.set('reason', 'cancer'); ui.set('previous', 'no'); ui.set('stage', 'established'); ui.radio();
  const r = ui.result();
  ok('no prophylactic antibiotics or mouthwash', /Do not prescribe antibiotics or an antiseptic mouthwash to prevent MRONJ/.test(r));
  ok('no stopping the drug', /Do not advise the patient to stop the drug/.test(r));
  ok('review at 8 weeks and refer if not healed', /review healing at 8 weeks/.test(r) && /not healed by 8 weeks/.test(r));
  ok('radiotherapy is flagged as outside its scope', /osteoradionecrosis, which this tool does not assess/.test(r));
}

section('Page');
{
  const { ui, win, doc, errors } = boot();
  ui.drug('alendronate'); ui.benign({ years: 'under5' });
  const t = win.__mronj.planText();
  ok('the copied text carries the risk group and the version', /Low risk of MRONJ/.test(t) && /v0\.2\.0/.test(t));
  doc.querySelector('#clear').click();
  ok('one tap on Clear only arms it', !/Select the patient/.test(ui.result()) && /Tap again/.test(doc.querySelector('#clear').textContent));
  ok('the pinned answer shows while the plan is out of view', !!doc.querySelector('.peek') && /\S/.test(doc.querySelector('.peek-v').textContent));
  doc.querySelector('#clear').click();
  ok('a second tap clears everything', /Select the patient's drug history/.test(ui.result()) && !doc.querySelector('[aria-pressed="true"]'));
  ok('the page stores nothing', !/localStorage|sessionStorage|indexedDB/.test(html.replace(/\/\*[\s\S]*?\*\//g, '')));
  ok('no script errors', errors.length === 0, errors.join(' | '));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
