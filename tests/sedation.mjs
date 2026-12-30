/* Tests for the sedation pre-assessment form (sedation/index.html).
 *
 * Written 15 November 2026, BEFORE restructuring the form, because it had no
 * behavioural cover at all — the only thing any suite knew about it was that
 * its URL answered. A 2,900-line clinical form is not somewhere to make a
 * large change and hope.
 *
 * The form is one file with a clean seam: `state`, `get`/`set`, a `STEPS`
 * array, `clinicalFlags()`, `missingItems()` and `summaryView()`. All of it is
 * reachable from jsdom, so these tests drive the real page through the real
 * click dispatcher rather than calling internals — a test that sets state
 * directly would not have caught the override bug, because the bug is in the
 * rule that reads it.
 */
import { JSDOM, VirtualConsole } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const FILE = join(here, '..', 'sedation', 'index.html');
const html = readFileSync(FILE, 'utf8');

let pass = 0, fail = 0;
const failures = [];
function ok(what, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + what); return true; }
  fail++;
  failures.push(what);
  console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 400) : ''));
  return false;
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }

/* ---------- harness ---------- */

async function boot() {
  const vc = new VirtualConsole();
  const errors = [];
  /* jsdom implements no scrolling, and the form scrolls each step into view.
     Those notices are the harness's, not the page's, so they are not errors. */
  const noise = /Not implemented: Window.*scroll|Not implemented: HTMLCanvasElement/i;
  vc.on('jsdomError', (e) => { if (!noise.test(e.message)) errors.push(e.message); });
  vc.on('error', (e) => { if (!noise.test(String(e))) errors.push(String(e)); });
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://oralsurgeryassess.com/sedation/',
    virtualConsole: vc
  });
  const win = dom.window;
  // The form registers a service worker and matchMedia; neither exists here.
  win.matchMedia = win.matchMedia || ((q) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}
  }));
  win.print = () => {};
  await tick(60);
  return { dom, win, doc: win.document, errors };
}

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/* Every interaction goes through the page's own click dispatcher, so the tests
   exercise the same path a finger does. */
function click(el) {
  if (!el) throw new Error('click: no element');
  el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true, cancelable: true }));
}
const act = (doc, a, extra = '') =>
  doc.querySelector(`[data-act="${a}"]${extra}`);
const actAll = (doc, a) => [...doc.querySelectorAll(`[data-act="${a}"]`)];

/* Matched by reading the attribute rather than by a selector: the values are
   clinical wording and contain slashes, commas and en dashes. */
function radio(doc, key, val) {
  const b = [...doc.querySelectorAll(`[data-act="radio"][data-key="${key}"]`)]
    .find((x) => x.getAttribute('data-val') === val);
  if (!b) {
    const had = [...doc.querySelectorAll(`[data-act="radio"][data-key="${key}"]`)]
      .map((x) => x.getAttribute('data-val'));
    throw new Error(`radio ${key}=${val} not on screen (have: ${had.join(' | ') || 'nothing'})`);
  }
  click(b);
}
function num(doc, key, val) {
  const b = [...doc.querySelectorAll(`[data-act="num"][data-key="${key}"]`)]
    .find((x) => x.getAttribute('data-val') === String(val));
  if (!b) throw new Error(`num ${key}=${val} not on screen`);
  click(b);
}
/* Checkboxes come in two flavours: plain lists use data-act="toggle" and the
   grouped systems enquiry uses "toggleGroup". Either is fine to the finger, so
   either is fine here. */
function toggle(doc, key, val) {
  const b = [...doc.querySelectorAll(`[data-act="toggle"][data-key="${key}"], [data-act="toggleGroup"][data-key="${key}"]`)]
    .find((x) => x.getAttribute('data-val') === val);
  if (!b) {
    const had = [...doc.querySelectorAll(`[data-act="toggle"][data-key="${key}"], [data-act="toggleGroup"][data-key="${key}"]`)]
      .map((x) => x.getAttribute('data-val'));
    throw new Error(`toggle ${key}=${val} not on screen (have: ${had.join(' | ') || 'nothing'})`);
  }
  click(b);
}
function field(doc, name, value) {
  const el = doc.querySelector(`[data-field="${name}"]`);
  if (!el) throw new Error(`field ${name} not on screen`);
  el.value = value;
  el.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
  el.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
}
const stepHeading = (doc) => {
  const h = doc.querySelector('h2.step');
  return h ? h.textContent.trim() : null;
};
const railLabels = (doc) => [...doc.querySelectorAll('.rail-label')].map((e) => e.textContent.trim());
/* What is actually on the screen. body.textContent includes the text of any
   inline <script> in the body — and this form is one file with its script
   there — so the naive version matched the page's own source code. It made
   assertions pass by finding the comment that describes the behaviour instead
   of the behaviour, which is worse than failing. */
const screen = (doc) => {
  const root = doc.body.cloneNode(true);
  root.querySelectorAll('script, style, template, noscript').forEach((e) => e.remove());
  return root.textContent.replace(/\s+/g, ' ').trim();
};

async function begin(ctx) {
  click(act(ctx.doc, 'begin'));
  await tick(20);
}
/* Alternatives are tried IN ORDER, each as its own pattern, so "Physical
   status|Patient" cannot land on "Patient details" just because a single
   alternation regex matched it first. The step names change as the form is
   restructured, which is why these tests name a step by what it is rather
   than by its position. */
async function goStep(ctx, labels) {
  const have = railLabels(ctx.doc);
  let idx = -1;
  for (const want of String(labels).split('|')) {
    idx = have.findIndex((l) => new RegExp(want, 'i').test(l));
    if (idx >= 0) break;
  }
  if (idx < 0) throw new Error(`no step matching ${labels} — have ${have.join(', ')}`);
  click(actAll(ctx.doc, 'goto')[idx]);
  await tick(20);
  return have[idx];
}

/* ---------- the suite ---------- */

async function testBoots() {
  section('The form loads and starts');
  const ctx = await boot();
  ok('it loads without a script error', ctx.errors.length === 0, ctx.errors.join(' | '));
  ok('the intro names it an adult pre-assessment',
    /adult patients aged 18 and over/i.test(screen(ctx.doc)), screen(ctx.doc).slice(0, 200));
  ok('keeping a copy on the device is OFF to begin with',
    act(ctx.doc, 'toggleDraft').getAttribute('aria-pressed') === 'false');
  await begin(ctx);
  ok('Begin opens the first step', !!stepHeading(ctx.doc), stepHeading(ctx.doc));
  ok('and the rail lists every step', railLabels(ctx.doc).length >= 8, railLabels(ctx.doc).join(' | '));
  return ctx;
}

/* Filling a whole assessment the way a clinician would, through the UI, and
   then reading the summary. This is the test that tells a refactor whether the
   form still works end to end. */
async function fillStraightforward(ctx, opts = {}) {
  const d = ctx.doc;
  await begin(ctx);

  /* Step 1 — patient and physical status, merged on 15 November 2026. */
  field(d, 'name', 'Test Patient');
  field(d, 'dob', '1985-04-12');
  radio(d, 'sex', 'Male');
  field(d, 'phone', '01416473135');
  field(d, 'assessedBy', 'A McCann');
  field(d, 'date', '2026-11-16');
  field(d, 'treatmentDate', opts.treatmentDate || '2026-11-30');
  radio(d, 'asa', 'II');
  field(d, 'wtKg', '78');
  field(d, 'htCm', '178');
  field(d, 'bpSys', '128');
  field(d, 'bpDia', '78');
  field(d, 'pulse', '68');
  field(d, 'spo2', '98');

  await goStep(ctx, 'Medical history');
  if (opts.byHand) {
    toggle(d, 'history', 'none');
    radio(d, 'capacity', 'Yes');
    radio(d, 'anaesProblem', 'No');
    radio(d, 'anaesFamily', 'No');
  } else {
    click(act(d, 'normal', '[data-block="history"]'));
    await tick(15);
  }

  await goStep(ctx, 'Airway');
  radio(d, 'mallampati', 'II');          // never filled by a button, by design
  if (opts.byHand) {
    radio(d, 'mouthOpening', '>3cm');
    radio(d, 'neck', 'Normal');
    radio(d, 'facialAbn', 'No');
    radio(d, 'osa', 'No');
    radio(d, 'beard', 'No');
    radio(d, 'gag', 'None');
    toggle(d, 'dentition', 'Nothing of note');
  } else {
    click(act(d, 'normal', '[data-block="airway"]'));
    await tick(15);
  }

  await goStep(ctx, 'Medications & social|Medications');
  if (opts.byHand) {
    radio(d, 'allergyStatus', 'No known drug allergies');
    radio(d, 'cnsDepressant', 'No');
    toggle(d, 'drugs', 'None');
    radio(d, 'smoking', 'Non');
  } else {
    click(act(d, 'normal', '[data-block="meds"]'));
    await tick(15);
    click(act(d, 'normal', '[data-block="social"]'));
    await tick(15);
  }

  await goStep(ctx, 'Anxiety & need|MDAS');
  if (!opts.skipMdas) for (const q of ['q1', 'q2', 'q3', 'q4', 'q5']) num(d, 'mdas_' + q, 4);
  if (!opts.skipIosn) { num(d, 'iosn2', 2); num(d, 'iosn3', 3); }

  await goStep(ctx, 'Technique & justification|Justification');
  field(d, 'plannedTreatment', 'Surgical removal of lower left wisdom tooth');
  radio(d, 'technique', opts.technique || 'IV Midazolam');
  await tick(15);
  if (!opts.skipContra) {
    const nb = act(d, 'normal', '[data-block="contra"]');
    if (nb) { click(nb); await tick(15); }
    if (d.querySelector('[data-act="radio"][data-key="venousAccess"]')) radio(d, 'venousAccess', 'Straightforward');
  }
  toggle(d, 'indications', 'Dental phobia / anxiety');
  radio(d, 'prevSedation', 'No');
  if (!opts.skipWhy) click(actAll(d, 'phrase').find((b) => b.getAttribute('data-val') === 'alternatives'));

  await goStep(ctx, 'Plan & discharge|Summary & plan|Escort');
  radio(d, 'fit', 'Yes');
  field(d, 'clinician', 'A McCann');
  field(d, 'signDate', '2026-11-16');
  click(act(d, 'normal', '[data-block="arrangements"]'));
  await tick(15);
  field(d, 'escortName', 'Jane Smith, sister');
  field(d, 'escortPhone', '07700900000');
  radio(d, 'fastingPolicy', 'Light meal up to 2 hours before');
  return ctx;
}

/* A drawn signature needs a canvas, which jsdom does not have. The form
   already offers a typed attestation for anyone who cannot draw one, and that
   is the path these tests take.

   Idempotent, deliberately: data-act="signMode" TOGGLES, so a second call that
   switched the mode again would take the typed field away and leave the
   declaration unsigned. Called twice in a row — which happens whenever an
   amendment voids the signatures — the first version silently undid itself. */
async function attest(ctx) {
  const d = ctx.doc;
  const names = { patient: 'Test Patient', clinician: 'A McCann' };
  for (const role of ['patient', 'clinician']) {
    if (!d.querySelector(`[data-field="${role}TypedName"]`)) {
      const sw = [...d.querySelectorAll('[data-act="signMode"]')]
        .find((b) => b.getAttribute('data-role') === role);
      if (sw) { click(sw); await tick(15); }
    }
    const inp = d.querySelector(`[data-field="${role}TypedName"]`);
    if (inp) field(d, role + 'TypedName', names[role]);
    await tick(10);
  }
  await tick(20);
  return ['patient', 'clinician'].every((r) => !!d.querySelector(`[data-field="${r}TypedName"]`));
}

