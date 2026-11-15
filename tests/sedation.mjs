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
  radio(d, 'technique', opts.technique || 'IV Midazolam');
  await tick(15);
  if (!opts.skipContra) {
    const nb = act(d, 'normal', '[data-block="contra"]');
    if (nb) { click(nb); await tick(15); }
    if (d.querySelector('[data-act="radio"][data-key="venousAccess"]')) radio(d, 'venousAccess', 'Straightforward');
  }
  toggle(d, 'indications', 'Dental phobia / anxiety');
  radio(d, 'prevSedation', 'No');

  await goStep(ctx, 'Plan & discharge|Summary & plan|Escort');
  radio(d, 'fit', 'Yes');
  field(d, 'clinician', 'A McCann');
  field(d, 'signDate', '2026-11-16');
  click(act(d, 'normal', '[data-block="arrangements"]'));
  await tick(15);
  field(d, 'escortName', 'Jane Smith, sister');
  field(d, 'escortPhone', '07700900000');
  radio(d, 'fastingPolicy', 'Light meal up to 2 hours before, as for conscious sedation');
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
    // [^.]* cannot cross the full stop in "incapacitating disease."
    ['ASA IV is called not usually appropriate in primary care',
      /ASA IV[\s\S]{0,160}not usually appropriate/i],
    ['a severely raised blood pressure says do not sedate', /190\/125[^.]*(severely raised|Do not sedate)/i],
    ['an oxygen saturation under 95% is flagged', /92%[^.]*below 95/i],
    ['Mallampati IV is flagged as a difficult airway view', /Mallampati IV[^.]*difficult airway/i],
    ['mouth opening under 2cm is flagged', /under 2cm/i],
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
    !!d.querySelector('[data-act="radio"][data-key="ciNose"]') &&
    !!d.querySelector('[data-act="radio"][data-key="ciB12"]'), screen(d).slice(0, 400));
  ok('and not about myasthenia, which is a benzodiazepine question',
    !d.querySelector('[data-act="radio"][data-key="cvMyasthenia"]'));

  radio(d, 'ciNose', 'Yes');
  radio(d, 'ciB12', 'No');
  await tick(15);
  radio(d, 'technique', 'IV Midazolam');
  await tick(20);
  ok('switching to IV asks the benzodiazepine questions instead',
    !!d.querySelector('[data-act="radio"][data-key="cvMyasthenia"]') &&
    !d.querySelector('[data-act="radio"][data-key="ciNose"]'));
  ok('and venous access, which only an IV needs',
    !!d.querySelector('[data-act="radio"][data-key="venousAccess"]'));

  // Back again: the earlier answers must be gone, not remembered.
  radio(d, 'technique', 'Inhalation');
  await tick(20);
  ok('switching back does not remember the old inhalation answers',
    ![...d.querySelectorAll('[data-act="radio"][data-key="ciNose"]')]
      .some((b) => b.getAttribute('aria-pressed') === 'true'),
    [...d.querySelectorAll('[data-act="radio"][data-key="ciNose"]')]
      .map((b) => b.getAttribute('data-val') + '=' + b.getAttribute('aria-pressed')).join(' '));

  // And a Yes raises its prompt on the summary.
  radio(d, 'ciB12', 'Yes');
  for (const c of ['ciNose', 'ciENT', 'ciBleomycin', 'ciEye', 'ciBowel', 'ciHood']) radio(d, c, 'No');
  await tick(15);
  await goStep(ctx, 'Declarations');
  await attest(ctx);
  const nextBtn = act(d, 'next');
  if (nextBtn) { click(nextBtn); await tick(30); }
  const txt = screen(d);
  ok('an untreated B12 deficiency is flagged for an inhalation technique',
    /vitamin B12 deficiency[\s\S]{0,80}nitrous oxide/i.test(txt),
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
    /Blocked nose, cold or sinus infection today/.test(txt) &&
    /Untreated vitamin B12 deficiency/.test(txt) &&
    /Unable or unwilling to tolerate the nasal hood/.test(txt),
    (txt.match(/Incomplete:.{0,300}/) || ['nothing reported outstanding'])[0]);
  ok('so the form does not present itself as finished', /\bIncomplete:/.test(txt));

  // Answered, and it clears — the rule has to let a finished form through too.
  // The summary replaces the rail, so come back to the form first.
  click(act(d, 'edit'));
  await tick(20);
  await goStep(ctx, 'Technique & justification');
  for (const c of ['ciNose', 'ciENT', 'ciB12', 'ciBleomycin', 'ciEye', 'ciBowel', 'ciHood']) radio(d, c, 'No');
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
    ['Best-interests decision', 'the patient has capacity'],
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
  console.log('\n' + '='.repeat(60));
  console.log(`  ${pass} passed, ${fail} failed   (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  if (fail) { console.log('\nFailed:\n' + failures.map((f) => '  - ' + f).join('\n')); process.exit(1); }
}

run().catch((e) => { console.error('\nSUITE CRASHED\n', e); process.exit(1); });
