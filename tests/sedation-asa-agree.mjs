// tests/sedation-asa-agree.mjs — the sedation form and the ASA tool agree.
//
//   npm install jsdom@30.1.3 --no-save && node tests/sedation-asa-agree.mjs
//
// The two tools grade the same patient from their own questions, and nothing
// tied them together: until 26 December 2026 one put mild COPD in ASA II and
// the other asked for anaesthetic input, and a BMI of 37 was flagged in one
// and not in the other. This runs the same patients through both.
//
// The ASA tool suggests a grade. The form takes the clinician's grade and
// queries one that looks too low (impliedASA). The form asks less, so it can
// only know the mildest version of a condition: that has to be the grade the
// ASA tool gives for its mildest matching answer, and never more than the
// others. A new condition in either tool fails here until it is paired.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);
const open = (dir) => new JSDOM(readFileSync(join(here, '..', dir, 'index.html'), 'utf8'), {
  runScripts: 'dangerously', pretendToBeVisual: true, url: `https://oralsurgeryassess.com/${dir}/`, virtualConsole: new VirtualConsole()
}).window;
const asa = open('asa-assessment'), form = open('sedation');
await new Promise((r) => setTimeout(r, 60));

const tool = (answers, bmi = {}) => {
  asa.__a = JSON.stringify({ answers, bmi: { h: '', w: '', ...bmi } });
  asa.eval('answers = JSON.parse(window.__a).answers; bmi = JSON.parse(window.__a).bmi');
  return JSON.parse(asa.eval('JSON.stringify(computeSuggestion())'));
};
const record = (answers) => {
  form.__a = JSON.stringify(answers);
  form.eval('state.a = JSON.parse(window.__a)');
  return { grade: form.eval('impliedASA().grade'), flags: JSON.parse(form.eval('JSON.stringify(clinicalFlags())')) };
};

// [condition, the form's answer, the ASA tool's question, its answers mildest first]
const PAIRS = [
  ['hypertension', { history: ['hypertension'] }, 'htn', ['ctrl', 'poor']],
  ['angina', { history: ['angina'] }, 'angina', ['stable', 'unstable']],
  ['a heart attack', { history: ['mi'] }, 'mi', ['old', 'recent']],
  ['a stent or bypass', { history: ['mi'] }, 'stent', ['old', 'recent']],
  ['a stroke or TIA', { history: ['stroke'] }, 'cva', ['old', 'recent']],
  ['heart failure', { history: ['heartFailure'] }, 'hf', ['mild', 'mod', 'sev']],
  ['valve disease', { history: ['valve'] }, 'valve', ['mild', 'mod', 'sev']],
  ['a pacemaker or ICD', { history: ['pacemaker'] }, 'pace', ['pace', 'icd']],
  ['an arrhythmia', { history: ['arrhythmia'] }, 'af', ['ctrl', 'poor']],
  ['asthma', { history: ['asthma'] }, 'asthma', ['mild', 'poor']],
  ['COPD', { history: ['copd'] }, 'copd', ['mild', 'mod', 'o2']],
  ['smoking', { smoking: 'Current' }, 'smoke', ['yes']],
  ['sleep apnoea on CPAP', { osa: 'Yes', cpap: 'Yes' }, 'osa', ['ctrl', 'sev']],
  ['diabetes', { history: ['diabetes'] }, 'dm', ['ctrl', 'poor']],
  ['pregnancy', { pregnancy: 'Yes' }, 'preg', ['yes']],
  ['kidney disease', { history: ['kidney'] }, 'ckd', ['mod', 'sev', 'dial', 'nodial']],
  ['liver disease', { history: ['liver'] }, 'liver', ['mild', 'sev']],
  ['epilepsy', { history: ['epilepsy'] }, 'epi', ['ctrl', 'poor']],
  ['alcohol above the guideline', { alcohol: '20' }, 'alc', ['above', 'dep']],
  ['a bleeding disorder', { history: ['bleedingDisorder'] }, 'othercond', ['mild', 'mod', 'life']],
  ['another long-term condition', { history: ['otherCondition'] }, 'othercond', ['mild', 'mod', 'life']],
  ['a breathing problem that limits daily life', { technique: 'IV Midazolam', cvRespDaily: 'Yes' }, 'othercond', ['mod', 'life']]
];

section('The same condition, the same grade');
for (const [what, a, q, opts] of PAIRS) {
  const grades = opts.map((v) => tool({ [q]: v }).grade), f = record(a).grade;
  ok(`${what}: ASA ${'I'.repeat(f)} in both`, f === grades[0] && grades.every((g, i) => !i || g >= grades[i - 1]), `form ${f}, tool ${grades.join(',')}`);
}
ok('no conditions: ASA I in both', record({ history: ['none'], smoking: 'Non' }).grade === 1 && tool({}).grade === 1);

section('The same BMI, the same grade and the same advice');
for (const [kg, cm] of [[50, 175], [70, 175], [95, 175], [107, 175], [112, 175], [125, 172], [140, 170]]) {
  const f = record({ wtKg: String(kg), htCm: String(cm) }), t = tool({}, { h: String(cm), w: String(kg) });
  const said = f.flags.filter((x) => /^BMI/.test(x)), told = t.flags.filter((x) => /^BMI/.test(x));
  ok(`${kg} kg at ${cm} cm: ASA ${'I'.repeat(f.grade)}${said.length ? ', ' + said[0].split(' — ')[0] + ' prompted' : ', no prompt'} in both`,
    f.grade === t.grade && JSON.stringify(said) === JSON.stringify(told), JSON.stringify({ f: f.grade, t: t.grade, said, told }));
}

section('The same advice for the grade');
{
  const set = (g) => asa.eval(`SETTING[${g}].text`);
  const f3 = record({ asa: 'III' }).flags[0], f4 = record({ asa: 'IV' }).flags[0];
  ok('ASA III: usually refer; if not, consider the same three things', [set(3), f3].every((t) => /Usually refer to specialist or secondary care/.test(t) && /consider a dedicated sedationist, capnography and ECG monitoring/.test(t)), f3);
  ok('ASA IV: not in primary care, refer to hospital', [set(4), f4].every((t) => /not suitable for conscious sedation in primary care\. Refer to hospital, where anaesthetic support is available/i.test(t)), f4);
}

section('Nothing left unpaired');
{
  const inForm = JSON.parse(form.eval('JSON.stringify([].concat.apply([], HISTORY_GROUPS.map(function (g) { return g.items; })).filter(function (i) { return i.asa; }).map(function (i) { return i.id; }))'));
  const paired = PAIRS.flatMap(([, a]) => a.history || []);
  ok('every condition the form grades', inForm.every((id) => paired.includes(id)), inForm.filter((id) => !paired.includes(id)).join(', '));
  // Asked by the ASA tool alone: the form has no question on exercise tolerance,
  // and cannot tell social drinking from an occasional drink.
  const alone = ['stairs'], aloneOpts = { alc: ['within'], osa: ['susp'] };
  const left = JSON.parse(asa.eval('JSON.stringify([].concat.apply([], SECTIONS.map(function (s) { return s.qs; })).filter(function (q) { return q.opts; }).map(function (q) { return [q.id, q.opts.filter(function (o) { return o.w; }).map(function (o) { return o.v; })]; }))'))
    .filter(([id]) => !alone.includes(id))
    .flatMap(([id, vs]) => vs.filter((v) => !(aloneOpts[id] || []).includes(v) && !PAIRS.some(([, , q, o]) => q === id && o.includes(v))).map((v) => id + ':' + v));
  ok('every answer the ASA tool grades', left.length === 0, left.join(', '));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