async function testFullPass() {
  section('A straightforward assessment, filled through the UI');
  const ctx = await boot();
  await fillStraightforward(ctx);
  const d = ctx.doc;
  ok('no script error while filling it in', ctx.errors.length === 0, ctx.errors.join(' | '));

  await goStep(ctx, 'Declarations');
  ok('the declarations step says it is not a consent form',
    /not a consent form/i.test(screen(d)), screen(d).slice(-400));

  await attest(ctx);

  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }
  const txt = screen(d);
  /* The summary lists what is left as "Incomplete: <item> (step N)". The first
     version of this looked for "still to complete", which the page never says,
     so it passed whatever the form reported. */
  ok('the summary reports nothing outstanding',
    !/\bIncomplete:/.test(txt), (txt.match(/Incomplete:.{0,200}/) || [''])[0]);
  ok('and the BMI was calculated from the height and weight',
    /24\.6/.test(txt), (txt.match(/.{0,40}BMI.{0,60}/i) || [''])[0]);
  return ctx;
}

/* THE DEFECT this suite was written to pin (15 November 2026). IOSN Part 1 can
   be scored directly instead of being derived from the MDAS — that override is
   there for the patient who will not or cannot complete the five MDAS items.
   iosnTotal() honours it, but missingItems() separately demanded all five MDAS
   items, so the form reported "MDAS (all five items)" outstanding for ever and
   could never be completed that way. Two rules about one fact, disagreeing. */
async function testOverrideSatisfiesCompleteness() {
  section('Scoring anxiety directly instead of through the MDAS');
  const ctx = await boot();
  await fillStraightforward(ctx, { skipMdas: true });
  const d = ctx.doc;

  await goStep(ctx, 'Anxiety & need|IOSN');
  num(d, 'iosn1Override', 3);
  await tick(20);
  /* Matched against the wording the page actually renders: "Total IOSN
     score8/ 12High need", with no space after "score". A \b before the digit
     cannot match there, so the first version of this could never fail. */
  ok('the IOSN total is calculated from the overridden anxiety score',
    /Total IOSN score\s*8\s*\/\s*12/.test(screen(d)) && /High need/.test(screen(d)),
    (screen(d).match(/.{0,20}Total IOSN.{0,70}/) || [''])[0]);

  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }

  const txt = screen(d);
  ok('an overridden anxiety score completes the form without the MDAS',
    !/MDAS \(all five items\)/.test(txt) && !/\bIncomplete:/.test(txt),
    (txt.match(/Incomplete:.{0,200}/) || [''])[0]);
}

/* The other half of the rule above, and the half a mutation sweep showed was
   untested: it must still BLOCK when the anxiety assessment is missing
   altogether. Loosening the rule to let an override through is only safe if
   scoring nothing is still caught — otherwise the form would sign off with no
   anxiety assessment of any kind, which is the thing it exists to record. */
async function testMissingAnxietyStillBlocks() {
  section('No anxiety score at all is still outstanding');
  const ctx = await boot();
  await fillStraightforward(ctx, { skipMdas: true, skipIosn: true });
  const d = ctx.doc;
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }
  const txt = screen(d);
  ok('with nothing scored, the anxiety score is reported outstanding',
    /Anxiety score \(the MDAS, or scored directly\)/.test(txt),
    (txt.match(/Incomplete:.{0,220}/) || ['nothing reported outstanding'])[0]);
  ok('and so are the medical and treatment-complexity parts',
    /IOSN medical and treatment-complexity parts/.test(txt),
    (txt.match(/Incomplete:.{0,220}/) || ['nothing reported outstanding'])[0]);
  ok('so the form does not present itself as finished',
    /\bIncomplete:/.test(txt), txt.slice(-200));
}

async function testFlags() {
  section('The flags that should appear, and those that should not');
  const ctx = await boot();
  await fillStraightforward(ctx);
  const d = ctx.doc;

  await goStep(ctx, 'Patient & physical|Physical status');
  radio(d, 'asa', 'IV');
  field(d, 'bpSys', '190'); field(d, 'bpDia', '125');
  field(d, 'spo2', '92');
  await goStep(ctx, 'Airway');
  radio(d, 'mallampati', 'IV');
  radio(d, 'mouthOpening', '<2cm');
  radio(d, 'osa', 'Yes');
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }
  const txt = screen(d);

  for (const [what, re] of [
    ['ASA IV is called not suitable for sedation in primary care',
      /ASA IV[^.]*not suitable for conscious sedation in primary care\. Refer to hospital/i],
    ['a severely raised blood pressure says do not sedate', /190\/125[^.]*(severely raised|Do not sedate)/i],
    ['an oxygen saturation under 95% is flagged', /92%[^.]*below 95/i],
    ['Mallampati IV is flagged as a difficult airway view', /Mallampati IV[^.]*difficult airway/i],
    ['mouth opening under 2 cm is flagged', /under 2 cm/i],
    ['sleep apnoea is flagged', /sleep apnoea[^.]*obstruction/i]
  ]) ok(what, re.test(txt), (txt.match(/.{0,80}(ASA IV|190\/125|92%|Mallampati|2cm|apnoea).{0,120}/i) || [''])[0]);

  ok('and the prompts are offered as prompts, not determinations',
    /prompts for clinical consideration, not determinations/i.test(txt));
}

async function testStaleAnswersDropped() {
  section('An answer that no longer applies is dropped, not left to print');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  await goStep(ctx, 'Medical history');
  radio(d, 'capacity', 'No');
  await tick(20);
  const ta = d.querySelector('[data-field="bestInterests"]');
  ok('answering No to capacity asks for the best-interests decision', !!ta);
  if (ta) { field(d, 'bestInterests', 'Consulted next of kin and advocate.'); }
  radio(d, 'capacity', 'Yes');
  await tick(20);
  await goStep(ctx, 'Declarations');
  await tick(10);
  ok('changing it back drops what was typed, so it cannot print invisibly',
    !/Consulted next of kin/.test(screen(d)),
    (screen(d).match(/.{0,60}Consulted next of kin.{0,60}/) || [''])[0]);
}

async function testPrivacy() {
  section('What the form keeps, and what it does not');
  const ctx = await boot();
  const src = html;
  ok('identifying fields are listed as private and kept out of a draft',
    /var PRIVATE_FIELDS = \[/.test(src) && /"name", "dob"/.test(src));
  /* Read off the SCREEN, not the source: these sentences are built by
     concatenation, so "included in an export" exists only once rendered. */
  const intro = screen(ctx.doc);
  ok('and the intro tells the patient a saved copy holds no identifying detail',
    /no name, date of birth, address, phone, escort contact, or signatures/i.test(intro),
    (intro.match(/.{0,80}saved copy.{0,160}/i) || [''])[0]);
  await begin(ctx);
  const step1 = screen(ctx.doc);
  ok('and the first step says identifying details are not kept',
    /None is kept on the device or included in an export/i.test(step1),
    (step1.match(/.{0,60}used for this session.{0,180}/i) || [''])[0]);
  ok('age is derived and stored in place of the date of birth',
    /the age below is derived and stored in place of the date of birth/i.test(step1),
    (step1.match(/.{0,40}age below.{0,100}/i) || [''])[0]);
  return ctx;
}

/* The step keys the checklist sends you to. stepIndex() returns 0 for a key
   that no longer exists, so a stale one quietly points at the wrong screen —
   and merging twelve steps into eight on 15 November 2026 stranded three of
   them. Production stays forgiving; this is what refuses to be. */
async function testStepKeysExist() {
  section('Every step the checklist points at exists');
  const keys = [...html.matchAll(/^    key: "([a-z]+)"/gm)].map((m) => m[1]);
  ok('the form has eight steps', keys.length === 8, keys.join(', '));
  const referenced = new Set([
    ...[...html.matchAll(/stepIndex\("([a-z]+)"\)/g)].map((m) => m[1]),
    ...[...html.matchAll(/step: "([a-z]+)" \}/g)].map((m) => m[1])
  ]);
  const stranded = [...referenced].filter((k) => !keys.includes(k));
  ok('and nothing points at a step that was merged away', stranded.length === 0,
    'stranded: ' + stranded.join(', ') + ' — steps are ' + keys.join(', '));
}

/* The buttons that fill a block's remaining answers. The one that matters is
   the third: a button that silently undid a recorded finding would be worse
   than any amount of tapping. */
async function testFillAsNormal() {
  section('Filling the rest of a block as unremarkable');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  await goStep(ctx, 'Medical history');

  const btn = () => act(d, 'normal', '[data-block="history"]');
  ok('the button says how many answers it will write',
    /\d+$/.test(btn().textContent.trim()), btn().textContent);
  ok('and says what pressing it records',
    /no relevant medical history, capacity to consent/i.test(screen(d)),
    screen(d).slice(0, 300));

  // A finding recorded FIRST must survive the button.
  toggle(d, 'history', 'asthma');
  await tick(15);
  radio(d, 'anaesProblem', 'Yes');
  await tick(15);
  click(btn());
  await tick(20);
  const txt = screen(d);
  ok('an answer already recorded is not overwritten',
    /Asthma/.test(txt) && !!d.querySelector('[data-field="anaesProblemDetail"]'),
    txt.slice(0, 200));
  ok('but the blanks beside it are filled',
    !!d.querySelector('[data-act="radio"][data-key="capacity"][aria-pressed="true"]'),
    [...d.querySelectorAll('[data-act="radio"][data-key="capacity"]')]
      .map((b) => b.getAttribute('data-val') + '=' + b.getAttribute('aria-pressed')).join(' '));
  ok('and the button is gone once there is nothing left to fill', !btn(),
    btn() ? btn().textContent : 'gone');

  // Mallampati is deliberately excluded — it has no unambiguous normal.
  await goStep(ctx, 'Airway');
  click(act(d, 'normal', '[data-block="airway"]'));
  await tick(20);
  ok('the airway button leaves Mallampati for the clinician',
    ![...d.querySelectorAll('[data-act="radio"][data-key="mallampati"]')]
      .some((b) => b.getAttribute('aria-pressed') === 'true'),
    [...d.querySelectorAll('[data-act="radio"][data-key="mallampati"]')]
      .map((b) => b.getAttribute('data-val') + '=' + b.getAttribute('aria-pressed')).join(' '));
  ok('and fills the rest of the airway block',
    [...d.querySelectorAll('[data-act="radio"][data-key="mouthOpening"],[data-act="radio"][data-key="neck"],[data-act="radio"][data-key="gag"]')]
      .filter((b) => b.getAttribute('aria-pressed') === 'true').length === 3);
}

/* Technique-specific contraindications, and the thing that makes them safe:
   switching technique must take the other technique's answers with it. An
   answer given about inhalation has no business on a record about an IV. */
