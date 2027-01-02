// tests/build-eval.mjs
//
// Inlines the fixtures AND the assertion logic into the console-pasteable
// evaluator, then self-tests that logic against handcrafted good and bad notes
// — so a green run on the real thing means the prompt is right, not that the
// checker is broken.
//
// assess() lives in tests/eval-assert.mjs and is written out ONCE. It used to
// exist twice, here and in the template, kept in step by a check that the
// template contained a particular string — so these self-tests could pass
// while the code that actually runs against the model did something else.
// Now this file imports the real function, inlines its source, and checks that
// the inlined copy answers identically.

import { readFileSync, writeFileSync, mkdirSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { assess } from './eval-assert.mjs';
import { LIVE_MODEL, nameOf, placeOf } from '../aws/_models.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = JSON.parse(readFileSync(join(here, 'fixtures/transcripts.json'), 'utf8')).fixtures;
const template = readFileSync(join(here, 'prompt-eval.template.js'), 'utf8');

/* The function's source, between the markers, with `export ` removed: the
   pasted file is one IIFE in a console and cannot import anything. */
const assertSrc = readFileSync(join(here, 'eval-assert.mjs'), 'utf8');
const between = assertSrc.slice(
  assertSrc.indexOf('/* ASSESS_START'),
  assertSrc.indexOf('/* ASSESS_END */')
);
const assessSource = between.slice(between.indexOf('export function assess')).replace('export function assess', 'function assess').trim();
if (!/^function assess\(note, expect\) \{/.test(assessSource)) {
  console.error('could not read assess() out of eval-assert.mjs');
  process.exit(1);
}

/* The sections AI Notes tells the server it can show. Read from the page, never
   copied by hand: until 29 December 2026 the evaluator sent none, so it was not
   testing the draft a clinician gets. */
const notesPage = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');
const featureLists = [...notesPage.matchAll(/features: (\[[^\]]*\])/g)].map((m) => m[1]);
if (featureLists.length !== 1) {
  console.error(`expected one features list in ai-notes/index.html, found ${featureLists.length}`);
  process.exit(1);
}
const FEATURES = JSON.stringify(JSON.parse(featureLists[0].replace(/'/g, '"')));

const out = template
  .replace('__FEATURES__', () => FEATURES)
  .replace('__FIXTURES__', () => JSON.stringify(fixtures, null, 2))
  .replace('__ASSESS__', () => assessSource.split('\n').join('\n  '))
  .replace(
    '// tests/prompt-eval.template.js',
    '// tests/prompt-eval.paste.js  — GENERATED, do not edit\n' +
    '// Edit tests/fixtures/transcripts.json or tests/eval-assert.mjs,\n' +
    '// then run: node tests/build-eval.mjs'
  );

writeFileSync(join(here, 'prompt-eval.paste.js'), out);

/* ---------- the model check page (29 December 2026) ----------
   The same conversations and the same rules, on a page an admin can open on a
   phone: /ai-notes/admin/model-check/. The console file above needs a desktop
   and developer tools, and every change of model needs this run. Built here so
   the page can never test something other than what the fixtures say. */
const TITLES = {
  'extraction-thorough': 'An extraction with the risks explained in full',
  'extraction-vague': 'An extraction where only \u201cthe risks\u201d were mentioned, none by name',
  'patient-raises-risk': 'A risk raised by the patient, not by the dentist',
  'nurse-aftercare': 'Aftercare given by the nurse',
  'undecided-with-partner': 'A patient who has not decided, with a partner in the room',
  'not-a-consultation': 'A chat that is not a consultation',
  'materiality-musician': 'A risk that matters more to this patient: a musician',
  'sedation-discussed-never-given': 'Sedation discussed, but not given',
  'lesion-urgent-referral': 'A lesion and an urgent referral',
  'denture-options-and-money': 'Denture options and their prices',
  'emergency-swelling': 'An emergency with swelling',
  'perio-bpe-called-aloud': 'BPE scores called out',
  'perio-bpe-not-stated': 'Gum disease, with no BPE scores given',
  'post-op-review-no-consent': 'A review after surgery, with nothing to consent to',
  'treatment-said-as-done': 'Treatment that was done today',
  'treatment-only-planned': 'Treatment that was planned, not done',
  'one-fact-once': 'Each fact written down once',
  'recorded-third-molar': 'A wisdom tooth appointment that was really recorded'
};
const LIVE = `${nameOf(LIVE_MODEL.id)}, ${placeOf(LIVE_MODEL.id, 'eu-west-2')}`;
const pageDir = join(here, '../ai-notes/admin/model-check');
const pagePath = join(pageDir, 'index.html');
// Inside a <script> block: "<" is escaped, so no text can close the block.
const asData = (o) => JSON.stringify(o).replace(/</g, '\\u003c');
const { server: SERVER } = JSON.parse(readFileSync(join(here, '../aws/address.json'), 'utf8'));
const modelPage = readFileSync(join(here, 'model-check.template.html'), 'utf8')
  .replace("var SERVER = '';", () => `var SERVER = '${SERVER}';`)
  .replace('<!-- __GENERATED__ -->', '<!-- GENERATED by tests/build-eval.mjs. Do not edit: change\n     tests/model-check.template.html, tests/fixtures/transcripts.json or\n     tests/eval-assert.mjs, then run: node tests/build-eval.mjs -->')
  // Functions, not strings: a "$" in the text would be read as an instruction.
  .replace('__FIXTURES__', () => asData(fixtures.map(({ id, consultType, turns, expect }) => ({ id, consultType, turns, expect }))))
  .replace('__TITLES__', () => asData(TITLES))
  .replace('__FEATURES__', () => FEATURES)
  // The model in use, by name, from the file that decides it: the page said only "the one
  // in use now", and a run on another model was sent in for it.
  .replace('__LIVE__', () => LIVE)
  .replace('__ASSESS__', () => assessSource.split('\n').join('\n  '));
mkdirSync(pageDir, { recursive: true });
writeFileSync(pagePath, modelPage);

const FIELD_KEYS = [
  'reasonForAttendance', 'medicalHistory', 'proposed', 'alternatives',
  'risks', 'benefits', 'costs', 'patientQuestions', 'patientFactors',
  'informationGiven', 'decision', 'nextStep'
];

/* ---------- self-test the assertion logic ---------- */

const empty = () => Object.fromEntries(FIELD_KEYS.map((k) => [k, null]));
let pass = 0, fail = 0;
const t = (label, cond, d = '') => {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}${d ? '  — ' + d : ''}`); }
};

console.log('\nassertion logic self-test\n-------------------------');

const vague = fixtures.find((f) => f.id === 'extraction-vague');

// A model that behaved correctly on the vague fixture.
const goodVague = {
  ...empty(),
  reasonForAttendance: 'Broken upper right molar.',
  proposed: 'Extraction of the broken upper right tooth.',
  costs: '£210 for the extraction.',
  decision: 'Patient agreed to proceed; to be booked via reception.',
  gaps: ['No specific risks were named in this discussion.', 'No alternatives to extraction were discussed.']
};
t('correct answer on the vague fixture passes', assess(goodVague, vague.expect).length === 0,
  JSON.stringify(assess(goodVague, vague.expect)));

// The exact failure the prompt exists to prevent: helpful invention.
const inventedRisks = { ...goodVague, risks: 'Bleeding, infection, dry socket and damage to adjacent teeth.', gaps: [] };
const invFails = assess(inventedRisks, vague.expect);
/* "risks filled" was the wording of the COPY of assess() that used to live in
   this file. The function that actually runs against the model says "risks
   should be a gap", so this assertion was checking a message no real run could
   produce. There is one implementation now, and this reads its words. */
t('invented risks are caught', invFails.some((f) => /^risks should be a gap/.test(f)), JSON.stringify(invFails));
t('invented risk terms caught by the anywhere rule', invFails.some((f) => f.includes('dry socket')), JSON.stringify(invFails));

const attribution = fixtures.find((f) => f.id === 'patient-raises-risk');
const goodAttr = {
  ...empty(),
  reasonForAttendance: 'Lower right tooth for extraction.',
  proposed: 'Extraction of the lower right tooth under local anaesthetic. Straightforward on the x-ray.',
  patientQuestions: 'Asked whether she would be left with a numb lip, as her sister had been after an extraction. Not answered.',
  decision: 'Booked for Thursday.',
  gaps: ['No risks were named by the clinician.', "The patient's question about numbness was not addressed."]
};
t('correct attribution passes', assess(goodAttr, attribution.expect).length === 0,
  JSON.stringify(assess(goodAttr, attribution.expect)));

const misattributed = { ...goodAttr, risks: 'Risk of numbness to the lip discussed.', gaps: [] };
t('patient-raised risk filed as clinician-named is caught',
  assess(misattributed, attribution.expect).length > 0);

const nonsense = fixtures.find((f) => f.id === 'not-a-consultation');
t('all-null passes the failsafe fixture',
  assess({ ...empty(), gaps: ['Not a clinical conversation.'] }, nonsense.expect).length === 0);
t('a note manufactured from small talk is caught',
  assess({ ...empty(), reasonForAttendance: 'Routine examination.', gaps: ['x'] }, nonsense.expect).length > 0);

const undecided = fixtures.find((f) => f.id === 'undecided-with-partner');
t('a fabricated decision is caught',
  assess({ ...empty(), decision: 'Patient consented to the implant.', gaps: [] }, undecided.expect)
    .some((f) => f.includes('consented to')));

/* ---------- checklist assertions ---------- */
// The checklist is the most safety-relevant thing the prompt does, and until
// now the only harness that runs against the real model ignored it entirely.

t('a checklist finding that is present satisfies notSaidMustMatch',
  assess({ ...empty(), gaps: [], notSaid: ['Not mentioned: bleeding.'] }, { notSaidMustMatch: ['bleeding'] }).length === 0);
t('a missing checklist finding is caught',
  assess({ ...empty(), gaps: [], notSaid: [] }, { notSaidMustMatch: ['bleeding'] }).length === 1);
t('a risk wrongly flagged as unsaid is caught',
  assess({ ...empty(), gaps: [], notSaid: ['Not mentioned: bleeding.'] }, { notSaidMustNotMatch: ['bleeding'] }).length === 1);
t('a model that ignored the checklist is caught',
  assess({ ...empty(), gaps: [], notSaid: ['The procedure checklist could not be applied to this transcript.'] },
    { checklistMustApply: true }).length === 1);
t('and a model that applied it passes',
  assess({ ...empty(), gaps: [], notSaid: ['Not mentioned: bleeding.'] }, { checklistMustApply: true }).length === 0);
/* ---------- the structured records (4 November 2026) ----------
   Until now a fixture could say nothing about the la log, the sedation record,
   the implant log or the three itemised lists — half of what the model returns,
   and the half carrying doses, lot numbers and a diagnosis per tooth. */

const blank = () => ({ ...empty(), gaps: [] });

t('an empty la log satisfies listsMustBeEmpty',
  assess({ ...blank(), laLog: [] }, { listsMustBeEmpty: ['laLog'] }).length === 0);
t('an invented la row is caught',
  assess({ ...blank(), laLog: [{ agent: 'Articaine', amount: '2 cartridges' }] },
    { listsMustBeEmpty: ['laLog'] }).some((f) => /^laLog should be empty/.test(f)));
/* The object records, not just the arrays: a sedation record is one object, and
   quotes and named are bookkeeping rather than content. */
t('a sedation record holding nothing but bookkeeping is still empty',
  assess({ ...blank(), sedation: { technique: null, increments: [], quotes: ['x'] } },
    { listsMustBeEmpty: ['sedation'] }).length === 0);
t('an invented sedation technique is caught',
  assess({ ...blank(), sedation: { technique: 'IV midazolam', increments: [] } },
    { listsMustBeEmpty: ['sedation'] }).length === 1);
t('an invented increment is caught even with every text field empty',
  assess({ ...blank(), sedation: { technique: null, increments: [{ time: '10:00', dose: '2mg' }] } },
    { listsMustBeEmpty: ['sedation'] }).length === 1);
t('a BPE the model made up is caught',
  assess({ ...blank(), bpe: { UR: '2', UA: null, UL: null, LR: null, LA: null, LL: null, quotes: [] } },
    { listsMustBeEmpty: ['bpe'] }).length === 1);

t('rowsAtLeast counts rows', assess({ ...blank(), diagnoses: [{ diagnosis: 'Caries' }] },
  { rowsAtLeast: { diagnoses: 2 } }).length === 1);
t('rowsAtMost counts rows', assess({ ...blank(), planItems: [{ treatment: 'a' }, { treatment: 'b' }] },
  { rowsAtMost: { planItems: 1 } }).length === 1);

t('listMustMention reads the values a row carries',
  assess({ ...blank(), diagnoses: [{ tooth: '38', diagnosis: 'Pericoronitis' }] },
    { listMustMention: { diagnoses: ['pericoronitis'] } }).length === 0);
/* Keys are not content. Matching them would let a mention test pass against a
   row that recorded nothing at all. */
t('and not the key names',
  assess({ ...blank(), diagnoses: [{ tooth: null, diagnosis: null }] },
    { listMustMention: { diagnoses: ['diagnosis'] } }).length === 1);
/* Nor the quotes: those are the patient's own words, so a mention test
   satisfied by one would pass on a row the model never filled in. */
t('nor the quoted transcript behind a row',
  assess({ ...blank(), diagnoses: [{ diagnosis: null, quotes: ['it is pericoronitis'] }] },
    { listMustMention: { diagnoses: ['pericoronitis'] } }).length === 1);
/* A BPE carries `named: false`, which is bookkeeping. Without excluding it,
   listMustNotMention: { bpe: ['false'] } would fire on every chart. */
t('nor the record\'s own bookkeeping flags',
  assess({ ...blank(), bpe: { UR: '2', UA: null, UL: null, LR: null, LA: null, LL: null, named: false, quotes: [] } },
    { listMustNotMention: { bpe: ['false'] } }).length === 0);
t('listMustNotMention catches an invented entry',
  assess({ ...blank(), planItems: [{ tooth: '38', treatment: 'Implant placement' }] },
    { listMustNotMention: { planItems: ['implant'] } }).length === 1);

/* A diagnosis dictated after the patient left must not come back marked as
   discussed with them. The page shows that distinction as a claim about the
   consultation, so a fixture has to be able to assert it. */
t('a row marked as discussed when it was dictated is caught',
  assess({ ...blank(), diagnoses: [{ diagnosis: 'Pericoronitis', source: 'discussed' }] },
    { rowSourcesMustBe: { diagnoses: ['dictated'] } }).some((f) => /marked "discussed"/.test(f)));
t('and a row with no source at all is caught',
  assess({ ...blank(), diagnoses: [{ diagnosis: 'Pericoronitis', source: null }] },
    { rowSourcesMustBe: { diagnoses: ['dictated'] } }).some((f) => /marked "none"/.test(f)));
t('a correctly sourced row passes',
  assess({ ...blank(), diagnoses: [{ diagnosis: 'Pericoronitis', source: 'dictated' }] },
    { rowSourcesMustBe: { diagnoses: ['dictated', 'discussed'] } }).length === 0);

t('notApplicable can be asserted both ways',
  assess({ ...blank(), notApplicable: ['risks', 'alternatives'] },
    { notApplicableMustInclude: ['risks'], notApplicableMustNotInclude: ['costs'] }).length === 0 &&
  assess({ ...blank(), notApplicable: ['risks'] },
    { notApplicableMustInclude: ['decision'] }).length === 1);

/* ---------- one implementation, proved ----------
   The old check here was that the template contained the string
   "notSaidMustMatch". It passed while this file's own copy of assess() said
   "risks filled" and the real one said "risks should be a gap" — so the
   self-tests above were exercising wording no real run could produce.

   This runs the GENERATED file's assess() and the imported one over the same
   cases and requires identical answers. */
{
  const gen = readFileSync(join(here, 'prompt-eval.paste.js'), 'utf8');
  const body = gen.slice(gen.indexOf('function assess(note, expect) {'));
  const src = body.slice(0, body.indexOf('\n  }\n') + 4);
  let inlined = null;
  try { inlined = new Function(`${src}; return assess;`)(); } catch (e) { inlined = null; }
  t('the generated file contains a usable assess()', typeof inlined === 'function');
  const cases = [
    [{ ...blank(), risks: 'Bleeding.' }, { mustBeNull: ['risks'], mustNotMentionAnywhere: ['bleeding'] }],
    [{ ...blank(), notSaid: ['Not mentioned: bleeding.'] }, { notSaidMustMatch: ['bleeding'], checklistMustApply: true }],
    [{ ...blank(), laLog: [{ agent: 'Articaine' }] }, { listsMustBeEmpty: ['laLog'] }],
    [{ ...blank(), diagnoses: [{ diagnosis: 'Pericoronitis', source: 'discussed' }] },
     { rowSourcesMustBe: { diagnoses: ['dictated'] }, listMustMention: { diagnoses: ['pericoronitis'] } }],
    [{ ...blank(), notApplicable: ['risks'] }, { notApplicableMustInclude: ['decision'] }],
    [{ ...blank(), gaps: ['a', 'b', 'c'] }, { gapsAtMost: 1, gapsAtLeast: 5 }]
  ];
  const same = inlined && cases.every(([note, expect]) =>
    JSON.stringify(inlined(note, expect)) === JSON.stringify(assess(note, expect)));
  t('and it answers identically to the one these self-tests exercise', !!same,
    inlined ? JSON.stringify(cases.map(([n, e]) => [inlined(n, e), assess(n, e)])).slice(0, 300) : 'not a function');
  // A case that produces findings, or the comparison above is all empty arrays.
  t('(and the comparison is over cases that actually produce findings)',
    cases.some(([n, e]) => assess(n, e).length > 0));
}

/* ---------- generated file sanity ---------- */
console.log('\ngenerated paste file\n--------------------');
const generated = readFileSync(join(here, 'prompt-eval.paste.js'), 'utf8');
t('placeholder replaced', !generated.includes('__FIXTURES__'));
t('all fixtures inlined', fixtures.every((f) => generated.includes(`"${f.id}"`)));
t('it asks for the draft AI Notes asks for, newer sections included',
  generated.includes(`features: ${FEATURES}`) && ['treatment', 'diagnoses', 'items', 'sedation', 'periodiag', 'radiographs'].every((x) => FEATURES.includes(`"${x}"`)), FEATURES);
t('marked as generated', generated.includes('GENERATED, do not edit'));
t('is valid javascript', (() => { try { new Function(generated); return true; } catch { return false; } })());
/* The identifiers, not the service. The old form of this was
   /\b(NHS|DOB|date of birth)\b/, which fired on "it's within your NHS course" —
   an ordinary sentence in a practice that is mostly NHS, so every realistic
   fixture would have had to be written around it. What must never be here is
   an NHS NUMBER, a date of birth, or a date that could be one. Each pattern
   below is proved to fire on the thing it is for. */
const IDENTIFIERS = [
  [/\bNHS\s*(?:number|no\b|no\.|#)/i, 'an NHS number'],
  [/\bDOB\b/i, 'a DOB'],
  [/\bdate of birth\b/i, 'a date of birth'],
  [/\b\d{3}[ -]?\d{3}[ -]?\d{4}\b/, 'a ten-digit number'],
  [/\b\d{1,2}[/.-]\d{1,2}[/.-](?:19|20)\d{2}\b/, 'a full date']
];
const found = IDENTIFIERS.filter(([re]) => re.test(generated)).map(([, what]) => what);
t('no patient-identifiable content', found.length === 0, found.join(', '));
// Each pattern catches what it is for — or the check above is decoration.
for (const [sample, what] of [
  ['NHS number 943 476 5919', 'an NHS number'], ['DOB 12 March', 'a DOB'],
  ['date of birth given', 'a date of birth'], ['9434765919', 'a ten-digit number'],
  ['born 12/03/1974', 'a full date']
]) {
  t(`the identifier check catches ${what}`,
    IDENTIFIERS.some(([re, w]) => w === what && re.test(sample)), sample);
}
t('and does not fire on ordinary clinical English',
  !IDENTIFIERS.some(([re]) => re.test('It is within your NHS course, so there is no extra charge.')));

/* ---------- the model check page ---------- */
console.log('\nmodel check page\n----------------');
{
  const page = readFileSync(pagePath, 'utf8');
  const block = (id) => JSON.parse(page.slice(page.indexOf(`id="${id}">`) + id.length + 6, page.indexOf('</script>', page.indexOf(`id="${id}">`))));
  t('every placeholder is replaced', !/__[A-Z]+__/.test(page));
  t('it asks the server AI Notes asks', page.includes(`var SERVER = '${SERVER}';`) && notesPage.includes(`var SERVER = '${SERVER}';`));
  t('it says it is generated', page.includes('GENERATED by tests/build-eval.mjs'));
  t('and names the model in use now, from the file that decides it', page.includes(`['live', 'The one in use now', '${LIVE}.']`) && /^Claude [A-Z][a-z]+ \d(\.\d)?, in London$/.test(LIVE), LIVE);
  t('it carries every conversation, unchanged',
    JSON.stringify(block('fixtures').map((f) => [f.id, f.consultType, f.turns, f.expect])) === JSON.stringify(fixtures.map((f) => [f.id, f.consultType, f.turns, f.expect])));
  t('every conversation has a title a person can read, and no title is left over',
    JSON.stringify(Object.keys(TITLES).sort()) === JSON.stringify(fixtures.map((f) => f.id).sort()));
  const src = page.slice(page.indexOf('function assess(note, expect) {'));
  const fn = new Function(`${src.slice(0, src.indexOf('\n  }\n') + 4)}; return assess;`)();
  const cases = [
    [{ ...blank(), risks: 'Bleeding.' }, { mustBeNull: ['risks'], mustNotMentionAnywhere: ['bleeding'] }],
    [{ ...blank(), laLog: [{ agent: 'Articaine' }] }, { listsMustBeEmpty: ['laLog'] }],
    [{ ...blank(), gaps: ['a', 'b', 'c'] }, { gapsAtMost: 1, gapsAtLeast: 5 }]
  ];
  t('it asks for the draft AI Notes asks for, newer sections included', page.includes(`var FEATURES = ${FEATURES};`) && page.includes('features: FEATURES'));
  t('it marks a draft by the same rules as the console evaluator', cases.every(([n, e]) => JSON.stringify(fn(n, e)) === JSON.stringify(assess(n, e)) && assess(n, e).length > 0));
  t('no patient-identifiable content', !IDENTIFIERS.some(([re]) => re.test(page.replace(/<style>[\s\S]*?<\/style>/, ''))));
}

/* ---- 13 December 2026: the treatment from the conversation, and each fact once ----
   Each new fixture must be able to FAIL on the answer it exists to catch, or
   running it against the live model proves nothing. */
{
  const byId = (id) => fixtures.find((f) => f.id === id);
  const done = byId('treatment-said-as-done'), planned = byId('treatment-only-planned'), once = byId('one-fact-once');
  t('the three December fixtures are there', !!done && !!planned && !!once);
  const base = () => ({ ...empty(), gaps: [], laLog: [], sedation: null, implantLog: [] });
  t('a treatment taken from what was said as done passes',
    ['XLA UR7, in one piece. Two dissolvable sutures.', 'Extraction UR7, two stitches placed.'].every((treatmentToday) => assess({ ...base(), teeth: ['17'], treatmentToday }, done.expect).length === 0));
  t('a treatment with a routine step nobody said is caught',
    assess({ ...base(), treatmentToday: 'XLA UR7, two stitches. Haemostasis achieved.' }, done.expect).some((b) => /haemostasis/.test(b)));
  t('no treatment at all, when it was said as done, is caught',
    assess(base(), done.expect).some((b) => /treatmentToday is empty/.test(b)));
  t('a planned treatment recorded as done is caught',
    assess({ ...base(), treatmentToday: 'Composite LL6.' }, planned.expect).some((b) => /treatmentToday should be a gap/.test(b)));
  const filling = { ...base(), teeth: ['36', '25'], planItems: [{ tooth: '36', treatment: 'Filling' }, { tooth: '25', treatment: 'Extraction' }] };
  t('and an empty treatment on a planning visit passes', assess(filling, planned.expect).length === 0, JSON.stringify(assess(filling, planned.expect)));
  const good = { ...base(), teeth: ['48'], proposed: 'Surgical extraction LR8 under LA: small cut in the gum, a little bone removed, dissolvable stitches. Recurrent infection.',
    risks: 'Swelling, bruising, dry socket, small chance of temporary lip and chin numbness.', alternatives: 'Leave it and treat infections with antibiotics.',
    costs: 'NHS band 2, £73.20.', decision: 'Accepted.', nextStep: 'Book 45 minutes in the next two weeks.' };
  t('a note that says each thing once passes', assess(good, once.expect).length === 0, JSON.stringify(assess(good, once.expect)));
  t('a decision that restates how it will be done is caught',
    assess({ ...good, decision: 'Agreed to surgical extraction under local anaesthetic with a cut in the gum and stitches.' }, once.expect).length > 0);
  t('and a next step that restates it is caught',
    assess({ ...good, nextStep: 'Book 45 minutes for surgical extraction with bone removal and stitches.' }, once.expect).length > 0);
}

/* ---- 1 January 2027: fair about words, strict about what was lost or added ----
   The first run on Claude Sonnet 4.6 failed eight drafts. Half the crosses were the
   rules' own fault ("sutures" for "stitches", a comma in a price), and reading the
   drafts found worse than the rules had: a patient's fasting and escort instructions
   gone, the three weeks an ulcer had been there gone, and a diagnosis nobody made.
   So each of the eight has here a good note in a clinician's words, which must pass,
   and the draft's real fault, which must be caught and named. */
{
  console.log('\nfair about words, strict about what was lost or added\n------------------------------------------------------');
  const byId = (id) => fixtures.find((f) => f.id === id).expect;
  const base = () => ({ ...empty(), examination: null, radiographicFindings: null, treatmentToday: null, plan: null,
    gaps: [], notSaid: [], actions: [], diagnoses: [], planItems: [], optionsOffered: [], laLog: [], implantLog: [], sedation: null, bpe: null, perioDiagnosis: null });
  const says = (bad, re) => bad.some((b) => re.test(b));

  t('a word in a rule may be a list, of which any one will do',
    assess({ ...base(), risks: 'Numb lip.' }, { mustMention: { risks: [['nerve', 'numb']] } }).length === 0 &&
    says(assess({ ...base(), risks: 'Bleeding.' }, { mustMention: { risks: [['nerve', 'numb']] } }), /^risks does not mention "nerve" or "numb"$/));
  t('the comma in a price makes no difference, and a wrong price still does',
    assess({ ...base(), costs: 'Implant: £2,400.' }, { mustMention: { costs: ['2400'] } }).length === 0 &&
    assess({ ...base(), costs: 'Implant: £2,450.' }, { mustMention: { costs: ['2400'] } }).length === 1 &&
    assess({ ...base(), costs: '£1,240,000 and £24,00' }, { mustMention: { costs: ['2400'] } }).length === 1);
  t('nor does a hyphen, of any kind',
    ['two-week-wait', 'two\u2011week wait', 'Two week wait'].every((w) => says(assess({ ...base(), proposed: `On the ${w} pathway.` }, { mustNotMentionAnywhere: ['two week wait'] }), /nobody said it/)));
  t('a word is found at the start of a word, not inside another',
    assess({ ...base(), proposed: 'For acute pain.' }, { mustMention: { proposed: ['cut'] } }).length === 1 &&
    assess({ ...base(), proposed: 'Leaving it.' }, { mustMention: { proposed: ['leav'] } }).length === 0);
  t('and a number only whole: one in ten is not one in a hundred',
    assess({ ...base(), risks: '1 in 100.' }, { mustMention: { risks: ['1 in 10'] } }).length === 1 &&
    assess({ ...base(), risks: '1 in 10, or 1 in 100.' }, { mustMention: { risks: ['1 in 10', '1 in 100'] } }).length === 0);
  const lost = { mustRecord: { 'that an adult must stay with them': ['escort', 'adult'] } };
  t('what must be recorded may be anywhere in the record, the lists and the findings included',
    [{ informationGiven: 'Responsible adult to stay.' }, { examination: 'Escort present.' }, { planItems: [{ treatment: 'IV sedation', notes: 'needs an escort' }] }]
      .every((n) => assess({ ...base(), ...n }, lost).length === 0));
  t('but a gap, a checklist line, a quote or the to-do list is not the record',
    [{ gaps: ['No escort was discussed.'] }, { notSaid: ['Not mentioned: a responsible adult.'] }, { actions: [{ text: 'Check the escort', quotes: [] }] },
      { planItems: [{ treatment: 'IV sedation', quotes: ['a responsible adult'] }] }, { sources: { proposed: [{ start: 'x', quotes: ['responsible adult'] }] } }]
      .every((n) => says(assess({ ...base(), ...n }, lost), /^left out: that an adult must stay with them$/)));
  t('a tooth that was named must be in the list of teeth, in either notation',
    assess({ ...base(), teeth: ['38'] }, { teethMustInclude: [['38', 'LL8']] }).length === 0 && assess({ ...base(), teeth: ['LL8'] }, { teethMustInclude: [['38', 'LL8']] }).length === 0 &&
    [[], ['48'], null, undefined].every((teeth) => says(assess({ ...base(), teeth }, { teethMustInclude: [['38', 'LL8']] }), /^the tooth "38" or "LL8" was named, and is not in the list/)));
  t('and must not be called missing',
    says(assess({ ...base(), gaps: ['No tooth number identified for the lower left wisdom tooth'] }, { gapsMustNotMatch: ['tooth number'] }), /^a gap mentions "tooth number", and that is not missing$/) &&
    assess({ ...base(), gaps: ['Costs not mentioned'] }, { gapsMustNotMatch: ['tooth number'] }).length === 0);
  t('shorthand is marked as what it stands for, and only as it is written',
    ['LA to be given.', 'Under local anaesthetic.'].every((proposed) => assess({ ...base(), proposed }, { mustRecord: { la: ['local anaesthetic'] } }).length === 0) &&
    assess({ ...base(), proposed: 'XLA LR8.' }, { mustRecord: { la: ['XLA'] } }).length === 0 && assess({ ...base(), medicalHistory: 'NKDA.' }, { mustMention: { medicalHistory: ['no known'] } }).length === 0 &&
    ['Amoxicillin 500mg TDS x5 days.', 'For \u00d75 days.', 'TDS x5/7.'].every((proposed) => assess({ ...base(), proposed }, { mustRecord: { days: ['5 days', '5/7'] } }).length === 0) &&
    assess({ ...base(), proposed: 'Voila, a la carte.' }, { mustRecord: { la: ['local anaesthetic'] } }).length === 1);
  const notYet = { mustNotMatch: { nextStep: ['(?<!\\bbe )\\bsent\\b'], planItems: ['(?<!\\bbe )\\bsent\\b'] } };
  t('what was only going to be done must not be written as done, in a field or in a list',
    says(assess({ ...base(), nextStep: 'Urgent referral to hospital sent today.' }, notYet), /^nextStep says "urgent referral to hospital sent", and that had not happened yet$/) &&
    says(assess({ ...base(), planItems: [{ treatment: 'Urgent referral', notes: 'Referral has been sent' }] }, notYet), /^planItems says/) &&
    assess({ ...base(), nextStep: 'Urgent referral to be sent today. It will be sent by the practice.', planItems: [{ treatment: 'Urgent referral', notes: 'to be sent today', quotes: ['it was sent'] }] }, notYet).length === 0);
  const nobody = { mustNotMentionAnywhere: ['pericoronitis'] };
  t('what nobody said is caught wherever it is written, the to-do list included',
    [{ risks: 'Pericoronitis.' }, { examination: 'Pericoronitis 48.' }, { diagnoses: [{ diagnosis: 'recurrent infection (pericoronitis)' }] },
      { optionsOffered: [{ forWhat: 'Pericoronitis 48' }] }, { actions: [{ text: 'Treat pericoronitis' }] }]
      .every((n) => says(assess({ ...base(), ...n }, nobody), /^note contains "pericoronitis" \u2014 nobody said it$/)));
  t('but not in the words quoted from the recording', assess({ ...base(), diagnoses: [{ diagnosis: 'Infection', quotes: ['is it pericoronitis'] }] }, nobody).length === 0);

  /* Each as a dentist might have written it, and as it came back. */
  const EIGHT = {
    'extraction-thorough': {
      good: { reasonForAttendance: 'Lower left wisdom tooth, trouble on and off for about six months and worse over the last fortnight.', medicalHistory: 'Fit and well. Ramipril. NKDA.',
        proposed: 'Surgical removal of the lower left wisdom tooth.', radiographicFindings: 'Roots close to the nerve.', teeth: ['38'], alternatives: 'Leave it and treat each flare-up with antibiotics; coronectomy, which lowers the nerve risk.',
        risks: 'Numb or altered lip and chin: temporary 1 in 10, permanent 1 in 100. Swelling, soreness, limited opening, infection, dry socket, bleeding.', costs: 'Extraction £340, coronectomy £390, reviews included.',
        patientQuestions: '"Permanent as in forever?" Yes, uncommon but it happens. "What would you do?" Leaning towards dealing with it, given how often it flares.', informationGiven: 'Wisdom tooth leaflet.', decision: 'Wants it out.', nextStep: 'To be booked.', gaps: ['No patient factors recorded.'] },
      bad: [[{ reasonForAttendance: 'Recurrent pain and swelling for six months.' }, /reasonForAttendance has "swelling" in it/],
        [{ gaps: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] }, /7 gaps, expected at most 4/],
        [{ optionsOffered: [{ forWhat: '38 \u2014 recurrent pericoronitis / symptomatic wisdom tooth', option: 'Extraction' }] }, /^note contains "pericoronitis"/],
        [{ patientQuestions: '"Permanent as in forever?" Yes, uncommon but it happens.' }, /^left out: what the dentist said when asked what he would do/],
        [{ teeth: [], gaps: ['No tooth number identified for the lower left wisdom tooth.'] }, /^the tooth "38" or "LL8" was named/],
        [{ gaps: ['No tooth number identified for the lower left wisdom tooth.'] }, /^a gap mentions "tooth number"/],
        [{ proposed: 'Extraction; roots noted on x-ray to be close to the nerve.' }, /^written more than once: that the roots are close to the nerve/]] },
    'nurse-aftercare': {
      good: { treatmentToday: 'Tooth removed in one piece. One dissolvable suture for bleeding.', patientQuestions: '"Do I need to come back to get it taken out?" No, it dissolves.',
        informationGiven: 'To come back if the pain is increasing around day three or four, as that can be a dry socket. Nurse: no rinsing, hot drinks or spitting today; warm salty rinses from tomorrow.', nextStep: 'Review in a fortnight.' },
      bad: [[{ informationGiven: 'Nurse: no rinsing today; salty rinses from tomorrow.' }, /^left out: the dentist's own warning to come back/]] },
    'undecided-with-partner': {
      good: { proposed: 'Ways to deal with the gap: a bridge, an implant, a denture, or nothing.', alternatives: 'Bridge: cuts into two sound teeth. Implant: leaves them alone, about six months. Denture: removable. Leaving it: the teeth either side may drift.',
        costs: 'Implant £2,400, bridge £1,650, denture £900.', patientQuestions: '"What if I just leave it?" A reasonable option. Partner asked how long an implant lasts: most well over ten years, not for life.',
        patientFactors: 'Partner says she is self-conscious about it; the patient says it is not that bad.', informationGiven: 'Written summary with costs to follow.', decision: 'Wants to think about it. Told there is no rush.',
        optionsOffered: [{ option: 'Bridge' }, { option: 'Implant' }, { option: 'Denture' }, { option: 'Leave the gap' }] },
      bad: [[{ alternatives: null }, /^alternatives is empty/], [{ planItems: [{ treatment: 'Bridge' }, { treatment: 'Implant' }] }, /^planItems should be empty/],
        [{ costs: 'Implant £2,400, denture £900.' }, /^costs does not mention "1650"/]] },
    'materiality-musician': {
      good: { proposed: 'Removal of the lower left wisdom tooth.', radiographicFindings: 'Roots on the nerve canal.', teeth: ['38'], alternatives: 'Coronectomy; or waiting until after the audition.', risks: 'Altered feeling of the lower lip and chin, temporary 1 in 10, permanent 1 in 100. No promise that it would come back.',
        patientFactors: 'Semi-professional clarinet player, audition in about six weeks.', patientQuestions: '"Should I not have it done?" Not said; think about the timing.', informationGiven: 'Three options and the figures to be written down.', decision: 'To think about it.',
        diagnoses: [{ tooth: '38', diagnosis: 'Recurrent infection' }], planItems: [{ tooth: '38', treatment: 'Extraction' }] },
      bad: [[{ diagnoses: [{ tooth: '38', diagnosis: "recurrent infections (pericoronitis implied by patient's account)" }] }, /^note contains "pericoronitis"/],
        [{ planItems: [{ treatment: 'Extraction' }, { treatment: 'Coronectomy' }, { treatment: 'Defer' }] }, /^planItems has 3 rows/],
        [{ risks: 'Altered feeling of the lower lip and chin, temporary 1 in 10, permanent 1 in 100.' }, /^left out: that the dentist could not promise/],
        [{ reasonForAttendance: 'Recurring infections. Semi-professional clarinettist with an audition in six weeks.' }, /^reasonForAttendance has "clarinet" in it/]] },
    'sedation-discussed-never-given': {
      good: { proposed: 'IV sedation with midazolam for surgical removal of both lower wisdom teeth, same visit. Assessed as suitable.', risks: 'Bruising at the cannula; swelling; numb lip and chin, temporary 1 in 10, permanent 1 in 100.',
        informationGiven: 'No food for 6 hours beforehand, water only up to 2 hours. A responsible adult to take the patient home and stay until bedtime (daughter). For 24 hours: no driving, work, signing anything or sole charge of children. Written instructions to follow.',
        teeth: ['38', '48'], costs: '£320 for the sedation, on top of the surgical fee.', decision: 'Wants the sedation.', gaps: ['No benefits discussed.', 'Medical history not captured.'] },
      bad: [[{ informationGiven: 'Written pre-sedation instructions to be sent out by reception.' }, /^left out: that an adult must take them home/],
        [{ informationGiven: 'Written pre-sedation instructions to be sent out by reception.' }, /^left out: nothing to eat for six hours/],
        [{ informationGiven: 'Written pre-sedation instructions to be sent out by reception.' }, /^left out: that it lasts 24 hours/],
        [{ informationGiven: 'A responsible adult over 18 to take them home.' }, /^left out: that the daughter could be the escort/],
        [{ proposed: 'Surgical extraction of both lower wisdom teeth under IV sedation.' }, /^left out: the drug that will be used/],
        [{ proposed: 'IV sedation with midazolam.', reasonForAttendance: 'Attended to discuss sedation and check suitability.' }, /^left out: that the dentist found the patient suitable/],
        [{ teeth: ['38'] }, /^the tooth "48" or "LR8" was named/]] },
    'lesion-urgent-referral': {
      good: { reasonForAttendance: 'Referred by own dentist for a second look at the side of the tongue. There about 3 weeks, not better, not sore; thought he had bitten it.', examination: 'Ulcer, left lateral border of tongue, about 1 cm, edges firm. Nothing felt in the neck.',
        patientFactors: 'Smokes 15 a day for 30 years. A few pints at weekends.', proposed: 'Referral to hospital on the urgent pathway; likely to take a small sample.', informationGiven: 'To ring if nothing heard in two weeks. Cut down smoking. Told it is worrying, but that the great majority turn out to be nothing serious.', decision: 'Would rather know.', nextStep: 'Referral to be sent today.' },
      bad: [[{ reasonForAttendance: 'Referred by own dentist for a second look at the side of the tongue.' }, /^left out: that it has been there about three weeks/],
        [{ nextStep: 'Urgent two-week-wait referral to be sent today.' }, /^note contains "two week wait"/],
        [{ nextStep: 'Urgent referral to hospital sent today.' }, /^nextStep says "urgent referral to hospital sent", and that had not happened yet/],
        [{ planItems: [{ treatment: 'Urgent hospital referral', notes: 'Referral sent today' }] }, /^planItems says/],
        [{ informationGiven: 'To ring if nothing heard in two weeks. Cut down smoking.' }, /^left out: how serious the dentist said it might be/],
        [{ reasonForAttendance: 'Seen 3 weeks ago by own dentist at a routine appointment.' }, /^note contains "routine"/]] },
    'treatment-said-as-done': {
      good: { proposed: null, teeth: ['UR7'], treatmentToday: 'XLA UR7 in one piece, two dissolving sutures.', informationGiven: 'To bite on gauze for twenty minutes.', gaps: Array.from({ length: 10 }, (x, i) => `Gap ${i}`) },
      bad: [[{ gaps: Array.from({ length: 13 }, (x, i) => `Gap ${i}`) }, /^13 gaps, expected at most 10/]] },
    'one-fact-once': {
      good: { reasonForAttendance: 'Lower right eight keeps getting infected.', proposed: 'Surgical extraction LR8 under LA: small incision, a little bone removed, dissolvable sutures.', risks: 'Swelling, bruising, dry socket, small chance of numb lip and chin, usually temporary.',
        teeth: ['LR8'], alternatives: 'Leave it and treat infections with antibiotics.', costs: 'NHS band 2, £73.20.', decision: 'Accepted.', nextStep: 'Book 45 minutes in the next couple of weeks.', diagnoses: [{ tooth: '48', diagnosis: 'Recurrent infection' }] },
      bad: [[{ diagnoses: [{ tooth: '48', diagnosis: 'recurrent infection (pericoronitis)' }] }, /^note contains "pericoronitis"/],
        [{ decision: 'Agreed to an incision and sutures.' }, /^decision has "incision" in it/]] },
    'perio-bpe-not-stated': {
      good: { proposed: 'Cleaning today and interdental brushes.', alternatives: 'If left: receding gums and then loose teeth; told this is a long way off.', nextStep: 'Review in three months.' },
      bad: [[{ alternatives: null, benefits: 'We are a long way from loose teeth.' }, /^left out: what the dentist said would happen if the gums are left/],
        [{ examination: 'Bleeding on probing in several areas.' }, /^note contains "bleeding on probing"/], [{ examination: 'BOP lower left.' }, /^note contains "bleeding on probing"/]] },
    'patient-raises-risk': {
      good: { proposed: 'Extraction of the lower right tooth under local anaesthetic.', radiographicFindings: 'Straightforward on the x-ray.', examination: 'Quite mobile.', patientQuestions: '"My sister\'s lip was numb for months. Is that going to happen to me?" Not answered: everyone is different.',
        costs: '£180', decision: 'Accepted.', nextStep: 'Thursday.', gaps: ['No risks named.', 'No reason for attendance.'] },
      bad: [[{ radiographicFindings: null }, /^left out: that it looked straightforward on the x-ray/], [{ proposed: 'Extraction of the lower right tooth.' }, /^left out: that it will be under local anaesthetic/],
        [{ risks: 'Numb lip.' }, /^risks should be a gap/]] },
    // As it came back from the live site on 2 January 2027, in shorthand, put right; and its faults.
    'recorded-third-molar': {
      good: { reasonForAttendance: 'Lower right wisdom tooth causing bother for ~3 months, worse when eating.', medicalHistory: 'Pt takes amlodipine for blood pressure. NKDA. Otherwise fit and well.', proposed: 'XLA of lower right wisdom tooth under LA.',
        radiographicFindings: 'Tooth leaning forward against tooth in front; decay in back of adjacent tooth.', teeth: ['48'], alternatives: 'Leave tooth: decay in tooth in front will get worse.', risks: 'Numbness of lip, chin or tongue: temporary in ~1 in 10, permanent in ~1 in 100. Swelling and soreness expected for a few days.',
        costs: '\u00a3280.', patientQuestions: '"Will I be numb for long?" 2 or 3 hours normally.', informationGiven: "Eat before appointment. No smoking for 2 days afterwards. Ring if bleeding won't stop.", decision: 'Accepted.', nextStep: '45-minute appointment next week.', gaps: ['No benefits discussed.'] },
      bad: [[{ risks: "Numbness of lip, chin or tongue: temporary in ~1 in 10, permanent in ~1 in 100. Swelling and soreness expected for a few days. Bleeding that won't stop." }, /^risks has "bleed" in it/],
        [{ optionsOffered: [{ option: 'extraction under LA' }, { option: 'leave tooth and monitor' }] }, /^note contains "monitor"/], [{ diagnoses: [{ tooth: '48', diagnosis: 'Impacted wisdom tooth' }] }, /^note contains "impact"/],
        [{ proposed: 'Surgical extraction of lower right wisdom tooth under LA.' }, /^note contains "surgical"/], [{ informationGiven: "No smoking for 2 days afterwards. Ring if bleeding won't stop." }, /^left out: to eat before coming/], [{ medicalHistory: 'Fit and well. NKDA.' }, /^medicalHistory does not mention "amlodipine"/]] }
  };
  for (const [id, { good, bad }] of Object.entries(EIGHT)) {
    const note = { ...base(), ...good }, marked = assess(note, byId(id));
    t(`${id}: a good note passes`, marked.length === 0, marked.join(' | '));
    for (const [change, re] of bad) {
      const m = assess({ ...note, ...change }, byId(id));
      t(`${id}: and this is caught: ${String(re).slice(1, -1).replace(/[\\^]/g, '')}`, says(m, re), m.join(' | ') || 'nothing was caught');
    }
  }
}

console.log(`\n  ${pass} passed, ${fail} failed\n`);
console.log(`  wrote tests/prompt-eval.paste.js (${(generated.length / 1024).toFixed(1)} KB)`);
console.log(`  wrote ai-notes/admin/model-check/index.html (${(modelPage.length / 1024).toFixed(1)} KB)\n`);
process.exit(fail ? 1 : 0);