async function testTechniqueBranching() {
  section('Contraindications follow the technique');
  const ctx = await boot();
  const d = ctx.doc;
  await fillStraightforward(ctx, { technique: 'Inhalation', skipContra: true });
  await goStep(ctx, 'Technique & justification');

  ok('inhalation asks about a blocked nose and B12',
    !!d.querySelector('[data-act="radio"][data-key="niNose"]') &&
    !!d.querySelector('[data-act="radio"][data-key="niB12"]'), screen(d).slice(0, 400));
  ok('and not about myasthenia, which is a benzodiazepine question',
    !d.querySelector('[data-act="radio"][data-key="cvMyasthenia"]'));

  radio(d, 'niNose', 'Yes');
  radio(d, 'niB12', 'No');
  await tick(15);
  radio(d, 'technique', 'IV Midazolam');
  await tick(20);
  ok('switching to IV asks the benzodiazepine questions instead',
    !!d.querySelector('[data-act="radio"][data-key="cvMyasthenia"]') &&
    !d.querySelector('[data-act="radio"][data-key="niNose"]'));
  ok('and venous access, which only an IV needs',
    !!d.querySelector('[data-act="radio"][data-key="venousAccess"]'));

  // Back again: the earlier answers must be gone, not remembered.
  radio(d, 'technique', 'Inhalation');
  await tick(20);
  ok('switching back does not remember the old inhalation answers',
    ![...d.querySelectorAll('[data-act="radio"][data-key="niNose"]')]
      .some((b) => b.getAttribute('aria-pressed') === 'true'),
    [...d.querySelectorAll('[data-act="radio"][data-key="niNose"]')]
      .map((b) => b.getAttribute('data-val') + '=' + b.getAttribute('aria-pressed')).join(' '));

  // And a Yes raises its prompt on the summary.
  radio(d, 'niB12', 'Yes');
  for (const c of ['niNose', 'niENT', 'niChest', 'niEye', 'niBowel', 'niHead', 'niDive', 'ciBleomycin', 'ciHood']) radio(d, c, 'No');
  await tick(15);
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }
  const txt = screen(d);
  ok('an untreated B12 deficiency is flagged for an inhalation technique',
    /vitamin B12 or folate deficiency — nitrous oxide inactivates/i.test(txt),
    (txt.match(/.{0,40}B12.{0,120}/i) || ['no B12 prompt'])[0]);
  ok('and the IV-only questions are nowhere on the record',
    !/Myasthenia gravis/i.test(txt) && !/Venous access/i.test(txt),
    (txt.match(/.{0,60}(Myasthenia|Venous access).{0,60}/i) || [''])[0]);
}

/* Unanswered is not the same as absent — the reason these questions exist at
   all. A mutation sweep showed the suite was happy either way: it checked that
   a Yes raises a prompt and never that a blank is caught, so the whole
   completeness rule could be deleted unnoticed. */
async function testUnansweredContraBlocks() {
  section('An unanswered contraindication is outstanding, not absent');
  const ctx = await boot();
  const d = ctx.doc;
  await fillStraightforward(ctx, { technique: 'Inhalation', skipContra: true });
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }
  const txt = screen(d);
  ok('every unanswered inhalation contraindication is listed as outstanding',
    /Blocked nose, or a cold or sinus infection/.test(txt) &&
    /Untreated vitamin B12 or folate deficiency/.test(txt) &&
    /Unable or unwilling to tolerate the nasal hood/.test(txt),
    (txt.match(/Incomplete:.{0,300}/) || ['nothing reported outstanding'])[0]);
  ok('so the form does not present itself as finished', /\bIncomplete:/.test(txt));

  // Answered, and it clears — the rule has to let a finished form through too.
  // The summary replaces the rail, so come back to the form first.
  click(act(d, 'edit'));
  await tick(20);
  await goStep(ctx, 'Technique & justification');
  for (const c of ['niNose', 'niENT', 'niChest', 'niEye', 'niBowel', 'niHead', 'niDive', 'niB12', 'ciBleomycin', 'ciHood']) radio(d, c, 'No');
  await tick(20);
  /* And sign again. Amending the record voids the signatures, which is the
     form working as designed — a declaration signed against findings that
     have since changed is worth nothing — so the test has to do what the
     clinician would. */
  await goStep(ctx, 'Declarations');
  ok('amending the record voided the signatures',
    /voided[\s\S]{0,60}record was amended/i.test(screen(d)) ||
    !/\bsigned\b/i.test(screen(d)), screen(d).slice(0, 200));
  await attest(ctx);
  const nb2 = act(d, 'next');
  if (nb2) { click(nb2); await tick(30); }
  ok('and once they are all answered and signed, nothing is outstanding',
    !/\bIncomplete:/.test(screen(d)), (screen(d).match(/Incomplete:.{0,220}/) || [''])[0]);
}

/* A pre-assessment describes the health of a patient on the day it was taken,
   and the form had no way of saying it had gone stale. */
async function testAssessmentAge() {
  section('How long ago the assessment was');
  for (const [gap, want, what] of [
    ['2026-11-20', /confirm the history and observations still hold/i, 'four days away is not flagged'],
    ['2026-12-28', /42 days after this assessment[\s\S]{0,60}still hold/i, 'six weeks away asks for it to be confirmed on the day'],
    ['2027-03-01', /105 days after this assessment[\s\S]{0,40}reassess/i, 'over three months away says to reassess'],
    ['2026-11-01', /before the assessment date/i, 'a treatment date before the assessment is called out']
  ]) {
    const ctx = await boot();
    const d = ctx.doc;
    await fillStraightforward(ctx, { treatmentDate: gap });
    await goStep(ctx, 'Declarations');
    await attest(ctx);
    const nextBtn = act(d, 'next');
    if (nextBtn) { click(nextBtn); await tick(30); }
    const txt = screen(d);
    if (what.startsWith('four days')) {
      ok('a treatment date days away raises nothing about staleness',
        !/after this assessment/i.test(txt),
        (txt.match(/.{0,60}after this assessment.{0,60}/i) || [''])[0]);
    } else {
      ok(what, want.test(txt), (txt.match(/.{0,50}(assessment date|after this assessment).{0,110}/i) || ['no prompt'])[0]);
    }
  }
}

/* A detail row whose parent answer makes it inapplicable must be LEFT OFF the
   record, not printed as "Not recorded". A finished record carried thirteen of
   those — allergy details under "no known drug allergies", a best-interests
   decision under "has capacity" — each reading as a question nobody asked on a
   record where the question does not arise. Found by printing it. */
async function testInapplicableRowsOmitted() {
  section('A record carries no rows that were never going to apply');
  const ctx = await boot();
  const d = ctx.doc;
  await fillStraightforward(ctx);
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }
  const txt = screen(d);

  for (const [label, why] of [
    ['Allergy details', 'no known drug allergies'],
    ['Section 47 certificate or best-interests decision', 'the patient has capacity'],
    ['Triggered by', 'there is no gag reflex'],
    ['Frequency', 'no recreational drugs'],
    ['Last used', 'no recreational drugs'],
    ['Venous note', 'venous access is straightforward'],
    ['Reason', 'the patient is fit for sedation']
  ]) ok(`"${label}" is left off, because ${why}`,
    !new RegExp(label + '\\s*Not recorded').test(txt),
    (txt.match(new RegExp('.{0,30}' + label + '.{0,40}')) || [''])[0]);

  /* Narrowed deliberately. An empty optional notes box — "History details" —
     still prints "Not recorded", and that is accurate rather than misleading:
     the box was there and nothing was written in it. What was wrong was
     printing the shell of a question the parent answer had already put away.
     Only the detail rows are claimed here, so this cannot pass by the summary
     having gone blank. */
  const stillSaid = (txt.match(/([A-Z][^A-Z]{2,40}?)Not recorded/g) || [])
    .map((x) => x.replace(/Not recorded$/, ''));
  /* Named one by one, so this stays able to fail. What is allowed to say "Not
     recorded" is a box that was there and was left empty; what is not allowed
     is the shell of a question the parent answer had already put away. */
  const allowed = ['Details', 'Airway notes', 'Alcohol (units/week)'];
  ok('the only rows left reading "Not recorded" are ones genuinely left blank',
    stillSaid.length === allowed.length && stillSaid.every((x) => allowed.includes(x.trim())),
    stillSaid.join(' | '));
  ok('with every arrangement ticked, the record says so rather than leaving a gap',
    /Outstanding\s*None \u2014 all confirmed|Outstanding\s*None — all confirmed/.test(txt),
    (txt.match(/.{0,20}Outstanding.{0,60}/) || [''])[0]);

  /* The rows DO appear once the parent answer calls for them — otherwise this
     could pass by never printing a detail row at all. */
  click(act(d, 'edit'));
  await tick(20);
  await goStep(ctx, 'Medications & social|Medications');
  radio(d, 'allergyStatus', 'Allergies recorded');
  await tick(15);
  field(d, 'allergies', 'Penicillin — rash');
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nb = act(d, 'next');
  if (nb) { click(nb); await tick(30); }
  ok('but an allergy that was recorded is on the record',
    /Penicillin/.test(screen(d)), (screen(d).match(/.{0,40}Allergy details.{0,60}/) || [''])[0]);
}

/* The note on a difficult cannulation, which is shown only for a difficult
   one. The dependency table claimed it applied to every IV, so a note typed
   against a difficult access survived a change to "straightforward" — and
   printed on the record. */
async function testVenousNoteFollowsAccess() {
  section('The venous note belongs to a difficult access only');
  const ctx = await boot();
  const d = ctx.doc;
  await fillStraightforward(ctx, { skipContra: true });
  await goStep(ctx, 'Technique & justification');
  radio(d, 'venousAccess', 'Difficult');
  await tick(20);
  ok('a difficult access asks for a note', !!d.querySelector('[data-field="venousNote"]'));
  field(d, 'venousNote', 'Right ACF only, took three attempts in 2019.');
  radio(d, 'venousAccess', 'Straightforward');
  await tick(20);
  ok('and changing it to straightforward drops the note',
    !d.querySelector('[data-field="venousNote"]'));
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nb = act(d, 'next');
  if (nb) { click(nb); await tick(30); }
  ok('so it cannot print against a straightforward one',
    !/three attempts in 2019/.test(screen(d)),
    (screen(d).match(/.{0,60}three attempts.{0,40}/) || [''])[0]);
}

/* ---------- Quicker to fill (21 December 2026) ----------
   Navigation and progress reworked for speed at the chairside: what each step
   still needs, a way straight to it, browser Back moving between steps, the
   plan's clinician and date carried over from step 1, and the summary's
   headings leading back to their steps. */

const railTag = (doc, i) => {
  const t = doc.querySelectorAll('.rail-item .rail-tag')[i];
  return t ? t.textContent.trim() : '';
};
const seekText = (doc) => {
  const s = doc.querySelector('[data-slot="seek"]');
  return s ? s.textContent.replace(/\s+/g, ' ').trim() : '';
};

async function testStepProgress() {
  section('Each step says what it still needs, and agrees with the summary');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  ok('the first step opens with a count of what it needs',
    /^\d+ to answer$/.test(railTag(d, 0)) && /^\d+ to answer/.test(seekText(d)),
    `rail "${railTag(d, 0)}", bar "${seekText(d)}"`);
  ok('and a step not yet reached still shows what it covers',
    railTag(d, 2) === 'Airway', railTag(d, 2));
  const before = parseInt(seekText(d), 10);

  // Typing does not re-render; the count must still move.
  field(d, 'name', 'Test Patient');
  await tick(320);
  ok('typing a required field brings the count down without a re-render',
    parseInt(seekText(d), 10) === before - 1, `${before} then "${seekText(d)}"`);

  field(d, 'dob', '1985-04-12');
  radio(d, 'sex', 'Male');
  field(d, 'assessedBy', 'A McCann');
  field(d, 'treatmentDate', '2026-11-30');
  radio(d, 'asa', 'I');
  field(d, 'wtKg', '78');
  field(d, 'htCm', '178');
  await tick(320);
  ok('blood pressure, pulse and saturation are part of the assessment, so they are still to do',
    /^3 to answer/.test(seekText(d)), seekText(d));
  field(d, 'bpSys', '128');
  field(d, 'bpDia', '78');
  field(d, 'pulse', '68');
  field(d, 'spo2', '98');
  await tick(320);
  ok('a finished step says so in the bar', /All answered/.test(seekText(d)), seekText(d));
  ok('and in the rail', railTag(d, 0) === 'Complete', railTag(d, 0));
  ok('Continue is never held back by what is outstanding', !act(d, 'next').disabled);

  click(act(d, 'next'));
  await tick(20);
  ok('the finished step, once left, is marked complete, with a tick for its number',
    d.querySelectorAll('.rail-item')[0].getAttribute('data-state') === 'done' &&
    !!d.querySelector('.rail-item[data-idx="0"] .rail-num svg'));

  /* The counts come from the same list the summary prints, so the two cannot
     disagree. Sum the rail and compare with the summary's Incomplete list. */
  for (let i = 2; i < 8; i++) { click(actAll(d, 'goto')[i]); await tick(10); }
  const railTotal = [...d.querySelectorAll('.rail-item .rail-tag')]
    .map((t) => (t.textContent.match(/^(\d+) to answer$/) || [0, 0])[1] * 1)
    .reduce((a, b) => a + b, 0);
  click(act(d, 'next'));
  await tick(30);
  const listed = d.querySelectorAll('.alertbox .gostep').length;
  ok('every step visited, the rail and the summary count the same gaps',
    railTotal > 0 && railTotal === listed, `rail ${railTotal}, summary ${listed}`);
}

async function testSeekMissing() {
  section('"N to answer" goes to the first unanswered question');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  await goStep(ctx, 'Anxiety & need|MDAS');
  num(d, 'mdas_q1', 2);
  num(d, 'mdas_q2', 3);
  await tick(20);
  click(act(d, 'seekMissing'));
  await tick(20);
  const f = d.activeElement;
  ok('it lands on the third anxiety item, the first left blank',
    f && f.getAttribute('data-key') === 'mdas_q3', f && (f.getAttribute('data-key') || f.tagName));
  ok('and marks where it landed',
    !!d.querySelector('.mdasrow.seek [data-key="mdas_q3"]'));

  await goStep(ctx, 'Patient & physical|Patient');
  click(act(d, 'seekMissing'));
  await tick(20);
  ok('on a text question it lands in the field itself',
    d.activeElement && d.activeElement.getAttribute('data-field') === 'name',
    d.activeElement && (d.activeElement.getAttribute('data-field') || d.activeElement.tagName));
}

async function testMdasOneRow() {
  section('The MDAS keeps every published anchor, on one row each');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  await goStep(ctx, 'Anxiety & need|MDAS');
  const rows = [...d.querySelectorAll('.mdasrow')];
  ok('five items, each a single row of five', rows.length === 5 &&
    rows.every((r) => r.querySelectorAll('[role="radio"]').length === 5), rows.length);
  const anchors = ['Not anxious', 'Slightly anxious', 'Fairly anxious', 'Very anxious', 'Extremely anxious'];
  ok('every answer still reads in the published words',
    rows.every((r) => anchors.every((a, i) =>
      r.querySelectorAll('.mdaslabel')[i].textContent.trim() === a)));
  ok('and each row is named by its question',
    rows.every((r) => {
      const q = d.getElementById(r.getAttribute('aria-labelledby'));
      return q && /\?$/.test(q.textContent.trim());
    }));
}

async function testBrowserBack() {
  section('The browser\u2019s Back button moves between steps');
  const ctx = await boot();
  const d = ctx.doc;
  const w = ctx.win;
  await begin(ctx);
  field(d, 'name', 'Test Patient');
  click(act(d, 'next')); await tick(20);
  click(act(d, 'next')); await tick(20);
  const third = stepHeading(d);
  w.history.back(); await tick(80);
  ok('Back returns to the previous step, not off the page',
    /Medical history/.test(stepHeading(d) || ''), stepHeading(d));
  w.history.forward(); await tick(80);
  ok('and Forward goes on again', stepHeading(d) === third, stepHeading(d));
  w.history.back(); await tick(80);
  w.history.back(); await tick(80);
  w.history.back(); await tick(80);
  ok('back past the first step is the start screen, with the record kept',
    !!act(d, 'begin') && /Test Patient/.test(JSON.stringify(w.eval('state.a'))));
  click(act(d, 'begin')); await tick(20);
  ok('and Begin picks it up where it was', d.querySelector('[data-field="name"]').value === 'Test Patient');
}

async function testPlanPrefill() {
  section('The plan takes its clinician and date from step 1');
  let ctx = await boot();
  let d = ctx.doc;
  await begin(ctx);
  field(d, 'assessedBy', 'A McCann');
  field(d, 'date', '2026-11-16');
  await goStep(ctx, 'Plan & discharge');
  ok('the clinician is carried over', d.querySelector('[data-field="clinician"]').value === 'A McCann');
  ok('and the date', d.querySelector('[data-field="signDate"]').value === '2026-11-16');
  field(d, 'clinician', 'B Jones');
  await goStep(ctx, 'Patient & physical|Patient');
  await goStep(ctx, 'Plan & discharge');
  ok('a name typed there is never overwritten', d.querySelector('[data-field="clinician"]').value === 'B Jones');

  /* Never once anyone has signed: any change after signing voids it */
  ctx = await boot();
  d = ctx.doc;
  await fillStraightforward(ctx);
  field(d, 'clinician', '');
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  await goStep(ctx, 'Plan & discharge');
  ok('and nothing is filled in after a signature, so none is voided',
    d.querySelector('[data-field="clinician"]').value === '' && !/voided/i.test(screen(d)),
    d.querySelector('[data-field="clinician"]').value);
}

async function testSummaryEditLinks() {
  section('The summary leads back to each step');
  const ctx = await boot();
  const d = ctx.doc;
  await fillStraightforward(ctx);
  await goStep(ctx, 'Declarations');
  click(act(d, 'next')); await tick(30);
  const heads = [...d.querySelectorAll('h3.block')].filter((h) => h.querySelector('.sumedit'));
  ok('every section of the summary has an Edit link', heads.length >= 12, heads.length);
  const airway = heads.find((h) => /^Airway/.test(h.textContent.trim()));
  click(airway.querySelector('.sumedit')); await tick(20);
  ok('Airway goes to the airway step', /Airway/.test(stepHeading(d) || ''), stepHeading(d));
  click(act(d, 'next')); await tick(10);
  for (let i = 0; i < 8; i++) { const n = act(d, 'next'); if (n) { click(n); await tick(10); } }
  click(act(d, 'edit')); await tick(20);
  ok('"Edit responses" goes to the first step with anything outstanding (here, the signatures)',
    /Declarations/.test(stepHeading(d) || ''), stepHeading(d));
}

/* ---------- Less typing (21 December 2026, second round) ---------- */

/* What a person types, one input event per keystroke, as a phone sends it */
function typeInto(doc, name, text) {
  const el = doc.querySelector(`[data-field="${name}"]`);
  if (!el) throw new Error(`field ${name} not on screen`);
  el.value = '';
  for (const ch of text) {
    el.value = el.value + ch;
    el.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
  }
  el.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  return doc.querySelector(`[data-field="${name}"]`);
}
const answers = (ctx) => JSON.parse(JSON.stringify(ctx.win.eval('state.a')));

async function testTypedDob() {
  section('The date of birth is typed, day first, not picked from a calendar');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  const dob = d.querySelector('[data-field="dob"]');
  ok('it is a number pad box, not a date picker',
    dob.type === 'text' && dob.getAttribute('inputmode') === 'numeric' && dob.getAttribute('autocomplete') === 'off');
  let el = typeInto(d, 'dob', '12041985');
  ok('eight digits come out as DD/MM/YYYY', el.value === '12/04/1985', el.value);
  ok('and are stored as the same ISO date as before', answers(ctx).dob === '1985-04-12', answers(ctx).dob);
  ok('the age follows at once', /\b\d{2} years/.test(screen(d)), (screen(d).match(/.{0,10}years.{0,20}/) || [''])[0]);

  el = typeInto(d, 'dob', '1/4/1985');
  ok('a single-digit day and month typed with slashes is understood',
    el.value === '01/04/1985' && answers(ctx).dob === '1985-04-01', `${el.value} → ${answers(ctx).dob}`);

  el = typeInto(d, 'dob', '31021990');
  ok('a date that does not exist is not stored', !answers(ctx).dob && !answers(ctx).ageYears, answers(ctx).dob);
  ok('and says so', /Not a real date/.test(screen(d)));

  typeInto(d, 'dob', '09/0');
  radio(d, 'sex', 'Female');            // a tap re-renders the step
  await tick(20);
  ok('a half-typed date survives a tap elsewhere',
    d.querySelector('[data-field="dob"]').value === '09/0', d.querySelector('[data-field="dob"]').value);

  field(d, 'dob', '1958-03-09');
  ok('an ISO date put in whole (as a test or autofill does) is taken as it is',
    d.querySelector('[data-field="dob"]').value === '09/03/1958' && answers(ctx).dob === '1958-03-09');
  ok('every box on the step asks the keyboard for Next',
    [...d.querySelectorAll('input[data-field]')].every((i) => i.getAttribute('enterkeyhint') === 'next'));
}

async function testDeviceDefaults() {
  section('Device defaults: the clinician, the usual technique and fasting instruction');
  const ctx = await boot();
  const d = ctx.doc;
  const store = ctx.win.localStorage;
  await begin(ctx);
  field(d, 'assessedBy', 'A McCann');
  await tick(320);
  const offer = act(d, 'rememberPref', '[data-pref="clinician"]');
  ok('typing a name offers to remember it', !!offer && /Remember my name/.test(offer.textContent));
  ok('and nothing is kept until asked', store.getItem('sedation.prefs.v1') === null);
  click(offer); await tick(20);

  await goStep(ctx, 'Technique & justification');
  radio(d, 'technique', 'IV Midazolam'); await tick(15);
  click(act(d, 'rememberPref', '[data-pref="technique"]')); await tick(15);
  await goStep(ctx, 'Plan & discharge');
  radio(d, 'fastingPolicy', 'Light meal up to 2 hours before'); await tick(15);
  click(act(d, 'rememberPref', '[data-pref="fasting"]')); await tick(15);

  const kept = JSON.parse(store.getItem('sedation.prefs.v1') || '{}');
  ok('the three are kept, and nothing else',
    Object.keys(kept).sort().join(',') === 'clinician,fasting,technique', JSON.stringify(kept));
  ok('nothing about the patient is among them',
    !/Test Patient|1985|0141/.test(store.getItem('sedation.prefs.v1')));
  ok('the Other fasting option cannot become a default',
    (() => { radio(d, 'fastingPolicy', 'Other, as written below');
             return !act(d, 'rememberPref', '[data-pref="fasting"]'); })());

  // A new assessment starts with them
  click(act(d, 'next')); await tick(20);            // to the signatures
  click(act(d, 'next')); await tick(20);            // to the summary
  click(act(d, 'newAssessment')); await tick(15);
  click(act(d, 'confirmYes')); await tick(20);
  ok('the start screen shows what this device keeps, with a way to forget it',
    /Your defaults on this device/.test(screen(d)) && !!act(d, 'forgetPrefs'));
  ok('and a fresh record with only defaults in it is not unsaved work',
    ctx.win.eval('hasContent()') === false);
  click(act(d, 'begin')); await tick(20);
  ok('a new assessment starts with the clinician filled in',
    d.querySelector('[data-field="assessedBy"]').value === 'A McCann' &&
    /Filled in from your defaults/.test(screen(d)));
  ok('which is not counted as work to lose', ctx.win.eval('hasContent()') === false);
  await goStep(ctx, 'Technique & justification');
  ok('the usual technique is pre-selected, and says so',
    answers(ctx).technique === 'IV Midazolam' && /Filled in from your defaults/.test(screen(d)));
  ok('with its own questions already showing', !!d.querySelector('[data-block="contra"]'));
  radio(d, 'technique', 'IV Remimazolam'); await tick(15);
  ok('choosing another takes the default note away',
    !/Filled in from your defaults/.test(screen(d)) && !!act(d, 'rememberPref', '[data-pref="technique"]'));
  await goStep(ctx, 'Plan & discharge');
  ok('the fasting instruction is pre-selected too',
    answers(ctx).fastingPolicy === 'Light meal up to 2 hours before');
  ok('but the tick that it was GIVEN is still the clinician\u2019s to make',
    !(answers(ctx).arrangements || []).includes('Fasting instructions given'));

  // Never into a record that already has content in it
  await goStep(ctx, 'Patient & physical|Patient');
  field(d, 'name', 'Second Patient');
  field(d, 'assessedBy', '');
  click(act(d, 'back')); await tick(20);
  click(act(d, 'begin')); await tick(20);
  ok('going back to the start and on again does not refill a cleared field',
    d.querySelector('[data-field="assessedBy"]').value === '');

  click(act(d, 'back')); await tick(20);
  click(act(d, 'forgetPrefs')); await tick(15);
  ok('"Forget all" clears the device', store.getItem('sedation.prefs.v1') === null &&
    !/Your defaults on this device/.test(screen(d)));
}

async function testQuickPhrases() {
  section('Quick phrases add to the clinical summary and come out again');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  await goStep(ctx, 'Technique & justification');
  field(d, 'whySedation', 'LL8 surgical removal.');
  click(act(d, 'phrase', '[data-val="laDeclined"]')); await tick(15);
  click(act(d, 'phrase', '[data-val="alternatives"]')); await tick(15);
  let t = answers(ctx).whySedation;
  ok('each tap adds its sentence after what was typed',
    t === 'LL8 surgical removal. Patient declines treatment under local anaesthetic alone. ' +
          'Alternatives discussed, including local anaesthetic alone and general anaesthesia; the patient prefers sedation.', t);
  ok('the box shows it', d.querySelector('[data-field="whySedation"]').value === t);
  ok('and the chip shows it is in',
    act(d, 'phrase', '[data-val="laDeclined"]').getAttribute('aria-pressed') === 'true');
  click(act(d, 'phrase', '[data-val="laDeclined"]')); await tick(15);
  t = answers(ctx).whySedation;
  ok('tapped again, it comes out and the rest is untouched',
    t === 'LL8 surgical removal. Alternatives discussed, including local anaesthetic alone and general anaesthesia; the patient prefers sedation.', t);
}

async function testMixedUnits() {
  section('Weight and height each in their own units');
  const ctx = await boot();
  const d = ctx.doc;
  const w = ctx.win;
  await begin(ctx);
  const bmi = () => { const b = w.eval('computeBMI()'); return b ? b.bmi : null; };

  ok('kilograms and centimetres to begin with, as before',
    !!d.querySelector('[data-field="wtKg"]') && !!d.querySelector('[data-field="htCm"]'));
  field(d, 'wtKg', '78');
  radio(d, 'htUnits', 'ftin'); await tick(15);
  ok('height can go to feet and inches while weight stays in kilograms',
    !!d.querySelector('[data-field="wtKg"]') && !!d.querySelector('[data-field="htFt"]'));
  field(d, 'htFt', '5'); field(d, 'htIn', '9');
  ok('and the BMI comes from the two together', bmi() === 25.4, bmi());

  radio(d, 'wtUnits', 'stlb'); await tick(15);
  ok('switching the weight converts what was entered (78 kg is 12 st 4 lb)',
    d.querySelector('[data-field="wtSt"]').value === '12' && d.querySelector('[data-field="wtLb"]').value === '4',
    `${d.querySelector('[data-field="wtSt"]').value} st ${d.querySelector('[data-field="wtLb"]').value} lb`);
  ok('and the record holds one weight, not two', answers(ctx).wtKg === undefined);
  radio(d, 'htUnits', 'cm'); await tick(15);
  ok('stone and pounds work alongside centimetres (5 ft 9 in is 175 cm)',
    d.querySelector('[data-field="htCm"]').value === '175' && bmi() === 25.5, `${answers(ctx).htCm} cm, BMI ${bmi()}`);
  radio(d, 'wtUnits', 'kg'); await tick(15);
  ok('and back to kilograms', d.querySelector('[data-field="wtKg"]').value === '78', d.querySelector('[data-field="wtKg"]').value);
  radio(d, 'wtUnits', 'kg'); await tick(15);
  ok('tapping the unit already chosen leaves it chosen',
    !!d.querySelector('[data-field="wtKg"]') && answers(ctx).wtUnits === 'kg');

  radio(d, 'wtUnits', 'stlb'); await tick(15);
  field(d, 'wtSt', '70'); field(d, 'wtLb', '0');
  ok('a weight in stone is still checked for typing errors, in kilograms',
    w.eval('rangeWarnings()').some((m) => /Weight of 444\.5 kg is outside/.test(m)), w.eval('rangeWarnings()').join(' | '));

  /* A record saved before 21 December 2026 has one `units` answer */
  w.eval(`state.a = { units: "imperial", wtSt: "11", wtLb: "0", htFt: "5", htIn: "6" }; render(false);`);
  await tick(20);
  ok('an older imperial record still shows stone and feet, and still has a BMI',
    !!d.querySelector('[data-field="wtSt"]') && !!d.querySelector('[data-field="htFt"]') && bmi() === 24.9, bmi());   // 69.9 kg, 1.676 m
  radio(d, 'wtUnits', 'kg'); await tick(15);
  ok('and switching one of them leaves the other as it was',
    d.querySelector('[data-field="wtKg"]').value === '69.9' && !!d.querySelector('[data-field="htFt"]') &&
    answers(ctx).units === undefined && answers(ctx).htUnits === 'ftin',
    JSON.stringify(answers(ctx)));
}

/* ---------- Checked against UK guidance (26 December 2026) ----------
   Each prompt below was read against the source named beside it. The form keeps
   its prompts free of citations; the About page lists the sources, and these
   tests say which one each prompt rests on. */

/* A record with these answers, and the prompts it raises. Set directly, since
   what is under test is the rule and every question is driven by hand above. */
async function promptsFor(answers) {
  const ctx = await boot();
  ctx.win.__a = JSON.stringify({ sex: 'Male', ageYears: 40, date: '2026-12-01', treatmentDate: '2026-12-10', ...answers });
  ctx.win.eval('state.a = JSON.parse(window.__a)');
  return { ctx, flags: JSON.parse(ctx.win.eval('JSON.stringify(clinicalFlags())')), missing: JSON.parse(ctx.win.eval('JSON.stringify(missingItems().map(function (m) { return m.label; }))')) };
}
const has = (flags, re) => flags.some((f) => re.test(f));

async function testGuidancePrompts() {
  section('Prompts, against the UK guidance');
  const iv = { technique: 'IV Midazolam', asa: 'II' };
  const check = async (what, answers, ...res) => {
    const { flags } = await promptsFor(answers);
    ok(what, res.every((re) => (re instanceof RegExp ? has(flags, re) : !has(flags, re.not))), flags.join(' | '));
  };
  const not = (re) => ({ not: re });

  // SDCEP 2017: ASA III often needs secondary care, some can be treated in primary care; IV is referred.
  await check('ASA III: usually refer, with what to add if treated in primary care', { asa: 'III' },
    /ASA III — .*Usually refer to specialist or secondary care.*consider a dedicated sedationist, capnography and ECG/);
  await check('ASA that could not be graded says so', { asa: 'Unable' }, /ASA grade not given/);

  // SDCEP 2017 appendix (ASA examples): within 3 months is ASA IV.
  await check('a stroke or TIA is prompted, with the 3-month point', { ...iv, history: ['stroke'] }, /stroke or TIA — .*first 3 months.*ASA IV: refer to hospital/);
  await check('and so is a heart attack, stent or bypass', { ...iv, history: ['mi'] }, /heart attack, stent or bypass — .*first 3 months.*ASA IV: refer to hospital/);
  await check('valve disease is asked, and severe disease is ASA IV', { ...iv, history: ['valve'] }, /valve disease — severe or symptomatic disease is ASA IV/);
  await check('COPD points to hospital-based care', { asa: 'III', history: ['copd'] }, /COPD — .*specialist or hospital-based care/);

  // Midazolam SmPC; NHSGGC 2025.
  await check('a sedating medicine is prompted, with flumazenil', { ...iv, cnsDepressant: 'Yes' }, /sedating medicine — the effects add up.*flumazenil may then bring on a seizure/);
  await check('age 59 is not prompted', { ...iv, ageYears: 59 }, not(/^Age 59/));
  await check('from 60, smaller doses given more slowly', { ...iv, ageYears: 60 }, /^Age 60 — .*Smaller doses|^Age 60 — .*smaller doses, given more slowly/);
  await check('from 80, a dedicated sedationist as well', { ...iv, ageYears: 80 }, /^Age 80 — .*consider a dedicated sedationist/);
  await check('epilepsy mentions flumazenil', { ...iv, history: ['epilepsy'] }, /Epilepsy — .*Flumazenil can bring on a seizure/);
  // Association of Anaesthetists 2020: the triggers are volatile anaesthetics and suxamethonium.
  await check('a family history of malignant hyperthermia names its triggers, and does not blame midazolam', { ...iv, anaesFamily: 'Yes' }, /volatile anaesthetics \(such as sevoflurane\) and suxamethonium, not by midazolam, nitrous oxide or local anaesthetic/);
  // IACSD 2020: an escort for every technique except nitrous oxide in an adult.
  for (const t of ['IV Midazolam', 'IV Remimazolam', 'Other'])
    await check(`${t}: no escort, no sedation`, { asa: 'II', technique: t }, /No escort confirmed — .*Do not go ahead without one/);
  await check('inhalation: no escort prompt', { asa: 'II', technique: 'Inhalation' }, not(/escort confirmed/i));

  // Association of Anaesthetists and British and Irish Hypertension Society 2026: under 180/120 may proceed.
  await check('179/119 is raised, but below the level for postponing', { ...iv, bpSys: '179', bpDia: '119' }, /179\/119 — raised, but below the level for postponing/, not(/Do not sedate/));
  await check('180 systolic: do not sedate, and when the same day matters', { ...iv, bpSys: '180', bpDia: '90' }, /180\/90 — severely raised\. Do not sedate\..*same-day hospital assessment if there is chest pain/);
  await check('and so is 120 diastolic', { ...iv, bpSys: '150', bpDia: '120' }, /150\/120 — severely raised\. Do not sedate/);

  // BSG 2023: BMI 35 and over, and sleep apnoea.
  await check('BMI 34.9 raises no BMI prompt', { ...iv, wtKg: '100.86', htCm: '170' }, not(/^BMI/));
  await check('BMI 35 does', { ...iv, wtKg: '101.2', htCm: '170' }, /^BMI 35\.0 — higher risk of airway obstruction/);
  await check('and an underweight patient', { ...iv, wtKg: '50', htCm: '175' }, /^BMI 16\.3 — underweight/);

  // Association of Anaesthetists 2026; Breastfeeding Network; the SmPCs.
  const f = { sex: 'Female', pregnancy: 'No', breastfeeding: 'Yes', asa: 'II' };
  await check('breastfeeding with midazolam: feed again once alert, and the maker\u2019s 24 hours is mentioned',
    { ...f, technique: 'IV Midazolam' }, /feeding again once awake and alert, with no need to discard milk.*not share a bed with the baby for 24 hours.*still advises a 24-hour gap/);
  await check('after inhalation sedation, feeding advice alone', { ...f, technique: 'Inhalation' }, /feeding again once awake and alert, with no need to discard milk\.$/);
  await check('with remimazolam: a 24-hour gap', { ...f, technique: 'IV Remimazolam' }, /remimazolam planned — it is not known.*24-hour gap/, not(/no need to discard milk/));
  await check('first trimester nitrous oxide is avoided, not contraindicated',
    { sex: 'Female', pregnancy: 'Yes', trimester: 'First trimester', technique: 'Inhalation', asa: 'II' }, /first trimester — nitrous oxide is usually avoided/, not(/contraindicated/));

  // SDCEP practice support manual: Section 47.
  await check('no capacity: Section 47 in Scotland, best interests elsewhere', { ...iv, capacity: 'No' }, /In Scotland, a Section 47 certificate; elsewhere in the UK, a documented best-interests decision/);
}

async function testAsaQueried() {
  section('An ASA grade lower than the history suggests is queried');
  const f = async (a) => (await promptsFor(a)).flags.filter((x) => /may be too low/.test(x));
  let r = await f({ asa: 'II', history: ['copd', 'mi', 'hypertension'], wtKg: '125', htCm: '172' });
  ok('ASA II with COPD, a heart attack and a BMI over 40: queried once, naming only what points to III',
    r.length === 1 && /COPD, a previous heart attack, stent or bypass and a BMI of 40 or over usually mean ASA III or higher\. Check the grade\./.test(r[0]) && !/hypertension/.test(r[0]), r.join(' | ') || 'no query');
  r = await f({ asa: 'I', smoking: 'Current' });
  ok('ASA I in a smoker: ASA II', r.length === 1 && /current smoking usually means ASA II or higher/.test(r[0]), r.join(' | '));
  ok('ASA III with COPD: nothing to query', (await f({ asa: 'III', history: ['copd'] })).length === 0);
  ok('ASA II with well-chosen ASA II conditions: nothing to query', (await f({ asa: 'II', history: ['hypertension', 'asthma', 'diabetes'], smoking: 'Current', alcohol: '20' })).length === 0);
  ok('a grade not yet given: nothing to query', (await f({ history: ['copd'] })).length === 0);
}

async function testFastingAdvice() {
  section('Eating and drinking advice');
  const ctx = await boot();
  const d = ctx.doc;
  await fillStraightforward(ctx);
  const opts = [...d.querySelectorAll('[data-act="radio"][data-key="fastingPolicy"]')].map((b) => b.getAttribute('data-val'));
  ok('offers no fasting, a light meal, six hours, or your own', opts.length === 4 && /^No fasting/.test(opts[0]) && /^Light meal/.test(opts[1]) && /^No food for 6 hours/.test(opts[2]), opts.join(' | '));
  ok('a patient with no aspiration risk is not asked for a reason', !d.querySelector('[data-field="fastingReason"]'));
  radio(d, 'fastingPolicy', opts[2]); await tick(15);
  ok('fasting for six hours asks for one', !!d.querySelector('[data-field="fastingReason"]'));
  field(d, 'fastingReason', 'Practice policy');
  radio(d, 'fastingPolicy', opts[0]); await tick(15);
  ok('and it goes if the advice changes', !d.querySelector('[data-field="fastingReason"]') && ctx.win.eval('get("fastingReason")') === undefined);

  let r = await promptsFor({ asa: 'II', history: ['glp1', 'reflux'], technique: 'IV Midazolam', fastingPolicy: opts[0] });
  ok('reflux or a GLP-1 medicine with no fasting is questioned',
    has(r.flags, /Fasting not advised, but the history includes reflux or a hiatus hernia and a GLP-1 medicine.*record why/), r.flags.join(' | '));
  r = await promptsFor({ asa: 'II', history: ['reflux'], technique: 'IV Midazolam', fastingPolicy: opts[0], fastingReason: 'Mild, controlled on omeprazole' });
  ok('until a reason is recorded', !has(r.flags, /Fasting not advised/));
  r = await promptsFor({ asa: 'II', history: ['reflux'], technique: 'IV Midazolam', fastingPolicy: opts[2] });
  ok('or the patient is to fast', !has(r.flags, /Fasting not advised/));
}

async function testByTechnique() {
  section('What each technique asks for');
  const ctx = await boot();
  const d = ctx.doc;
  await begin(ctx);
  await goStep(ctx, 'Technique & justification');
  radio(d, 'technique', 'IV Midazolam'); await tick(15);
  ok('midazolam: medicines that strengthen it', !!d.querySelector('[data-key="cvInteraction"]') && /Clarithromycin/.test(screen(d)));
  ok('benzodiazepine allergy and a paradoxical reaction are separate questions',
    !!d.querySelector('[data-key="cvBenzoAllergy"]') && !!d.querySelector('[data-key="cvParadoxical"]') && !d.querySelector('[data-key="cvBenzoReaction"]'));
  radio(d, 'cvBenzoAllergy', 'Yes'); radio(d, 'cvInteraction', 'Yes'); await tick(15);
  ok('an allergy means do not give either drug', has(JSON.parse(ctx.win.eval('JSON.stringify(clinicalFlags())')), /Benzodiazepine allergy — do not give midazolam or remimazolam/));
  radio(d, 'technique', 'IV Remimazolam'); await tick(15);
  ok('remimazolam: that question goes, with its answer, and dextran is mentioned',
    !d.querySelector('[data-key="cvInteraction"]') && ctx.win.eval('get("cvInteraction")') === undefined && /dextran 40/.test(screen(d)));
  ok('the allergy answer stays, since it applies to both', ctx.win.eval('get("cvBenzoAllergy")') === 'Yes');
  radio(d, 'technique', 'Other'); await tick(15);
  ok('any other technique asks which', !!d.querySelector('[data-field="techniqueOther"]') && /No list of contraindications is given/.test(screen(d)));

  await goStep(ctx, 'Technique & justification');
  radio(d, 'technique', 'IV Midazolam'); await tick(15);
  await goStep(ctx, 'Plan & discharge');
  click(act(d, 'normal', '[data-block="arrangements"]')); await tick(15);
  ok('intravenous: escort, car or taxi, 24-hour advice', d.querySelectorAll('[data-key="arrangements"]').length === 7 &&
    /by car or taxi and stay for the rest of the day/.test(screen(d)) && /24-hour advice given: no driving, machinery, alcohol/.test(screen(d)) && /All arrangements confirmed/.test(screen(d)));
  await goStep(ctx, 'Technique & justification');
  radio(d, 'technique', 'Inhalation'); await tick(15);
  await goStep(ctx, 'Plan & discharge');
  ok('inhalation: no escort needed, and driving after up to 2 hours', d.querySelectorAll('[data-key="arrangements"]').length === 3 &&
    /do not usually need an escort/.test(screen(d)) && /up to 2 hours/.test(screen(d)));
  ok('with only the ticks that still apply kept', JSON.stringify(ctx.win.eval('get("arrangements")')) ===
    JSON.stringify(['Eating and drinking advice given', 'Written instructions given, to the patient and any escort']), JSON.stringify(ctx.win.eval('get("arrangements")')));
  ok('and the 24-hour advice does not print on an inhalation record', !/24-hour advice/.test(ctx.win.eval('summaryView()')));

  let r = await promptsFor({ asa: 'II', technique: 'Inhalation' });
  ok('observations are not required for ASA II inhalation', !r.missing.includes('Blood pressure') && !r.missing.includes('Pulse'), r.missing.join(', '));
  r = await promptsFor({ asa: 'III', technique: 'Inhalation' });
  ok('but are for ASA III', ['Blood pressure', 'Pulse', 'Oxygen saturation'].every((x) => r.missing.includes(x)));
  r = await promptsFor({ asa: 'I', technique: 'IV Midazolam', bpSys: '120' });
  ok('and for any intravenous technique, a half-entered blood pressure included', ['Blood pressure', 'Pulse', 'Oxygen saturation'].every((x) => r.missing.includes(x)));
  ok('planned treatment and the reason for the technique are asked for', r.missing.includes('Planned treatment') && r.missing.includes('Alternatives considered, and why this technique'));
  r = await promptsFor({ history: ['otherCondition'] });
  ok('another condition has to be named', r.missing.includes('Details of the other condition'));
}

/* Opening a saved record lost every answer added on 15 November 2026, because
   the list of what a record may hold had not been told about them. This fills
   in every question the form can show, for each technique, and brings the
   record back through the real export and import. */
async function answerEverything(ctx, technique) {
  const d = ctx.doc, w = ctx.win;
  const pick = { technique, sex: 'Female', pregnancy: 'Yes', capacity: 'No', fit: 'No', asa: 'III', gag: 'Severe', medsStatus: 'Medications listed below',
    allergyStatus: 'Allergies recorded', venousAccess: 'Difficult', fastingPolicy: 'No food for 6 hours, clear fluids until 2 hours before' };
  const seen = new Set();
  await begin(ctx);
  for (let i = 0; i < railLabels(d).length; i++) {
    click(actAll(d, 'goto')[i]); await tick(5);
    for (let pass = 0; pass < 60; pass++) {
      const el = [...d.querySelectorAll('[data-act="radio"], [data-act="num"], [data-act="toggle"], [data-act="toggleGroup"], [data-field], [data-med]')]
        .find((x) => !seen.has(x.getAttribute('data-field') || x.getAttribute('data-key') || 'med' + x.getAttribute('data-med') + x.getAttribute('data-col')));
      if (!el) break;
      const key = el.getAttribute('data-field') || el.getAttribute('data-key');
      if (el.hasAttribute('data-med')) {
        seen.add('med' + el.getAttribute('data-med') + el.getAttribute('data-col'));
        el.value = 'x' + el.getAttribute('data-col'); el.dispatchEvent(new w.Event('input', { bubbles: true })); continue;
      }
      seen.add(key);
      const a = el.getAttribute('data-act');
      if (a === 'radio') { if (!/Units$|SignMode$/.test(key)) radio(d, key, pick[key] || (d.querySelector(`[data-key="${key}"][data-val="Yes"]`) ? 'Yes' : el.getAttribute('data-val'))); }
      else if (a === 'num') num(d, key, el.getAttribute('data-val'));
      else if (a) { for (const v of [...d.querySelectorAll(`[data-act="${a}"][data-key="${key}"]`)].map((b) => b.getAttribute('data-val')).filter((v) => !/^(None|none|Nothing of note)$/.test(v))) toggle(d, key, v); }
      else field(d, key, key === 'dob' ? '12041985' : /[dD]ate$/.test(key) ? '2026-12-20' : el.type === 'number' ? '20' : 'typed ' + key);
      await tick(2);
    }
  }
  return seen;
}
async function testSavedRecordKeepsEverything() {
  section('A saved record opens with every answer still in it');
  for (const technique of ['IV Midazolam', 'IV Remimazolam', 'Inhalation', 'Other']) {
    const ctx = await boot();
    const w = ctx.win;
    const asked = await answerEverything(ctx, technique);
    const unknown = [...asked].filter((k) => !/^med\d/.test(k)).filter((k) => !w.eval('Object.keys(FIELDS)').includes(k));
    ok(`${technique}: the record knows every question on the form (${asked.size} filled in)`, unknown.length === 0 && asked.size >= 75, 'not known: ' + unknown.join(', '));
    w.eval('download = function (n, t) { window.__file = t; }; exportRecord()');
    const before = JSON.parse(w.__file);
    const ctx2 = await boot();
    ctx2.win.__file = w.__file;
    ctx2.win.eval('importRecord(new File([window.__file], "r.json", { type: "application/json" }))');
    await tick(120);
    const after = JSON.parse(ctx2.win.eval('JSON.stringify(state.a)'));
    const lost = Object.keys(before.answers).filter((k) => JSON.stringify(before.answers[k]) !== JSON.stringify(after[k]));
    ok(`${technique}: and all ${Object.keys(before.answers).length} answers come back`, lost.length === 0 && ctx2.win.eval('state.notice') === null,
      'lost: ' + lost.join(', ') + ' | ' + ctx2.win.eval('state.notice'));
    ok(`${technique}: still with no name, date of birth or phone in the file`, !/typed name|1985-04-12|typed phone|typed escort/.test(w.__file));
  }
}

async function testEarlierVersion() {
  section('Answers saved by an earlier version');
  const old = { asa: 'II', ageYears: 41, sex: 'Male', technique: 'IV Midazolam', cvMyasthenia: 'No', cvBenzoReaction: 'No', cvPorphyria: 'No', cvRespDaily: 'No',
    fastingPolicy: 'Light meal up to 2 hours before, as for conscious sedation',
    arrangements: ['Responsible adult escort confirmed', 'Escort able to stay for the rest of the day', 'Transport home arranged', 'Fasting instructions given',
      'Written pre- and post-operative instructions provided', 'Advised not to drive or sign legal documents for 24 hours', 'Care of dependents arranged'] };
  const ctx = await boot();
  ctx.win.__file = JSON.stringify({ format: 'sedation-pre-assessment', version: '0.4.2', recordId: 'SPA-TEST-1', answers: old, medications: [] });
  ctx.win.eval('importRecord(new File([window.__file], "r.json"))');
  await tick(120);
  const a = JSON.parse(ctx.win.eval('JSON.stringify(state.a)'));
  ok('a reworded answer is carried across', a.fastingPolicy === 'Light meal up to 2 hours before' && a.arrangements.includes('Care of dependants arranged') && a.arrangements.includes('Eating and drinking advice given'), JSON.stringify(a));
  ok('a tick that now says more than was asked is not', a.arrangements.length === 4 && !a.arrangements.some((x) => /car or taxi|24-hour|Written/i.test(x)), JSON.stringify(a.arrangements));
  ok('nor is the split question answered from the old one', a.cvBenzoAllergy === undefined && a.cvParadoxical === undefined && a.cvMyasthenia === 'No');
  ok('and the form says how many were left out', /^4 answers in that file could not be used/.test(ctx.win.eval('state.notice') || ''), ctx.win.eval('state.notice'));
  const miss = JSON.parse(ctx.win.eval('JSON.stringify(missingItems().map(function (m) { return m.label; }))'));
  ok('so the new questions show as outstanding', miss.includes('Allergy to a benzodiazepine') && miss.includes('Takes a medicine that strengthens midazolam'), miss.join(', '));

  // A copy kept on the device by the earlier version, and its saved defaults.
  const ctx2 = await boot();
  ctx2.win.__d = JSON.stringify({ a: old, meds: [], step: 3, furthest: 5, recordId: 'SPA-TEST-2', savedAt: '2026-12-20T10:00:00.000Z' });
  ctx2.win.eval('localStorage.setItem(DRAFT_KEY, window.__d); render(true)');
  click(act(ctx2.doc, 'resumeDraft')); await tick(30);
  ok('a copy kept on the device is treated the same way', ctx2.win.eval('get("fastingPolicy")') === 'Light meal up to 2 hours before' && /4 answers in the saved copy could not be used/.test(screen(ctx2.doc)), ctx2.win.eval('state.notice'));
  ok('and a usual fasting instruction saved before still fills in', JSON.stringify(JSON.parse(ctx2.win.eval('JSON.stringify(cleanPrefs({ technique: "IV Midazolam", fasting: "Light meal up to 2 hours before, as for conscious sedation" }))'))) ===
    JSON.stringify({ technique: 'IV Midazolam', fasting: 'Light meal up to 2 hours before' }));
}

/* 29 December 2026. Every one of these was in the printed record and none was
   caught by a test, because the tests asked whether a row was there and not how
   it read. */
async function testRecordReadsWell() {
  section('The record reads as a person would write it');
  const ctx = await boot();
  await begin(ctx);
  ctx.win.__a = JSON.stringify({ name: 'Test Patient', dob: '1958-03-09', date: '2026-11-16', treatmentDate: '2026-12-04', signDate: '2026-11-16',
    asa: 'Unable', wtKg: '130', htCm: '165', smoking: 'Non', dentition: ['Crowns, veneers or bridges', 'Loose teeth'],
    mdas_q1: 5, mdas_q2: 5, mdas_q3: 5, mdas_q4: 5, mdas_q5: 5, iosn1Override: 4, iosn2: 2, iosn3: 3 });
  const show = async (more) => { ctx.win.__m = JSON.stringify(more || {}); ctx.win.eval('Object.assign(state.a, JSON.parse(window.__a), JSON.parse(window.__m)); navTo("summary", 7)'); await tick(30); return screen(ctx.doc); };
  const rowOf = (label) => { const r = [...ctx.doc.querySelectorAll('.srow')].find((x) => x.querySelector('.skey').textContent === label); return r ? r.querySelector('.sval').textContent : null; };
  let t = await show();
  ok('dates are written in full', rowOf('Date of birth') === '9 March 1958' && rowOf('Assessment date') === '16 November 2026' && rowOf('Planned treatment date') === '4 December 2026' && rowOf('Date') === '16 November 2026', rowOf('Date of birth'));
  ok('and none is left as it is stored', !/\d{4}-\d{2}-\d{2}/.test(t), (t.match(/.{20}\d{4}-\d{2}-\d{2}/) || [''])[0]);
  ok('a patient who could not be graded is "Unable to grade", not "ASA Unable"', rowOf('ASA classification') === 'Unable to grade' && /ASA not graded/.test(t) && !/ASA Unable/.test(t), rowOf('ASA classification'));
  ok('no assessor: it says so in words that make sense', /Assessor not recorded/.test(t) && !/Assessed by not recorded/.test(t));
  ok('BMI keeps its class number', /\(obesity class III\)/.test(t) && !/class iii\b/.test(t));
  ok('a high anxiety score is called the same thing everywhere, and is not a diagnosis of phobia', /severe dental anxiety/.test(t) && !/severe dental phobia/i.test(t) && !/Severe dental phobia/i.test(ctx.win.eval('mdasTotal.toString() + STEPS.map(String).join()')));
  ok('things with commas in their names are kept apart', rowOf('Dentition') === 'Crowns, veneers or bridges; Loose teeth', rowOf('Dentition'));
  ok('and so is the list of what is missing', /Breathing problem that limits daily life, or home oxygen \(step \d\);|Alternatives considered, and why this technique \(step \d\);/.test(t), (t.match(/Incomplete:.{0,200}/) || [''])[0]);
  ok('smoking is a word, not half of one', rowOf('Smoking') === 'Non-smoker', rowOf('Smoking'));
  ok('a direct score the same as the derived one is not called overridden', rowOf('IOSN Part 1 \u00b7 Anxiety') === '4', rowOf('IOSN Part 1 \u00b7 Anxiety'));
  t = await show({ asa: 'II', assessedBy: 'Test Dentist', iosn1Override: 2 });
  ok('and the ordinary cases still read as they did', rowOf('ASA classification') === 'ASA II' && /16 November 2026 \u00b7 Assessed by Test Dentist/.test(t) && rowOf('IOSN Part 1 \u00b7 Anxiety') === '2 (overridden; MDAS-derived 4)', rowOf('IOSN Part 1 \u00b7 Anxiety'));
  await show(); ctx.win.eval('navTo("form", 4)'); await tick(30);
  ok('the anxiety step uses the same words', /A score of 19 or above indicates severe dental anxiety/.test(screen(ctx.doc)) && !/severe dental phobia/i.test(screen(ctx.doc)));
  ok('exports keep the stored form of a date, which sorts', /"assessment_date":"2026-11-16"|2026-11-16/.test(ctx.win.eval('JSON.stringify(auditRow ? auditRow() : {})')));
}

/* Pressed on an empty pad, Clear did nothing. */
async function testClearNeedsSomething() {
  section('Clear, under a signature');
  const ctx = await boot();
  await begin(ctx); await goStep(ctx, 'Declarations');
  const clear = (role) => ctx.doc.querySelector(`[data-act="clearSig"][data-role="${role}"]`);
  ok('is greyed out while there is nothing to clear', clear('patient').disabled && clear('clinician').disabled);
  click(ctx.doc.querySelector('[data-act="signMode"][data-role="clinician"]')); await tick(20);
  const box = ctx.doc.querySelector('[data-field="clinicianTypedName"]');
  box.value = 'Test Dentist'; box.dispatchEvent(new ctx.win.Event('input', { bubbles: true })); await tick(20);
  ok('wakes as soon as a name is typed, for that signature only', !clear('clinician').disabled && clear('patient').disabled);
  click(clear('clinician')); await tick(20);
  ok('and is greyed out again once cleared', clear('clinician').disabled);
}

/* Found by tests/every-button.cjs the day it was written. */
async function testRemoveNeedsSomething() {
  section('Remove, beside a medication');
  const ctx = await boot();
  await begin(ctx); await goStep(ctx, 'Medications');
  radio(ctx.doc, 'medsStatus', 'Medications listed below'); await tick(20);
  const bin = () => ctx.doc.querySelector('[data-act="rmMed"]');
  ok('is greyed out while the only row is empty', bin().disabled);
  const box = ctx.doc.querySelector('[data-med="0"][data-col="name"]');
  box.value = 'Amlodipine'; box.dispatchEvent(new ctx.win.Event('input', { bubbles: true })); await tick(20);
  ok('wakes when something is typed', !bin().disabled);
  click(bin()); await tick(20);
  ok('empties the row, and is greyed out again', bin().disabled && ctx.doc.querySelector('[data-med="0"][data-col="name"]').value === '');
}

/* Four sentences that said something other than what was meant (29 December 2026). */
async function testSaysWhatItMeans() {
  section('It says what it means');
  const ctx = await boot(); const { doc, win } = ctx;
  await begin(ctx);
  const at = async (step, more) => { win.__m = JSON.stringify(more || {}); win.eval(`Object.assign(state.a, JSON.parse(window.__m)); navTo("form", ${step})`); await tick(30); return screen(doc); };
  const summary = async (more) => { win.__m = JSON.stringify(more || {}); win.eval('Object.assign(state.a, JSON.parse(window.__m)); navTo("summary", 7)'); await tick(30); return screen(doc); };
  const rowOf = (label) => { const r = [...doc.querySelectorAll('.srow')].find((x) => x.querySelector('.skey').textContent === label); return r ? r.querySelector('.sval').textContent : null; };
  const calm = { mdas_q1: 1, mdas_q2: 1, mdas_q3: 1, mdas_q4: 1, mdas_q5: 1 };

  let t = await at(4, { ...calm, iosn1Override: 4 });
  ok('a score of your own is not "derived from" the MDAS', /scored directly; the MDAS of 5\/25 gives 1/.test(t) && !/derived from MDAS/.test(t) && /Use derived value \(1\)/.test(t), (t.match(/Part 1.{0,120}/) || [''])[0]);
  t = await at(4, { iosn1Override: 1 });
  ok('and one that agrees with it needs no way back', /derived from MDAS 5\/25/.test(t) && !/scored directly|Use derived value/.test(t));
  t = await at(4, { mdas_q1: null, iosn1Override: 3 });
  ok('without a full MDAS, yours is simply scored directly', /scored directly/.test(t) && !/not yet derived/.test(t));

  t = await at(6, { technique: 'IV Midazolam', arrangements: [] });
  ok('"All confirmed" counts what it is about to tick', /All confirmed \u00b7 7/.test(t), (t.match(/All confirmed.{0,6}/) || [''])[0]);
  t = await summary({ arrangements: ['Responsible adult escort confirmed'] });
  const left = rowOf('Outstanding') || '';
  ok('what is outstanding is never written as if it were done', /^Escort staying for the rest of the day; Car or taxi home; Eating and drinking advice; Written instructions for the patient and any escort; 24-hour advice \(.*\); Care of dependants$/.test(left) && !/confirmed|arranged|given/.test(left), left);
  ok('nor in the points to consider', /Arrangements outstanding: escort staying for the rest of the day; car or taxi home;/.test(t) && !/outstanding: [^.]*(confirmed|arranged|given)/i.test(t));
  ok('and what is confirmed still says so', rowOf('Confirmed') === 'Responsible adult escort confirmed', rowOf('Confirmed'));
  ok('every arrangement has its "still to do" wording', win.eval('ARRANGEMENTS.concat(ARRANGEMENTS_INHALATION).every(function (x) { return !!STILL_NEEDED[x]; })'));

  await at(2, { mouthOpening: null });
  radio(doc, 'mouthOpening', '>3cm'); await tick(20);
  const said = [...doc.querySelectorAll('[data-key="mouthOpening"]')].map((b) => b.textContent.trim());
  ok('measurements are written with a space, as elsewhere', said.join() === '>3 cm,2\u20133 cm,<2 cm,Not assessed', said.join());
  ok('and are still kept the way saved records hold them', win.eval('get("mouthOpening")') === '>3cm');
  await summary(); ok('on the record too', rowOf('Mouth opening') === '>3 cm', rowOf('Mouth opening'));
  await at(3); const smoke = [...doc.querySelectorAll('[data-key="smoking"]')].map((b) => b.textContent.trim());
  ok('smoking offers whole words', smoke.join() === 'Non-smoker,Ex-smoker,Current smoker', smoke.join());
}

/* 30 December 2026: every prompt was the same red, so "do not sedate" looked like
   "agree whether the denture stays in". */
async function testStopsAreRed() {
  section('Red means stop or refer');
  const ctx = await boot(); const { doc, win } = ctx;
  await begin(ctx);
  const red = (t) => win.eval(`isStop(${JSON.stringify(t)})`);
  /* Every prompt that can be shown for a condition or a contraindication, by its own words. */
  const all = JSON.parse(win.eval(`JSON.stringify((function () { var out = [];
    (function walk(o) { if (!o || typeof o !== "object") return; if (typeof o.flag === "string") out.push(o.flag); Object.keys(o).forEach(function (k) { walk(o[k]); }); })([HISTORY_GROUPS, CONTRA_IV, CONTRA_INHALATION]);
    return out; })())`));
  const starts = (list) => list.map((x) => x.split(' \u2014 ')[0]).sort();
  ok('the red ones are those that say not to give it, or to refer', all.length > 30 && starts(all.filter(red)).join('|') ===
    ['Benzodiazepine allergy', 'Bowel obstruction or distension', 'Collapsed lung or bullous emphysema', 'Gas in the eye', 'Head injury or raised intracranial pressure', 'Little breathing reserve', 'Neuromuscular disease', 'Recent dive or decompression sickness'].join('|'),
    starts(all.filter(red)).join('|'));
  ok('"is ASA IV: refer to hospital" is what to do if something else is true, so it stays amber', all.filter((x) => /ASA IV: refer to hospital/.test(x)).length >= 4 && !all.some((x) => /ASA IV: refer to hospital/.test(x) && red(x)));
  const summary = async (more) => { win.__m = JSON.stringify(more); win.eval('state.a = JSON.parse(window.__m); navTo("summary", 7)'); await tick(30);
    return [...doc.querySelectorAll('.resultcard.prompts .flag')].map((e) => ({ stop: e.classList.contains('stop'), text: e.textContent.replace(/^\u2022/, '') })); };
  let f = await summary({ dob: '1985-04-12', date: '2026-11-16', asa: 'II', mallampati: 'III', bpSys: '190', bpDia: '100', beard: 'Yes', fit: 'Yes', technique: 'IV Midazolam', cvBenzoAllergy: 'Yes', arrangements: ['Responsible adult escort confirmed'] });
  ok('on the summary they come first, and are read out as such', f.slice(0, 2).every((x) => x.stop && /^Stop or refer: /.test(x.text)) && !f.slice(2).some((x) => x.stop) && /Do not sedate/.test(f.map((x) => x.text).join()) && /do not give midazolam/.test(f.map((x) => x.text).join()), JSON.stringify(f.map((x) => [x.stop, x.text.slice(0, 50)])));
  f = await summary({ asa: 'III', capacity: 'No', technique: 'IV Midazolam', arrangements: [] });
  ok('ASA III, a missing escort and a patient who lacks capacity are red too', f.filter((x) => x.stop).map((x) => x.text.replace('Stop or refer: ', '').slice(0, 8)).sort().join() === 'ASA III ,No escor,Patient ', JSON.stringify(f.map((x) => [x.stop, x.text.slice(0, 60)])));
  f = await summary({ asa: 'II', beard: 'Yes', arrangements: ['Responsible adult escort confirmed'] });
  ok('a beard is not', f.length > 0 && !f.some((x) => x.stop), JSON.stringify(f.map((x) => [x.stop, x.text.slice(0, 50)])));
}

async function testCopyForNotes() {
  section('Copy for the notes');
  const ctx = await boot(); const { doc, win } = ctx;
  await fillStraightforward(ctx);
  win.__m = JSON.stringify({ escortName: 'Mary Escort', escortPhone: '07700900123', clinician: 'A McCann', allergyStatus: 'Allergies recorded', allergies: 'Penicillin, rash', patientTypedName: 'Test Patient' });
  win.eval('Object.assign(state.a, JSON.parse(window.__m)); navTo("summary", 7)'); await tick(30);
  let copied = null; doc.execCommand = () => { copied = doc.querySelector('body > textarea').value; return true; };
  click(act(doc, 'copyNotes')); await tick(20);
  ok('it starts with the date, the record and the assessor', /^Sedation pre-assessment, 16 November 2026 \(SPA-[^)]+\)\nAssessed by: A McCann\n/.test(copied || ''), String(copied).slice(0, 200));
  ok('and carries the findings under their headings', /\nPHYSICAL STATUS\nASA classification: ASA II\n/.test(copied) && /\nAIRWAY\nMallampati class: II\n/.test(copied) && /Allergy details: Penicillin, rash/.test(copied) && /TECHNIQUE & CONTRAINDICATIONS/.test(copied), copied);
  ok('no name, date of birth, phone, escort or signature', !/Test Patient|1985|April|01416473135|Mary Escort|07700900123|DECLARATIONS|signature:/i.test(copied), (copied.match(/.{0,30}(?:Test Patient|1985|April|0141|Mary|0770|DECLARATIONS).{0,30}/i) || [''])[0]);
  ok('and the page says what it left out', /without the patient\u2019s name, date of birth or phone number, the escort\u2019s details or the signatures/.test(doc.querySelector('#copy-said').textContent));
  ok('what was never recorded is not listed line by line, but what is missing is named', !/Not recorded/.test(copied) && (!/Incomplete:/.test(screen(doc)) || /\nINCOMPLETE: /.test(copied)), copied);
  ok('it ends with the day the guidance was checked, and no version number', /Guidance last checked 26 December 2026\.$/.test(copied) && !/\bv\d+\.\d/.test(copied));
  const shown = screen(doc);
  ok('nor is there one anywhere on the record', /form updated \d+ December 2026/.test(shown) && !/\bv\d+\.\d/.test(shown), (shown.match(/.{20}\bv\d+\.\d.{10}/) || [''])[0]);
}

async function run() {
  const t0 = Date.now();
  await testBoots();
  await testFullPass();
  await testOverrideSatisfiesCompleteness();
  await testMissingAnxietyStillBlocks();
  await testFlags();
  await testStaleAnswersDropped();
  await testPrivacy();
  await testStepKeysExist();
  await testFillAsNormal();
  await testTechniqueBranching();
  await testUnansweredContraBlocks();
  await testAssessmentAge();
  await testInapplicableRowsOmitted();
  await testVenousNoteFollowsAccess();
  await testStepProgress();
  await testSeekMissing();
  await testMdasOneRow();
  await testBrowserBack();
  await testPlanPrefill();
  await testSummaryEditLinks();
  await testTypedDob();
  await testDeviceDefaults();
  await testQuickPhrases();
  await testMixedUnits();
  await testGuidancePrompts();
  await testAsaQueried();
  await testFastingAdvice();
  await testByTechnique();
  await testSavedRecordKeepsEverything();
  await testEarlierVersion();
  await testRecordReadsWell();
  await testClearNeedsSomething();
  await testRemoveNeedsSomething();
  await testSaysWhatItMeans();
  await testStopsAreRed();
  await testCopyForNotes();
  console.log('\n' + '='.repeat(60));
  console.log(`  ${pass} passed, ${fail} failed   (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (fail) { console.log('\nFailed:\n' + failures.map((f) => '  - ' + f).join('\n')); process.exit(1); }
}

run().catch((e) => { console.error('\nSUITE CRASHED\n', e); process.exit(1); });
