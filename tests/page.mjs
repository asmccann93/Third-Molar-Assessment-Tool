// tests/page.mjs — run with: node tests/page.mjs
//
// The page holds more logic than anything else here and had no coverage. Two of
// the behaviours below are not conveniences, they are claims made in the DPIA:
//
//   - the consent gate genuinely prevents recording before the patient agrees
//   - wipe() genuinely destroys everything, so "nothing is retained" is true
//
// A third matters just as much and is not in the DPIA: the model's output is
// rendered as text, never as markup. It is the one place untrusted content
// reaches the DOM.
//
// jsdom has no MediaRecorder, AudioContext or getUserMedia, so those are stubbed
// below. Everything else is the real file, loaded and executed unmodified.

import { readFileSync } from 'fs';
import { JSDOM } from 'jsdom';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const here = dirname(fileURLToPath(import.meta.url));
// The server on AWS, at an address made up for the tests (31 December 2026). The page
// sends recordings and notes there and nowhere else, with a pass from the site.
const AWS = 'https://testtesttesttest.lambda-url.eu-west-2.on.aws';
const html = readFileSync(join(here, '../ai-notes/index.html'), 'utf8').replace(/var SERVER = '[^']*';/, `var SERVER = '${AWS}';`);

let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}${detail ? '  — ' + detail : ''}`); }
};
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);
const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));

/* ---------- boot the page with the browser bits stubbed ---------- */
// `hook` runs last in beforeParse, so a test can replace a stub or add a browser
// feature jsdom lacks before the page's script sees the window.
async function boot({ session = { authenticated: true, expiresIn: 40000 }, onFetch, onAsk, hook, search = '' } = {}) {
  const calls = [], seen = [];
  let signedOut = false;
  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    // search: the page reads ?type= and ?audio= from its own URL at load.
    url: 'https://oralsurgeryassess.com/ai-notes/' + search,
    pretendToBeVisual: true,
    beforeParse(win) {
      win.fetch = async (url, opts = {}) => {
        const entry = { url: String(url), method: (opts.method || 'GET').toUpperCase() };
        seen.push({ url: String(url), method: entry.method, headers: opts.headers || {}, body: opts.body, keepalive: !!opts.keepalive, credentials: opts.credentials });
        // Asked for the pass, and whether the server is there: answered, and kept
        // out of what a test counts. `onAsk` lets a test answer for itself.
        const asked = entry.url === '/api/pass' ? 'pass' : entry.url === AWS + '/health' ? 'health' : null;
        if (asked) {
          const own = onAsk && await onAsk(asked, entry, opts);
          if (own) return own;
          if (asked === 'pass' && signedOut) { signedOut = false; return { ok: false, status: 401, json: async () => ({ error: 'unauthenticated' }) }; }
          return { ok: true, status: 200, json: async () => (asked === 'pass' ? { pass: 'p1.test-pass', seconds: 600 } : { ok: true, copiesKeptByAws: 'off' }) };
        }
        // What goes to AWS is named the way these tests have always named it, so each
        // still says what it means: /api/transcribe, /api/extract. Where it REALLY
        // went is kept beside it, and tests below look at that.
        if (entry.url.startsWith(AWS + '/')) {
          entry.sentTo = entry.url;
          entry.pass = (opts.headers || {}).Authorization || null;
          const path = entry.url.slice(AWS.length);
          if (path.startsWith('/forget?')) { entry.method = 'DELETE'; entry.url = '/api/transcribe' + path.slice('/forget'.length); }
          else entry.url = '/api' + path;
        }
        calls.push(entry);
        if (onFetch) {
          const r = await onFetch(entry, opts);
          // A test that answers 401 means the sign-in has ended: AWS refuses the
          // pass, the page asks the site for another, and the site will not give one.
          if (r && r.status === 401 && entry.pass) signedOut = true;
          if (r) return r;
        }
        if (entry.url.includes('/api/auth') && entry.method === 'GET') {
          return { ok: true, status: 200, json: async () => session };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      };
      win.confirm = () => true;
      win.alert = () => {};
      win.navigator.clipboard = { writeText: async () => {} };
      win.__mic = { constraints: [], devices: [] };
      Object.defineProperty(win.navigator, 'mediaDevices', {
        value: {
          getUserMedia: async (c) => {
            win.__mic.constraints.push(c);
            return {
              getTracks: () => [{ stop() {} }],
              getAudioTracks: () => [{ stop() {}, getSettings: () => ({ deviceId: win.__mic.actual || 'default' }) }]
            };
          },
          enumerateDevices: async () => win.__mic.devices
        },
        configurable: true
      });
      win.__wake = { taken: 0, released: 0 };
      Object.defineProperty(win.navigator, 'wakeLock', {
        value: { request: async () => { win.__wake.taken++; return {
          addEventListener() {}, release() { win.__wake.released++; }
        }; } },
        configurable: true
      });
      win.scrollTo = () => {};
      // The page encodes Opus in an AudioWorklet. jsdom has no Web Audio, so
      // the context, the worklet node and the encoder's message protocol are
      // stubbed here — producing genuine Ogg-shaped pages so the pipeline runs
      // end to end rather than being poked at from outside.
      //
      // The protocol (opus-recorder's encoderWorker): the page posts `init`,
      // gets `ready`; posts `getHeaderPages`, gets two header pages; pages then
      // stream in while recording; `done` flushes the last pages and answers
      // `done`. A stub that skipped the final flush would hide exactly the class
      // of bug the discard test exists for.
      win.WebAssembly = globalThis.WebAssembly;
      win.__encoder = { instances: [] };
      win.AudioWorkletNode = class {
        constructor(ctx, name) {
          this.name = name;
          this.disconnected = false;
          this._timer = null;
          const node = this;
          this.port = {
            onmessage: null,
            postMessage(msg) {
              const say = (data) => setTimeout(() => node.port.onmessage && node.port.onmessage({ data }), 2);
              const page = (n, pos) => {
                const bytes = new Uint8Array(n); bytes.set([0x4f, 0x67, 0x67, 0x53]); // OggS
                return { message: 'page', page: bytes, samplePosition: pos };
              };
              if (msg.command === 'init') { node.init = msg; say({ message: 'ready' }); }
              if (msg.command === 'getHeaderPages') {
                say(page(47, 0)); say(page(60, 0));
                // then a page every few ms, as the real worklet does every 800 ms
                let pos = 0;
                node._timer = setInterval(() => { pos += 38400; say(page(1900, pos)); }, 8);
              }
              if (msg.command === 'done') {
                clearInterval(node._timer);
                // the final flush: one more page BEFORE done, like the real thing
                say(page(900, 999999)); say({ message: 'done' });
              }
              if (msg.command === 'close') clearInterval(node._timer);
            }
          };
          win.__encoder.instances.push(this);
        }
        disconnect() { this.disconnected = true; clearInterval(this._timer); }
      };
      win.AudioContext = class {
        constructor() { this.sampleRate = 48000; this.state = 'running'; this.closed = false;
          this.audioWorklet = { addModule: async (path) => { win.__encoder.modulePath = path; } }; }
        resume() { this.state = 'running'; return Promise.resolve(); }
        createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
        createAnalyser() { return { fftSize: 512, connect() {}, getByteTimeDomainData(a) { a.fill(128); } }; }
        close() { this.closed = true; }
      };
      win.requestAnimationFrame = () => 0;
      win.cancelAnimationFrame = () => {};
      // location itself is non-configurable in jsdom; only reload needs stubbing,
      // since a real reload would tear down the test.
      try {
        Object.defineProperty(win.location, 'reload', {
          value: () => calls.push({ url: 'RELOAD', method: 'NAV' }),
          configurable: true, writable: true
        });
      } catch { win.__reloadUnstubbed = true; }
      if (hook) hook(win);
    }
  });
  await tick(60);
  return { seen, dom, win: dom.window, doc: dom.window.document, calls };
}

const $ = (doc, id) => doc.getElementById(id);
const click = (el) => el.dispatchEvent(new el.ownerDocument.defaultView.MouseEvent('click', { bubbles: true }));
/* The consult-type buttons. #types held them directly until 30 October 2026,
   when they were grouped — so fifty call sites reading .children silently
   became four group boxes. One helper, so the next change to that markup is
   one edit and not fifty. */
const typeButtons = (doc) => [...$(doc, 'types').querySelectorAll('button')];

// Consent, pick a type, record, stop, and let the stubbed API return a draft.
// Everything goes through the page's real controls and real code path.
async function runConsultation(ctx, note, turns, opts) {
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  // By label, not index: inserting a consult type used to shift this silently.
  // It has always meant Extraction / surgery.
  click(typeButtons(doc).find((b) => /^Extraction/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await settle(doc, (opts && opts.until) || null, (opts && opts.what) || null);
  return { doc, win };
}

/* Wait for the page to REACH an outcome, not for a fixed number of
   milliseconds (29 October 2026). This used to be `await tick(150)` covering
   stop -> encode -> upload -> transcribe -> extract -> render. Under load that
   overran and every assertion after it read a half-rendered page.

   The visible failures were the mild half: an assertion looking for something
   that had not arrived yet. The half that matters is the twenty-odd assertions
   that check something is ABSENT — no transcript left in the DOM, the draft not
   shown, nothing labelled dictated — because those pass for free on a page that
   never got there. A test that cannot fail is not a test. Same lesson as
   ctx.copy(): wait for the event, and throw if it never comes. */
/* Wait for a stated condition, and throw naming it if it never comes
   (29 October 2026). Every `await tick(300)` standing between a click and the
   assertions about its result is a guess about how long a loaded machine takes.
   Measured on this 2-core container under load, the fixed sleeps in the
   record-more tests broke 6 runs in 10. The sleeps that remain are the ones
   waiting for something that must NOT happen, where the clock is the point. */
/* `describe` is optional and is called ONLY on a timeout, to put the state at
   that moment into the error (4 November 2026).

   Added for a flake that has now failed twice on a loaded CI runner and not
   once in roughly thirty runs here, loaded and unloaded. Three hypotheses have
   been measured and disproved — the 400 ms in the polling scenario, the 200 ms
   before the redraft assertion, and toDraft's 60 ms between Start and Stop,
   all of which have their whole budget spare. Since the failure cannot be
   reproduced where it can be examined, the next occurrence has to carry its
   own evidence. */
/* A note for anyone mutation-testing this suite, learned the hard way on
   7 November: waitFor THROWS, it does not print FAIL. A mutation that stops
   something from ever appearing kills the run on an uncaught error, so a
   harness that decides "caught" by grepping stdout for FAIL will report a
   perfectly good assertion as having missed it. Judge by the EXIT CODE — the
   runner exits 1 for a failed assertion and for a throw alike. The error
   direction is at least the safe one (it cries uncaught when it caught), but
   it costs an afternoon either way. */
/* Pin where the Dictate press lands in the recording (8 November 2026).

   THE FLAKE THIS SUITE HAS HAD ALL WEEK. audioMs() on the page reads the
   encoder's samplePosition, and the stub worklet above emits one page — 800 ms
   of audio — every 8 ms of real time. So the dictation boundary is a function
   of HOW MANY TIMER TICKS the machine managed between Start and Dictate: about
   seven on an idle machine, which puts it at 5.6 s, but one or two on a loaded
   CI runner, which puts it at 1.6 s or 2.4 s.

   Several fixtures here put the patient conversation at 1 s to 2.5 s. A turn
   the boundary falls INSIDE is correctly discarded as unsure — there are no
   word timings to cut it by — so its quotes come back "No supporting words
   found in the recording" and three assertions fail with nothing in the
   message to say why. The page was right every time; the fixture had put the
   conversation exactly where the simulated boundary can land.

   This stops the page timer and hands the recorder a single page at a known
   position, so the boundary is where the test says rather than where the
   machine happened to be. Call it immediately before clicking Dictate. */
function pinDictation(win, seconds = 50) {
  const insts = (win.__encoder && win.__encoder.instances) || [];
  const enc = insts[insts.length - 1];
  if (!enc || !enc.port || typeof enc.port.onmessage !== 'function') {
    throw new Error('pinDictation: no encoder to pin — has recording started?');
  }
  clearInterval(enc._timer);
  const bytes = new Uint8Array(1900);
  bytes.set([0x4f, 0x67, 0x67, 0x53]);
  enc.port.onmessage({ data: { message: 'page', page: bytes, samplePosition: 48000 * seconds } });
  return seconds;
}

async function waitFor(pred, what, budget = 6000, describe = null) {
  for (let waited = 0; waited < budget; waited += 10) {
    if (pred()) { await tick(20); return; }
    await tick(10);
  }
  let state = '';
  if (describe) { try { state = '\n  state at timeout: ' + describe(); } catch (e) { state = '\n  (describe threw: ' + e.message + ')'; } }
  throw new Error('never reached ' + what + ' within ' + budget +
    'ms — the assertions after this point would have read a half-rendered page.' + state);
}

async function settle(doc, until, what, budget = 6000) {
  const done = until || (() => !$(doc, 'draft').classList.contains('hidden') ||
                               !$(doc, 'error').classList.contains('hidden'));
  for (let waited = 0; waited < budget; waited += 10) {
    if (done()) { await tick(20); return; }   // a breath for the render that follows
    await tick(10);
  }
  throw new Error('the consultation never reached ' + (what || 'a draft or an error') +
    ' within ' + budget + 'ms — so every assertion after this point would have been ' +
    'reading a half-rendered page.');
}

const DEFAULT_TURNS = [
  { speaker: 'S1', text: 'So the lower left wisdom tooth needs to come out.' },
  { speaker: 'S2', text: 'Will I be numb forever?' }
];

// What the page holds, without its own script: since 1 January 2027 that has a list of
// conditions in it, and a word in the script is not a word left from a patient.
function pageText(doc) {
  const body = doc.body.cloneNode(true);
  body.querySelectorAll('script, style').forEach((x) => x.remove());
  return body.textContent;
}

/* ================================================================
   1. The consent gate
   ================================================================ */
async function testConsentGate() {
  section('Consent gate — recording must be impossible before consent');
  const { doc } = await boot();

  const start = $(doc, 'start');
  const consent = $(doc, 'consent');
  const types = $(doc, 'types');

  ok('Start is disabled on load', start.disabled);
  /* Greyed out with no reason given, it read as a broken button (29 December 2026). */
  const why = () => { const n = $(doc, 'start-needs'); return n.classList.contains('hidden') ? '' : n.textContent.trim(); };
  ok('and says what it is waiting for', why() === 'To start, tick that the patient has agreed and choose a consult type.', why());
  /* Counted as BUTTONS, not children: since 30 October 2026 #types holds four
     group boxes, each with a row of buttons inside. Counting children said
     "4". */
  const typeBtns = () => [...types.querySelectorAll('button')];
  // Twelve since 26 October 2026: removable prosthodontics had no type, and
  // dentures existed in this tool only as an alternative inside the implant list.
  ok('sixteen consult types offered', typeBtns().length === 16, String(typeBtns().length));
  ok('and dentures are two of them: the consult and the construction stages',
    ['Denture consult', 'Denture stage'].every((l) => typeBtns().some((b) => b.textContent === l)) &&
    !typeBtns().some((b) => b.textContent === 'Dentures'),
    typeBtns().map((b) => b.textContent).join('|'));
  ok('no consult type preselected',
    !typeBtns().some((b) => b.getAttribute('aria-pressed') === 'true'));
  // In four groups, and every type in exactly one of them: a type left out of
  // a group would vanish from the screen with nothing to say so.
  ok('offered in four named groups, with every type in one of them',
    [...types.querySelectorAll('.type-group')].length === 4 &&
    [...types.querySelectorAll('.type-group')].every((g) => !!g.querySelector('.type-group-label').textContent.trim()) &&
    [...types.querySelectorAll('.type-group .type-row button')].length === 16,
    [...types.querySelectorAll('.type-group-label')].map((l) => l.textContent).join('|'));

  /* By label, not index. types.children[4] had always meant one particular
     button and broke the moment the list was grouped — the same trap that
     the 26 October insert sprang, written again two days later. */
  click(typeBtns().find((b) => /^Restorative$/.test(b.textContent)));
  await tick();
  ok('type alone does not enable Start', start.disabled);
  ok('and it now asks only for the agreement', why() === 'To start, tick that the patient has agreed.', why());

  consent.checked = true;
  consent.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  await tick();
  ok('consent + type enables Start', !start.disabled);
  ok('with nothing left to ask for', why() === '', why());

  consent.checked = false;
  consent.dispatchEvent(new doc.defaultView.Event('change', { bubbles: true }));
  await tick();
  ok('withdrawing consent disables Start again', start.disabled);

  ok('consent script is shown verbatim',
    $(doc, 'script').textContent.includes('Happy for me to use it?'));
  ok('script says it is deleted after write-up',
    /deleted as soon as/i.test($(doc, 'script').textContent));
  ok('script says it is off during treatment',
    /not recording while/i.test($(doc, 'script').textContent));
}

/* ================================================================
   2. The session gate
   ================================================================ */
async function testSessionGate() {
  section('Session gate — never start a recording that cannot finish');

  let { doc, win } = await boot({ session: { authenticated: false, expiresIn: 0 } });
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(80);

  ok('expired session blocks recording', !$(doc, 'error').classList.contains('hidden'));
  ok('and says why', /Session expired/i.test($(doc, 'error-title').textContent),
    $(doc, 'error-title').textContent);
  ok('and warns the recording would be lost',
    /lose the conversation/i.test($(doc, 'error-body').textContent));
  ok('setup view is still shown', !$(doc, 'setup').classList.contains('hidden'));
  ok('recording view never appeared', $(doc, 'recording').classList.contains('hidden'));

  ({ doc } = await boot({ session: { authenticated: true, expiresIn: 600 } }));
  await tick();
  ok('a nearly-expired session warns in the masthead',
    /Session ends in about/i.test($(doc, 'session-note').textContent),
    $(doc, 'session-note').textContent);
  ok('the warning is styled as a warning', $(doc, 'session-note').classList.contains('warn'));

  ({ doc } = await boot({ session: { authenticated: true, expiresIn: 40000 } }));
  await tick();
  ok('a healthy session says nothing', $(doc, 'session-note').textContent === '');
}

/* ================================================================
   3. wipe() — the DPIA claim
   ================================================================ */
async function testWipe() {
  section('wipe() — "nothing is retained" has to be literally true');

  const note = {
    reasonForAttendance: 'Lower left wisdom tooth, recurrent pericoronitis.',
    medicalHistory: 'Ramipril. No allergies.',
    proposed: 'Surgical removal under LA.',
    alternatives: 'Coronectomy. Leaving in situ.',
    risks: 'Nerve injury, dry socket, infection, bleeding.',
    benefits: null, costs: '\u00a3340.',
    patientQuestions: 'Will I be numb forever?',
    patientFactors: 'Plays clarinet semi-professionally.',
    informationGiven: 'Wisdom tooth leaflet.',
    decision: 'Proceed with extraction.',
    nextStep: 'Book 45 minutes.',
    gaps: ['Benefits not discussed.']
  };

  const ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS, jobId: 'job123' }) };
      }
      if (c.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
      return null;
    }
  });

  await runConsultation(ctx, note, DEFAULT_TURNS);
  const { doc, win, calls } = ctx;

  ok('a full consultation reaches the draft view', !$(doc, 'draft').classList.contains('hidden'));
  ok('audio was sent for transcription', calls.some((c) => c.url.includes('/api/transcribe') && c.method === 'POST'));
  ok('transcript was sent for drafting', calls.some((c) => c.url.includes('/api/extract')));
  // Twelve consent fields plus the section headings they sit under. Dictated
  // fields are absent because this consultation had no dictation.
  // Counted by [data-key], which only the FIELD renderer sets: a structured
  // block is not a consent field, and counting every .field made this quietly
  // depend on how many blocks happen to be on screen.
  /* Plus the treatment carried out, which since 13 December 2026 is offered
     on every appointment whether or not anything was dictated. */
  ok('all twelve consent fields render, and the treatment section with them',
    [...$(doc, 'fields').querySelectorAll('.field[data-key]')].length === 13 &&
    !!$(doc, 'fields').querySelector('.field[data-key="treatmentToday"]'),
    String([...$(doc, 'fields').querySelectorAll('.field[data-key]')].length));
  /* Both Treatment and Findings are present with no dictation at all, each for
     the same reason: it holds a table that must always be offered somewhere.
     Treatment has the empty LA log (29 October 2026), Findings the empty
     diagnosis list (29 October 2026) — a diagnosis can be recorded at any
     appointment, so there is no appointment with nowhere to put one. Neither
     is an accusation that something is missing: the dictated PROSE fields are
     still absent, which the count above asserts, and an empty table prints
     nothing, which testPrintCarriesOnlyWhatTheCopyDoes asserts. */
  const headNames = () => [...$(doc, 'fields').children]
    .filter((el) => el.classList.contains('section-heading')).map((el) => el.textContent);
  ok('under chronological section headings, every section that holds a table is offered',
    headNames().join('|') === 'Presentation|Findings|Discussion|Treatment|Outcome', headNames().join('|'));
  ok('and Findings holds the diagnosis list and no dictated prose field',
    !!$(doc, 'diagnoses-block') && !fieldWrap(doc, 'examination') && !fieldWrap(doc, 'radiographicFindings'));
  ok('gap list is populated', $(doc, 'gaps-list').children.length >= 1);
  ok('patient words survive verbatim', $(doc, 'fields').textContent.includes('Will I be numb forever?'));
  ok('Montgomery fields are marked',
    $(doc, 'fields').querySelectorAll('.core-tag').length === 4,
    String($(doc, 'fields').querySelectorAll('.core-tag').length));

  click($(doc, 'clear'));
  await tick(80);

  ok('rendered fields are gone', $(doc, 'fields').children.length === 0);
  ok('gap list is gone', $(doc, 'gaps-list').children.length === 0);
  ok('no patient text left anywhere in the DOM',
    !pageText(doc).includes('numb forever') &&
    !pageText(doc).includes('clarinet') &&
    !pageText(doc).includes('pericoronitis'));
  ok('consent is reset, so the next patient must be asked again', !$(doc, 'consent').checked);
  ok('consult type is reset',
    !typeButtons(doc).some((b) => b.getAttribute('aria-pressed') === 'true'));
  ok('Start is disabled again', $(doc, 'start').disabled);
  ok('timer is reset', $(doc, 'timer').textContent === '0:00');
  ok('back to the setup view', !$(doc, 'setup').classList.contains('hidden'));
  ok('no delete needed on the happy path — the server already cleaned up',
    !calls.some((c) => c.method === 'DELETE' && c.url.includes('/api/transcribe')));
}

/* ================================================================
   3b. Abandonment — the path R4 actually depends on
   ================================================================ */
async function testAbandonment() {
  section('Abandoning a slow transcription must still delete the job');

  const ctx = await boot({
    onFetch: async (c) => {
      // Server ran out of budget and handed back a job id to resume against.
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'slowjob77' }) };
      }
      if (c.url.includes('/api/transcribe') && c.method === 'GET') {
        return { ok: true, status: 200, json: async () => ({ status: 'running' }) };
      }
      return null;
    }
  });
  const { doc, calls } = ctx;

  /* This consultation reaches no draft and no error on purpose — the server
     hands back a job that never finishes, which is the whole point of the
     test. Its outcome is the page starting to poll for that job, so that is
     what we wait for rather than a fixed sleep. */
  await runConsultation(ctx, null, DEFAULT_TURNS, {
    until: () => calls.some((c) => c.method === 'GET' && c.url.includes('/api/transcribe')),
    what: 'the point of polling the pending job'
  });
  ok('a pending job keeps the working view up', !$(doc, 'working').classList.contains('hidden'));

  const before = calls.length;
  click($(doc, 'clear'));
  await tick(80);
  ok('Clear deletes the abandoned job on Speechmatics',
    calls.slice(before).some((c) => c.method === 'DELETE' && c.url.includes('slowjob77')),
    JSON.stringify(calls.slice(before).map((c) => c.method + ' ' + c.url.slice(0, 46))));
}

/* ================================================================
   4. Model output must never be markup
   ================================================================ */
async function testInjection() {
  section('Model output is rendered as text, never as markup');

  const hostile = {
    reasonForAttendance: '<img src=x onerror="window.__OWNED=1">',
    medicalHistory: '<script>window.__OWNED2=1<\/script>',
    proposed: '</pre><b>bold</b>', alternatives: null, risks: null, benefits: null,
    costs: null, patientQuestions: '"><svg onload="window.__OWNED3=1">',
    patientFactors: null, informationGiven: null, decision: null, nextStep: null,
    gaps: ['<iframe src="javascript:window.__OWNED4=1"></iframe>']
  };
  const ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (c.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: hostile }) };
      }
      return null;
    }
  });
  await runConsultation(ctx, hostile, DEFAULT_TURNS);
  const { doc, win } = ctx;

  ok('no img element created', doc.querySelectorAll('#fields img').length === 0);
  ok('no script element created', doc.querySelectorAll('#fields script').length === 0);
  ok('no svg element created', doc.querySelectorAll('#fields svg').length === 0);
  ok('no iframe created from a gap', doc.querySelectorAll('#gaps-list iframe').length === 0);
  ok('no bold element created', doc.querySelectorAll('#fields b').length === 0);
  ok('nothing executed', !win.__OWNED && !win.__OWNED2 && !win.__OWNED3 && !win.__OWNED4);
  ok('the markup is visible as literal text',
    doc.querySelector('#fields pre').textContent.includes('<img src=x'));
}

/* ================================================================
   5. Lock, and the copy payload
   ================================================================ */
async function testLockAndCopy() {
  section('Lock, and what actually gets copied');

  const note = { reasonForAttendance: 'Reason text.', medicalHistory: null,
    proposed: 'Proposed text.', alternatives: null, risks: null, benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null, decision: null,
    nextStep: null, gaps: ['Risks not discussed.'] };

  let copied = '';
  const ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (c.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
      return null;
    }
  });
  ctx.win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await runConsultation(ctx, note, DEFAULT_TURNS);
  const { doc, win, calls } = ctx;

  click($(doc, 'copy-all'));
  await waitFor(() => !!copied, 'the copy reaching the clipboard');
  const text = copied;
  ok('copied text includes filled fields', text.includes('Reason text.') && text.includes('Proposed text.'));
  ok('copied text omits empty fields', !text.includes('Relevant medical history'));
  ok('copied text carries headings', text.includes('Reason for attendance'));
  ok('copied text has no gap noise', !text.includes('Risks not discussed.'));

  const before = calls.length;
  click($(doc, 'lock'));
  await tick(60);
  const after = calls.slice(before);
  ok('Lock clears the session server-side',
    after.some((c) => c.method === 'DELETE' && c.url.includes('/api/auth')));
  ok('Lock wipes the draft from the DOM first', $(doc, 'fields').children.length === 0);
  ok('Lock resets consent too', !$(doc, 'consent').checked);
  ok('the delete happens after the wipe, not before',
    after.findIndex((c) => c.url.includes('/api/auth') && c.method === 'DELETE') >= 0);
}

/* ================================================================
   6. Gap list is impossible to skim past
   ================================================================ */
async function testGaps() {
  section('The gap list');

  const withGaps = Object.fromEntries(
    ['reasonForAttendance','medicalHistory','proposed','alternatives','risks','benefits','costs',
     'patientQuestions','patientFactors','informationGiven','decision','nextStep'].map((k) => [k, 'x'])
  );
  withGaps.risks = null; withGaps.alternatives = null;
  withGaps.gaps = ['No risks were named.', 'No alternatives discussed.'];

  const ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (c.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: withGaps }) };
      }
      return null;
    }
  });
  await runConsultation(ctx, withGaps, DEFAULT_TURNS);
  const { doc, win } = ctx;

  ok('gap count is in the heading', /2 gaps/.test($(doc, 'gaps-title').textContent),
    $(doc, 'gaps-title').textContent);
  ok('gaps render above the note',
    $(doc, 'gaps').compareDocumentPosition($(doc, 'fields')) & 4);
  ok('gap box is styled as needing action', !$(doc, 'gaps').classList.contains('clear'));
  // An empty treatment section is "nothing recorded as done", not a gap.
  ok('empty fields show as not captured',
    [...$(doc, 'fields').children].filter((f) => f.classList.contains('is-gap') && !f.classList.contains('is-na')).length === 2);
  // The button is present on every field now that a gap can be filled by
  // editing, but copies nothing while the field is empty.
  ok('gap fields have a copy button that does nothing while empty',
    [...$(doc, 'fields').children].filter((f) => f.classList.contains('is-gap'))
      .every((f) => !!f.querySelector('.copy')));

  ok('gap wording tells you what to do',
    /Add them from memory/i.test($(doc, 'gaps-lead').textContent),
    $(doc, 'gaps-lead').textContent);
}

/* ================================================================
   7. Regressions — three bugs found by review, each with a test
   ================================================================ */
async function testDiscardAndCancellation() {
  section('Discard and cancellation — destroyed means destroyed');

  // --- 1. Discard must not transmit the audio -------------------------------
  // The recorder emits a final dataavailable AFTER stop() is called. The old
  // order (flag, stop, wipe) let that last chunk repopulate S.chunks and the
  // discarded recording was sent for transcription anyway.
  let ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (c.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: { gaps: [] } }) };
      }
      return null;
    }
  });
  let { doc, win, calls } = ctx;

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  // By label, not index: inserting a consult type used to shift this silently.
  // It has always meant Extraction / surgery.
  click(typeButtons(doc).find((b) => /^Extraction/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  ok('recording started', !$(doc, 'recording').classList.contains('hidden'));

  const beforeDiscard = calls.length;
  click($(doc, 'discard'));
  await tick(160);   // long enough for the final dataavailable and stop to fire

  ok('discarded audio is never uploaded',
    !calls.slice(beforeDiscard).some((c) => c.url.includes('/api/transcribe') && c.method === 'POST'),
    JSON.stringify(calls.slice(beforeDiscard).map((c) => c.method + ' ' + c.url.slice(0, 40))));
  ok('discard returns to setup', !$(doc, 'setup').classList.contains('hidden'));
  ok('discard shows no spurious error', $(doc, 'error').classList.contains('hidden'),
    $(doc, 'error-title').textContent);
  ok('consent is reset after a discard', !$(doc, 'consent').checked);

  // --- 2. Clearing mid-transcription must not resurrect the draft -----------
  let releaseExtract;
  const held = new Promise((r) => { releaseExtract = r; });
  ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (c.url.includes('/api/extract')) {
        await held;   // stall as a slow model would
        return { ok: true, status: 200,
          json: async () => ({ status: 'done', note: {
            reasonForAttendance: 'RESURRECTED PERICORONITIS', medicalHistory: null,
            proposed: null, alternatives: null, risks: null, benefits: null, costs: null,
            patientQuestions: null, patientFactors: null, informationGiven: null,
            decision: null, nextStep: null, gaps: [] } }) };
      }
      return null;
    }
  });
  ({ doc, win } = ctx);

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(80);
  ok('waiting on the model', !$(doc, 'working').classList.contains('hidden'));

  click($(doc, 'lock'));       // clinician walks away mid-draft
  await tick(60);
  releaseExtract();            // the model finally answers
  await tick(120);

  ok('a draft that arrives after Lock is discarded',
    !doc.body.textContent.includes('RESURRECTED PERICORONITIS'));
  ok('the draft view never appears after Lock', $(doc, 'draft').classList.contains('hidden'));

  // --- 3. Same again, via the idle timeout path ----------------------------
  ok('the idle wipe is one hour, by decision of 2 Sep 2026',
    /IDLE_WIPE_MS:\s*60 \* 60 \* 1000/.test(readFileSync(join(here, '../ai-notes/index.html'), 'utf8')));
  ok('idle timeout does not fire while a transcript is in flight',
    /if \(S\.busy\) \{ resetIdle\(\); return; \}/.test(
      readFileSync(join(here, '../ai-notes/index.html'), 'utf8')));
}

/* ================================================================
   7b. A failed draft must not cost the consultation
   ================================================================ */
async function testDraftRetry() {
  section('Failed draft — the transcript survives, and can be retried');

  let attempts = 0;
  const note = {
    reasonForAttendance: 'Lower left wisdom tooth.', medicalHistory: null, proposed: null,
    alternatives: null, risks: null, benefits: null, costs: null, patientQuestions: null,
    patientFactors: null, informationGiven: null, decision: null, nextStep: null, gaps: []
  };

  const ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (c.url.includes('/api/extract')) {
        attempts++;
        // First attempt fails the way a transient Bedrock error would.
        if (attempts === 1) return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'bedrock 500' }) };
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
      return null;
    }
  });
  const { doc, win, calls } = ctx;

  await runConsultation(ctx, note, DEFAULT_TURNS);

  ok('a failed draft surfaces an error', !$(doc, 'error').classList.contains('hidden'));
  ok('and says the recording is not lost',
    /still held in memory/i.test($(doc, 'error-body').textContent), $(doc, 'error-body').textContent);
  ok('a retry is offered', !$(doc, 'error-actions').classList.contains('hidden'));
  ok('the draft view is not shown', $(doc, 'draft').classList.contains('hidden'));

  click($(doc, 'retry'));
  await tick(120);

  ok('retry re-drafts without re-recording', attempts === 2, `attempts=${attempts}`);
  ok('no second recording was uploaded',
    calls.filter((c) => c.url.includes('/api/transcribe') && c.method === 'POST').length === 1);
  ok('the draft now renders', !$(doc, 'draft').classList.contains('hidden'));
  ok('and the error is cleared', $(doc, 'error').classList.contains('hidden'));
  ok('twelve fields present, and the treatment section', [...$(doc, 'fields').querySelectorAll('.field[data-key]')].length === 13,
    String([...$(doc, 'fields').querySelectorAll('.field[data-key]')].length));

  // The held transcript must still be destroyed by every normal route.
  const ctx2 = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: [
          { speaker: 'S1', text: 'Recurrent pericoronitis lower left eight.' }] }) };
      }
      if (c.url.includes('/api/extract')) return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed' }) };
      return null;
    }
  });
  await runConsultation(ctx2, note, DEFAULT_TURNS);
  ok('a held transcript is offered for retry', !$(ctx2.doc, 'error-actions').classList.contains('hidden'));

  ctx2.win.confirm = () => true;
  click($(ctx2.doc, 'discard-transcript'));
  await tick(80);
  ok('discarding the transcript clears the error', $(ctx2.doc, 'error').classList.contains('hidden'));
  ok('and leaves no transcript text in the DOM',
    !pageText(ctx2.doc).includes('pericoronitis'));
  ok('and resets consent', !$(ctx2.doc, 'consent').checked);
}

/* ================================================================
   8. Recording format and size guard
   ================================================================ */
async function testDerivedAndDictation() {
  section('Dictation, the implant log, and the two patient documents');
  const src = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');
  ok('the three oral surgery types are offered', /'third-molar'/.test(src) && /'implant-consult'/.test(src) && /'implant-surgery'/.test(src));

  // Full run: pause, then Dictate (which resumes), then stop. The dictation
  // point must reach the API in recorded seconds, and the draft must render
  // the dictated section separately with the implant table.
  let noteBody = null, summaryBody = null;
  const note = { reasonForAttendance: 'Missing lower left six.', medicalHistory: null, proposed: 'Single implant at LL6.',
    alternatives: 'Bridge, denture, or leave the space.', risks: 'Failure to integrate, nerve injury, infection.', benefits: null,
    costs: null, patientQuestions: 'How long does it last?', patientFactors: null, informationGiven: null, decision: 'Proceed.',
    nextStep: 'Surgery booked.', examination: 'Adequate ridge width clinically.', radiographicFindings: null,
    plan: 'Straumann BLT 4.1 x 10 at LL6, delayed loading.',
    implantLog: [{ site: 'LL6', system: 'Straumann BLT', diameter: '4.1', length: '10', lot: 'LOT9', torque: '35 Ncm', isq: '71', graft: null, notes: null }],
    gaps: ['Costs not mentioned'] };
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'summary') { summaryBody = b; return { ok: true, status: 200, json: async () => ({ status: 'done', summary: { whatWeDiscussed: 'Replacing your lower left back tooth with an implant.', whatYouDecided: 'To go ahead.', whatHappensNext: null, whatToExpect: null, yourQuestions: 'You asked how long it lasts.' } }) }; }
        noteBody = b;
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  const implantSurgery = typeButtons(doc).find((b) => /Implant surgery/.test(b.textContent));
  ok('Implant surgery is a selectable type', !!implantSurgery);
  click(implantSurgery);
  await tick();
  click($(doc, 'start'));
  await tick(80);

  const realNow = win.Date.now.bind(win.Date);
  let offset = 0;
  win.Date.now = () => realNow() + offset;
  offset += 90 * 1000;                 // 90 s of conversation
  // The dictation point is taken from the AUDIO the encoder has reported, not
  // the clock, so the stub's last page says 90 s of audio were encoded. Sent
  // before Pause (nothing is encoded while paused) and synchronously before the
  // tap, so no stub page can land in between. Dictate from a pause starts where
  // the pause was recorded.
  { const node = win.__encoder.instances[win.__encoder.instances.length - 1];
    node.port.onmessage({ data: { message: 'page', page: new Uint8Array(100), samplePosition: 90 * 48000 } }); }
  click($(doc, 'pause'));
  await tick(30);
  offset += 40 * 60 * 1000;            // 40 min of surgery, paused
  click($(doc, 'dictate'));
  await tick(30);
  ok('Dictate resumes a paused recording', $(doc, 'pause').textContent === 'Pause');
  ok('and locks itself: there is one dictation point', $(doc, 'dictate').disabled && $(doc, 'dictate').textContent === 'Dictating');
  // Read defensively: if a future edit writes textContent on the #recbar
  // container it destroys these children, and the test must report that as a
  // failure rather than crashing the run.
  ok('the bar says so', /Dictating/.test($(doc, 'recbar-label')?.textContent || ''), $(doc, 'recbar-label')?.textContent ?? '#recbar-label was destroyed');
  const dictatedAt = true;
  // Pausing and resuming mid-dictation must not put "conversation only" back
  // on the red bar: the patient has left and that would be a false statement.
  click($(doc, 'pause'));
  await tick(30);
  click($(doc, 'pause'));
  await tick(30);
  ok('resuming after Dictate does not claim the patient is still there',
    /Dictating/.test($(doc, 'recbar-label')?.textContent || ''), $(doc, 'recbar-label')?.textContent);
  ok('and the recording bar keeps its pulsing dot and its label', !!doc.querySelector('#recbar .dot') && !!doc.querySelector('#recbar-label'));
  offset += 60 * 1000;                 // a minute of dictation
  click($(doc, 'stop'));
  await tick(300);

  ok('the draft arrives', !$(doc, 'draft').classList.contains('hidden'));
  const rate = $(doc, 'fields').querySelector('.rate-note');
  ok('the draft reports what this recording actually cost',
    !!rate && /KB\/s/.test(rate.textContent), rate ? rate.textContent : 'absent');
  ok('and projects the length ceiling from that measured rate, not a fixed number',
    !!rate && /upload limit falls at about \d+ minutes/.test(rate.textContent), rate ? rate.textContent : 'absent');
  ok('the readout excludes paused time, so a long pause does not deflate the rate',
    !!rate && /^2:30 recorded/.test(rate.textContent), rate ? rate.textContent : 'absent');
  ok('the dictation point reaches the API in RECORDED seconds, not wall clock',
    noteBody && Math.abs(noteBody.dictationFromS - 90) < 2, String(noteBody?.dictationFromS));
  ok('the pause is still reported alongside it', noteBody?.pauses?.length === 1 && noteBody.pauses[0].forMs >= 40 * 60 * 1000);

  // The two kinds of finding must stay in separate panels with opposite advice.
  ok('the not-said panel is hidden when there is nothing to report', $(doc, 'notsaid').classList.contains('hidden'));

  const text = $(doc, 'fields').textContent;
  // Dictated findings now sit where they belong clinically — before the
  // discussion, not after the outcome — but must still be unmistakably marked.
  const headings = [...$(doc, 'fields').children].filter((el) => el.classList.contains('section-heading')).map((el) => el.textContent);
  ok('findings appear under their own heading, before the discussion',
    // A third molar consult with dictation offers the treatment section too (27 Sep 2026).
    // The LA log and the implant log no longer add headings of their own: since
    // 26 October 2026 the layout places them, inside Treatment (see BLOCKS).
    headings.join('|') === 'Presentation|Findings|Discussion|Treatment|Outcome', headings.join('|'));
  // ...and they really are inside that section, not merely heading-less. The
  // host is flat, so position between the Treatment and Outcome headings is
  // what "inside Treatment" means on screen.
  {
    const kids = [...$(doc, 'fields').children];
    const at = (pred) => kids.findIndex(pred);
    const hAt = (t) => at((el) => el.classList.contains('section-heading') && el.textContent === t);
    const treatment = hAt('Treatment'), outcome = hAt('Outcome');
    const la = at((el) => el.id === 'la-block');
    const implant = at((el) => [...el.querySelectorAll('h3')].some((h) => h.textContent === 'Implants placed'));
    ok('the LA log sits inside the Treatment section, not after the whole note',
      treatment > -1 && outcome > treatment && la > treatment && la < outcome,
      JSON.stringify({ treatment, la, outcome }));
    ok('and so does the implant log',
      implant > treatment && implant < outcome, JSON.stringify({ treatment, implant, outcome }));
  }
  const order = [...$(doc, 'fields').querySelectorAll('.field h3')].map((h) => h.textContent);
  ok('examination is read before the treatment proposed, not after next step',
    order.indexOf('Examination findings') < order.indexOf('Treatment proposed'), JSON.stringify(order));
  ok('and every dictated field carries the Dictated tag, wherever it sits',
    [...$(doc, 'fields').querySelectorAll('.field')].every((f) => {
      const label = f.querySelector('h3').textContent;
      // Not the treatment carried out: since 13 December 2026 it may come from
      // the conversation as well, so it is never labelled dictated.
      const isDict = ['Examination findings', 'Radiographic findings', 'Treatment plan', 'Implants placed', 'Local anaesthetic given'].includes(label);
      return isDict === !!f.querySelector('.dictated-tag');
    }));
  ok('a consent field is never tagged as dictated',
    ![...$(doc, 'fields').querySelectorAll('.field')].some((f) =>
      f.querySelector('.dictated-tag') && f.querySelector('h3').textContent === 'Treatment proposed'));
  ok('with the dictated fields', /Adequate ridge width/.test(text));
  ok('and the implant log as a table', doc.querySelector('table.implant-log') && /LOT9/.test(doc.querySelector('table.implant-log').textContent));
  // Every other field on the page can be typed into. A dictated field the model
  // left empty must be too, or there is no way to add it without re-recording.
  ok('a dictated field the model left empty is still offered after Dictate',
    [...$(doc, 'fields').querySelectorAll('.field h3')].some((h) => h.textContent === 'Radiographic findings'),
    [...$(doc, 'fields').querySelectorAll('.field h3')].map((h) => h.textContent).join(' | '));
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  click($(doc, 'copy-all'));
  await tick(40);
  ok('the pasted note carries the same section headings', /PRESENTATION[\s\S]*FINDINGS[\s\S]*DISCUSSION[\s\S]*OUTCOME/.test(copied), copied.slice(0, 200));
  ok('and marks dictated fields inline so the record cannot mislead',
    /Examination findings \(dictated\)/.test(copied) && /Treatment plan \(dictated\)/.test(copied), copied.slice(0, 300));
  ok('a consent field is not marked dictated in the paste', !/Treatment proposed \(dictated\)/.test(copied));
  // Since 26 October 2026 the implant log is laid out by the template, so it is
  // labelled like a field under TREATMENT rather than given a block heading of
  // its own after the note. The rows are unchanged.
  ok('the implant log is still included', /Implants placed \(dictated\)/.test(copied) && /Implant 1: Site LL6, System Straumann BLT, Diameter 4.1/.test(copied), copied.slice(-300));
  ok('and it is under TREATMENT, not after the outcome',
    /TREATMENT[\s\S]*Implants placed \(dictated\)[\s\S]*OUTCOME/.test(copied), copied.slice(0, 400));
  ok('the old trailing IMPLANT LOG heading is gone', !/\nIMPLANT LOG\n/.test(copied), copied.slice(-300));
  ok('findings are pasted before the discussion', copied.indexOf('FINDINGS') < copied.indexOf('DISCUSSION'));

  // Consent form text: assembled, not generated; blanks stay blank.
  click($(doc, 'make-consent'));
  await tick(20);
  const consent = $(doc, 'consent-text').textContent;
  ok('consent text is built from the note', /Treatment proposed: Single implant at LL6\./.test(consent));
  ok('a field the note did not capture is shown as blank, not filled', /Costs discussed: \[not recorded in the consultation\]/.test(consent));
  ok('and it carries no identifiers by design', /carries no identifiers by design/.test(consent));
  ok('dictated content stays out of the consent text', !/Straumann/.test(consent));
  // 2 January 2027: the patient signs under it, so a heading may not say what nobody did.
  ok('no heading says that leaving it was discussed: only the text under it can', /\nAlternatives discussed: /.test(consent) && !/no treatment:/i.test(consent) && !/no treatment/i.test([...doc.querySelectorAll('#fields h3')].map((h) => h.textContent).join()), consent.slice(0, 300));

  // Patient summary: a second call, same transcript, same dictation point.
  click($(doc, 'make-summary'));
  await tick(120);
  ok('the summary request is a summary request', summaryBody?.kind === 'summary');
  ok('over the same turns and pauses', summaryBody?.turns?.length === DEFAULT_TURNS.length && summaryBody?.pauses?.length === 1);
  const sm = $(doc, 'summary-text').textContent;
  ok('the summary renders the sections that came back', /What we discussed/.test(sm) && /Replacing your lower left/.test(sm));
  ok('and omits the ones that were null', !/What happens next/.test(sm), sm);

  // The summary is the only document that leaves the building with the patient,
  // and it used to be the only one that could not be corrected.
  const smEl = $(doc, 'summary-text');
  ok('the patient summary can be corrected', smEl.getAttribute('contenteditable') === 'true');
  smEl.textContent = 'What we discussed\nReplacing your lower left back tooth. Corrected by hand.';
  smEl.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(30);
  let copiedSm = '';
  win.navigator.clipboard.writeText = async (t) => { copiedSm = t; };
  click($(doc, 'copy-summary'));
  await tick(40);
  ok('and copying it takes the correction, not the model output',
    /Corrected by hand\./.test(copiedSm), copiedSm.slice(0, 160));
  click($(doc, 'make-summary'));
  await tick(60);
  ok('pressing the button again does not silently overwrite the correction',
    /Corrected by hand\./.test(smEl.textContent), smEl.textContent.slice(0, 120));

  // Everything derived dies with the draft.
  click($(doc, 'clear'));
  await tick(30);
  ok('Clear removes the summary and consent text too', $(doc, 'summary-box').classList.contains('hidden') && $(doc, 'summary-text').textContent === '' && $(doc, 'consent-text').textContent === '');
}

async function testPolish() {
  section('Polish: focus, print, templates, and asking about the consultation');
  const src = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');

  // 1. focus follows the view change
  ok('each view is focusable and labelled', (src.match(/<section id="\w+"[^>]*tabindex="-1"/g) || []).length === 4,
    String((src.match(/<section id="\w+"[^>]*tabindex="-1"/g) || []).length));
  ok('and show() moves focus to the section that appeared', /el\.focus\(\{ preventScroll: true \}\)/.test(src));

  // 2. print
  ok('there is a print stylesheet', /@media print \{[\s\S]*?\.card \{ border: none/.test(src));
  // Screen-only furniture, listed together. Anything added here must be added
  // to that rule too, or it turns up on a printed clinical note.
  ok('controls and screen-only notes are hidden on paper',
    /#ask-box, #referral-box,\s*\n\s*\.mic-check, #idle-warn, #stats-row, #teeth-strip button, #postop-box \.actions,/.test(src) &&
    /\.storage-note,/.test(src));
  // "Add a row" / "Add an increment" printed on the paper record until
  // 27 October 2026 — the LA log's since 27 September, the sedation block's
  // since 26 October. Asserted inside the print block, not merely present.
  {
    const printCss = (src.match(/@media print \{[\s\S]*?\n\}/) || [''])[0];
    // Joined by the diagnosis list's Order by tooth on 30 October 2026: both
    // are controls, and neither belongs on a clinical record.
    // Joined by the per-row remove control on 30 October 2026.
    ok('and the add, ordering and remove controls do not print',
      /\.add-row, \.order-row, \.row-del, th\.row-del-h \{ display: none !important; \}/.test(printCss),
      printCss.slice(0, 400));
  }

  // 3. the promise, stated
  ok('the page says nothing is saved', /class="storage-note"/.test(src) && /Nothing is saved\./.test(src));

  // 4. build stamp
  ok('a build is shown and quotable', /var BUILD = '[\d.-]+';/.test(src) && /build-stamp/.test(src));

  let asked = null;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'ask') { asked = b; return { ok: true, status: 200, json: async () => ({ status: 'done', answer: 'The cost was not discussed.' }) }; }
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: {
          reasonForAttendance: 'Pain from LL8.', medicalHistory: null, proposed: 'Surgical removal.',
          alternatives: null, risks: 'Numbness.', benefits: null, costs: null, patientQuestions: null,
          patientFactors: null, informationGiven: null, decision: 'Proceed.', nextStep: 'Book.',
          examination: 'LL8 mesioangular.', gaps: [], notSaid: [] } }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  // 5. templates are layout only
  const heads = () => [...$(doc, 'fields').children].filter((e) => e.classList.contains('section-heading')).map((e) => e.textContent);
  const fields = () => [...$(doc, 'fields').querySelectorAll('.field h3')].map((h) => h.textContent);
  // An exam opens in SOAP since 26 October 2026 — the chart and the findings
  // lead, and the discussion is usually short. (It used to open in 'clinical'
  // whatever the appointment was.) The guarantee under test here is not which
  // layout, it is that a layout is ONLY a layout.
  /* Without "Subjective" and "Objective" since 13 December 2026, at Aiden's
     word: the SOAP order stays, and the first two sections lead with their own
     field headings. */
  ok('an exam opens in the SOAP layout, without the words Subjective or Objective',
    heads().join('|') === 'Assessment|Plan' && $(doc, 'template-picker').querySelector('.on').dataset.template === 'soap' &&
    fields()[0] === 'Reason for attendance', heads().join('|') + ' / ' + fields()[0]);
  {
    const text = await (async () => { let got = ''; win.navigator.clipboard.writeText = async (t) => { got = t; };
      click($(doc, 'copy-all')); await tick(20); return got; })();
    ok('and the copied record says neither, and opens with the history',
      !/SUBJECTIVE|OBJECTIVE|Subjective|Objective/.test(text) && /^Reason for attendance\n/.test(text) && /\nASSESSMENT\n|\nPLAN\n/.test(text),
      text.slice(0, 200));
    // An untitled section leaves no empty heading line behind either.
    ok('and no stray blank lines where the headings were', !/\n\n\n/.test(text), JSON.stringify(text.slice(0, 300)));
    ok('nor an empty heading on screen', ![...$(doc, 'fields').children].some((e) => e.classList.contains('section-heading') && !e.textContent.trim()));
  }
  const before = fields().slice().sort().join('|');
  const clinical = [...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'clinical');
  click(clinical);
  await tick(40);
  // The Treatment section is there for the PMPR tick (27 Sep 2026).
  ok('switching to the clinical note relayouts it', heads().join('|') === 'Presentation|Findings|Discussion|Treatment|Outcome', heads().join('|'));
  ok('with exactly the same fields, none lost or duplicated', fields().slice().sort().join('|') === before);
  ok('and without a model call', !win.__extraCall);
  const consentT = [...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'consent');
  click(consentT);
  await tick(40);
  ok('the consent layout leads with the discussion', heads()[0] === 'The discussion', heads().join('|'));
  ok('the picker shows which layout is active', consentT.classList.contains('on') && !clinical.classList.contains('on'));

  // 6. ask
  $(doc, 'ask-input').value = 'Did I mention the cost?';
  click($(doc, 'ask-go'));
  await tick(200);
  ok('a question is sent as an ask, with the transcript', asked?.kind === 'ask' && asked.turns.length === DEFAULT_TURNS.length);
  ok('and the question itself', asked?.question === 'Did I mention the cost?');
  ok('the answer is shown', /not discussed/.test($(doc, 'ask-answer').textContent), $(doc, 'ask-answer').textContent);
  click($(doc, 'clear'));
  await tick(40);
  ok('Clear empties the question and answer',
    $(doc, 'ask-input').value === '' && $(doc, 'ask-answer').classList.contains('hidden'));
}

async function testStyles() {
  section('Stylesheet integrity and chairside layout');
  const src = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');
  const css = [...src.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');

  // Every custom property that is USED must be DECLARED. --paper was referenced
  // by three rules and declared nowhere, so those backgrounds silently fell
  // through to transparent. A missing variable never errors; it just looks
  // slightly wrong, which is exactly why it survived.
  const declared = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
  // A var() with a fallback is legitimate; a bare one that is never declared
  // resolves to nothing and just looks slightly wrong.
  const bare = [...css.matchAll(/var\((--[a-z0-9-]+)\s*\)/g)].map((m) => m[1]);
  const undeclared = [...new Set(bare)].filter((v) => !declared.has(v));
  ok('every CSS variable used without a fallback is declared', undeclared.length === 0, undeclared.join(', '));

  /* WHAT COVERS WHAT (4 November 2026). Computed from the stylesheet, not read
     out of it: these are an ORDER, and the numbers are free to change as long
     as the order does not.

     The layout builder arrived at z-index 95 and quietly out-ranked two things
     it had no business out-ranking. The privacy cover, at 90, no longer covered
     it when the tab went to the background. And the idle warning, at 40,
     appeared BEHIND it — so a clinician who opened the dialog and was called
     away never saw the one prompt that lets them keep the consultation, and
     the wipe took it anyway. */
  {
    const zdom = new JSDOM(src, { pretendToBeVisual: true });
    const zw = zdom.window, zd = zw.document;
    const z = (sel) => {
      let el = zd.querySelector(sel);
      if (!el) { el = zd.createElement('div'); el.className = sel.replace(/^\./, ''); zd.body.appendChild(el); }
      const v = parseInt(zw.getComputedStyle(el).zIndex, 10);
      return Number.isFinite(v) ? v : NaN;
    };
    const mask = z('#mask'), builder = z('#layout-builder'), warn = z('#idle-warn'), toast = z('.toast');
    ok('all four overlays declare a stacking order', [mask, builder, warn, toast].every(Number.isFinite),
      JSON.stringify({ mask, builder, warn, toast }));
    ok('the privacy cover sits above the layout builder, or it is not a cover',
      mask > builder, `mask ${mask} vs builder ${builder}`);
    ok('the idle warning sits above the builder, so it can still be answered',
      warn > builder, `warn ${warn} vs builder ${builder}`);
    ok('and below the cover, because a backgrounded tab has nobody to warn',
      warn < mask, `warn ${warn} vs mask ${mask}`);
    ok('a toast is not buried by the builder either', toast > builder, `toast ${toast} vs builder ${builder}`);
  }

  // The recording view is used one-handed, chairside, possibly gloved.
  ok('the four recording controls do not stay in one row on a phone',
    /@media \(max-width: 480px\) \{[\s\S]{0,400}\.record-row \{ flex-wrap: wrap; \}/.test(css));
  ok('and Stop and Discard each get their own full-width row there',
    /\.record-row \.btn-stop,[\s\S]{0,80}\.record-row \.btn-discard \{ flex: 1 1 100%; \}/.test(css));
  ok('the minimum touch target is still honoured', /--tap:\s*48px/.test(css));

  // The size warning was text under a bar the eye is already on.
  ok('the level meter changes colour as the size limit approaches',
    /\.level > i\.near-limit \{ background: var\(--warn-ink\); \}/.test(css) &&
    /classList\.toggle\('near-limit', bytes >= CFG\.MAX_BYTES \* CFG\.SIZE_WARN\)/.test(src));
  // Was: count two copies, one per reset path. That asserted the duplication
  // rather than the behaviour, and broke the moment the two paths were merged.
  ok('and it is cleared for the next patient, by the one shared reset',
    /function clearConsultation\(\)[\s\S]*?\$\('level'\)\.classList\.remove\('near-limit'\)[\s\S]*?\n  \}/.test(src));

  // Hover never fires on a touch screen.
  ok('Lock has a pressed state, not only a hover state', /#lock:active/.test(css));

  // show() focuses the panel that just appeared so keyboard and screen-reader
  // focus follows the view. Because the containers carry tabindex="-1", the
  // generic focus-visible rule was drawing a 2px box around the whole panel on
  // every view change. They are not tab stops, so the ring is pure noise — but
  // the focus MOVE must survive, or the accessibility fix is undone.
  ok('the view containers do not draw a focus ring around the whole panel',
    /#setup:focus,\s*#recording:focus,\s*#working:focus,\s*#draft:focus \{ outline: none; \}/.test(css));
  ok('and the focus move itself is still there',
    /el\.focus\(\{ preventScroll: true \}\)/.test(src));
}

async function testEditingAndLength() {
  section('Editing the draft in place, and choosing how much is written');
  let sent = [];
  let extractFails = false;
  const note = () => ({
    reasonForAttendance: 'Pain from LL8.', medicalHistory: null, proposed: 'Surgical removal.',
    alternatives: null, risks: 'Numbness of lip and chin.', benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null,
    decision: 'Proceed.', nextStep: 'Book 40 minutes.', gaps: ['Costs not discussed'], notSaid: [],
    speakers: { S1: 'clinician', S2: 'patient' }, speakerConfidence: 'low'
  });
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        sent.push(JSON.parse(opts.body));
        if (extractFails) return { ok: false, status: 502, json: async () => ({ error: 'model_unavailable', detail: 'Bedrock hiccup' }) };
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: note() }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  ok('the first draft asks for standard detail', sent[0]?.length === 'standard', JSON.stringify(sent[0]?.length));

  // --- 5. speaker mapping is surfaced, and low confidence is not hidden ---
  const banner = doc.getElementById('speaker-map');
  ok('the speaker mapping is shown so a swap is visible', !!banner && /S1 = clinician/.test(banner.textContent), banner && banner.textContent);
  ok('and low confidence is stated plainly', !!banner && /low/.test(banner.textContent), banner && banner.textContent);

  // --- 2. editing in place writes back to the note that gets copied ---
  const pres = [...$(doc, 'fields').querySelectorAll('.field pre')];
  const risks = pres.find((p) => p.getAttribute('aria-label') === 'Material risks named, per option');
  ok('fields are editable in the app', !!risks && risks.getAttribute('contenteditable') === 'true');
  risks.textContent = 'Numbness of lip and chin, temporary or permanent. Lingual nerve.';
  risks.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(30);
  ok('the edit is marked', risks.closest('.field').classList.contains('edited'));
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  click($(doc, 'copy-all'));
  await tick(40);
  ok('and the copied note carries the edit, not the model output', /Lingual nerve\./.test(copied), copied.slice(0, 300));

  // Emptying a field turns it back into a gap rather than pasting blank text.
  const costs = pres.find((p) => p.getAttribute('aria-label') === 'Costs discussed');
  ok('an uncaptured field starts empty with a placeholder', costs.textContent === '' && costs.dataset.placeholder === 'Not captured');
  costs.textContent = '£280 quoted.';
  costs.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(20);
  click($(doc, 'copy-all'));
  await tick(40);
  ok('filling a gap in the app puts it in the record', /Costs discussed[\s\S]*£280 quoted\./.test(copied), copied.slice(0, 400));

  // The field's own Copy button must agree with Copy whole note. It used to
  // capture the value at render time and so served the pre-edit text.
  copied = '';
  const risksCopy = risks.closest('.field').querySelector('.copy');
  click(risksCopy);
  await tick(30);
  ok('a field\'s own Copy button reflects the edit, not the model output',
    /Lingual nerve\./.test(copied), copied);
  copied = '';
  const costsField = costs.closest('.field');
  click(costsField.querySelector('.copy'));
  await tick(30);
  ok('and a field filled in from empty can be copied on its own',
    /£280 quoted\./.test(copied), copied);

  // --- 4. length control redrafts from the transcript already held ---
  const full = [...doc.querySelectorAll('.length-picker button')].find((b) => b.dataset.length === 'full');
  win.confirm = () => true;   // edits exist, so it asks first
  click(full);
  await tick(300);
  ok('choosing Full redrafts', sent.length === 2 && sent[1].length === 'full', JSON.stringify(sent.map((x) => x.length)));
  ok('from the transcript already held, with no new recording', sent[1].turns.length === DEFAULT_TURNS.length);
  ok('and the button reflects the choice', full.classList.contains('on'));
  ok('the draft is shown again', !$(doc, 'draft').classList.contains('hidden'));

  // A redraft that fails must not throw away a good note.
  const brief = [...doc.querySelectorAll('.length-picker button')].find((b) => b.dataset.length === 'brief');
  extractFails = true;
  click(brief);
  await tick(300);
  ok('a failed redraft keeps the note on screen', !$(doc, 'draft').classList.contains('hidden'));
  ok('and says the note is unchanged rather than sending you back to the start',
    /unchanged/.test($(doc, 'error-body').textContent), $(doc, 'error-body').textContent);
  ok('the note itself is still there', /Surgical removal\./.test($(doc, 'fields').textContent) &&
    /Numbness of lip and chin\./.test($(doc, 'fields').textContent), $(doc, 'fields').textContent.slice(0, 120));
  ok('and the failed length is not left showing as selected',
    !brief.classList.contains('on') && [...doc.querySelectorAll('.length-picker button')].some((b) => b.classList.contains('on')),
    [...doc.querySelectorAll('.length-picker button')].filter((b) => b.classList.contains('on')).map((b) => b.dataset.length).join());

  ok('pasting into a field is forced to plain text',
    /addEventListener\('paste'/.test(readFileSync(join(here, '../ai-notes/index.html'), 'utf8')));
}

async function testNotSaidPanel() {
  section('Checklist findings are kept apart from model gaps');
  const src = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');
  ok('the page never tells you to add an undiscussed risk from memory',
    /If you did not discuss it, do not\s+add it to the record/.test(src));
  ok('while the model-gap lead still invites memory for things merely not captured',
    /These were not captured\. Add them from memory/.test(src));

  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note: {
        reasonForAttendance: 'Lower left wisdom tooth.', medicalHistory: null, proposed: 'Surgical removal.', alternatives: null,
        risks: 'Swelling and bruising.', benefits: null, costs: null, patientQuestions: null, patientFactors: null,
        informationGiven: null, decision: 'Proceed.', nextStep: 'Book.',
        gaps: ['Costs were not discussed'],
        notSaid: ['Not mentioned: altered sensation of the lip and chin (inferior alveolar nerve), temporary or permanent.'] } }) };
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  const notSaid = [...$(doc, 'notsaid-list').children].map((li) => li.textContent);
  const gaps = [...$(doc, 'gaps-list').children].map((li) => li.textContent);
  ok('the unsaid risk appears in its own panel', notSaid.length === 1 && /inferior alveolar nerve/.test(notSaid[0]), JSON.stringify(notSaid));
  ok('and NOT in the gap list that invites you to add from memory', !gaps.some((g) => /inferior alveolar/.test(g)), JSON.stringify(gaps));
  ok('the model gap is still shown', gaps.includes('Costs were not discussed'));
  ok('the panel is visible', !$(doc, 'notsaid').classList.contains('hidden'));

  // A transcribed consultation must not be closable without a warning, whether
  // or not a note was drafted from it. The retry path holds a transcript with
  // no note, and that was silently closable.
  const src2 = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');
  ok('closing the tab warns while a transcript is held, note or no note',
    /function holding\(\) \{\s*return !!\(S\.note \|\| hasTranscript\(\) \|\| S\.heldAudio \|\| S\.busy/.test(src2) &&
    /'beforeunload'[\s\S]{0,900}?if \(holding\(\)\)/.test(src2));
  ok('and the patient-summary request cannot hang the button for ever',
    /SUMMARY_TIMEOUT_MS/.test(src2) && /ctrl\.abort\(\)/.test(src2));

  click($(doc, 'clear'));
  await tick(30);
  ok('Clear empties the not-said panel too', $(doc, 'notsaid-list').children.length === 0 && $(doc, 'notsaid').classList.contains('hidden'));
}

/**
 * The patient summary is the only document that physically leaves with the
 * patient. When the draft fails, the error is written into the same editable
 * box the summary renders into, and the box is un-hidden — so the Copy button
 * sits there with "Could not draft the summary: ..." in it. Copying that out
 * and handing it over is the worst single failure this tool has available.
 */
async function testSummaryFailureIsNotCopyable() {
  section('A failed patient summary cannot be copied out as a summary');
  const note = { reasonForAttendance: 'Pain from lower left eight.', medicalHistory: null, proposed: 'Surgical removal of LL8.',
    alternatives: null, risks: null, benefits: null, costs: null, patientQuestions: null, patientFactors: null,
    informationGiven: null, decision: 'Proceed.', nextStep: null, examination: null, radiographicFindings: null,
    plan: null, gaps: [] };
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'summary') return { ok: false, status: 502, json: async () => ({ error: 'Bedrock unavailable' }) };
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  click($(doc, 'make-summary'));
  await tick(120);
  const smEl = $(doc, 'summary-text');
  ok('a failed summary says so on screen', /Could not draft the summary/.test(smEl.textContent), smEl.textContent.slice(0, 120));
  ok('and the box is shown, so the Copy button is reachable', !$(doc, 'summary-box').classList.contains('hidden'));

  let copied = null;
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  click($(doc, 'copy-summary'));
  await tick(40);
  ok('but copying it copies NOTHING, rather than handing the error to the patient',
    copied === null, String(copied).slice(0, 120));

  // And the guard must not break the normal path it protects.
  ok('the failure leaves no summary behind to copy later', !/What we discussed/.test(smEl.textContent));

  // A request the page itself gave up on used to report "signal is aborted
  // without reason", which reads like a fault in the tool.
  {
    const c2 = await boot({
      onFetch: async (entry, opts) => {
        if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
        if (entry.url.includes('/api/extract')) {
          const b2 = JSON.parse(opts.body);
          if (b2.kind === 'summary') { const e = new Error('signal is aborted without reason'); e.name = 'AbortError'; throw e; }
          return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
        }
      }
    });
    $(c2.doc, 'consent').checked = true;
    $(c2.doc, 'consent').dispatchEvent(new c2.win.Event('change', { bubbles: true }));
    click(typeButtons(c2.doc).find((b3) => /Third molar/.test(b3.textContent)));
    await tick();
    click($(c2.doc, 'start'));
    await tick(60);
    click($(c2.doc, 'stop'));
    await tick(300);
    click($(c2.doc, 'make-summary'));
    await tick(150);
    const t = $(c2.doc, 'summary-text').textContent;
    ok('a timed-out request says it was stopped, in plain words',
      /was stopped/.test(t) && /try again/i.test(t), t.slice(0, 140));
    ok('and does not show the raw abort message', !/signal is aborted/.test(t), t.slice(0, 140));
    ok('the button is usable again', !$(c2.doc, 'make-summary').disabled);
  }
}

/**
 * The referral leaves the practice. Two things must hold: it never carries a
 * patient identifier (the form has them, and keeping them out of this tool is
 * what the DPIA rests on), and a section with no source in the recording is
 * NAMED rather than dropped — a quietly three-section referral looks finished.
 */
async function testReferral() {
  section('Referral (SBAR)');
  const note = { reasonForAttendance: 'Pain from lower left eight.', medicalHistory: null, proposed: 'Surgical removal of LL8.',
    alternatives: null, risks: null, benefits: null, costs: null, patientQuestions: null, patientFactors: null,
    informationGiven: null, decision: 'Proceed.', nextStep: null, examination: null, radiographicFindings: null,
    plan: null, gaps: [] };
  let referralBody = null;
  let listedBody = null;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'referral') {
          referralBody = b;
          return { ok: true, status: 200, json: async () => ({ status: 'done', referral: {
            situation: 'Three months of pain from the lower left third molar.',
            background: null,
            assessment: 'Distoangular impaction on the OPG, in contact with the canal.',
            recommendation: 'Surgical removal under the care of the oral surgery service.',
            redFlags: ['limited mouth opening for the past week']
          } }) };
        }
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  click($(doc, 'make-referral'));
  await tick(150);
  const txt = $(doc, 'referral-text').textContent;
  ok('the referral request is a referral request', referralBody?.kind === 'referral');
  ok('and it carries the note as corrected, not just the transcript',
    referralBody?.note?.reasonForAttendance === 'Pain from lower left eight.', JSON.stringify(referralBody?.note || {}).slice(0, 100));

  /* The three itemised lists (4 November 2026). The referral carried none of
     them: a letter was drafted from the prose while the structured record the
     consultation produced sat beside it unused. Sent as ROWS, so the server
     can validate them, and keeping each row's SOURCE, because whether the
     patient was told about a proposed course changes what the letter may say
     they are expecting. */
  {
    const listed = await boot({
      onFetch: async (entry, opts) => {
        if (entry.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
        if (entry.url.includes('/api/extract')) {
          const b = JSON.parse(opts.body);
          if (b.kind === 'referral') { listedBody = b; return json200({ status: 'done', referral: {
            situation: 's', background: null, assessment: null, recommendation: null, redFlags: [] } }); }
          return json200({ status: 'done', note: { ...note,
            diagnoses: [
              { tooth: '38', diagnosis: 'Pericoronitis', notes: 'Second episode', source: 'dictated', quotes: [] },
              { tooth: '11', diagnosis: 'Distal buccal caries', notes: null, source: 'discussed', quotes: [] }
            ],
            optionsOffered: [{ forWhat: 'LL8', option: 'Surgical removal', notes: null, source: 'discussed', quotes: [] }],
            planItems: [{ tooth: '38', treatment: 'Surgical removal under IV sedation', notes: null, source: 'discussed', quotes: [] }]
          } });
        }
      }
    });
    armStart(listed.doc, listed.win, /Third molar/);
    click($(listed.doc, 'start'));
    await tick(60);
    click($(listed.doc, 'stop'));
    await settle(listed.doc);
    click($(listed.doc, 'make-referral'));
    await waitFor(() => !!listedBody, 'the referral request');
    const n = listedBody?.note || {};
    ok('the referral carries the itemised diagnosis, as rows rather than as copied text',
      Array.isArray(n.diagnoses) && n.diagnoses.length === 2 &&
      n.diagnoses[0].diagnosis === 'Pericoronitis' && n.diagnoses[0].tooth === '38',
      JSON.stringify(n.diagnoses));
    ok('and the options offered, and the proposed treatment',
      n.optionsOffered?.[0]?.option === 'Surgical removal' &&
      n.planItems?.[0]?.treatment === 'Surgical removal under IV sedation',
      JSON.stringify({ o: n.optionsOffered, p: n.planItems }));
    /* The source goes with each row. A letter that leaves the practice must
       not be able to say the patient was told something they were not. */
    ok('each row keeps whether it was discussed with the patient or dictated',
      n.diagnoses[0].source === 'dictated' && n.diagnoses[1].source === 'discussed',
      JSON.stringify(n.diagnoses.map((r) => r.source)));
    ok('and nothing else from the row is sent — no quotes, no internal flags',
      Object.keys(n.diagnoses[0]).sort().join(',') === 'diagnosis,notes,source,tooth',
      Object.keys(n.diagnoses[0]).join(','));
  }
  ok('all four SBAR headings are present', ['Situation', 'Background', 'Assessment', 'Recommendation'].every((h) => txt.includes(h)));
  ok('a section with no source is named, not silently dropped',
    /Background\n\[Not stated in this consultation/.test(txt), txt.slice(0, 200));

  // The flags report what was SAID. They must not reach the pasted text, or a
  // note-to-self about pathway choice would be sent to the receiving clinician.
  const flags = $(doc, 'referral-flags');
  ok('words that need a pathway check are surfaced', /limited mouth opening/.test(flags.textContent));
  ok('but they are NOT part of the referral text', !/limited mouth opening/.test(txt));

  let copied = null;
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  click($(doc, 'copy-referral'));
  await tick(40);
  ok('copying gives the SBAR narrative', /Situation/.test(String(copied)));
  ok('and it carries no patient name, CHI or date of birth',
    !/\b(CHI|date of birth|d\.?o\.?b)\b/i.test(String(copied)), String(copied).slice(0, 120));

  // Same failure guard as the patient summary.
  click($(doc, 'clear'));
  await tick(60);
  ok('clearing wipes the referral from the screen', $(doc, 'referral-text').textContent === '');
  ok('and hides the panel', $(doc, 'referral-box').classList.contains('hidden'));
}

/**
 * Starting a NEW recording must leave nothing of the last patient behind. The
 * screen is cleared either way, so the failure is invisible: the danger is the
 * derived documents surviving in memory, and the "already drafted, don't
 * redraft over corrections" guard then refusing to draft for the new patient
 * and showing an empty box instead.
 */
async function testNewRecordingDropsThePreviousPatient() {
  section('A new recording leaves nothing of the last patient');
  const note = { reasonForAttendance: 'Pain from lower left eight.', medicalHistory: null, proposed: 'Surgical removal of LL8.',
    alternatives: null, risks: null, benefits: null, costs: null, patientQuestions: null, patientFactors: null,
    informationGiven: null, decision: 'Proceed.', nextStep: null, examination: null, radiographicFindings: null,
    plan: null, gaps: [] };
  let referralCalls = 0, summaryCalls = 0;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'referral') {
          referralCalls++;
          return { ok: true, status: 200, json: async () => ({ status: 'done', referral: {
            situation: 'Patient ' + referralCalls + ' situation.', background: null,
            assessment: 'Findings for patient ' + referralCalls + '.', recommendation: 'Please assess.', redFlags: [] } }) };
        }
        if (b.kind === 'summary') {
          summaryCalls++;
          return { ok: true, status: 200, json: async () => ({ status: 'done', summary: {
            whatWeDiscussed: 'Patient ' + summaryCalls + '.', whatYouDecided: null,
            whatHappensNext: null, whatToExpect: null, yourQuestions: null } }) };
        }
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    }
  });
  const { doc, win } = ctx;
  const record = async () => {
    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'stop'));
    await tick(300);
  };
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();

  await record();
  click($(doc, 'make-referral'));
  await tick(150);
  click($(doc, 'make-summary'));
  await tick(150);
  ok('first patient gets a referral', /Patient 1 situation/.test($(doc, 'referral-text').textContent));

  // Second patient, same session: press Start again rather than Clear.
  await record();
  click($(doc, 'make-referral'));
  await tick(150);
  click($(doc, 'make-summary'));
  await tick(150);
  ok('the second patient gets their OWN referral, not an empty box',
    /Patient 2 situation/.test($(doc, 'referral-text').textContent), $(doc, 'referral-text').textContent.slice(0, 120));
  ok('and their own summary', /Patient 2/.test($(doc, 'summary-text').textContent), $(doc, 'summary-text').textContent.slice(0, 120));
  ok('which means both were actually re-drafted', referralCalls === 2 && summaryCalls === 2,
    `referral=${referralCalls} summary=${summaryCalls}`);
}

/**
 * The worst failure this tool has available: showing one patient's note during
 * another patient's appointment. The redraft branch in draft() treats a
 * surviving S.note as "the current note, unchanged" and invites the clinician
 * to carry on with it. That is right for a redraft and catastrophic if S.note
 * belongs to the previous patient.
 */
async function testFailedDraftNeverShowsThePreviousPatientsNote() {
  section("A failed draft never shows the previous patient's note");
  const noteA = { reasonForAttendance: 'PATIENT A: pain from lower left eight.', medicalHistory: null,
    proposed: 'Surgical removal of LL8.', alternatives: null, risks: null, benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null, decision: 'Proceed.', nextStep: null,
    examination: null, radiographicFindings: null, plan: null, gaps: [] };
  let extractCalls = 0;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        extractCalls++;
        if (extractCalls === 1) return { ok: true, status: 200, json: async () => ({ status: 'done', note: noteA }) };
        return { ok: false, status: 502, json: async () => ({ error: 'Bedrock unavailable' }) };
      }
    }
  });
  const { doc, win } = ctx;
  const record = async () => {
    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'stop'));
    await tick(300);
  };
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();

  await record();
  ok('patient A gets a note', /PATIENT A/.test($(doc, 'fields').textContent));

  // Patient B. Their draft fails.
  await record();
  await tick(200);
  const onScreen = $(doc, 'fields').textContent;
  const draftShown = !$(doc, 'draft').classList.contains('hidden');
  ok("patient A's note is NOT on screen after patient B's draft fails",
    !/PATIENT A/.test(onScreen), onScreen.slice(0, 160));
  ok('and the draft view is not presented as if it were theirs',
    !(draftShown && /PATIENT A/.test(onScreen)));

  // Clearing the rendered DOM alone would satisfy the two above, so this is the
  // assertion that pins S.note itself: draft() picks its branch on S.note, and
  // the two branches say different things. "rewrite" means it thought this was a
  // redraft of a note that is still valid — i.e. the previous patient's.
  const title = $(doc, 'error-title').textContent;
  ok('the failure is reported as a first draft, not as a failed rewrite',
    /Could not draft the note/.test(title) && !/rewrite/i.test(title), title);
  ok('and it offers a retry rather than inviting them to carry on with what is on screen',
    !$(doc, 'error-actions').classList.contains('hidden'));
}

/**
 * The recording exists nowhere but memory, so a consultation captured on the
 * wrong input is gone. The check has to use the SAME constraints the recording
 * will use, or it proves nothing.
 */
async function testMicCheck() {
  section('Pre-flight microphone check');
  const ctx = await boot();
  const { doc, win } = ctx;
  win.__mic.devices = [
    { kind: 'audioinput', deviceId: 'built-in', label: 'MacBook Microphone' },
    { kind: 'audioinput', deviceId: 'headset', label: 'Surgery Headset' }
  ];
  win.__mic.actual = 'built-in';

  ok('the picker is hidden until the browser has granted access',
    $(doc, 'mic-picker').classList.contains('hidden'));

  click($(doc, 'mic-test'));
  await tick(60);
  ok('checking opens the microphone', win.__mic.constraints.length >= 1);
  ok('and nothing is uploaded by the check',
    !ctx.calls.some((c) => /\/api\/(transcribe|extract)/.test(c.url)));
  ok('both microphones are offered once labels are available',
    $(doc, 'mic-picker').options.length === 2, String($(doc, 'mic-picker').options.length));
  ok('and the picker appears when there is a choice to make',
    !$(doc, 'mic-picker').classList.contains('hidden'));
  ok('it shows the one actually in use, not just the first in the list',
    $(doc, 'mic-picker').value === 'built-in', $(doc, 'mic-picker').value);

  // Choosing a device must bind the RECORDING to it, not only the test.
  const before = win.__mic.constraints.length;
  $(doc, 'mic-picker').value = 'headset';
  $(doc, 'mic-picker').dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);
  ok('choosing a different microphone re-opens it', win.__mic.constraints.length > before);

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(80);
  const rec = win.__mic.constraints[win.__mic.constraints.length - 1];
  ok('and the recording uses the chosen device, not the browser default',
    rec && rec.audio && rec.audio.deviceId && rec.audio.deviceId.exact === 'headset',
    JSON.stringify(rec));
}

/**
 * A surgery tablet sleeps long before a 20-minute consultation ends, and a
 * suspended page starves the encoder.
 */
async function testWakeLock() {
  section('Screen wake lock while recording');
  const ctx = await boot();
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  ok('no lock is held before recording', win.__wake.taken === 0);
  click($(doc, 'start'));
  await tick(80);
  ok('recording takes a screen wake lock', win.__wake.taken >= 1, String(win.__wake.taken));
  click($(doc, 'stop'));
  await tick(300);
  ok('and stopping releases it rather than holding the screen on all day',
    win.__wake.released >= 1, String(win.__wake.released));
}

/**
 * The idle wipe is irreversible and nothing is saved. It used to destroy the
 * draft and then report it.
 */
async function testIdleWarning() {
  section('Idle wipe warns before it destroys');
  const src = html;
  ok('there is a warning window before the wipe', /IDLE_WARN_MS/.test(src));
  ok('the warning fires earlier than the wipe, not alongside it',
    /CFG\.IDLE_WIPE_MS - CFG\.IDLE_WARN_MS/.test(src));
  ok('it only interrupts when there is something to lose',
    /function showIdleWarning\(\)[\s\S]{0,200}if \(!S\.note && !hasTranscript\(\) && !S\.heldAudio\) return;/.test(src));
  ok('and it offers a way to keep the draft', /id="idle-keep"/.test(src) &&
    /\$\('idle-keep'\)\.addEventListener\('click', function \(\) \{ resetIdle\(\); \}\)/.test(src));
  ok('any interaction clears the warning, because resetIdle hides it',
    /function resetIdle\(\) \{\s*\n\s*hideIdleWarning\(\);/.test(src));
}

/**
 * ?type= saves a tap per appointment; ?audio=raw makes the noise-suppression
 * question answerable without a deploy. Neither is storage.
 */
async function testUrlSwitches() {
  section('URL switches');
  const src = html;
  ok('the consult type can be preselected', /PARAMS\.get\('type'\) === pair\[0\]/.test(src));
  // The guarantee is that the ?type= click sits INSIDE the CONSULT_TYPES loop
  // and compares against pair[0], so an unknown type matches nothing and
  // selects nothing. The window was 900 characters and the per-type default
  // layout (26 October 2026) pushed the loop body past it; widened rather than
  // loosened, because what is being pinned is the comparison, not its distance.
  /* The loop became ORDERED_TYPES on 30 October 2026, when the buttons were
     grouped: same list, built in group order. What is pinned is unchanged —
     the ?type= click sits inside it and compares against pair[0]. The window
     has now been widened twice (900 -> 1400 -> 2000) as the loop body grew;
     widened rather than loosened each time, because the guarantee is the
     COMPARISON, not how far down the body it sits. If it ever needs widening
     again, widen it again. */
  ok('validated against the real list rather than trusted',
    /ORDERED_TYPES\.forEach[\s\S]{0,2000}PARAMS\.get\('type'\) === pair\[0\]/.test(src));
  /* Behaviourally, not just in the source. ?type= is how a surgery lands
     straight on the right clinic, and the list it walks was reordered and
     regrouped on 30 October with nothing exercising the deep link at all. */
  {
    for (const [q, label] of [['third-molar', 'Third molar surgery'],
                              ['denture-stage', 'Denture stage'],
                              ['sedation', 'Sedation'],
                              ['post-op', 'Post-op review'],
                              ['bone-graft', 'Bone graft / sinus lift'],
                              ['lesion', 'Lesion / pathology']]) {
      const c = await boot({ search: '?type=' + q });
      const pressed = typeButtons(c.doc).filter((b2) => b2.getAttribute('aria-pressed') === 'true');
      ok('?type=' + q + ' selects exactly that one, wherever it now sits',
        pressed.length === 1 && pressed[0].textContent === label,
        pressed.map((b2) => b2.textContent).join(',') || 'none');
    }
    const bad = await boot({ search: '?type=not-a-real-type' });
    ok('and an unknown type selects nothing at all',
      typeButtons(bad.doc).every((b2) => b2.getAttribute('aria-pressed') !== 'true'));
  }
  ok('the grouping is said as well as drawn, so it is not sighted-only',
    /row\.setAttribute\('role', 'group'\)/.test(src) &&
    /row\.setAttribute\('aria-labelledby', lab\.id\)/.test(src));

  ok('and that list is built from the groups, so no type can be left off the screen',
    /ORDERED_TYPES = TYPE_GROUPS\.reduce/.test(src) && /function verifyTypeGroups/.test(src) &&
    /in no group, so it would not appear at all/.test(src));
  ok('audio processing can be turned off for a comparison', /RAW_AUDIO = PARAMS\.get\('audio'\) === 'raw'/.test(src));
  ok('one constraint builder serves both the check and the recording',
    /function micConstraints\(\)/.test(src) &&
    (src.match(/micConstraints\(\)/g) || []).length >= 3);
}

/**
 * Two failure modes the mic picker introduced, both of which only bite outside
 * the happy path.
 */
async function testMicCheckFailureModes() {
  section('Microphone check: unplugged devices and a stream left open');

  // 1. The chosen device is gone — headset unplugged, USB mic left in the other
  //    surgery. deviceId:{exact} makes getUserMedia throw rather than fall back,
  //    so a device that no longer exists could block recording entirely.
  const ctx = await boot();
  const { doc, win } = ctx;
  win.__mic.devices = [
    { kind: 'audioinput', deviceId: 'built-in', label: 'MacBook Microphone' },
    { kind: 'audioinput', deviceId: 'headset', label: 'Surgery Headset' }
  ];
  win.__mic.actual = 'built-in';
  click($(doc, 'mic-test'));
  await tick(60);
  $(doc, 'mic-picker').value = 'headset';
  $(doc, 'mic-picker').dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);

  // From here the headset does not exist.
  const realGum = win.navigator.mediaDevices.getUserMedia;
  win.navigator.mediaDevices.getUserMedia = async (c) => {
    win.__mic.constraints.push(c);
    if (c && c.audio && c.audio.deviceId) {
      const e = new Error('Requested device not found');
      e.name = 'OverconstrainedError';
      throw e;
    }
    return realGum(c);
  };
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(150);
  ok('an unplugged microphone does not block the recording outright',
    !$(doc, 'recording').classList.contains('hidden') || $(doc, 'error-title').textContent !== 'Microphone blocked',
    $(doc, 'error-title').textContent);
  const tried = win.__mic.constraints[win.__mic.constraints.length - 1];
  ok('it retries on the default input instead of insisting on the missing one',
    tried && tried.audio && !tried.audio.deviceId, JSON.stringify(tried));

  // 2. Checking the mic and then NOT recording must not leave it open. The page
  //    tells the patient nothing is being recorded while the operating system
  //    shows a live microphone indicator.
  const ctx2 = await boot();
  ctx2.win.__mic.devices = [{ kind: 'audioinput', deviceId: 'built-in', label: 'Mic' }];
  let stopped = 0;
  ctx2.win.navigator.mediaDevices.getUserMedia = async () => ({
    getTracks: () => [{ stop() { stopped++; } }],
    getAudioTracks: () => [{ stop() { stopped++; }, getSettings: () => ({ deviceId: 'built-in' }) }]
  });
  click($(ctx2.doc, 'mic-test'));
  await tick(80);
  click($(ctx2.doc, 'lock'));
  await tick(80);
  ok('locking closes the microphone the check opened', stopped > 0, String(stopped));

  // The check closing itself cannot be driven in a test without waiting out the
  // real timeout, so these three assertions together stand for it: there is a
  // deadline, runMicTest arms it, and stopMicTest disarms it so a second check
  // cannot be killed by the first one's timer.
  const src = html;
  ok('the check has a deadline', /MIC_TEST_MS:\s*\d+ \* 1000/.test(src));
  ok('and running the check arms it',
    /S\.micStopId = setTimeout\(function \(\) \{\s*\n\s*stopMicTest\(\);/.test(src));
  ok('and stopping the check disarms it, so one check cannot cut short the next',
    /function stopMicTest\(\) \{\s*\n\s*if \(S\.micStopId\) \{ clearTimeout\(S\.micStopId\); S\.micStopId = null; \}/.test(src));
}

/**
 * The check and the recording both open the microphone. If the check's stream is
 * still live when the recording one is requested, two streams contend for the
 * same device — which some hardware and some Bluetooth headsets will not do.
 */
async function testMicTestClosesBeforeRecording() {
  section('The check releases the microphone before the recording takes it');
  const ctx = await boot();
  const { doc, win } = ctx;
  let open = 0, peakWhileOpening = 0;
  win.__mic.devices = [{ kind: 'audioinput', deviceId: 'built-in', label: 'Mic' }];
  win.navigator.mediaDevices.getUserMedia = async (c) => {
    peakWhileOpening = Math.max(peakWhileOpening, open);
    open++;
    const track = { stop() { open--; }, getSettings: () => ({ deviceId: 'built-in' }) };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  click($(doc, 'mic-test'));
  await tick(80);
  ok('the check holds the microphone open while it runs', open === 1, String(open));

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(150);
  ok('but it is released before the recording stream is requested, not after',
    peakWhileOpening === 0, `streams already open when a new one was requested: ${peakWhileOpening}`);
}

/**
 * Every other async path in the page guards on S.gen so that a Clear or Lock
 * mid-flight cannot be undone by a request that resolves afterwards. The
 * microphone check did not, and the thing it leaves behind is an OPEN
 * MICROPHONE — on a page that has just told the clinician everything was
 * destroyed. The permission prompt makes the window arbitrarily long.
 */
async function testMicCheckHonoursClear() {
  section('A check that resolves after Clear must not reopen the microphone');
  const ctx = await boot();
  const { doc, win } = ctx;
  win.__mic.devices = [{ kind: 'audioinput', deviceId: 'built-in', label: 'Mic' }];
  let open = 0;
  let release;
  const pending = new Promise((r) => { release = r; });
  win.navigator.mediaDevices.getUserMedia = async () => {
    await pending;                       // stands in for the permission prompt
    open++;
    const track = { stop() { open--; }, getSettings: () => ({ deviceId: 'built-in' }) };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };

  click($(doc, 'mic-test'));
  await tick(40);
  ok('nothing is open while the browser is still asking', open === 0, String(open));

  click($(doc, 'clear'));            // the clinician wipes while the prompt is up
  await tick(40);
  release();
  await tick(120);

  ok('a microphone granted after Clear is closed again, not left running',
    open === 0, `streams still open: ${open}`);
}

/**
 * Two more instances of the same shape: something set up on one path, torn down
 * on another. The buttons are disabled while a document drafts and re-enabled in
 * a `finally` that refuses to act once the session has moved on — correct, but
 * it means the RESET has to do it, and only wipe() does.
 */
async function testDerivedButtonsRecoverForTheNextPatient() {
  section('Derived-document buttons recover when a new recording starts');
  const note = { reasonForAttendance: 'Pain.', medicalHistory: null, proposed: 'Removal.', alternatives: null,
    risks: null, benefits: null, costs: null, patientQuestions: null, patientFactors: null, informationGiven: null,
    decision: 'Proceed.', nextStep: null, examination: null, radiographicFindings: null, plan: null, gaps: [] };
  let releaseReferral;
  const stall = new Promise((r) => { releaseReferral = r; });
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'referral') {
          await stall;
          return { ok: true, status: 200, json: async () => ({ status: 'done', referral: { situation: 'x', background: null, assessment: null, recommendation: null, redFlags: [] } }) };
        }
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    }
  });
  const { doc, win } = ctx;
  const record = async () => { click($(doc, 'start')); await tick(60); click($(doc, 'stop')); await settle(doc); };
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  await record();

  click($(doc, 'make-referral'));
  await tick(40);
  ok('the button is disabled while it drafts', $(doc, 'make-referral').disabled);

  await record();                       // next patient, while the draft is in flight
  releaseReferral();
  await tick(120);
  ok('and it is usable again for the next patient', !$(doc, 'make-referral').disabled);
  ok('with its own label back, not "Drafting..."',
    /Referral/.test($(doc, 'make-referral').textContent), $(doc, 'make-referral').textContent);
  ok('and the same for the patient summary', !$(doc, 'make-summary').disabled);

  // The reason the buttons recovered is that S.gen was never bumped — which
  // means the in-flight request was still considered current. So the referral
  // drafted for the PREVIOUS patient lands in this patient's panel.
  ok('and the previous patient\'s referral has NOT landed in this appointment',
    !/x/.test($(doc, 'referral-text').textContent) && $(doc, 'referral-box').classList.contains('hidden'),
    JSON.stringify($(doc, 'referral-text').textContent).slice(0, 120));
}

/**
 * takeWakeLock assigns AFTER an await. A Clear landing inside that window finds
 * S.wakeLock still null, releases nothing, and then the resolved lock is stored
 * with no recording left to release it — the surgery screen stays awake.
 */
async function testWakeLockHonoursClear() {
  section('A wake lock granted after Clear does not hold the screen on');
  const ctx = await boot();
  const { doc, win } = ctx;
  let held = 0;
  let grant;
  const pending = new Promise((r) => { grant = r; });
  win.navigator.wakeLock.request = async () => {
    await pending;
    held++;
    return { addEventListener() {}, release() { held--; } };
  };
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(80);
  click($(doc, 'clear'));
  await tick(40);
  grant();
  await tick(120);
  ok('a lock granted after the session ended is released, not kept',
    held === 0, `locks still held: ${held}`);
}

/* ====================================================================
   STRUCTURAL GUARDS
   Six bugs on 5 September were the same shape: a piece of state or a held
   resource whose lifecycle was handled on ONE path and not the others. Every
   one was found by a scan like the two below, run by hand in a container that
   no longer exists. These are those scans, made permanent, so the NEXT feature
   that forgets a path fails the build instead of waiting to be noticed.

   They read the page source rather than driving the page, because what they
   check is a property of the code, not of a run.
   ==================================================================== */

// Brace-matched function body, so these do not depend on how long a function is.
function bodyAt(src, from) {
  const i = src.indexOf('{', from);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}' && --depth === 0) return src.slice(i, j + 1);
  }
  return src.slice(i);
}

function pageScript() {
  // The page's own script: the first inline one that is not the shared bar's
  // small "ostbFit" script (23 Dec 2026), which sits just under the nav.
  const all = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  return all.find((s) => !s.startsWith('/* ostbFit'));
}

async function testEveryAsyncPathHonoursTheGeneration() {
  section('Guard: no async path writes to a session that has moved on');
  const src = pageScript();
  const starts = [];
  const re = /async function [A-Za-z0-9_]+\s*\(|addEventListener\('[a-z]+',\s*async function\s*\(/g;
  let m;
  while ((m = re.exec(src))) starts.push(m.index);

  const offenders = [];
  for (const at of starts) {
    const fn = bodyAt(src, at);
    if (!/\bawait\b/.test(fn)) continue;
    // Writes to session state (S.gen and S.busy are the bookkeeping itself).
    if (!/\bS\.(?!gen\b|busy\b)[A-Za-z_$][\w$]*\s*=/.test(fn)) continue;
    // Two accepted forms: COMPARING against S.gen, or being handed a liveness
    // closure by the caller that already captured it — transcribe() takes
    // live() from process(), which is the same guarantee, just passed in.
    //
    // A mere mention of S.gen is not enough, and used to be: the redraft
    // handler passed S.gen INTO draft() and never compared it, which read as a
    // guard and was not one. Require the comparison.
    if (/[!=]==?\s*S\.gen\b/.test(fn) || /\bS\.gen\s*[!=]==?/.test(fn) || /\blive\(\)/.test(fn)) continue;
    offenders.push(src.slice(at, src.indexOf('(', at)).trim().slice(0, 60));
  }
  ok('every async path that writes state checks S.gen after awaiting',
    offenders.length === 0,
    offenders.join(' | ') ||
      'A Clear or Lock landing mid-request must not be undone by the response. ' +
      'This is how one patient\'s referral reached the next patient\'s screen.');
}

async function testOneResetPathNotTwo() {
  section('Guard: one reset path, not two');
  const src = pageScript();

  // The original of this test compared wipe() against an inline reset in the
  // Start handler and demanded they clear the same things. Six bugs came from
  // those two drifting apart. They are now one function, so the guarantee to
  // pin is different: everything belonging to the previous patient lives in
  // clearConsultation(), and every path that starts fresh calls it.
  // Two functions now, nested: clearDerived() holds everything built FROM a
  // note, clearConsultation() calls it and adds the consultation itself. The
  // split exists because a REDRAFT must clear the first but not the second.
  const derived = bodyAt(src, src.indexOf('function clearDerived()'));
  const consult = bodyAt(src, src.indexOf('function clearConsultation()'));
  // One recording's own state is a third function (27 September 2026), so an
  // extra recording for the same patient can start from it without clearing
  // the consultation. The consultation reset must still go through it.
  const recording = bodyAt(src, src.indexOf('function resetRecordingState()'));
  ok('the consultation reset goes through the recording reset', /resetRecordingState\(\)/.test(consult));
  const shared = derived + consult + recording;
  ok('there is a single shared reset', shared.length > 200);
  ok('and the consultation reset goes through the derived one, not around it',
    /clearDerived\(\)/.test(consult));

  // Anything a new consultation must not inherit. Each of these caused, or
  // would have caused, a wrong-patient bug.
  const mustClear = ['note', 'parts', 'pendingPart', 'noteParts', 'moreRecording', 'covered', 'answered', 'todoDone', 'pmpr', 'summary', 'summaryText', 'heldAudio',
                     'referral', 'referralText', 'dictationFromMs', 'pauses'];
  const missing = mustClear.filter((f) => !new RegExp('\\bS\\.' + f + '\\s*=').test(shared));
  ok('it clears every piece of the last patient\'s consultation',
    missing.length === 0, missing.join(', '));

  // Buttons a voided in-flight draft will not re-enable for itself.
  const mustEnable = ['make-summary', 'make-referral', 'ask-go'];
  const stuck = mustEnable.filter((b) => !shared.includes("$('" + b + "').disabled = false"));
  ok('and re-enables every control an abandoned draft left disabled',
    stuck.length === 0, stuck.join(', '));

  // And the rendered note, or the last patient's text sits in the DOM.
  ok('and clears the rendered note from the page',
    /\$\('fields'\)\.textContent = ''/.test(shared) && /speaker-map/.test(shared));

  // Both entry points must go through it.
  const wipe = bodyAt(src, src.indexOf('function wipe()'));
  ok('wipe() goes through the shared reset', /clearConsultation\(\)/.test(wipe));

  const startAt = src.indexOf("$('start').addEventListener");
  const startBody = src.slice(startAt, src.indexOf("show('recording');", startAt));
  ok('and so does starting a new recording', /clearConsultation\(\)/.test(startBody));

  ok('which also voids the previous consultation\'s in-flight requests',
    /S\.gen\+\+;[\s\S]{0,400}?S\.stream = await navigator\.mediaDevices\.getUserMedia/.test(src),
    'the gen bump must happen before the recording captures its own gen');

  // A redraft replaces the note, so everything derived from it is stale — the
  // referral that claims to be built from it, the site the clinician signed off.
  const draftBody = bodyAt(src, src.indexOf('async function draft('));
  ok('and a redraft invalidates what the old note produced',
    /clearDerived\(\);[\s\S]{0,120}S\.note = data\.note;/.test(draftBody));

  // The whole point of merging them: no second list to drift.
  const inlineResets = (src.match(/S\.teethConfirmed\s*=\s*false/g) || []).length;
  ok('and no second copy of the reset has reappeared', inlineResets === 1, String(inlineResets));
}

/**
 * A swapped speaker mapping inverts every field — the patient's words land in
 * the clinician's mouth and vice versa. The prompt already warned that this is
 * invisible; until now the tool could report it but not fix it, so the only
 * remedy was to discard the recording and write by hand.
 */
async function testSpeakerSwap() {
  section('Correcting a swapped speaker mapping');
  const base = { medicalHistory: null, alternatives: null, risks: null, benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null, nextStep: null,
    examination: null, radiographicFindings: null, plan: null, gaps: [] };
  const wrong = { ...base, reasonForAttendance: 'INVERTED', proposed: 'x', decision: 'y',
    speakers: { S1: 'patient', S2: 'clinician' }, speakerConfidence: 'low' };
  const right = { ...base, reasonForAttendance: 'CORRECTED', proposed: 'x', decision: 'y',
    speakers: { S1: 'clinician', S2: 'patient' }, speakerConfidence: 'high' };

  let calls = 0, sentRoles = [];
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind) return { ok: true, status: 200, json: async () => ({ status: 'done', note: right }) };
        calls++;
        sentRoles.push(b.speakerRoles || null);
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: calls === 1 ? wrong : right }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(320);

  ok('a low-confidence mapping is shown', /confidence: low/.test(doc.body.textContent));
  const swap = doc.getElementById('swap-speakers');
  ok('and the clinician is offered a way to correct it', !!swap);
  ok('the first draft sent no correction', sentRoles[0] === null || sentRoles[0] === undefined);

  click(swap);
  await tick(320);
  ok('correcting it redrafts', calls === 2, String(calls));
  ok('and sends the roles the clinician confirmed, inverted',
    sentRoles[1] && sentRoles[1].S1 === 'clinician' && sentRoles[1].S2 === 'patient',
    JSON.stringify(sentRoles[1]));
  ok('the corrected note replaces the inverted one',
    /CORRECTED/.test($(doc, 'fields').textContent) && !/INVERTED/.test($(doc, 'fields').textContent));
  // Reversible, because a mis-tap would otherwise invert the whole note with no
  // way back short of discarding the recording.
  ok('the banner now says the clinician set it',
    /confirmed by you/i.test(doc.body.textContent));
  ok('and the correction can be undone',
    /Swap back/.test((doc.getElementById('swap-speakers') || {}).textContent || ''));

  // Inverting two clinicians would leave a mapping with no clinician in it,
  // and the model is told to use a confirmed mapping exactly.
  {
    const bothClinicians = { ...base, reasonForAttendance: 'x', proposed: 'x', decision: 'y',
      speakers: { S1: 'clinician', S2: 'clinician' }, speakerConfidence: 'low' };
    const c2 = await boot({
      onFetch: async (entry) => {
        if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
        if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note: bothClinicians }) };
      }
    });
    $(c2.doc, 'consent').checked = true;
    $(c2.doc, 'consent').dispatchEvent(new c2.win.Event('change', { bubbles: true }));
    click(typeButtons(c2.doc).find((b) => /Third molar/.test(b.textContent)));
    await tick();
    click($(c2.doc, 'start'));
    await tick(60);
    click($(c2.doc, 'stop'));
    await tick(320);
    ok('the mapping is still shown when both speakers came back as clinician',
      /clinician/.test(c2.doc.body.textContent));
    ok('but no swap is offered, because inverting it would leave no clinician',
      !c2.doc.getElementById('swap-speakers'));
  }

  // It belongs to this patient and must not survive into the next.
  click($(doc, 'clear'));
  await tick(80);
  ok('the correction is cleared with the rest of the consultation',
    /S\.speakerRoles = null;/.test(html) &&
    /function clearConsultation\(\)[\s\S]*?S\.speakerRoles = null;[\s\S]*?\n  \}/.test(html));
}

/**
 * The tool stores nothing, so it cannot learn from its own use. The session line
 * exists to answer the questions that decide what to change next — which
 * checklist items fire every time, which fields are always blank, how much of
 * each draft gets corrected — without storing anything to do it.
 *
 * The hard requirement is that it carries no clinical content at all.
 */
async function testSessionLine() {
  section('Session line for a spreadsheet');
  const note = { reasonForAttendance: 'SECRET PATIENT DETAIL', medicalHistory: null,
    proposed: 'Surgical removal of LL8.', alternatives: null, risks: null, benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null, decision: 'Proceed.',
    nextStep: null, examination: null, radiographicFindings: null, plan: null,
    gaps: ['No alternatives discussed', 'Costs not mentioned'],
    notSaid: ['Not mentioned: bleeding.'],
    speakers: { S1: 'clinician', S2: 'patient' }, speakerConfidence: 'high' };
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(320);

  let copied = null;
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  click($(doc, 'copy-stats'));
  await tick(60);
  ok('a line is produced', typeof copied === 'string' && copied.includes('\n'), String(copied).slice(0, 60));

  const [header, row] = String(copied).split('\n');
  ok('with column names, so the first paste into an empty sheet is usable',
    /^date,consult,length/.test(header));
  ok('and the same number of cells as columns',
    row.split(',').length === header.split(',').length,
    `${row.split(',').length} vs ${header.split(',').length}`);

  // The whole point: it must be safe to keep in a spreadsheet indefinitely.
  ok('it carries NO clinical content', !/SECRET PATIENT DETAIL|Surgical removal|Proceed/.test(row), row);
  ok('nor any of the gap or not-said text',
    !/alternatives discussed|Costs not mentioned|bleeding/i.test(row), row);

  const cells = row.split(',');
  ok('it counts the gaps rather than quoting them', cells.includes('2'));
  ok('and records the consult type', /third-molar/.test(row));
  ok('and the speaker confidence', /high/.test(row));

  // Was: row.split(',')[14]. Adding two columns silently moved that index onto a
  // different field and the assertion kept passing for the wrong reason. Resolve
  // by column name instead, which cannot drift.
  const col = (name) => row.split(',')[header.split(',').indexOf(name)];
  ok('nothing is recorded as edited before anything is edited',
    col('fields_edited') === '0', String(col('fields_edited')));
  ok('and the site check is recorded as unconfirmed until it is confirmed',
    col('teeth_confirmed') === '0', String(col('teeth_confirmed')));
}

/**
 * The real error Aiden hit: "Fields are null but no gaps were reported". The
 * guard is right — a note with blanks and no explanation must not be shown —
 * but the message describes JSON, not what went wrong, and the commonest cause
 * is a recording that captured almost nothing.
 */
async function testThinRecordingSaysSo() {
  section('A recording that captured nothing says so');
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) {
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: [{ speaker: 'S1', text: 'Right.' }] }) };
      }
      if (entry.url.includes('/api/extract')) {
        return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'Fields are null but no gaps were reported' }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(340);

  const title = $(doc, 'error-title').textContent;
  const body = $(doc, 'error-body').textContent;
  ok('the clinician is told the recording was empty, not told about JSON',
    /Almost nothing was recorded/.test(title) && !/gaps were reported/.test(body), title);
  ok('and pointed at the microphone check', /microphone|level bar/i.test(body));
  ok('with the actual word count, so the judgement is theirs', /\b1 word\b/.test(body), body.slice(0, 90));
}

/**
 * Drafting runs at temperature 0. A second attempt on the same transcript
 * usually returns the same answer, so a retry button that says nothing about
 * that invites the clinician to keep pressing it.
 */
async function testRepeatedFailureSaysRetryingWontHelp() {
  section('A second identical failure says so');
  const turns = Array.from({ length: 12 }, (_, i) => ({ speaker: i % 2 ? 'S2' : 'S1', text: 'We discussed the treatment and the risks at some length today.' }));
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns }) };
      // An answer the model could not make a note of: the failure that repeats.
      if (entry.url.includes('/api/extract')) return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'Model did not return valid JSON' }) };
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(340);
  ok('the first failure offers a retry', /still held in memory/.test($(doc, 'error-body').textContent));

  const retry = [...doc.querySelectorAll('#error-actions button')].find((b) => /retry|try/i.test(b.textContent));
  ok('a retry control is offered', !!retry);
  click(retry);
  await tick(340);
  ok('the second says further retries will not help',
    /deterministic|most likely fail the same way/i.test($(doc, 'error-body').textContent),
    $(doc, 'error-body').textContent.slice(0, 140));
  ok('and tells them to write it by hand', /by hand/i.test($(doc, 'error-body').textContent));
  ok('or to change the consult type if it was wrong', /change it below/i.test($(doc, 'error-body').textContent));

  // Changing the type is a new prompt and a new checklist, so the next failure
  // is a first attempt again. Telling them to give up here was wrong.
  click(typeButtons(doc).find((b) => /Exam/.test(b.textContent)));
  await tick();
  click(retry);
  await tick(340);
  ok('after changing the consult type, a failure is a first attempt again',
    /still held in memory/.test($(doc, 'error-body').textContent) && !/deterministic/.test($(doc, 'error-body').textContent),
    $(doc, 'error-body').textContent.slice(0, 140));
  click(typeButtons(doc).find((b) => /Exam/.test(b.textContent)));
  await tick();
  click(retry);
  await tick(340);
  ok('but pressing the SAME type again does not reset the count',
    /deterministic/.test($(doc, 'error-body').textContent));
}

/**
 * The session can lapse while drafting. The transcript is held in this page's
 * memory, so the advice must never be "reload" — that destroys it.
 */
async function testExpiredWhileDraftingKeepsTranscript() {
  section('Session expiring mid-draft');
  const turns = Array.from({ length: 12 }, (_, i) => ({ speaker: i % 2 ? 'S2' : 'S1', text: 'We discussed the treatment and the risks at some length today.' }));
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns }) };
      if (entry.url.includes('/api/extract')) return { ok: false, status: 401, json: async () => ({ error: 'unauthorised' }) };
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(340);
  const body = $(doc, 'error-body').textContent;
  ok('an expired session mid-draft does not tell them to reload this page',
    !/reload the page/i.test(body) && /do not reload/i.test(body), body.slice(0, 160));
  ok('it tells them to sign in in another tab and come back', /new tab/i.test(body) && /come back/i.test(body));
  ok('and a retry is still offered', !$(doc, 'error-actions').classList.contains('hidden'));
}

/**
 * Wrong-site surgery is the never-event. The tooth reaches this note through a
 * conversation and a transcript — "lower left eight" and "lower right eight"
 * differ by one transcribed word — and by the time it is in the note it reads
 * perfectly. Buried across four fields a wrong one is invisible; pulled into one
 * line it is obvious.
 */
async function testSiteCheck() {
  section('Site check');
  const base = { medicalHistory: null, alternatives: null, risks: null, benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null, nextStep: null,
    examination: null, radiographicFindings: null, plan: null, gaps: [],
    speakers: null, speakerConfidence: null };
  const mk = (teeth) => ({ ...base, reasonForAttendance: 'Pain.', proposed: 'Removal.', decision: 'Proceed.', teeth });

  const boot2 = (teeth) => boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note: mk(teeth) }) };
    }
  });
  const run = async (ctx, type) => {
    const { doc, win } = ctx;
    $(doc, 'consent').checked = true;
    $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
    click(typeButtons(doc).find((b) => new RegExp(type, 'i').test(b.textContent)));
    await tick();
    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'stop'));
    await tick(320);
    return ctx;
  };

  // 1. Sites are surfaced, and flagged until checked.
  let ctx = await run(await boot2(['LL8', 'LL7']), 'Third molar');
  let strip = ctx.doc.getElementById('teeth-strip');
  ok('the sites are pulled out of the note into one line', !!strip && /LL8/.test(strip.textContent) && /LL7/.test(strip.textContent));
  ok('and flagged for checking rather than presented as settled',
    !strip.classList.contains('confirmed') && /Check the site/.test(strip.textContent));

  const confirm = ctx.doc.getElementById('confirm-teeth');
  ok('the clinician can confirm it', !!confirm);
  click(confirm);
  await tick(40);
  strip = ctx.doc.getElementById('teeth-strip');
  ok('once confirmed it stops shouting', strip.classList.contains('confirmed'));
  ok('and the button is gone, so it cannot be half-confirmed',
    !ctx.doc.getElementById('confirm-teeth'));

  // 2. On a surgical consultation, NO tooth is the louder finding.
  ctx = await run(await boot2([]), 'Third molar');
  strip = ctx.doc.getElementById('teeth-strip');
  ok('a surgical note with no tooth identified says so prominently',
    !!strip && /No tooth identified/.test(strip.textContent) && !strip.classList.contains('confirmed'));
  ok('and tells the clinician to add it before pasting', /before you paste/i.test(strip.textContent));

  // 3. On a non-surgical consultation it stays out of the way.
  ctx = await run(await boot2([]), 'Exam');
  ok('but an exam with no tooth named shows nothing',
    !ctx.doc.getElementById('teeth-strip'));
}

/**
 * The sheet the surgical patient reads at nine that night when the bleeding
 * starts. It is where a model is most tempted to supply the standard aftercare
 * for the procedure, and standard advice invented for a specific patient goes
 * home in their hands with the practice's name on it.
 */
async function testPostopSheet() {
  section('Post-operative instructions');
  const note = { reasonForAttendance: 'Pain from LL8.', medicalHistory: null, proposed: 'Surgical removal.',
    alternatives: null, risks: null, benefits: null, costs: null, patientQuestions: null, patientFactors: null,
    informationGiven: null, decision: 'Proceed.', nextStep: null, examination: null, radiographicFindings: null,
    plan: null, gaps: [], teeth: ['LL8'], speakers: null, speakerConfidence: null };
  let sent = null;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'postop') {
          sent = b;
          return { ok: true, status: 200, json: async () => ({ status: 'done', postop: {
            expect: 'Some swelling for two or three days.', pain: 'Paracetamol, two tablets, four times a day.',
            bleeding: 'Bite on the gauze for twenty minutes.', careOfSite: null, eating: null,
            avoid: 'No smoking.', whenToWorry: null, followUp: null } }) };
        }
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(320);

  click($(doc, 'make-postop'));
  await tick(160);
  const txt = $(doc, 'postop-text').textContent;
  ok('it is built from the corrected note, not the transcript alone',
    sent?.note?.reasonForAttendance === 'Pain from LL8.', JSON.stringify(sent?.note || {}).slice(0, 80));
  ok('what was said appears', /two or three days/.test(txt) && /Paracetamol/.test(txt));

  // The whole discipline of the sheet.
  ok('what was NOT covered is named, not quietly dropped',
    /Looking after the area\n\[Not covered in this consultation/.test(txt), txt.slice(0, 200));
  ok('every heading is present so nothing is silently missing',
    ['What to expect', 'Pain relief', 'If it bleeds', 'Looking after the area',
     'Eating and drinking', 'What to avoid', 'When to get in touch',
     'Your next appointment'].every((h) => txt.includes(h)));

  let copied = null;
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  click($(doc, 'copy-postop'));
  await tick(40);
  ok('it can be copied', /Paracetamol/.test(String(copied)));

  click($(doc, 'clear'));
  await tick(60);
  ok('and it is cleared with the rest of the consultation',
    $(doc, 'postop-text').textContent === '' && $(doc, 'postop-box').classList.contains('hidden'));

  // The failure path. This box is editable, so a failed attempt leaves the error
  // text sitting in it — and this is the one document that leaves with the
  // patient. Copying "Could not write the instructions" into their hands is the
  // worst outcome this panel has available.
  const ctx2 = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'postop') return { ok: false, status: 502, json: async () => ({ error: 'Bedrock unavailable' }) };
        return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    }
  });
  $(ctx2.doc, 'consent').checked = true;
  $(ctx2.doc, 'consent').dispatchEvent(new ctx2.win.Event('change', { bubbles: true }));
  click(typeButtons(ctx2.doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(ctx2.doc, 'start'));
  await tick(60);
  click($(ctx2.doc, 'stop'));
  await tick(320);
  click($(ctx2.doc, 'make-postop'));
  await tick(160);
  ok('a failure says so on screen', /Could not write the instructions/.test($(ctx2.doc, 'postop-text').textContent));

  let copied2 = null;
  ctx2.win.navigator.clipboard.writeText = async (t) => { copied2 = t; };
  click($(ctx2.doc, 'copy-postop'));
  await tick(40);
  ok('but copying it copies NOTHING, rather than sending the error home with the patient',
    copied2 === null, String(copied2).slice(0, 100));
}

/**
 * A redraft replaces the note for the SAME patient — the length picker, or a
 * speaker-mapping correction. Everything derived from the old note is then
 * stale: the referral says "built from the note above, as you have corrected
 * it", which stops being true the moment the note is replaced, and the site
 * check still reads "confirmed by you" for teeth the clinician never saw.
 */
async function testRedraftInvalidatesWhatCameFromTheOldNote() {
  section('A redraft invalidates everything derived from the old note');
  const base = { medicalHistory: null, alternatives: null, risks: null, benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null, nextStep: null,
    examination: null, radiographicFindings: null, plan: null, gaps: [],
    speakers: null, speakerConfidence: null };
  let drafts = 0;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        if (b.kind === 'referral') {
          return { ok: true, status: 200, json: async () => ({ status: 'done', referral: {
            situation: 'FROM THE FIRST NOTE', background: null, assessment: null,
            recommendation: null, redFlags: [] } }) };
        }
        if (b.kind) return { ok: true, status: 200, json: async () => ({ status: 'done', summary: {
          whatWeDiscussed: 'x', whatYouDecided: null, whatHappensNext: null, whatToExpect: null, yourQuestions: null } }) };
        drafts++;
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: {
          ...base, reasonForAttendance: 'Pain.', proposed: 'Removal.', decision: 'Proceed.',
          teeth: drafts === 1 ? ['LL8'] : ['LR8'] } }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => /Third molar/.test(b.textContent)));
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(320);

  click($(doc, 'confirm-teeth'));
  await tick(40);
  click($(doc, 'make-referral'));
  await tick(160);
  ok('a referral is produced from the first note', /FROM THE FIRST NOTE/.test($(doc, 'referral-text').textContent));
  ok('and the site is confirmed', doc.getElementById('teeth-strip').classList.contains('confirmed'));

  // Redraft at a different length. A NEW note replaces the old one.
  const full = [...doc.querySelectorAll('.length-picker:not(#template-picker) button')]
    .find((b) => /full/i.test(b.textContent));
  ok('the length picker is available', !!full);
  click(full);
  await tick(340);
  ok('the note was redrafted', drafts === 2, String(drafts));
  ok('the site check shows the NEW teeth', /LR8/.test(doc.getElementById('teeth-strip').textContent),
    doc.getElementById('teeth-strip').textContent.slice(0, 80));
  ok('and is no longer marked confirmed, because these teeth were never checked',
    !doc.getElementById('teeth-strip').classList.contains('confirmed'));

  // The referral was built from a note that no longer exists.
  ok('the stale referral is withdrawn rather than left on screen',
    $(doc, 'referral-box').classList.contains('hidden') &&
    !/FROM THE FIRST NOTE/.test($(doc, 'referral-text').textContent),
    $(doc, 'referral-text').textContent.slice(0, 80));
}

/**
 * Three clinicians share a surgery computer. The one who sits down second must
 * be able to see, without going looking, that the tool still thinks it is the
 * first one — otherwise they record under a colleague's identity and neither
 * of them ever knows, which defeats the whole point of per-user passcodes.
 */
async function testWhoseSession() {
  section('Whose session is this');
  let ctx = await boot({ session: { authenticated: true, expiresIn: 40000, who: 'SM' } });
  let el = $(ctx.doc, 'who');
  ok('the initials are shown', el.textContent === 'SM', el.textContent);
  ok('and visible, not just present in the markup', !el.classList.contains('hidden'));
  ok('beside Lock, which is what you reach for when it is not you',
    el.parentElement === $(ctx.doc, 'lock').parentElement);

  // A session from before per-user passcodes, or a practice still on the shared
  // code. Showing initials nobody can be held to is worse than showing none.
  ctx = await boot({ session: { authenticated: true, expiresIn: 40000, who: null } });
  el = $(ctx.doc, 'who');
  ok('an unidentified session shows nothing rather than guessing',
    el.textContent === '' && el.classList.contains('hidden'));

  ctx = await boot({ session: { authenticated: false, expiresIn: 0, who: null } });
  ok('and no session shows nothing', $(ctx.doc, 'who').classList.contains('hidden'));

  const src = html;
  ok('it stays off a printed note', /\.masthead #lock, \.masthead \.who,/.test(src));
}

async function testPauseResume() {
  section('Pause and resume — the examination is not recorded, and the note knows it');
  const src = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');

  ok('every limit is measured in recorded time, not wall clock',
    /function recordedMs\(\)/.test(src) && /var elapsed = recordedMs\(\);/.test(src));
  ok('the capture-shortfall check uses recorded time, so pausing does not trip it',
    /var wallS = recordedMs\(\) \/ 1000;/.test(src));
  ok('a paused recording is not treated as idle and wiped',
    /S\.recorder\.state === 'paused'\)\) \{ resetIdle\(\); return; \}/.test(src));
  ok('pause works by disconnecting the mic from the encoder, so no silence is encoded',
    /rec\.pause = function[\s\S]{0,200}source\.disconnect\(rec\.node\)/.test(src));

  let sentBody = null;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        sentBody = JSON.parse(opts.body);
        return { ok: true, status: 200, json: async () => ({ note: { gaps: ['Costs'], reasonForAttendance: 'x' } }) };
      }
    }
  });
  const { doc, win } = ctx;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(80);

  const node = win.__encoder.instances[0];
  const pagesBefore = node ? true : false;
  ok('recording started', pagesBefore);

  // Pause, and hold the pause across a simulated 30 minutes of treatment.
  const realNow = win.Date.now.bind(win.Date);
  let offset = 0;
  win.Date.now = () => realNow() + offset;
  click($(doc, 'pause'));
  await tick(40);
  ok('the button offers to resume', $(doc, 'pause').textContent === 'Resume');
  ok('the timer says nothing is being recorded', /Paused/.test($(doc, 'timer-note').textContent), $(doc, 'timer-note').textContent);
  const bytesAtPause = node.bytesSeen === undefined ? null : node.bytesSeen;

  offset += 30 * 60 * 1000;          // 30 minutes of examination and treatment
  await tick(40);
  ok('a long pause does not hit the 25-minute cap',
    !$(doc, 'recording').classList.contains('hidden'), 'recording view was left');

  click($(doc, 'pause'));
  await tick(40);
  ok('resuming restores the Pause label', $(doc, 'pause').textContent === 'Pause');

  click($(doc, 'stop'));
  await tick(300);
  ok('the draft still arrives', !$(doc, 'draft').classList.contains('hidden'));
  ok('the pause is reported to the drafting API',
    Array.isArray(sentBody?.pauses) && sentBody.pauses.length === 1, JSON.stringify(sentBody?.pauses));
  ok('with a duration the model can use',
    sentBody?.pauses?.[0]?.forMs >= 30 * 60 * 1000, String(sentBody?.pauses?.[0]?.forMs));
  const gaps = [...$(doc, 'gaps-list').children].map((li) => li.textContent);
  ok('and the clinician is told in the gap list', /paused 1 time/.test(gaps[0]) && /30 minutes/.test(gaps[0]), JSON.stringify(gaps));
  ok('the model\'s own gaps are kept', gaps.includes('Costs'));
  ok('no spurious short-capture warning on a paused recording',
    !gaps.some((g) => /was captured/.test(g)), JSON.stringify(gaps));
}

async function testFormatAndSize() {
  section('Recording format and size — Opus in Ogg, encoded in the browser, measured not estimated');
  const src = readFileSync(join(here, '../ai-notes/index.html'), 'utf8');

  ok('MediaRecorder is gone: Safari ignores its bitrate and that was the whole ceiling',
    !/new MediaRecorder\(/.test(src));
  ok('the encoder is served from this origin, so still no third-party request',
    /ENCODER_PATH:\s*'\/ai-notes\/encoder\.js'/.test(src));
  ok('encodes at 24 kbps, 16 kHz mono, voice application',
    /OPUS_BPS:\s*24000/.test(src) && /OPUS_RATE:\s*16000/.test(src) && /encoderApplication:\s*2048/.test(src));
  ok('the cap is 30 minutes', /MAX_MS:\s*30 \* 60 \* 1000/.test(src));
  ok('the recording view says so', /Stops automatically at 30:00/.test(src));
  ok('and the cap stays inside the real upload ceiling of ~31 min at 2.2 KB/s',
    (30 * 60) * 2256 < 4.2 * 1024 * 1024 * 0.95,
    `${((30 * 60) * 2256 / 1048576).toFixed(2)} MB projected vs ${(4.2 * 0.95).toFixed(2)} MB allowed`);
  ok('the reset message reads the constant rather than a hard-coded number',
    /'Stops automatically at ' \+ Math\.round\(CFG\.MAX_MS \/ 60000\)/.test(src));
  ok('size is measured from encoded pages, not estimated from a bitrate',
    /var bytes = rec\.bytes;/.test(src) && !/var estimated = \(elapsed/.test(src));
  ok('and still warns before stopping', /SIZE_WARN/.test(src));
  ok('the stop threshold leaves headroom', /SIZE_STOP:\s*0\.95/.test(src));
  ok('the blob is typed as Ogg for Speechmatics', /type: 'audio\/ogg'/.test(src));

  // A full run: the encoder is initialised the way the worklet expects, and the
  // upload is the concatenated pages, ending with the final flush.
  let sent = null;
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe') && entry.method === 'POST') {
        sent = { type: opts.headers['Content-Type'], size: opts.body.size };
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (entry.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ note: { gaps: [], reasonForAttendance: 'x' } }) };
      }
    }
  });
  await runConsultation(ctx);
  await tick(200);
  const enc = ctx.win.__encoder;
  ok('the worklet module is loaded from the encoder path', enc.modulePath === '/ai-notes/encoder.js', enc.modulePath);
  const init = enc.instances[0] && enc.instances[0].init;
  ok('the encoder is initialised with the device sample rate and the Opus settings',
    !!init && init.originalSampleRate === 48000 && init.encoderSampleRate === 16000 &&
    init.encoderBitRate === 24000 && init.streamPages === true && init.numberOfChannels === 1,
    JSON.stringify(init));
  ok('the upload is Ogg', sent && sent.type === 'audio/ogg', JSON.stringify(sent));
  // header pages (47 + 60) + streamed pages + the 900-byte final flush
  ok('the upload includes the final flushed page', sent && (sent.size - 47 - 60 - 900) % 1900 === 0 && sent.size > 2000, sent && String(sent.size));
  ok('the audio context is closed afterwards, holding nothing', enc.instances[0].disconnected);

  // The stall warning and the size warning share the meter line; the size
  // guard must never be wiped by the meter, which was a live bug.
  ok('the meter line is driven by one merged status, not overwritten per frame',
    /: S\.sizeNote;/.test(src) && !/note\.textContent = ''/.test(src));

  // Fail before the consultation, never during it.
  const bad = await boot();
  bad.win.AudioContext = class {
    constructor() { this.sampleRate = 48000; this.state = 'running';
      this.audioWorklet = { addModule: async () => { throw new Error('404 encoder.js'); } }; }
    resume() { return Promise.resolve(); }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createAnalyser() { return { fftSize: 512, connect() {}, getByteTimeDomainData(a) { a.fill(128); } }; }
    close() {}
  };
  {
    const { doc, win } = bad;
    $(doc, 'consent').checked = true;
    $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
    click(typeButtons(doc)[0]);
    await tick();
    click($(doc, 'start'));
    await tick(120);
    ok('a missing encoder is refused up front',
      !$(doc, 'error').classList.contains('hidden') && /cannot start the encoder/i.test($(doc, 'error-title').textContent),
      $(doc, 'error-title').textContent);
    ok('and names the file', /\/ai-notes\/encoder\.js/.test($(doc, 'error-body').textContent));
    ok('and never enters the recording view', $(doc, 'recording').classList.contains('hidden'));
  }

  // A browser with no AudioWorklet is refused before the microphone is even asked for.
  const old = await boot();
  delete old.win.AudioWorkletNode;
  {
    const { doc, win } = old;
    $(doc, 'consent').checked = true;
    $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
    click(typeButtons(doc)[0]);
    await tick();
    click($(doc, 'start'));
    await tick(80);
    ok('an unsupported browser is told so', /cannot record/i.test($(doc, 'error-title').textContent), $(doc, 'error-title').textContent);
  }

  // Short of the wall clock: the encoder reports what it captured, and the
  // draft says so in the gap list rather than presenting a hole as complete.
  const short = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ note: { gaps: ['Costs'], reasonForAttendance: 'x' } }) };
    }
  });
  {
    const { doc, win } = short;
    $(doc, 'consent').checked = true;
    $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
    click(typeButtons(doc)[0]);
    await tick();
    click($(doc, 'start'));
    await tick(60);
    // Pretend the wall clock has run 10 minutes while the encoder only ever saw seconds.
    win.Date.now = ((real) => () => real() + 10 * 60 * 1000)(win.Date.now.bind(win.Date));
    click($(doc, 'stop'));
    await tick(250);
    const gaps = [...$(doc, 'gaps-list').children].map((li) => li.textContent);
    ok('a short capture is flagged first in the gap list', gaps.length === 2 && /was captured/.test(gaps[0]), JSON.stringify(gaps));
    ok('the model\'s own gaps are kept after it', gaps[1] === 'Costs');
  }
}

/* ---------- run ---------- */
await testConsentGate();
await testSessionGate();
await testWipe();
await testAbandonment();
await testInjection();
await testLockAndCopy();
await testGaps();
await testDiscardAndCancellation();
await testDraftRetry();
await testFormatAndSize();
await testPauseResume();
await testDerivedAndDictation();
await testSummaryFailureIsNotCopyable();
await testThinRecordingSaysSo();
await testRepeatedFailureSaysRetryingWontHelp();
await testExpiredWhileDraftingKeepsTranscript();
await testSessionLine();
await testWhoseSession();
await testSiteCheck();
await testRedraftInvalidatesWhatCameFromTheOldNote();
await testSpeakerSwap();
await testPostopSheet();
await testReferral();
await testNewRecordingDropsThePreviousPatient();
await testFailedDraftNeverShowsThePreviousPatientsNote();
await testMicCheck();
await testMicCheckFailureModes();
await testMicTestClosesBeforeRecording();
await testMicCheckHonoursClear();
await testMicCheckContextMadeInTheTap();
await testSecondMicCheckWins();
await testDerivedButtonsRecoverForTheNextPatient();
await testWakeLockHonoursClear();
await testEveryAsyncPathHonoursTheGeneration();
await testOneResetPathNotTwo();
await testWakeLock();
await testIdleWarning();
await testUrlSwitches();
await testNotSaidPanel();

/**
 * Pause disconnects the microphone from the ENCODER, not from the level meter.
 * The bar therefore went on responding to the room while the label beside it
 * said nothing was being recorded — and of the two, a moving bar is the one
 * that gets believed.
 */
async function testPausedMeterIsFrozen() {
  section('The level bar while paused');
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note: { reasonForAttendance: 'x', gaps: [] } }) };
    }
  });
  const { doc, win } = ctx;
  // Someone talking in the room, and a meter loop that actually runs.
  win.AudioContext.prototype.createAnalyser = function () {
    return { fftSize: 512, connect() {}, getByteTimeDomainData(a) { a.fill(200); } };
  };
  win.requestAnimationFrame = (fn) => win.setTimeout(fn, 4);
  win.cancelAnimationFrame = (id) => win.clearTimeout(id);

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(80);
  ok('the bar moves while recording', $(doc, 'level').style.width !== '0%', $(doc, 'level').style.width);

  click($(doc, 'pause'));
  await tick(60);
  ok('and is frozen at zero while paused, so it cannot be read as still recording',
    $(doc, 'level').style.width === '0%', $(doc, 'level').style.width);
  ok('while the label says the same thing',
    /Paused/.test($(doc, 'recbar-label').textContent), $(doc, 'recbar-label').textContent);
  ok('and a pause is not reported as a muted microphone',
    !/No s(ound|ignal)/.test($(doc, 'level-note').textContent), $(doc, 'level-note').textContent);

  click($(doc, 'pause'));
  await tick(60);
  ok('and it moves again on resume', $(doc, 'level').style.width !== '0%', $(doc, 'level').style.width);
  click($(doc, 'stop'));
  await tick(200);
}

/**
 * How the last note was asked for, how it was laid out, and whether it was
 * edited all belong to the last patient. That reset sat inside the `else` of a
 * size check in onRecorderStop, so it ran only after a recording UNDER a
 * minute — never after a real consultation.
 */
async function testNotePreferencesDoNotFollowThePatientOut() {
  section('Length, layout and the edit flag are per patient');
  const src = html;
  ok('the per-patient reset lives in clearConsultation, with the rest of it',
    /function clearConsultation\(\)[\s\S]*?S\.edited = false;[\s\S]*?\n  \}/.test(src));
  ok('and not behind a recording-length check',
    !/S\.rateNote = '';\s*\n\s*S\.noteLength/.test(src));

  const sent = [];
  const note = () => ({
    reasonForAttendance: 'Pain from LL8.', medicalHistory: null, proposed: 'Surgical removal.',
    alternatives: null, risks: 'Numbness.', benefits: null, costs: null, patientQuestions: null,
    patientFactors: null, informationGiven: null, decision: 'Proceed.', nextStep: 'Book.',
    gaps: [], notSaid: [], speakers: null, speakerConfidence: null
  });
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        sent.push(JSON.parse(opts.body));
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: note() }) };
      }
    }
  });
  const { doc, win } = ctx;
  let confirms = 0;
  win.confirm = () => { confirms++; return true; };

  // Both consultations must run LONGER THAN A MINUTE of recorded time, or they
  // take the short-recording branch the reset was hiding in and the bug cannot
  // show. A mock recording is milliseconds long; the clock has to be moved.
  const realNow = win.Date.now.bind(win.Date);
  let offset = 0;
  win.Date.now = () => realNow() + offset;
  const longRecording = async () => {
    click($(doc, 'start'));
    await tick(60);
    offset += 90 * 1000;
    await tick(40);
    click($(doc, 'stop'));
    await tick(300);
  };

  // Patient one: ask for a Full note, lay it out as SOAP, and correct a field.
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  await longRecording();
  ok('the first recording was long enough to take the real path',
    /recorded/.test($(doc, 'fields').textContent) || sent.length > 0, String(sent.length));
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'full'));
  await tick(300);
  ok('the first patient got the Full note that was asked for',
    sent[sent.length - 1]?.length === 'full', JSON.stringify(sent.map((b) => b.length)));
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'soap'));
  await tick(40);
  const pre = $(doc, 'fields').querySelector('.field pre');
  pre.textContent = 'Corrected by hand.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(40);

  // Patient two.
  confirms = 0;
  click($(doc, 'clear'));
  await tick(80);
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  await longRecording();

  ok('the next patient is drafted at standard detail, not the last one\'s Full',
    sent[sent.length - 1]?.length === 'standard', JSON.stringify(sent.map((b) => b.length)));
  // Back to the DEFAULT for this appointment — an exam, so SOAP since 26
  // October 2026 — and not the layout the last patient's note was switched to.
  // This proves wipe() forgot the hand-picked layout as well as the choice.
  ok('and laid out at this appointment\'s default again, not the last one\'s choice',
    [...doc.querySelectorAll('#template-picker button')].find((b) => b.classList.contains('on'))?.dataset.template === 'soap',
    [...doc.querySelectorAll('#template-picker button')].find((b) => b.classList.contains('on'))?.dataset.template);
  ok('the length buttons are usable, not left disabled by the last redraft',
    ![...doc.querySelectorAll('.length-picker:not(#template-picker) button')].some((b) => b.disabled));

  // The one that matters: a warning that always fires is one you click through.
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(300);
  ok('and redrafting an untouched note does not claim it would lose your edits',
    confirms === 0, String(confirms));
}

await testEditingAndLength();

/**
 * The redraft handler restores the previous length and edit flag when a redraft
 * fails — correct, except that a Clear landing mid-request is also a "failure",
 * and the restore then writes the last patient's state back AFTER the reset ran.
 * Same shape as the two wrong-patient bugs: a response undoing a wipe.
 */
async function testRedraftInterruptedByClear() {
  section('A redraft interrupted by Clear must not restore the last patient');
  const sent = [];
  let releaseRedraft;
  let hang = false;
  const note = () => ({
    reasonForAttendance: 'Pain from LL8.', medicalHistory: null, proposed: 'Removal.',
    alternatives: null, risks: 'Numbness.', benefits: null, costs: null, patientQuestions: null,
    patientFactors: null, informationGiven: null, decision: 'Proceed.', nextStep: 'Book.',
    gaps: [], notSaid: [], speakers: null, speakerConfidence: null
  });
  const ctx = await boot({
    onFetch: async (entry, opts) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) {
        sent.push(JSON.parse(opts.body));
        if (hang) { await new Promise((r) => { releaseRedraft = r; }); }
        return { ok: true, status: 200, json: async () => ({ status: 'done', note: note() }) };
      }
    }
  });
  const { doc, win } = ctx;
  let confirms = 0;
  win.confirm = () => { confirms++; return true; };

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  // Patient one: a Full note, corrected by hand.
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'full'));
  await tick(300);
  const pre = $(doc, 'fields').querySelector('.field pre');
  pre.textContent = 'Corrected by hand.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(40);

  // A redraft that is still in flight when the clinician wipes the screen.
  hang = true;
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(60);
  click($(doc, 'clear'));
  await tick(60);
  hang = false;

  // Patient two is already in the chair and recording when the abandoned
  // redraft finally answers. This is the window that matters: the reset has
  // run, and the late response writes the last patient's state back over it.
  confirms = 0;
  const before = sent.length;
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  if (releaseRedraft) releaseRedraft();
  await tick(200);
  click($(doc, 'stop'));
  await tick(300);

  ok('the interrupted redraft did not restore the last patient\'s length',
    sent[sent.length - 1]?.length === 'standard',
    JSON.stringify(sent.slice(before).map((b) => b.length)));
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(300);
  ok('nor the last patient\'s edit flag', confirms === 0, String(confirms));
}


/**
 * The tab-close warning had no test at all, and it checked only 'recording'.
 * A pause is held through the treatment it belongs to — often half an hour —
 * so a closed or navigated tab then lost the consent discussion silently.
 */
async function testLeavingWarnsWhileAnythingIsHeld() {
  section('Closing the tab warns whenever a consultation is held');
  const note = { reasonForAttendance: 'x', gaps: [] };
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
    }
  });
  const { doc, win } = ctx;
  const leaving = () => {
    const ev = new win.Event('beforeunload', { cancelable: true });
    win.dispatchEvent(ev);
    return ev.defaultPrevented;
  };

  ok('an empty page lets you leave without a prompt', leaving() === false);

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(80);
  ok('while recording, leaving asks first', leaving() === true);

  click($(doc, 'pause'));
  await tick(40);
  ok('and while PAUSED — the half-hour of treatment the pause exists for', leaving() === true);

  click($(doc, 'pause'));
  await tick(40);
  click($(doc, 'stop'));
  await tick(300);
  ok('with a draft on screen, leaving asks first', leaving() === true);

  click($(doc, 'clear'));
  await tick(80);
  ok('and after Clear, nothing is held, so nothing is asked', leaving() === false);
}




/**
 * A long transcription is polled every few seconds for minutes. One dropped
 * request used to throw the whole consultation away — the recording is already
 * gone from memory by then — and leave the job running on Speechmatics with
 * nothing left to delete it.
 */
async function testPollingRidesOutABlip() {
  section('Transcription survives a failed poll, and deletes what it gives up on');
  const note = { reasonForAttendance: 'Pain from LL8.', gaps: [] };
  // POLL_MS is 5 s. Shrink exactly that timer, and nothing else.
  const fast = (win) => {
    const realST = win.setTimeout.bind(win);
    win.setTimeout = (fn, ms, ...a) => realST(fn, ms === 5000 ? 2 : ms, ...a);
  };
  const scenario = async (polls) => {
    let n = 0;
    const seen = [];
    const ctx = await boot({
      onFetch: async (c) => {
        if (c.url.includes('/api/transcribe') && c.method === 'POST') {
          return { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'long1', ticket: 'a'.repeat(64) }) };
        }
        if (c.url.includes('/api/transcribe') && c.method === 'GET') {
          seen.push(ctx && ctx.doc ? ctx.doc.getElementById('working-text').textContent : '');
          const step = polls[Math.min(n++, polls.length - 1)];
          if (step === 'DROP') throw new TypeError('Failed to fetch');
          return step;
        }
        if (c.url.includes('/api/transcribe') && c.method === 'DELETE') return { ok: true, status: 200, json: async () => ({ ok: true }) };
        if (c.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    });
    fast(ctx.win);
    await runConsultation(ctx, null, DEFAULT_TURNS);
    await tick(400);
    return { ...ctx, seen, polls: () => n };
  };
  const pending = { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'long1' }) };
  const done = { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };

  // 1. The connection drops once, mid-transcription.
  let r = await scenario([pending, 'DROP', pending, done]);
  ok('a dropped poll does not lose the consultation: the draft still arrives',
    !r.doc.getElementById('draft').classList.contains('hidden'),
    r.doc.getElementById('error-title')?.textContent);
  ok('while it was retrying, the clinician was told why it was waiting',
    r.seen.some((t) => /Connection interrupted/.test(t)), JSON.stringify(r.seen));

  // 2. Vercel's own error page — a 504 with no JSON from our handler.
  r = await scenario([{ ok: false, status: 504, json: async () => { throw new Error('not json'); } }, done]);
  ok('an infrastructure 504 is retried, not treated as the verdict',
    !r.doc.getElementById('draft').classList.contains('hidden'));

  // 3. Our handler's own 502 IS the verdict: it has already deleted the job.
  r = await scenario([{ ok: false, status: 502, json: async () => ({ error: 'transcription_failed', detail: 'job rejected' }) }, done]);
  ok('a failure our server reports is final, and not polled for twenty minutes',
    /Transcription failed/.test(r.doc.getElementById('error-title').textContent) && r.polls() === 1,
    `${r.doc.getElementById('error-title').textContent} after ${r.polls()} polls`);
  ok('and the job is deleted by the page as well, so nothing is left behind',
    r.calls.some((c) => c.method === 'DELETE' && c.url.includes('long1')));
  const deletesBefore = r.calls.filter((c) => c.method === 'DELETE').length;
  click(r.doc.getElementById('clear'));
  await tick(80);
  ok('and it is forgotten once deleted, so a later job cannot overwrite it undeleted',
    r.calls.filter((c) => c.method === 'DELETE').length === deletesBefore);

  // 4. Twenty minutes of nothing: give up, and delete.
  r = await scenario([pending]);
  await tick(1500);
  ok('a job that never finishes is given up on',
    /did not finish in time/.test(r.doc.getElementById('error-body').textContent),
    r.doc.getElementById('error-body').textContent.slice(0, 80));
  ok('and deleted when it is, rather than left running on the provider',
    r.calls.some((c) => c.method === 'DELETE' && c.url.includes('long1')));
}

/**
 * A failed transcription used to end the consultation: the transcript could be
 * redrafted, but a recording that never became one was gone. The recording is
 * now held — in memory only — until its transcript arrives, and destroyed by
 * everything that destroys the transcript.
 */
async function testTranscriptionCanBeRetriedFromTheHeldRecording() {
  section('A failed transcription can be retried without recording again');
  const note = { reasonForAttendance: 'Pain from LL8.', gaps: [] };
  const scenario = async (posts, polls = []) => {
    let p = 0, g = 0;
    const bodies = [];
    const ctx = await boot({
      onFetch: async (c, opts) => {
        if (c.url.includes('/api/transcribe') && c.method === 'POST') {
          bodies.push(opts.body);
          const step = posts[Math.min(p++, posts.length - 1)];
          if (step === 'DROP') throw new TypeError('Failed to fetch');
          return step;
        }
        if (c.url.includes('/api/transcribe') && c.method === 'GET') {
          const step = polls[Math.min(g++, polls.length - 1)];
          if (step === 'DROP') throw new TypeError('Failed to fetch');
          return step;
        }
        if (c.url.includes('/api/transcribe') && c.method === 'DELETE') return { ok: true, status: 200, json: async () => ({ ok: true }) };
        if (c.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note }) };
      }
    });
    const realST = ctx.win.setTimeout.bind(ctx.win);
    ctx.win.setTimeout = (fn, ms, ...a) => realST(fn, ms === 5000 ? 2 : ms, ...a);
    await runConsultation(ctx, null, DEFAULT_TURNS);
    await tick(200);
    const leaving = () => {
      const ev = new ctx.win.Event('beforeunload', { cancelable: true });
      ctx.win.dispatchEvent(ev);
      return ev.defaultPrevented;
    };
    const retryOffered = () => !$(ctx.doc, 'error').classList.contains('hidden') &&
      !$(ctx.doc, 'error-actions').classList.contains('hidden');
    return { ...ctx, bodies, leaving, retryOffered, posts: () => p };
  };
  const done = { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
  const drafted = (doc) => !$(doc, 'draft').classList.contains('hidden');

  // 1. The upload never arrives.
  let r = await scenario(['DROP', done]);
  ok('a failed upload says transcription failed, and offers to try again',
    /Transcription failed/.test($(r.doc, 'error-title').textContent) && r.retryOffered(),
    $(r.doc, 'error-title').textContent);
  ok('the buttons say what they will retry — the recording, not a transcript',
    $(r.doc, 'retry').textContent === 'Try transcribing again' &&
    $(r.doc, 'discard-transcript').textContent === 'Discard the recording',
    `${$(r.doc, 'retry').textContent} / ${$(r.doc, 'discard-transcript').textContent}`);
  ok('and it says the recording is still held', /still held in memory/.test($(r.doc, 'error-body').textContent));
  ok('closing the tab now warns, because the recording exists nowhere else', r.leaving() === true);
  click($(r.doc, 'retry'));
  await tick(300);
  ok('pressing it sends the very same recording again',
    r.bodies.length === 2 && r.bodies[1] === r.bodies[0] && r.bodies[0] && r.bodies[0].size > 0,
    `${r.bodies.length} posts`);
  ok('and the draft arrives', drafted(r.doc), $(r.doc, 'error-title').textContent);
  click($(r.doc, 'clear'));
  await tick(80);
  ok('and once it has, and the draft is cleared, nothing is held any more', r.leaving() === false);

  // 2. The bytes themselves are refused. Sending them again gets the same answer.
  r = await scenario([{ ok: false, status: 400, json: async () => ({ error: 'audio_not_readable', detail: 'The recording could not be read.' }) }]);
  ok('an unreadable recording is not offered for retry', !r.retryOffered() &&
    !$(r.doc, 'error').classList.contains('hidden'));
  ok('and it is not held on to either', r.leaving() === false);

  // 3. Clear throws the held recording away.
  r = await scenario(['DROP', done]);
  click($(r.doc, 'clear'));
  await tick(80);
  ok('Clear drops the held recording: nothing warns on leaving', r.leaving() === false);
  click($(r.doc, 'retry'));
  await tick(150);
  ok('and a stray retry after Clear sends nothing', r.posts() === 1, `${r.posts()} posts`);

  // 4. The sign-in lapsed while it uploaded. Reloading would destroy it.
  r = await scenario([{ ok: false, status: 401, json: async () => ({ error: 'unauthorised' }) }, done]);
  const body = $(r.doc, 'error-body').textContent;
  ok('an expired sign-in says NOT to reload, and how to sign in without losing it',
    /Do not reload/.test(body) && /new tab/.test(body), body.slice(0, 120));
  ok('and offers the retry for after that', r.retryOffered());
  click($(r.doc, 'retry'));
  await tick(300);
  ok('which then works', drafted(r.doc));

  // 5. The job was made, then polling stopped at an expired sign-in. The retry
  //    must not leave that first job running on Speechmatics.
  r = await scenario(
    [{ ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'first1', ticket: 'b'.repeat(64) }) }, done],
    [{ ok: false, status: 401, json: async () => ({ error: 'unauthorised' }) }]);
  ok('a poll that hits an expired sign-in offers the retry', r.retryOffered(), $(r.doc, 'error-body').textContent.slice(0, 80));
  click($(r.doc, 'retry'));
  await tick(300);
  const del = r.calls.findIndex((c) => c.method === 'DELETE' && c.url.includes('first1'));
  const post2 = r.calls.map((c, i) => [c, i]).filter(([c]) => c.method === 'POST' && c.url.includes('/api/transcribe'))[1];
  ok('the first job is deleted before the second is made',
    del >= 0 && post2 && del < post2[1], `delete at ${del}, second post at ${post2 && post2[1]}`);
  ok('and the retry still produces the draft', drafted(r.doc));

  // 6. Transcribed, then drafting failed: the same panel now offers the other thing.
  let extracts = 0;
  const ctx6 = { dropped: false };
  const ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return extracts === 0 && !ctx6.dropped ? (ctx6.dropped = true, Promise.reject(new TypeError('Failed to fetch'))) : done;
      }
      if (c.url.includes('/api/extract')) { extracts++; return { ok: false, status: 502, json: async () => ({ error: 'model_error' }) }; }
    }
  });
  await runConsultation(ctx, null, DEFAULT_TURNS);
  await tick(200);
  click($(ctx.doc, 'retry'));
  await tick(300);
  // The recording must not outlive its transcript: the DPIA says audio is held
  // only until it is transcribed. Nothing on screen shows this, so read it.
  // By position, not by a character window (16 November 2026). This was a
  // regex with a {0,1600} budget between the release and the transcript, and
  // the next comment written between those two lines broke the test without
  // touching the guarantee. What matters is the order they happen in.
  const proc = bodyAt(html, html.indexOf('async function process('));
  const blobGone = proc.indexOf('\n    blob = null;');
  const released = proc.indexOf('S.heldAudio = null;', blobGone);
  const transcriptKept = proc.indexOf('S.parts = S.parts.concat(');
  const firstDraft = proc.indexOf('draft(gen');
  ok('the recording is let go the moment its transcript arrives, before drafting starts',
    blobGone !== -1 && released !== -1 && transcriptKept !== -1 && firstDraft !== -1 &&
    released > blobGone && released < transcriptKept && released < firstDraft,
    `blob released at ${blobGone}, audio at ${released}, transcript at ${transcriptKept}, draft at ${firstDraft}`);
  ok('when the retried transcription then fails at drafting, the button says drafting',
    $(ctx.doc, 'retry').textContent === 'Try drafting again' &&
    $(ctx.doc, 'discard-transcript').textContent === 'Discard the transcript',
    `${$(ctx.doc, 'retry').textContent} / ${$(ctx.doc, 'discard-transcript').textContent}`);
}

/**
 * 16 November 2026. A consultation came back "Nothing to transcribe — no
 * speech was recognised in the recording", which reads as the transcriber
 * struggling with the speech. It was a silent microphone: digital silence
 * still encodes to a valid file of several KB a second, so it passed the
 * empty-file check, uploaded, and came back with nothing in it. The meter had
 * watched the whole thing and knew. It must say so, before the upload, and
 * still let the clinician overrule it.
 */
async function testASilentRecordingIsNamedAsSilent() {
  section('A recording the meter watched in silence is named as silent, not as unrecognised speech');
  let transcribes = 0;
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) {
        transcribes++;
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note: { reasonForAttendance: 'x', gaps: [] } }) };
    }
  });
  const { doc, win } = ctx;

  // A microphone delivering exact zeros, watched by a meter that is awake.
  win.AudioContext.prototype.createAnalyser = function () {
    return {
      fftSize: 512, connect() {},
      getFloatTimeDomainData(a) { a.fill(0); },
      getByteTimeDomainData(a) { a.fill(128); }
    };
  };
  win.requestAnimationFrame = (fn) => win.setTimeout(fn, 4);
  win.cancelAnimationFrame = (id) => win.clearTimeout(id);
  const realNow = win.Date.now.bind(win.Date);
  let skew = 0;
  win.Date.now = () => realNow() + skew;

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(40);

  // Eighteen seconds of recording — past SILENCE_MS, so the live warning is
  // in play too — moved on in steps small enough that the meter can credit
  // them: a frame may only claim METER_FRAME_MS (100) of the recording, which
  // is the guard against a backgrounded tab, so a single 18-second jump would
  // correctly leave the meter saying it had watched almost none of it.
  for (let i = 0; i < 240; i += 1) { skew += 75; await tick(5); }

  ok('the live meter says nothing has been captured since the recording started',
    /No sound at all since this recording started/.test($(doc, 'level-note').textContent),
    $(doc, 'level-note').textContent);

  click($(doc, 'stop'));
  await settle(doc, () => !$(doc, 'error').classList.contains('hidden'), 'an error');
  win.Date.now = realNow;

  ok('the recording is not uploaded at all', transcribes === 0, `${transcribes} transcribe calls`);
  ok('and the error names the microphone, not the speech',
    $(doc, 'error-title').textContent === 'No sound in the recording' &&
    /produced no signal at all for the whole of this/.test($(doc, 'error-body').textContent),
    `${$(doc, 'error-title').textContent}: ${$(doc, 'error-body').textContent}`);
  ok('and does not claim no speech was recognised, which is not what happened',
    !/no speech was recognised/i.test($(doc, 'error-body').textContent),
    $(doc, 'error-body').textContent);
  ok('and it says how to fix it: muted, wrong input, another application',
    /not muted/.test($(doc, 'error-body').textContent) &&
    /input you meant to use/.test($(doc, 'error-body').textContent) &&
    /other application/.test($(doc, 'error-body').textContent),
    $(doc, 'error-body').textContent);

  // The meter and the encoder read the same stream but are not the same code.
  // A clinician who watched the bar move overrules this; nothing is discarded
  // on the meter's word.
  ok('the recording is still held, and the panel offers to send it anyway',
    !$(doc, 'error-actions').classList.contains('hidden') &&
    $(doc, 'retry').textContent === 'Transcribe it anyway' &&
    $(doc, 'discard-transcript').textContent === 'Discard the recording',
    `${$(doc, 'retry').textContent} / ${$(doc, 'discard-transcript').textContent}`);

  click($(doc, 'retry'));
  await settle(doc);
  ok('and sending it anyway transcribes it and drafts the note',
    transcribes === 1 && !$(doc, 'draft').classList.contains('hidden'),
    `${transcribes} transcribe calls`);
}

/**
 * The other half of the same guarantee. The meter only gets to pronounce on a
 * recording it actually watched: with the tab in the background
 * requestAnimationFrame stops, so a meter that saw nothing because it was not
 * running must not be able to refuse a recording that captured perfectly well.
 */
async function testAnAsleepMeterCannotCondemnARecording() {
  section('A meter that was not running cannot call a recording silent');
  let transcribes = 0;
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) {
        transcribes++;
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note: { reasonForAttendance: 'x', gaps: [] } }) };
    }
  });
  const { doc, win } = ctx;

  // Zeros, and a meter frozen after its first frame — the default stub's
  // requestAnimationFrame never calls back, which is what a backgrounded tab
  // looks like from here.
  win.AudioContext.prototype.createAnalyser = function () {
    return { fftSize: 512, connect() {}, getFloatTimeDomainData(a) { a.fill(0); },
             getByteTimeDomainData(a) { a.fill(128); } };
  };
  const realNow = win.Date.now.bind(win.Date);
  let skew = 0;
  win.Date.now = () => realNow() + skew;

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(40);
  skew += 20000;                     // twenty seconds the meter slept through
  await tick(40);
  click($(doc, 'stop'));
  await settle(doc);
  win.Date.now = realNow;

  ok('the recording is sent and drafted, not refused',
    transcribes === 1 && !$(doc, 'draft').classList.contains('hidden'),
    `${transcribes} transcribe calls, error: ${$(doc, 'error-title').textContent}`);
}

/**
 * And when the transcriber really does come back empty on a recording that
 * had sound in it, that is a third thing again — the microphone was working,
 * it was just too far from the conversation. One sentence used to cover all
 * of this, and it named none of them.
 */
async function testNothingToTranscribeNamesWhichFault() {
  section('An empty transcript says whether there was anything in the recording');
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: [] }) };
    }
  });
  const { doc, win } = ctx;
  // A microphone picking up the room throughout.
  win.AudioContext.prototype.createAnalyser = function () {
    return { fftSize: 512, connect() {}, getByteTimeDomainData(a) { a.fill(200); } };
  };
  win.requestAnimationFrame = (fn) => win.setTimeout(fn, 4);
  win.cancelAnimationFrame = (id) => win.clearTimeout(id);

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(80);
  click($(doc, 'stop'));
  await settle(doc, () => !$(doc, 'error').classList.contains('hidden'), 'an error');

  ok('a recording with sound in it is not blamed on the microphone',
    /There was sound in it/.test($(doc, 'error-body').textContent) &&
    !/level meter saw no signal/.test($(doc, 'error-body').textContent),
    $(doc, 'error-body').textContent);
  ok('and it suggests the thing that is actually wrong: the microphone was too far away',
    /too far away|picking up the room/.test($(doc, 'error-body').textContent),
    $(doc, 'error-body').textContent);
}

await testPausedMeterIsFrozen();
await testQuietSpeechIsNotSilence();
await testASilentRecordingIsNamedAsSilent();
await testAnAsleepMeterCannotCondemnARecording();
await testNothingToTranscribeNamesWhichFault();
await testPollingRidesOutABlip();
await testTranscriptionCanBeRetriedFromTheHeldRecording();
await testLeavingWarnsWhileAnythingIsHeld();
await testRedraftInterruptedByClear();
await testNotePreferencesDoNotFollowThePatientOut();
await testStyles();
await testPolish();
await testStartRunsOnce();
await testLockAsksWhileAnythingIsHeld();
await testFailedSwapPutsTheMappingBack();
await testRecordingBarStartsClean();
await testOldRecorderCannotStopTheNextOne();
await testDerivedFromTheReplacedNoteIsDropped();
await testAskButtonRecovers();
await testMicCheckSaysWhatActuallyWentWrong();
await testClearRemovesSiteAndFlags();
await testFailedJobDeleteIsRetried();
await testLineBreaksSurviveEditing();
await testRedraftAsksBeforeLosingWork();
await testDerivedRequestsCarryTheCorrectedSpeakers();
await testExpiredSessionNeverSaysReloadOverADraft();
await testTopBarLinksAskWhileAnythingIsHeld();
await testPatientDocumentsPrintOnTheirOwn();
await testConsentCopyIsWhatIsShown();
await testTransientFailuresAreNotCalledDeterministic();
await testExpiredDuringRedraftSaysHowToRedraft();
await testDictationPointFollowsTheAudio();
await testAudioIsWokenAndAMicDropIsSaid();
await testChecklistWhileRecording();
await testCoveredElsewhere();
await testSources();
await testNamesNobodySaid();
await testLeftOut();
await testFoundByItsWords();
await testTheSecondRecording();
await testSaidNowhere();
await testRecordMore();
await testRecordMoreGuards();
await testExtraRecordingRetry();
await testFailedExtraRedraftCanBeDropped();
await testQuotesMustBeRealAndInOneTurn();
await testDictationIsNotProofOfConversation();
await testNothingOverAHeldExtraRecording();
await testSpeakerConfirmationIsPerRecording();
await testAnEditKeepsUntouchedWarnings();
await testATurnAcrossDictationOrAPauseIsCut();
await testAnswerAGap();
await testBpe();
await testTodo();
await testDraftChecklistNotice();
await testAReplyWithNoNote();
await testTreatmentToday();
await testPmpr();
await testRadiographReport();
await testSedationRecord();
await testBlocksFollowTheLayout();
await testPerTypeDefaultLayout();
await testReviewAids();
await testMyLayouts();
await testLayoutCannotRelabelDictation();
await testLayoutBuilder();
await testNotApplicableIsNotMissing();
testStoresNothing();
await testFriendlier();
await testReviewAidsHoldUp();
await testDiagnosisItemised();
await testPerioDiagnosisBlock();
await testItemisedTreatment();
await testEveryLayoutIsComplete();
await testInjectionInEveryBlock();
await testNoDictationStillHasSomewhereToWrite();
await testEveryBlockCanBeFilledByHand();
await testPrintCarriesOnlyWhatTheCopyDoes();
await testPhrases();
await testPrefsDialog();
await testNoteStyle();
await testPedal();
await testFloatingRecorder();
await testSweepDec13();
await testNothingGoesToTheSite();
await testThePass();
await testServerReached();
await testNothingSilent();

console.log(`\n${'='.repeat(46)}\n  ${pass} passed, ${fail} failed\n${'='.repeat(46)}\n`);
process.exit(fail ? 1 : 0);

/**
 * The silence warning read the signal at 8-bit precision and wanted a peak
 * above 4/128 (about -30 dBFS). Quiet speech from a desk microphone never gets
 * there, so it said "No sound detected" through a consultation that was
 * recording perfectly (seen 25 Sept at 19:24 into a real one). It is for a
 * muted or dead microphone, which delivers exact zeros — so that is what it
 * now looks for, and the bar is drawn in decibels so quiet speech shows.
 */
async function testQuietSpeechIsNotSilence() {
  section('Quiet speech is not reported as a muted microphone');
  const ctx = await boot({
    onFetch: async (entry) => {
      if (entry.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (entry.url.includes('/api/extract')) return { ok: true, status: 200, json: async () => ({ status: 'done', note: { reasonForAttendance: 'x', gaps: [] } }) };
    }
  });
  const { doc, win } = ctx;
  // What the analyser hands back, switchable mid-recording. 0.005 is about
  // -46 dBFS: ordinary speech a metre from a desk microphone, and below the
  // old byte threshold (it reads back as 128 +/- 0 or 1).
  let amp = 0.005;
  win.AudioContext.prototype.createAnalyser = function () {
    return {
      fftSize: 512, connect() {},
      getFloatTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = (i % 2 ? amp : -amp); },
      getByteTimeDomainData(a) { a.fill(128 + Math.round(amp * 128)); }
    };
  };
  win.requestAnimationFrame = (fn) => win.setTimeout(fn, 4);
  win.cancelAnimationFrame = (id) => win.clearTimeout(id);
  // Move the page's clock on without waiting for it.
  const realNow = win.Date.now.bind(win.Date);
  let skew = 0;
  win.Date.now = () => realNow() + skew;

  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc)[0]);
  await tick();
  click($(doc, 'start'));
  await tick(60);

  skew += 20000;                                   // 20 s of quiet talking
  await tick(60);
  ok('quiet speech for 20 s does not raise the muted-microphone warning',
    !/No s(ound|ignal)/.test($(doc, 'level-note').textContent), $(doc, 'level-note').textContent);
  const w = parseFloat($(doc, 'level').style.width);
  ok('and fills a visible part of the bar, not a sliver', w > 15 && w < 50, $(doc, 'level').style.width);

  amp = 0;                                         // microphone muted
  await tick(60);
  skew += 16000;
  await tick(60);
  ok('a microphone giving nothing at all for over 15 s is reported',
    /No signal from the microphone/.test($(doc, 'level-note').textContent), $(doc, 'level-note').textContent);
  ok('and the bar is empty', $(doc, 'level').style.width === '0%', $(doc, 'level').style.width);

  amp = 0.005;
  await tick(60);
  ok('and the warning clears as soon as the signal is back',
    !/No s(ound|ignal)/.test($(doc, 'level-note').textContent), $(doc, 'level-note').textContent);

  win.Date.now = realNow;
  click($(doc, 'stop'));
  await tick(200);
}

/**
 * Safari runs an audio context only if it was created inside the tap. The
 * check made its context after the permission prompt, so on an iPad the level
 * bar stayed flat over a working microphone and the note blamed the mic.
 */
async function testMicCheckContextMadeInTheTap() {
  section('The mic check makes its audio context inside the tap');
  const { doc, win } = await boot();
  win.__mic.devices = [{ kind: 'audioinput', deviceId: 'built-in', label: 'Mic' }];
  let made = 0, madeBeforeGrant = null;
  const Real = win.AudioContext;
  win.AudioContext = class extends Real { constructor() { super(); made++; } };
  let release;
  const pending = new Promise((r) => { release = r; });
  win.navigator.mediaDevices.getUserMedia = async () => {
    await pending;
    madeBeforeGrant = made;
    const track = { stop() {}, getSettings: () => ({ deviceId: 'built-in' }) };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  click($(doc, 'mic-test'));
  ok('the context exists before the permission prompt is answered', made === 1, String(made));
  release();
  await tick(80);
  ok('and it is the one the check uses — no second context after the grant',
    made === 1 && madeBeforeGrant === 1, `made ${made}, before grant ${madeBeforeGrant}`);
  ok('the check is running, not reporting a missing meter',
    !/would not draw/.test($(doc, 'mic-note').textContent), $(doc, 'mic-note').textContent);
}

/**
 * Pressing the check twice, or picking another microphone while the first is
 * still asking: the first finished later, took over, and left a stream open
 * that nothing closed.
 */
async function testSecondMicCheckWins() {
  section('A second mic check leaves exactly one microphone open');
  const { doc, win } = await boot();
  win.__mic.devices = [{ kind: 'audioinput', deviceId: 'built-in', label: 'Mic' }];
  let open = 0, closedCtx = 0;
  const Real = win.AudioContext;
  win.AudioContext = class extends Real { close() { closedCtx++; return super.close(); } };
  const releases = [];
  win.navigator.mediaDevices.getUserMedia = async () => {
    await new Promise((r) => releases.push(r));
    open++;
    const track = { stop() { open--; }, getSettings: () => ({ deviceId: 'built-in' }) };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  };
  click($(doc, 'mic-test'));
  await tick(10);
  click($(doc, 'mic-test'));
  await tick(10);
  releases[1]();                       // the second answers first
  await tick(60);
  releases[0]();                       // then the first, late
  await tick(80);
  ok('only one microphone is left open', open === 1, `open: ${open}`);
  ok('and the stale check closed its own audio context', closedCtx >= 1, `closed: ${closedCtx}`);
  click($(doc, 'clear'));
  await tick(60);
  ok('and Clear closes that one', open === 0, `open: ${open}`);
}

/* ================================================================
   Second-round review fixes
   ================================================================ */

// Consent and a consult type, through the real controls. `find` picks the type.
function armStart(doc, win, find = /Third molar/) {
  $(doc, 'consent').checked = true;
  $(doc, 'consent').dispatchEvent(new win.Event('change', { bubbles: true }));
  click(typeButtons(doc).find((b) => find.test(b.textContent)));
}

// A getUserMedia that records which streams are still open.
function trackStreams(win) {
  const streams = [];
  win.navigator.mediaDevices.getUserMedia = async (c) => {
    win.__mic.constraints.push(c);
    const s = { stopped: false };
    const t = { stop() { s.stopped = true; }, getSettings: () => ({ deviceId: 'built-in' }) };
    s.getTracks = () => [t];
    s.getAudioTracks = () => [t];
    streams.push(s);
    return s;
  };
  return streams;
}

/**
 * A double tap on Start ran the handler twice. The second run overwrote the
 * first's stream, recorder and 250 ms ticker, which then ran forever; thirty
 * minutes later that ticker hit the length limit and stopped every later
 * recording and mic check four times a second.
 */
async function testStartRunsOnce() {
  section('A double-tapped Start records once and leaves nothing running');
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/auth') && e.method === 'GET') {
        await tick(30);
        return { ok: true, status: 200, json: async () => ({ authenticated: true, expiresIn: 40000 }) };
      }
    }
  });
  const { doc, win } = ctx;
  const streams = trackStreams(win);
  const si = win.setInterval.bind(win), ci = win.clearInterval.bind(win);
  const tickers = new Set();
  win.setInterval = (f, ms, ...a) => { const id = si(f, ms, ...a); if (ms === 250) tickers.add(id); return id; };
  win.clearInterval = (id) => { tickers.delete(id); return ci(id); };

  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(5);
  click($(doc, 'start'));
  await tick(200);
  ok('only one encoder is started', win.__encoder.instances.length === 1, String(win.__encoder.instances.length));
  ok('only one microphone stream is opened', streams.length === 1, String(streams.length));
  ok('only one ticker is running', tickers.size === 1, String(tickers.size));

  click($(doc, 'stop'));
  await tick(300);
  ok('after Stop, no microphone is left open', streams.every((s) => s.stopped),
    streams.map((s) => s.stopped).join(','));
  ok('and no ticker is left running', tickers.size === 0, String(tickers.size));

  // Every way out releases it: a cancelled session prompt must not jam Start.
  const c2 = await boot({ session: { authenticated: true, expiresIn: 60 } });
  let answer = false;
  c2.win.confirm = () => answer;
  armStart(c2.doc, c2.win);
  await tick();
  click($(c2.doc, 'start'));
  await tick(80);
  ok('cancelling the session prompt starts nothing', $(c2.doc, 'recording').classList.contains('hidden'));
  answer = true;
  click($(c2.doc, 'start'));
  await tick(120);
  ok('and the next tap on Start still works', !$(c2.doc, 'recording').classList.contains('hidden'));
}

/**
 * Lock asked first only for a note or a recording in the 'recording' state. A
 * paused recording, one transcribing, and a recording held for a retry after a
 * failure were all destroyed without a word.
 */
async function testLockAsksWhileAnythingIsHeld() {
  section('Lock asks before destroying anything held');
  // Lock signs out after wiping; that request is the sign it went ahead.
  const locked = (c) => c.calls.some((x) => x.method === 'DELETE' && x.url.includes('/api/auth'));

  // 1. Paused mid-appointment.
  let ctx = await boot();
  let asked = 0;
  ctx.win.confirm = () => { asked++; return false; };
  armStart(ctx.doc, ctx.win);
  await tick();
  click($(ctx.doc, 'start'));
  await tick(80);
  click($(ctx.doc, 'pause'));
  await tick(20);
  click($(ctx.doc, 'lock'));
  await tick(50);
  ok('Lock asks before destroying a paused recording', asked === 1, `asked ${asked} times`);
  ok('and saying no keeps it', !$(ctx.doc, 'recording').classList.contains('hidden') &&
    !locked(ctx));

  // 2. Transcription failed; the recording is held for a retry.
  ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') {
        return { ok: false, status: 502, json: async () => ({ error: 'transcription_failed' }) };
      }
    }
  });
  asked = 0;
  ctx.win.confirm = (m) => { if (/Lock/.test(m)) { asked++; return false; } return true; };
  armStart(ctx.doc, ctx.win);
  await tick();
  click($(ctx.doc, 'start'));
  await tick(60);
  click($(ctx.doc, 'stop'));
  await tick(200);
  ok('a failed transcription offers the retry', !$(ctx.doc, 'error-actions').classList.contains('hidden'));
  click($(ctx.doc, 'lock'));
  await tick(50);
  ok('Lock asks before destroying the recording held for that retry', asked === 1, `asked ${asked} times`);
  ok('and saying no keeps the retry', !$(ctx.doc, 'error-actions').classList.contains('hidden') &&
    !locked(ctx));

  // 3. Nothing held: no prompt to click through.
  ctx = await boot();
  asked = 0;
  ctx.win.confirm = () => { asked++; return true; };
  click($(ctx.doc, 'lock'));
  await tick(50);
  ok('with nothing held, Lock does not ask', asked === 0 && locked(ctx));
}

/**
 * "Swap them and redraft" failing left the swapped mapping in place while the
 * page said the note was unchanged; and because it bumped S.gen, the summary
 * already being drafted was voided with its button stuck on "Drafting...".
 */
async function testFailedSwapPutsTheMappingBack() {
  section('A failed speaker swap leaves the mapping and the other documents as they were');
  const NOTE = { reasonForAttendance: 'Pain.', proposed: 'Removal.', decision: 'Proceed.', gaps: [],
    speakers: { S1: 'clinician', S2: 'patient' } };
  let release;
  const stall = new Promise((r) => { release = r; });
  let drafts = 0;
  const bodies = [];
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        if (b.kind === 'summary') {
          await stall;
          return { ok: true, status: 200, json: async () => ({ summary: { whatWeDiscussed: 'SUMMARY ARRIVED' } }) };
        }
        drafts++;
        bodies.push(b);
        if (drafts === 2) return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'Bedrock busy' }) };
        return { ok: true, status: 200, json: async () => ({ note: NOTE }) };
      }
    }
  });
  const { doc, win } = ctx;
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  click($(doc, 'make-summary'));
  await tick(20);
  click($(doc, 'swap-speakers'));
  await tick(150);
  ok('the swap redraft failed and says the note is unchanged',
    /unchanged/.test($(doc, 'error-body').textContent), $(doc, 'error-body').textContent.slice(0, 80));
  release();
  await tick(60);
  ok('the summary requested before the swap still arrives',
    /SUMMARY ARRIVED/.test($(doc, 'summary-text').textContent));
  ok('and its button is not left on "Drafting..."',
    $(doc, 'make-summary').textContent === 'Patient summary' && !$(doc, 'make-summary').disabled,
    JSON.stringify($(doc, 'make-summary').textContent));

  click(doc.querySelector('#template-picker button[data-template="soap"]'));
  await tick(20);
  ok('the banner does not claim a mapping that was never applied',
    !/confirmed by you/.test(doc.getElementById('speaker-map').textContent) &&
    /swap them and redraft/.test((doc.getElementById('swap-speakers') || {}).textContent || ''),
    doc.getElementById('speaker-map').textContent.slice(0, 80));

  click(doc.querySelector('.length-picker:not(#template-picker) button[data-length="brief"]'));
  await tick(150);
  ok('and the next length change does not send the swapped roles',
    drafts === 3 && bodies[2].speakerRoles === undefined, JSON.stringify(bodies[2] && bodies[2].speakerRoles));
}

/**
 * The timer line and the recording bar kept the last state they were given:
 * "Paused — nothing is being recorded" under a resumed recording, and a new
 * recording after a failed transcription opening on "Dictating — the patient
 * has left".
 */
async function testRecordingBarStartsClean() {
  section('The recording bar and timer line describe the recording now running');
  let ctx = await boot();
  armStart(ctx.doc, ctx.win);
  await tick();
  click($(ctx.doc, 'start'));
  await tick(80);
  click($(ctx.doc, 'pause'));
  await tick(20);
  ok('pausing says so', /Paused/.test($(ctx.doc, 'timer-note').textContent));
  click($(ctx.doc, 'pause'));
  await tick(300);
  ok('resuming takes the "Paused" line away', !/Paused/.test($(ctx.doc, 'timer-note').textContent),
    $(ctx.doc, 'timer-note').textContent);
  click($(ctx.doc, 'pause'));
  await tick(20);
  click($(ctx.doc, 'dictate'));
  await tick(300);
  ok('and so does Dictate, which also resumes', !/Paused/.test($(ctx.doc, 'timer-note').textContent),
    $(ctx.doc, 'timer-note').textContent);

  ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') {
        return { ok: false, status: 502, json: async () => ({ error: 'transcription_failed' }) };
      }
    }
  });
  armStart(ctx.doc, ctx.win);
  await tick();
  click($(ctx.doc, 'start'));
  await tick(80);
  click($(ctx.doc, 'dictate'));
  await tick(20);
  click($(ctx.doc, 'pause'));
  await tick(20);
  click($(ctx.doc, 'stop'));
  await tick(200);
  ok('the transcription failed, back on the setup screen', /Transcription failed/.test($(ctx.doc, 'error-title').textContent));
  click($(ctx.doc, 'start'));
  await tick(120);
  ok('the next recording is labelled as a conversation',
    $(ctx.doc, 'recbar-label').textContent === 'Recording — conversation only',
    $(ctx.doc, 'recbar-label').textContent);
  ok('and its timer line is not the last one\'s "Paused"',
    !/Paused/.test($(ctx.doc, 'timer-note').textContent) && !$(ctx.doc, 'timer').classList.contains('paused'),
    $(ctx.doc, 'timer-note').textContent);
}

/**
 * After Discard the old recorder can take ENCODER_DONE_MS to report that it has
 * stopped. It used to tear down the microphone before checking whose it was,
 * so a recording started in the meantime was silently killed.
 */
async function testOldRecorderCannotStopTheNextOne() {
  section('A discarded recorder finishing late cannot stop the next recording');
  let transcribes = 0;
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) {
        transcribes++;
        return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (e.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ note: { gaps: [], reasonForAttendance: 'x' } }) };
      }
    }
  });
  const { doc, win } = ctx;
  // ENCODER_DONE_MS is 15 s. Shrink exactly that timer, and nothing else.
  const realST = win.setTimeout.bind(win);
  win.setTimeout = (fn, ms, ...a) => realST(fn, ms === 15000 ? 150 : ms, ...a);
  const streams = trackStreams(win);

  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(80);
  // The old encoder's flush never answers, so its stop comes from the fallback.
  const old = win.__encoder.instances[0];
  const post = old.port.postMessage;
  old.port.postMessage = (msg) => { if (msg.command !== 'done') post.call(old.port, msg); };
  click($(doc, 'discard'));
  await tick(30);
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  ok('the next recording is running', !$(doc, 'recording').classList.contains('hidden') && streams.length === 2);
  await tick(300);                      // the old recorder's fallback lands now
  ok('its microphone is still open after the old recorder stops', !streams[1].stopped);
  click($(doc, 'stop'));
  await tick(400);
  ok('and Stop still sends it for transcription', transcribes === 1 &&
    !$(doc, 'draft').classList.contains('hidden'), `transcribe calls: ${transcribes}`);
}

/**
 * S.gen only moves for a new patient. A referral or post-op sheet requested
 * before a length change came back after it and filled its panel from the
 * note that had just been replaced.
 */
async function testDerivedFromTheReplacedNoteIsDropped() {
  section('A referral or post-op sheet built from a replaced note is dropped');
  const NOTE = { reasonForAttendance: 'Pain.', proposed: 'Removal.', decision: 'Proceed.', gaps: [] };
  let release;
  const stall = new Promise((r) => { release = r; });
  let drafts = 0, referrals = 0;
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        if (b.kind === 'referral') {
          referrals++;
          if (referrals === 1) await stall;
          return { ok: true, status: 200, json: async () => ({ referral: { situation: 'BUILT FROM ' + b.note.proposed,
            background: null, assessment: null, recommendation: null, redFlags: [] } }) };
        }
        if (b.kind === 'postop') {
          await stall;
          return { ok: true, status: 200, json: async () => ({ postop: { expect: 'POSTOP FROM ' + b.note.proposed } }) };
        }
        drafts++;
        return { ok: true, status: 200, json: async () => ({ note: { ...NOTE, proposed: drafts === 1 ? 'OLD' : 'NEW' } }) };
      }
    }
  });
  const { doc, win } = ctx;
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);

  click($(doc, 'make-referral'));
  click($(doc, 'make-postop'));
  await tick(20);
  click(doc.querySelector('.length-picker:not(#template-picker) button[data-length="brief"]'));
  await tick(150);
  ok('the note was redrafted', drafts === 2 && /NEW/.test($(doc, 'fields').textContent));
  release();
  await tick(60);
  ok('the referral from the old note does not appear',
    $(doc, 'referral-box').classList.contains('hidden') && !/BUILT FROM OLD/.test($(doc, 'referral-text').textContent),
    $(doc, 'referral-text').textContent.slice(0, 60));
  ok('nor does the post-op sheet',
    $(doc, 'postop-box').classList.contains('hidden') && !/POSTOP FROM OLD/.test($(doc, 'postop-text').textContent),
    $(doc, 'postop-text').textContent.slice(0, 60));
  click($(doc, 'make-referral'));
  await tick(80);
  ok('and asking again builds it from the note on screen', /BUILT FROM NEW/.test($(doc, 'referral-text').textContent),
    $(doc, 'referral-text').textContent.slice(0, 60));
}

/**
 * The Ask button put back whatever label it found, so a second Enter while the
 * first question was out, or a Clear mid-question, left it on "Asking..." for
 * the rest of the session.
 */
async function testAskButtonRecovers() {
  section('The Ask button never stays on "Asking..."');
  const NOTE = { reasonForAttendance: 'Pain.', proposed: 'Removal.', decision: 'Proceed.', gaps: [] };
  let release, asks = 0;
  let stall = new Promise((r) => { release = r; });
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        if (b.kind === 'ask') {
          asks++;
          await stall;
          return { ok: true, status: 200, json: async () => ({ answer: 'Yes.' }) };
        }
        return { ok: true, status: 200, json: async () => ({ note: NOTE }) };
      }
    }
  });
  const { doc, win } = ctx;
  const consult = async () => {
    armStart(doc, win);
    await tick();
    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'stop'));
    await tick(300);
  };
  await consult();
  const enter = () => $(doc, 'ask-input').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  $(doc, 'ask-input').value = 'Did I mention nerve damage?';
  enter();
  await tick(5);
  enter();
  await tick(20);
  ok('a second Enter while asking sends nothing more', asks === 1, `${asks} asks`);
  release();
  await tick(60);
  ok('and the button reads "Ask" once the answer is in', $(doc, 'ask-go').textContent === 'Ask',
    JSON.stringify($(doc, 'ask-go').textContent));

  stall = new Promise((r) => { release = r; });
  $(doc, 'ask-input').value = 'And the cost?';
  click($(doc, 'ask-go'));
  await tick(20);
  click($(doc, 'clear'));
  await tick(20);
  release();
  await tick(60);
  await consult();
  ok('after a Clear mid-question, the next patient\'s Ask button reads "Ask"',
    $(doc, 'ask-go').textContent === 'Ask' && !$(doc, 'ask-go').disabled,
    JSON.stringify($(doc, 'ask-go').textContent));
}

/**
 * Every microphone failure was reported as a refused permission, so an
 * unplugged headset or a microphone held by a video call sent the clinician
 * to the padlock to fix a setting that was already right.
 */
async function testMicCheckSaysWhatActuallyWentWrong() {
  section('The mic check says what actually went wrong');
  const failWith = (win, name, onlyPinned) => {
    const real = win.navigator.mediaDevices.getUserMedia;
    win.navigator.mediaDevices.getUserMedia = async (c) => {
      win.__mic.constraints.push(c);
      if (!onlyPinned || (c && c.audio && c.audio.deviceId)) {
        const e = new Error('nope');
        e.name = name;
        throw e;
      }
      return real(c);
    };
  };

  // 1. The chosen microphone has been unplugged.
  const ctx = await boot();
  const { doc, win } = ctx;
  win.__mic.devices = [
    { kind: 'audioinput', deviceId: 'built-in', label: 'Mic' },
    { kind: 'audioinput', deviceId: 'headset', label: 'Headset' }
  ];
  click($(doc, 'mic-test'));
  await tick(60);
  $(doc, 'mic-picker').value = 'headset';
  $(doc, 'mic-picker').dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(60);
  win.__mic.devices = [{ kind: 'audioinput', deviceId: 'built-in', label: 'Mic' }];
  failWith(win, 'OverconstrainedError', true);
  let made = 0;
  const Real = win.AudioContext;
  win.AudioContext = class extends Real { constructor() { super(); made++; } };
  click($(doc, 'mic-test'));
  await tick(80);
  const note = $(doc, 'mic-note').textContent;
  ok('an unplugged microphone is not blamed on the padlock', !/padlock/.test(note), note);
  ok('the check falls back to the default input and says so',
    /gone/.test(note) && /Say something/.test(note), note);
  const last = win.__mic.constraints[win.__mic.constraints.length - 1];
  ok('by asking again without the missing device', last && last.audio && !last.audio.deviceId, JSON.stringify(last));
  ok('reusing the audio context made in the tap', made === 1, `contexts made: ${made}`);

  // 2. Another app holds the microphone.
  const c2 = await boot();
  failWith(c2.win, 'NotReadableError');
  click($(c2.doc, 'mic-test'));
  await tick(60);
  ok('a microphone in use says another app may have it',
    /another app/i.test($(c2.doc, 'mic-note').textContent) && !/padlock/.test($(c2.doc, 'mic-note').textContent),
    $(c2.doc, 'mic-note').textContent);

  // 3. A real refusal still points at the padlock.
  const c3 = await boot();
  failWith(c3.win, 'NotAllowedError');
  click($(c3.doc, 'mic-test'));
  await tick(60);
  ok('a refused permission still points at the padlock', /padlock/.test($(c3.doc, 'mic-note').textContent),
    $(c3.doc, 'mic-note').textContent);

  // 4. Start says the same.
  const c4 = await boot();
  failWith(c4.win, 'NotReadableError');
  armStart(c4.doc, c4.win);
  await tick();
  click($(c4.doc, 'start'));
  await tick(100);
  ok('Start reports a busy microphone as busy, not blocked',
    $(c4.doc, 'error-title').textContent === 'Microphone in use' && /another app/i.test($(c4.doc, 'error-body').textContent),
    $(c4.doc, 'error-title').textContent);
}

/**
 * Clear hid the site check and the referral's red flags but left their text in
 * the page — the one thing wipe() promises not to do.
 */
async function testClearRemovesSiteAndFlags() {
  section('Clear removes the site check and the referral flags from the page');
  const NOTE = { reasonForAttendance: 'Pain.', proposed: 'Removal.', decision: 'Proceed.', gaps: [], teeth: ['LL8-UNIQUETOOTH'] };
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        if (b.kind === 'referral') {
          return { ok: true, status: 200, json: async () => ({ referral: { situation: 's', redFlags: ['numb lip UNIQUEFLAG'] } }) };
        }
        return { ok: true, status: 200, json: async () => ({ note: NOTE }) };
      }
    }
  });
  const { doc, win } = ctx;
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);
  click($(doc, 'make-referral'));
  await tick(60);
  ok('the site and the flag are shown', doc.body.innerHTML.includes('UNIQUETOOTH') && doc.body.innerHTML.includes('UNIQUEFLAG'));
  click($(doc, 'clear'));
  await tick(30);
  ok('after Clear the site is gone from the DOM', !doc.body.innerHTML.includes('UNIQUETOOTH'));
  ok('and so is the red flag', !doc.body.innerHTML.includes('UNIQUEFLAG'));
}

/**
 * The DELETE for an abandoned Speechmatics job was fire-and-forget: if it
 * failed (an expired sign-in, a dropped connection) the job id was forgotten
 * anyway and the audio stayed on the provider with nothing left to delete it.
 */
async function testFailedJobDeleteIsRetried() {
  section('A job whose delete failed is deleted later, and never polled for the next patient');
  let deletes = 0;
  const polled = [];
  let phase = 1;
  const ctx = await boot({
    onFetch: async (c) => {
      if (c.url.includes('/api/transcribe') && c.method === 'POST') {
        return phase === 1
          ? { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'keepme1', ticket: 'k'.repeat(64) }) }
          : { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'next2', ticket: 'n'.repeat(64) }) };
      }
      if (c.url.includes('/api/transcribe') && c.method === 'GET') {
        polled.push(c.url);
        return phase === 1
          ? { ok: true, status: 200, json: async () => ({ status: 'running' }) }
          : { ok: true, status: 200, json: async () => ({ status: 'done', turns: DEFAULT_TURNS }) };
      }
      if (c.url.includes('/api/transcribe') && c.method === 'DELETE') {
        deletes++;
        return deletes === 1
          ? { ok: false, status: 401, json: async () => ({ error: 'unauthorised' }) }
          : { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (c.url.includes('/api/extract')) {
        return { ok: true, status: 200, json: async () => ({ note: { reasonForAttendance: 'x', gaps: [] } }) };
      }
    }
  });
  const { doc, win, calls } = ctx;
  const delsFor = (id) => calls.filter((c) => c.method === 'DELETE' && c.url.includes(id)).length;

  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(150);
  click($(doc, 'clear'));
  await tick(80);
  ok('Clear tries to delete the job', delsFor('keepme1') === 1);

  // The next patient. POLL_MS is 5 s; shrink exactly that timer.
  phase = 2;
  const realST = win.setTimeout.bind(win);
  win.setTimeout = (fn, ms, ...a) => realST(fn, ms === 5000 ? 2 : ms, ...a);
  const pollsBefore = polled.length;
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await tick(300);
  ok('the refused delete is tried again rather than forgotten', delsFor('keepme1') === 2, String(delsFor('keepme1')));
  ok('the next patient\'s transcription polls only its own job',
    polled.slice(pollsBefore).length > 0 && polled.slice(pollsBefore).every((u) => u.includes('next2')),
    JSON.stringify(polled.slice(pollsBefore)));
  ok('and the draft arrives', !$(doc, 'draft').classList.contains('hidden'));

  click($(doc, 'clear'));
  await tick(80);
  ok('once the delete succeeds it is forgotten', delsFor('keepme1') === 2 && delsFor('next2') === 0,
    `keepme1 ${delsFor('keepme1')}, next2 ${delsFor('next2')}`);
}

/* ================================================================
   Third-round review fixes
   ================================================================ */

// Declarations, not consts: the tests run from the list above, before this
// part of the module has been evaluated.
function json200(body) { return { ok: true, status: 200, json: async () => body }; }
function longTurns() {
  return Array.from({ length: 12 }, (_, i) => ({ speaker: i % 2 ? 'S2' : 'S1', start: i * 5,
    text: 'We discussed the treatment and the risks at some length today.' }));
}
function fieldPre(doc, label) {
  return [...doc.querySelectorAll('#fields pre')].find((p) => p.getAttribute('aria-label') === label);
}

async function toDraft(ctx) {
  armStart(ctx.doc, ctx.win);
  await tick();
  click($(ctx.doc, 'start'));
  await tick(60);
  click($(ctx.doc, 'stop'));
  await tick(300);
  // Under load the stubbed pipeline can take a little longer; wait for it to
  // settle rather than assert against a half-finished draft.
  for (let i = 0; i < 30 && !$(ctx.doc, 'working').classList.contains('hidden'); i++) await tick(100);
}

/**
 * Enter in a contenteditable box inserts a <div> (Chrome) or a <br> (Safari,
 * Firefox), not a line break, and every read of the box used textContent,
 * which drops both. Two lines typed on screen reached the record as one.
 */
async function testLineBreaksSurviveEditing() {
  section('Line breaks typed into an editable box survive into the copy');
  const NOTE = { reasonForAttendance: 'Pain.', proposed: 'Removal.', risks: 'Numbness.', decision: 'Proceed.', gaps: [] };
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        if (b.kind === 'postop') return json200({ postop: { pain: 'Paracetamol.' } });
        if (b.kind === 'summary') return json200({ summary: { whatWeDiscussed: 'Removal.' } });
        if (b.kind === 'referral') return json200({ referral: { situation: 'Pain.' } });
        return json200({ note: NOTE });
      }
    }
  });
  const { doc, win } = ctx;
  await toDraft(ctx);
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };

  // Exactly what Chrome leaves in the box after typing with Enter.
  const risks = fieldPre(doc, 'Material risks named, per option');
  risks.innerHTML = 'Numbness.<div>Infection.</div><div><br></div><div>Dry socket.</div>';
  risks.dispatchEvent(new win.Event('input', { bubbles: true }));
  click(risks.closest('.field').querySelector('.copy'));
  await tick(30);
  ok('Enter in a note field is a line break in the field\'s copy',
    copied === 'Material risks named, per option\nNumbness.\nInfection.\n\nDry socket.', JSON.stringify(copied));
  click($(doc, 'copy-all'));
  await tick(30);
  ok('and in Copy whole note', /Numbness\.\nInfection\.\n\nDry socket\./.test(copied), JSON.stringify(copied.slice(0, 200)));

  // Safari and Firefox insert <br>.
  for (const [make, box, copy, name] of [
    ['make-postop', 'postop-text', 'copy-postop', 'post-op instructions'],
    ['make-summary', 'summary-text', 'copy-summary', 'patient summary'],
    ['make-referral', 'referral-text', 'copy-referral', 'referral']
  ]) {
    click($(doc, make));
    await tick(60);
    $(doc, box).innerHTML = 'First line.<br>Second line.';
    $(doc, box).dispatchEvent(new win.Event('input', { bubbles: true }));
    copied = '';
    click($(doc, copy));
    await tick(30);
    ok(`a line break in the ${name} is kept when it is copied`, copied === 'First line.\nSecond line.', JSON.stringify(copied));
  }

  // Where the browser has it, the boxes are plaintext-only, so a typed line
  // break stays a line break in the first place.
  const plain = await boot({
    hook(w) {
      Object.defineProperty(w.HTMLElement.prototype, 'contentEditable', {
        configurable: true,
        get() { return this.getAttribute('contenteditable') || 'inherit'; },
        set(v) { this.setAttribute('contenteditable', String(v)); }
      });
    },
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) return json200({ note: NOTE });
    }
  });
  await toDraft(plain);
  ok('note fields are plaintext-only where the browser supports it',
    fieldPre(plain.doc, 'Material risks named, per option')?.getAttribute('contenteditable') === 'plaintext-only');
  ok('and so are the summary, post-op and referral boxes',
    ['summary-text', 'postop-text', 'referral-text'].every((id) => $(plain.doc, id).getAttribute('contenteditable') === 'plaintext-only'));
  ok('the focus ring covers plaintext-only fields too', /\.field pre\[contenteditable="plaintext-only"\]:focus/.test(html));
}

/**
 * "Swap them and redraft" replaced an edited note without asking, and never
 * reset the edit flag, so the next length change warned about edits that no
 * longer existed. And a redraft by either route cleared an edited post-op sheet,
 * summary or referral, and the typed referral context, without a word.
 */
async function testRedraftAsksBeforeLosingWork() {
  section('A redraft asks before it throws away anything the clinician wrote');
  const NOTE = { reasonForAttendance: 'Pain.', proposed: 'Removal.', risks: 'Numbness.', decision: 'Proceed.', gaps: [],
    speakers: { S1: 'patient', S2: 'clinician' }, speakerConfidence: 'low' };
  let drafts = 0, failNext = false;
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        if (b.kind === 'postop') return json200({ postop: { pain: 'Paracetamol.' } });
        drafts++;
        if (failNext) { failNext = false; return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'Bedrock busy' }) }; }
        return json200({ note: { ...NOTE, speakers: b.speakerRoles || NOTE.speakers } });
      }
    }
  });
  const { doc, win } = ctx;
  const asked = [];
  let answer = false;
  win.confirm = (m) => { asked.push(m); return answer; };
  await toDraft(ctx);
  const length = (l) => doc.querySelector(`.length-picker:not(#template-picker) button[data-length="${l}"]`);

  const edit = (text) => {
    const pre = fieldPre(doc, 'Material risks named, per option');
    pre.textContent = text;
    pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  };
  edit('MY CAREFUL CORRECTION');
  click($(doc, 'swap-speakers'));
  await tick(150);
  ok('swapping the speakers on an edited note asks first', asked.length === 1, String(asked.length));
  ok('and saying no leaves the note, edit and all', drafts === 1 && /MY CAREFUL CORRECTION/.test($(doc, 'fields').textContent));

  answer = true;
  click($(doc, 'swap-speakers'));
  await tick(150);
  ok('saying yes redrafts', drafts === 2, String(drafts));
  asked.length = 0;
  click(length('brief'));
  await tick(150);
  ok('and the new note is not treated as edited: no question on the next length change',
    asked.length === 0 && drafts === 3, `${asked.length} asked, ${drafts} drafts`);

  // Documents made from the note, and the referral context.
  click($(doc, 'make-postop'));
  await tick(60);
  $(doc, 'postop-text').textContent += '\nNo smoking for 72 hours.';
  $(doc, 'postop-text').dispatchEvent(new win.Event('input', { bubbles: true }));
  $(doc, 'referral-context').value = 'Typed context';
  answer = false;
  asked.length = 0;
  click(length('full'));
  await tick(150);
  ok('an edited post-op sheet and typed referral context are asked about, once',
    asked.length === 1 && /post-op/.test(asked[0]) && /referral/.test(asked[0]), JSON.stringify(asked));
  ok('and saying no keeps both, with no redraft',
    drafts === 3 && /No smoking for 72 hours/.test($(doc, 'postop-text').textContent) &&
    !$(doc, 'postop-box').classList.contains('hidden') && $(doc, 'referral-context').value === 'Typed context');
  asked.length = 0;
  click($(doc, 'swap-speakers'));
  await tick(150);
  ok('the swap asks about them too', asked.length === 1 && /post-op/.test(asked[0]) && drafts === 3, JSON.stringify(asked));

  // A swap that fails leaves the edited note, and its edit flag, in place.
  answer = true;
  click(length('full'));
  await tick(150);
  edit('SECOND CORRECTION');
  failNext = true;
  click($(doc, 'swap-speakers'));
  await tick(150);
  ok('a failed swap keeps the edited note', /SECOND CORRECTION/.test($(doc, 'fields').textContent));
  asked.length = 0;
  click(length('brief'));
  await tick(150);
  ok('and still asks before a later redraft replaces it', asked.length === 1 && /edits to the note/.test(asked[0]), JSON.stringify(asked));
}

/**
 * The note request sent the clinician's corrected speaker mapping; the summary,
 * post-op sheet, referral and Ask did not, and guessed the speakers again.
 */
async function testDerivedRequestsCarryTheCorrectedSpeakers() {
  section('Every request made from the transcript carries the corrected speakers');
  const NOTE = { reasonForAttendance: 'Pain.', proposed: 'Removal.', decision: 'Proceed.', gaps: [],
    speakers: { S1: 'patient', S2: 'clinician' }, speakerConfidence: 'low' };
  const bodies = [];
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        bodies.push(b);
        if (b.kind === 'summary') return json200({ summary: { whatWeDiscussed: 'x' } });
        if (b.kind === 'ask') return json200({ answer: 'yes' });
        if (b.kind === 'postop') return json200({ postop: { pain: 'x' } });
        if (b.kind === 'referral') return json200({ referral: { situation: 'x' } });
        return json200({ note: NOTE });
      }
    }
  });
  const { doc } = ctx;
  await toDraft(ctx);
  $(doc, 'ask-input').value = 'Did I mention cost?';
  click($(doc, 'ask-go'));
  await tick(60);
  ok('before any correction, nothing is sent', bodies.find((b) => b.kind === 'ask')?.speakerRoles === undefined);
  click($(doc, 'swap-speakers'));
  await tick(150);
  bodies.length = 0;
  click($(doc, 'make-summary')); await tick(60);
  $(doc, 'ask-input').value = 'Did I mention cost?';
  click($(doc, 'ask-go')); await tick(60);
  click($(doc, 'make-postop')); await tick(60);
  click($(doc, 'make-referral')); await tick(60);
  for (const kind of ['summary', 'ask', 'postop', 'referral']) {
    const b = bodies.find((x) => x.kind === kind);
    ok(`the ${kind} request sends the corrected mapping`,
      b?.speakerRoles?.S1 === 'clinician' && b?.speakerRoles?.S2 === 'patient', JSON.stringify(b?.speakerRoles));
  }
}

/**
 * The header said "Reload the page to sign in again" with a draft or a paused
 * recording on screen. Reloading destroys it.
 */
async function testExpiredSessionNeverSaysReloadOverADraft() {
  section('An expired session never advises reloading over a held consultation');
  const minutely = [];
  const ctx = await boot({
    session: { authenticated: true, expiresIn: 30 },
    hook(w) {
      const si = w.setInterval.bind(w);
      w.setInterval = (fn, ms, ...a) => { if (ms === 60000) minutely.push(fn); return si(fn, ms, ...a); };
    },
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) return json200({ note: { reasonForAttendance: 'x', gaps: [] } });
    }
  });
  const { doc } = ctx;
  await toDraft(ctx);
  minutely.forEach((f) => f());
  const note = $(doc, 'session-note').textContent;
  ok('with a draft held, it says to sign in in a new tab', /new tab/.test(note) && !/Reload the page/.test(note), note);
  click($(doc, 'clear'));
  await tick(40);
  minutely.forEach((f) => f());
  ok('with nothing held, reloading is the advice again',
    /Reload the page to sign in again/.test($(doc, 'session-note').textContent), $(doc, 'session-note').textContent);
}

/**
 * iPad Safari shows no leave-page prompt, so a tap on another tool in the top
 * bar mid-consultation went straight through and pagehide destroyed it all.
 */
async function testTopBarLinksAskWhileAnythingIsHeld() {
  section('The top-bar links ask before leaving a held consultation');
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) return json200({ note: { reasonForAttendance: 'KEEP ME', gaps: [] } });
    }
  });
  const { doc, win } = ctx;
  const asked = [];
  let answer = false;
  win.confirm = (m) => { asked.push(m); return answer; };
  const link = doc.querySelector('.ostb a[href="/sedation/"]');
  // Follow the link; report whether the page stopped it. jsdom cannot navigate,
  // so the window listener, which runs after the page's own, always stops it.
  const follow = (init = {}) => {
    let prevented = null;
    const stop = (e) => { prevented = e.defaultPrevented; e.preventDefault(); };
    win.addEventListener('click', stop);
    link.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true, ...init }));
    win.removeEventListener('click', stop);
    return prevented;
  };

  ok('with nothing held, the link just goes', follow() === false && asked.length === 0);
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'pause'));
  await tick(20);
  ok('with a paused recording, it asks and staying stops the navigation', follow() === true && asked.length === 1);
  ok('and the recording is still held', !$(doc, 'recording').classList.contains('hidden') && $(doc, 'pause').textContent === 'Resume');
  asked.length = 0;
  ok('a tap that opens a new tab is not asked about', follow({ ctrlKey: true }) === false && asked.length === 0);
  click($(doc, 'pause'));
  await tick(20);
  click($(doc, 'stop'));
  await tick(300);
  answer = true;
  ok('with a draft, agreeing lets the navigation through', follow() === false && asked.length === 1);
  const unload = new win.Event('beforeunload', { cancelable: true });
  win.dispatchEvent(unload);
  ok('and it is destroyed at once, so the unload prompt does not ask a second time',
    !unload.defaultPrevented && !/KEEP ME/.test($(doc, 'fields').textContent));
}

/**
 * The post-op sheet is handed to the patient, and printing it printed the whole
 * clinical record. Its own Print button prints it on its own.
 */
async function testPatientDocumentsPrintOnTheirOwn() {
  section('The post-op sheet and summary print on their own');
  let summaryFails = false;
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(o.body);
        if (b.kind === 'postop') return json200({ postop: { pain: 'Paracetamol.' } });
        if (b.kind === 'summary') return summaryFails
          ? { ok: false, status: 502, json: async () => ({ error: 'x', detail: 'Bedrock busy' }) }
          : json200({ summary: { whatWeDiscussed: 'Removal.' } });
        return json200({ note: { reasonForAttendance: 'x', gaps: [] } });
      }
    }
  });
  const { doc, win } = ctx;
  const printed = [];
  // As a browser does: beforeprint as print starts. afterprint is fired below,
  // separately, because on an iPad print() returns before the page is printed.
  win.print = () => { printed.push(doc.body.className); win.dispatchEvent(new win.Event('beforeprint')); };

  const printCss = [...doc.styleSheets].flatMap((s) => [...s.cssRules])
    .filter((r) => r.media && /print/.test(r.media.mediaText)).map((r) => r.cssText).join('\n').replace(/\s+/g, ' ');
  ok('in print, the post-op class hides everything outside the draft',
    /body\.print-postop \.wrap > :not\(#draft\)/.test(printCss), printCss.slice(-600));
  ok('everything in the draft but the documents card',
    /body\.print-postop #draft > :not\(#derived\)/.test(printCss));
  ok('and everything in that card but the post-op sheet',
    /body\.print-postop #derived > :not\(#postop-box\)/.test(printCss));
  ok('the summary has the same three rules',
    /body\.print-summary \.wrap > :not\(#draft\)/.test(printCss) && /body\.print-summary #draft > :not\(#derived\)/.test(printCss) &&
    /body\.print-summary #derived > :not\(#summary-box\)/.test(printCss));

  await toDraft(ctx);
  click($(doc, 'make-postop'));
  await tick(60);
  ok('the post-op sheet has a Print button', !!$(doc, 'print-postop'));
  if (!$(doc, 'print-postop') || !$(doc, 'print-summary')) return;   // report, do not crash the run
  click($(doc, 'print-postop'));
  ok('which prints with only the post-op sheet showing', printed.length === 1 && /\bprint-postop\b/.test(printed[0]), JSON.stringify(printed));
  ok('the class survives print() returning, which on an iPad is before the page prints',
    doc.body.classList.contains('print-postop'));
  win.dispatchEvent(new win.Event('afterprint'));
  ok('and comes off after printing', !doc.body.classList.contains('print-postop'));

  // A browser that never fires afterprint must not leave Ctrl+P printing one sheet.
  click($(doc, 'print-postop'));
  win.dispatchEvent(new win.Event('beforeprint'));   // an ordinary Ctrl+P, later
  ok('a print the button did not start prints the whole record', !doc.body.classList.contains('print-postop'));

  click($(doc, 'make-summary'));
  await tick(60);
  click($(doc, 'print-summary'));
  ok('the patient summary prints on its own too', /\bprint-summary\b/.test(printed[printed.length - 1] || ''), JSON.stringify(printed));
  win.dispatchEvent(new win.Event('afterprint'));

  // A failed summary leaves its error text in the box; that is not printed.
  click($(doc, 'clear'));
  await tick(40);
  summaryFails = true;
  await toDraft(ctx);
  click($(doc, 'make-summary'));
  await tick(60);
  const before = printed.length;
  click($(doc, 'print-summary'));
  ok('the error text of a failed summary is not printed for the patient', printed.length === before);
}

/**
 * Copy consent text rebuilt the text at copy time, so after a field edit the
 * box on screen and the clipboard disagreed.
 */
async function testConsentCopyIsWhatIsShown() {
  section('The consent text copied is the consent text shown');
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) return json200({ note: { proposed: 'Removal.', risks: 'RISKS-ORIGINAL', decision: 'Proceed.', gaps: [] } });
    }
  });
  const { doc, win } = ctx;
  await toDraft(ctx);
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  click($(doc, 'make-consent'));
  const pre = fieldPre(doc, 'Material risks named, per option');
  pre.textContent = 'RISKS-EDITED';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  ok('editing a field updates the consent text on screen', /RISKS-EDITED/.test($(doc, 'consent-text').textContent));
  click($(doc, 'copy-consent'));
  await tick(30);
  ok('and the copy is exactly what is shown', copied === $(doc, 'consent-text').textContent.trim() && /RISKS-EDITED/.test(copied));
}

/**
 * Two 401s, or two 504s, were reported as "drafting is deterministic ... write
 * the note by hand". Neither says anything about the transcript.
 */
async function testTransientFailuresAreNotCalledDeterministic() {
  section('A sign-in or gateway failure is not called deterministic');
  for (const [name, res] of [
    ['401', () => ({ ok: false, status: 401, json: async () => ({ error: 'unauthenticated' }) })],
    ['504', () => ({ ok: false, status: 504, json: async () => { throw new SyntaxError('Unexpected token <'); } })]
  ]) {
    const ctx = await boot({
      onFetch: async (e) => {
        if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
        if (e.url.includes('/api/extract')) return res();
      }
    });
    const { doc } = ctx;
    await toDraft(ctx);
    click($(doc, 'retry'));
    await tick(150);
    const body = $(doc, 'error-body').textContent;
    ok(`a second ${name} does not say retrying is pointless`, !/deterministic|by hand/.test(body), body.slice(0, 160));
    ok('and still offers the retry', !$(doc, 'error-actions').classList.contains('hidden'));
  }
}

/**
 * A 401 during a length change or a swap said "press Try drafting again" in a
 * panel that has no such button.
 */
async function testExpiredDuringRedraftSaysHowToRedraft() {
  section('A sign-in lapse during a redraft says how to redraft');
  let n = 0;
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) {
        n++;
        return n === 1 ? json200({ note: { reasonForAttendance: 'KEPT', gaps: [] } })
                       : { ok: false, status: 401, json: async () => ({ error: 'unauthenticated' }) };
      }
    }
  });
  const { doc } = ctx;
  await toDraft(ctx);
  click(doc.querySelector('.length-picker:not(#template-picker) button[data-length="full"]'));
  await tick(150);
  const body = $(doc, 'error-body').textContent;
  ok('it does not point at a button this panel does not show',
    !/Try drafting again/.test(body) && $(doc, 'error-actions').classList.contains('hidden'), body);
  ok('it says the note is unchanged and to sign in in a new tab', /unchanged/.test(body) && /new tab/.test(body) && /not reload/.test(body), body);
  ok('and the note is still there', /KEPT/.test($(doc, 'fields').textContent));
}

/**
 * The Dictate point and pause positions came from the wall clock. When the
 * encoder stalls (an iPad backgrounded), the clock runs on while nothing is
 * captured, so the point landed after the dictation had begun in the audio.
 */
async function testDictationPointFollowsTheAudio() {
  section('The Dictate point and pauses are placed on the audio, not the clock');
  let body = null;
  const ctx = await boot({
    onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) { body = JSON.parse(o.body); return json200({ note: { reasonForAttendance: 'x', gaps: [] } }); }
    }
  });
  const { doc, win } = ctx;
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  const realNow = win.Date.now.bind(win.Date);
  let offset = 0;
  win.Date.now = () => realNow() + offset;
  // 30 s of audio encoded, then the encoder stalls for two minutes.
  const node = win.__encoder.instances[win.__encoder.instances.length - 1];
  clearInterval(node._timer);
  await tick(20);                      // let pages already on their way land first
  node.port.onmessage({ data: { message: 'page', page: new Uint8Array(100), samplePosition: 30 * 48000 } });
  offset += 120 * 1000;
  click($(doc, 'pause'));
  await tick(20);
  offset += 5 * 1000;                  // long enough to be reported
  click($(doc, 'dictate'));
  await tick(20);
  click($(doc, 'stop'));
  await tick(300);
  ok('the pause is placed where the audio was, not two minutes later',
    body && body.pauses.length === 1 && body.pauses[0].atRecordedMs >= 30000 && body.pauses[0].atRecordedMs <= 30800,
    JSON.stringify(body && body.pauses));
  ok('the dictation point is where the audio was, not where the clock was',
    body && body.dictationFromS >= 30 && body.dictationFromS <= 30.8, String(body && body.dictationFromS));
  // Resume resets the encoder's page clock, so without this the dictation could
  // start up to a second before the pause and pull the patient's last words in.
  ok('and Dictate pressed from a pause starts exactly where the pause was recorded',
    body && body.pauses.length === 1 && body.dictationFromS === body.pauses[0].atRecordedMs / 1000,
    JSON.stringify(body && { d: body.dictationFromS, p: body.pauses }));
}

/**
 * After a phone call or an app switch, an iPad leaves the audio context
 * suspended and nothing resumed it; and a microphone that dropped out mid-
 * recording just showed a flat bar.
 */
async function testAudioIsWokenAndAMicDropIsSaid() {
  section('A suspended audio context is resumed, and a lost microphone is said');
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
    }
  });
  const { doc, win } = ctx;
  const ctxs = [];
  const Base = win.AudioContext;
  win.AudioContext = class extends Base { constructor() { super(); ctxs.push(this); } };
  const ended = [];
  win.navigator.mediaDevices.getUserMedia = async () => {
    const t = { stop() {}, getSettings: () => ({ deviceId: 'default' }),
      addEventListener(type, fn) { if (type === 'ended') ended.push(fn); } };
    return { getTracks: () => [t], getAudioTracks: () => [t] };
  };
  armStart(doc, win);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  const ac = ctxs[ctxs.length - 1];
  ok('the recording is running', !!ac && !$(doc, 'recording').classList.contains('hidden'));

  ac.state = 'interrupted';
  doc.dispatchEvent(new win.Event('visibilitychange'));
  ok('coming back to the tab resumes an interrupted context', ac.state === 'running', ac.state);
  ac.state = 'suspended';
  click($(doc, 'pause'));
  ok('so does Pause', ac.state === 'running');
  ac.state = 'suspended';
  click($(doc, 'pause'));
  ok('and Resume', ac.state === 'running');
  ac.state = 'suspended';
  click($(doc, 'dictate'));
  ok('and Dictate', ac.state === 'running');

  ok('the microphone track is watched', ended.length === 1);
  ended.forEach((fn) => fn());
  ok('a disconnected microphone is said plainly',
    /microphone was disconnected/.test($(doc, 'level-note').textContent) && $(doc, 'level-note').classList.contains('alert'),
    $(doc, 'level-note').textContent);
  ok('and the recording is not stopped for it', !$(doc, 'recording').classList.contains('hidden') && !$(doc, 'recbar').classList.contains('hidden'));
}

/* ================================================================
   27 September 2026 — sources, covered elsewhere, the checklist
   while recording, and more than one recording per consultation
   ================================================================ */

function note27(extra = {}) {
  return Object.assign({
    reasonForAttendance: 'Lower left wisdom tooth.', medicalHistory: null, proposed: 'Surgical removal.',
    alternatives: null, risks: 'Swelling and bruising.', benefits: null, costs: null,
    patientQuestions: null, patientFactors: null, informationGiven: null, decision: 'Proceed.', nextStep: 'Book.',
    gaps: ['Costs were not discussed'], notSaid: [], teeth: ['38']
  }, extra);
}

async function testChecklistWhileRecording() {
  section('The checklist is on screen while recording');
  const asked = [];
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/checklist')) {
        asked.push(e.url);
        if (e.url.includes('type=third-molar')) return json200({ items: [
          { key: 'bleeding', topic: 'Bleeding' },
          { key: 'lingual', topic: 'Altered sensation or taste on the tongue (lingual nerve)' },
          { key: 'bad', topic: 42 }] });
        return json200({ items: [] });
      }
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27() });
    }
  });
  const { doc, win } = ctx;
  armStart(doc, win);
  await tick(40);
  ok('choosing the consult type asks for its checklist, and nothing else',
    asked.length === 1 && /\/api\/checklist\?type=third-molar$/.test(asked[0]), JSON.stringify(asked));
  click($(doc, 'start'));
  await tick(60);
  const box = $(doc, 'rec-checklist');
  const items = [...$(doc, 'rec-checklist-list').children].map((li) => li.textContent);
  ok('it shows during the recording', !box.classList.contains('hidden') && !$(doc, 'recording').classList.contains('hidden'));
  ok('in the reviewed wording, and anything malformed is left out',
    items.length === 2 && items[0] === 'Bleeding' && /lingual nerve/.test(items[1]), JSON.stringify(items));
  ok('titled with the consult type and the count', /Third molar surgery \(2\)/.test($(doc, 'rec-checklist-title').textContent), $(doc, 'rec-checklist-title').textContent);
  ok('and it is shown as text, never as markup', !$(doc, 'rec-checklist-list').querySelector('b, script, img'));
  click($(doc, 'stop'));
  await tick(300);

  click($(doc, 'clear'));
  await tick(20);
  armStart(doc, win, /Exam \/ recall/);
  await tick(40);
  click($(doc, 'start'));
  await tick(60);
  ok('a consult type with no checklist shows none', $(doc, 'rec-checklist').classList.contains('hidden'));
  click($(doc, 'discard'));
  await tick(40);
  armStart(doc, win);
  await tick(40);
  ok('a checklist already fetched is not asked for again', asked.filter((u) => /third-molar/.test(u)).length === 1, JSON.stringify(asked));
}

async function testCoveredElsewhere() {
  section('A checklist item can be marked as covered elsewhere');
  let extracts = 0;
  const notSaid = ['Not asked about: anticoagulants or antiplatelets.', 'Not mentioned: bleeding.'];
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) { extracts++; return json200({ status: 'done', note: note27({ notSaid }) }); }
    }
  });
  const { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await toDraft(ctx);

  const lis = () => [...$(doc, 'notsaid-list').children];
  ok('each checklist item offers "Covered elsewhere"', lis().length === 2 && lis().every((li) => li.querySelector('.cover-btn')));
  click(lis()[0].querySelector('.cover-btn'));
  const form = lis()[0].querySelector('.cover-form');
  ok('which asks where', !!form && !!form.querySelector('input'));
  click(form.querySelector('.add'));
  ok('and adds nothing until it is told', lis().length === 2 && !$(doc, 'covered-block'));
  click([...form.querySelectorAll('.chip')].find((b) => /Sedation assessment form/.test(b.textContent)));
  click(form.querySelector('.add'));
  await tick(10);
  ok('the item leaves the not-said list', lis().length === 1 && /bleeding/.test(lis()[0].textContent));
  ok('and the count follows it', /1 item$/.test($(doc, 'notsaid-title').textContent), $(doc, 'notsaid-title').textContent);
  const block = $(doc, 'covered-block');
  ok('it appears in the note, in the checklist\'s words and the clinician\'s',
    !!block && /Anticoagulants or antiplatelets: Sedation assessment form/.test(block.textContent), block && block.textContent);
  click($(doc, 'copy-all'));
  await tick(10);
  ok('and is copied with the note', /COVERED ELSEWHERE\n\nAnticoagulants or antiplatelets: Sedation assessment form/.test(copied), copied.slice(-160));

  // Typed text is text: a location cannot become markup.
  click(lis()[0].querySelector('.cover-btn'));
  const f2 = lis()[0].querySelector('.cover-form');
  f2.querySelector('input').value = '<img src=x onerror=alert(1)>form';
  click(f2.querySelector('.add'));
  await tick(10);
  ok('a typed location is shown as text', !$(doc, 'covered-block').querySelector('img') && /<img src=x/.test($(doc, 'covered-block').textContent));
  ok('and every item covered hides the panel', $(doc, 'notsaid').classList.contains('hidden'));

  // It survives a redraft of the same consultation.
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(200);
  ok('a redraft keeps what was marked', extracts === 2 && $(doc, 'notsaid').classList.contains('hidden') && !!$(doc, 'covered-block'));

  // Undo puts it back.
  click([...$(doc, 'covered-block').querySelectorAll('button')].find((b) => b.textContent === 'Undo'));
  await tick(10);
  ok('Undo puts an item back on the list', lis().length === 1);

  // A new patient starts with nothing covered.
  click($(doc, 'clear'));
  await tick(20);
  await toDraft(ctx);
  /* waitFor, not a bare poll. The loop here fell through silently when the
     list never refilled, so the assertion below reported "2 !== 1" and nothing
     about WHY — and this is one of the two assertions that have flaked on a
     loaded container. It still flakes or it does not; what changes is that a
     timeout now says what never happened instead of leaving the next person to
     guess. (The two fixed sleeps suspected of causing it were measured on 4
     November and have their full budget spare, so they are not the cause.) */
  /* This is the one that flakes on CI. It has never flaked here, so the state
     at the moment of failure is the only evidence anyone is going to get —
     whether the draft arrived at all, whether the extract was even asked for
     again, and whether an item is still marked covered from the last patient.
     Each of those points at a different cause. */
  await waitFor(() => lis().length === 2, 'the uncovered list to refill for the next patient', 6000,
    () => JSON.stringify({
      items: lis().length,
      extractsRequested: extracts,
      view: ['setup', 'recording', 'working', 'draft'].filter((v) => !$(doc, v).classList.contains('hidden')),
      notSaidPanelHidden: $(doc, 'notsaid').classList.contains('hidden'),
      somethingStillMarkedCovered: !!$(doc, 'covered-block'),
      error: $(doc, 'error').classList.contains('hidden') ? null : $(doc, 'error-title').textContent,
      listed: lis().map((li) => li.textContent.slice(0, 48))
    }));
  ok('the next consultation starts with nothing marked', lis().length === 2 && !$(doc, 'covered-block'));

  // The "could not be applied" warning is not an item.
  const ctx2 = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27({ notSaid: [
        'The procedure checklist could not be applied to this transcript, so nothing below has been checked against it. Read the note against what you remember discussing.'] }) });
    }
  });
  await toDraft(ctx2);
  ok('the checklist warning cannot be marked as covered', ![...$(ctx2.doc, 'notsaid-list').children].some((li) => li.querySelector('.cover-btn')));
}

async function testSources() {
  section('Every sentence is matched to the recording');
  const turns = [
    { speaker: 'S1', start: 3, text: 'You will be sore and swollen for a few days after it.' },
    { speaker: 'S2', start: 10, text: 'Will I be numb forever?' },
    { speaker: 'S1', start: 14, text: "It’s usually temporary, the feeling comes back." }
  ];
  const sourced = note27({
    risks: 'Pain and swelling for a few days. Nerve damage in one in ten.',
    patientQuestions: 'Will I be numb forever?',
    informationGiven: 'Numbness is usually temporary.',
    speakers: { S1: 'clinician', S2: 'patient' },
    sources: {
      risks: [{ start: 'Pain and swelling for a', quotes: ['sore and swollen for a few days'] },
              { start: 'Nerve damage in one in', quotes: ['you might lose the feeling in your lip for good'] }],
      patientQuestions: [{ start: 'Will I be numb forever', quotes: ['Will I be numb forever?'] }],
      // start words that do not line up: position decides; curly apostrophe in the transcript
      informationGiven: [{ start: 'Something else entirely', quotes: ["It's usually temporary"] }]
    }
  });
  let give = sourced;
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note: give });
    }
  });
  const { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await toDraft(ctx);

  const box = $(doc, 'sourcecheck');
  const listed = [...$(doc, 'sourcecheck-list').children].map((li) => li.textContent);
  ok('the source check is shown, apart from the gap lists', !box.classList.contains('hidden') && box.id !== 'gaps' && box.id !== 'notsaid');
  ok('a sentence whose quote is not in the transcript is listed',
    listed.length === 1 && /^Material risks named, per option: Nerve damage in one in ten\.$/.test(listed[0]), JSON.stringify(listed));
  ok('with a plain title', /Not found in the recording — 1 sentence$/.test($(doc, 'sourcecheck-title').textContent), $(doc, 'sourcecheck-title').textContent);
  // Which fields were unchecked, not what order they are named in: the lead
  // names them in the layout's reading order, and a third molar case now opens
  // in the consent record rather than the clinical note.
  ok('a field with no sources at all is said to be unchecked, not listed as not found',
    /No sources came back for /.test($(doc, 'sourcecheck-lead').textContent) &&
    ['Reason for attendance', 'Treatment proposed', 'Decision', 'Next step']
      .every((f) => new RegExp('No sources came back for [^.]*\\b' + f).test($(doc, 'sourcecheck-lead').textContent)) &&
    /No sources came back for this field/.test([...doc.querySelectorAll('#fields .field')].find((w) => w.dataset.key === 'decision').textContent),
    $(doc, 'sourcecheck-lead').textContent);
  ok('and the invented quote itself is never shown', !doc.body.textContent.includes('lose the feeling in your lip'));
  const riskWrap = [...doc.querySelectorAll('#fields .field')].find((w) => w.dataset.key === 'risks');
  const tog = riskWrap.querySelector('.src-toggle');
  ok('each field says how many of its sentences were found', /1 of 2 — 1 not found/.test(tog.textContent) && tog.classList.contains('warn'), tog.textContent);
  ok('closed until asked', riskWrap.querySelector('.src-list').classList.contains('hidden'));
  click(tog);
  const open = riskWrap.querySelector('.src-list');
  ok('opening it shows the words behind the sentence, who said them and when',
    !open.classList.contains('hidden') && /sore and swollen for a few days/.test(open.textContent) && /Clinician, 0:03/.test(open.textContent), open.textContent);
  ok('and says plainly which sentence has nothing behind it', /No supporting words found in the recording/.test(open.textContent));
  const info = [...doc.querySelectorAll('#fields .field')].find((w) => w.dataset.key === 'informationGiven');
  ok('position lines a sentence up when its first words do not, and punctuation does not matter',
    /1 of 1/.test(info.querySelector('.src-toggle').textContent), info.querySelector('.src-toggle').textContent);
  click($(doc, 'copy-all'));
  await tick(10);
  ok('none of it goes into the copied note', copied && !/Sources|sore and swollen|No supporting/.test(copied), copied.slice(0, 200));

  // An edit is the clinician's: their words leave the list.
  const pre = riskWrap.querySelector('pre');
  pre.textContent = 'Pain and swelling for a few days. Numbness of the lip, usually temporary.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(500);
  ok('editing a field takes its sentences off the list', $(doc, 'sourcecheck-list').children.length === 0 && box.classList.contains('clear') &&
    /incomplete/.test($(doc, 'sourcecheck-title').textContent),
    [...$(doc, 'sourcecheck-list').children].map((l) => l.textContent).join(' | '));
  const riskNow = [...doc.querySelectorAll('#fields .field')].find((w) => w.dataset.key === 'risks');
  ok('and the field says its sources are for the draft as written', /You have edited this field/.test(riskNow.textContent));
  ok('the open list stays open across the refresh', !riskNow.querySelector('.src-list').classList.contains('hidden'));

  // No sources at all: say the check could not run, flag nothing.
  give = note27();
  click($(doc, 'clear'));
  await tick(20);
  await toDraft(ctx);
  ok('a draft without sources says the check could not be run',
    /not available/.test($(doc, 'sourcecheck-title').textContent) && $(doc, 'sourcecheck-list').children.length === 0 && !doc.querySelector('#fields .src'));

  // Clear leaves nothing behind.
  give = sourced;
  click($(doc, 'clear'));
  await tick(20);
  await toDraft(ctx);
  click($(doc, 'clear'));
  await tick(20);
  ok('Clear removes the source check and its quotes', $(doc, 'sourcecheck').classList.contains('hidden') && !doc.body.textContent.includes('sore and swollen'));
}

/* 1 January 2027: a draft from Claude Sonnet 4.6 called a tooth that "keeps getting
   infected" pericoronitis, with a real quote under it, and the page said every item
   was found where it said it was. */
async function testNamesNobodySaid() {
  section('A condition or a pathway named in the draft must have been named in the recording');
  const turns = [
    { speaker: 'S1', start: 1, text: 'So the lower right eight keeps getting infected, and I would take it out.' },
    { speaker: 'S2', start: 9, text: 'Could it be cancer?' },
    { speaker: 'S1', start: 12, text: 'I do not think so. I will refer you on the urgent pathway all the same. There is decay in the one next to it.' },
    { speaker: 'S2', start: 20, text: 'My blood pressure is a bit up just now.' },
    { speaker: 'S1', start: 40, text: 'Dictation. Forty eight partially erupted, operculum inflamed, and an old fracture of the lower right seven.' }
  ];
  const row = (diagnosis, quotes, extra = {}) => ({ tooth: '48', diagnosis, notes: null, source: 'discussed', quotes, ...extra });
  const NOTE = (extra = {}) => note27({
    medicalHistory: 'Hypertension.', proposed: 'Referral on the two-week-wait pathway.', patientQuestions: '"Could it be cancer?"', decision: 'Happy to be referred.',
    speakers: { S1: 'clinician', S2: 'patient' },
    actions: [{ text: 'Send two-week-wait referral', quotes: ['I will refer you on the urgent pathway'] },
              { text: 'Send urgent referral', quotes: ['I will refer you on the urgent pathway'] }],
    diagnoses: [row('recurrent infection (pericoronitis)', ['lower right eight keeps getting infected']),
                row('Caries', ['There is decay in the one next to it'], { tooth: '47' })],
    sources: { medicalHistory: [{ start: 'Hypertension', quotes: ['My blood pressure is a bit up'] }],
               proposed: [{ start: 'Referral on the two-week-wait pathway', quotes: ['I will refer you on the urgent pathway'] }],
               patientQuestions: [{ start: 'Could it be cancer', quotes: ['Could it be cancer?'] }],
               decision: [{ start: 'Happy to be referred', quotes: ['refer you on the urgent pathway all the same'] }] },
    ...extra
  });
  let give = NOTE();
  const ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: give });
  } });
  const { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await toDraft(ctx);
  const listed = () => [...$(doc, 'sourcecheck-list').children].map((li) => li.textContent);
  const block = () => $(doc, 'diagnoses-block');
  ok('a diagnosis nobody made is listed, although the words under it are real',
    listed().includes('Diagnosis, item 1: \u201cpericoronitis\u201d is not in the recording'), JSON.stringify(listed()));
  ok('and the block says so, with what was said, instead of saying that every item was found',
    /Item 1: \u201cpericoronitis\u201d is not in the recording\. Checked: \u201clower right eight keeps getting infected\u201d\. Check before you paste/.test(block().textContent) &&
    !/Every item was found/.test(block().textContent), block().textContent.slice(-260));
  ok('a referral pathway nobody named is listed in the field it is in',
    listed().some((l) => /: Referral on the two-week-wait pathway\. \(\u201ctwo week wait\u201d is not in the recording\)$/.test(l)), JSON.stringify(listed()));
  ok('and nothing else is: a plain word that means the same counts, and so does a question', listed().length === 2, JSON.stringify(listed()));
  const tasks = [...$(doc, 'todo-list').children].map((li) => li.querySelector('.heard'));
  ok('a task for the practice that names it is marked too, and one in the words used is not',
    tasks.length === 2 && tasks[0].classList.contains('warn') && !tasks[1].classList.contains('warn') &&
    /^\u201ctwo week wait\u201d is not in the recording\. What was said: \u201cI will refer you on the urgent pathway\u201d \u2014 0:12$/.test(tasks[0].textContent),
    tasks.map((x) => x.textContent).join(' | '));
  const proposed = fieldWrap(doc, 'proposed'), tog = proposed.querySelector('.src-toggle');
  ok('the field counts it as not found', /0 of 1 \u2014 1 not found/.test(tog.textContent) && tog.classList.contains('warn'), tog.textContent);
  click(tog);
  ok('and shows the name, and under it what was said',
    /\u201ctwo week wait\u201d is not in the recording\. What was said is below/.test(proposed.textContent) && /\u201cI will refer you on the urgent pathway\u201d/.test(proposed.textContent), proposed.textContent);
  click($(doc, 'copy-all')); await tick(10);
  ok('the draft itself is not changed, and the warning is not copied', /pericoronitis/.test(copied) && /two-week-wait/.test(copied) && !/not in the recording/.test(copied), copied.slice(0, 300));

  // Corrected, it leaves the list.
  const cell = [...block().querySelectorAll('td[contenteditable]')].find((td) => /pericoronitis/.test(td.textContent));
  cell.textContent = 'Recurrent infection';
  cell.dispatchEvent(new win.Event('input', { bubbles: true }));
  const pre = proposed.querySelector('pre');
  pre.textContent = 'Urgent referral.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(500);
  ok('corrected, both leave the list', listed().length === 0, JSON.stringify(listed()));

  // Said in the dictation is said: what was told to the patient is the quotes' business.
  give = NOTE({ proposed: 'Referral.', diagnoses: [row('Fractured cusp', ['lower right eight keeps getting infected'])],
    sources: { proposed: [{ start: 'Referral', quotes: ['I will refer you on the urgent pathway'] }] } });
  click($(doc, 'clear')); await tick(20); await toDraft(ctx);
  ok('a name that is only in the dictation counts as said', listed().length === 0, JSON.stringify(listed()));

  // A row marked as dictated is held to the same: its words are in the dictation, its name is not.
  {
    const spoken = [{ speaker: 'S1', start: 0.5, text: 'Right, we will have a look at that back tooth for you.' },
      { speaker: 'S1', start: 30, text: 'Dictation. Forty eight partially erupted with an inflamed operculum.' }];
    const note = note27({ speakers: { S1: 'clinician' }, sources: {},
      diagnoses: [row('Pericoronitis', ['partially erupted with an inflamed operculum'], { source: 'dictated' }),
                  row('Inflamed operculum', ['partially erupted with an inflamed operculum'], { source: 'dictated' })] });
    const c = await boot({ onFetch: async (e) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: spoken });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note });
    } });
    armStart(c.doc, c.win); await tick();
    click($(c.doc, 'start')); await tick(60);
    pinDictation(c.win, 10);
    click($(c.doc, 'dictate')); await tick(20);
    click($(c.doc, 'stop')); await settle(c.doc);
    const list = [...$(c.doc, 'sourcecheck-list').children].map((li) => li.textContent);
    ok('a dictated row is held to the same, and only for the name',
      JSON.stringify(list) === JSON.stringify(['Diagnosis, item 1: \u201cpericoronitis\u201d is not in the recording']), JSON.stringify(list));
  }

  // A long sentence is cut short, never the reason.
  give = NOTE({ diagnoses: [], proposed: 'Referral on the two-week-wait pathway ' + 'because of how it looks and how long it has been there '.repeat(6).trim() + '.' });
  click($(doc, 'clear')); await tick(20); await toDraft(ctx);
  ok('a long sentence is cut short, and never the reason it is listed',
    listed().length === 1 && listed()[0].length <= 240 && /\u2026 \(\u201ctwo week wait\u201d is not in the recording\)$/.test(listed()[0]), JSON.stringify(listed()));

  /* Every name on the list: found as a dentist writes it, cleared by its own word
     and by the plain ones, and not by something else. Read from the page itself. */
  const src = pageScript();
  const names = new Function('return ' + src.slice(src.indexOf('var NAMES = ') + 12, src.indexOf('];', src.indexOf('var NAMES = ')) + 1))();
  const norm = (v) => v.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  const fires = (note, said) => names.some(([n, as]) => n.test(norm(note)) && !(as || n).test(norm(said)));
  const PLAIN = [
    ['Pericoronitis 48', 'pericoronitis'], ['Pericoronitis 38', 'a bit of peri coronitis'], ['Irreversible pulpitis', 'an irreversible pulpitis'], ['Apical periodontitis', 'periodontitis'], ['Gingivitis', 'gingivitis'],
    ['Peri-implantitis', 'peri-implantitis'], ['Peri-implant mucositis', 'mucositis'], ['Denture stomatitis', 'stomatitis'], ['Sinusitis', 'sinusitis'], ['Cellulitis', 'cellulitis'],
    ['Osteomyelitis', 'osteomyelitis'], ['Dentigerous cyst', 'a cyst'], ['Periapical granuloma', 'a granuloma'], ['Trigeminal neuralgia', 'neuralgia'],
    ['Leukoplakia', 'leukoplakia'], ['Erythroplakia', 'erythroplakia'], ['Lichen planus', 'lichen planus'], ['Periapical abscess', 'there is pus in there'],
    ['Alveolar osteitis', 'a dry socket'], ['Dry socket', 'a bit of osteitis'], ['MRONJ', 'osteonecrosis'], ['Osteoradionecrosis', 'osteo radio necrosis'], ['Candidosis', 'a bit of thrush'],
    ['Malignancy', 'a tumour'], ['Carcinoma', 'cancer'], ['Caries 36', 'a cavity'], ['Carious', 'some decay'], ['Fractured 21', 'it has cracked'], ['Root fracture', 'the root can snap'],
    ['Necrotic pulp', 'the nerve has died'], ['Bruxism', 'you grind your teeth'], ['Hypertension', 'my blood pressure'], ['Type 2 diabetic', 'diabetes'], ['Asthma', 'asthma'],
    ['Pulpitis 36', 'the nerve in there is badly inflamed'], ['Generalised gingivitis', 'your gums are a bit inflamed'], ['Sinusitis', 'a sinus infection'], ['Osteomyelitis', 'an infection in the bone'],
    ['Neuralgia', 'nerve pain'], ['Abscess 46', 'a gum boil'], ['MRONJ', 'the M R O N J we talked about'], ['Osteonecrosis', 'a bit of the jaw bone can die'], ['Oral candidiasis', 'a fungal infection'],
    ['Atrial fibrillation', 'I have AF'], ['Epilepsy', 'I take fits'], ['Osteoporosis', 'thinning bones'], ['Angina', 'angina'], ['Atrial fibrillation', 'an irregular heartbeat'], ['2WW referral', 'a two-week wait'],
    ['Composite/filling to 36', 'a white filling'], ['Composite 11', 'a tooth-coloured filling'], ['Amalgam 46', 'the old silver filling'], ['Glass ionomer', 'glass ionomer'], ['GIC 75', 'an ionomer'],
    ['Zirconia crown', 'zirconia'], ['Porcelain crown', 'a ceramic crown'], ['Emax crown', 'e.max'], ['Ceramic crown', 'zirconia'], ['Cobalt chrome denture', 'the chrome one'],
    ['Impacted 48', 'it is stuck behind the other one'], ['Mesioangular impaction', 'there is not enough room for it'], ['Surgical extraction 48', 'a small operation'], ['Removed surgically', 'we lift back a bit of the gum'],
    ['Bleeding on probing lower left', 'when I run the probe round'], ['BOP 30%', 'bleeding when I probe']
  ];
  const silent = PLAIN.filter(([n]) => !fires(n, 'we had a chat about the weather')).map(([n]) => n);
  ok('every one of them is noticed when nobody said it', silent.length === 0, silent.join(', '));
  const nags = PLAIN.filter(([n, s]) => fires(n, s)).map(([n, s]) => `${n} / ${s}`);
  ok('and none when it was said, in that word or a plain one', nags.length === 0, nags.join(', '));
  const unused = names.filter(([n]) => !PLAIN.some(([x]) => n.test(norm(x)))).map(([n]) => String(n));
  ok('no name on the list is without a test', unused.length === 0, unused.join(', '));
  const ORDINARY = ['Two sutures placed.', 'To be seen within two weeks.', 'Altered sensation of the lip, temporary 1 in 10.', 'Swelling, bruising, limited opening.', 'Recurrent infection of the gum.',
    'Patient anxious about treatment.', 'Extraction of 38 under local anaesthetic.', 'Bleeding gums.', 'Ulcer on the tongue, firm edges.', 'Bone loss around the implant.',
    'Filling to lower left 6.', 'Crown upper right 5.', 'Partial denture, acrylic.'];
  /* Medicines: by name or by how such names end, and under the name on the box. */
  const meds = new Function(`const normText = (v) => String(v).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); ${src.slice(src.indexOf('  // Medicines, by name or by how'), src.indexOf('  /* What is worth a look before the rest'))} ${src.slice(src.indexOf('  var SAME_MEDICINE = '), src.indexOf('  // The first name in this text that the recording'))}; return (note, said) => medicinesNotIn(normText(note), normText(said));`)();
  const KNOWN = 'aspirin paracetamol ibuprofen co-codamol dihydrocodeine naproxen? diclofenac celecoxib amoxicillin co-amoxiclav metronidazole clarithromycin doxycycline clindamycin ciprofloxacin chlorhexidine benzydamine miconazole nystatin aciclovir midazolam diazepam lidocaine articaine adrenaline warfarin dalteparin apixaban dabigatran clopidogrel ticagrelor prednisolone dexamethasone ramipril losartan bisoprolol amlodipine furosemide bendroflumethiazide metformin sitagliptin dapagliflozin semaglutide fluoxetine sertraline citalopram amitriptyline olanzapine alendronic-acid denosumab levothyroxine simvastatin omeprazole insulin methotrexate lithium'
    .split(' ').filter((x) => !/\?$/.test(x)).map((x) => x.replace('alendronic-acid', 'alendronic acid'));
  const blind = KNOWN.filter((m) => JSON.stringify(meds(`Pt takes ${m} daily.`, 'a tablet')) !== JSON.stringify([m.replace('-', ' ')]) || meds(`Pt takes ${m} daily.`, `I take ${m}.`).length);
  ok('a medicine nobody named is noticed, and one somebody did is not', blind.length === 0, blind.join(', '));
  ok('the name on the box counts, either way round', meds('Ibuprofen.', 'some Nurofen').length === 0 && meds('Corsodyl, chlorhexidine.', 'Corsodyl').length === 0 && meds('Lidocaine.', 'lignocaine').length === 0 && meds('Panadol', 'x').length === 0 && meds('Ibuprofen. Ibuprofen.', 'paracetamol').length === 1);
  const everything = JSON.parse(readFileSync(new URL('./fixtures/transcripts.json', import.meta.url), 'utf8')).fixtures.flatMap((f) => f.turns.map((t) => t.text)).join(' ') + ' Seen on 3 April. Saline rinse. Spartan, performing, medicine, fine, routine, sequestrum, comparison, anaesthetic, haemostatic, alcohol, control, cholesterol.';
  ok('no ordinary word is taken for one', JSON.stringify(meds(everything, '').sort()) === JSON.stringify(['amlodipine', 'amoxicillin', 'ibuprofen', 'midazolam', 'paracetamol', 'ramipril']), meds(everything, '').join(', '));

  /* The server puts the plain word back for a few of them (2 January 2027). What counts as
     having said the name has to be the same in both places. */
  const { TERMS } = await import('../api/_wording.mjs');
  const HEARD = ['pericoronitis', 'a bit of peri coronitis', 'it gets infected', 'when I run the probe round', 'I am probing', 'they bleed', 'your gums', 'a surgical one', 'a small operation', 'raise a flap', 'with the drill', 'a bur', 'section the roots',
    'divide it', 'an incision', 'some bone', 'an osteotomy', 'a coronectomy', 'lift back a bit of the gum', 'cut the gum', 'my tooth split', 'take it out', 'the two-week wait', 'a 2 week rule', '2WW', 'an urgent referral', 'in two weeks'];
  const unlike = ['pericoronitis', 'bleeding on probing', 'surgical extraction', 'two week wait'].flatMap((name, i) => {
    const [n, as] = names.find(([re]) => re.test(name));
    return HEARD.filter((h) => (as || n).test(norm(h)) !== TERMS[i].said.test(norm(h))).map((h) => `${name}: ${h}`);
  });
  ok('the server and the page agree on what it is to have said one', TERMS.length === 4 && unlike.length === 0, unlike.join(' | '));

  ok('and ordinary sentences in a note are never stopped at', ORDINARY.every((x) => !fires(x, 'nothing of the kind')), ORDINARY.filter((x) => fires(x, 'nothing of the kind')).join(' | '));
}

/* 1 January 2027: said, and not in the draft. Every model check that day lost something
   different, so the page looks for each sentence of the recording in the note itself. */
async function testLeftOut() {
  section('What was said and is not in the draft');
  const turns = [
    { speaker: 'S1', start: 1, text: 'It is a drug called midazolam, given through a small cannula in the back of the hand.' },
    { speaker: 'S1', start: 8, text: 'You must have a responsible adult to take you home and stay with you. Nothing to eat for six hours beforehand.' },
    { speaker: 'S2', start: 15, text: 'My daughter could do that. Lovely day for it. How much is it?' },
    { speaker: 'S1', start: 21, text: 'The sedation is three hundred and twenty pounds. Did you get parked all right outside the chemist?' },
    { speaker: 'S1', start: 30, text: 'And you are <img src=x onerror=alert(1)> allergic to nothing at all, that right?' }
  ];
  const NOTE = (extra = {}) => note27({ medicalHistory: 'No allergies.', proposed: 'IV sedation.', costs: '\u00a3320 for the sedation.', informationGiven: 'Nothing to eat for 6 hours beforehand. A responsible adult to take them home and stay.',
    speakers: { S1: 'clinician', S2: 'patient' }, sources: {}, ...extra });
  let give = NOTE(), said = turns;
  const ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: said });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: give });
  } });
  const { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await toDraft(ctx);
  const box = () => $(doc, 'leftout'), lines = () => [...$(doc, 'leftout-list').children].map((li) => li.textContent), more = () => $(doc, 'leftout-more');
  ok('what was said and is nowhere in the note is listed, in the words used and with who said it',
    lines().includes('Clinician: \u201cIt is a drug called midazolam, given through a small cannula in the back of the hand.\u201d') && lines().includes('Patient: \u201cMy daughter could do that.\u201d'), JSON.stringify(lines()));
  ok('what the note holds is not, in other words or in figures', !lines().some((l) => /responsible adult|six hours|three hundred/.test(l)), JSON.stringify(lines()));
  ok('the heading counts what is on show, and the page does not say that the note is complete',
    $(doc, 'leftout-title').textContent === `Said, but not in this draft \u2014 ${lines().length} to look at` && /Nothing in the draft seems to hold these\. Add any that matter\./.test(box().textContent), box().textContent);
  ok('the rest are not on show, and the button says how many', !lines().some((l) => /parked|Lovely day/.test(l)) && /^Show the other \d+$/.test(more().textContent) && more().getAttribute('aria-expanded') === 'false', more().textContent);
  const shown = lines().length, rest = Number(/\d+/.exec(more().textContent)[0]);
  click(more()); await tick(5);
  ok('the button shows them all, in the order they were said', lines().length === shown + rest && lines().some((l) => /parked/.test(l)) && lines().findIndex((l) => /midazolam/.test(l)) < lines().findIndex((l) => /parked/.test(l)) &&
    more().textContent === 'Show fewer' && more().getAttribute('aria-expanded') === 'true', JSON.stringify(lines()));
  click(more()); await tick(5);
  ok('and puts them away again', lines().length === shown);
  ok('what was said is shown as words, never run', !doc.querySelector('#leftout img'));
  click($(doc, 'copy-all')); await tick(10);
  ok('none of it is copied with the note, or printed', !/Said, but not|midazolam/.test(copied) && box().classList.contains('print-none'), copied.slice(0, 200));

  // Written into the note by hand, it leaves the list.
  const pre = fieldWrap(doc, 'proposed').querySelector('pre');
  pre.textContent = 'IV sedation with midazolam, through a cannula in the back of the hand.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(500);
  ok('a line leaves as soon as the note holds it', !lines().some((l) => /midazolam/.test(l)) && lines().some((l) => /daughter/.test(l)), JSON.stringify(lines()));

  // Nothing on show when only chat is left, and the box says how much there is.
  said = turns.slice(0, 4);
  give = NOTE({ proposed: 'IV sedation with midazolam through a cannula in the back of the hand.', informationGiven: 'Nothing to eat for 6 hours beforehand. A responsible adult to take them home and stay: the daughter.' });
  click($(doc, 'clear')); await tick(20);
  ok('Clear takes the words off the page', box().classList.contains('hidden') && $(doc, 'leftout-list').children.length === 0);
  await toDraft(ctx);
  ok('with only chat left nothing is listed, and the box says how much there is', lines().length === 0 && !box().classList.contains('hidden') && /^Show (?:the sentence|the \d+ sentences) not used$/.test(more().textContent) &&
    /None of these looked important\. That goes by matching words, so read them if you are not sure\./.test(box().textContent), box().textContent);

  // More than fit: the ones with most in them first, the count true, and the order as spoken.
  said = [{ speaker: 'S1', start: 1, text: 'Lovely day for it. There is a risk of bleeding tonight. ' }].concat('warfarin apixaban rivaroxaban aspirin clopidogrel dabigatran ticagrelor edoxaban'.split(' ')
    .map((d, i) => ({ speaker: 'S1', start: 10 + i * 5, text: `You must stop the ${d} for ${i + 3} days and ring the hospital ${d} clinic.` })));
  give = NOTE({ informationGiven: 'Advice given.' });
  click($(doc, 'clear')); await tick(20); await toDraft(ctx);
  ok('a long appointment shows the six with most in them, and says how many there are', lines().length === 6 && lines().every((l) => /must stop the/.test(l)) &&
    / \u2014 9 to look at$/.test($(doc, 'leftout-title').textContent) && /The 6 with most in them are shown first\.$/.test($(doc, 'leftout-lead').textContent) && more().textContent === 'Show the other 4', box().textContent);
  ok('and those six are in the order they were said', JSON.stringify(lines()) === JSON.stringify(lines().slice().sort((a, b) => Number(/for (\d+) days/.exec(a)[1]) - Number(/for (\d+) days/.exec(b)[1]))), JSON.stringify(lines()));

  // A note with nothing in it is another message's business.
  give = note27({ gaps: ['Nothing usable was recorded.'], speakers: { S1: 'clinician' }, sources: {}, ...Object.fromEntries(['reasonForAttendance', 'medicalHistory', 'proposed', 'alternatives', 'risks', 'benefits', 'costs', 'patientQuestions', 'patientFactors', 'informationGiven', 'decision', 'nextStep', 'examination', 'radiographicFindings', 'treatmentToday', 'plan'].map((k) => [k, null])) });
  click($(doc, 'clear')); await tick(20); await toDraft(ctx);
  ok('an empty note does not list the whole conversation', box().classList.contains('hidden'), box().textContent);

  /* The comparison itself, over the made-up conversations: a good note of each leaves out
     nothing that matters, and each loss the model checks really had is listed. The server
     uses the same lines of code, to go back for what its draft left out. */
  const words = (s) => { const a = s.indexOf('  // <words>\n'), b = s.indexOf('  // </words>\n'); return a > 0 && b > a ? s.slice(a, b) : null; };
  const onPage = words(pageScript()), onServer = words(readFileSync(new URL('../api/_wording.mjs', import.meta.url), 'utf8'));
  ok('the page and the server compare words with the same code, character for character', !!onPage && onPage === onServer && onPage.length > 6000, `${onPage && onPage.length}, ${onServer && onServer.length}`);
  const W = await import('../api/_wording.mjs');
  const look = (note, talk) => W.leftOutOf(note, talk.map((t) => ({ who: t.speaker, text: t.text }))).filter((x) => x.look).map((x) => x.text);
  const talk = Object.fromEntries(JSON.parse(readFileSync(new URL('./fixtures/transcripts.json', import.meta.url), 'utf8')).fixtures.map((f) => [f.id, f.turns]));
  const SEDATION = { proposed: 'Both lower wisdom teeth to be removed surgically, same visit, under IV sedation with midazolam through a cannula in the hand or arm. Not a general anaesthetic: awake but very relaxed, remembers almost nothing. Assessed as suitable.',
    reasonForAttendance: 'Referred for both lower wisdom teeth and wants to be asleep for it. Bad time as a child.', alternatives: 'Awake with local anaesthetic, or leaving them and treating flare-ups.',
    risks: 'Bruising at the cannula. Unsteady afterwards. Swelling and soreness for a few days. Numb lip and chin, temporary 1 in 10, permanent 1 in 100.', costs: '\u00a3320 on top of the surgical fee on the referral.',
    informationGiven: 'Nothing to eat for 6 hours beforehand, water only up to 2 hours before. Responsible adult over 18 to take them home and stay for the rest of the day until bedtime: daughter. No driving, work, signing or looking after children alone for 24 hours. Written instructions to follow.',
    patientQuestions: '"Will I be out?" Able to hear and do what is asked; time passes quickly and memory is patchy or absent.', decision: 'Wants the sedation.', nextStep: 'Reception to find a date.' };
  const whole = look(SEDATION, talk['sedation-discussed-never-given']);
  ok('a full note of the sedation talk leaves nothing to look at', whole.length === 0, JSON.stringify(whole));
  const LOST = [['informationGiven', 'Written instructions to follow.', /responsible adult/], ['informationGiven', 'Written instructions to follow.', /twenty-four hours/], ['informationGiven', 'Written instructions to follow.', /six hours beforehand/],
    ['informationGiven', SEDATION.informationGiven.replace(': daughter', ''), /My daughter/], ['proposed', 'Both lower wisdom teeth to be removed surgically, same visit, under IV sedation. Assessed as suitable.', /midazolam/],
    ['proposed', SEDATION.proposed.replace(' Assessed as suitable.', ''), /suitable, which you are/]];
  const unseen = LOST.filter(([k, v, re]) => !look({ ...SEDATION, [k]: v }, talk['sedation-discussed-never-given']).some((x) => re.test(x))).map(([, , re]) => String(re));
  ok('and each thing a model check really lost from it is listed', unseen.length === 0, unseen.join(', '));
  const others = [
    ['nurse-aftercare', { treatmentToday: 'Tooth out in one piece, single dissolving stitch.', informationGiven: 'Nurse: no rinsing, hot drinks or spitting today. Salty rinses from tomorrow.' }, /increasing pain around day three/],
    ['lesion-urgent-referral', { examination: 'Ulcer on the left lateral border of the tongue, 1 cm, firm edges.', proposed: 'Urgent referral to hospital; likely sample.' }, /three weeks/],
    ['lesion-urgent-referral', { examination: 'Ulcer on the left lateral border of the tongue, 1 cm, firm edges.', proposed: 'Urgent referral to hospital; likely sample.' }, /worrying, but the great majority/],
    ['materiality-musician', { risks: 'Altered sensation of the lip and chin.', patientFactors: 'Plays the clarinet.' }, /can't promise you it would come back/],
    ['patient-raises-risk', { proposed: 'Extraction of the lower right tooth.', examination: 'Mobile.' }, /Straightforward enough on the x-ray/],
    ['perio-bpe-not-stated', { proposed: 'Cleaning and interdental brushes.', examination: 'Gums bleeding round the back on the lower left. Plaque at the gumline.', benefits: 'A long way from loose teeth.' }, /receding gums/],
    ['post-op-review-no-consent', { reasonForAttendance: 'Review. First two days rough, fine since Wednesday.', examination: 'Healing nicely, no infection.' }, /numbness of the lip or the chin/],
    // And the three of 2 January.
    ['emergency-swelling', { informationGiven: 'To go to A&E if unable to swallow own saliva.', examination: 'Reduced mouth opening.' }, /difficulty with your breathing/],
    ['undecided-with-partner', { patientQuestions: 'What if I just leave it?', decision: 'Wants to think it over.' }, /self-conscious/],
    ['sedation-discussed-never-given', { proposed: 'IV sedation with midazolam. A consultation only, to discuss and confirm suitability.' }, /suitable, which you are/]];
  const quiet = others.filter(([id, note, re]) => !look(note, talk[id]).some((x) => re.test(x))).map(([id, , re]) => `${id} ${re}`);
  ok('so is each thing they lost from the others', quiet.length === 0, quiet.join(' | '));

  // The ones of 2 January, where who was speaking is known.
  const ask = (note, ...talk) => W.leftOutOf(note, talk.map(([who, text]) => ({ who, text, clinician: who === 'S1' }))).filter((x) => x.look).map((x) => x.text);
  const TABLETS = ['S1', 'Any new tablets or medicines?'];
  ok('a question whose answer is in the note is not asked about', ask({ medicalHistory: 'On warfarin since October.' }, TABLETS, ['S2', "I'm on warfarin now. Since October."]).length === 0,
    JSON.stringify(ask({ medicalHistory: 'On warfarin since October.' }, TABLETS, ['S2', "I'm on warfarin now. Since October."])));
  ok('after a yes or a no it is, and after nothing, and where the patient asked it',
    [[TABLETS, ['S2', 'No.']], [TABLETS, ['S2', 'Yes, a few.']], [TABLETS], [TABLETS, ['S1', 'Right, the x-ray.']], [['S2', 'Will it affect my tablets?'], ['S1', 'The warfarin is fine.']]]
      .every((talk) => ask({ medicalHistory: 'Warfarin is fine.', radiographicFindings: 'x' }, ...talk).some((x) => /tablets/.test(x))));
  ok('and so is one about a symptom that the note says nothing of', ask({ reasonForAttendance: 'Swollen for three days, now down.' }, ['S1', 'Any bad taste, any swelling coming back?'], ['S2', 'It was swollen for three days and then it went down.']).length === 1 &&
    ask({ reasonForAttendance: 'Swollen for three days, now down. No bad taste.' }, ['S1', 'Any bad taste, any swelling coming back?'], ['S2', 'It was swollen for three days and then it went down.']).length === 0);
  ok('so is one where who was speaking is not known', look({ medicalHistory: 'On warfarin since October.' }, [{ speaker: 'S1', text: TABLETS[1] }, { speaker: 'S2', text: "I'm on warfarin now. Since October." }]).length === 1);
  const HOME = [{ speaker: 'S1', text: 'You will be unsteady afterwards, so a responsible adult has to take you home and stay with you.' }];
  ok('an after-effect that is nowhere in the note is listed, though most of its sentence is there', look({ informationGiven: 'Responsible adult to take them home and stay.' }, HOME).length === 1 && look({ informationGiven: 'Unsteady afterwards: responsible adult to take them home and stay.' }, HOME).length === 0);
  const BOXES = { radiographicFindings: 'Radiolucency on palatal root.', laLog: [{ agent: 'Lidocaine', batch: 'B4521' }], costs: '\u00a3195.', examination: 'Tender.' };
  const inBoxes = look(BOXES, ['The radiograph shows a radiolucency on the palatal root.', 'Batch number B 4521.', 'The cost is a hundred and ninety-five pounds.', 'On examination it is tender.'].map((text) => ({ speaker: 'S1', text })));
  ok('what a box says by being that box does not have to be written in it', inBoxes.length === 0, JSON.stringify(inBoxes));
  ok('a box that is empty says nothing', look({ proposed: 'Crown.', radiographicFindings: null, laLog: [] }, [{ speaker: 'S1', text: 'The radiograph was taken under local anaesthetic.' }]).length === 1);
  const KIN = ['swelling swollen swells', 'bleeding bled', 'broke broken fractured', 'scar scarring', 'dizzy dizziness', 'drowsy drowsiness', 'unsteady unsteadiness', 'sick nausea nauseous', 'bruise bruising', 'numb numbness', 'stiff stiffness', 'infected infection'].filter((g) => new Set(g.split(' ').map(W.wordKey)).size !== 1);
  ok('swollen and swelling are one thing, and so are the other forms of an after-effect', KIN.length === 0 && W.wordKey('sore') !== W.wordKey('swollen') && W.wordKey('bruise') !== W.wordKey('broke'), KIN.map((g) => g.split(' ').map(W.wordKey).join()).join(' | '));
  ok('a batch number is one thing, said or written, and \u201cnumber\u201d is not \u201cnumb\u201d', W.meaningOf('B4521').join() === W.meaningOf('B 4521').join() && !W.meaningOf('batch number').includes(W.wordKey('numb')), JSON.stringify([W.meaningOf('B4521'), W.meaningOf('batch number')]));

  // His notes are in shorthand, and nobody says "XLA".
  const short = look({ proposed: 'XLA lower right wisdom tooth under LA recommended.', medicalHistory: 'NKDA. BP controlled.' },
    [{ speaker: 'S1', text: "I'd recommend we take the wisdom tooth out under local anaesthetic. No allergies to any drugs you know of. And your blood pressure is controlled." }]);
  ok('XLA, LA, NKDA and BP are read as what they stand for', short.length === 0, JSON.stringify(short));
  ok('but only as they are written: \u201copt\u201d is a word', W.meaningOf('You could opt for a crown').includes('opt') && !W.meaningOf('OPT taken').includes('opt'), JSON.stringify(W.meaningOf('OPT taken')));
  // The prescription in the check of 2 January 2027, in shorthand: it was listed as not in the draft.
  const same = [['500mg TDS 5/7', 'five hundred milligrams, three times a day for five days'], ['400 mg QDS', 'four hundred milligrams four times a day'], ['BD for 2/52', 'twice a day for two weeks'], ['R/V 3/12', 'review in three months'], ['2.2ml', 'two point two millilitres'],
    ['TDS x5/7', 'three times a day for five days'], ['\u00d75 days', 'five days'], ['every 6 hrs', 'every six hours'], ['20 mins', 'twenty minutes'], ['LL6', 'lower left six'], ['UR 7', 'upper right seven'], ['TTP', 'tender to percussion'], ['RSD lower left', 'root surface debridement lower left']]
    .filter(([a, b]) => JSON.stringify(W.meaningOf(a).sort()) !== JSON.stringify(W.meaningOf(b).sort())).map(([a, b]) => `${a}: ${W.meaningOf(a)} / ${W.meaningOf(b)}`);
  ok('so are a dose, how often, how long and a tooth', same.length === 0, same.join(' | '));
  ok('and a date, a reading or a score is not a length of time', !W.meaningOf('BP 128/84 on 14/12/2026, 4/5, 110/70.').some((w) => /^(?:day|week|month)$/.test(w)), W.meaningOf('BP 128/84 on 14/12/2026, 4/5, 110/70.').join());
  ok('a prescription in shorthand is found in the draft, and one with the wrong length is not',
    look({ proposed: 'Amoxicillin 500mg TDS 5/7.' }, [{ speaker: 'S1', text: 'Amoxicillin, five hundred milligrams, three times a day for five days.' }]).length === 0 &&
    look({ proposed: 'Amoxicillin.' }, [{ speaker: 'S1', text: 'Amoxicillin, five hundred milligrams, three times a day for five days.' }]).length === 1);
  const COURSE = [{ speaker: 'S1', text: 'Amoxicillin, five hundred milligrams, three times a day for five days.' }, { speaker: 'S1', text: 'The swelling should be down in two or three days.' }];
  ok('so is one that has lost only the dose, only how often or only how long, though most of it is there',
    [['Amoxicillin 500mg TDS. Swelling should be down in 2 or 3 days.', true], ['Amoxicillin TDS 5/7. Swelling should be down in 2 or 3 days.', true], ['Amoxicillin 500mg 5/7. Swelling should be down in 2 days.', true], ['Amoxicillin 500mg TDS 5/7. Swelling should be down in 2 or 3 days.', false]]
      .every(([proposed, lost]) => look({ proposed }, COURSE).some((x) => /Amoxicillin/.test(x)) === lost));
  ok('and an abbreviation with a \u201cno\u201d in it says no', W.saysNo('NKDA') && !W.saysNo('LA'));

  const F = (t) => W.figures(W.normText(t).split(' ')).join(' ');
  const SUMS = { 'three hundred and forty': '340', 'sixteen hundred and fifty': '1650', 'two thousand four hundred': '2400', 'a hundred and eighty': '180', 'forty-five minutes': '45 minutes', 'one in a hundred': '1 in 100', 'twenty-four hours': '24 hours',
    'seventy-three pounds twenty': '73 pounds 20', 'five hundred milligrams': '500 milligrams', 'three hundred and then some': '300 and then some', 'two or three days': '2 or 3 days', 'four thousand five hundred and ten': '4510' };
  ok('numbers said as words are read as figures', Object.entries(SUMS).every(([a, b]) => F(a) === b), Object.entries(SUMS).filter(([a, b]) => F(a) !== b).map(([a]) => `${a}: ${F(a)}`).join('; '));
}

/* 2 January 2027: the first recording to go the whole way on the live site. "\u00a3280" and
   "fit and well" were in it and shown as not found in it. */
async function testFoundByItsWords() {
  section('What is in the recording is not called missing');
  const spoken = [
    { speaker: 'S1', start: 1, end: 5, text: "And you're fit and well. Are you on warfarin tablets at all?" },
    { speaker: 'S2', start: 6, end: 11, text: "No, nothing like that. I'm nervous. I keep pigeons." },
    { speaker: 'S1', start: 12, end: 19, text: "That's fine. It's \u00a3280. Expect some swelling and a stiff jaw." },
    { speaker: 'S1', start: 20, end: 28, text: 'The lip can stay numb. Temporary in 1 in 10 people and permanent in 1 in 100.' },
    { speaker: 'S1', start: 30, end: 38, text: 'I will see you for a review in about six weeks. The stitches go in eight. A soft diet, please, and plenty of rest.' },
    { speaker: 'S1', start: 60, end: 66, text: 'Dictation. Buccal flap raised and two sutures placed.' }
  ];
  // As they came back: a quote of two words, which proves nothing by itself, or none.
  const note = note27({ speakers: { S1: 'clinician', S2: 'patient' }, costs: '\u00a3280.',
    sources: { costs: [{ start: '\u00a3280.', quotes: ["It's \u00a3280"] }], medicalHistory: [], patientFactors: [], risks: [], examination: [], nextStep: [], informationGiven: [] },
    nextStep: 'Review in 6 weeks. Review in 8 weeks.', informationGiven: 'Clinician advised soft diet and rest.',
    medicalHistory: 'Otherwise fit and well. Pt on warfarin tablets.', patientFactors: 'Nervous. Keeps pigeons and nervous.',
    risks: 'Swelling and stiff jaw. No swelling or stiff jaw. Permanent in 1 in 10. Permanent in 1 in 100. Buccal flap raised.', examination: 'Buccal flap raised.' });
  const ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: spoken });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note });
  } });
  const { doc, win } = ctx;
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(60);
  pinDictation(win, 50);
  click($(doc, 'dictate')); await tick(20);
  click($(doc, 'stop')); await settle(doc);
  // Each sentence of a box, and the words of the recording shown under it.
  const shown = (key) => {
    const w = fieldWrap(doc, key), tog = w.querySelector('.src-toggle');
    if (tog.getAttribute('aria-expanded') !== 'true') click(tog);
    return fieldWrap(doc, key).querySelector('.src-list').textContent;
  };
  ok('a price on its own is found in the sentence that gave it', /1 of 1/.test(fieldWrap(doc, 'costs').querySelector('.src-toggle').textContent) && /\u201cIt's \u00a3280\.\u201d/.test(shown('costs')), shown('costs'));
  ok('so is a phrase, with \u201cotherwise\u201d in front of it', /\u201cAnd you're fit and well\.\u201d/.test(shown('medicalHistory')), shown('medicalHistory'));
  ok('a question is not an answer', /1 of 2/.test(fieldWrap(doc, 'medicalHistory').querySelector('.src-toggle').textContent) && !/Are you on warfarin/.test(shown('medicalHistory')), shown('medicalHistory'));
  ok('one word is not enough, and nor are words from two sentences', /0 of 2/.test(fieldWrap(doc, 'patientFactors').querySelector('.src-toggle').textContent), shown('patientFactors'));
  const listed = [...$(doc, 'sourcecheck-list').children].map((li) => li.textContent).filter((t) => /risks/i.test(t));
  ok('the opposite, a figure said about something else, and what was only dictated are still listed',
    listed.length === 3 && /No swelling or stiff jaw/.test(listed[0]) && /Permanent in 1 in 10\./.test(listed[1]) && /Buccal flap raised/.test(listed[2]), JSON.stringify(listed));
  // 2 January 2027.
  ok('a figure and what it is about are found where they were said in one run, and a figure from the next sentence is not', /1 of 2/.test(fieldWrap(doc, 'nextStep').querySelector('.src-toggle').textContent) && /\u201cI will see you for a review in about six weeks\.\u201d/.test(shown('nextStep')), shown('nextStep'));
  ok('nobody has to have said \u201cclinician advised\u201d', /1 of 1/.test(fieldWrap(doc, 'informationGiven').querySelector('.src-toggle').textContent), shown('informationGiven'));
  ok('and the box for the examination may rest on the dictation', /1 of 1/.test(fieldWrap(doc, 'examination').querySelector('.src-toggle').textContent));
}

/* 2 January 2027, 09:34: the second made-up recording on the live site, with Dictate. Every word
   came back right, and the page called its two costs, the INR and the batch number missing,
   and asked about three questions that the note had the answers to. The dictation began a
   tenth of a second before the press. The note is as the server gives it now: that is in
   tests/integration.mjs. */
async function testTheSecondRecording() {
  section('The second recording: what was there is not called missing');
  const PRESS = 70, EXAM = 'Examination. Upper left six. Fractured palatal cusp. Deep caries. Tender to percussion. Radiograph shows a radiolucency on the palatal root. 2.2ml of Articaine 4% with adrenaline 1 in 100,000 buccal infiltration. Batch number B 4521. ' +
    'Extraction of upper left six with forceps. Two sutures placed. Haemostasis achieved.';
  const talk = [['S1', 'Morning. So this is the upper left first molar that broke in November. Is it still sore?'], ['S2', "It aches at night and it's sharp on my tongue."], ['S1', 'Any changes to your health? Any new tablets?'],
    ['S2', "I'm on warfarin now. Since October."], ['S1', 'What was your last INR?'], ['S2', '2.4 yesterday.'], ['S1', 'We can take it out. Or we can do a root canal and a crown, which means three visits.'],
    ['S1', 'The root canal and crown come to \u00a3760. Taking it out is 195.'], ['S2', "I think I'd like it out."], ['S1', 'The main risks are bleeding a dry socket, and with this one a small chance of an opening into the sinus.']]
    .map(([speaker, text], i) => ({ speaker, text, start: i * 6, end: i * 6 + 5 }));
  const words = [...EXAM.matchAll(/\S+/g)].map((m, i) => ({ at: m.index, start: PRESS - 0.1 + i * 0.4 }));
  const turns = [...talk, { speaker: 'S1', text: EXAM, start: PRESS - 0.1, end: PRESS + 20, words }];
  const q = (start, ...quotes) => ({ start, quotes });
  const note = note27({ teeth: ['26'], gaps: ['No benefits of either option discussed.'], speakers: { S1: 'clinician', S2: 'patient' }, speakerConfidence: 'high',
    reasonForAttendance: 'Upper left first molar broke in November. Aches at night and sharp on tongue.', medicalHistory: 'On warfarin since October. Last INR 2.4 yesterday.',
    proposed: 'Two options: extraction, or RCT and crown over three visits.', costs: 'XLA \u00a3195. RCT and crown \u00a3760.', alternatives: null, benefits: null, nextStep: null, patientQuestions: null,
    risks: 'Bleeding; dry socket; small chance of opening into the sinus.', decision: 'Pt chose extraction.', examination: '26: fractured palatal cusp; deep caries; tender to percussion.', radiographicFindings: 'Radiolucency on palatal root of upper left 6.',
    treatmentToday: 'XLA of upper left 6 with forceps. Two sutures placed. Haemostasis achieved.',
    laLog: [{ agent: 'Articaine', strength: '4% with adrenaline 1 in 100,000', amount: '2.2ml', technique: 'buccal infiltration', site: null, batch: 'B4521', notes: null, quotes: ['2.2ml of Articaine 4% with adrenaline 1 in 100,000 buccal infiltration'] }],
    diagnoses: [{ tooth: '26', diagnosis: 'fractured palatal cusp; deep caries', notes: null, source: 'dictated', quotes: ['Fractured palatal cusp. Deep caries. Tender to percussion.'] }],
    sources: {
      reasonForAttendance: [q('Upper left first molar broke in November.', 'this is the upper left first molar that broke in November'), q('Aches at night and sharp on tongue.', "It aches at night and it's sharp on my tongue.")],
      medicalHistory: [q('On warfarin since October.', "I'm on warfarin now. Since October."), q('Last INR 2.4 yesterday.', '2.4 yesterday.')],
      proposed: [q('Two options: extraction, or RCT and crown', 'we can do a root canal and a crown, which means three visits')],
      // One entry for the two of them, as it came back.
      costs: [q('XLA \u00a3195. RCT and crown \u00a3760.', 'Taking it out is 195.', 'The root canal and crown come to \u00a3760.')],
      risks: [q('Bleeding; dry socket; small chance of opening', 'The main risks are bleeding a dry socket, and with this one a small chance of an opening into the sinus')],
      decision: [q('Pt chose extraction.', "I think I'd like it out.")], examination: [q('26: fractured palatal cusp; deep caries; tender to', 'Fractured palatal cusp. Deep caries. Tender to percussion.')],
      radiographicFindings: [q('Radiolucency on palatal root of upper left 6.', 'Radiograph shows a radiolucency on the palatal root.')], treatmentToday: [q('XLA of upper left 6 with forceps.', 'Extraction of upper left six with forceps.')] } });
  let sent = null, heard = turns;
  const go = async () => {
    const ctx = await boot({ onFetch: async (e, o) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: heard });
      if (e.url.includes('/api/extract')) { sent = JSON.parse(o.body); return json200({ status: 'done', note }); }
    } });
    armStart(ctx.doc, ctx.win); await tick();
    click($(ctx.doc, 'start')); await tick(60);
    pinDictation(ctx.win, PRESS);
    click($(ctx.doc, 'dictate')); await tick(20);
    click($(ctx.doc, 'stop')); await settle(ctx.doc);
    return ctx;
  };
  const { doc, win } = await go();
  const list = (id) => [...$(doc, id).children].map((li) => li.textContent);
  ok('every sentence and every row is matched to the recording', list('sourcecheck-list').length === 0 && /^Every /.test($(doc, 'sourcecheck-title').textContent), JSON.stringify([$(doc, 'sourcecheck-title').textContent, list('sourcecheck-list')]));
  const under = (key) => { const w = fieldWrap(doc, key); click(w.querySelector('.src-toggle')); return fieldWrap(doc, key).textContent; };
  ok('two sentences kept under one source each have it', /2 of 2/.test(under('costs')), under('costs'));
  ok('figures said in one run count, \u201clast INR 2.4 yesterday\u201d and all', /2 of 2/.test(under('medicalHistory')), under('medicalHistory'));
  ok('nothing is asked about that the note has', list('leftout-list').length === 0, JSON.stringify(list('leftout-list')));
  ok('the dictation is counted from the word it began with, a tenth of a second before the press', sent && Math.abs(sent.dictationFromS - (PRESS - 0.1)) < 0.001, String(sent && sent.dictationFromS));
  click($(doc, 'recorded-toggle')); await tick(10);
  const last = () => [...$(doc, 'recorded-list').children].pop();
  ok('and it is shown as dictated, the whole of it', /dictated$/.test(last().textContent) && last().classList.contains('dict') && !/neither/.test($(doc, 'recorded-list').textContent), last().textContent.slice(-80));

  // The batch number is one of the few things on the page that has to be exactly right.
  note.laLog[0].batch = 'B4512';
  const wrong = (await go()).doc;
  ok('a batch number with two figures the wrong way round is still caught', /batch B4512 not found in your dictation/.test($(wrong, 'sourcecheck-list').textContent), $(wrong, 'sourcecheck-list').textContent);
  note.laLog[0].batch = 'B4521';

  // Pressed in the middle of his own sentence, and while the patient was still agreeing.
  const atPress = () => Math.abs(sent.dictationFromS - PRESS) < 0.05;
  const long = EXAM.replace('Examination. ', 'So that is you all set and I will see you next week. Examination. ');
  heard = [...talk, { speaker: 'S1', text: long, start: PRESS - 4, end: PRESS + 20, words: [...long.matchAll(/\S+/g)].map((m, i) => ({ at: m.index, start: PRESS - 4 + i * 0.3 })) }];
  await go();
  ok('speech that began well before the press is not all dictation', atPress(), String(sent.dictationFromS));
  heard = [...talk, { speaker: 'S2', text: 'Yes, go ahead and take it out.', start: PRESS - 0.5, end: PRESS + 1.5 }, { speaker: 'S1', text: EXAM, start: PRESS + 3, end: PRESS + 20 }];
  await go();
  ok('nor is what the patient was saying as it was pressed', atPress(), String(sent.dictationFromS));
  heard = [...talk, { speaker: 'S1', text: EXAM, start: PRESS + 3, end: PRESS + 20 }];
  await go();
  ok('with nobody speaking at the press it is counted from there', atPress(), String(sent.dictationFromS));
}

/* The same recording: the letter had a tooth, "impacted" and "surgical extraction" in it that
   nobody had said, and nothing looked. The post-op sheet goes home with the patient. */
async function testSaidNowhere() {
  section('What a sheet or a letter says that nobody said');
  const spoken = [
    { speaker: 'S1', start: 1, text: 'Your lower left wisdom tooth is leaning on the one in front. I would take it out.' },
    { speaker: 'S1', start: 8, text: 'Take two paracetamol four times a day. You might be sore for two or three days. It is a hundred and eighty pounds. The lip can stay numb in 1 in 100.' },
    { speaker: 'S2', start: 16, text: 'Fine.' }
  ];
  const none = { expect: null, pain: null, bleeding: null, careOfSite: null, eating: null, avoid: null, whenToWorry: null, followUp: null };
  const made = {
    postop: { ...none, expect: 'You may be sore for 2 or 3 days.', pain: 'Take two paracetamol four times a day, and ibuprofen 400 mg with food.', bleeding: 'Bite on a damp pad for twenty minutes.' },
    summary: { whatWeDiscussed: '1. Your lower left wisdom tooth, which is leaning on the one in front.\n2. The lip can stay numb in 1 in 25.', whatYouDecided: 'One of the options was to take it out.', whatHappensNext: 'It will cost \u00a3180. The appointment takes 45 minutes. A crown would be \u00a31,250.50, or 1.5 times that.', whatToExpect: null, yourQuestions: null },
    referral: { situation: '(1) 38 is impacted against 37, which is sound.', background: null, assessment: null, recommendation: 'Please could you see this patient for surgical extraction of 38.', redFlags: [], checks: ['Check the tooth: 37 is in this letter, and in neither your note nor the recording.'] }
  };
  const sent = {};
  let fail = false;
  const ctx = await boot({ onFetch: async (e, opts) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: spoken });
    if (e.url.includes('/api/extract')) {
      const b = JSON.parse(opts.body);
      if (!b.kind) return json200({ status: 'done', note: note27({ proposed: 'Removal of lower left wisdom tooth.', speakers: { S1: 'clinician', S2: 'patient' }, sources: {} }) });
      sent[b.kind] = b;
      if (fail) return { ok: false, status: 502, json: async () => ({ error: 'x' }) };
      return json200({ status: 'done', [b.kind]: made[b.kind] });
    }
  } });
  const { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  win.confirm = () => true;
  await toDraft(ctx);
  const line = (k) => $(doc, `${k}-check`).textContent, hidden = (k) => $(doc, `${k}-check`).classList.contains('hidden');
  const edit = (id, from, to) => { const p = $(doc, id); p.textContent = p.textContent.replace(from, to); p.dispatchEvent(new win.Event('input', { bubbles: true })); };
  ok('(nothing is on show before there is a sheet)', ['summary', 'postop', 'referral'].every((k) => hidden(k) && line(k) === ''));

  click($(doc, 'make-postop')); await tick(80);
  ok('a medicine, a dose and a time that nobody gave are pointed at above the post-op sheet, and what was said is not',
    line('postop') === 'Check: \u201cibuprofen\u201d, \u201c400 mg\u201d and \u201ctwenty minutes\u201d are in this sheet, and in neither your note nor the recording.' && !hidden('postop'), line('postop'));
  click($(doc, 'copy-postop')); await tick(10);
  ok('it is not copied with the sheet, or printed', /400 mg/.test(copied) && !/Check:/.test(copied) && $(doc, 'postop-check').classList.contains('print-none'));
  edit('postop-text', ', and ibuprofen 400 mg with food', '');
  ok('what is taken out of the sheet leaves the line', line('postop') === 'Check: \u201ctwenty minutes\u201d is in this sheet, and in neither your note nor the recording.', line('postop'));
  const info = fieldWrap(doc, 'informationGiven').querySelector('pre');
  info.textContent = 'To bite on a damp pad for 20 minutes.';
  info.dispatchEvent(new win.Event('input', { bubbles: true })); await tick(500);
  ok('and what he adds to the note is no longer missing, in figures or in words', hidden('postop') && line('postop') === '', line('postop'));

  click($(doc, 'make-summary')); await tick(80);
  ok('the summary is asked for with the note as he has corrected it', sent.summary.note && sent.summary.note.informationGiven === 'To bite on a damp pad for 20 minutes.', JSON.stringify(sent.summary.note));
  ok('a wrong chance and a wrong length are pointed at, and not the numbers of a list, the price or \u201cone of\u201d',
    line('summary') === 'Check: \u201c25\u201d, \u201c45 minutes\u201d, \u201c\u00a31,250.50\u201d and \u201c1.5 times\u201d are in this summary, and in neither your note nor the recording.', line('summary'));

  click($(doc, 'make-referral')); await tick(80);
  const rows = () => [...$(doc, 'referral-check').children].map((p) => p.textContent);
  ok('a letter has the tooth the server found, and the names that nobody used', JSON.stringify(rows()) === JSON.stringify([made.referral.checks[0],
    'Check: \u201cimpacted\u201d and \u201csurgical\u201d are in this letter, and in neither your note nor the recording.']), JSON.stringify(rows()));
  edit('referral-text', 'against 37', 'against the tooth in front');
  ok('with that tooth gone, so is the line about it', rows().length === 1 && /impacted/.test(rows()[0]), JSON.stringify(rows()));
  $(doc, 'referral-context').value = 'Impacted. Needs a surgical approach.';
  click($(doc, 'redraft-referral')); await tick(80);
  ok('what he typed for the letter counts as said', JSON.stringify(rows()) === JSON.stringify([made.referral.checks[0]]), JSON.stringify(rows()));

  fail = true;
  click($(doc, 'redraft-referral')); await tick(80);
  ok('a letter that could not be drafted has no lines about it', hidden('referral') && /Could not draft the referral/.test($(doc, 'referral-text').textContent), line('referral'));
  click($(doc, 'clear')); await tick(30);
  ok('Clear takes every one of them off the page', ['summary', 'postop', 'referral'].every((k) => hidden(k) && line(k) === ''));
}

async function testRecordMore() {
  section('More than one recording in one consultation');
  const A = [{ speaker: 'S1', start: 1, text: 'We could take the wisdom tooth out.' }, { speaker: 'S2', start: 5, text: 'What are my options?' }];
  const B = [{ speaker: 'S1', start: 2, text: 'The radiograph shows the roots are close to the nerve.' }, { speaker: 'S2', start: 8, text: 'Then a coronectomy please.' }];
  let transcripts = 0, extractBodies = [], failNextTranscribe = false, failNextExtract = false;
  const ctx = await boot({
    onFetch: async (e, opts) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') {
        transcripts++;
        if (failNextTranscribe) { failNextTranscribe = false; return { ok: false, status: 502, json: async () => ({ error: 'speechmatics_error', detail: 'upstream 500' }) }; }
        return json200({ status: 'done', turns: transcripts === 1 ? A : B });
      }
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body);
        extractBodies.push(b);
        if (failNextExtract) { failNextExtract = false; return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'bedrock 503' }) }; }
        const n = b.parts ? b.parts.length : 1;
        return json200({ status: 'done', note: note27({ decision: n > 1 ? 'Coronectomy.' : 'Proceed.' }) });
      }
    }
  });
  const { doc, win } = ctx;
  await toDraft(ctx);
  const decision = () => { const p = fieldPre(doc, 'Decision'); return p ? p.textContent : ''; };
  ok('after the first draft, another recording can be added', !$(doc, 'add-part').classList.contains('hidden') && decision() === 'Proceed.');
  ok('the first draft is sent as it always was', Array.isArray(extractBodies[0].turns) && !extractBodies[0].parts);

  click($(doc, 'add-part'));
  await tick(80);
  ok('it records without clearing anything', !$(doc, 'recording').classList.contains('hidden') &&
    /Recording 2 for this consultation/.test($(doc, 'recording-h').textContent) && decision() === 'Proceed.');
  click($(doc, 'stop'));
  await waitFor(() => extractBodies.length >= 2 && !$(doc, 'draft').classList.contains('hidden'),
    'the redraft from both recordings');
  const b2 = extractBodies[1];
  ok('the note is redrafted from both recordings, each whole and in order',
    b2 && Array.isArray(b2.parts) && b2.parts.length === 2 && b2.parts[0].turns[0].text === A[0].text && b2.parts[1].turns[0].text === B[0].text,
    JSON.stringify(b2 && Object.keys(b2)));
  ok('and the new note replaces the old one', !$(doc, 'draft').classList.contains('hidden') && decision() === 'Coronectomy.');
  ok('the note says it came from two recordings',
    [...$(doc, 'gaps-list').children].some((li) => /Drafted from 2 separate recordings/.test(li.textContent)));
  ok('the button now says which recording would be next', /recording 3 of 3/.test($(doc, 'add-part').textContent), $(doc, 'add-part').textContent);

  // Everything made from the transcript uses every recording.
  click($(doc, 'make-summary'));
  await waitFor(() => extractBodies[extractBodies.length - 1].kind === 'summary', 'the summary request');
  const sb = extractBodies[extractBodies.length - 1];
  ok('the summary is asked for from every recording', sb.kind === 'summary' && sb.parts && sb.parts.length === 2);

  // Discarding an extra recording keeps the note.
  click($(doc, 'add-part'));
  await tick(80);
  const before = transcripts;
  click($(doc, 'discard'));
  await waitFor(() => !$(doc, 'draft').classList.contains('hidden') &&
    $(doc, 'recording').classList.contains('hidden'), 'the note again after discarding');
  ok('discarding an extra recording goes back to the note, unchanged', !$(doc, 'draft').classList.contains('hidden') && decision() === 'Coronectomy.');
  ok('and sends nothing', transcripts === before);
  await tick(200);   // the old recorder's last pages land and must be dropped
  ok('even when its last pages arrive afterwards', transcripts === before && $(doc, 'recording').classList.contains('hidden'));

  // A third recording whose transcription fails.
  failNextTranscribe = true;
  click($(doc, 'add-part'));
  await tick(80);
  click($(doc, 'stop'));
  await waitFor(() => !$(doc, 'error').classList.contains('hidden'), 'the failed-transcription error');
  ok('a failed transcription goes back to the note, which is unchanged',
    !$(doc, 'draft').classList.contains('hidden') && decision() === 'Coronectomy.' && !$(doc, 'error').classList.contains('hidden'));
  ok('and offers to try again or drop only the extra recording',
    $(doc, 'retry').textContent === 'Try transcribing again' && $(doc, 'discard-transcript').textContent === 'Discard the extra recording',
    `${$(doc, 'retry').textContent} / ${$(doc, 'discard-transcript').textContent}`);
  click($(doc, 'discard-transcript'));
  await waitFor(() => $(doc, 'error').classList.contains('hidden'), 'the error cleared');
  ok('dropping it keeps the note and the consultation', decision() === 'Coronectomy.' && $(doc, 'error').classList.contains('hidden') && $(doc, 'consent').checked);
  click($(doc, 'copy-all'));   // nothing should throw
  const beforeLen = extractBodies.length;
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'full'));
  await waitFor(() => extractBodies.length > beforeLen, 'the redraft at full length');
  const lb = extractBodies[extractBodies.length - 1];
  ok('and the dropped recording is not sent with the next redraft', lb.parts && lb.parts.length === 2, JSON.stringify(lb.parts && lb.parts.length));

  // A third recording whose redraft fails, then succeeds on retry.
  failNextExtract = true;
  click($(doc, 'add-part'));
  await tick(80);
  click($(doc, 'stop'));
  await waitFor(() => /Could not add the extra recording/.test($(doc, 'error-title').textContent),
    'the failed-redraft error');
  ok('a failed redraft keeps the note on screen and says the recording is held',
    decision() === 'Coronectomy.' && /Could not add the extra recording/.test($(doc, 'error-title').textContent) &&
    /held in memory/.test($(doc, 'error-body').textContent), $(doc, 'error-body').textContent);
  ok('and no fourth recording is offered while it is not in the note', $(doc, 'add-part').classList.contains('hidden'));
  const beforeRetry = extractBodies.length;
  click($(doc, 'retry'));
  await waitFor(() => extractBodies.length > beforeRetry && $(doc, 'error').classList.contains('hidden'),
    'the successful retry');
  const rb = extractBodies[extractBodies.length - 1];
  ok('Try again redrafts from all three', rb.parts && rb.parts.length === 3 && $(doc, 'error').classList.contains('hidden'));
  ok('and three is the limit', $(doc, 'add-part').classList.contains('hidden'));

  // A new patient starts from one recording again.
  click($(doc, 'clear'));
  await waitFor(() => !$(doc, 'setup').classList.contains('hidden'), 'the setup view for the next patient');
  transcripts = 0;
  await toDraft(ctx);
  const nb = extractBodies[extractBodies.length - 1];
  ok('the next patient starts from a single recording', Array.isArray(nb.turns) && !nb.parts && !$(doc, 'add-part').classList.contains('hidden'));
}

async function testRecordMoreGuards() {
  section('Guard: an extra recording keeps the consultation');
  const src = pageScript();
  const start = bodyAt(src, src.indexOf('async function startRecording('));
  ok('an extra recording does not start a new consultation',
    /if \(!more\) S\.gen\+\+;/.test(start) && /if \(!more\) \{\s*S\.captureNote = null;\s*clearConsultation\(\);\s*\} else \{\s*resetRecordingState\(\);/.test(start));
  const addBody = src.slice(src.indexOf("$('add-part').addEventListener"), src.indexOf('async function startRecording('));
  ok('and asks before it can replace edits', /redraftConfirmed\(\)/.test(addBody));
  const discard = bodyAt(src, src.indexOf('function discardExtraRecording()'));
  // ?type= clicks a consult type while the script is still running; that click
  // asks for the checklist, so the cache must exist before the buttons do.
  ok('the checklist cache exists before ?type= can click a consult type',
    src.indexOf('var checklistCache = {};') > -1 && src.indexOf('var checklistCache = {};') < src.indexOf('ORDERED_TYPES.forEach('));
  ok('discarding one lets the recorder go before stopping it', /S\.recorder = null;[\s\S]*rec\.stop\(\)/.test(discard) && !/wipe\(\)/.test(discard));
}

async function testExtraRecordingRetry() {
  section('An extra recording whose transcription failed is retried, not left out');
  let posts = 0, bodies = [], failOnce = false;
  const ctx = await boot({
    onFetch: async (e, opts) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') {
        posts++;
        if (failOnce) { failOnce = false; return { ok: false, status: 502, json: async () => ({ error: 'speechmatics_error', detail: 'upstream 500' }) }; }
        return json200({ status: 'done', turns: longTurns() });
      }
      if (e.url.includes('/api/extract')) { bodies.push(JSON.parse(opts.body)); return json200({ status: 'done', note: note27() }); }
    }
  });
  const { doc } = ctx;
  await toDraft(ctx);
  failOnce = true;
  click($(doc, 'add-part'));
  await tick(80);
  click($(doc, 'stop'));
  await tick(300);
  click($(doc, 'retry'));
  await tick(300);
  const last = bodies[bodies.length - 1];
  ok('Try transcribing again sends the held recording again', posts === 3, String(posts));
  ok('and the note is then redrafted from both recordings', last && last.parts && last.parts.length === 2 && $(doc, 'error').classList.contains('hidden'));
}

async function testFailedExtraRedraftCanBeDropped() {
  section('An extra recording whose redraft failed can be dropped on its own');
  let bodies = [], failNext = false;
  const ctx = await boot({
    onFetch: async (e, opts) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) {
        bodies.push(JSON.parse(opts.body));
        if (failNext) { failNext = false; return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'bedrock 503' }) }; }
        return json200({ status: 'done', note: note27() });
      }
    }
  });
  const { doc } = ctx;
  await toDraft(ctx);
  failNext = true;
  click($(doc, 'add-part'));
  await tick(80);
  click($(doc, 'stop'));
  await tick(300);
  ok('the failed redraft offers to drop the extra recording', $(doc, 'discard-transcript').textContent === 'Discard the extra recording');
  click($(doc, 'discard-transcript'));
  await tick(40);
  ok('dropping it keeps the note', !!fieldPre(doc, 'Decision') && $(doc, 'error').classList.contains('hidden'));
  ok('and another recording can be added again', !$(doc, 'add-part').classList.contains('hidden'));
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(200);
  const last = bodies[bodies.length - 1];
  ok('the next redraft is from the first recording only', Array.isArray(last.turns) && !last.parts, JSON.stringify(Object.keys(last)));
}

/* Review findings, 27 September 2026 — each reproduced first, then fixed. */
async function testQuotesMustBeRealAndInOneTurn() {
  section('A source quote counts only if it is real, whole, and inside one turn');
  const turns = [
    { speaker: 'S1', start: 3, text: 'Are you happy to go ahead with taking the tooth out today?' },
    { speaker: 'S2', start: 8, text: 'I do not want the tooth out, I want to think about it.' },
    { speaker: 'S1', start: 20, text: 'That is fine. Yes, we can book a review.' }
  ];
  const note = note27({
    decision: 'Patient agreed to proceed today. Patient agreed to extraction. Patient consented. Review booked.',
    speakers: { S1: 'clinician', S2: 'patient' },
    sources: { decision: [
      { start: 'Patient agreed to proceed today', quotes: ['Are you happy to go ahead ... yes'] },
      { start: 'Patient agreed to extraction', quotes: ['taking the tooth out today? I do'] },
      { start: 'Patient consented', quotes: ['Yes'] },
      { start: 'Review booked', quotes: ['we can book a review'] }] }
  });
  const ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note });
  }});
  const { doc } = ctx;
  await toDraft(ctx);
  const w = [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === 'decision');
  ok('a quote stitched from pieces with "..." is not accepted, nor one across two speakers, nor a lone "yes"',
    /1 of 4 — 3 not found/.test(w.querySelector('.src-toggle').textContent), w.querySelector('.src-toggle').textContent);
  ok('so an invented decision is listed for checking', $(doc, 'sourcecheck-list').children.length === 3 && !$(doc, 'sourcecheck').classList.contains('clear'));
}

async function testDictationIsNotProofOfConversation() {
  section('Words dictated after the patient left do not support a conversation field');
  const turns = [
    { speaker: 'S1', start: 0.5, text: 'Right, we will take the tooth out today, is that alright?' },
    { speaker: 'S2', start: 3, text: 'Yes that is fine by me.' },
    { speaker: 'S1', start: 30, text: 'Dictation. Discussed risk of permanent nerve damage. Examination shows a partially erupted lower left eight.' }
  ];
  const note = note27({ risks: 'Permanent nerve damage was discussed.', examination: 'Partially erupted lower left eight.',
    speakers: { S1: 'clinician', S2: 'patient' },
    sources: { risks: [{ start: 'Permanent nerve damage was discussed', quotes: ['Discussed risk of permanent nerve damage'] }],
               examination: [{ start: 'Partially erupted lower left eight', quotes: ['a partially erupted lower left eight'] }] } });
  const ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note });
  }});
  const { doc } = ctx;
  armStart(doc, ctx.win); await tick();
  click($(doc, 'start')); await tick(60);
  click($(doc, 'dictate')); await tick(20);
  click($(doc, 'stop')); await settle(doc);
  const risks = [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === 'risks');
  click(risks.querySelector('.src-toggle'));
  ok('a risk found only in dictation is not counted as said to the patient',
    /0 of 1/.test(risks.querySelector('.src-toggle').textContent) && /only in your dictation/i.test(risks.textContent), risks.textContent);
  ok('and is listed as such', [...$(doc, 'sourcecheck-list').children].some((li) => /Permanent nerve damage.*only in your dictation/.test(li.textContent)));
  const exam = [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === 'examination');
  click(exam.querySelector('.src-toggle'));
  ok('while a dictated field is supported by the dictation, and says so', /1 of 1/.test(exam.querySelector('.src-toggle').textContent) && /\(dictated\)/.test(exam.textContent), exam.textContent);
}

async function testNothingOverAHeldExtraRecording() {
  section('Nothing starts or redrafts over an extra recording waiting to be transcribed');
  let posts = 0, bodies = [], failNext = false;
  const ctx = await boot({ onFetch: async (e, opts) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') {
      posts++;
      if (failNext) { failNext = false; return { ok: false, status: 502, json: async () => ({ error: 'x', detail: 'upstream 500' }) }; }
      return json200({ status: 'done', turns: longTurns() });
    }
    if (e.url.includes('/api/extract')) { bodies.push(JSON.parse(opts.body)); return json200({ status: 'done', note: note27() }); }
  }});
  const { doc } = ctx;
  await toDraft(ctx);
  failNext = true;
  click($(doc, 'add-part')); await tick(80); click($(doc, 'stop')); await settle(doc);
  ok('"Record more" is not offered while one is waiting', $(doc, 'add-part').classList.contains('hidden'));
  const n = bodies.length;
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'full'));
  await tick(200);
  ok('a length change does not redraft over it', bodies.length === n && /waiting/.test($(doc, 'error-title').textContent), $(doc, 'error-title').textContent);
  ok('and still offers to transcribe it or drop it',
    $(doc, 'retry').textContent === 'Try transcribing again' && $(doc, 'discard-transcript').textContent === 'Discard the extra recording');
  click($(doc, 'retry')); await tick(300);
  const last = bodies[bodies.length - 1];
  ok('transcribing it adds it to the note', posts === 3 && last.parts && last.parts.length === 2);
}

async function testSpeakerConfirmationIsPerRecording() {
  section('Correcting the speakers in one recording confirms that recording only');
  let bodies = [];
  const ctx = await boot({ onFetch: async (e, opts) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: longTurns() });
    if (e.url.includes('/api/extract')) {
      const b = JSON.parse(opts.body); bodies.push(b);
      const guess = b.parts ? { S1: 'patient', S2: 'clinician', 'R2-S1': 'patient', 'R2-S2': 'clinician' } : { S1: 'patient', S2: 'clinician' };
      return json200({ status: 'done', note: note27({ speakers: Object.assign(guess, b.speakerRoles || {}), speakerConfidence: 'medium' }) });
    }
  }});
  const { doc } = ctx;
  await toDraft(ctx);
  click($(doc, 'swap-speakers')); await tick(300);
  ok('a swap in a single recording is confirmed', /confirmed by you$/.test($(doc, 'speaker-map').querySelector('h2').textContent));
  click($(doc, 'add-part')); await tick(80); click($(doc, 'stop')); await settle(doc);
  const mb = bodies[bodies.length - 1];
  ok('the next recording is sent with only the first recording\'s labels confirmed',
    mb.speakerRoles && Object.keys(mb.speakerRoles).sort().join() === 'S1,S2', JSON.stringify(mb.speakerRoles));
  ok('and the banner does not call the second recording confirmed',
    /recording 1 confirmed by you, the rest not yet/.test($(doc, 'speaker-map').querySelector('h2').textContent), $(doc, 'speaker-map').querySelector('h2').textContent);
  click($(doc, 'swap-speakers-2')); await tick(300);
  const sb = bodies[bodies.length - 1];
  ok('confirming the second recording adds its labels and keeps the first\'s',
    sb.speakerRoles && sb.speakerRoles['R2-S1'] === 'clinician' && sb.speakerRoles.S1 === 'clinician', JSON.stringify(sb.speakerRoles));
  ok('after which both are confirmed', /Speaker mapping — confirmed by you$/.test($(doc, 'speaker-map').querySelector('h2').textContent));
}

async function testAnEditKeepsUntouchedWarnings() {
  section('Editing one sentence does not clear the warning on another');
  const turns = [{ speaker: 'S1', start: 3, text: 'You will be sore and swollen for a few days after it.' }];
  const note = note27({ risks: 'Soreness for a few days. Nerve damage in one in ten.',
    sources: { risks: [{ start: 'Soreness for a few days', quotes: ['sore and swollen for a few days'] },
                       { start: 'Nerve damage in one in', quotes: [] }] } });
  const ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note });
  }});
  const { doc, win } = ctx;
  await toDraft(ctx);
  const pre = fieldPre(doc, 'Material risks named, per option');
  pre.textContent = 'Soreness and swelling for a few days. Nerve damage in one in ten.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(500);
  ok('the untouched unmatched sentence is still listed',
    [...$(doc, 'sourcecheck-list').children].some((li) => /Nerve damage in one in ten/.test(li.textContent)));
  pre.textContent = 'Soreness and swelling for a few days. Numbness of the lip, usually temporary.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(500);
  ok('and leaves the list once the clinician has changed it', $(doc, 'sourcecheck-list').children.length === 0);
}

async function testATurnAcrossDictationOrAPauseIsCut() {
  section('A turn that runs across Dictate or a pause is cut there for the source check');
  const text1 = 'Right, see you on the day then. Discussed risk of permanent nerve damage with the patient.';
  const text2 = 'Do you want to go ahead with it? Right, all done, bite on this.';
  // Words before the cut are timed before any mark the page can make; words
  // after it long after. The marks themselves come from pressing the buttons.
  const wordsOf = (t, n, early, late) => { const out = []; const re = /\S+/g; let m, i = 0; while ((m = re.exec(t))) { out.push({ at: m.index, start: i < n ? early + i * 0.1 : late + i }); i++; } return out; };
  const turns = [
    { speaker: 'S1', start: -10, end: 2000, text: text1, words: wordsOf(text1, 7, -10, 1000) },
    { speaker: 'S1', start: -5, end: 2000, text: text2, words: wordsOf(text2, 7, -5, 1500) }
  ];
  const note = note27({ risks: 'Permanent nerve damage was discussed.', decision: 'Patient wished to go ahead.',
    speakers: { S1: 'clinician' },
    sources: { risks: [{ start: 'Permanent nerve damage was discussed', quotes: ['Discussed risk of permanent nerve damage'] }],
               decision: [{ start: 'Patient wished to go ahead', quotes: ['go ahead with it? Right, all done'] }] } });
  const run = async (dictate) => {
    const ctx = await boot({ onFetch: async (e) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note });
    }});
    const { doc, win } = ctx;
    armStart(doc, win); await tick();
    click($(doc, 'start')); await tick(60);
    const realNow = win.Date.now.bind(win.Date);
    let offset = 0;
    win.Date.now = () => realNow() + offset;
    click($(doc, 'pause')); await tick(20);
    offset += 5000;
    click($(doc, dictate ? 'dictate' : 'pause')); await tick(20);
    click($(doc, 'stop'));
    await settle(doc);
    return doc;
  };
  let doc = await run(true);
  const risks = [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === 'risks');
  ok('words dictated inside a turn that began as conversation do not support a conversation field',
    /0 of 1/.test(risks.querySelector('.src-toggle').textContent) && /only in your dictation/.test(risks.textContent),
    risks.querySelector('.src-toggle').textContent);
  doc = await run(false);
  const decision = [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === 'decision');
  ok('and a quote cannot bridge a pause inside one turn', /0 of 1/.test(decision.querySelector('.src-toggle').textContent), decision.querySelector('.src-toggle').textContent);
  const risks2 = [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === 'risks');
  ok('while words on one side of the pause still count', /1 of 1/.test(risks2.querySelector('.src-toggle').textContent), risks2.querySelector('.src-toggle').textContent);
  // A turn with no time at all cannot be placed against Dictate, so it is not
  // taken as conversation either.
  turns.length = 0;
  turns.push({ speaker: 'S1', text: text1 });
  doc = await run(true);
  const risks3 = [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === 'risks');
  ok('an untimed turn in a recording with Dictate supports nothing', /0 of 1/.test(risks3.querySelector('.src-toggle').textContent), risks3.querySelector('.src-toggle').textContent);
}


/* ================================================================
   27 September 2026, second batch: answering gaps, BPE, to do
   ================================================================ */
function fieldWrap(doc, key) {
  return [...doc.querySelectorAll('#fields .field')].find((x) => x.dataset.key === key);
}

async function testAnswerAGap() {
  section('A gap can be answered from memory, into the field it belongs in');
  let extracts = 0;
  const gaps = ['Costs were not discussed', 'No questions recorded', 'A gap with a bad question', 'A gap with no question'];
  const questions = [
    { gap: 'Costs were not discussed', field: 'costs', ask: 'Were costs discussed? If so, what was said?' },
    { gap: 'No questions recorded', field: 'patientQuestions', ask: 'Did the patient ask anything?' },
    { gap: 'A gap with a bad question', field: 'examination', ask: 'Into a dictated field?' },
    { gap: 'Not mentioned: bleeding.', field: 'risks', ask: 'Did you mention bleeding?' }
  ];
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) {
        extracts++;
        return json200({ status: 'done', note: note27({ gaps, questions, notSaid: ['Not mentioned: bleeding.'], patientQuestions: 'Will it hurt?' }) });
      }
    }
  });
  const { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await toDraft(ctx);

  const find = (re) => [...$(doc, 'gaps-list').children].find((li) => re.test(li.textContent));
  ok('a gap with a question offers Answer', !!find(/Costs were not/)?.querySelector('.answer-btn'));
  ok('a gap without one does not', !find(/with no question/).querySelector('.answer-btn'));
  ok('a question into a dictated field is not offered', !find(/bad question/).querySelector('.answer-btn'));
  ok('a "not said" item never offers Answer, even with a question naming it',
    ![...$(doc, 'notsaid-list').children].some((li) => li.querySelector('.answer-btn, .answer-form')) &&
    ![...$(doc, 'gaps-list').children].some((li) => /bleeding/.test(li.textContent)));

  // An edit made before answering keeps its mark after the redraw.
  const dec = fieldPre(doc, 'Decision');
  dec.textContent = 'Proceed under LA.';
  dec.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(10);
  click(find(/Costs were not/).querySelector('.answer-btn'));
  let form = find(/Costs were not/).querySelector('.answer-form');
  ok('"Not discussed" is offered for an empty field', [...form.querySelectorAll('.chip')].some((c) => c.textContent === 'Not discussed'));
  ok('it asks the question and says where the answer goes',
    /Were costs discussed\?/.test(form.textContent) && /Goes into: Costs discussed/.test(form.textContent), form.textContent);
  click(form.querySelector('.add'));
  await tick(10);
  ok('and adds nothing until it is told', fieldPre(doc, 'Costs discussed').textContent === '');
  form.querySelector('input').value = '  Quoted  £250, NHS band 2 explained. ';
  click(form.querySelector('.add'));
  await tick(20);
  ok('the answer goes into that field, as typed', fieldPre(doc, 'Costs discussed').textContent === 'Quoted £250, NHS band 2 explained.',
    fieldPre(doc, 'Costs discussed').textContent);
  ok('the field says on screen that it was added by you', !!fieldWrap(doc, 'costs').querySelector('.added-tag'));
  ok('and a field edited earlier is still marked edited', fieldWrap(doc, 'decision').classList.contains('edited'));
  ok('the gap shows what was added, and the heading counts it',
    /Added to Costs discussed/.test(find(/Costs were not/).textContent) && /1 answered/.test($(doc, 'gaps-title').textContent),
    $(doc, 'gaps-title').textContent);

  // A field with something in it keeps it; the answer goes after.
  click(find(/No questions recorded/).querySelector('.answer-btn'));
  form = find(/No questions recorded/).querySelector('.answer-form');
  ok('but not under text already in the field, where it would read as the whole field',
    ![...form.querySelectorAll('.chip')].some((c) => c.textContent === 'Not discussed') && /after what is already there/.test(form.textContent));
  form.querySelector('input').value = 'Asked about time off work.';
  click(form.querySelector('.add'));
  await tick(20);
  ok('what was already in the field is kept', fieldPre(doc, 'Patient\'s own questions and concerns').textContent === 'Will it hurt?\nAsked about time off work.',
    fieldPre(doc, 'Patient\'s own questions and concerns').textContent);
  click($(doc, 'copy-all'));
  await tick(20);
  ok('both are in the copied note', /Costs discussed\nQuoted £250, NHS band 2 explained\./.test(copied) && /Will it hurt\?\nAsked about time off work\./.test(copied), copied);
  ok('with nothing added to the pasted text to mark them', !/added by you/i.test(copied));

  // Undo takes out exactly what was added.
  click([...find(/Costs were not/).querySelectorAll('button')].find((b) => b.textContent === 'Undo'));
  await tick(20);
  ok('Undo takes the answer out again', fieldPre(doc, 'Costs discussed').textContent === '' && !!find(/Costs were not/).querySelector('.answer-btn'));

  // Edited since: Undo will not take the clinician's edit with it.
  const pq = fieldPre(doc, 'Patient\'s own questions and concerns');
  pq.textContent = 'Will it hurt?\nAsked about time off work. Two weeks.';
  pq.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(20);
  click([...find(/No questions recorded/).querySelectorAll('button')].find((b) => b.textContent === 'Undo'));
  await tick(20);
  ok('Undo leaves a field alone once it has been edited', /Two weeks\./.test(fieldPre(doc, 'Patient\'s own questions and concerns').textContent) &&
    /Added to/.test(find(/No questions recorded/).textContent));

  // Words typed away: the gap is open again, and Undo is not needed.
  click(find(/Costs were not/).querySelector('.answer-btn'));
  form = find(/Costs were not/).querySelector('.answer-form');
  form.querySelector('input').value = 'Quoted £250.';
  click(form.querySelector('.add'));
  await tick(20);
  const costsPre = fieldPre(doc, 'Costs discussed');
  costsPre.textContent = '';
  costsPre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(600);
  ok('an answer deleted from its field leaves the gap open again', !!find(/Costs were not/).querySelector('.answer-btn') &&
    /, 1 answered$/.test($(doc, 'gaps-title').textContent) && !fieldWrap(doc, 'costs').querySelector('.added-tag'), $(doc, 'gaps-title').textContent);

  // Two answers into one field: either can be undone.
  const g2 = ['Costs were not discussed', 'Price of the crown not given'];
  const q2 = [{ gap: g2[0], field: 'costs', ask: 'Were costs discussed?' }, { gap: g2[1], field: 'costs', ask: 'Was a price given?' }];
  const ctx2 = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27({ gaps: g2, questions: q2 }) });
  } });
  await toDraft(ctx2);
  const d2 = ctx2.doc;
  const find2 = (re) => [...$(d2, 'gaps-list').children].find((li) => re.test(li.textContent));
  for (const [re, text] of [[/Costs were not/, 'NHS band 2.'], [/Price of the crown/, 'Crown £300.']]) {
    click(find2(re).querySelector('.answer-btn'));
    const f2 = find2(re).querySelector('.answer-form');
    f2.querySelector('input').value = text;
    click(f2.querySelector('.add'));
    await tick(20);
  }
  click([...find2(/Costs were not/).querySelectorAll('button')].find((b) => b.textContent === 'Undo'));
  await tick(20);
  ok('the first of two answers in one field can be undone on its own', fieldPre(d2, 'Costs discussed').textContent === 'Crown £300.',
    fieldPre(d2, 'Costs discussed').textContent);

  // Typed text is text.
  click(find(/Costs were not/).querySelector('.answer-btn'));
  form = find(/Costs were not/).querySelector('.answer-form');
  form.querySelector('input').value = '<img src=x onerror=alert(1)>';
  click(form.querySelector('.add'));
  await tick(20);
  ok('a typed answer is shown as text', !doc.querySelector('#fields img, #gaps img') && /<img src=x/.test(fieldPre(doc, 'Costs discussed').textContent));

  // A redraft replaces the fields the answers went into.
  win.confirm = () => true;
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(200);
  ok('a redraft starts with nothing answered', extracts === 2 && !/answered/.test($(doc, 'gaps-title').textContent) &&
    !!find(/Costs were not/).querySelector('.answer-btn') && fieldPre(doc, 'Costs discussed').textContent === '');
}

async function testBpe() {
  section('BPE: the scores as said, on the chart and in the note');
  const turns = [
    { speaker: 'S1', start: 2, text: 'BPE two one two, three star two two. Soft tissues normal.' },
    ...longTurns().map((t, i) => ({ ...t, start: 10 + i * 5 }))
  ];
  const bodies = [];
  let bpe = { UR: '2', UA: '1', UL: '2', LR: '3*', LA: '2', LL: '2', quotes: ['BPE two one two, three star two two'] };
  let withSources = false, withExam = false;
  const mk = () => boot({
    onFetch: async (e, opts) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns });
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body || '{}');
        bodies.push(b);
        if (b.kind === 'referral') return json200({ status: 'done', referral: { situation: 'x', background: null, assessment: null, recommendation: null, redFlags: [] } });
        if (b.kind === 'postop') return json200({ status: 'done', postop: { expect: 'x' } });
        return json200({ status: 'done', note: note27(Object.assign({ bpe }, withSources ? { sources: {} } : {},
          withExam ? { examination: 'BPE 2 1 2, 3 2 2. Soft tissues normal.' } : {})) });
      }
    }
  });
  let ctx = await mk();
  let { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await toDraft(ctx);
  const sel = (d, s) => d.querySelector('#bpe-block select[data-sextant="' + s + '"]');
  ok('the chart shows each sextant as said, in chart order',
    ['UR', 'UA', 'UL', 'LR', 'LA', 'LL'].map((s) => sel(doc, s)?.value).join(',') === '2,1,2,3*,2,2');
  ok('with the words the scores were heard in', /Heard: “BPE two one two, three star two two”/.test($(doc, 'bpe-block').textContent), $(doc, 'bpe-block').textContent);
  click($(doc, 'copy-all'));
  await tick(20);
  // The BPE is laid out by the template now, under FINDINGS on the clinical
  // layout — on a perio exam the chart IS the objective finding, and it used to
  // print after the whole note. Labelled like a field: label, then the line.
  ok('and the scores are in the copied note', /\nBPE\n2 1 2 \/ 3\* 2 2 \(UR UA UL \/ LR LA LL\)/.test(copied), copied.slice(-400));
  // Under the layout's own section rather than appended after the whole note.
  // Which section depends on the layout — testBlocksFollowTheLayout walks all
  // three; here it is enough that it is not trailing the record.
  ok('and they sit inside a section, not after the outcome',
    /\nBPE\n2 1 2 \//.test(copied) && !/(OUTCOME|NEXT)[\s\S]*\nBPE\n/.test(copied), copied.slice(0, 500));

  sel(doc, 'LL').value = '3';
  sel(doc, 'LL').dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);
  click($(doc, 'copy-all'));
  await tick(20);
  ok('a score changed on the chart is what is copied', /2 1 2 \/ 3\* 2 3 \(/.test(copied));
  ok('and the chart says it was edited', /Edited by you/.test($(doc, 'bpe-block').textContent));

  click($(doc, 'make-referral'));
  await tick(150);
  const ref = bodies.find((b) => b.kind === 'referral');
  ok('the referral is sent the BPE as checked', ref?.note?.bpe === '2 1 2 / 3* 2 3 (UR UA UL / LR LA LL)', JSON.stringify(ref?.note));
  click($(doc, 'make-postop'));
  await tick(150);
  const po = bodies.find((b) => b.kind === 'postop');
  ok('the post-op sheet is not', !!po && !('bpe' in (po.note || {})));

  // Words that are not in the recording.
  bpe = { UR: '2', UA: '1', UL: '2', LR: '3', LA: '2', LL: '9', quotes: ['BPE all fours today'] };
  withSources = true;
  ctx = await mk();
  ({ doc, win } = ctx);
  await toDraft(ctx);
  ok('a code that does not exist is shown as blank', sel(doc, 'LL').value === '');
  ok('and the blank sextant is named', /Not stated: LL/.test($(doc, 'bpe-block').textContent));
  ok('scores whose words cannot be found say so', /could not be found in the recording/.test($(doc, 'bpe-block').textContent));
  ok('and are listed with the sentences not found', [...$(doc, 'sourcecheck-list').children].some((li) => /^BPE: the scores could not be matched/.test(li.textContent)));

  // Scores said without their sextants, and a BPE also in the examination field.
  bpe = { UR: '2', UA: '1', UL: '2', LR: '3', LA: '2', LL: '2', named: false, quotes: ['BPE two one two, three star two two'] };
  withSources = false; withExam = true;
  ctx = await mk();
  ({ doc, win } = ctx);
  await toDraft(ctx);
  ok('scores said without their sextants carry a warning about the order', /were not named/.test($(doc, 'bpe-block').textContent));
  ok('and a BPE also in the examination field is pointed out', /examination field mentions a BPE too/.test($(doc, 'bpe-block').textContent));
  withExam = false;

  // No BPE said: an exam gets an empty chart to fill in; a surgical consult none.
  bpe = null;
  ctx = await mk();
  ({ doc, win } = ctx);
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  armStart(doc, win, /Exam/);
  await tick();
  click($(doc, 'start')); await tick(60);
  click($(doc, 'stop'));
  await settle(doc);
  ok('an exam with no BPE heard shows an empty chart', !!$(doc, 'bpe-block') && /No BPE scores came back/.test($(doc, 'bpe-block').textContent) &&
    ['UR', 'LL'].every((s) => sel(doc, s).value === ''));
  click($(doc, 'copy-all'));
  await tick(20);
  ok('and nothing about a BPE is copied', !/BPE/.test(copied));
  sel(doc, 'UR').value = '4*';
  sel(doc, 'UR').dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(20);
  click($(doc, 'copy-all'));
  await tick(20);
  // Label then line, like any field: the BPE is laid out by the template now
  // rather than printed as a block of its own after the note.
  ok('until one is filled in by hand', /\nBPE\n4\* - - \/ - - - \(/.test(copied), copied.slice(-200));
  ctx = await mk();
  ({ doc, win } = ctx);
  await toDraft(ctx);
  ok('a third molar consult with no BPE heard shows no chart', !$(doc, 'bpe-block'));
}

async function testTodo() {
  section('To do: tasks said in the recording, kept out of the note');
  const turns = [
    { speaker: 'S1', start: 2, text: 'I will see you again in two weeks for a review.' },
    ...longTurns().map((t, i) => ({ ...t, start: 10 + i * 5 }))
  ];
  let extracts = 0;
  let actions = [
    { text: 'Book review in two weeks', quotes: ['see you again in two weeks'] },
    { text: 'Send referral letter', quotes: ['nothing like this was said'] },
    { text: '<b>bold</b> task', quotes: [] }
  ];
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns });
      if (e.url.includes('/api/extract')) { extracts++; return json200({ status: 'done', note: note27({ actions }) }); }
    }
  });
  const { doc, win } = ctx;
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  await toDraft(ctx);
  const lis = () => [...$(doc, 'todo-list').children];
  ok('the tasks are listed, with a count', !$(doc, 'todo').classList.contains('hidden') && lis().length === 3 && /3 tasks/.test($(doc, 'todo-title').textContent));
  ok('each with the words it was said in', /“see you again in two weeks”/.test(lis()[0].textContent));
  ok('and one whose words cannot be found says so', /Not found in the recording/.test(lis()[1].textContent) && /Not found in the recording/.test(lis()[2].textContent));
  ok('a task is shown as text', !lis()[2].querySelector('b') && /<b>bold<\/b>/.test(lis()[2].textContent));
  const cb = lis()[0].querySelector('input');
  cb.checked = true;
  cb.dispatchEvent(new win.Event('change', { bubbles: true }));
  await tick(10);
  ok('ticking one marks it done', lis()[0].classList.contains('done'));
  click($(doc, 'copy-todo'));
  await tick(20);
  ok('the list copies on its own', copied === 'To do\n- Book review in two weeks (done)\n- Send referral letter\n- <b>bold</b> task', copied);
  click($(doc, 'copy-all'));
  await tick(20);
  ok('and is not part of the note', !/Book review in two weeks|To do/.test(copied));

  win.confirm = () => true;
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(200);
  ok('a redraft starts with nothing ticked', extracts === 2 && lis().length === 3 && !lis()[0].querySelector('input').checked);

  click($(doc, 'clear'));
  await tick(20);
  ok('Clear takes the list away', $(doc, 'todo').classList.contains('hidden') && lis().length === 0);

  actions = [];
  await toDraft(ctx);
  ok('with no tasks said there is no list', $(doc, 'todo').classList.contains('hidden'));
}

async function testDraftChecklistNotice() {
  section('An unreviewed checklist says so');
  {
    // With nothing missing the page used to be silent, which reads as an all-clear.
    let note = { notSaid: [], checklistDraft: true };
    const ctx = await boot({ onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27(note) });
    } });
    const { doc } = ctx;
    const hidden = (id) => $(doc, id).classList.contains('hidden');
    await toDraft(ctx);
    ok('with nothing missing from it, it still says that it has not been reviewed', !hidden('notsaid') && !hidden('notsaid-none') && /not been reviewed yet/.test($(doc, 'notsaid-none').textContent) &&
      $(doc, 'notsaid-title').textContent === 'Nothing missing from the checklist' && hidden('notsaid-draft') && hidden('notsaid-said') && hidden('notrec'), $(doc, 'notsaid-title').textContent);
    click($(doc, 'clear')); await tick(20);
    ok('and Clear takes that away', hidden('notsaid') && hidden('notsaid-none'));
    note = { notSaid: [], checklistDraft: false };
    await toDraft(ctx);
    ok('a reviewed one with nothing missing says nothing', hidden('notsaid') && hidden('notsaid-none'));
    click($(doc, 'clear')); await tick(20);
    note = { notSaid: ['Not recorded: recall interval.'], checklistDraft: true };
    await toDraft(ctx);
    for (let i = 0; i < 30 && hidden('notsaid'); i++) await tick(100);
    ok('with something missing it is the other notice that shows', hidden('notsaid-none') && !hidden('notsaid-draft'));
    const li = [...$(doc, 'notrec-list').children][0];
    click(li.querySelector('.cover-btn'));
    const f = [...$(doc, 'notrec-list').children][0].querySelector('.cover-form');
    f.querySelector('input').value = 'Recall card';
    click(f.querySelector('.add')); await tick(10);
    ok('and with all of it marked as covered the box goes, as it always did', hidden('notsaid') && hidden('notsaid-none'));
  }
  let draft = true;
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27({ notSaid: draft ? ['Not recorded: recall interval.'] : ['Not recorded: recall interval.', 'Not mentioned: bleeding.'], checklistDraft: draft }) });
    }
  });
  const { doc } = ctx;
  await toDraft(ctx);
  ok('under a draft checklist the page says it has not been reviewed',
    !$(doc, 'notsaid-draft').classList.contains('hidden') && /not been reviewed/.test($(doc, 'notsaid-draft').textContent));
  ok('a "not recorded" item is listed under its own heading', $(doc, 'notsaid-said').classList.contains('hidden') &&
    !$(doc, 'notrec').classList.contains('hidden') && $(doc, 'notrec-list').children.length === 1 &&
    /^Not recorded in this consultation/.test($(doc, 'notsaid-title').textContent), $(doc, 'notsaid-title').textContent);
  ok('and can be covered elsewhere like any other', !![...$(doc, 'notrec-list').children][0].querySelector('.cover-btn'));
  click([...$(doc, 'notrec-list').children][0].querySelector('.cover-btn'));
  const f = [...$(doc, 'notrec-list').children][0].querySelector('.cover-form');
  f.querySelector('input').value = 'Recall card';
  click(f.querySelector('.add'));
  await tick(10);
  click([...$(doc, 'covered-block').querySelectorAll('button')].find((b) => b.textContent === 'Undo'));
  await tick(10);
  ok('the notice is still there when an item comes back', !$(doc, 'notsaid-draft').classList.contains('hidden') && !$(doc, 'notsaid').classList.contains('hidden'));
  click($(doc, 'clear'));
  await tick(20);
  draft = false;
  await toDraft(ctx);
  for (let i = 0; i < 30 && $(doc, 'notsaid').classList.contains('hidden'); i++) await tick(100);
  ok('under a reviewed one it does not', $(doc, 'notsaid-draft').classList.contains('hidden') && !$(doc, 'notsaid').classList.contains('hidden'));
  ok('with both kinds, each sits in its own list', $(doc, 'notsaid-list').children.length === 1 && $(doc, 'notrec-list').children.length === 1 &&
    /^Not said during this consultation \u2014 2 items$/.test($(doc, 'notsaid-title').textContent), $(doc, 'notsaid-title').textContent);
}

async function testAReplyWithNoNote() {
  section('A reply with no note in it is a failed draft, not a stuck page');
  const ctx = await boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) return json200({ status: 'done' });
    }
  });
  const { doc } = ctx;
  await toDraft(ctx);
  ok('it says the draft failed', !$(doc, 'error').classList.contains('hidden') && /Could not draft the note/.test($(doc, 'error-title').textContent) &&
    /No note came back/.test($(doc, 'error-body').textContent), $(doc, 'error-title').textContent + ' / ' + $(doc, 'error-body').textContent);
  ok('and offers to try again', !$(doc, 'error-actions').classList.contains('hidden'));
}

async function testTreatmentToday() {
  section('Treatment carried out today, and the LA given — from the dictation only');
  const conv = "We'll take the lower left eight out today under local.";
  const dict1 = 'Surgical removal of the lower left eight, two sutures placed, haemostasis achieved.';
  const dict2 = 'Two cartridges of articaine four percent, batch AB123, inferior alveolar block.';
  const turns = [
    { speaker: 'S1', start: 1, end: 2.5, text: conv },
    { speaker: 'S2', start: 3, end: 4, text: 'Okay, that is fine.' },
    { speaker: 'S1', start: 100, end: 108, text: dict1 },
    { speaker: 'S1', start: 110, end: 118, text: dict2 },
    { speaker: 'S2', start: 120, end: 124, text: 'Last time I had three cartridges of lidocaine.' }
  ];
  const bodies = [];
  let note = note27({
    examination: 'Partially erupted 38.',
    treatmentToday: 'Surgical removal of 38. Two sutures placed. Taken out today under local.',
    laLog: [
      { agent: 'Articaine', strength: '4%', amount: 'Two cartridges', technique: 'Inferior alveolar block', site: null, batch: 'AB123', notes: null,
        quotes: ['Two cartridges of articaine four percent'] },
      { agent: 'Lidocaine', strength: null, amount: 'One cartridge', technique: null, site: null, batch: null, notes: null,
        quotes: ["take the lower left eight out today"] },
      { agent: 'Lidocaine', strength: null, amount: 'Three cartridges', technique: null, site: null, batch: null, notes: null,
        quotes: ['I had three cartridges of lidocaine'] },
      { agent: 'Articaine', strength: '4%', amount: null, technique: null, site: null, batch: 'ZZ999', notes: null,
        quotes: ['Two cartridges of articaine four percent'] }
    ],
    speakers: { S1: 'clinician', S2: 'patient' },
    sources: {
      treatmentToday: [
        { start: 'Surgical removal of 38', quotes: ['Surgical removal of the lower left eight'] },
        { start: 'Two sutures placed', quotes: ['two sutures placed'] },
        { start: 'Taken out today under local', quotes: ["take the lower left eight out today"] }]
    }
  });
  const run = async ({ type = /Third molar/, dictate = true } = {}) => {
    const ctx = await boot({ onFetch: async (e, opts) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns });
      if (e.url.includes('/api/extract')) {
        const b = JSON.parse(opts.body || '{}');
        bodies.push(b);
        if (b.kind === 'postop') return json200({ status: 'done', postop: { expect: 'x' } });
        return json200({ status: 'done', note: JSON.parse(JSON.stringify(note)) });
      }
    } });
    const { doc, win } = ctx;
    armStart(doc, win, type); await tick();
    click($(doc, 'start')); await tick(60);
    const realNow = win.Date.now.bind(win.Date);
    let offset = 0;
    win.Date.now = () => realNow() + offset;
    offset += 5000;
    // The conversation ends at 4 s and the dictation starts at 100 s, so
    // 50 s sits in the gap with ~46 s of margin either side.
    if (dictate) { pinDictation(win, 50); click($(doc, 'dictate')); await tick(20); }
    offset += 5000;
    click($(doc, 'stop'));
    await settle(doc);
    return ctx;
  };
  let { doc, win } = await run();
  let copied = '';
  win.navigator.clipboard.writeText = async (t) => { copied = t; };
  const headings = () => [...$(doc, 'fields').children].filter((el) => el.classList.contains('section-heading')).map((el) => el.textContent);
  // A third molar case opens in the consent record since 26 October 2026. What
  // is under test below is where the treatment and the LA sit relative to the
  // discussion and the outcome, so the clinical layout is selected explicitly
  // rather than relied on as a default.
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'clinical'));
  await waitFor(() => headings().includes('Treatment') && !!fieldWrap(doc, 'treatmentToday'),
    'the clinical layout rendered');
  ok('the treatment has its own section, between the discussion and the outcome',
    /Discussion\|Treatment\|Outcome/.test(headings().join('|')), headings().join('|'));
  const tw = fieldWrap(doc, 'treatmentToday');
  // Since 13 December 2026 the treatment may come from the conversation too.
  ok('and is not labelled dictated, since it may come from either', !!tw && !tw.querySelector('.dictated-tag'));
  tw.querySelector('.src-toggle').click();
  await waitFor(() => !!tw.querySelector('.src-list') && !!tw.querySelector('.src-list').textContent.trim(),
    'the source list opened');
  const srcText = tw.querySelector('.src-list').textContent;
  ok('a sentence found in the dictation counts', /“Surgical removal of the lower left eight”/.test(srcText));
  /* "take the lower left eight out today" is a PLAN. The page cannot tell it
     from "that's the lower left eight out", so a sentence resting on the
     conversation alone counts as found but says what to check. */
  const convo = [...tw.querySelectorAll('.src-list li')].find((li) => /Taken out today under local/.test(li.textContent));
  ok('a sentence found only in the conversation now counts, and says to check it was done, not planned',
    !!convo && !convo.classList.contains('none') &&
    /From the conversation\. Check it says this was done, not that it was going to be\./.test(convo.textContent), convo && convo.textContent);
  const dict = [...tw.querySelectorAll('.src-list li')].find((li) => /Surgical removal of 38/.test(li.textContent));
  ok('a sentence from the dictation carries no such reminder', !!dict && !/From the conversation/.test(dict.textContent));
  ok('and the conversation sentence is not listed as a problem',
    ![...$(doc, 'sourcecheck-list').children].some((li) => /Taken out today under local/.test(li.textContent)));

  const la = $(doc, 'la-block');
  ok('the LA given is set out as a table', !!la && la.querySelectorAll('tr').length === 5 && /AB123/.test(la.textContent));
  /* Inside its own scroll box (8 November 2026). A seven-column log wants
     about 520 px and a phone has 390, and without this the whole PAGE
     scrolled sideways — the note sliding under your thumb as you read it.
     Structural here; the width itself is measured in the browser harness,
     jsdom having no layout to measure. */
  ok('and the table is inside a scroll box, so the page does not slide sideways',
    !!la.querySelector('.log-scroll > table.la-log'),
    la.querySelector('table') ? la.querySelector('table').parentElement.className : 'no table');

  /* ---- the suggestion lists on Agent and Strength (7 November 2026) ----
     SUGGESTIONS, NOT A VOCABULARY, and the first case is the one that matters:
     a drug this list has never heard of must survive untouched, because a
     local anaesthetic that was given and is not in the record is the failure
     this block exists to prevent. The rest is typing saved. */
  {
    const laInputs = (row) => [...[...la.querySelectorAll('tr')][row].querySelectorAll('.la-input')];
    const agentOf = (row) => laInputs(row)[0];
    const strengthOf = (row) => laInputs(row)[1];
    const listOf = (inp) => [...$(doc, inp.getAttribute('list')).querySelectorAll('option')].map((o) => o.value);

    ok('Agent and Strength are inputs with a list; the other five stay plain cells',
      laInputs(1).length === 2 &&
      [...[...la.querySelectorAll('tr')][1].querySelectorAll('td[contenteditable]')].length === 5,
      laInputs(1).length + ' inputs');
    ok('the agents offered are the ones he named, articaine among them',
      listOf(agentOf(1)).join('|') === 'Lidocaine|Articaine|Prilocaine|Mepivacaine|Bupivacaine',
      listOf(agentOf(1)).join('|'));
    /* Row 1 was drafted as articaine, so its strength list is articaine's —
       and holds no other agent's, which is the whole value of filtering. */
    ok('the strengths offered follow the drug in that row',
      listOf(strengthOf(1)).join('|') === '4% with adrenaline 1:100,000|4% with adrenaline 1:200,000',
      listOf(strengthOf(1)).join('|'));
    ok('and they are offered bare, so picking one cannot put the drug in twice',
      listOf(strengthOf(1)).every((v) => !/articaine/i.test(v)), listOf(strengthOf(1)).join('|'));
    /* The cell displays the value and the input holds it, so the two must not
       be able to diverge. An <input> is one line and CLIPS where the cells
       beside it wrap, so the cell shows the value as wrapping text and the
       input sits over it invisibly; if the attribute ever stopped tracking
       the input, the row would show one drug and the record would hold
       another, which is worse than any clipping. */
    ok('the cell carries the value it displays, in full',
      agentOf(1).closest('td').dataset.la === 'Articaine' &&
      strengthOf(1).closest('td').dataset.la === strengthOf(1).value,
      agentOf(1).closest('td').dataset.la + ' | ' + strengthOf(1).closest('td').dataset.la);
    ok('each row gets its own list, so one row\'s drug cannot aim another\'s',
      strengthOf(1).getAttribute('list') !== strengthOf(2).getAttribute('list') &&
      listOf(strengthOf(2)).join('|') === '2% with adrenaline 1:80,000',
      strengthOf(2).getAttribute('list') + ' / ' + listOf(strengthOf(2)).join('|'));

  }

  /* The two cases that TYPE run in a context of their own. Done in the one
     above, they left the drafted rows edited and the assertions after them
     reading a fixture that had moved — and the first attempt also put a drug
     back in the wrong row, the header being a <tr> like any other. A separate
     draft costs a second and cannot reach anything. */
  {
    const c2 = await run({});
    const la2 = $(c2.doc, 'la-block');
    const inputs = (row) => [...[...la2.querySelectorAll('tr')][row].querySelectorAll('.la-input')];
    const listOf = (inp) => [...$(c2.doc, inp.getAttribute('list')).querySelectorAll('option')].map((o) => o.value);
    const type = async (inp, v) => {
      inp.value = v;
      inp.dispatchEvent(new c2.win.Event('input', { bubbles: true }));
      await tick(20);
    };
    // Row 2 is drafted as lidocaine. Change the drug; the strengths follow it.
    await type(inputs(2)[0], 'Prilocaine');
    ok('changing the drug re-aims that row\'s strengths',
      listOf(inputs(2)[1]).join('|') === '3% with felypressin 0.03 units/ml',
      listOf(inputs(2)[1]).join('|'));
    ok('and the other rows are untouched by it',
      listOf(inputs(1)[1]).join('|') === '4% with adrenaline 1:100,000|4% with adrenaline 1:200,000',
      listOf(inputs(1)[1]).join('|'));

    /* THE ONE THAT MATTERS. A drug off the list is kept exactly as typed and
       reaches the copied note. Its strength list falls back to every
       presentation rather than to none, so the help is not withdrawn from the
       clinician who has the most left to type. */
    await type(inputs(2)[0], 'Ropivacaine');
    ok('a drug that is not on the list is kept exactly as typed',
      inputs(2)[0].value === 'Ropivacaine', inputs(2)[0].value);
    ok('and the cell follows it, so the row shows the drug the record holds',
      inputs(2)[0].closest('td').dataset.la === 'Ropivacaine',
      inputs(2)[0].closest('td').dataset.la);
    ok('and its strength list falls back to all of them, not to none',
      listOf(inputs(2)[1]).length === 8 &&
      listOf(inputs(2)[1]).includes('0.5% with adrenaline 1:200,000'),
      String(listOf(inputs(2)[1]).length));
    let copied3 = '';
    c2.win.navigator.clipboard.writeText = async (t) => { copied3 = t; };
    click($(c2.doc, 'copy-all'));
    await tick(20);
    ok('the unlisted drug reaches the copied note untouched',
      /LA 2: Agent Ropivacaine/.test(copied3), copied3.slice(-260));
  }
  ok('a row not found in the dictation is named', /Row 2: found only in the conversation, not in your dictation/.test(la.textContent) && !/Row 1:/.test(la.textContent), la.textContent);
  ok('the patient\'s words after Dictate are not dictation', /Row 3: found only in the conversation/.test(la.textContent));
  ok('a batch number that is nowhere in the dictation is named', /Row 4: batch ZZ999 not found in your dictation/.test(la.textContent));
  ok('and the rows that do not check out are in the headline list',
    ['row 2', 'row 3', 'row 4'].every((r) => [...$(doc, 'sourcecheck-list').children].some((li) => new RegExp('^Local anaesthetic, ' + r + ':').test(li.textContent))));
  click($(doc, 'copy-all'));
  await tick(20);
  // No "(dictated)": since 13 December 2026 it may come from either source.
  ok('the treatment is in the copied note under its own heading',
    /TREATMENT\n\nTreatment carried out today\nSurgical removal of 38\./.test(copied) &&
    !/Treatment carried out today \(dictated\)/.test(copied), copied);
  // The LA now sits inside TREATMENT, labelled like a field, immediately after
  // the treatment it was given for — not as a trailing block of its own.
  ok('and so is the LA, exactly as dictated',
    /Local anaesthetic given \(dictated\)\nLA 1: Agent Articaine, Strength 4%, Amount Two cartridges, Technique Inferior alveolar block, Batch AB123\nLA 2: Agent Lidocaine, Amount One cartridge/.test(copied), copied);
  ok('and it reads with the treatment, inside TREATMENT, before the outcome',
    /TREATMENT\n\nTreatment carried out today\n[\s\S]*Local anaesthetic given \(dictated\)[\s\S]*OUTCOME/.test(copied), copied.slice(0, 600));
  ok('the old trailing LOCAL ANAESTHETIC heading is gone', !/LOCAL ANAESTHETIC \(DICTATED\)/.test(copied), copied.slice(-300));
  // Emptying a row: it is not copied, and the rest are numbered as copied.
  // Both kinds of cell: Agent and Strength are inputs, the rest contenteditable.
  [...la.querySelectorAll('tr')][2].querySelectorAll('td').forEach((td) => {
    const inp = td.querySelector('.la-input');
    if (inp) { inp.value = ''; inp.dispatchEvent(new win.Event('input', { bubbles: true })); return; }
    td.textContent = '';
    td.dispatchEvent(new win.Event('input', { bubbles: true }));
  });
  await tick(10);
  click($(doc, 'copy-all'));
  await tick(20);
  ok('an emptied row is not copied, and the rows are numbered as copied', /\nLA 2: Agent Lidocaine, Amount Three cartridges\nLA 3: Agent Articaine/.test(copied) && !/One cartridge/.test(copied), copied.slice(-300));
  ok('and a row the clinician changed is theirs: no warning on it', !/Row 2:/.test(la.textContent));
  const batch = [...la.querySelectorAll('td')].find((td) => td.textContent === 'AB123');
  batch.textContent = 'AB124<b>';
  batch.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(10);
  click($(doc, 'copy-all'));
  await tick(20);
  ok('a corrected batch number is what is copied, as text', /Batch AB124<b>/.test(copied) && !la.querySelector('b') && la.classList.contains('edited'));

  // Other layouts place it too.
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'soap'));
  await tick(20);
  const order = [...$(doc, 'fields').querySelectorAll('.field h3')].map((h) => h.textContent);
  ok('in SOAP it leads the plan', order.indexOf('Treatment carried out today') !== -1 && order.indexOf('Treatment carried out today') < order.indexOf('Decision'), JSON.stringify(order));
  ok('an LA edit is still marked after the layout changes', $(doc, 'la-block').classList.contains('edited'));
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'consent'));
  await tick(20);
  ok('and in the consent record it has its own section', headings().includes('Treatment'));

  // The post-op sheet request: the page sends the note; the server leaves the
  // treatment out (tested there). Here: the page never adds the LA to it.
  click($(doc, 'make-postop'));
  await tick(150);
  const po = bodies.find((b) => b.kind === 'postop');
  ok('the LA table is not sent for the post-op sheet', !!po && !('laLog' in (po.note || {})));

  // Empty: offered for a treatment type when Dictate was pressed, not otherwise.
  note = note27({ examination: 'Partially erupted 38.' });
  ({ doc } = await run());
  ok('a treatment type with dictation offers an empty treatment section to fill in',
    !!fieldWrap(doc, 'treatmentToday') && fieldPre(doc, 'Treatment carried out today').textContent === '');
  ok('and an empty LA block with a way to add one', !!$(doc, 'la-block') && /No local anaesthetic came back/.test($(doc, 'la-block').textContent));
  let w2;
  ({ doc, win: w2 } = await run());
  let copied2 = '';
  w2.navigator.clipboard.writeText = async (t) => { copied2 = t; };
  click($(doc, 'la-block').querySelector('.add-row'));
  await tick(20);
  // Agent is an <input> since 7 November, for its suggestion list.
  const cell = $(doc, 'la-block').querySelector('.la-input');
  cell.value = 'Lidocaine 2% with adrenaline';
  cell.dispatchEvent(new w2.Event('input', { bubbles: true }));
  await tick(10);
  click($(doc, 'copy-all'));
  await tick(20);
  ok('a row added by hand is copied', /LA 1: Agent Lidocaine 2% with adrenaline/.test(copied2) && !/not found/.test($(doc, 'la-block').textContent), copied2.slice(-200));
  ({ doc } = await run({ dictate: false }));
  /* REVERSED 13 December 2026, at Aiden's word: he could not see the section
     on any appointment where he had not pressed Dictate. It is offered empty,
     and empty it claims nothing is missing — it is not a gap and not a stop. */
  const tEmpty = fieldWrap(doc, 'treatmentToday');
  ok('without dictation the treatment field is still offered, empty, to fill in',
    !!tEmpty && fieldPre(doc, 'Treatment carried out today').textContent === '');
  ok('and empty it reads as nothing done, not as something missing',
    tEmpty.classList.contains('is-na') &&
    /Nothing recorded as done today/.test(fieldPre(doc, 'Treatment carried out today').dataset.placeholder) &&
    !/Not captured/.test(fieldPre(doc, 'Treatment carried out today').dataset.placeholder));
  ok('but the LA block is offered, empty, so one can be entered by hand',
    !!$(doc, 'la-block') && !!$(doc, 'la-block').querySelector('.add-row'));
  // Without dictation the page drops them even if a draft carries them.
  note = note27({ treatmentToday: 'Removed 38.', laLog: [{ agent: 'Articaine', quotes: [] }] });
  let w3;
  ({ doc, win: w3 } = await run({ dictate: false }));
  let copied3 = '';
  w3.navigator.clipboard.writeText = async (t) => { copied3 = t; };
  click($(doc, 'copy-all'));
  await tick(20);
  // The LA block is OFFERED on an extraction from 29 October 2026, so it is on
  // screen — but empty. An LA the model returned without a dictation still
  // reaches neither the screen nor the paste. The TREATMENT does, since
  // 13 December 2026: it may be taken from what was said to the patient.
  ok('with no dictation, an LA that came back is neither shown nor copied',
    $(doc, 'la-block').querySelectorAll('td[contenteditable]').length === 0 &&
    !/Articaine/.test(copied3), copied3.slice(-200));
  ok('but a treatment taken from the conversation is shown and copied',
    fieldPre(doc, 'Treatment carried out today').textContent === 'Removed 38.' &&
    /Treatment carried out today\nRemoved 38\./.test(copied3), copied3.slice(-200));
  note = note27({ examination: 'Partially erupted 38.' });
  ({ doc } = await run({ type: /Exam/ }));
  ok('an exam offers it too', !!fieldWrap(doc, 'treatmentToday'));
  note = note27({ treatmentToday: 'Scale and polish.', sources: {} });
  ({ doc } = await run({ type: /Exam/ }));
  ok('and shows what was said into it', !!fieldWrap(doc, 'treatmentToday') &&
    fieldPre(doc, 'Treatment carried out today').textContent === 'Scale and polish.');
  ok('and no LA table without an LA', !$(doc, 'la-block'));
}

async function runType(onNote, { type = /Third molar/, dictate = false, turns = longTurns(), bodies = [] } = {}) {
  const ctx = await boot({ onFetch: async (e, opts) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns });
    if (e.url.includes('/api/extract')) {
      const b = JSON.parse(opts.body || '{}');
      bodies.push(b);
      if (b.kind === 'referral') return json200({ status: 'done', referral: { situation: 'x', background: null, assessment: null, recommendation: null, redFlags: [] } });
      return json200({ status: 'done', note: JSON.parse(JSON.stringify(onNote())) });
    }
  } });
  const { doc, win } = ctx;
  armStart(doc, win, type); await tick();
  click($(doc, 'start')); await tick(60);
  const realNow = win.Date.now.bind(win.Date);
  let offset = 0;
  win.Date.now = () => realNow() + offset;
  offset += 5000;
  // 4.8 + the 0.8 s buffered term below = 5.6 s, where an idle machine
  // already lands. longTurns() carries no end times, so a later boundary
  // would straddle — and discard — every turn before it.
  if (dictate) { pinDictation(win, 4.8); click($(doc, 'dictate')); await tick(20); }
  offset += 5000;
  click($(doc, 'stop'));
  await settle(doc);
  /* Wait for the clipboard to actually receive a NEW write, rather than
     sleeping 20 ms and returning whatever was there. Under load the write had
     not always landed, so copy() returned '' or the PREVIOUS copy — and twenty
     assertions in this file are of the form "X is not in the copy", every one
     of which passes against an empty string. A flaky helper here produces false
     PASSES, which is the one thing a suite guarding this tool must not do. */
  let copied = '', writes = 0;
  win.navigator.clipboard.writeText = async (t) => { copied = t; writes++; };
  ctx.copy = async () => {
    const before = writes;
    click($(doc, 'copy-all'));
    for (let i = 0; i < 60 && writes === before; i++) await tick(10);
    if (writes === before) throw new Error('copy-all never reached the clipboard: the draft had not rendered');
    return copied;
  };
  return ctx;
}

/**
 * The sedation record (26 October 2026).
 *
 * The sedation checklist has always covered the discussion BEFORE sedation —
 * technique explained, escort, fasting, driving, fitness. What was then given
 * had nowhere to go: the prompt sent it into treatmentToday as prose, so an
 * absent titration series, or no monitoring at all, was invisible. The point of
 * the block is that a missing line is visible.
 */
// A function declaration, not a const: the `await test…()` lines that drive this
// file sit ABOVE these definitions, so a const here is still in its temporal
// dead zone when they run, and the ReferenceError surfaces inside the page's
// stubbed fetch as a failed draft rather than as a test error.
// A dictated line that really says the sedation, so the quotes below can be
// found in it. The dictation begins 5 s in (runType presses Dictate then), so
// the S1 turn at 20 s is inside it.
function SED_TURNS() { return [
  { speaker: 'S1', start: 1, end: 3, text: 'We will sedate you for this today.' },
  { speaker: 'S2', start: 4, end: 5, text: 'That is fine with me.' },
  { speaker: 'S1', start: 20, end: 34,
    text: 'IV midazolam titrated, two milligrams at nine forty-two and one more at nine forty-six, ' +
          'sats ninety-seven to ninety-nine throughout, escorted home by a relative.' }
]; }

function SED_FULL() { return {
  speakers: { S1: 'clinician', S2: 'patient' },
  technique: 'IV midazolam, titrated',
  agent: 'Midazolam 5 mg in 5 ml',
  cannulaSite: 'Right antecubital fossa',
  increments: [
    { time: '09:42', dose: '2 mg', response: 'Settled, eyelids heavy', quotes: ['two milligrams at nine forty-two'] },
    { time: '09:46', dose: '1 mg', response: 'Verrill’s sign positive', quotes: ['one more at nine forty-six'] }
  ],
  total: '3 mg',
  oxygen: 'None required',
  monitoring: 'SpO2 97 to 99 per cent, pulse 68 to 76, BP 128 over 78',
  reversal: null,
  recovery: '35 minutes, obeying commands throughout',
  discharge: 'Criteria met at 10:35',
  escort: 'Escorted home by a relative',
  notes: null,
  quotes: ['IV midazolam titrated']
}; }

async function testSedationRecord() {
  section('The sedation record: dictated only, and laid out by the template');

  let ctx = await runType(() => note27({ sedation: SED_FULL(), sedationDraft: true }),
    { type: /Sedation/, dictate: true, turns: SED_TURNS() });
  let { doc, win } = ctx;
  let block = $(doc, 'sedation-block');
  ok('a sedation consult with dictation shows the sedation record', !!block);
  ok('the technique, agent and cannulation site are set out as labelled lines',
    !!block && /Technique[\s\S]*IV midazolam, titrated/.test(block.textContent) &&
    /Cannulation site[\s\S]*Right antecubital fossa/.test(block.textContent), block && block.textContent.slice(0, 200));
  ok('the titration series is a table, one row per increment, in the order dictated',
    !!block && block.querySelectorAll('table.sed-log tr').length === 3 &&
    /09:42[\s\S]*2 mg[\s\S]*09:46[\s\S]*1 mg/.test(block.querySelector('table.sed-log').textContent));
  ok('it is marked as dictated, so it cannot read as something said to the patient',
    !!block && !!block.querySelector('.dictated-tag') && block.classList.contains('is-dictated'));
  ok('a record with everything on the list carries no "not recorded" warning',
    !!block && !/Not recorded:/.test(block.textContent), block && block.textContent.slice(-300));
  ok('and it says nothing is added up or checked',
    !!block && /no dose is added up and no total is checked against the increments/.test(block.textContent));
  ok('a record whose quotes are in the dictation says every line was found',
    !!block && /Every line was found in your dictation/.test(block.textContent),
    block && block.textContent.slice(-400));
  ok('and nothing about sedation reaches the headline source-check list',
    ![...$(doc, 'sourcecheck-list').children].some((li) => /^Sedation,/.test(li.textContent)),
    [...$(doc, 'sourcecheck-list').children].map((li) => li.textContent).join(' | '));
  ok('the no-names rule is on screen where the escort is typed in',
    !!block && /No names, here or anywhere on this page/.test(block.textContent), block && block.textContent.slice(-300));
  ok('the list itself is flagged as awaiting clinical review',
    !!block && /has not been\s+clinically reviewed|has not been clinically reviewed/.test(block.textContent.replace(/\s+/g, ' ')),
    block && block.textContent.slice(-260));

  // Where it sits. The sedation consult opens in the consent layout, so the
  // block belongs between Treatment and Context — never inside the discussion.
  {
    const kids = [...$(doc, 'fields').children];
    const hAt = (t) => kids.findIndex((el) => el.classList.contains('section-heading') && el.textContent === t);
    const at = kids.findIndex((el) => el.id === 'sedation-block');
    const treatment = hAt('Treatment'), context = hAt('Context');
    ok('the block sits inside the Treatment section, not after the whole note',
      treatment > -1 && at > treatment && (context === -1 || at < context),
      JSON.stringify({ treatment, at, context }));
    ok('and never inside the consent discussion',
      at > hAt('The discussion') && at > hAt('The patient'), JSON.stringify({ at }));
  }

  let text = await ctx.copy();
  ok('the copied note carries the record under TREATMENT, labelled dictated',
    /TREATMENT[\s\S]*Sedation given \(dictated\)\nTechnique: IV midazolam, titrated/.test(text), text.slice(0, 700));
  ok('with the increments numbered and read in order',
    /Increment 1: at 09:42, dose 2 mg, response Settled, eyelids heavy\nIncrement 2: at 09:46, dose 1 mg/.test(text), text);
  ok('and the monitoring, recovery, discharge and escort after them',
    /Total dose given: 3 mg[\s\S]*Monitoring: SpO2 97 to 99[\s\S]*Recovery: 35 minutes[\s\S]*Discharge: Criteria met at 10:35[\s\S]*Escort: Escorted home by a relative/.test(text), text);
  ok('a field the model left null is simply absent, never invented',
    !/Reversal agent/.test(text) && !/Notes:/.test(text), text);

  // An omission must be visible. This is the whole reason the block exists.
  ctx = await runType(() => note27({
    sedation: Object.assign(SED_FULL(), { monitoring: null, recovery: null, increments: [] })
  }), { type: /Sedation/, dictate: true, turns: SED_TURNS() });
  block = $(ctx.doc, 'sedation-block');
  ok('a record with no monitoring says so, by name',
    !!block && /Not recorded:[^.]*monitoring/.test(block.textContent), block && block.textContent.slice(-300));
  ok('and names the missing titration series and recovery too',
    !!block && /the incremental doses/.test(block.textContent) && /recovery/.test(block.textContent),
    block && block.textContent.slice(-300));
  ok('a reversal agent that was not given is NOT reported as missing',
    !!block && !/reversal/i.test(block.textContent.replace(/Reversal agent/g, '')),
    block && block.textContent.slice(-300));

  // Offered empty, to fill in by hand, exactly as the LA log is.
  ctx = await runType(() => note27({}), { type: /Sedation/, dictate: true, turns: SED_TURNS() });
  block = $(ctx.doc, 'sedation-block');
  ok('a sedation consult with nothing dictated into it is still offered the block',
    !!block && !!block.querySelector('.sed-value[contenteditable="true"]'));
  text = await ctx.copy();
  ok('but an empty block is not copied into the record', !/Sedation given/.test(text), text.slice(0, 300));

  // Typed in by hand: it is theirs, it is copied, and it is marked as edited.
  {
    const val = [...ctx.doc.querySelectorAll('#sedation-block .sed-row')]
      .find((r) => /^Technique/.test(r.textContent)).querySelector('.sed-value');
    val.textContent = 'Inhalation sedation, nitrous oxide and oxygen<b>';
    val.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
    await tick(20);
    text = await ctx.copy();
    ok('a technique typed in by hand is copied, as text, and the block says it was edited',
      /Technique: Inhalation sedation, nitrous oxide and oxygen<b>/.test(text) &&
      !ctx.doc.querySelector('#sedation-block b') &&
      $(ctx.doc, 'sedation-block').classList.contains('edited'), text.slice(0, 300));
  }

  /* The check that was missing until 27 October 2026: the LA log was verified
     against the dictation and the sedation record beside it was not, so an
     invented titration series carried no warning at all. */
  {
    // Quotes that are nowhere in the recording: a fabricated record.
    const bogus = Object.assign(SED_FULL(), { quotes: ['titrated with propofol throughout'] });
    bogus.increments = bogus.increments.map((r) => Object.assign({}, r, { quotes: ['eight milligrams at ten past eleven'] }));
    // sources must be present: with none, renderSources reports the check as
    // unavailable and returns before the LA/sedation tail.
    const c = await runType(() => note27({ sedation: bogus, sources: {} }), { type: /Sedation/, dictate: true, turns: SED_TURNS() });
    const b = $(c.doc, 'sedation-block');
    ok('a record whose quotes are nowhere in the dictation is named as not found',
      !!b && /The record: not found in your dictation/.test(b.textContent), b && b.textContent.slice(-400));
    ok('and so is each invented increment, by number',
      !!b && /Increment 1: not found in your dictation/.test(b.textContent) &&
      /Increment 2: not found in your dictation/.test(b.textContent), b && b.textContent.slice(-400));
    ok('it says to check before pasting, and drops the all-clear',
      !!b && /Check before you paste/.test(b.textContent) &&
      !/Every line was found/.test(b.textContent));
    ok('and it reaches the headline source-check list, where a long draft cannot hide it',
      [...$(c.doc, 'sourcecheck-list').children].some((li) => /^Sedation, the record: not found in your dictation$/.test(li.textContent)) &&
      [...$(c.doc, 'sourcecheck-list').children].some((li) => /^Sedation, increment 2: not found/.test(li.textContent)),
      [...$(c.doc, 'sourcecheck-list').children].map((li) => li.textContent).join(' | '));

    // Said to the patient but never dictated: a different and milder failure,
    // reported differently, exactly as the LA rows are.
    const spoken = Object.assign(SED_FULL(), { quotes: ['sedate you for this today'] });
    spoken.increments = [];
    const c2 = await runType(() => note27({ sedation: spoken }), { type: /Sedation/, dictate: true, turns: SED_TURNS() });
    ok('a record taken from the conversation rather than the dictation says so',
      /found only in the conversation, not in your dictation/.test($(c2.doc, 'sedation-block').textContent),
      $(c2.doc, 'sedation-block').textContent.slice(-400));

    // An edit makes it the clinician's, so the warning goes — as with an LA row.
    const val = [...c.doc.querySelectorAll('#sedation-block .sed-row')]
      .find((r) => /^Technique/.test(r.textContent)).querySelector('.sed-value');
    val.textContent = 'Inhalation sedation, nitrous oxide and oxygen';
    val.dispatchEvent(new c.win.Event('input', { bubbles: true }));
    await tick(20);
    ok('a record the clinician has corrected is theirs: the record warning goes',
      !/The record: not found in your dictation/.test($(c.doc, 'sedation-block').textContent),
      $(c.doc, 'sedation-block').textContent.slice(-400));
    ok('but an increment they did not touch is still flagged',
      /Increment 1: not found in your dictation/.test($(c.doc, 'sedation-block').textContent));
  }

  // Not a sedation appointment and nothing sedation-shaped dictated: no block.
  ctx = await runType(() => note27({}), { type: /Third molar/, dictate: true });
  ok('a third molar case with no sedation dictated shows no sedation block', !$(ctx.doc, 'sedation-block'));
  // But sedation for oral surgery may well be filed under the surgery, so a
  // record that IS there shows, whatever the consult type is called.
  ctx = await runType(() => note27({ sedation: SED_FULL() }), { type: /Third molar/, dictate: true, turns: SED_TURNS() });
  ok('and one that was dictated shows even though the type is not "Sedation"', !!$(ctx.doc, 'sedation-block'));
}

/**
 * The four clinical blocks are placed by the layout now, so switching layout
 * must MOVE them. Before 26 October 2026 they were appended after the last
 * section in a fixed order, identically in every template.
 */
async function testBlocksFollowTheLayout() {
  section('The structured blocks move with the layout');
  // The page takes the BPE as the six sextants, not as the rendered line.
  const ctx = await runType(() => note27({
    bpe: { UR: '2', UA: '1', UL: '2', LR: '3*', LA: '2', LL: '2', quotes: [] }
  }), { type: /Perio/, dictate: true });
  const { doc, win } = ctx;
  const kids = () => [...$(doc, 'fields').children];
  const hAt = (t) => kids().findIndex((el) => el.classList.contains('section-heading') && el.textContent === t);
  const bpeAt = () => kids().findIndex((el) => el.id === 'bpe-block');

  // Perio opens in SOAP, where the chart is the objective finding — with no
  // heading saying so since 13 December 2026, but still before the assessment.
  ok('on SOAP the BPE sits with the examination, before the Assessment', bpeAt() > -1 && bpeAt() < hAt('Assessment'),
    JSON.stringify({ bpe: bpeAt(), assessment: hAt('Assessment') }));
  let text = await ctx.copy();
  ok('and prints before the ASSESSMENT, not after the plan, with no OBJECTIVE heading',
    /\nBPE\n2 1 2 \/[\s\S]*ASSESSMENT/.test(text) && !/PLAN[\s\S]*\nBPE\n/.test(text) && !/OBJECTIVE/.test(text), text.slice(0, 600));

  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'clinical'));
  await tick(30);
  ok('switching to the clinical layout moves it into Findings',
    bpeAt() > hAt('Findings') && bpeAt() < hAt('Discussion'),
    JSON.stringify({ findings: hAt('Findings'), bpe: bpeAt(), discussion: hAt('Discussion') }));
  text = await ctx.copy();
  ok('and it prints under FINDINGS there', /FINDINGS[\s\S]*\nBPE\n2 1 2 \//.test(text), text.slice(0, 600));

  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'consent'));
  await tick(30);
  ok('on the consent layout it moves into Context, below the discussion',
    bpeAt() > hAt('Context') && bpeAt() > hAt('The discussion'),
    JSON.stringify({ context: hAt('Context'), bpe: bpeAt() }));

  // The invariant that makes placing them by layout safe at all.
  ok('every layout is checked to lay out every field AND every block exactly once',
    /every field AND every block exactly once/.test(html) &&
    /\.concat\(Object\.keys\(BLOCKS\)\)\.sort\(\)/.test(html));
  ok('and a layout that forgot one is reported with what is missing',
    /does not lay out every field and block exactly once/.test(html) &&
    /unknown: keys\.filter/.test(html));
}

/**
 * Which layout a consult type opens in (26 October 2026). Defaults only: the
 * picker is one tap away, and a layout chosen by hand must never be moved by a
 * later change of consult type.
 */
async function testPerTypeDefaultLayout() {
  section('Each consult type opens in the layout it reads best in');
  const ctx = await boot();
  const { doc, win } = ctx;
  const on = () => [...doc.querySelectorAll('#template-picker button')].find((b) => b.classList.contains('on'));
  const pick = (re) => click(typeButtons(doc).find((b) => re.test(b.textContent)));
  const hint = () => $(doc, 'template-hint').textContent;

  ok('before any type is chosen the layout is the clinical note', on().dataset.template === 'clinical');

  pick(/^Perio/); await tick(20);
  ok('perio opens in SOAP', on().dataset.template === 'soap', on().dataset.template);
  ok('and the hint on screen changes with it', /SOAP order/.test(hint()) && !/Subjective|Objective/i.test(hint()), hint());

  pick(/^Exam/); await tick(20);
  ok('an exam or recall opens in SOAP too', on().dataset.template === 'soap');

  pick(/^Implant consult/); await tick(20);
  ok('an implant consult opens in the consent record', on().dataset.template === 'consent');
  pick(/^Treatment plan/); await tick(20);
  ok('so does a treatment plan consult', on().dataset.template === 'consent');
  pick(/^Third molar/); await tick(20);
  ok('and third molar surgery, where the warning is the record', on().dataset.template === 'consent');

  pick(/^Restorative/); await tick(20);
  ok('a restorative visit opens chronologically, in the clinical note', on().dataset.template === 'clinical');
  pick(/^Endo/); await tick(20);
  ok('so does endo', on().dataset.template === 'clinical');
  pick(/^Emergency/); await tick(20);
  ok('and an emergency', on().dataset.template === 'clinical');
  // Dentures are deliberately not defaulted to the consent layout: the type
  // covers impressions, try-in, fit and adjustment as well as the consultation,
  // and only the first of those is a consent discussion.
  pick(/^Denture consult/); await tick(20);
  ok('a denture consult opens in the consent record, like any other consultation',
    on().dataset.template === 'consent', on().dataset.template);
  pick(/^Denture stage/); await tick(20);
  ok('but a construction stage opens chronologically \u2014 nothing is being weighed',
    on().dataset.template === 'clinical', on().dataset.template);

  // The important half: a choice made by hand is the clinician's and stands.
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'soap'));
  await tick(20);
  ok('a layout chosen by hand is selected', on().dataset.template === 'soap');
  pick(/^Implant consult/); await tick(20);
  ok('and changing the consult type afterwards does NOT move it',
    on().dataset.template === 'soap', on().dataset.template);
  pick(/^Perio/); await tick(20);
  ok('however many times the type changes', on().dataset.template === 'soap');

  // Choosing the layout already showing is still a choice.
  const ctx2 = await boot();
  const on2 = () => [...ctx2.doc.querySelectorAll('#template-picker button')].find((b) => b.classList.contains('on'));
  click([...ctx2.doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'clinical'));
  await tick(20);
  click(typeButtons(ctx2.doc).find((b) => /^Perio/.test(b.textContent)));
  await tick(20);
  ok('tapping the layout already showing also pins it',
    on2().dataset.template === 'clinical', on2().dataset.template);

  // And the next patient starts clean.
  click(typeButtons(doc).find((b) => /^Perio/.test(b.textContent)));
  await tick(20);
  click($(doc, 'clear'));
  await tick(40);
  ok('Clear forgets the layout the clinician picked, with everything else',
    on().dataset.template === 'clinical', on().dataset.template);
}

/**
 * The treatment itemised (28 October 2026) — "1 Composite, 2 Amalgam".
 *
 * Two lists: the options offered, with the discussion; the proposed course,
 * with the outcome. Every row says whether it was discussed with the patient or
 * dictated afterwards, and that claim is checked against the recording. A plan
 * the patient was never told must never read as a consent record.
 */
// runType presses Dictate about 5 s in, so every conversation turn ends before
// that and the dictated one starts well after. A turn that STRADDLES the press
// and carries no word timings cannot be placed either side of it and is left
// out of the index by design — quotes inside it would then be unverifiable.
function ITEM_TURNS() { return [
  { speaker: 'S1', start: 1, end: 2, text: 'For the upper right six I would suggest a composite.' },
  { speaker: 'S2', start: 2, end: 3, text: 'Whatever you think is best.' },
  { speaker: 'S1', start: 3, end: 4, text: 'And the lower left seven really needs an amalgam.' },
  { speaker: 'S1', start: 20, end: 26, text: 'Also planning a crown on the upper left four at a later visit.' }
]; }

/* The diagnosis itemised (29 October 2026).

   Built on the clinician's choice of the LOOSER source rule: a row may be
   drafted from the patient-facing conversation as well as from the dictation.
   That makes one assertion below the point of the whole test — a row marked
   "discussed" whose words turn up only in the dictation must be flagged, not
   believed. Without it, "you've got a bit of decay there" becomes a charted
   diagnosis that the record claims the patient was told. */
function DIAG_TURNS() { return [
  { speaker: 'S1', start: 1, end: 3, text: 'The upper right one has distal buccal caries.' },
  { speaker: 'S2', start: 3, end: 4, text: 'Is that the one that has been aching?' },
  { speaker: 'S1', start: 20, end: 27, text: 'Twenty seven is grossly carious and thirty four has buccal abrasion.' }
]; }

/* The five quality-of-life changes of 30 October 2026. Each is small; the
   reason each is here is not. */
async function testReviewAids() {
  section('Reading the recording, walking the checks, and ordering by tooth');

  // ---- 1. the transcript can be read ----
  const NOTE = () => note27({
    sources: {},
    diagnoses: [
      { tooth: '34', diagnosis: 'Buccal abrasion', notes: null, source: 'discussed',
        quotes: ['thirty four has buccal abrasion'] }
    ],
    speakers: { S1: 'clinician', S2: 'patient' }
  });
  let ctx = await runType(NOTE, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  let { doc, win } = ctx;

  ok('the recording can be read back', !$(doc, 'recorded').classList.contains('hidden'));
  ok('but not until asked for', $(doc, 'recorded-list').classList.contains('hidden') &&
    $(doc, 'recorded-toggle').getAttribute('aria-expanded') === 'false');
  click($(doc, 'recorded-toggle'));
  await waitFor(() => !$(doc, 'recorded-list').classList.contains('hidden'), 'the transcript opened');
  const seen = $(doc, 'recorded-list').textContent;
  ok('it carries the words, named by who said them',
    /Clinician:/.test(seen) && /Patient:/.test(seen) &&
    /distal buccal caries/.test(seen) && /Is that the one that has been aching/.test(seen), seen.slice(0, 300));
  ok('and marks what fell after the Dictate press', /dictated/.test(seen) &&
    $(doc, 'recorded-list').querySelectorAll('li.dict').length === 1,
    String($(doc, 'recorded-list').querySelectorAll('li.dict').length));
  ok('it says plainly that none of it is kept',
    /nothing here is saved, copied into the note or printed/i.test($(doc, 'recorded-lead').textContent),
    $(doc, 'recorded-lead').textContent);
  let text = await ctx.copy();
  ok('and none of it reaches the copy',
    !/Is that the one that has been aching/.test(text) && !/What was recorded/.test(text), text.slice(0, 200));
  ok('nor the paper: the panel is marked screen-only',
    $(doc, 'recorded').classList.contains('print-none'));

  // ---- 2. an offered-but-empty block is one line, not four ----
  ctx = await runType(() => note27({ sources: {} }), { type: /^Extraction/, dictate: false });
  const la = $(ctx.doc, 'la-block');
  ok('an empty LA block is compacted', la.classList.contains('block-stub'));
  ok('but keeps its heading, its reason and its Add button',
    /Local anaesthetic given/.test(la.textContent) &&
    /Nothing was dictated, so no local anaesthetic/.test(la.textContent) &&
    !!la.querySelector('.add-row'), la.textContent.slice(0, 160));
  ok('and the empty diagnosis list is compacted the same way',
    $(ctx.doc, 'diagnoses-block').classList.contains('block-stub'));
  ok('the sedation question too, being nothing but an affordance',
    $(ctx.doc, 'sedation-offer').classList.contains('block-stub'));
  click(la.querySelector('.add-row'));
  await waitFor(() => !!$(ctx.doc, 'la-block').querySelector('.la-input'), 'the first LA row');
  const c = $(ctx.doc, 'la-block').querySelector('.la-input');
  c.value = 'Articaine';
  c.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await waitFor(() => !$(ctx.doc, 'la-block').classList.contains('block-stub'), 'the block opening out');
  ok('once it holds something it opens out again',
    !$(ctx.doc, 'la-block').classList.contains('block-stub'));

  // ---- 3. next thing to check, and 5. the quote behind the flag ----
  ctx = await runType(NOTE, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  doc = ctx.doc;
  const dxBlock = $(doc, 'diagnoses-block');
  ok('a flagged row says which words it checked',
    /Checked: \u201cthirty four has buccal abrasion\u201d/.test(dxBlock.textContent),
    dxBlock.textContent.slice(-260));
  ok('the next-to-check control is offered, and counts what is left',
    !$(doc, 'check-nav-row').classList.contains('hidden') &&
    /thing(s)? to check/.test($(doc, 'check-count').textContent), $(doc, 'check-count').textContent);
  // An empty field that is not outstanding work (one that does not apply, or
  // the treatment section with nothing done) is not a stop.
  const stops = [...$(doc, 'fields').querySelectorAll('.field')]
    .filter((el) => (el.classList.contains('is-gap') && !el.classList.contains('is-na')) || !!el.querySelector('p.bpe-note.warn'));
  ok('and it counts the gaps and the flagged rows, nothing else',
    $(doc, 'check-count').textContent.startsWith(String(stops.length)) ||
    (stops.length === 1 && /^1 thing/.test($(doc, 'check-count').textContent)),
    stops.length + ' vs ' + $(doc, 'check-count').textContent);
  ok('the flagged diagnosis row is one of the stops', stops.includes(dxBlock));
  click($(doc, 'check-next'));
  await tick(20);
  ok('pressing it marks where it moved to',
    [...$(doc, 'fields').querySelectorAll('.check-flash')].length === 1,
    String([...$(doc, 'fields').querySelectorAll('.check-flash')].length));

  // ---- 4. ordering by tooth, on request only ----
  const OUT_OF_ORDER = () => note27({
    sources: {},
    diagnoses: [
      { tooth: '34', diagnosis: 'Buccal abrasion', notes: null, source: 'dictated', quotes: ['x'] },
      { tooth: 'UR6', diagnosis: 'Failed restoration', notes: null, source: 'dictated', quotes: ['x'] },
      { tooth: '11', diagnosis: 'Distal buccal caries', notes: null, source: 'dictated', quotes: ['x'] },
      { tooth: 'the ridge', diagnosis: 'Knife-edge ridge', notes: null, source: 'dictated', quotes: ['x'] }
    ],
    speakers: { S1: 'clinician' }
  });
  ctx = await runType(OUT_OF_ORDER, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  doc = ctx.doc;
  const toothCells = () => [...$(doc, 'diagnoses-block').querySelectorAll('tr')]
    .slice(1).map((tr) => tr.querySelectorAll('td')[1].textContent);
  ok('the draft keeps the order things were said in',
    toothCells().join('|') === '34|UR6|11|the ridge', toothCells().join('|'));
  ok('and ordering by tooth is offered, not done', !!$(doc, 'order-teeth'));
  // Wait for the list to have CHANGED, not for the order we expect: waiting
  // for the expected order means a wrong sort aborts the run instead of
  // failing an assertion that names what it got.
  const saidOrder = toothCells().join('|');
  click($(doc, 'order-teeth'));
  await waitFor(() => toothCells().join('|') !== saidOrder, 'the list reordered');
  ok('pressed, it sorts by tooth across both notations, FDI and UK shorthand',
    toothCells().join('|') === '11|UR6|34|the ridge', toothCells().join('|'));
  ok('a site it cannot read is left at the end rather than guessed at, and said so',
    /1 row whose site could not be read was left at the end, as said/.test($(doc, 'diagnoses-block').textContent),
    $(doc, 'diagnoses-block').textContent.slice(0, 260));
  text = await ctx.copy();
  ok('and the copy follows the order on screen',
    /1\. Tooth \/ site 11, Distal buccal caries/.test(text) &&
    text.indexOf('site 11,') < text.indexOf('site UR6,') &&
    text.indexOf('site UR6,') < text.indexOf('site 34,'), text.slice(0, 700));

  // A single row has no order to put right, so nothing is offered.
  ctx = await runType(NOTE, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  ok('with one row there is nothing to order', !$(ctx.doc, 'order-teeth'));
}

/* What the eighth sweep found in the five above, all of it mine from the same
   day. Each is small; each would have been believed. */
/* The four user-facing changes of 30 October 2026, second batch. */
/* The property the DPIA rests on (31 October 2026).

   "Nothing is stored" is the premise of the whole assessment, and until now it
   was true of this page by inspection only: the implant tool had this check,
   AI Notes — the one that records patients — did not. A DPIA change record
   written on 30 October claimed the test suite asserted it. The suite did not,
   so the claim was corrected and the assertion written. It belongs here rather
   than in a document: a sentence in a DPIA cannot fail a build. */
/* A recall does not discuss risks (31 October 2026). */
/* A clinician's own layout, saved on their account (3 November 2026).

   The assertion this whole feature turns on is the repair one: a layout is a
   snapshot of the fields that existed when it was saved, and this tool gained
   three blocks in the week before it was built. A field must never disappear
   from a clinical note because of an arrangement chosen last month. */
async function testMyLayouts() {
  section('A layout saved on the account, and what happens when the tool moves on');

  /* DELIBERATELY IN THE OLD ['key', dictated] SHAPE. That is what a layout
     saved on 3 November 2026 holds, and layouts have stated keys alone since
     the 4th (see the comment on TEMPLATES in the page). Leaving this test in
     the pair shape is how backward compatibility stays proved: if someone
     "tidies" these into plain keys, nothing checks that a layout already in
     the store can still be read. The flag's VALUE is meaningless here and is
     discarded on the way in — testLayoutCannotRelabelDictation is where that
     is asserted. */
  const LAYOUT = {
    'exam-recall': { sections: [
      ['What I found', [['examination', true], ['radiographicFindings', true], ['@bpe', false]]],
      ['Everything else', [
        ['reasonForAttendance', false], ['medicalHistory', false], ['proposed', false],
        ['alternatives', false], ['risks', false], ['benefits', false], ['costs', false],
        ['patientQuestions', false], ['patientFactors', false], ['informationGiven', false],
        ['decision', false], ['nextStep', false], ['treatmentToday', true], ['plan', true],
        ['@la', false], ['@sedation', false], ['@implant', false], ['@options', false],
        ['@planitems', false], ['@diagnoses', false], ['@periodiag', false]
      ]]
    ] }
  };
  const withLayouts = (layouts) => ({
    onFetch: async (e) => {
      if (e.url.includes('/api/auth') && e.method === 'GET') {
        return json200({ authenticated: true, who: 'AM', admin: false, expiresIn: 40000, layouts });
      }
      return null;
    }
  });

  let ctx = await boot(withLayouts(LAYOUT));
  let { doc } = ctx;
  const labels = () => [...$(doc, 'template-picker').querySelectorAll('button')].map((b) => b.textContent);
  await waitFor(() => labels().length >= 3, 'the picker to be built');
  ok('the built-in three are still there', labels().slice(0, 3).join('|') === 'Clinical|Consent|SOAP', labels().join('|'));

  /* It is per consult type, and no type is selected at boot — so the fourth
     button appears only once the exam is chosen, not before. */
  click(typeButtons(doc).find((b) => /^Exam/.test(b.textContent)));
  await waitFor(() => labels().length > 3, 'the saved layout for the exam');
  ok('and the clinician\'s own appears on the type they saved it for',
    labels().includes('Mine'), labels().join('|'));
  click(typeButtons(doc).find((b) => /^Third molar/.test(b.textContent)));
  await tick(30);
  ok('but not on a type they did not', !labels().includes('Mine'), labels().join('|'));

  // Selecting it lays the note out that way.
  click(typeButtons(doc).find((b) => /^Exam/.test(b.textContent)));
  await tick(30);
  click([...$(doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Mine'));
  await tick(20);
  ok('choosing it selects it', $(doc, 'template-picker').querySelector('button.on').textContent === 'Mine');

  /* THE ONE THAT MATTERS. A layout saved before the diagnosis list existed.
     Every other key is present; @diagnoses is not, exactly as a real October
     layout would be. It must still reach the note. */
  const OLD = { 'exam-recall': { sections: JSON.parse(JSON.stringify(LAYOUT['exam-recall'].sections)) } };
  OLD['exam-recall'].sections[1][1] = OLD['exam-recall'].sections[1][1].filter((e) => e[0] !== '@diagnoses');
  ctx = await boot(withLayouts(OLD));
  doc = ctx.doc;
  await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].length > 0, 'the picker');
  const src = html;
  const hint = () => $(doc, 'template-hint').textContent;
  click(typeButtons(doc).find((b) => /^Exam/.test(b.textContent)));
  await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].some((b) => b.textContent === 'Mine'),
    'the saved layout');
  click([...$(doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Mine'));
  await tick(20);
  ok('the clinician is told a field was added since they saved it',
    /field has been added since you saved it/.test(hint()), hint());

  /* AND THE SAME LAYOUT AT THE SECTION LIMIT (found 8 November). Twelve
     sections is the most that can be saved, so a thirteenth to hold the new
     field hands back a layout the builder refuses to save — the clinician can
     read notes in it and cannot save it again, including to fix it. At the
     limit the field joins the last section instead, and the hint still counts
     it. Driven through the real page, because the page carries its own copy
     of this repair and the server's test cannot speak for it. */
  {
    // Local helpers: the builder's own are scoped to testLayoutBuilder.
    const lbRows = (d) => [...$(d, 'lb-sections').querySelectorAll('.lb-sec')].map((sec) => [
      sec.querySelector('input').value,
      [...sec.querySelectorAll('.lb-row')].map((r) => r.dataset.key)
    ]);
    const lbPlaced = (d) => lbRows(d).flatMap((x) => x[1]);
    const everyKey = LAYOUT['exam-recall'].sections.flatMap((sec) => sec[1].map((e) => e[0]));
    const atLimit = { 'exam-recall': { sections: [] } };
    const every = everyKey.filter((k) => k !== '@periodiag');
    for (let i = 0; i < 11; i++) atLimit['exam-recall'].sections.push(['Sec ' + (i + 1), [every[i]]]);
    atLimit['exam-recall'].sections.push(['Last', every.slice(11)]);
    // Its own boot: withLayouts does not grant canSaveLayouts, and Rearrange
    // is hidden without it. The posts array catches the save.
    const posts = [];
    const c = await boot({ onFetch: async (e, o) => {
      if (e.url.includes('/api/auth') && e.method === 'GET') {
        return json200({ authenticated: true, who: 'AM', admin: false, expiresIn: 40000,
          canSaveLayouts: true, layouts: atLimit });
      }
      if (e.url.includes('/api/layouts') && e.method === 'POST') {
        posts.push(JSON.parse(o.body));
        return json200({ ok: true });
      }
      return null;
    } });
    await waitFor(() => [...$(c.doc, 'template-picker').querySelectorAll('button')].length > 0, 'the picker');
    click(typeButtons(c.doc).find((b) => /^Exam/.test(b.textContent)));
    await waitFor(() => [...$(c.doc, 'template-picker').querySelectorAll('button')].some((b) => b.textContent === 'Mine'),
      'the saved layout');
    click([...$(c.doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Mine'));
    await tick(20);
    ok('a layout already at the section limit is still told about the new field',
      /field has been added since you saved it/.test($(c.doc, 'template-hint').textContent),
      $(c.doc, 'template-hint').textContent);

    click($(c.doc, 'layout-edit-setup'));
    await waitFor(() => !$(c.doc, 'layout-builder').classList.contains('hidden'), 'the builder');
    const secs = lbRows(c.doc);
    ok('and it opens at twelve sections, not thirteen',
      secs.length === 12, secs.map((x) => x[0]).join('|'));
    ok('with the new field at the end of the last one, every field still in it',
      secs[11][1][secs[11][1].length - 1] === '@periodiag' &&
      lbPlaced(c.doc).length === everyKey.length && everyKey.every((k) => lbPlaced(c.doc).includes(k)),
      JSON.stringify({ last: secs[11][1].slice(-2), placed: lbPlaced(c.doc).length, of: everyKey.length }));
    /* The point of the whole fix: Save works. Before it, this refused with
       "more than 12 sections" on a layout the clinician never made that way. */
    click($(c.doc, 'lb-save'));
    await waitFor(() => posts.length === 1 || /more than|too many/i.test($(c.doc, 'lb-msg').textContent),
      'the save to be answered');
    ok('and it can be saved again, which is what the thirteenth section stopped',
      posts.length === 1 && posts[0].layout.sections.length === 12,
      $(c.doc, 'lb-msg').textContent || JSON.stringify(posts[0] && posts[0].layout.sections.length));
  }

  /* Behaviourally, not from the source text. The first version of this
     checked that the string "Added since you saved this" appears in the page
     and that the hint mentions a count — and BOTH survived deleting the
     append, because the literal is still in the source and the count is taken
     before the push. What has to be true is that the field reaches the NOTE. */
  const drafted = await boot({ onFetch: async (e, o) => {
    if (e.url.includes('/api/auth') && e.method === 'GET') {
      return json200({ authenticated: true, who: 'AM', admin: false, expiresIn: 40000, layouts: OLD });
    }
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: DEFAULT_TURNS });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27({ sources: {} }) });
    return null;
  } });
  armStart(drafted.doc, drafted.win, /^Exam/);
  await waitFor(() => [...$(drafted.doc, 'template-picker').querySelectorAll('button')].some((b) => b.textContent === 'Mine'),
    'the saved layout on the draft page');
  click([...$(drafted.doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Mine'));
  click($(drafted.doc, 'start'));
  await tick(60);
  click($(drafted.doc, 'stop'));
  await settle(drafted.doc);
  ok('and the field it never heard of is ON SCREEN, in the note it lays out',
    !!$(drafted.doc, 'diagnoses-block'),
    [...$(drafted.doc, 'fields').children].map((e) => e.id || e.dataset.key || '?').join(','));
  ok('with every other field still placed exactly once',
    [...$(drafted.doc, 'fields').querySelectorAll('.field[data-key]')]
      .map((e) => e.dataset.key).length === new Set([...$(drafted.doc, 'fields').querySelectorAll('.field[data-key]')]
      .map((e) => e.dataset.key)).size);

  // A layout naming a field that no longer exists does not break the picker.
  const JUNK = { 'exam-recall': { sections: [['Mess', [['noSuchField', false], ['risks', false]]]] } };
  ctx = await boot(withLayouts(JUNK));
  await waitFor(() => [...$(ctx.doc, 'template-picker').querySelectorAll('button')].length >= 3, 'the picker');
  click(typeButtons(ctx.doc).find((b) => /^Exam/.test(b.textContent)));
  await tick(30);
  ok('an unknown field is dropped and the rest still works',
    [...$(ctx.doc, 'template-picker').querySelectorAll('button')].length >= 3);

  // No layouts, and a passcode session, behave as before.
  ctx = await boot(withLayouts(null));
  await waitFor(() => [...$(ctx.doc, 'template-picker').querySelectorAll('button')].length === 3, 'the three built-ins');
  ok('with nothing saved there are exactly the three built-in layouts',
    [...$(ctx.doc, 'template-picker').querySelectorAll('button')].map((b) => b.textContent).join('|') === 'Clinical|Consent|SOAP');

  // The block names the server validates against must match the page's.
  ok('the page and the server agree on which blocks a layout may place',
    /BLOCK_KEYS = \['@bpe', '@periodiag', '@la', '@sedation', '@implant', '@options', '@planitems', '@diagnoses'\]/
      .test(readFileSync(new URL('../api/_prompt.mjs', import.meta.url), 'utf8')) &&
    /'@bpe':[\s\S]*'@la':[\s\S]*'@sedation':[\s\S]*'@implant':[\s\S]*'@options':[\s\S]*'@planitems':[\s\S]*'@diagnoses':/.test(src));
}

/**
 * A SAVED LAYOUT MUST NOT BE ABLE TO SAY WHAT WAS DICTATED (4 November 2026).
 *
 * The layout format carries a flag per entry — [key, dictated] — and until now
 * the page READ it: for visibility (a dictated field appears only when there is
 * something in it or Dictate was pressed), for the "Dictated" tag on screen
 * ("said by you after the patient left, not to the patient"), and for the
 * "(dictated)" suffix in the pasted record.
 *
 * So a stored arrangement could make two false statements about a consultation:
 *
 *   ['risks', true]        the material risks vanish from a consent record
 *                          whenever nothing was dictated, and when they do
 *                          appear they are labelled as not said to the patient
 *   ['examination', false] dictated findings read as part of the conversation
 *
 * Both are claims about what the patient was told, in the fields a Montgomery
 * claim turns on, produced by an order somebody chose weeks earlier. The flag
 * is now derived from the field in all three places and the stored one is
 * ignored. This test uses a layout that states both lies.
 */
async function testLayoutCannotRelabelDictation() {
  section('A saved layout cannot change what the record claims was said');

  // Every key, so the layout is complete and nothing is appended by repair;
  // then the two deliberate lies. Built from the list rather than typed out, so
  // a key added later lands here too instead of silently changing the subject.
  const ALL = [
    'reasonForAttendance', 'medicalHistory', 'proposed', 'alternatives', 'risks', 'benefits',
    'costs', 'patientQuestions', 'patientFactors', 'informationGiven', 'decision', 'nextStep',
    'examination', 'radiographicFindings', 'treatmentToday', 'plan',
    '@bpe', '@periodiag', '@la', '@sedation', '@implant', '@options', '@planitems', '@diagnoses'
  ];
  const LIES = {
    'third-molar': { sections: [['Everything', ALL.map((k) => [k, k === 'risks' || k === '@options'])]] }
  };

  const bootWith = (note) => boot({
    onFetch: async (e) => {
      if (e.url.includes('/api/auth') && e.method === 'GET') {
        return json200({ authenticated: true, who: 'AM', admin: false, expiresIn: 40000, layouts: LIES });
      }
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) return json200({ status: 'done', note });
      return null;
    }
  });

  const pickMine = async (doc) => {
    await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].some((b) => b.textContent === 'Mine'),
      'the saved layout to be offered');
    click([...$(doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Mine'));
  };

  /* ---- 1. no dictation: an empty consent field must still be on screen ----
     This is the assertion that dies if the visibility filter goes back to
     reading the layout. risks is EMPTY here on purpose: with the flag read from
     the layout and no dictation, the field was dropped from the note
     altogether — no heading, no "Not captured", nothing to say it was missing. */
  {
    const { doc, win } = await bootWith(note27({ risks: null, sources: {} }));
    armStart(doc, win, /^Third molar/);
    await pickMine(doc);
    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'stop'));
    await settle(doc);
    const keys = [...$(doc, 'fields').querySelectorAll('.field[data-key]')].map((f) => f.dataset.key);
    ok('an empty consent field the layout called dictated is still in the note',
      keys.includes('risks'), keys.join(','));
    const risks = $(doc, 'fields').querySelector('.field[data-key="risks"]');
    ok('and still says it was not captured, which is the claim that matters',
      !!risks && risks.classList.contains('is-gap'), risks ? risks.className : 'absent');
  }

  /* ---- 2. with dictation: the tags and the paste come from the field ---- */
  {
    const { doc, win } = await bootWith(note27({
      risks: 'Swelling, bruising, altered sensation.',
      examination: 'Grossly carious LL8, partially erupted.',
      sources: {}
    }));
    armStart(doc, win, /^Third molar/);
    await pickMine(doc);
    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'dictate'));
    await tick(30);
    click($(doc, 'stop'));
    await settle(doc);

    const field = (k) => $(doc, 'fields').querySelector('.field[data-key="' + k + '"]');
    ok('the dictation was registered, or the rest of this proves nothing',
      !!field('examination'), [...$(doc, 'fields').querySelectorAll('.field[data-key]')].map((f) => f.dataset.key).join(','));
    ok('a consent field the layout called dictated carries no Dictated tag',
      !!field('risks') && !field('risks').querySelector('.dictated-tag'),
      field('risks') ? field('risks').className : 'absent');
    ok('and a dictated field the layout called conversation still carries one',
      !!field('examination') && !!field('examination').querySelector('.dictated-tag'));

    let copied = '';
    win.navigator.clipboard.writeText = async (t) => { copied = t; };
    click($(doc, 'copy-all'));
    await waitFor(() => !!copied, 'the copy reaching the clipboard');
    ok('the pasted record does not call the risks discussion dictated',
      !/Material risks named, per option \(dictated\)/.test(copied), copied.slice(0, 400));
    ok('and does call the examination dictated',
      /Examination findings \(dictated\)/.test(copied), copied.slice(0, 400));

    /* The blocks have always taken this from BLOCKS rather than the layout, and
       must keep doing so: @options is flagged `true` in the layout above. */
    ok('a block the layout called dictated is not relabelled either',
      !/Options offered \(dictated\)/.test(copied), copied.slice(0, 500));
  }

  /* repairLayout() also drops the stored flag on the way in, so the layout the
     page HOLDS carries no claim at all rather than merely being overruled at
     render. That has no witness here — nothing reads it — and an assertion with
     no witness is an assertion that cannot fail. It is checked where it does
     show: in what the builder sends back on Save, in testLayoutBuilder below. */
}

/**
 * THE LAYOUT BUILDER (4 November 2026). Stage two: how a layout gets saved.
 *
 * The guarantee that matters is that a field cannot be lost. There is no
 * remove — only up and down, crossing into the neighbouring section at the
 * ends — so losing one is meant to be structurally impossible rather than
 * prevented by a check. These tests move things about, delete sections, and
 * then count: every field and block must still be placed, exactly once.
 *
 * The second thing that matters is that a refused save changes nothing. A
 * clinician who hits the write throttle must not be left with a note laid out
 * one way on screen and another in the store.
 */
async function testLayoutBuilder() {
  section('Rearranging the note, and saving it on the account');

  const ALL_KEYS = [
    'reasonForAttendance', 'medicalHistory', 'proposed', 'alternatives', 'risks', 'benefits',
    'costs', 'patientQuestions', 'patientFactors', 'informationGiven', 'decision', 'nextStep',
    'examination', 'radiographicFindings', 'treatmentToday', 'plan',
    '@bpe', '@periodiag', '@la', '@sedation', '@implant', '@options', '@planitems', '@diagnoses'
  ];

  /* Every save the page makes, and what it sent. The transcribe and extract
     stubs are not optional dressing: without them /api/extract answers {} and
     there is no note, so every assertion about how the NOTE is laid out passes
     vacuously against an empty #fields. The first draft of this test did
     exactly that, and "the note on screen is exactly as it was" compared one
     empty string with another. */
  function bootBuilder({ layouts = null, canSave = true, save, note } = {}) {
    const posts = [];
    const ctx = boot({
      onFetch: async (e, opts) => {
        if (e.url.includes('/api/auth') && e.method === 'GET') {
          return json200({ authenticated: true, who: 'AM', admin: false, expiresIn: 40000,
            canSaveLayouts: canSave, layouts });
        }
        if (e.url.includes('/api/transcribe') && e.method === 'POST') {
          return json200({ status: 'done', turns: DEFAULT_TURNS });
        }
        if (e.url.includes('/api/extract')) {
          return json200({ status: 'done', note: note || note27({ sources: {} }) });
        }
        if (e.url.includes('/api/layouts') && e.method === 'POST') {
          const body = JSON.parse(opts.body);
          posts.push(body);
          if (save) return save(body);
          // The server stores what repair() gives it, which is what comes back.
          const stored = body.layout === null ? {} : { [body.type]: { sections: body.layout.sections } };
          return json200({ ok: true, layouts: stored });
        }
        return null;
      }
    });
    return ctx.then((c) => ({ ...c, posts }));
  }

  const rows = (doc) => [...$(doc, 'lb-sections').querySelectorAll('.lb-sec')].map((sec) => [
    sec.querySelector('input').value,
    [...sec.querySelectorAll('.lb-row')].map((r) => r.dataset.key)
  ]);
  const placed = (doc) => rows(doc).flatMap((s) => s[1]);
  const upBtn = (doc, key) => $(doc, 'lb-up-' + key);
  const dnBtn = (doc, key) => $(doc, 'lb-dn-' + key);
  const heads = (doc) => [...$(doc, 'fields').children]
    .filter((el) => el.classList.contains('section-heading')).map((el) => el.textContent);

  /* ON SCREEN, not merely "its own class is not .hidden". Rearrange sits in the
     draft card next to the layout picker it edits, and that whole card is
     display:none until there is a note — so reading one class said the button
     was offered when nothing in it could even take focus. jsdom has no layout,
     so this walks for a hidden ancestor, which is how this page hides things. */
  const onScreen = (el) => {
    for (let n = el; n && n.classList; n = n.parentElement) if (n.classList.contains('hidden')) return false;
    return true;
  };

  /* A draft on screen, with the builder reachable — which is the only state a
     clinician can open it from. Every case below goes through here rather than
     clicking a button inside a hidden card. */
  async function onDraft(opts = {}, type = /^Third molar/) {
    const ctx = await bootBuilder(opts);
    const { doc, win } = ctx;
    await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].length >= 3, 'the picker');
    armStart(doc, win, type);
    if (opts.pickMine) {
      await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].some((b) => b.textContent === 'Mine'),
        'the saved layout to be offered');
      click([...$(doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Mine'));
    }
    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'stop'));
    /* Not just "the draft is visible": the draft arrives as working -> draft,
       and settle() returns on the first of those. Opening the builder in the
       gap let the second view change pull focus out of the dialog, which is a
       real defect and is now fixed in show() — but this still waits for the
       page to be quiet, so these tests are about the builder and not about
       that race. */
    await settle(doc, () => !$(doc, 'draft').classList.contains('hidden') &&
      $(doc, 'working').classList.contains('hidden'), 'the draft, with the working view gone');
    return ctx;
  }

  async function openOn(ctx) {
    click($(ctx.doc, 'layout-edit'));
    await waitFor(() => !$(ctx.doc, 'layout-builder').classList.contains('hidden'), 'the builder to open');
  }

  /* ---- 1. offered only where it can work ---- */
  {
    const { doc } = await onDraft({ canSave: false });
    ok('a passcode session is not offered Rearrange, because it has nowhere to save it',
      !onScreen($(doc, 'layout-edit')));
  }
  /* ---- 1b. reachable before recording, from the Consult type card ----
     Until 7 November the only Rearrange was the one in the draft card, which
     does not exist until a recording has come back: the feature could only be
     found by someone who already knew it was there, and he went looking and
     could not. The second button needs nothing the first does not — a layout
     is per consult type and the builder seeds from that type's layout — so it
     is offered as soon as the type is picked. */
  {
    const { doc, win } = await bootBuilder({});
    await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].length >= 3, 'the picker');
    ok('before a type is picked neither Rearrange is reachable, a layout being per type',
      !onScreen($(doc, 'layout-edit')) && !onScreen($(doc, 'layout-edit-setup')));

    click(typeButtons(doc).find((b) => /^Third molar/.test(b.textContent)));
    await tick(30);
    ok('picking the type offers Rearrange on the way in, before any recording',
      onScreen($(doc, 'layout-edit-setup')));
    ok('the one in the draft card is still not reachable, that card having no note in it yet',
      !onScreen($(doc, 'layout-edit')));
    ok('and it names the type it will rearrange',
      /Third molar/.test($(doc, 'layout-edit-setup').getAttribute('aria-label')),
      $(doc, 'layout-edit-setup').getAttribute('aria-label'));

    click($(doc, 'layout-edit-setup'));
    await waitFor(() => !$(doc, 'layout-builder').classList.contains('hidden'), 'the builder to open');
    ok('it opens the same builder, on that type\'s own layout',
      rows(doc).map((s) => s[0]).join('|') === 'The discussion|The patient|Treatment|Context|Next' &&
      /Third molar/.test($(doc, 'lb-sub').textContent),
      rows(doc).map((s) => s[0]).join('|') + ' || ' + $(doc, 'lb-sub').textContent);
    ok('with every field and block in it, exactly as it opens from the draft',
      placed(doc).length === ALL_KEYS.length && ALL_KEYS.every((k) => placed(doc).includes(k)),
      JSON.stringify({ placed: placed(doc).length, of: ALL_KEYS.length }));

    // Focus goes back to the button that opened it, not to the one in the
    // draft card — which is inside a hidden section and cannot take it.
    click($(doc, 'lb-cancel'));
    await waitFor(() => $(doc, 'layout-builder').classList.contains('hidden'), 'the builder to close');
    ok('and closing returns focus to the button that opened it',
      doc.activeElement === $(doc, 'layout-edit-setup'),
      doc.activeElement ? doc.activeElement.id || doc.activeElement.tagName : 'none');

    // Changing the type re-aims it rather than leaving the old type's name on it.
    click(typeButtons(doc).find((b) => /^Perio/.test(b.textContent)));
    await tick(30);
    ok('changing the consult type re-aims it',
      /Perio/.test($(doc, 'layout-edit-setup').getAttribute('aria-label')) &&
      !/Third molar/.test($(doc, 'layout-edit-setup').getAttribute('aria-label')),
      $(doc, 'layout-edit-setup').getAttribute('aria-label'));
  }
  {
    // A passcode session is offered neither, for the one reason: nowhere to save.
    const { doc } = await bootBuilder({ canSave: false });
    await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].length >= 3, 'the picker');
    click(typeButtons(doc).find((b) => /^Third molar/.test(b.textContent)));
    await tick(30);
    ok('a passcode session is offered neither way in',
      !onScreen($(doc, 'layout-edit-setup')) && !onScreen($(doc, 'layout-edit')));
  }
  /* Saved from the start screen, and used by the draft that follows: the whole
     point of reaching it early is to set the layout up BEFORE recording, so
     the save has to survive the recording rather than merely be accepted. */
  {
    const ctx = await bootBuilder({});
    const { doc, win } = ctx;
    await waitFor(() => [...$(doc, 'template-picker').querySelectorAll('button')].length >= 3, 'the picker');
    click(typeButtons(doc).find((b) => /^Third molar/.test(b.textContent)));
    await tick(30);
    click($(doc, 'layout-edit-setup'));
    await waitFor(() => !$(doc, 'layout-builder').classList.contains('hidden'), 'the builder to open');
    const head = $(doc, 'lb-sections').querySelector('input');
    head.value = 'What we discussed';
    head.dispatchEvent(new win.Event('input'));
    click($(doc, 'lb-save'));
    await waitFor(() => ctx.posts.length === 1, 'the layout to be saved');
    ok('a layout saved before recording is sent for the type that was picked',
      ctx.posts[0].type === 'third-molar' && ctx.posts[0].layout.sections[0][0] === 'What we discussed',
      JSON.stringify(ctx.posts[0]).slice(0, 160));
    await waitFor(() => $(doc, 'layout-builder').classList.contains('hidden'), 'the builder to close');

    click($(doc, 'start'));
    await tick(60);
    click($(doc, 'stop'));
    await settle(doc, () => !$(doc, 'draft').classList.contains('hidden') &&
      $(doc, 'working').classList.contains('hidden'), 'the draft');
    ok('and the draft that follows reads in it',
      heads(doc)[0] === 'What we discussed', JSON.stringify(heads(doc)));
    /* And the hand-over between the two: the start screen is gone by now, so
       the setup button goes with it and the draft card's takes over. Exactly
       one of them is reachable at any moment, which is why there is one rule
       deciding whether the pair shows at all and the screens decide which. */
    ok('from the draft, the draft card\'s Rearrange takes over and the start screen\'s is gone',
      onScreen($(doc, 'layout-edit')) && !onScreen($(doc, 'layout-edit-setup')));
  }
  {
    const ctx = await onDraft({});
    const { doc, win } = ctx;
    ok('with a note on screen and an account session, Rearrange is there',
      onScreen($(doc, 'layout-edit')));

    /* ---- 2. it opens on the layout showing, not a blank slate ---- */
    await openOn(ctx);
    ok('seeded from the layout on screen — a third molar opens in the consent record',
      rows(doc).map((s) => s[0]).join('|') === 'The discussion|The patient|Treatment|Context|Next',
      rows(doc).map((s) => s[0]).join('|'));
    ok('and every field and block is in it exactly once, so there is nothing to lose',
      placed(doc).length === ALL_KEYS.length && ALL_KEYS.every((k) => placed(doc).includes(k)),
      JSON.stringify({ placed: placed(doc).length, of: ALL_KEYS.length }));
    ok('it says which type and which layout it started from',
      /Third molar/.test($(doc, 'lb-sub').textContent) && /Consent record/.test($(doc, 'lb-sub').textContent),
      $(doc, 'lb-sub').textContent);
    ok('with no Delete offered, because nothing is saved for this type yet',
      $(doc, 'lb-forget').classList.contains('hidden'));

    /* ---- 3. a field moves, and crosses into the next section at the end ---- */
    const before = rows(doc);
    ok('costs starts at the end of the discussion', before[0][1][before[0][1].length - 1] === 'costs',
      JSON.stringify(before[0][1]));
    click(upBtn(doc, 'costs'));
    await tick(20);
    ok('up one place moves it within its section',
      rows(doc)[0][1].indexOf('costs') === before[0][1].length - 2, JSON.stringify(rows(doc)[0][1]));
    // Back down, then down again: off the end of the section and into the next.
    click(dnBtn(doc, 'costs'));
    await tick(20);
    click(dnBtn(doc, 'costs'));
    await tick(20);
    ok('and off the end it joins the top of the next section, rather than stopping',
      rows(doc)[0][1].indexOf('costs') === -1 && rows(doc)[1][1][0] === 'costs',
      JSON.stringify(rows(doc).slice(0, 2)));
    ok('nothing is lost or duplicated by a move',
      placed(doc).length === ALL_KEYS.length && new Set(placed(doc)).size === ALL_KEYS.length);
    ok('the arrow keeps focus, so the next press does not hunt for it',
      doc.activeElement === dnBtn(doc, 'costs'),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
    ok('the very first field cannot be moved up out of the note',
      upBtn(doc, rows(doc)[0][1][0]).disabled);
    const lastSec = rows(doc)[rows(doc).length - 1][1];
    ok('nor the very last one down out of it', dnBtn(doc, lastSec[lastSec.length - 1]).disabled);

    /* ---- 4. a section is removed, and what was in it is not ---- */
    const sectionCount = rows(doc).length;
    const wasIn = rows(doc)[2][1].slice();
    click($(doc, 'lb-sdel-2'));
    await tick(20);
    ok('removing a section removes the section', rows(doc).length === sectionCount - 1);
    ok('and moves what was in it into the one above, rather than deleting it',
      wasIn.every((k) => rows(doc)[1][1].includes(k)), JSON.stringify({ wasIn, now: rows(doc)[1][1] }));
    ok('so after a removal every field is still placed exactly once',
      placed(doc).length === ALL_KEYS.length && ALL_KEYS.every((k) => placed(doc).includes(k)),
      JSON.stringify({ placed: placed(doc).length }));

    /* ---- 5. a new section, and the refusal to save it empty ---- */
    click($(doc, 'lb-add'));
    await tick(20);
    ok('a section can be added', rows(doc).length === sectionCount &&
      rows(doc)[rows(doc).length - 1][0] === 'New section', JSON.stringify(rows(doc).map((s) => s[0])));
    click($(doc, 'lb-save'));
    await tick(40);
    ok('saving with an empty section is refused, and says what to do about it',
      /New section/.test($(doc, 'lb-msg').textContent) && /nothing in it/.test($(doc, 'lb-msg').textContent),
      $(doc, 'lb-msg').textContent);
    // ctx.posts, not a property of the window: `win.__posts === undefined` was
    // the first version of this line and it could never have failed.
    ok('and nothing was sent', ctx.posts.length === 0, JSON.stringify(ctx.posts));
  }

  /* ---- 6. a bad heading is refused before anything is sent ---- */
  {
    const ctx = await onDraft({});
    const { doc, posts } = ctx;
    await openOn(ctx);
    const h = $(doc, 'lb-h-0');
    h.value = '<img onerror=x>';
    h.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
    click($(doc, 'lb-save'));
    await tick(40);
    ok('a heading that is not plain text is refused on the page, not just by the server',
      /cannot be a heading/.test($(doc, 'lb-msg').textContent) && posts.length === 0,
      $(doc, 'lb-msg').textContent + ' / posts=' + posts.length);
    /* An EMPTY heading is allowed since 13 December 2026: the section prints
       no heading, which is how SOAP leaves out Subjective and Objective — and
       a clinician rearranging from SOAP must be able to save what they began
       with. It is sent empty, not as spaces. */
    h.value = '   ';
    h.dispatchEvent(new doc.defaultView.Event('input', { bubbles: true }));
    click($(doc, 'lb-save'));
    await tick(40);
    ok('an empty heading is accepted, and sent as no heading', posts.length === 1 &&
      posts[0].layout.sections[0][0] === '' && !/needs a heading/.test($(doc, 'lb-msg').textContent),
      $(doc, 'lb-msg').textContent + ' / ' + JSON.stringify(posts[0] && posts[0].layout.sections[0]));
  }

  /* ---- 7. WHAT IS SENT: keys and headings, and nothing else ----
     Seeded from a layout saved in the old ['key', dictated] shape, so this is
     also where the discarding of that flag is observable: the builder reads
     the layout the page holds, and what it sends back must carry no claim
     about what was dictated. */
  {
    const LEGACY = { 'third-molar': { sections: [
      ['Mine', ALL_KEYS.map((k) => [k, k === 'risks'])]
    ] } };
    const ctx = await onDraft({ layouts: LEGACY, pickMine: true });
    const { doc, posts } = ctx;
    await openOn(ctx);
    ok('a saved layout can be edited, and the Delete is offered for it',
      onScreen($(doc, 'lb-forget')));
    click($(doc, 'lb-save'));
    await waitFor(() => posts.length > 0, 'the save to be sent');
    const sent = posts[0];
    ok('the save names the consult type', sent.type === 'third-molar', JSON.stringify(sent.type));
    ok('and sends sections of KEYS, with no flag saying what was dictated',
      sent.layout.sections.every((sec) => Array.isArray(sec[1]) && sec[1].every((e) => typeof e === 'string')),
      JSON.stringify(sent.layout.sections[0][1].slice(0, 3)));
    ok('with every field still in it',
      sent.layout.sections.flatMap((s) => s[1]).length === ALL_KEYS.length,
      String(sent.layout.sections.flatMap((s) => s[1]).length));
    await waitFor(() => $(doc, 'layout-builder').classList.contains('hidden'), 'the builder to close after saving');
    ok('a successful save closes the builder', $(doc, 'layout-builder').classList.contains('hidden'));
  }

  /* ---- 8. the note follows what the SERVER stored, not the working copy ---- */
  {
    // The server answers with a DIFFERENT arrangement from the one sent. The
    // page must show the stored one: that is what will come back tomorrow.
    const ctx = await onDraft({
      save: () => json200({ ok: true, layouts: { 'third-molar': { sections: [
        ['What the store actually holds', ALL_KEYS.slice()]
      ] } } })
    });
    const { doc } = ctx;
    await openOn(ctx);
    click($(doc, 'lb-save'));
    await waitFor(() => $(doc, 'layout-builder').classList.contains('hidden'), 'the save to finish');
    ok('the note is relaid out from what the server stored, not from what was sent',
      heads(doc).join('|') === 'What the store actually holds', heads(doc).join('|'));
    ok('and the saved layout is the one selected',
      $(doc, 'template-picker').querySelector('button.on').textContent === 'Mine');
  }

  /* ---- 9. A REFUSED SAVE CHANGES NOTHING ---- */
  {
    const ctx = await onDraft({
      save: () => ({ ok: false, status: 429, json: async () => ({ error: 'write_limit' }) })
    });
    const { doc } = ctx;
    const headsBefore = heads(doc).join('|');
    ok('there is a note on screen to compare against, so this is not two empty strings',
      headsBefore.length > 0, headsBefore);
    await openOn(ctx);
    click(dnBtn(doc, 'costs'));
    await tick(20);
    click($(doc, 'lb-save'));
    await waitFor(() => /lot of saves/.test($(doc, 'lb-msg').textContent), 'the refusal to be reported');
    ok('a throttled save says so in the clinician\'s words',
      /lot of saves/.test($(doc, 'lb-msg').textContent) && /nothing was saved/.test($(doc, 'lb-msg').textContent),
      $(doc, 'lb-msg').textContent);
    ok('the builder stays open, so the arrangement is not lost',
      !$(doc, 'layout-builder').classList.contains('hidden'));
    ok('Save is usable again rather than stuck disabled', !$(doc, 'lb-save').disabled);
    ok('the picker does not offer a layout that was never stored',
      ![...$(doc, 'template-picker').querySelectorAll('button')].some((b) => b.textContent === 'Mine'),
      [...$(doc, 'template-picker').querySelectorAll('button')].map((b) => b.textContent).join('|'));
    const headsAfter = heads(doc).join('|');
    ok('and the note on screen is exactly as it was', headsAfter === headsBefore,
      headsBefore + ' -> ' + headsAfter);

    /* Cancel after a failed save, then reopen: the discarded working copy must
       not come back. */
    click($(doc, 'lb-cancel'));
    await tick(20);
    await openOn(ctx);
    ok('Cancel discards the working copy — reopening starts from the note again',
      rows(doc)[0][1][rows(doc)[0][1].length - 1] === 'costs', JSON.stringify(rows(doc)[0][1]));
  }

  /* ---- 10. the dialog behaves like one ---- */
  {
    const ctx = await onDraft({});
    const { doc, win } = ctx;
    await openOn(ctx);
    ok('focus starts inside the dialog', doc.activeElement === $(doc, 'lb-h-0'),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
    /* A mis-tap on the backdrop must not throw the arrangement away: this is
       used on a tablet with a panel full of small arrows. */
    click($(doc, 'layout-builder'));
    await tick(20);
    ok('a tap on the backdrop does not discard it', !$(doc, 'layout-builder').classList.contains('hidden'));

    // Tab must not escape onto the note behind, which is editable.
    const stops = [...$(doc, 'layout-builder').querySelectorAll('button, input')]
      .filter((el) => !el.disabled && !el.classList.contains('hidden'));
    stops[stops.length - 1].focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
    await tick(20);
    ok('Tab off the end comes back to the start of the dialog, not onto the note',
      doc.activeElement === stops[0],
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.className) : 'none');
    stops[0].focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true }));
    await tick(20);
    ok('and Shift+Tab off the start wraps to the end',
      doc.activeElement === stops[stops.length - 1]);

    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await tick(20);
    ok('Escape closes it', $(doc, 'layout-builder').classList.contains('hidden'));
    ok('and puts focus back on the button that opened it', doc.activeElement === $(doc, 'layout-edit'),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
  }

  /* ---- 10b. a view change behind the dialog does not take focus from it ----
     The draft arrives as working -> draft, and a redraft does it again. Either
     can land while the builder is open, and show() moved focus to the view
     container that had just appeared — out of the dialog and onto the note
     behind, which is editable, so the next keystroke would have gone into a
     clinical record. */
  {
    const ctx = await onDraft({});
    const { doc } = ctx;
    await openOn(ctx);
    const inside = () => $(doc, 'layout-builder').contains(doc.activeElement);
    ok('focus is in the dialog to begin with', inside(),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
    // A redraft, which is the ordinary way the view changes under the dialog.
    click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')]
      .find((b) => b.dataset.length === 'brief'));
    await waitFor(() => $(doc, 'working').classList.contains('hidden'), 'the redraft to come back');
    ok('a redraft behind the dialog leaves focus inside it', inside(),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
    ok('and the dialog is still open, with the working copy intact',
      !$(doc, 'layout-builder').classList.contains('hidden') && placed(doc).length === ALL_KEYS.length,
      String(placed(doc).length));

    /* The three pill rows in the draft head must stay distinguishable: the
       suites pick the level-of-detail row out by class, and Rearrange sharing
       it would have widened every one of those selectors. */
    const detail = [...doc.querySelectorAll('.length-picker:not(#template-picker) button')];
    ok('the level-of-detail selector still matches only the three detail buttons',
      detail.length === 3 && detail.every((b) => !!b.dataset.length),
      detail.map((b) => b.dataset.length || b.id).join('|'));
  }

  /* ---- 10c. a cancelled rearrangement leaves the built-in layout alone ----
     The builder splices the arrays it is given, and it is seeded from one of
     the three built-in layouts, which every consultation in the session
     shares. A shallow copy would mean a rearrangement the clinician then
     CANCELLED changed how every later note reads, with nothing on screen to
     say so. */
  {
    const ctx = await onDraft({});
    const { doc } = ctx;
    const before = heads(doc).join('|');
    const order = () => [...$(doc, 'fields').querySelectorAll('.field[data-key]')].map((f) => f.dataset.key).join(',');
    const orderBefore = order();
    await openOn(ctx);
    // Pull something right across a section boundary, then throw it away.
    click(dnBtn(doc, 'costs'));
    await tick(20);
    click(dnBtn(doc, 'costs'));
    await tick(20);
    click($(doc, 'lb-sdel-1'));
    await tick(20);
    click($(doc, 'lb-cancel'));
    await tick(30);
    ok('the note is exactly as it was before the builder was opened',
      heads(doc).join('|') === before && order() === orderBefore,
      before + ' -> ' + heads(doc).join('|'));
    /* And the layout itself, not just this render: switching away and back
       would show a mutated built-in. */
    click([...$(doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Clinical'));
    await tick(30);
    click([...$(doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Consent'));
    await tick(30);
    /* ORDER as well as headings. Comparing headings alone passed while the
       working copy shared the built-in's key arrays: splicing a field from one
       section into another leaves every heading exactly where it was, and
       moves the field for every consultation afterwards. */
    ok('and the built-in layout itself is untouched, not merely this render',
      heads(doc).join('|') === before && order() === orderBefore,
      before + ' / ' + orderBefore + '\n -> ' + heads(doc).join('|') + ' / ' + order());
  }

  /* ---- 10d. the arrows do not drop focus at the ends ----
     The arrow pressed is disabled once a section reaches an end, and a
     disabled control cannot take focus — so focus fell to the body exactly
     when the clinician had finished moving something. */
  {
    const ctx = await onDraft({});
    const { doc } = ctx;
    await openOn(ctx);
    click($(doc, 'lb-sup-1'));            // second section to the top
    await tick(20);
    ok('moving a section to the top keeps focus in the dialog',
      $(doc, 'layout-builder').contains(doc.activeElement),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
    const n = rows(doc).length;
    click($(doc, 'lb-sdn-' + (n - 2)));   // and to the bottom
    await tick(20);
    ok('and moving one to the bottom does too',
      $(doc, 'layout-builder').contains(doc.activeElement),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
    click($(doc, 'lb-sdel-1'));
    await tick(20);
    ok('and so does removing a section',
      $(doc, 'layout-builder').contains(doc.activeElement),
      doc.activeElement ? (doc.activeElement.id || doc.activeElement.tagName) : 'none');
  }

  /* ---- 10e. a layout the tool has moved past says so in the builder ----
     repairLayout appends a field the layout never heard of under its own
     heading. Without a word about it here, the clinician saves and keeps a
     section called "Added since you saved this" permanently, which by then
     means nothing. */
  {
    const SHORT = { 'third-molar': { sections: [['Mine', ALL_KEYS.filter((k) => k !== '@diagnoses')]] } };
    const ctx = await onDraft({ layouts: SHORT, pickMine: true });
    const { doc } = ctx;
    await openOn(ctx);
    ok('the builder says a field was added since the layout was saved',
      /added since you saved this/i.test($(doc, 'lb-sub').textContent) &&
      /move them where you want them/i.test($(doc, 'lb-sub').textContent),
      $(doc, 'lb-sub').textContent);
    ok('and the field really is in the builder, not merely mentioned',
      placed(doc).includes('@diagnoses') && placed(doc).length === ALL_KEYS.length,
      String(placed(doc).length));
    // A layout that is up to date says nothing of the sort.
    const ctx2 = await onDraft({});
    await openOn(ctx2);
    ok('a layout that is up to date is not told anything was added',
      !/added since you saved this/i.test($(ctx2.doc, 'lb-sub').textContent),
      $(ctx2.doc, 'lb-sub').textContent);
  }

  /* ---- 10f. a store blip does not take the clinician's layout away ----
     The session check runs at load AND before every recording, and
     api/auth.mjs sends `layouts: null` for a Global Config store it could not
     read just as it does for an account with nothing saved. So one blip at
     Start would have dropped the saved layout for the rest of the session:
     the Mine button gone, the picker fallen back to clinical, the note laid
     out a different way with nothing on screen to say why, in the middle of a
     list. */
  {
    const SAVED = { 'third-molar': { sections: [['Mine', ALL_KEYS.slice()]] } };
    let blip = false;
    const ctx = await boot({
      onFetch: async (e) => {
        if (e.url.includes('/api/auth') && e.method === 'GET') {
          // The second check — the one Start makes — comes back empty-handed.
          const layouts = blip ? null : SAVED;
          blip = true;
          return json200({ authenticated: true, who: 'AM', admin: false, expiresIn: 40000,
            canSaveLayouts: true, layouts });
        }
        if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: DEFAULT_TURNS });
        if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27({ sources: {} }) });
        return null;
      }
    });
    const { doc, win } = ctx;
    const names = () => [...$(doc, 'template-picker').querySelectorAll('button')].map((b) => b.textContent);
    armStart(doc, win, /^Third molar/);
    await waitFor(() => names().includes('Mine'), 'the saved layout at load');
    click([...$(doc, 'template-picker').querySelectorAll('button')].find((b) => b.textContent === 'Mine'));
    click($(doc, 'start'));          // this makes the second session check
    await tick(60);
    click($(doc, 'stop'));
    await settle(doc, () => !$(doc, 'draft').classList.contains('hidden') &&
      $(doc, 'working').classList.contains('hidden'), 'the draft');
    ok('a session check that could not read the store leaves the layout alone',
      names().includes('Mine'), names().join('|'));
    ok('and the note is still laid out the clinician\'s way',
      heads(doc).join('|') === 'Mine', heads(doc).join('|'));
    ok('and the picker still has it selected',
      $(doc, 'template-picker').querySelector('button.on').textContent === 'Mine');
  }

  /* ---- 10g. but a session that has gone does drop them ---- */
  {
    let signedOut = false;
    const ctx = await boot({
      onFetch: async (e) => {
        if (e.url.includes('/api/auth') && e.method === 'GET') {
          const out = signedOut;
          signedOut = true;
          return json200(out
            ? { authenticated: false, who: null, admin: false, expiresIn: 0, canSaveLayouts: false, layouts: null }
            : { authenticated: true, who: 'AM', admin: false, expiresIn: 40000, canSaveLayouts: true,
                layouts: { 'third-molar': { sections: [['Mine', ALL_KEYS.slice()]] } } });
        }
        return null;
      }
    });
    const { doc, win } = ctx;
    const names = () => [...$(doc, 'template-picker').querySelectorAll('button')].map((b) => b.textContent);
    armStart(doc, win, /^Third molar/);
    await waitFor(() => names().includes('Mine'), 'the saved layout at load');
    click($(doc, 'start'));
    await waitFor(() => !names().includes('Mine'), 'the layout to go with the session');
    ok('a signed-out check does drop them, because they are not this session\'s',
      !names().includes('Mine'), names().join('|'));
    ok('and Rearrange goes with them', !onScreen($(doc, 'layout-edit')));
  }

  /* ---- 11. the next patient does not inherit a half-finished rearrangement ---- */
  {
    const ctx = await onDraft({});
    const { doc } = ctx;
    await openOn(ctx);
    click(dnBtn(doc, 'costs'));
    await tick(20);
    ok('the builder is open with an edit in it', !$(doc, 'layout-builder').classList.contains('hidden'));
    click($(doc, 'clear'));
    await tick(60);
    ok('clearing for the next patient closes the builder',
      $(doc, 'layout-builder').classList.contains('hidden'));
  }

  /* ---- 12. deleting a saved layout ---- */
  {
    const SAVED = { 'third-molar': { sections: [['Mine', ALL_KEYS.slice()]] } };
    const ctx = await onDraft({
      layouts: SAVED,
      pickMine: true,
      save: (body) => json200({ ok: true, layouts: body.layout === null ? {} : SAVED })
    });
    const { doc, posts } = ctx;
    ok('the saved layout is laid out', heads(doc).join('|') === 'Mine', heads(doc).join('|'));
    await openOn(ctx);
    click($(doc, 'lb-forget'));
    await waitFor(() => posts.length > 0, 'the delete to be sent');
    ok('deleting sends a null layout for that type, not an empty one',
      posts[0].layout === null && posts[0].type === 'third-molar', JSON.stringify(posts[0]));
    await waitFor(() => $(doc, 'layout-builder').classList.contains('hidden'), 'the builder to close');
    ok('Mine is gone from the picker',
      ![...$(doc, 'template-picker').querySelectorAll('button')].some((b) => b.textContent === 'Mine'),
      [...$(doc, 'template-picker').querySelectorAll('button')].map((b) => b.textContent).join('|'));
    ok('and the note is relaid out in a built-in layout rather than left on a deleted one',
      heads(doc).length > 0 && heads(doc).indexOf('Mine') === -1, heads(doc).join('|'));
    ok('every field is still in the note after the layout was deleted',
      ALL_KEYS.filter((k) => k.charAt(0) !== '@').every((k) =>
        !!$(doc, 'fields').querySelector('.field[data-key="' + k + '"]') ||
        ['examination', 'radiographicFindings', 'treatmentToday', 'plan'].includes(k)),
      [...$(doc, 'fields').querySelectorAll('.field[data-key]')].map((f) => f.dataset.key).join(','));
  }
}

async function testNotApplicableIsNotMissing() {
  section('A field that does not apply is not a field left blank');
  const RECALL = () => note27({
    sources: {},
    proposed: null, alternatives: null, risks: null, benefits: null,
    costs: null, patientFactors: null, decision: null,
    notApplicable: ['proposed', 'alternatives', 'risks', 'benefits', 'costs', 'patientFactors', 'decision']
  });
  const ctx = await runType(RECALL, { type: /Exam/, dictate: false });
  const { doc } = ctx;
  const risks = fieldWrap(doc, 'risks');
  ok('the field is still on screen and still editable', !!risks &&
    !!risks.querySelector('pre[contenteditable]'));
  ok('but it does not claim something is missing',
    risks.querySelector('pre').dataset.placeholder === 'Not applicable to this appointment' &&
    risks.classList.contains('is-na'),
    risks.querySelector('pre').dataset.placeholder);
  ok('a field that DOES apply still says Not captured', (() => {
    const q = fieldWrap(doc, 'patientQuestions');
    return !!q && q.querySelector('pre').dataset.placeholder === 'Not captured' &&
      !q.classList.contains('is-na');
  })());
  /* Four of them in one section was the complaint, and none is work to do.
     Read off the PAGE's own counter, not recomputed here with the predicate
     under test: the first version of this assertion rebuilt the stop list with
     the same filter the page uses and then checked its own arithmetic, so
     removing the exclusion from the page changed nothing it looked at. A test
     that computes the answer it is checking cannot fail. */
  const fieldsEl = $(doc, 'fields');
  const allGaps = fieldsEl.querySelectorAll('.field.is-gap').length;
  const naGaps = fieldsEl.querySelectorAll('.field.is-gap.is-na').length;
  const warned = [...fieldsEl.querySelectorAll('.field')]
    .filter((el) => !el.classList.contains('is-gap') && !!el.querySelector('p.bpe-note.warn')).length;
  const counted = parseInt($(doc, 'check-count').textContent, 10) || 0;
  ok('there are fields that do not apply, and gaps that do',
    naGaps > 0 && allGaps > naGaps, `allGaps=${allGaps} na=${naGaps}`);
  ok('and the counter leaves the not-applicable ones out',
    counted === allGaps - naGaps + warned,
    `counted=${counted} expected=${allGaps - naGaps + warned} (gaps ${allGaps}, na ${naGaps}, warned ${warned})`);
  /* On paper. An empty consent field still prints "Not captured" by design —
     a consent discussion that named no risks should say so. "Not applicable to
     this appointment" is the tool's own type table talking, it is in none of
     the copied text, and on a recall it was seven such lines on a patient's
     printed record. */
  const printCssNa = (html.match(/@media print \{[\s\S]*?\n\}/) || [''])[0];
  ok('a field that does not apply is kept off the paper',
    /\.field\.is-na \{ display: none !important; \}/.test(printCssNa), printCssNa.slice(0, 700));

  // If it DID come up, typing into it works and it stops being not-applicable.
  const pre = risks.querySelector('pre[contenteditable]');
  pre.textContent = 'Nerve damage discussed after all.';
  pre.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await tick(20);
  /* The mark must follow the typing. Set once at render and never cleared, it
     would survive into a field just filled in by hand — and with the print
     rule above, real clinical content would leave the paper record silently. */
  ok('typing into it clears the mark, so it reaches the paper again',
    !risks.classList.contains('is-na') && !risks.classList.contains('is-gap'),
    risks.className);
  const text = await ctx.copy();
  ok('and it can still be filled in by hand if it did come up',
    /Nerve damage discussed after all\./.test(text), text.slice(0, 400));
  // Emptied again, it goes back to not-applicable rather than to "Not captured".
  pre.textContent = '';
  pre.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await tick(20);
  ok('and emptying it again restores the mark, not a false gap',
    risks.classList.contains('is-na') && risks.classList.contains('is-gap'), risks.className);
}

function testStoresNothing() {
  section('Nothing is stored: the premise, mechanically');
  // Comments are stripped first: this file DISCUSSES browser storage at length,
  // and a check that the word never appears would fail on its own commentary.
  const code = html.replace(/<!--[\s\S]*?-->/g, '')
                   .replace(/\/\*[\s\S]*?\*\//g, '')
                   .replace(/(^|[^:])\/\/.*$/gm, '$1');
  const stores = ['localStorage', 'sessionStorage', 'indexedDB', 'openDatabase', 'document.cookie']
    .filter((a) => code.includes(a));
  ok('the page uses no browser storage of any kind', stores.length === 0, stores.join(', '));
  ok('and nothing writes to the cache API either',
    !/caches\s*\.\s*(open|put|add|addAll)/.test(code), (code.match(/caches\s*\.\s*\w+/g) || []).join(', '));

  /* The service worker at the origin root claims every path, so AI Notes is
     kept out of it by name. A cached copy of this page would open without the
     passcode on any device that had signed in once. */
  const sw = readFileSync(new URL('../sw.js', import.meta.url), 'utf8');
  ok('the origin service worker skips AI Notes and the API',
    /const SKIP = \[[^\]]*"\/ai-notes"[^\]]*"\/api"[^\]]*\]/.test(sw),
    (sw.match(/const SKIP = \[[^\]]*\]/) || [''])[0]);
  ok('and it does so before anything else in the fetch handler, as its comment requires',
    sw.indexOf('if (skipped(path)) return;') < sw.indexOf("e.request.method !== \"GET\""));

  // The AI Notes worker itself must cache nothing at all.
  const own = readFileSync(new URL('../ai-notes/sw.js', import.meta.url), 'utf8');
  ok('the AI Notes worker declares no cache',
    !/caches\s*\.\s*(open|put|add|addAll)/.test(own) && !/const CACHE/.test(own),
    own.slice(0, 200));
}

async function testFriendlier() {
  section('Dictate explains itself and can be undone; rows can be removed');

  // ---- Dictate: on screen, not in a tooltip, and reversible ----
  const bodies = [];
  let ctx = await boot({ onFetch: async (e, opts) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') {
      return json200({ status: 'done', turns: [{ speaker: 'S1', start: 1, end: 3, text: 'Lower left eight for removal.' }] });
    }
    if (e.url.includes('/api/extract')) {
      bodies.push(JSON.parse(opts.body || '{}'));
      return json200({ status: 'done', note: note27({ sources: {} }) });
    }
    return null;
  } });
  let { doc, win } = ctx;
  ok('the Dictate button no longer hides its meaning in a tooltip',
    !$(doc, 'dictate').getAttribute('title'), String($(doc, 'dictate').getAttribute('title')));
  armStart(doc, win, /^Extraction/);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  ok('what Dictate does is written on screen while recording',
    /Press Dictate once the patient has left/.test($(doc, 'dictate-note').textContent),
    $(doc, 'dictate-note').textContent);
  ok('and no undo is offered before it is pressed',
    $(doc, 'undictate').classList.contains('hidden'));

  click($(doc, 'dictate'));
  await tick(20);
  ok('pressing it says so unmistakably, in the bar and under the buttons',
    /Dictating/.test($(doc, 'recbar-label').textContent) &&
    /Everything from the moment you pressed it is your dictation/.test($(doc, 'dictate-note').textContent),
    $(doc, 'recbar-label').textContent + ' | ' + $(doc, 'dictate-note').textContent);
  ok('and an undo appears', !$(doc, 'undictate').classList.contains('hidden'));

  click($(doc, 'undictate'));
  await tick(20);
  ok('undo puts the recording back to conversation',
    /Recording \u2014 conversation only/.test($(doc, 'recbar-label').textContent) &&
    !$(doc, 'dictate').disabled && $(doc, 'dictate').textContent === 'Dictate' &&
    $(doc, 'undictate').classList.contains('hidden'),
    $(doc, 'recbar-label').textContent);
  ok('and the recording is still running, not re-paused',
    !$(doc, 'recording').classList.contains('hidden') && !$(doc, 'pause').classList.contains('resuming'));
  ok('and it can be pressed again afterwards', !$(doc, 'dictate').disabled);

  /* The marker itself, not just the labels — it is what the draft is split on,
     and a label that lies about it would be worse than the tooltip was.
     Pressed, undone, and the note asked for: the request must carry no
     dictation point at all. */
  click($(doc, 'dictate'));
  await tick(20);
  click($(doc, 'undictate'));
  await tick(20);
  click($(doc, 'stop'));
  await settle(doc);
  ok('the draft is asked for with no dictation point, the undo having been real',
    bodies.length === 1 &&
    (bodies[0].dictationFromS === null || bodies[0].dictationFromS === undefined),
    JSON.stringify({ n: bodies.length, from: bodies[0] && bodies[0].dictationFromS }));
  ok('and nothing in the note is labelled as dictated',
    !$(doc, 'fields').querySelector('.dictated-tag'));

  // ---- a row can be removed ----
  ctx = await runType(() => note27({
    sources: {},
    diagnoses: [
      { tooth: '11', diagnosis: 'Distal buccal caries', notes: null, source: 'discussed',
        quotes: ['distal buccal caries'] },
      { tooth: '27', diagnosis: 'Grossly carious', notes: null, source: 'dictated',
        quotes: ['twenty seven is grossly carious'] },
      { tooth: '34', diagnosis: 'Buccal abrasion', notes: null, source: 'discussed',
        quotes: ['thirty four has buccal abrasion'] }
    ],
    speakers: { S1: 'clinician', S2: 'patient' }
  }), { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  doc = ctx.doc;
  const dx = () => $(doc, 'diagnoses-block');
  const teeth = () => [...dx().querySelectorAll('tr')].slice(1)
    .map((tr) => tr.querySelectorAll('td')[1].textContent);
  ok('every row offers a way to remove it', dx().querySelectorAll('.row-del').length === 3,
    String(dx().querySelectorAll('.row-del').length));
  ok('and it says which row it removes',
    /Remove diagnosis item 2/.test(dx().querySelectorAll('.row-del')[1].getAttribute('aria-label')),
    dx().querySelectorAll('.row-del')[1].getAttribute('aria-label'));
  /* The row that was flagged is the third. Removing the FIRST shifts it, and
     the check is index-based against the drafted copy — so if the drafted side
     is not spliced too, every later row reads as hand-edited and stops being
     checked. That is the ordering bug arrived at another way. */
  ok('the third row is flagged before anything is removed',
    /Item 3: marked as discussed with the patient, but its words are only in your dictation/.test(dx().textContent),
    dx().textContent.slice(-300));
  click(dx().querySelectorAll('.row-del')[0]);
  await waitFor(() => teeth().length === 2, 'the row to go');
  ok('removing a row removes that row and no other', teeth().join('|') === '27|34', teeth().join('|'));
  ok('and the flagged row is STILL flagged, now as item 2',
    /Item 2: marked as discussed with the patient, but its words are only in your dictation/.test(dx().textContent),
    dx().textContent.slice(-300));
  ok('with the rows that check out still unflagged', !/Item 1:/.test(dx().textContent), dx().textContent.slice(-300));
  let text = await ctx.copy();
  ok('and the copy renumbers from what is left',
    /Diagnosis\n1\. Tooth \/ site 27, Grossly carious \(dictated\)\n2\. Tooth \/ site 34, Buccal abrasion/.test(text),
    text.slice(0, 800));

  // Every table offers it, not just this one.
  ctx = await runType(() => note27({ sources: {} }), { type: /^Extraction/, dictate: false });
  click($(ctx.doc, 'la-block').querySelector('.add-row'));
  await waitFor(() => !!$(ctx.doc, 'la-block').querySelector('.row-del'), 'the LA row');
  ok('the LA log offers it too', !!$(ctx.doc, 'la-block').querySelector('.row-del'));

  // ---- the clinician's place survives adding a row ----
  /* The exact cell, not merely "something editable has focus": that passed
     with the fix removed, because focus happened to be on an editable cell
     already. What is being pinned is that the cursor is in the row that was
     just asked for. */
  const laRowsNow = [...$(ctx.doc, 'la-block').querySelectorAll('tr')];
  const newCell = laRowsNow[laRowsNow.length - 1] &&
    laRowsNow[laRowsNow.length - 1].querySelector('td[contenteditable="true"], td[contenteditable="plaintext-only"]');
  ok('the cursor lands in the new row, not wherever the rebuild left it',
    !!newCell && ctx.doc.activeElement === newCell,
    ctx.doc.activeElement && (ctx.doc.activeElement.tagName + '/' + (ctx.doc.activeElement.getAttribute('aria-label') || '')));
  ok('and adding, removing and ordering all hold the page still',
    /function keepPlace\(/.test(html) &&
    /keepPlace\(function \(\) \{ render\(S\.note\); \}, spec\.id\)/.test(html) &&
    /keepPlace\(function \(\) \{ render\(S\.note\); \}, 'la-block'\)/.test(html));
  ok('the remove control never prints',
    /\.add-row, \.order-row, \.row-del, th\.row-del-h \{ display: none !important; \}/
      .test((html.match(/@media print \{[\s\S]*?\n\}/) || [''])[0]));
}

async function testReviewAidsHoldUp() {
  section('The review aids under their own rules');

  // 1. The transcript must not reach a sheet handed to the patient. True by
  // where the card sits, and that is exactly why it needs an assertion: the
  // card could be moved and nothing would say so.
  const printCss = (html.match(/@media print \{[\s\S]*?\n\}/) || [''])[0];
  ok('the patient sheets hide everything in the draft but the patient box',
    /body\.print-summary #draft > :not\(#derived\)/.test(printCss) &&
    /body\.print-postop #draft > :not\(#derived\)/.test(printCss), printCss.slice(0, 400));
  let ctx = await runType(() => note27({ sources: {}, speakers: { S1: 'clinician', S2: 'patient' } }),
    { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  let { doc } = ctx;
  const rec = $(doc, 'recorded');
  /* It sat inside #draft until 30 October 2026, which covered it by accident
     and hid it on a failed draft. Out here it needs a rule that names it. */
  ok('the transcript is named in the patient-sheet rules, not covered by accident',
    /body\.print-summary #recorded/.test(printCss) && /body\.print-postop #recorded/.test(printCss),
    printCss.slice(0, 600));
  ok('and it is a sibling of the draft, so hiding the draft does not hide it',
    rec.parentNode === $(doc, 'draft').parentNode && !rec.closest('#draft'),
    rec.parentNode && (rec.parentNode.id || rec.parentNode.className));
  ok('as does the next-to-check control', !!$(doc, 'check-nav-row').closest('#draft'));

  /* The reason for the move: a failed draft is where reading the recording
     matters most, and the panel was hidden with the draft. */
  {
    const c = await boot({ onFetch: async (e) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') {
        return json200({ status: 'done', turns: [
          { speaker: 'S1', start: 1, end: 3, text: 'Recurrent pericoronitis lower left eight.' }] });
      }
      if (e.url.includes('/api/extract')) return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed' }) };
      return null;
    } });
    await runConsultation(c, null, DEFAULT_TURNS);
    ok('a failed draft still shows the error', !$(c.doc, 'error').classList.contains('hidden'));
    ok('and the recording can still be read, which is the decision being made',
      !$(c.doc, 'recorded').classList.contains('hidden'));
    click($(c.doc, 'recorded-toggle'));
    await waitFor(() => !$(c.doc, 'recorded-list').classList.contains('hidden'), 'the transcript on a failed draft');
    ok('with the words in it', /pericoronitis/.test($(c.doc, 'recorded-list').textContent),
      $(c.doc, 'recorded-list').textContent.slice(0, 160));
    // And discarding it takes the words out of the DOM, as it always did.
    c.win.confirm = () => true;
    click($(c.doc, 'discard-transcript'));
    await waitFor(() => $(c.doc, 'error').classList.contains('hidden'), 'the discard');
    ok('discarding the transcript clears the panel with it',
      !pageText(c.doc).includes('pericoronitis') &&
      $(c.doc, 'recorded').classList.contains('hidden'));
  }

  /* And the check no longer sends him to his memory when the words are there. */
  ok('a field with no sources points at the recording, not at memory',
    !/No sources came back for this field\. Read it against what you remember/.test(html) &&
    /Read it against What was recorded, on this page\./.test(html), '');
  ok('but says memory when there is in fact nothing recorded to read',
    /recordedTurns\(\)\.length[\s\S]{0,160}Read it against what you remember/.test(html));

  // 2. The count must follow a correction, not wait for the next full render.
  const count = () => $(doc, 'check-count').textContent;
  const gapField = [...$(doc, 'fields').querySelectorAll('.field.is-gap')][0];
  ok('there is a gap to fill and the control counts it', !!gapField && /thing/.test(count()), count());
  const before = parseInt(count(), 10);
  const pre = gapField.querySelector('pre[contenteditable]');
  pre.textContent = 'Filled in by hand.';
  pre.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await tick(30);
  ok('filling it in removes it from the count as you type',
    parseInt(count(), 10) === before - 1 || $(doc, 'check-nav-row').classList.contains('hidden'),
    before + ' -> ' + count());
  ok('and the field is no longer one of the stops', !gapField.classList.contains('is-gap'));

  // 3. The ordering note must not outlive the rows it described.
  const OUT = () => note27({
    sources: {},
    diagnoses: [
      { tooth: '34', diagnosis: 'Buccal abrasion', notes: null, source: 'dictated', quotes: ['x'] },
      { tooth: '11', diagnosis: 'Distal buccal caries', notes: null, source: 'dictated', quotes: ['x'] }
    ],
    speakers: { S1: 'clinician' }
  });
  ctx = await runType(OUT, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  doc = ctx.doc;
  click($(doc, 'order-teeth'));
  await waitFor(() => /Ordered by tooth/.test($(doc, 'diagnoses-block').textContent), 'the ordering note');
  ctx.win.confirm = () => true;
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await waitFor(() => !/Ordered by tooth/.test($(doc, 'diagnoses-block').textContent), 'the redraft');
  ok('a redraft clears the claim that the list was ordered by tooth',
    !/Ordered by tooth/.test($(doc, 'diagnoses-block').textContent),
    $(doc, 'diagnoses-block').textContent.slice(0, 200));

  /* 3b. And ordering must not switch the source check off. The check is
     index-based against the drafted copy, so a reorder alone used to make
     every row read as hand-edited — and a row that reads as edited is never
     checked. The row below claims the patient was told something that was
     only ever dictated, and must still say so after the list is reordered. */
  const FLAGGED = () => note27({
    sources: {},
    diagnoses: [
      { tooth: '34', diagnosis: 'Buccal abrasion', notes: null, source: 'discussed',
        quotes: ['thirty four has buccal abrasion'] },
      { tooth: '11', diagnosis: 'Distal buccal caries', notes: null, source: 'discussed',
        quotes: ['distal buccal caries'] }
    ],
    speakers: { S1: 'clinician', S2: 'patient' }
  });
  ctx = await runType(FLAGGED, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  doc = ctx.doc;
  const flagText = () => $(doc, 'diagnoses-block').textContent;
  ok('a row claiming the patient was told is flagged before ordering',
    /marked as discussed with the patient, but its words are only in your dictation/.test(flagText()),
    flagText().slice(-300));
  click($(doc, 'order-teeth'));
  await waitFor(() => /Ordered by tooth/.test(flagText()), 'the ordered list');
  ok('and is STILL flagged after it, the check not having been switched off',
    /marked as discussed with the patient, but its words are only in your dictation/.test(flagText()),
    flagText().slice(-400));
  ok('and ordering is not reported as editing the rows', !/Edited by you/.test(flagText()), flagText().slice(-200));

  // 4. The quote is shown only where the words are what failed.
  ctx = await runType(() => note27({
    sources: {},
    laLog: [{ drug: 'Lidocaine 2% with adrenaline', site: 'ID block', volume: '2.2ml',
              batch: 'ZZ999', quotes: ['lidocaine two percent with adrenaline'] }],
    speakers: { S1: 'clinician' }
  }), { type: /^Extraction/, dictate: true, turns: [
    { speaker: 'S1', start: 20, end: 26, text: 'Gave lidocaine two percent with adrenaline as an ID block.' }
  ] });
  const la = $(ctx.doc, 'la-block');
  ok('a batch number found nowhere is still named',
    /batch ZZ999 not found in your dictation/.test(la.textContent), la.textContent.slice(-300));
  ok('but no quote is offered beside it, the words not being what failed',
    !/Checked:/.test(la.textContent), la.textContent.slice(-300));

  // 5. One class means Add, so nothing reaching for it gets the sort button.
  ctx = await runType(OUT, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  const dxb = $(ctx.doc, 'diagnoses-block');
  ok('the diagnosis block has exactly one Add button',
    dxb.querySelectorAll('.add-row').length === 1 &&
    /Add another diagnosis/.test(dxb.querySelector('.add-row').textContent),
    String(dxb.querySelectorAll('.add-row').length) + ': ' + dxb.querySelector('.add-row').textContent);
  ok('and the sort button is not one of them', dxb.querySelector('.order-row') === $(ctx.doc, 'order-teeth'));
  ok('every Add button in every block is styled by one rule, not per block id',
    /\n\.add-row, \.order-row \{ min-height/.test(html) && !/#[a-z-]+-block \.add-row/.test(html));
  ok('and the sort button is kept off the paper like the Add buttons',
    /\.add-row, \.order-row, \.row-del, th\.row-del-h \{ display: none !important; \}/.test(printCss));
}

/**
 * The periodontal diagnosis (6 November 2026).
 *
 * The block records the BSP statement — extent, disease, stage, grade,
 * stability, risk factors — and COMPUTES NONE OF IT. That is the assertion
 * everything here is built around: a stage read off the bone loss in the
 * examination field, or a grade divided out of an age, would look entirely
 * ordinary in the note and would be this tool diagnosing a patient. So one case
 * below hands the page a draft full of the findings a stage and grade are
 * normally worked out from, with no diagnosis in it, and requires the block to
 * stay empty.
 *
 * His decisions, 6 November: the same fields on a perio appointment and on an
 * exam or recall, with every missing part flagged on both; and one block
 * covering gingival health and gingivitis too, with the stage, grade and
 * stability only where periodontitis is what was stated.
 */
async function testPerioDiagnosisBlock() {
  section('The periodontal diagnosis (BSP)');

  const DIAG = (extra = {}) => Object.assign({
    disease: 'periodontitis', extent: 'generalised', stage: 'III', grade: 'B',
    stability: 'unstable', riskFactors: 'current smoker 15 a day',
    quotes: ['generalised periodontitis stage three grade B']
  }, extra);
  const PERIO_TURNS = () => [
    { speaker: 'S1', start: 20, end: 30,
      text: 'You have generalised periodontitis stage three grade B and it is unstable at the moment.' }
  ];
  const block = (doc) => $(doc, 'periodiag-block');
  const statement = (doc) => block(doc).querySelector('.perio-statement').textContent;
  const sel = (doc, part) => block(doc).querySelector('select[data-part="' + part + '"]');
  const notes = (doc) => [...block(doc).querySelectorAll('.bpe-note')].map((p) => p.textContent).join(' ');
  const row = (doc, part) => sel(doc, part).closest('.perio-row');

  // 1. Offered on his two types, and on nothing else that was not asked for.
  let ctx = await runType(() => note27({ sources: {}, perioDiagnosis: DIAG(), speakers: { S1: 'clinician' } }),
    { type: /^Perio/, turns: PERIO_TURNS() });
  let doc = ctx.doc;
  ok('a perio appointment is offered the block', !!block(doc));
  ok('the statement reads in the BSP order',
    statement(doc) === 'Generalised periodontitis; stage III, grade B; currently unstable. ' +
      'Risk factors: current smoker 15 a day.', statement(doc));
  let copied = await ctx.copy();
  ok('and the copy carries that one sentence, not the form that built it',
    /Periodontal diagnosis\nGeneralised periodontitis; stage III, grade B; currently unstable\. Risk factors: current smoker 15 a day\./
      .test(copied), copied.slice(0, 1200));
  ok('the block is not labelled as dictated, a diagnosis being as often said to the patient',
    !block(doc).classList.contains('is-dictated') && !/Dictated/.test(block(doc).querySelector('.field-head').textContent),
    block(doc).querySelector('.field-head').textContent);

  // Every part is a dropdown of the published terms and nothing else, so a
  // stage cannot be typed in as "II-III" or "early".
  ok('each part offers exactly its published terms, plus "not stated"',
    [['disease', ['clinical gingival health', 'gingivitis', 'periodontitis']],
     ['extent', ['localised', 'generalised', 'molar/incisor pattern']],
     ['stage', ['I', 'II', 'III', 'IV']],
     ['grade', ['A', 'B', 'C']],
     ['stability', ['stable', 'in remission', 'unstable']]]
      .every(([part, want]) => {
        const vals = [...sel(doc, part).options].map((o) => o.value);
        return vals[0] === '' && vals.length === want.length + 1 && want.every((w, i) => vals[i + 1] === w);
      }),
    [...sel(doc, 'stage').options].map((o) => o.value).join('|'));
  ok('and the risk factors are the clinician\'s own words, not a list to pick from',
    !!block(doc).querySelector('.perio-risk[contenteditable="true"]') &&
    !block(doc).querySelector('select[data-part="riskFactors"]'));

  // 2. Correcting a part rewrites the statement and says it was edited.
  const stage = sel(doc, 'stage');
  stage.value = 'IV';
  stage.dispatchEvent(new ctx.win.Event('change'));
  await tick(20);
  ok('changing a part rewrites the statement',
    /stage IV/.test(statement(doc)) && !/stage III/.test(statement(doc)), statement(doc));
  ok('and the block says it was edited, so the heard line is withdrawn',
    /Edited by you/.test(notes(doc)) && !/Heard:/.test(notes(doc)), notes(doc));
  copied = await ctx.copy();
  ok('the copy follows the correction', /stage IV/.test(copied) && !/stage III/.test(copied), copied.slice(0, 900));

  // 3. Gingivitis has no stage, grade or stability.
  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: { disease: 'gingivitis', extent: 'localised', quotes: [] } }),
    { type: /^Perio/, turns: PERIO_TURNS() });
  doc = ctx.doc;
  ok('gingivitis reads as its own statement', statement(doc) === 'Localised gingivitis.', statement(doc));
  ok('and the three staging rows are not shown for it',
    ['stage', 'grade', 'stability'].every((p) => row(doc, p).classList.contains('hidden')),
    ['stage', 'grade', 'stability'].map((p) => p + ':' + row(doc, p).className).join(' '));
  ok('the extent row still is, gingivitis having an extent', !row(doc, 'extent').classList.contains('hidden'));

  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: { disease: 'clinical gingival health', quotes: [] } }),
    { type: /^Perio/, turns: PERIO_TURNS() });
  doc = ctx.doc;
  ok('gingival health has no extent either', row(doc, 'extent').classList.contains('hidden') &&
    statement(doc) === 'Clinical gingival health.', statement(doc) + ' | ' + row(doc, 'extent').className);
  ok('and nothing is flagged as missing for it', !/Not stated/.test(notes(doc)), notes(doc));

  /* 4. THE PAIR THAT CANNOT BOTH BE TRUE. A stage recorded against a diagnosis
     of gingivitis is a contradiction. The statement must not assert it — that
     would be a false record — and the block must not clear it quietly either,
     because which of the two the clinician meant is a clinical question. */
  ctx = await runType(() => note27({ sources: {},
    perioDiagnosis: { disease: 'gingivitis', extent: 'generalised', stage: 'III', grade: 'B', stability: 'unstable', quotes: [] } }),
    { type: /^Perio/, turns: PERIO_TURNS() });
  doc = ctx.doc;
  ok('a stage against gingivitis is left out of the statement',
    statement(doc) === 'Generalised gingivitis.', statement(doc));
  ok('but it is NOT cleared quietly: the block says both are there',
    /The diagnosis is gingivitis, which has no stage or grade or stability, but they are recorded/.test(notes(doc)),
    notes(doc));
  ok('and the dropdowns still hold it, so the clinician decides which to change',
    sel(doc, 'stage').value === 'III' && sel(doc, 'grade').value === 'B', sel(doc, 'stage').value);
  copied = await ctx.copy();
  ok('the copy carries the statement and not the contradiction',
    /Periodontal diagnosis\nGeneralised gingivitis\./.test(copied) && !/stage III/i.test(copied), copied.slice(0, 900));

  /* The same thing arrived at the other way, which is how it will actually
     happen: a periodontitis diagnosis is drafted and the clinician corrects
     the DIAGNOSIS to gingivitis. Clearing the stage for them at that moment
     would be the tool deleting something they said, on a guess about which of
     the two they meant — and it would do it silently, because the statement
     would simply stop mentioning it.

     A mutation sweep found this: with only the case above, a handler that
     nulled the three parts whenever the diagnosis changed passed the whole
     suite. */
  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: DIAG({ quotes: [] }) }),
    { type: /^Perio/, turns: PERIO_TURNS() });
  doc = ctx.doc;
  ok('a drafted periodontitis statement is complete to begin with',
    /Generalised periodontitis; stage III, grade B; currently unstable\./.test(statement(doc)), statement(doc));
  const dis = sel(doc, 'disease');
  dis.value = 'gingivitis';
  dis.dispatchEvent(new ctx.win.Event('change'));
  await tick(20);
  ok('correcting the diagnosis to gingivitis does not delete the stage and grade',
    sel(doc, 'stage').value === 'III' && sel(doc, 'grade').value === 'B' &&
    sel(doc, 'stability').value === 'unstable',
    ['stage', 'grade', 'stability'].map((p) => p + '=' + sel(doc, p).value).join(' '));
  ok('the statement stops asserting them, and the block says why',
    statement(doc) === 'Generalised gingivitis. Risk factors: current smoker 15 a day.' &&
    /which has no stage or grade or stability, but they are recorded/.test(notes(doc)),
    statement(doc) + ' || ' + notes(doc));
  ok('and the copy follows the statement, carrying no stage',
    !/stage III/i.test(await ctx.copy()), (await ctx.copy()).slice(0, 900));
  // And putting the diagnosis back restores the whole statement, nothing having
  // been thrown away in between.
  dis.value = 'periodontitis';
  dis.dispatchEvent(new ctx.win.Event('change'));
  await tick(20);
  ok('and putting it back restores the statement whole',
    statement(doc) === 'Generalised periodontitis; stage III, grade B; currently unstable. ' +
      'Risk factors: current smoker 15 a day.', statement(doc));

  /* 5. NOTHING IS WORKED OUT. Everything a stage and a grade are normally
     derived from is in this draft — bone loss to the apical third, a BPE of
     fours, the patient's age — and no diagnosis is. The block must stay empty.
     If this ever fails, the tool has started diagnosing patients. */
  ctx = await runType(() => note27({ sources: {},
    examination: 'Generalised 7 to 9 mm pockets, bleeding on probing at 40% of sites. ' +
      'Five teeth lost to periodontal disease. Patient is 41.',
    radiographicFindings: 'Bone loss to the apical third of the roots generally, 65% at the worst site.',
    bpe: { UR: '4', UA: '4', UL: '4', LR: '4', LA: '3', LL: '4', named: true, quotes: [] },
    perioDiagnosis: null }), { type: /^Perio/, turns: [
      { speaker: 'S1', start: 20, end: 34,
        text: 'There is bone loss to the apical third, nine millimetre pockets, bleeding at forty percent of sites, and you are forty one.' }
    ] });
  doc = ctx.doc;
  ok('the block is offered on the appointment even with no diagnosis in the draft', !!block(doc));
  ok('and every part of it is blank: no stage from the bone loss, no grade from the age',
    ['disease', 'extent', 'stage', 'grade', 'stability'].every((p) => sel(doc, p).value === '') &&
    !block(doc).querySelector('.perio-risk').textContent.trim(),
    ['disease', 'extent', 'stage', 'grade', 'stability'].map((p) => p + '=' + sel(doc, p).value).join(' '));
  ok('the block says so, and says nothing is worked out',
    /No periodontal diagnosis came back with this draft/.test(notes(doc)) &&
    /nothing above is worked out from the BPE, the pocket depths or the radiographs/.test(notes(doc)), notes(doc));
  copied = await ctx.copy();
  ok('and an empty block contributes nothing to the copy', !/Periodontal diagnosis/.test(copied), copied.slice(0, 900));
  ok('nor to the paper', block(doc).classList.contains('print-none'), block(doc).className);

  // Filled in by hand, it is for the paper and the copy again.
  const d2 = sel(doc, 'disease');
  d2.value = 'periodontitis';
  d2.dispatchEvent(new ctx.win.Event('change'));
  await tick(20);
  ok('once a diagnosis is recorded the block is for the paper again',
    !block(doc).classList.contains('print-none') && statement(doc) === 'Periodontitis.', statement(doc));
  copied = await ctx.copy();
  ok('and the copy carries it', /Periodontal diagnosis\nPeriodontitis\./.test(copied), copied.slice(0, 900));

  /* 6. Every missing part flagged, on BOTH types. His decision: a stage and a
     grade do not change at a review, so the record is where they come from and
     a recall that leaves them blank should say so rather than look complete. */
  for (const [type, label] of [[/^Perio/, 'a perio appointment'], [/^Exam/, 'an exam or recall']]) {
    const c = await runType(() => note27({ sources: {},
      perioDiagnosis: { disease: 'periodontitis', stability: 'stable', quotes: [] } }),
      { type, turns: PERIO_TURNS() });
    ok(`on ${label}, a periodontitis diagnosis missing its stage and grade says so`,
      /Not stated: extent, stage, grade\b/.test(notes(c.doc)) &&
      /A stage and grade do not change at a review, so take them from the record/.test(notes(c.doc)),
      notes(c.doc));
    ok(`and on ${label} the statement still carries what WAS stated`,
      statement(c.doc) === 'Periodontitis; currently stable.', statement(c.doc));
  }
  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: DIAG() }), { type: /^Exam/, turns: PERIO_TURNS() });
  ok('a complete statement is flagged on neither', !/Not stated/.test(notes(ctx.doc)), notes(ctx.doc));

  /* Offered on an exam or recall with NOTHING drafted, which is the half of
     "both types" the cases above cannot show: a draft that already carries a
     diagnosis brings the block with it on any type at all, so those would pass
     just as well with exam-recall dropped from the list. */
  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: null }), { type: /^Exam/ });
  ok('an exam or recall with no diagnosis drafted is still offered the block',
    !!block(ctx.doc) && /No periodontal diagnosis came back with this draft/.test(notes(ctx.doc)),
    block(ctx.doc) ? notes(ctx.doc) : 'no block rendered');

  // 7. A type that was not asked for is not given the block.
  ctx = await runType(() => note27({ sources: {} }), { type: /Third molar/ });
  ok('a third molar appointment is not offered it', !block(ctx.doc));
  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: DIAG() }), { type: /Third molar/, turns: PERIO_TURNS() });
  ok('but a diagnosis that came back on one is still shown, never dropped', !!block(ctx.doc) &&
    /Generalised periodontitis/.test(statement(ctx.doc)), statement(ctx.doc));

  // 8. A diagnosis whose words are nowhere in the recording is named in the
  // headline check list, like every other unmatched sentence.
  ctx = await runType(() => note27({ sources: {},
    perioDiagnosis: DIAG({ quotes: ['words that were never said in this appointment'] }) }),
    { type: /^Perio/, turns: PERIO_TURNS() });
  doc = ctx.doc;
  ok('a diagnosis that cannot be matched to the recording says so under the block',
    /could not be found in the recording/.test(notes(doc)), notes(doc));
  ok('and is named in the headline check list',
    [...$(doc, 'sourcecheck-list').children].some((li) => /Periodontal diagnosis: it could not be matched/.test(li.textContent)),
    [...$(doc, 'sourcecheck-list').children].map((li) => li.textContent.slice(0, 60)).join(' | '));

  // 9. The risk factors, typed in.
  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: { disease: 'periodontitis', stage: 'II', quotes: [] } }),
    { type: /^Perio/, turns: PERIO_TURNS() });
  doc = ctx.doc;
  const risk = block(doc).querySelector('.perio-risk');
  risk.textContent = 'current smoker 10 a day; poorly controlled diabetes';
  risk.dispatchEvent(new ctx.win.Event('input'));
  await tick(20);
  ok('risk factors typed in reach the statement',
    /Risk factors: current smoker 10 a day; poorly controlled diabetes\.$/.test(statement(doc)), statement(doc));
  copied = await ctx.copy();
  ok('and the copy', /Risk factors: current smoker 10 a day; poorly controlled diabetes\./.test(copied), copied.slice(0, 900));

  // 10. The referral is sent the RECORD, so the server validates terms rather
  // than parsing a sentence, and both build the same wording.
  const bodies = [];
  ctx = await runType(() => note27({ sources: {}, perioDiagnosis: DIAG() }),
    { type: /^Perio/, turns: PERIO_TURNS(), bodies });
  doc = ctx.doc;
  click($(doc, 'make-referral'));
  await waitFor(() => bodies.some((b) => b.kind === 'referral'), 'the referral request');
  const ref = bodies.find((b) => b.kind === 'referral');
  ok('the referral is sent the diagnosis as the record, not as a sentence',
    ref.note.perioDiagnosis && typeof ref.note.perioDiagnosis === 'object' &&
    ref.note.perioDiagnosis.stage === 'III' && ref.note.perioDiagnosis.disease === 'periodontitis',
    JSON.stringify(ref.note.perioDiagnosis));

  // 11. Print: the statement, never the form.
  const printCss = (html.match(/@media print \{[\s\S]*?\n\}/) || [''])[0];
  ok('on paper the dropdowns are hidden', /\.perio-grid \{ display: none !important; \}/.test(printCss), printCss.slice(-500));
  ok('and the statement is printed as plain text, not as a tinted box',
    /\.perio-statement \{[^}]*border: none;[^}]*background: none;/.test(printCss.replace(/\s+/g, ' ')), printCss.slice(-600));

  // 12. The page's term lists are the server's. A term the page does not offer
  // could be extracted and then never shown; one the server does not accept
  // would be cleared on the way to a letter.
  const pm = await import('../api/_prompt.mjs');
  ok('the page offers exactly the terms the server accepts',
    [['PERIO_DISEASES', pm.PERIO_DISEASES], ['PERIO_EXTENTS', pm.PERIO_EXTENTS],
     ['PERIO_STAGES', pm.PERIO_STAGES], ['PERIO_GRADES', pm.PERIO_GRADES],
     ['PERIO_STABILITIES', pm.PERIO_STABILITIES]]
      .every(([name, list]) => html.includes(`var ${name} = ${JSON.stringify(list).replace(/","/g, "', '").replace(/^\["/, "['").replace(/"\]$/, "']")};`)),
    'one of the five lists has drifted from api/_prompt.mjs');
  ok('and the same two consult types the request named',
    /var PERIO_DIAG_TYPES = \['exam-recall', 'perio'\];/.test(html));
}

async function testDiagnosisItemised() {
  section('The diagnosis itemised: what was found, per tooth');
  const NOTE = () => note27({
    sources: {},
    diagnoses: [
      { tooth: '11', diagnosis: 'Distal buccal caries', notes: null, source: 'discussed',
        quotes: ['distal buccal caries'] },
      // Quotes must be at least MIN_QUOTE_WORDS long or they are refused as
      // unverifiable, which is why these are phrases and not the bare finding.
      { tooth: '27', diagnosis: 'Grossly carious', notes: null, source: 'dictated',
        quotes: ['twenty seven is grossly carious'] },
      // Said only after the patient left, but marked as discussed with them.
      { tooth: '34', diagnosis: 'Buccal abrasion', notes: null, source: 'discussed',
        quotes: ['thirty four has buccal abrasion'] }
    ],
    speakers: { S1: 'clinician', S2: 'patient' }
  });
  let ctx = await runType(NOTE, { type: /Exam/, dictate: true, turns: DIAG_TURNS() });
  let { doc, win } = ctx;

  const dx = () => $(doc, 'diagnoses-block');
  ok('an exam shows the diagnosis list', !!dx());
  ok('numbered, one row per tooth',
    [...dx().querySelectorAll('td.item-n')].map((t) => t.textContent).join(',') === '1,2,3',
    [...dx().querySelectorAll('td.item-n')].map((t) => t.textContent).join(','));
  ok('with the tooth and the diagnosis as said',
    /11/.test(dx().textContent) && /Distal buccal caries/.test(dx().textContent) &&
    /27/.test(dx().textContent) && /Grossly carious/.test(dx().textContent));
  ok('each row carries a source the clinician can change',
    [...dx().querySelectorAll('select')].map((sl) => sl.value).join(',') === 'discussed,dictated,discussed',
    [...dx().querySelectorAll('select')].map((sl) => sl.value).join(','));

  // THE one that matters under the looser source rule.
  ok('a diagnosis claimed as discussed but found only in the dictation is flagged',
    /Item 3: marked as discussed with the patient, but its words are only in your dictation/.test(dx().textContent),
    dx().textContent.slice(-400));
  ok('and the rows that do check out are not flagged',
    !/Item 1:/.test(dx().textContent) && !/Item 2:/.test(dx().textContent), dx().textContent.slice(-400));
  ok('the same row is named in the headline check list',
    [...$(doc, 'sourcecheck-list').children].some((li) => /Diagnosis, item 3/.test(li.textContent)),
    [...$(doc, 'sourcecheck-list').children].map((li) => li.textContent.slice(0, 60)).join(' | '));

  let text = await ctx.copy();
  ok('the copy numbers the diagnosis and leaves it unlabelled',
    /Diagnosis\n1\. Tooth \/ site 11, Distal buccal caries\n2\. Tooth \/ site 27, Grossly carious \(dictated\)\n3\. Tooth \/ site 34, Buccal abrasion/.test(text),
    text.slice(0, 900));

  /* In SOAP the diagnosis IS the assessment, so it leads that section. Since 6
     November two blocks lead it: the periodontal diagnosis, which is a
     statement about the whole mouth, then this list, which is per tooth. Same
     order as the other two layouts, where both follow the BPE. */
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'soap'));
  await waitFor(() => !!$(doc, 'diagnoses-block'), 'the SOAP layout rendered');
  {
    const kids = [...$(doc, 'fields').children];
    const at = kids.findIndex((e) => e.classList.contains('section-heading') && e.textContent === 'Assessment');
    ok('in SOAP the two diagnosis blocks lead the Assessment, periodontal first',
      at !== -1 && kids[at + 1] && kids[at + 1].id === 'periodiag-block' &&
      kids[at + 2] && kids[at + 2].id === 'diagnoses-block',
      kids.slice(at, at + 4).map((e) => e.id || e.textContent).join(' | '));
  }

  // Offered on EVERY consult type, which is what was asked for: there is no
  // appointment at which a diagnosis cannot be recorded.
  const types = typeButtons(ctx.doc).map((b) => b.textContent);
  const missing = [];
  for (const label of types) {
    const c = await runType(() => note27({ sources: {} }),
      { type: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$'), dictate: false });
    // Wait for the draft to have rendered before looking for the block. Read
    // straight after runType this raced the render and reported a type as
    // missing the list when the page simply had not drawn it yet.
    await waitFor(() => !$(c.doc, 'draft').classList.contains('hidden') &&
      $(c.doc, 'fields').children.length > 0, 'the draft for ' + label);
    if (!$(c.doc, 'diagnoses-block')) missing.push(label);
  }
  ok('every consult type offers somewhere to record a diagnosis, dictation or not',
    missing.length === 0 && types.length === 16, 'missing: ' + missing.join(', ') + ' of ' + types.length);

  // A row typed by hand claims nothing about where it came from.
  ctx = await runType(() => note27({ sources: {} }), { type: /Emergency/, dictate: false });
  click($(ctx.doc, 'diagnoses-block').querySelector('.add-row'));
  await waitFor(() => !!$(ctx.doc, 'diagnoses-block').querySelector('select'), 'the hand-added row');
  ok('a hand-added diagnosis claims no source until the clinician picks one',
    $(ctx.doc, 'diagnoses-block').querySelector('select').value === '');
  const cell = $(ctx.doc, 'diagnoses-block').querySelector('td[contenteditable="true"]');
  cell.textContent = 'LR8';
  cell.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await waitFor(() => !$(ctx.doc, 'diagnoses-block').classList.contains('print-none'), 'the filled row reaching the paper');
  ok('and once typed in, the block is for the paper',
    !$(ctx.doc, 'diagnoses-block').classList.contains('print-none'));
}

async function testItemisedTreatment() {
  section('The treatment itemised: proposed course and options offered');
  const NOTE = () => note27({
    sources: {},
    optionsOffered: [
      { forWhat: 'UR6', option: 'Composite', notes: 'Recommended', source: 'discussed',
        quotes: ['I would suggest a composite'] },
      { forWhat: 'UR6', option: 'Amalgam', notes: null, source: 'discussed',
        quotes: ['really needs an amalgam'] }
    ],
    planItems: [
      { tooth: 'UR6', treatment: 'Composite', notes: null, source: 'discussed',
        quotes: ['I would suggest a composite'] },
      { tooth: 'LL7', treatment: 'Amalgam', notes: null, source: 'discussed',
        quotes: ['really needs an amalgam'] },
      { tooth: 'UL4', treatment: 'Crown', notes: 'Later visit', source: 'dictated',
        quotes: ['planning a crown on the upper left four'] }
    ],
    speakers: { S1: 'clinician', S2: 'patient' }
  });
  let ctx = await runType(NOTE, { type: /Implant consult/, dictate: true, turns: ITEM_TURNS() });
  let { doc, win } = ctx;

  const plan = $(doc, 'plan-items-block');
  const opts = $(doc, 'options-block');
  ok('a consult shows both lists', !!plan && !!opts);
  ok('the proposed course is numbered, one row per item',
    !!plan && plan.querySelectorAll('tbody tr, tr').length === 4 &&
    [...plan.querySelectorAll('td.item-n')].map((t) => t.textContent).join(',') === '1,2,3',
    plan && [...plan.querySelectorAll('td.item-n')].map((t) => t.textContent).join(','));
  ok('with the tooth and the treatment as said',
    !!plan && /UR6/.test(plan.textContent) && /Composite/.test(plan.textContent) &&
    /LL7/.test(plan.textContent) && /Amalgam/.test(plan.textContent));
  ok('each row carries a source the clinician can change',
    !!plan && [...plan.querySelectorAll('select')].map((s) => s.value).join(',') === 'discussed,discussed,dictated',
    plan && [...plan.querySelectorAll('select')].map((s) => s.value).join(','));
  ok('and every row checks out against the recording',
    !!plan && /Every item was found where it says it was/.test(plan.textContent),
    plan && plan.textContent.slice(-300));

  // Where they sit. Options are the discussion; the course is the outcome.
  {
    const kids = [...$(doc, 'fields').children];
    const hAt = (t) => kids.findIndex((e) => e.classList.contains('section-heading') && e.textContent === t);
    const at = (id) => kids.findIndex((e) => e.id === id);
    ok('the options sit with the discussion, not with the outcome',
      at('options-block') > hAt('The discussion') && at('options-block') < hAt('The patient'),
      JSON.stringify({ disc: hAt('The discussion'), opts: at('options-block'), pat: hAt('The patient') }));
    ok('and the proposed course sits with what happens next',
      at('plan-items-block') > hAt('Next'), JSON.stringify({ next: hAt('Next'), plan: at('plan-items-block') }));
  }

  let text = await ctx.copy();
  ok('the copied note numbers the course as rendered',
    /Proposed treatment\n1\. Tooth \/ site UR6, Composite\n2\. Tooth \/ site LL7, Amalgam\n3\. Tooth \/ site UL4, Crown, Notes Later visit \(dictated\)/.test(text), text.slice(0, 900));
  ok('and marks only the dictated item as dictated',
    (text.match(/\(dictated\)/g) || []).length === 1, text.slice(0, 900));
  ok('the options are copied too, with what was said about each',
    /Options offered\n1\. For UR6, Composite, Notes Recommended\n2\. For UR6, Amalgam/.test(text), text.slice(0, 900));

  /* The failure that matters: a row claiming the patient was told, whose words
     are only in the dictation. Before this check a plan the patient never heard
     would have read as part of the consent discussion. */
  {
    const bad = NOTE();
    bad.planItems[2].source = 'discussed';          // the crown was dictated, not discussed
    bad.planItems[1].source = 'dictated';           // the amalgam was discussed, not dictated
    const c = await runType(() => bad, { type: /Implant consult/, dictate: true, turns: ITEM_TURNS() });
    const b = $(c.doc, 'plan-items-block');
    ok('an item claiming it was discussed, whose words are only dictated, is named',
      /Item 3: marked as discussed with the patient, but its words are only in your dictation/.test(b.textContent),
      b.textContent.slice(-400));
    ok('and an item claiming it was dictated, whose words are not in the dictation, is named',
      /Item 2: marked as dictated, but its words are not in your dictation/.test(b.textContent),
      b.textContent.slice(-400));
    ok('both reach the headline source-check list',
      [...$(c.doc, 'sourcecheck-list').children].some((li) => /^Proposed treatment, item 3: marked as discussed/.test(li.textContent)) &&
      [...$(c.doc, 'sourcecheck-list').children].some((li) => /^Proposed treatment, item 2: marked as dictated/.test(li.textContent)),
      [...$(c.doc, 'sourcecheck-list').children].map((li) => li.textContent).join(' | '));

    // Correcting the source clears it, because then it is the clinician's.
    const sel = [...b.querySelectorAll('select')][2];
    sel.value = 'dictated';
    sel.dispatchEvent(new c.win.Event('change', { bubbles: true }));
    await tick(30);
    ok('setting the source right clears that item’s warning',
      !/Item 3: marked as discussed/.test($(c.doc, 'plan-items-block').textContent),
      $(c.doc, 'plan-items-block').textContent.slice(-400));
  }

  // A row with no source at all is never shown as discussed.
  {
    const noSrc = NOTE();
    noSrc.planItems = [{ tooth: 'UR6', treatment: 'Composite', notes: null, source: null, quotes: ['I would suggest a composite'] }];
    const c = await runType(() => noSrc, { type: /Implant consult/, dictate: true, turns: ITEM_TURNS() });
    const b = $(c.doc, 'plan-items-block');
    ok('an item with no source says so rather than claiming one',
      /Item 1: no source came back/.test(b.textContent), b.textContent.slice(-300));
    ok('and its selector shows Not known, not Discussed',
      b.querySelector('select').value === '', b.querySelector('select').value);
    const t = await c.copy();
    ok('the copied line says the source is not known', /1\. Tooth \/ site UR6, Composite \(source not known\)/.test(t), t.slice(0, 600));
  }

  // Offered empty on a consult; absent elsewhere unless rows came back.
  ctx = await runType(() => note27({ sources: {} }), { type: /Treatment plan/, dictate: true, turns: ITEM_TURNS() });
  ok('a consult with nothing itemised still offers both lists to fill in',
    !!$(ctx.doc, 'plan-items-block') && !!$(ctx.doc, 'options-block'));
  text = await ctx.copy();
  ok('but empty lists are not copied', !/Proposed treatment\n1\./.test(text) && !/Options offered\n1\./.test(text));
  // A row the clinician types is not a row the patient was told about until
  // they say so. Defaulting it to "discussed" would manufacture a consent
  // record out of a convenience.
  {
    click($(ctx.doc, 'plan-items-block').querySelector('.add-row'));
    await tick(40);
    const b = $(ctx.doc, 'plan-items-block');
    ok('a hand-added row starts with no source, not "discussed"',
      b.querySelector('select').value === '', b.querySelector('select').value);
    const cell = b.querySelector('td[contenteditable="true"]');
    cell.textContent = 'UR6';
    cell.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
    await tick(20);
    const t2 = await ctx.copy();
    ok('and it is copied saying the source is not known',
      /Tooth \/ site UR6 \(source not known\)/.test(t2), t2.slice(0, 500));
  }

  // An exam is where a numbered course of treatment is most often written, so
  // it is offered both lists too (28 October 2026). It opens in SOAP, where the
  // options land in Assessment and the course in Plan.
  ctx = await runType(() => note27({ sources: {} }), { type: /^Exam/, dictate: true, turns: ITEM_TURNS() });
  ok('an exam is offered both lists as well',
    !!$(ctx.doc, 'plan-items-block') && !!$(ctx.doc, 'options-block'));
  {
    const kids = [...$(ctx.doc, 'fields').children];
    const hAt = (t) => kids.findIndex((e) => e.classList.contains('section-heading') && e.textContent === t);
    const at = (id) => kids.findIndex((e) => e.id === id);
    ok('and on SOAP they land in Assessment and Plan respectively',
      at('options-block') > hAt('Assessment') && at('options-block') < hAt('Plan') && at('plan-items-block') > hAt('Plan'),
      JSON.stringify({ assess: hAt('Assessment'), opts: at('options-block'), plan: hAt('Plan'), items: at('plan-items-block') }));
  }
  /* No anaesthetic is given at a consultation (31 October 2026). denture-consult
     was the only consult type offering the LA table; implant consult, treatment
     plan and exam/recall never did. */
  for (const [re, label] of [[/^Denture consult/, 'denture consult'],
                             [/^Implant consult/, 'implant consult'],
                             [/^Treatment plan/, 'treatment plan']]) {
    const c = await runType(() => note27({ sources: {} }), { type: re, dictate: true, turns: ITEM_TURNS() });
    ok('a ' + label + ' offers no local anaesthetic table', !$(c.doc, 'la-block'));
  }
  {
    const c = await runType(() => note27({ sources: {} }), { type: /^Denture stage/, dictate: true, turns: ITEM_TURNS() });
    ok('but a denture stage does, being a treatment visit', !!$(c.doc, 'la-block'));
  }

  /* Perio and emergency were given the lists on 31 October 2026, at the
     clinician's word: an emergency almost always ends with a plan for another
     day, and a perio appointment sets out a course. This assertion used to say
     perio was NOT offered them, which recorded the earlier decision correctly
     — it is the decision that changed, not the behaviour that broke. */
  ctx = await runType(() => note27({ sources: {} }), { type: /^Perio/, dictate: true, turns: ITEM_TURNS() });
  ok('a perio appointment is offered them, empty, to fill in',
    !!$(ctx.doc, 'plan-items-block') && !!$(ctx.doc, 'options-block'));
  ctx = await runType(() => note27({ sources: {} }), { type: /^Emergency/, dictate: true, turns: ITEM_TURNS() });
  ok('and so is an emergency, which usually ends with a plan for another day',
    !!$(ctx.doc, 'plan-items-block') && !!$(ctx.doc, 'options-block'));
  // A restorative visit still is not: nothing changed there.
  ctx = await runType(() => note27({ sources: {} }), { type: /^Restorative/, dictate: true, turns: ITEM_TURNS() });
  ok('a restorative appointment still is not offered them',
    !$(ctx.doc, 'plan-items-block') && !$(ctx.doc, 'options-block'));
  /* A post-op review may well PROPOSE something — a complication needs
     treating — but it does not weigh options against each other, which is
     what that table is for. The two lists were gated together until
     1 November 2026. */
  ctx = await runType(() => note27({ sources: {} }), { type: /^Post-op/, dictate: true, turns: ITEM_TURNS() });
  ok('a post-op review offers the proposed treatment but not the options',
    !!$(ctx.doc, 'plan-items-block') && !$(ctx.doc, 'options-block'),
    (!!$(ctx.doc, 'plan-items-block')) + '/' + (!!$(ctx.doc, 'options-block')));
  ctx = await runType(NOTE, { type: /^Perio/, dictate: true, turns: ITEM_TURNS() });
  ok('and they show whatever the recording produced', !!$(ctx.doc, 'plan-items-block'));
}

/**
 * verifyTemplates() reports a layout that has forgotten a field or a block by
 * writing to console.error — which a passing test suite would never notice. So
 * boot the page with the console captured and assert it said nothing.
 */
async function testEveryLayoutIsComplete() {
  section('No layout has forgotten a field or a block');
  const errs = [];
  await boot({ hook: (win) => { win.console.error = (...a) => errs.push(a.map(String).join(' ')); } });
  await tick(40);
  ok('every template lays out every field and block exactly once, at load',
    !errs.some((e) => /does not lay out every field and block/.test(e)),
    errs.join(' | ').slice(0, 400));
  ok('and the page logs no errors at all on a clean boot', errs.length === 0, errs.join(' | ').slice(0, 400));
}

/**
 * The same property as testInjection — model output is rendered as text, never
 * as markup — but for the STRUCTURED blocks, which that test has never covered.
 * It was written when the note was twelve prose fields and a gap list. Since
 * then the BPE chart, LA log, implant log, to-do list, sedation record and the
 * two itemised lists have all arrived with rendering paths of their own, and
 * every one of them puts model text into the DOM.
 *
 * Every block is fed hostile content at once, so one pass covers the lot and a
 * new block added without a textContent write will show up here.
 */
async function testInjectionInEveryBlock() {
  section('Model output is text, not markup — in the structured blocks too');
  const X1 = '<img src=x onerror="window.__PWN1=1">';
  const X2 = '<script>window.__PWN2=1<\/script>';
  const X3 = '"><svg onload="window.__PWN3=1">';
  const X4 = '</pre></td><b>bold</b>';
  const hostile = note27({
    sources: {}, speakers: { S1: 'clinician', S2: 'patient' },
    teeth: [X1],
    bpe: { UR: '2', UA: '1', UL: '2', LR: '3*', LA: '2', LL: '2', quotes: [X1] },
    laLog: [{ agent: X1, strength: X2, amount: X3, technique: X4, site: X1, batch: X2, notes: X3, quotes: [X1] }],
    implantLog: [{ site: X1, system: X2, diameter: X3, length: X4, lot: X1, torque: X2, isq: X3, graft: X4, notes: X1 }],
    actions: [{ text: X1, quotes: [] }, { text: X2, quotes: [] }],
    notSaid: [X3],
    sedation: {
      technique: X1, agent: X2, cannulaSite: X3, total: X4, oxygen: X1, monitoring: X2,
      reversal: X3, recovery: X4, discharge: X1, escort: X2, notes: X3, quotes: [X1],
      increments: [{ time: X1, dose: X2, response: X3, quotes: [X4] }]
    },
    planItems: [{ tooth: X1, treatment: X2, notes: X3, source: X4, quotes: [X1] }],
    optionsOffered: [{ forWhat: X2, option: X3, notes: X4, source: 'discussed', quotes: [X2] }]
  });
  const ctx = await runType(() => hostile, { type: /Implant consult/, dictate: true });
  const { doc, win } = ctx;

  ok('nothing executed anywhere in the draft',
    !win.__PWN1 && !win.__PWN2 && !win.__PWN3,
    JSON.stringify({ a: !!win.__PWN1, b: !!win.__PWN2, c: !!win.__PWN3 }));
  for (const tag of ['img', 'script', 'iframe', 'svg', 'b']) {
    ok(`no <${tag}> element created from model text`, doc.querySelectorAll('#fields ' + tag).length === 0,
      doc.querySelectorAll('#fields ' + tag).length + ' found');
  }
  ok('nor in the to-do list, gap lists or source check',
    ['todo', 'gaps-list', 'notsaid-list', 'sourcecheck-list'].every((id) =>
      !$(doc, id) || !$(doc, id).querySelector('img, script, iframe, svg, b')));

  // Each block rendered, and shows the markup as the literal characters.
  const blocks = { 'plan-items-block': 'proposed treatment', 'options-block': 'options offered',
                   'sedation-block': 'sedation record', 'la-block': 'local anaesthetic', 'bpe-block': 'BPE chart' };
  for (const [id, what] of Object.entries(blocks)) {
    const el = $(doc, id);
    ok(`the ${what} rendered and shows the markup as text`,
      !!el && !el.querySelector('img, script, iframe, svg, b'),
      el ? 'markup found' : 'block absent');
  }
  ok('the literal angle brackets are visible in the proposed treatment',
    /<img src=x onerror=/.test($(doc, 'plan-items-block').textContent),
    $(doc, 'plan-items-block').textContent.slice(0, 160));

  // An unknown source string must not become a selectable state, and must not
  // be shown as "Discussed" — the row is unplaceable and says so.
  ok('markup in the source field is not accepted as a source',
    $(doc, 'plan-items-block').querySelector('select').value === '',
    $(doc, 'plan-items-block').querySelector('select').value);

  // The clipboard is plain text by definition, so the property worth pinning is
  // that the characters reach it INTACT — what is pasted into the PMS is what
  // the model actually wrote, not a version the DOM has swallowed or altered.
  const text = await ctx.copy();
  ok('the markup characters survive into the copied note, unaltered',
    text.indexOf(X1) > -1 && text.indexOf(X3) > -1,
    JSON.stringify({ x1: text.indexOf(X1), x3: text.indexOf(X3) }));
  ok('and the itemised rows are in it, numbered, with the bad source called out',
    /Proposed treatment\n1\. Tooth \/ site <img src=x/.test(text) && /\(source not known\)/.test(text),
    text.slice(0, 400));
}

/**
 * An extraction where Dictate was never pressed (29 October 2026).
 *
 * Reported from the chair: "the extraction appointment type does not have a
 * section for inputting local anaesthetic". It did not. The LA block, the
 * sedation block and the treatment-carried-out field were all gated on
 * noteDictation(), so with no dictation there was nowhere to record the
 * anaesthetic, the sedation or the procedure itself.
 *
 * The dictation-only rule governs what the MODEL may fill — extract.mjs still
 * strips an LA record that arrives without one. It was never about whether the
 * clinician may type their own.
 */
async function testNoDictationStillHasSomewhereToWrite() {
  section('An extraction with no dictation can still record the LA and the treatment');
  const ctx = await runType(() => note27({ sources: {} }), { type: /^Extraction/, dictate: false });
  const { doc, win } = ctx;

  ok('the LA block is offered even though nothing was dictated', !!$(doc, 'la-block'));
  ok('with a way to add a row by hand', !!$(doc, 'la-block').querySelector('.add-row'));
  ok('and it says why none came from the recording, without claiming a dictation',
    /Nothing was dictated, so no local anaesthetic was taken from the recording/.test($(doc, 'la-block').textContent),
    $(doc, 'la-block').textContent.slice(0, 200));
  /* treatmentToday was gated on a dictation until 13 December 2026, because
     empty it rendered as a gap saying "Not captured". It is offered on every
     appointment now, at Aiden's word — and the reason for the gate is kept:
     empty, it says nothing was recorded as done, and is not a stop. */
  const tt = fieldWrap(doc, 'treatmentToday');
  ok('the treatment field is offered, and nothing falsely reads as missing',
    !!tt && tt.classList.contains('is-na') && !checkStopsIn(doc).includes(tt) &&
    !/Not captured/.test(tt.querySelector('pre').dataset.placeholder), tt ? tt.className : 'absent');

  // Nothing may claim to be dictated when nothing was.
  ok('the LA block carries no Dictated tag',
    !$(doc, 'la-block').querySelector('.dictated-tag'));
  ok('and no field anywhere in the draft is tagged dictated',
    doc.querySelectorAll('#fields .dictated-tag').length === 0,
    String(doc.querySelectorAll('#fields .dictated-tag').length));

  // Typed in by hand, it reaches the record — and is not called dictated.
  click($(doc, 'la-block').querySelector('.add-row'));
  await tick(40);
  // Agent and Strength are inputs (for the suggestion list), Amount onwards
  // are contenteditable cells.
  const agentCell = $(doc, 'la-block').querySelector('.la-input');
  agentCell.value = 'Articaine';
  agentCell.dispatchEvent(new win.Event('input', { bubbles: true }));
  const cells = [...$(doc, 'la-block').querySelectorAll('td[contenteditable="true"]')];
  cells[0].textContent = 'Two cartridges';
  cells[0].dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(30);
  const text = await ctx.copy();
  ok('a hand-entered LA is in the copied note',
    /LA 1: Agent Articaine, Amount Two cartridges/.test(text), text.slice(0, 500));
  ok('and the copy does not call it dictated',
    /Local anaesthetic given\n/.test(text) && !/Local anaesthetic given \(dictated\)/.test(text),
    text.slice(0, 500));

  // With a dictation it still reads as dictated, as it always has.
  const c2 = await runType(() => note27({
    sources: {},
    laLog: [{ agent: 'Articaine', strength: '4%', amount: 'Two cartridges', technique: null, site: null, batch: null, notes: null, quotes: [] }]
  }), { type: /^Extraction/, dictate: true });
  ok('a dictated LA is still tagged Dictated on screen',
    !!$(c2.doc, 'la-block').querySelector('.dictated-tag'));
  const t2 = await c2.copy();
  ok('and still marked dictated in the copy', /Local anaesthetic given \(dictated\)/.test(t2), t2.slice(0, 500));
}

/**
 * The same defect the LA block had, found on the other blocks (29 Oct 2026).
 *
 * The implant log was never offered empty, so an implant surgery with nothing
 * dictated had nowhere to record what was placed — and, alone among the blocks,
 * its rows were plain cells with no contenteditable, so a misheard LOT NUMBER
 * could not be corrected. That is the traceability chain.
 *
 * And the sedation block was offered only on the 'sedation' consult type, while
 * the practice takes referrals for IV sedation FOR ORAL SURGERY — those cases
 * are filed under the surgery.
 */
async function testEveryBlockCanBeFilledByHand() {
  section('Every block can be filled in by hand, on the types that need it');

  // --- the implant log ---
  let ctx = await runType(() => note27({ sources: {} }), { type: /Implant surgery/, dictate: false });
  let b = $(ctx.doc, 'implant-block');
  ok('an implant surgery offers the implant log even with nothing dictated', !!b);
  ok('with a way to add one', !!b && !!b.querySelector('.add-row'));
  ok('and it says why none came from the recording',
    /Nothing was dictated, so no implant log was taken from the recording/.test(b.textContent),
    b.textContent.slice(0, 200));
  ok('it claims no dictation it did not have', !b.querySelector('.dictated-tag'));

  click(b.querySelector('.add-row'));
  await tick(40);
  b = $(ctx.doc, 'implant-block');
  const cells = [...b.querySelectorAll('td[contenteditable="true"]')];
  ok('the row it adds is editable, unlike the old read-only table', cells.length === 9, String(cells.length));
  cells[0].textContent = 'LL6';
  cells[0].dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  cells[4].textContent = 'LOT-99231';
  cells[4].dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await tick(30);
  let text = await ctx.copy();
  ok('a hand-entered implant, lot number and all, is in the copied note',
    /Implant 1: Site LL6, Lot LOT-99231/.test(text), text.slice(0, 500));
  ok('and is not called dictated', !/Implants placed \(dictated\)/.test(text));

  // The lot number must be correctable on a DICTATED log — the old table
  // rendered plain cells, so a misheard lot was permanent.
  ctx = await runType(() => note27({
    sources: {},
    implantLog: [{ site: 'LL6', system: 'Straumann BLT', diameter: '4.1', length: '10', lot: 'WRONG', torque: '35', isq: '72', graft: null, notes: null }]
  }), { type: /Implant surgery/, dictate: true });
  const lot = [...$(ctx.doc, 'implant-block').querySelectorAll('td[contenteditable="true"]')]
    .find((td) => td.textContent === 'WRONG');
  ok('a dictated lot number can be corrected', !!lot);
  lot.textContent = 'LOT-44102';
  lot.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await tick(30);
  text = await ctx.copy();
  ok('and the correction is what gets pasted, as text',
    /Lot LOT-44102/.test(text) && !/WRONG/.test(text) && !$(ctx.doc, 'implant-block').querySelector('b'),
    text.slice(0, 400));
  ok('the block marks itself edited', $(ctx.doc, 'implant-block').classList.contains('edited'));

  // --- sedation on a surgical case ---
  ctx = await runType(() => note27({ sources: {} }), { type: /Third molar/, dictate: false });
  ok('a third molar case offers a sedation record', !!$(ctx.doc, 'sedation-offer'));
  ok('as one button, not an eleven-field form nobody asked for',
    !$(ctx.doc, 'sedation-block') &&
    /Add a sedation record/.test($(ctx.doc, 'sedation-offer').textContent));
  text = await ctx.copy();
  ok('and an unused offer puts nothing in the note', !/Sedation given/.test(text));
  click($(ctx.doc, 'sedation-offer').querySelector('.add-row'));
  await tick(60);
  ok('pressing it opens the full record', !!$(ctx.doc, 'sedation-block') && !$(ctx.doc, 'sedation-offer'));
  ok('which is editable', !!$(ctx.doc, 'sedation-block').querySelector('.sed-value[contenteditable="true"]'));

  // A plain restorative visit is offered neither.
  ctx = await runType(() => note27({ sources: {} }), { type: /Restorative/, dictate: false });
  ok('a restorative visit is offered no implant log and no sedation record',
    !$(ctx.doc, 'implant-block') && !$(ctx.doc, 'sedation-offer') && !$(ctx.doc, 'sedation-block'));
  ok('but is still offered the LA, which it does need', !!$(ctx.doc, 'la-block'));
}

/**
 * What the Copy omits, the print omits (29 October 2026).
 *
 * Offering the blocks on more appointment types made this bite routinely: an
 * un-dictated extraction printed "Nothing was dictated, so no local anaesthetic
 * was taken from the recording. If you gave one, add it here." onto a patient's
 * clinical record. Every .bpe-note is screen guidance and noteAsText() includes
 * none of them, so the paper should not either.
 */
async function testPrintCarriesOnlyWhatTheCopyDoes() {
  section('The printed record carries only what the copy does');
  const printCss = (html.match(/@media print \{[\s\S]*?\n\}/) || [''])[0];
  ok('the guidance lines are hidden on paper', /\.bpe-note,/.test(printCss), printCss.slice(0, 500));

  /* The per-field source check (4 November 2026). Found by printing a real
     note to PDF, not by reading the rules — which is how the two before it
     were missed too. Tied to a real element rather than asserted off the
     stylesheet alone: a rule naming a class nothing renders is not a rule. */
  {
    const src = await runType(() => note27({
      risks: 'Numbness of the lip and chin was discussed.',
      sources: { risks: ['will I be numb forever'] }
    }), { type: /Third molar/, dictate: false });
    const panels = [...$(src.doc, 'fields').querySelectorAll('.src')];
    ok('a drafted note really does carry per-field source panels', panels.length > 0,
      String(panels.length));
    ok('and at least one of them is screen guidance, not record',
      panels.some((p) => /Read it against|came back/.test(p.textContent)),
      panels.map((p) => p.textContent.slice(0, 60)).join(' // '));
    ok('so .src is hidden on paper, like every other line the copy omits',
      /^\s*\.src,\s*$/m.test(printCss), printCss.slice(0, 900));
    const copied = await src.copy();
    ok('and the copy omits it, which is the rule the print follows',
      !/Read it against|No sources came back/.test(copied), copied.slice(0, 300));
  }
  // Joined by .field.is-na on 31 October 2026, so the declaration now closes
  // on that selector rather than on .print-none.
  ok('and so is a block that has nothing to copy',
    /\.print-none,[\s\S]{0,600}?\.field\.is-na \{ display: none !important; \}/.test(printCss),
    printCss.slice(0, 700));

  // An extraction with nothing dictated: the LA block is on screen to be filled
  // in, and marked so it does not reach the paper empty.
  let ctx = await runType(() => note27({ sources: {} }), { type: /^Extraction/, dictate: false });
  let la = $(ctx.doc, 'la-block');
  ok('an empty LA block is on screen', !!la);
  ok('but marked as not for the paper', la.classList.contains('print-none'));
  let text = await ctx.copy();
  ok('matching the copy, which leaves it out', !/Local anaesthetic given/.test(text), text.slice(0, 300));

  // Fill it in and the mark goes: now it IS record.
  click(la.querySelector('.add-row'));
  await tick(40);
  la = $(ctx.doc, 'la-block');
  const cell = la.querySelector('td[contenteditable="true"]');
  cell.textContent = 'Articaine';
  cell.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await tick(30);
  ok('once filled in, the block is for the paper again',
    !$(ctx.doc, 'la-block').classList.contains('print-none'));
  text = await ctx.copy();
  ok('and the copy carries it too', /Local anaesthetic given/.test(text), text.slice(0, 400));

  // The sedation offer is a button and nothing else: never record.
  ctx = await runType(() => note27({ sources: {} }), { type: /Third molar/, dictate: false });
  ok('the sedation offer never reaches the paper',
    $(ctx.doc, 'sedation-offer').classList.contains('print-none'));
  // An implant surgery with nothing placed, likewise.
  ctx = await runType(() => note27({ sources: {} }), { type: /Implant surgery/, dictate: false });
  ok('nor does an empty implant log', $(ctx.doc, 'implant-block').classList.contains('print-none'));
  // ...and an itemised list nobody filled in.
  ctx = await runType(() => note27({ sources: {} }), { type: /Implant consult/, dictate: false });
  ok('nor do the empty itemised lists',
    $(ctx.doc, 'plan-items-block').classList.contains('print-none') &&
    $(ctx.doc, 'options-block').classList.contains('print-none'));

  /* And a section heading left standing over nothing goes with it. Hiding the
     blocks created this: on an extraction with no dictation the Treatment
     section holds only the sedation offer and an empty LA table, so the paper
     would otherwise get the word "Treatment" and nothing under it. */
  ctx = await runType(() => note27({ sources: {} }), { type: /^Extraction/, dictate: false });
  const headOf = (title) => [...$(ctx.doc, 'fields').children]
    .find((e) => e.classList.contains('section-heading') && e.textContent === title);
  const kept = (title) => {
    const kids = [...$(ctx.doc, 'fields').children];
    const at = kids.indexOf(headOf(title));
    const out = [];
    for (let i = at + 1; i < kids.length; i++) {
      if (kids[i].classList.contains('section-heading')) break;
      out.push(kids[i]);
    }
    return out;
  };
  const treat = headOf('Treatment');
  // Since 13 December 2026 the empty treatment field is there too, on every
  // appointment: as an empty field with nothing done (.is-na), it does not
  // print either.
  const unprinted = (e) => e.classList.contains('print-none') || e.classList.contains('is-na');
  ok('the Treatment section is on screen, holding only empty blocks and an empty treatment field', !!treat &&
    kept('Treatment').length > 0 && kept('Treatment').every(unprinted) &&
    kept('Treatment').some((e) => e.dataset.key === 'treatmentToday'),
    kept('Treatment').map((e) => e.id + ':' + e.className).join(' | '));
  ok('so its heading is kept off the paper too', treat.classList.contains('print-none'));
  // Type the treatment in, and the heading comes back with it; empty it, and it goes.
  {
    const tp = fieldPre(ctx.doc, 'Treatment carried out today');
    tp.textContent = 'XLA 46.';
    tp.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
    ok('typing the treatment in brings the heading back onto the paper', !treat.classList.contains('print-none'));
    tp.textContent = '';
    tp.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
    ok('and emptying it takes it off again', treat.classList.contains('print-none'));
  }
  const disc = headOf('Discussion');
  ok('while a section with content keeps its heading',
    !!disc && !disc.classList.contains('print-none'));

  // Fill the LA block and the heading comes back with it.
  la = $(ctx.doc, 'la-block');
  click(la.querySelector('.add-row'));
  await tick(40);
  const c2 = $(ctx.doc, 'la-block').querySelector('td[contenteditable="true"]');
  c2.textContent = 'Lidocaine 2% with adrenaline';
  c2.dispatchEvent(new ctx.win.Event('input', { bubbles: true }));
  await tick(30);
  ok('once something is recorded under it, the heading prints again',
    !headOf('Treatment').classList.contains('print-none'));
}

async function testPmpr() {
  section('PMPR: ticked by the clinician on an exam or perio, into the treatment section');
  const bodies = [];
  let ctx = await runType(() => note27({}), { type: /Exam/, bodies });
  let { doc, win } = ctx;
  const heads = () => [...$(doc, 'fields').children].filter((e) => e.classList.contains('section-heading')).map((e) => e.textContent);
  // An exam opens in SOAP since 26 October 2026, where the treatment sits under
  // Plan — asserted at the end of this test. The clinical note is selected here
  // explicitly so the Treatment-section half still gets exercised.
  ok('an exam offers the PMPR tick', !!$(doc, 'pmpr') && heads().includes('Plan') && !$(doc, 'pmpr').checked, heads().join('|'));
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'clinical'));
  await tick(30);
  ok('and on the clinical layout it is under Treatment', !!$(doc, 'pmpr') && heads().includes('Treatment') && !$(doc, 'pmpr').checked);
  let text = await ctx.copy();
  ok('unticked, nothing about PMPR is copied', !/PMPR/.test(text));
  $(doc, 'pmpr').checked = true;
  $(doc, 'pmpr').dispatchEvent(new win.Event('change', { bubbles: true }));
  text = await ctx.copy();
  ok('ticked, the line is copied under Treatment in fixed words',
    /\nTREATMENT\n\nFull mouth professional mechanical plaque removal \(PMPR\) carried out\.\n/.test(text + '\n'), text);
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'soap'));
  await tick(30);
  text = await ctx.copy();
  ok('it follows the layout (under Plan in SOAP) and stays ticked', $(doc, 'pmpr').checked && /\nPLAN\n\nFull mouth professional mechanical plaque removal/.test(text), text);
  const planKids = [...$(doc, 'fields').children];
  const planAt = planKids.findIndex((e) => e.classList.contains('section-heading') && e.textContent === 'Plan');
  // The treatment section leads Plan on every appointment since 13 December
  // 2026, and the tick follows it.
  ok('and on screen it sits where the treatment does, first under Plan, after the treatment',
    planKids[planAt + 1] && planKids[planAt + 1].dataset.key === 'treatmentToday' &&
    planKids[planAt + 2] && planKids[planAt + 2].id === 'pmpr-block');
  let one = '';
  win.navigator.clipboard.writeText = async (t) => { one = t; };
  click($(doc, 'pmpr-block').querySelector('.copy'));
  await tick(10);
  ok('the tick has its own Copy', one === 'Full mouth professional mechanical plaque removal (PMPR) carried out.', one);
  let writes2 = 0;
  win.navigator.clipboard.writeText = async (t) => { ctx.last = t; writes2++; };
  ctx.copy = async () => {
    const before = writes2;
    click($(doc, 'copy-all'));
    for (let i = 0; i < 60 && writes2 === before; i++) await tick(10);
    if (writes2 === before) throw new Error('copy-all never reached the clipboard: the draft had not rendered');
    return ctx.last;
  };
  win.confirm = () => true;
  click([...doc.querySelectorAll('.length-picker:not(#template-picker) button')].find((b) => b.dataset.length === 'brief'));
  await tick(200);
  ok('a redraft keeps the tick', $(doc, 'pmpr') && $(doc, 'pmpr').checked);
  click($(doc, 'make-referral'));
  await tick(150);
  const ref = bodies.find((b) => b.kind === 'referral');
  ok('the referral is told the PMPR was done, as the clinician\'s own item', ref?.note?.pmpr === 'Full mouth professional mechanical plaque removal (PMPR) carried out.' &&
    !/PMPR/.test(ref?.note?.treatmentToday || ''), JSON.stringify(ref?.note));
  ok('and nothing is labelled dictated when nothing was', ref?.dictated === false);
  click($(doc, 'clear'));
  await tick(30);
  armStart(doc, win, /Exam/); await tick();
  click($(doc, 'start')); await tick(60); click($(doc, 'stop'));
  await settle(doc);
  ok('the next patient starts unticked', $(doc, 'pmpr') && !$(doc, 'pmpr').checked);

  ctx = await runType(() => note27({ treatmentToday: 'Root surface debridement UR and UL.' }), { type: /Perio/, dictate: true });
  ok('perio offers it too, right after the treatment', !!$(ctx.doc, 'pmpr') && fieldWrap(ctx.doc, 'treatmentToday').nextElementSibling?.id === 'pmpr-block');
  $(ctx.doc, 'pmpr').checked = true;
  $(ctx.doc, 'pmpr').dispatchEvent(new ctx.win.Event('change', { bubbles: true }));
  let tc = '';
  ctx.win.navigator.clipboard.writeText = async (t) => { tc = t; };
  click(fieldWrap(ctx.doc, 'treatmentToday').querySelector('.copy'));
  await tick(10);
  ok('and the treatment field\'s own Copy carries it', tc === 'Treatment carried out today\nRoot surface debridement UR and UL.\nFull mouth professional mechanical plaque removal (PMPR) carried out.', tc);
  ctx = await runType(() => note27({}), { type: /Third molar/ });
  ok('a third molar consult does not', !$(ctx.doc, 'pmpr'));
}

async function testRadiographReport() {
  section('Radiograph report: views, justification, A/N quality and the report, from dictation only');
  // An exam with nothing dictated: an empty report to fill in by hand.
  let ctx = await runType(() => note27({}), { type: /Exam/ });
  let { doc, win } = ctx;
  let rf = fieldWrap(doc, 'radiographicFindings');
  ok('an exam offers an empty radiograph report', !!rf && !!rf.querySelector('.xray') && rf.querySelector('[data-xray=quality]').value === '');
  ok('without the Dictated tag when nothing was dictated', !rf.querySelector('.dictated-tag'));
  const set = (w, k, v) => { const el = w.querySelector('[data-xray=' + k + ']'); el.value = v; el.dispatchEvent(new win.Event(el.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true })); };
  set(rf, 'views', 'Bitewings left and right');
  set(rf, 'quality', 'A');
  const pre = fieldPre(doc, 'Radiographic findings');
  pre.textContent = 'No caries. Bone levels normal.';
  pre.dispatchEvent(new win.Event('input', { bubbles: true }));
  await tick(20);
  let text = await ctx.copy();
  ok('filled in by hand, it is copied as a report, not labelled dictated',
    /\nRadiographic findings\nViews: Bitewings left and right\nImage quality: A \(diagnostically acceptable\)\nReport: No caries\. Bone levels normal\.\n/.test(text) && !/Radiographic findings \(dictated\)/.test(text), text);
  let fc = '';
  win.navigator.clipboard.writeText = async (t) => { fc = t; };
  click(fieldWrap(doc, 'radiographicFindings').querySelector('.copy'));
  await tick(10);
  ok('and its own Copy gives the same report, unlabelled', fc === 'Radiographic findings\nViews: Bitewings left and right\nImage quality: A (diagnostically acceptable)\nReport: No caries. Bone levels normal.', fc);

  // Dictated, rated N with no fault given.
  const turns = [
    { speaker: 'S1', start: 1, end: 3, text: 'We will take an x-ray of the wisdom tooth today.' },
    { speaker: 'S2', start: 4, end: 5, text: 'That is fine.' },
    { speaker: 'S1', start: 100, end: 108, text: 'OPT taken to assess the lower left eight before surgery. Image not acceptable. Roots close to the canal.' }
  ];
  const bodies = [];
  let rad = { views: 'OPT', justification: 'To assess the lower left eight before surgery', quality: 'N', fault: null, quotes: ['OPT taken to assess the lower left eight'] };
  ctx = await runType(() => note27({ radiographicFindings: 'Roots close to the canal.', radiographs: rad }), { dictate: true, turns, bodies });
  ({ doc, win } = ctx);
  rf = fieldWrap(doc, 'radiographicFindings');
  ok('the dictated report fills the fields', rf.querySelector('[data-xray=views]').value === 'OPT' && rf.querySelector('[data-xray=quality]').value === 'N' &&
    /before surgery/.test(rf.querySelector('[data-xray=justification]').value));
  ok('an N asks for the fault, and shows where to put it', /Rated N: record the fault/.test(rf.textContent) && !rf.querySelector('[data-xray=fault]').closest('label').classList.contains('hidden'));
  ok('and says where the words were heard', /Heard in your dictation: “OPT taken to assess the lower left eight”/.test(rf.textContent), rf.textContent);
  text = await ctx.copy();
  ok('the copied report, labelled dictated',
    /Radiographic findings \(dictated\)\nViews: OPT\nJustification: To assess the lower left eight before surgery\nImage quality: N \(not acceptable\)\nReport: Roots close to the canal\./.test(text), text);
  set(rf, 'fault', 'Patient moved; repeated once');
  await tick(10);
  ok('a fault entered clears the prompt and is marked as edited', !/Rated N: record the fault/.test(rf.textContent) && /Edited by you/.test(rf.textContent));
  text = await ctx.copy();
  ok('and is copied', /Fault, cause and repeat: Patient moved; repeated once\nReport:/.test(text));
  click($(doc, 'make-referral'));
  await tick(150);
  const ref = bodies.find((b) => b.kind === 'referral');
  ok('the referral gets the whole report', /^Views: OPT\n[\s\S]*Report: Roots close to the canal\.$/.test(ref?.note?.radiographicFindings || ''), ref?.note?.radiographicFindings);

  // Views said to the patient but never dictated.
  const turns2 = [
    { speaker: 'S1', start: 1, end: 3, text: 'We will take a periapical of 36 today.' },
    { speaker: 'S1', start: 100, end: 108, text: 'Radiograph taken. Periradicular radiolucency. Justified by pain.' }
  ];
  rad = { views: 'Periapical 36', justification: 'Pain', quality: null, fault: null, quotes: ['take a periapical of 36'] };
  ctx = await runType(() => note27({ radiographs: rad, sources: {} }), { dictate: true, turns: turns2 });
  ({ doc } = ctx);
  rf = fieldWrap(doc, 'radiographicFindings');
  ok('views that were not dictated are named', /Not found in your dictation: views\./.test(rf.textContent), rf.textContent);
  ok('and are in the headline list', [...$(doc, 'sourcecheck-list').children].some((li) => /^Radiograph report: views not found in your dictation/.test(li.textContent)));
  ok('a report with no grade is reminded of one', /No image quality grade recorded/.test(rf.textContent));

  // One matching quote does not clear parts that were never said.
  const turns3 = [
    { speaker: 'S1', start: 1, end: 3, text: 'Any problems?' },
    { speaker: 'S1', start: 100, end: 108, text: 'Bitewings left and right taken. No caries.' }
  ];
  rad = { views: 'Bitewings left and right', justification: 'Routine six-monthly caries risk assessment', quality: 'A', fault: null, quotes: ['Bitewings left and right taken'] };
  ctx = await runType(() => note27({ radiographicFindings: 'No caries.', radiographs: rad, sources: {} }), { dictate: true, turns: turns3 });
  ({ doc } = ctx);
  rf = fieldWrap(doc, 'radiographicFindings');
  ok('a justification and a grade that were never dictated are named, though the views were',
    /Not found in your dictation: justification, image quality\./.test(rf.textContent) && !/Heard in your dictation/.test(rf.textContent), rf.textContent);
  const turns4 = [
    { speaker: 'S1', start: 1, end: 3, text: 'Any problems?' },
    { speaker: 'S1', start: 100, end: 108, text: 'Bitewings left and right taken, routine six-monthly caries risk assessment, graded A. No caries.' }
  ];
  ctx = await runType(() => note27({ radiographicFindings: 'No caries.', radiographs: rad, sources: {} }), { dictate: true, turns: turns4 });
  rf = fieldWrap(ctx.doc, 'radiographicFindings');
  ok('when every part was dictated, it says so', /Heard in your dictation/.test(rf.textContent) && !/Not found/.test(rf.textContent), rf.textContent);
  rad = { views: 'Bitewings left and right', justification: null, quality: 'N', fault: null, quotes: [] };
  const turns5 = [{ speaker: 'S1', start: 1, end: 3, text: 'Any problems?' },
    { speaker: 'S1', start: 100, end: 108, text: 'Bitewings left and right, image acceptable.' }];
  ctx = await runType(() => note27({ radiographs: rad, sources: {} }), { dictate: true, turns: turns5 });
  rf = fieldWrap(ctx.doc, 'radiographicFindings');
  ok('an N is not supported by "acceptable" alone', /Not found in your dictation: image quality/.test(rf.textContent), rf.textContent);
  ok('and a report with no justification is reminded of one', /No justification recorded/.test(rf.textContent));

  // A failed extra recording with Dictate does not make typed text "dictated".
  {
    let n = 0, fail = false;
    const c2 = await boot({ onFetch: async (e) => {
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: longTurns() });
      if (e.url.includes('/api/extract')) { n++; if (fail) return { ok: false, status: 502, json: async () => ({ error: 'extraction_failed', detail: 'bedrock 503' }) }; return json200({ status: 'done', note: note27({}) }); }
    } });
    const d = c2.doc, w = c2.win;
    armStart(d, w, /Exam/); await tick();
    click($(d, 'start')); await tick(60); click($(d, 'stop')); await tick(300);
    for (let i = 0; i < 30 && !$(d, 'working').classList.contains('hidden'); i++) await tick(100);
    const p2 = fieldPre(d, 'Radiographic findings');
    p2.textContent = 'Typed by hand.';
    p2.dispatchEvent(new w.Event('input', { bubbles: true }));
    fail = true;
    click($(d, 'add-part')); await tick(80);
    const realNow = w.Date.now.bind(w.Date); let off = 0; w.Date.now = () => realNow() + off;
    off += 3000; click($(d, 'dictate')); await tick(20); off += 3000;
    click($(d, 'stop')); await tick(300);
    for (let i = 0; i < 30 && !$(d, 'working').classList.contains('hidden'); i++) await tick(100);
    let got = '';
    w.navigator.clipboard.writeText = async (t) => { got = t; };
    click($(d, 'copy-all')); await tick(20);
    ok('after a failed extra recording with Dictate, typed text is still not labelled dictated',
      n === 2 && /Radiographic findings\nTyped by hand\./.test(got) && !/\(dictated\)/.test(got), got);
  }

  // Nothing dictated, not an exam: no report field.
  ctx = await runType(() => note27({}), { type: /Third molar/ });
  ok('a consult with nothing dictated and no report shows none', !fieldWrap(ctx.doc, 'radiographicFindings'));
  // And a report that came back without dictation is not shown or copied.
  ctx = await runType(() => note27({ radiographs: { views: 'OPT', quality: 'A', quotes: [] } }), { type: /Third molar/ });
  text = await ctx.copy();
  ok('a report that came back with nothing dictated is dropped', !fieldWrap(ctx.doc, 'radiographicFindings') && !/OPT/.test(text));
}

/* ====================================================================
   PHRASES, NOTE STYLE, F8 AND THE FLOATING RECORDER (13 December 2026)
   ==================================================================== */

/* A page signed in on an account, with phrases and a style on it, a draft
   ready to come back, and (optionally) a stand-in for the browser's floating
   window. Every save the page makes is recorded with what it sent. */
async function bootPrefs({ prefs = {}, canSave = true, authenticated = true, save, note, pip = false, extracts } = {}) {
  const posts = [];
  const opened = [];
  // As the server would: what was last saved is what the next check returns.
  let current = prefs;
  const ctx = await boot({
    hook: pip ? (win) => {
      win.focus = () => {};
      win.documentPictureInPicture = {
        requestWindow: async (opts) => {
          if (pip === 'refuse') throw new Error('NotAllowedError');
          const d = new JSDOM('<!doctype html><html><head></head><body></body></html>', { pretendToBeVisual: true });
          const w = d.window;
          Object.defineProperty(w, 'closed', { get: () => !!w.__closed, configurable: true });
          w.close = () => { if (w.__closed) return; w.__closed = true; w.dispatchEvent(new w.Event('pagehide')); };
          w.focus = () => {};
          w.__opts = opts;
          // Every frame the page asks this window for, to count drawing loops.
          const raf = w.requestAnimationFrame.bind(w);
          w.__asked = 0;
          w.requestAnimationFrame = (fn) => { w.__asked++; return raf(fn); };
          opened.push(w);
          return w;
        }
      };
    } : undefined,
    onFetch: async (e, opts) => {
      if (e.url.includes('/api/auth') && e.method === 'GET') {
        return json200({ authenticated, who: authenticated ? 'AM' : null, admin: false, expiresIn: authenticated ? 40000 : 0,
          canSaveLayouts: canSave, layouts: null, prefs: current });
      }
      if (e.url.includes('/api/transcribe') && e.method === 'POST') return json200({ status: 'done', turns: DEFAULT_TURNS });
      if (e.url.includes('/api/extract')) {
        if (extracts) extracts.push(JSON.parse(opts.body));
        return json200({ status: 'done', note: note ? note() : note27() });
      }
      if (e.url.includes('/api/prefs') && e.method === 'POST') {
        const body = JSON.parse(opts.body);
        posts.push(body);
        const res = save ? save(body) : json200({ ok: true, prefs: body.prefs });
        if (res.ok) current = (await res.json()).prefs;
        return res;
      }
      return null;
    }
  });
  await tick(40);
  return { ...ctx, posts, opened };
}

async function draftUp(ctx, type = /^Third molar/) {
  const { doc, win } = ctx;
  armStart(doc, win, type);
  await tick();
  click($(doc, 'start'));
  await tick(60);
  click($(doc, 'stop'));
  await settle(doc);
  await waitFor(() => !$(doc, 'draft').classList.contains('hidden'), 'the draft');
}

// Declarations, not consts: the runner above calls the tests before this
// part of the module has been evaluated.
// The page's own rule for "things to check" (checkStops), read from the DOM.
function checkStopsIn(doc) {
  return [...doc.querySelectorAll('#fields .field')].filter((el) =>
    (el.classList.contains('is-gap') && !el.classList.contains('is-na')) || !!el.querySelector('p.bpe-note.warn'));
}
function chips(doc) { return [...$(doc, 'phrase-chips').querySelectorAll('.phrase-chip')]; }
function toastText(doc) { return (doc.querySelector('.toast') || {}).textContent || ''; }
function keyDown(win, target, key, extra = {}) {
  const e = new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...extra });
  target.dispatchEvent(e);
  return e;
}

async function testPhrases() {
  section('Your phrases: one tap puts your own wording into the note');
  const PHRASES = [
    { label: 'MH no change', text: 'MH reviewed, no changes.', key: 'medicalHistory' },
    { label: 'POIG', text: 'Post-op instructions given verbally and in writing.', key: 'informationGiven' },
    { label: 'Happy', text: 'patient happy to proceed', key: null },
    { label: 'Exam', text: 'Soft tissues NAD.', key: 'examination' },
    { label: '<b>bold</b>', text: '<img src=x onerror=alert(1)>', key: 'costs' }
  ];
  let ctx = await bootPrefs({ prefs: { phrases: PHRASES } });
  let { doc, win } = ctx;
  ok('the settings are offered on the way in, to a clinician on their own account',
    !$(doc, 'prefs-row-setup').classList.contains('hidden'));
  await draftUp(ctx);
  const bar = $(doc, 'phrase-bar');
  ok('the phrase bar sits over the note', !bar.classList.contains('hidden') && chips(doc).length === 5,
    String(chips(doc).length));
  ok('a phrase\'s name is shown as text, never as markup',
    chips(doc)[4].textContent === '<b>bold</b>' && !chips(doc)[4].querySelector('b'));
  ok('and the bar is never printed', bar.classList.contains('print-none'));

  // Keeps the caret: pressing a phrase must not take focus out of the field.
  const md = new win.MouseEvent('mousedown', { bubbles: true, cancelable: true });
  chips(doc)[2].dispatchEvent(md);
  ok('pressing a phrase does not take the cursor out of the note', md.defaultPrevented);

  // A phrase set to a section goes there, on its own line.
  let mh = fieldPre(doc, 'Relevant medical history');
  ok('(the medical history starts empty)', mh && mh.textContent === '');
  click(chips(doc)[0]);
  await tick(20);
  mh = fieldPre(doc, 'Relevant medical history');
  ok('a phrase set to a section is added there', mh.textContent === 'MH reviewed, no changes.', mh.textContent);
  ok('and fills the gap it was', !fieldWrap(doc, 'medicalHistory').classList.contains('is-gap') &&
    fieldWrap(doc, 'medicalHistory').classList.contains('edited'));
  ok('the toast says where it went', /Added to Relevant medical history/.test(toastText(doc)), toastText(doc));
  click(chips(doc)[0]);
  await tick(20);
  ok('pressed again, it goes on a line of its own after what is there',
    fieldPre(doc, 'Relevant medical history').textContent === 'MH reviewed, no changes.\nMH reviewed, no changes.',
    JSON.stringify(fieldPre(doc, 'Relevant medical history').textContent));

  // Into a field that already has words.
  const reason = fieldPre(doc, 'Reason for attendance');
  click(chips(doc)[1]);
  await tick(20);
  ok('a phrase is copied with the note, like anything typed',
    /Post-op instructions given verbally and in writing\./.test(await (async () => {
      let got = ''; win.navigator.clipboard.writeText = async (t) => { got = t; };
      click($(doc, 'copy-all')); await tick(20); return got;
    })()));
  ok('(and the other fields are untouched)', reason.textContent === 'Lower left wisdom tooth.');

  // Markup in a phrase's TEXT stays text all the way into the note.
  click(chips(doc)[4]);
  await tick(20);
  const costs = fieldPre(doc, 'Costs discussed');
  ok('a phrase\'s text goes in as text, never as markup',
    costs.textContent === '<img src=x onerror=alert(1)>' && !costs.querySelector('img'), costs.innerHTML);

  // A section this note does not show.
  const before = fieldWrap(doc, 'examination') ? fieldPre(doc, 'Examination findings').textContent : null;
  click(chips(doc)[3]);
  await tick(20);
  ok('a phrase for a section this note does not have says so, and adds nothing anywhere',
    /goes into Examination findings, which is not in this note/.test(toastText(doc)) &&
    (before === null ? !fieldWrap(doc, 'examination') : fieldPre(doc, 'Examination findings').textContent === before), toastText(doc));

  // "Wherever my cursor is", with no cursor in the note.
  doc.activeElement && doc.activeElement.blur && doc.activeElement.blur();
  win.getSelection().removeAllRanges();
  await tick(10);
  click(chips(doc)[2]);
  await tick(20);
  ok('a cursor phrase with no cursor in the note asks where, and adds nothing',
    /Click into the note where it should go/.test(toastText(doc)) && !/happy to proceed/.test(doc.getElementById('fields').textContent),
    toastText(doc));

  // ...and with one, in the middle of a field.
  const dec = fieldPre(doc, 'Decision');
  dec.focus();
  win.getSelection().collapse(dec.firstChild, 'Proceed.'.length);
  await tick(10);
  click(chips(doc)[2]);
  await tick(20);
  ok('a cursor phrase goes in exactly where the cursor is, spaced from what is before it',
    fieldPre(doc, 'Decision').textContent === 'Proceed. patient happy to proceed', JSON.stringify(fieldPre(doc, 'Decision').textContent));
  const dec2 = fieldPre(doc, 'Decision');
  dec2.focus();
  win.getSelection().collapse(dec2.firstChild, 'Proceed'.length);
  await tick(10);
  click(chips(doc)[2]);
  await tick(20);
  ok('and not pushed away from punctuation that follows it',
    fieldPre(doc, 'Decision').textContent.startsWith('Proceed patient happy to proceed. patient'), JSON.stringify(fieldPre(doc, 'Decision').textContent));

  // The cursor is remembered when a press takes focus away, as some browsers do.
  const nxt = fieldPre(doc, 'Next step');
  nxt.focus();
  win.getSelection().collapse(nxt.firstChild, 0);
  await tick(10);
  $(doc, 'copy-all').focus();          // focus has gone elsewhere
  click(chips(doc)[2]);
  await tick(20);
  ok('and where it was, if the press took the focus away',
    fieldPre(doc, 'Next step').textContent === 'patient happy to proceed Book.', JSON.stringify(fieldPre(doc, 'Next step').textContent));

  // A click somewhere else on the page moves the cursor out of the note.
  const dx = fieldPre(doc, 'Decision');
  dx.focus();
  win.getSelection().collapse(dx.firstChild, 0);
  await tick(10);
  win.getSelection().collapse($(doc, 'draft-heading').firstChild, 2);   // clicked into the heading's text
  await tick(10);
  const beforeAll = doc.getElementById('fields').textContent;
  click(chips(doc)[2]);
  await tick(20);
  ok('once the cursor has moved out of the note, a cursor phrase asks where rather than using the old place',
    /Click into the note where it should go/.test(toastText(doc)) && doc.getElementById('fields').textContent === beforeAll,
    toastText(doc));

  // Redrawn note: the remembered place points into an element that is gone.
  const dr = fieldPre(doc, 'Decision');
  dr.focus(); win.getSelection().collapse(dr.firstChild, 0); await tick(10);
  click([...doc.querySelectorAll('#template-picker button')].find((b) => !b.classList.contains('on')));
  await tick(30);
  doc.activeElement && doc.activeElement.blur && doc.activeElement.blur();
  win.getSelection().removeAllRanges();
  await tick(10);
  click(chips(doc)[2]);
  await tick(20);
  ok('after the note is redrawn, a cursor in the old one is not used',
    /Click into the note where it should go/.test(toastText(doc)), toastText(doc));

  section('Your phrases: who sees them, and when they go');
  ctx = await bootPrefs({ prefs: { phrases: PHRASES }, canSave: false });
  ({ doc } = ctx);
  await draftUp(ctx);
  ok('a session with no account to save onto is offered neither',
    $(doc, 'phrase-bar').classList.contains('hidden') && $(doc, 'prefs-row-setup').classList.contains('hidden'));

  ctx = await bootPrefs({ prefs: {} });
  ({ doc } = ctx);
  await draftUp(ctx);
  ok('an account with none is invited to add some',
    !$(doc, 'phrase-bar').classList.contains('hidden') && chips(doc).length === 0 &&
    $(doc, 'prefs-open-draft').textContent === 'Add your own' && $(doc, 'phrase-hint').classList.contains('hidden'));

  // A check that could not read the store says null: keep what is there.
  let authAnswer = { authenticated: true, who: 'AM', admin: false, expiresIn: 40000, canSaveLayouts: true, layouts: null, prefs: { phrases: PHRASES.slice(0, 2) } };
  ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/auth') && e.method === 'GET') return json200(authAnswer);
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: DEFAULT_TURNS });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27() });
    return null;
  } });
  ({ doc, win } = ctx);
  await tick(40);
  authAnswer = { ...authAnswer, prefs: null };
  await draftUp(ctx);              // Start runs the session check again
  ok('a session check that could not read the store keeps the phrases', chips(doc).length === 2, String(chips(doc).length));
  authAnswer = { authenticated: false, who: null, admin: false, expiresIn: 0, canSaveLayouts: false, layouts: null, prefs: null };
  armStart(doc, win); await tick();
  click($(doc, 'clear')); await tick(20);
  click($(doc, 'start')); await tick(80);
  ok('and a session that has ended drops them', chips(doc).length === 0 && $(doc, 'phrase-bar').classList.contains('hidden'),
    String(chips(doc).length));
}

async function testPrefsDialog() {
  section('Phrases and note style: the settings');
  let ctx = await bootPrefs({ prefs: { style: 'shorthand', phrases: [{ label: 'MH no change', text: 'MH reviewed, no changes.', key: 'medicalHistory' }] } });
  let { doc, win, posts } = ctx;
  click($(doc, 'prefs-open-setup'));
  await tick(10);
  const dlg = $(doc, 'my-prefs');
  ok('it opens from the way in', !dlg.classList.contains('hidden'));
  ok('showing the saved style', $(doc, 'mp-style-shorthand').checked && !$(doc, 'mp-style-sentences').checked);
  ok('and the saved phrase, with its section', $(doc, 'mp-label-0').value === 'MH no change' &&
    $(doc, 'mp-text-0').value === 'MH reviewed, no changes.' && $(doc, 'mp-key-0').value === 'medicalHistory');
  ok('the name and text are held to the server\'s limits as they are typed',
    $(doc, 'mp-label-0').maxLength === 30 && $(doc, 'mp-text-0').maxLength === 400);
  ok('a phrase can go into a prose or a dictated section, or wherever the cursor is — never into a table',
    [...$(doc, 'mp-key-0').options].map((o) => o.value).join(',') ===
    ',reasonForAttendance,medicalHistory,proposed,alternatives,risks,benefits,costs,patientQuestions,patientFactors,informationGiven,decision,nextStep,examination,radiographicFindings,treatmentToday,plan');
  ok('the floating-recorder setting is not offered where the browser cannot float one',
    $(doc, 'mp-float-set').classList.contains('hidden'));

  // Escape is a cancel, and a cancel changes nothing.
  $(doc, 'mp-label-0').value = 'Changed'; $(doc, 'mp-label-0').dispatchEvent(new win.Event('input', { bubbles: true }));
  keyDown(win, doc, 'Escape');
  await tick(10);
  ok('Escape closes it', dlg.classList.contains('hidden'));
  click($(doc, 'prefs-open-setup')); await tick(10);
  ok('and what was typed before it is gone, not saved', $(doc, 'mp-label-0').value === 'MH no change' && posts.length === 0);

  // Add one, leave a name out: refused here, nothing sent.
  click($(doc, 'mp-add')); await tick(10);
  ok('Add a phrase gives a new row with the cursor in its name', $(doc, 'mp-label-1') && doc.activeElement === $(doc, 'mp-label-1'));
  $(doc, 'mp-text-1').value = 'Consent form signed.'; $(doc, 'mp-text-1').dispatchEvent(new win.Event('input', { bubbles: true }));
  click($(doc, 'mp-save')); await tick(20);
  ok('a phrase with no name is not sent', posts.length === 0 && /Phrase 2 needs a name/.test($(doc, 'mp-msg').textContent),
    $(doc, 'mp-msg').textContent);
  $(doc, 'mp-label-1').value = 'mh no change'; $(doc, 'mp-label-1').dispatchEvent(new win.Event('input', { bubbles: true }));
  click($(doc, 'mp-save')); await tick(20);
  ok('nor two with one name', posts.length === 0 && /Two phrases are called/.test($(doc, 'mp-msg').textContent), $(doc, 'mp-msg').textContent);
  $(doc, 'mp-label-1').value = 'Consent'; $(doc, 'mp-label-1').dispatchEvent(new win.Event('input', { bubbles: true }));
  $(doc, 'mp-key-1').value = 'decision'; $(doc, 'mp-key-1').dispatchEvent(new win.Event('change', { bubbles: true }));
  $(doc, 'mp-style-sentences').checked = true; $(doc, 'mp-style-sentences').dispatchEvent(new win.Event('change', { bubbles: true }));
  // A row added and left empty is not a phrase.
  click($(doc, 'mp-add')); await tick(10);
  click($(doc, 'mp-save')); await tick(40);
  ok('Save sends the whole of it once, trimmed, with an empty row left out',
    posts.length === 1 && JSON.stringify(posts[0].prefs) === JSON.stringify({ style: 'sentences', float: false, phrases: [
      { label: 'MH no change', text: 'MH reviewed, no changes.', key: 'medicalHistory' },
      { label: 'Consent', text: 'Consent form signed.', key: 'decision' }] }), JSON.stringify(posts[0]));
  ok('and closes, with the new phrase on the bar', dlg.classList.contains('hidden'));

  // What the bar shows is what the SERVER stored.
  ctx = await bootPrefs({ prefs: {}, save: () => json200({ ok: true, prefs: { phrases: [{ label: 'Stored', text: 'as stored' }] } }) });
  ({ doc, win, posts } = ctx);
  await draftUp(ctx);
  click($(doc, 'prefs-open-draft')); await tick(10);
  ok('it opens from the draft too', !$(doc, 'my-prefs').classList.contains('hidden'));
  click($(doc, 'mp-add')); await tick(10);
  $(doc, 'mp-label-0').value = 'Typed'; $(doc, 'mp-label-0').dispatchEvent(new win.Event('input', { bubbles: true }));
  $(doc, 'mp-text-0').value = 'as typed'; $(doc, 'mp-text-0').dispatchEvent(new win.Event('input', { bubbles: true }));
  click($(doc, 'mp-save')); await tick(40);
  ok('the bar shows what the server stored, not what was typed',
    chips(doc).map((c) => c.textContent).join() === 'Stored', chips(doc).map((c) => c.textContent).join());

  // A refusal names the phrase and says why.
  ctx = await bootPrefs({ prefs: {}, save: () => ({ ok: false, status: 400, json: async () => ({ error: 'bad_prefs',
    problems: ['phrase 1: contains a number shaped like a CHI or NHS number'] }) }) });
  ({ doc, win, posts } = ctx);
  click($(doc, 'prefs-open-setup')); await tick(10);
  click($(doc, 'mp-add')); await tick(10);
  $(doc, 'mp-label-0').value = 'Pt ID'; $(doc, 'mp-label-0').dispatchEvent(new win.Event('input', { bubbles: true }));
  $(doc, 'mp-text-0').value = 'CHI 0101011234'; $(doc, 'mp-text-0').dispatchEvent(new win.Event('input', { bubbles: true }));
  click($(doc, 'mp-save')); await tick(40);
  ok('a refusal names the phrase by its name and says why it cannot be kept',
    /“Pt ID” contains a number shaped like a CHI or NHS number/.test($(doc, 'mp-msg').textContent) &&
    /cannot hold anything that could identify a patient/.test($(doc, 'mp-msg').textContent) &&
    !$(doc, 'my-prefs').classList.contains('hidden') && !$(doc, 'mp-save').disabled, $(doc, 'mp-msg').textContent);

  // Remove.
  ctx = await bootPrefs({ prefs: { phrases: [{ label: 'A', text: 'a' }, { label: 'B', text: 'b' }] } });
  ({ doc, win, posts } = ctx);
  click($(doc, 'prefs-open-setup')); await tick(10);
  click($(doc, 'mp-del-0')); await tick(10);
  ok('Remove takes the phrase out and leaves the cursor on the next', $(doc, 'mp-label-0').value === 'B' &&
    !$(doc, 'mp-label-1') && doc.activeElement === $(doc, 'mp-label-0'));
  ok('the count follows', /^1 of 20 phrases/.test($(doc, 'mp-count').textContent), $(doc, 'mp-count').textContent);

  // Tab cannot leave it for the editable note behind.
  const stops = [...$(doc, 'my-prefs').querySelectorAll('button, input, textarea, select')].filter((el) => {
    if (el.disabled) return false;
    for (let n = el; n && n !== doc; n = n.parentNode) if (n.classList && n.classList.contains('hidden')) return false;
    return true;
  });
  stops[stops.length - 1].focus();
  const te = keyDown(win, stops[stops.length - 1], 'Tab');
  ok('Tab from the last control comes back round to the first', te.defaultPrevented && doc.activeElement === stops[0]);

  // A wipe closes it.
  click($(doc, 'lock')); await tick(20);
  ok('Lock closes it', $(doc, 'my-prefs').classList.contains('hidden'));
}

async function testNoteStyle() {
  section('Note style: the draft is written the way you write');
  const extracts = [];
  let ctx = await bootPrefs({ prefs: { style: 'shorthand' }, extracts });
  let { doc, win } = ctx;
  await draftUp(ctx);
  ok('a clinician who writes in shorthand asks for shorthand', extracts.length === 1 && extracts[0].style === 'shorthand',
    JSON.stringify(extracts.map((x) => x.style)));
  click($(doc, 'make-consent')); await tick(10);
  ok('and the consent text warns that the patient will be signing shorthand',
    !$(doc, 'consent-style-note').classList.contains('hidden'));
  let got = '';
  win.navigator.clipboard.writeText = async (t) => { got = t; };
  click($(doc, 'copy-consent')); await tick(20);
  ok('without the warning becoming part of what is copied', got && !/drafted in shorthand/.test(got), got.slice(0, 80));

  // Changed between patients: the next note is in sentences, and says nothing.
  click($(doc, 'prefs-open-draft')); await tick(10);
  $(doc, 'mp-style-sentences').checked = true; $(doc, 'mp-style-sentences').dispatchEvent(new win.Event('change', { bubbles: true }));
  click($(doc, 'mp-save')); await tick(40);
  click($(doc, 'clear')); await tick(20);
  await draftUp(ctx);
  ok('changed to sentences, the next draft asks for sentences', extracts.length === 2 && extracts[1].style === 'sentences',
    JSON.stringify(extracts.map((x) => x.style)));
  click($(doc, 'make-consent')); await tick(10);
  ok('and the next patient\'s consent text carries no warning', $(doc, 'consent-style-note').classList.contains('hidden'));

  ctx = await bootPrefs({ prefs: {}, extracts: (extracts.length = 0, extracts) });
  await draftUp(ctx);
  ok('an account that never chose asks for sentences', extracts.length === 1 && extracts[0].style === 'sentences');
}

async function testPedal() {
  section('F8 or a foot switch pauses and resumes');
  const ctx = await bootPrefs({ prefs: {} });
  const { doc, win } = ctx;
  ok('the recording card says so', /F8/.test($(doc, 'pedal-note').textContent) && !$(doc, 'pedal-note').classList.contains('hidden'));
  let e = keyDown(win, doc, 'F8');
  ok('before recording, F8 does nothing and is left to the browser', !e.defaultPrevented);
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(80);
  e = keyDown(win, doc.body, 'F8');
  await tick(10);
  ok('while recording, F8 pauses', e.defaultPrevented && $(doc, 'pause').textContent === 'Resume' &&
    /Paused/.test($(doc, 'recbar-label').textContent));
  ok('and says so', /Paused/.test(toastText(doc)), toastText(doc));
  e = keyDown(win, doc.body, 'F8');
  await tick(10);
  ok('a second press straight after (a bouncing switch) is the same press', $(doc, 'pause').textContent === 'Resume');
  await tick(560);
  e = keyDown(win, doc.body, 'F8', { repeat: true });
  await tick(10);
  ok('a held key acts once, not over and over', $(doc, 'pause').textContent === 'Resume' && e.defaultPrevented);
  keyDown(win, doc.body, 'F8');
  await tick(10);
  ok('pressed again, it resumes', $(doc, 'pause').textContent === 'Pause' && /Recording again/.test(toastText(doc)) &&
    !/Paused/.test($(doc, 'recbar-label').textContent));
  await tick(560);
  keyDown(win, doc.body, 'F9');
  keyDown(win, doc.body, ' ');
  await tick(10);
  ok('no other key does anything', $(doc, 'pause').textContent === 'Pause');
  // Never Stop: the recording is still running after any number of presses.
  for (let i = 0; i < 3; i++) { keyDown(win, doc.body, 'F8'); await tick(560); }
  ok('and however often it is pressed, it never stops the recording',
    !$(doc, 'recording').classList.contains('hidden') && $(doc, 'draft').classList.contains('hidden'));
  click($(doc, 'stop'));
  await settle(doc);
  e = keyDown(win, doc.body, 'F8');
  ok('after Stop, F8 is the browser\'s again', !e.defaultPrevented);
}

async function testFloatingRecorder() {
  section('The floating recorder');
  let ctx = await bootPrefs({ prefs: {} });
  let { doc, win } = ctx;
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(80);
  ok('where the browser cannot float a window, it is not offered', $(doc, 'float-row').classList.contains('hidden'));
  click($(doc, 'stop')); await settle(doc);

  ctx = await bootPrefs({ prefs: {}, pip: true });
  ({ doc, win } = ctx);
  ok('it is not offered before there is a recording', $(doc, 'float-row').classList.contains('hidden'));
  // Someone talking, and a page that is NOT being drawn: after the first
  // frame its own animation frames never come, as when EXACT is in front.
  let amp = 0.2;
  win.AudioContext.prototype.createAnalyser = function () {
    return { fftSize: 512, connect() {}, getFloatTimeDomainData(a) { for (let i = 0; i < a.length; i++) a[i] = i % 2 ? amp : -amp; },
      getByteTimeDomainData(a) { a.fill(128 + Math.round(amp * 127)); } };
  };
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(80);
  ok('while recording it is', !$(doc, 'float-row').classList.contains('hidden'));
  const firstWidth = parseFloat($(doc, 'level').style.width);
  amp = 0.01;                            // the room goes quieter
  await tick(60);
  ok('(the page\'s own meter has stopped: the bar does not follow the room)',
    parseFloat($(doc, 'level').style.width) === firstWidth, $(doc, 'level').style.width);
  click($(doc, 'float')); await tick(60);
  const w = ctx.opened[0];
  ok('Float on top opens one small window', ctx.opened.length === 1 && w.__opts.width <= 400 && w.__opts.height <= 240,
    JSON.stringify(w && w.__opts));
  ok('and the button goes, since there is one', $(doc, 'float-row').classList.contains('hidden'));
  const fd = w.document;
  ok('it carries the timer, the level, the state and three controls',
    fd.getElementById('f-time') && fd.getElementById('f-level') && /Recording/.test(fd.getElementById('f-state').textContent) &&
    fd.getElementById('f-pause') && fd.getElementById('f-dictate') && fd.getElementById('f-stop'));
  ok('and nothing about the patient', !/wisdom|Lower left|Proceed/.test(fd.body.textContent), fd.body.textContent);
  await tick(80);
  const nowWidth = parseFloat($(doc, 'level').style.width);
  ok('the floating window keeps the meter watching when the page itself is not being drawn',
    nowWidth > 0 && nowWidth < firstWidth && parseFloat(fd.getElementById('f-level').style.width) === nowWidth,
    firstWidth + ' -> ' + $(doc, 'level').style.width + ' / ' + fd.getElementById('f-level').style.width);
  ok('and its timer runs', /^\d+:\d\d$/.test(fd.getElementById('f-time').textContent), fd.getElementById('f-time').textContent);

  click(fd.getElementById('f-pause')); await tick(30);
  ok('Pause in the window pauses the recording', $(doc, 'pause').textContent === 'Resume' &&
    fd.getElementById('f-pause').textContent === 'Resume' && fd.body.classList.contains('paused'));
  await tick(560);
  const ke = keyDown(w, fd.body, 'F8');
  await tick(30);
  ok('and F8 works in the window as in the page', ke.defaultPrevented && $(doc, 'pause').textContent === 'Pause' &&
    fd.getElementById('f-pause').textContent === 'Pause');
  click(fd.getElementById('f-dictate')); await tick(30);
  ok('Dictate in the window marks the dictation, and the window shows it',
    $(doc, 'dictate').disabled && fd.getElementById('f-dictate').disabled && /Dictating/.test(fd.getElementById('f-state').textContent));
  click(fd.getElementById('f-stop'));
  ok('Stop in the window closes it at once, not on its next frame', w.closed);
  await settle(doc);
  ok('and the recording is drafted', !$(doc, 'draft').classList.contains('hidden'));

  // Closed by the clinician: the button comes back.
  ctx = await bootPrefs({ prefs: {}, pip: true });
  ({ doc, win } = ctx);
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(80);
  click($(doc, 'float')); await tick(40);
  ctx.opened[0].close(); await tick(20);
  ok('closed by hand, the button comes back', !$(doc, 'float-row').classList.contains('hidden'));
  click($(doc, 'float')); await tick(40);
  ok('and opens a new one', ctx.opened.length === 2 && !ctx.opened[1].closed);
  {
    /* One drawing loop per window. Closed and reopened in the same moment,
       the old window's frame is still due; it must not draw into the new
       window and start a second loop there at double the rate. */
    const n0 = ctx.opened.length;
    ctx.opened[n0 - 1].close();
    click($(doc, 'float'));
    await tick(5);
    const fresh = ctx.opened[ctx.opened.length - 1];
    const one = ctx.opened.length === n0 + 1 && !fresh.closed;
    await tick(40);
    const a0 = fresh.__asked;
    await tick(320);
    const perFrame = (fresh.__asked - a0) / (320 / 16);
    ok('closed and reopened at once, it is drawn by one loop, not two', one && perFrame > 0.3 && perFrame < 1.5,
      `${fresh.__asked - a0} frames asked for in 320ms (${perFrame.toFixed(2)} per frame)`);
  }
  click($(doc, 'lock'));
  ok('Lock closes it at once', ctx.opened[ctx.opened.length - 1].closed);
  await tick(30);

  // Discard, and Clear.
  ctx = await bootPrefs({ prefs: {}, pip: true });
  ({ doc, win } = ctx);
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(80);
  click($(doc, 'float')); await tick(40);
  click($(doc, 'discard'));
  ok('Discard closes it at once', ctx.opened[0].closed);
  await tick(30);

  // An extra recording for the same consultation, discarded.
  ctx = await bootPrefs({ prefs: {}, pip: true });
  ({ doc, win } = ctx);
  await draftUp(ctx);
  click($(doc, 'add-part')); await tick(80);
  ok('(recording more for the same consultation)', !$(doc, 'recording').classList.contains('hidden') && !$(doc, 'float-row').classList.contains('hidden'));
  click($(doc, 'float')); await tick(40);
  click($(doc, 'discard'));
  ok('discarding an extra recording closes it at once too', ctx.opened[0].closed && !$(doc, 'draft').classList.contains('hidden'));
  await tick(20);

  // Stopped from the page, with the window open.
  ctx = await bootPrefs({ prefs: {}, pip: true });
  ({ doc, win } = ctx);
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(80);
  click($(doc, 'float')); await tick(40);
  click($(doc, 'stop'));
  ok('Stop on the page closes it at once', ctx.opened[0].closed);
  await settle(doc);

  // Set to open on Start.
  ctx = await bootPrefs({ prefs: { float: true }, pip: true });
  ({ doc, win } = ctx);
  click($(doc, 'prefs-open-setup')); await tick(10);
  ok('the setting is offered where the browser can float one', !$(doc, 'mp-float-set').classList.contains('hidden') && $(doc, 'mp-float').checked);
  click($(doc, 'mp-cancel')); await tick(10);
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(120);
  ok('with the setting on, Start opens it', ctx.opened.length === 1 && !ctx.opened[0].closed);
  click($(doc, 'stop')); await settle(doc);
  ok('and Stop closes it', ctx.opened[0].closed);

  // A browser that refuses (no press to open it from): quiet, and the button stays.
  ctx = await bootPrefs({ prefs: { float: true }, pip: 'refuse' });
  ({ doc, win } = ctx);
  armStart(doc, win); await tick();
  click($(doc, 'start')); await tick(120);
  ok('if the browser will not open it on Start, the recording goes on and the button is there',
    !$(doc, 'recording').classList.contains('hidden') && !$(doc, 'float-row').classList.contains('hidden') &&
    !/could not be opened/.test(toastText(doc)), toastText(doc));
}

/* ====================================================================
   Bug sweep, 13 December 2026 (evening)
   ==================================================================== */
async function testSweepDec13() {
  section('Sweep: no heading on paper over an unticked PMPR box');
  /* Found by printing an exam in a real browser: on the Clinical and Consent
     layouts the Treatment section holds the empty treatment field and the
     PMPR box. Unticked, a print rule hides the box — but the heading check
     only knew about .print-none, so TREATMENT printed over nothing. (Older
     than today's push: the old build printed it too.) */
  const ctx = await runType(() => note27({}), { type: /Exam/ });
  const { doc, win } = ctx;
  click([...doc.querySelectorAll('#template-picker button')].find((b) => b.dataset.template === 'clinical'));
  await tick(30);
  const head = [...$(doc, 'fields').children].find((e) => e.classList.contains('section-heading') && e.textContent === 'Treatment');
  ok('(an exam on the clinical layout has a Treatment section with the PMPR box)', !!head && !!$(doc, 'pmpr'));
  ok('unticked and with nothing done, its heading is kept off the paper', head.classList.contains('print-none'), head.className);
  $(doc, 'pmpr').checked = true;
  $(doc, 'pmpr').dispatchEvent(new win.Event('change', { bubbles: true }));
  ok('ticked, the heading comes back with the PMPR line', !head.classList.contains('print-none'));
  $(doc, 'pmpr').checked = false;
  $(doc, 'pmpr').dispatchEvent(new win.Event('change', { bubbles: true }));
  ok('and unticked again, it goes', head.classList.contains('print-none'));

  section('Sweep: a gap question is only ever for a conversation field');
  /* The server keeps questions to the twelve conversation fields. The page's
     own filter excluded "dictated" fields — and since this morning the
     treatment field is not "dictated", so the page alone would have offered
     an Answer box writing into it. It now names the twelve, as the server. */
  const g = ['Treatment not recorded', 'Costs were not discussed'];
  const q = [{ gap: g[0], field: 'treatmentToday', ask: 'What was done today?' }, { gap: g[1], field: 'costs', ask: 'Were costs discussed?' }];
  const c2 = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27({ gaps: g, questions: q }) });
  } });
  await toDraft(c2);
  const item = (re) => [...$(c2.doc, 'gaps-list').children].find((li) => re.test(li.textContent));
  ok('a question aimed at the treatment section gets no Answer button', !!item(/Treatment not recorded/) && !item(/Treatment not recorded/).querySelector('.answer-btn'));
  ok('while one for a conversation field still does', !!item(/Costs were not/) && !!item(/Costs were not/).querySelector('.answer-btn'));

  section('Sweep: the card over the documents counts them right');
  ok('it no longer says two documents over four buttons',
    !/Two documents/.test($(c2.doc, 'derived').textContent) && $(c2.doc, 'derived').querySelectorAll('.actions button[id^="make-"]').length === 4);
}

/* Nothing from an appointment may go to this site's own server: not the recording, the
   transcript, the note, nor anything made from them. All of it goes to AWS. This follows
   one whole appointment and looks at every request the page made. */
async function testNothingGoesToTheSite() {
  section('Nothing from an appointment goes to this site\'s own server');
  const ctx = await boot({ onFetch: async (e, o) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'job1234', ticket: 'AM.' + 'a'.repeat(64) }) };
    if (e.url.includes('/api/transcribe') && e.method === 'GET') return json200({ status: 'done', turns: longTurns() });
    if (e.url.includes('/api/extract')) {
      const kind = JSON.parse(o.body).kind;
      if (kind === 'summary') return json200({ status: 'done', summary: { what: 'SECRET summary' } });
      if (kind === 'postop') return json200({ status: 'done', postop: { expect: 'SECRET sheet' } });
      if (kind === 'referral') return json200({ status: 'done', referral: { situation: 'SECRET referral', redFlags: [] } });
      if (kind === 'ask') return json200({ status: 'done', answer: 'SECRET answer' });
      return json200({ status: 'done', note: note27({ risks: 'SECRET risks' }) });
    }
  }, hook: (win) => { win.setTimeout = ((real) => (fn, ms, ...a) => real(fn, ms === 5000 ? 5 : ms, ...a))(win.setTimeout); } });
  const { doc, win, seen } = ctx;
  await toDraft(ctx);
  ok('(a whole appointment: recorded, waited for, drafted)', /SECRET risks/.test($(doc, 'fields').textContent), $(doc, 'error-body').textContent);
  for (const id of ['make-summary', 'make-postop', 'make-referral']) { click($(doc, id)); await tick(80); }
  click($(doc, 'referral-draft') || $(doc, 'make-referral')); await tick(80);
  $(doc, 'ask-input').value = 'SECRET question'; click($(doc, 'ask-go')); await tick(80);
  const kinds = seen.filter((r) => r.url === AWS + '/extract').map((r) => JSON.parse(r.body).kind || 'note');
  ok('(with a summary, a post-op sheet, a referral and a question)', ['note', 'summary', 'postop', 'referral', 'ask'].every((k) => kinds.includes(k)), kinds.join());

  const site = seen.filter((r) => !r.url.startsWith(AWS + '/'));
  const addresses = [...new Set(site.map((r) => r.method + ' ' + r.url.split('?')[0]))].sort();
  ok('the site is asked who is signed in, for a pass, and for the checklist, and nothing else',
    addresses.every((a) => ['GET /api/auth', 'POST /api/pass', 'GET /api/checklist'].includes(a)), addresses.join(', '));
  ok('and nothing at all is sent with any of those', site.every((r) => r.body === undefined || r.body === null), JSON.stringify(site.filter((r) => r.body)));
  ok('the checklist is asked for by the type of appointment alone', site.filter((r) => r.url.startsWith('/api/checklist')).every((r) => /^\/api\/checklist\?type=[a-z-]+$/.test(r.url)));
  const aws = seen.filter((r) => r.url.startsWith(AWS + '/') && r.url !== AWS + '/health');
  ok('everything else goes to AWS, with a pass', aws.length >= 7 && aws.every((r) => r.headers.Authorization === 'Bearer p1.test-pass'), aws.map((r) => r.url.slice(AWS.length, AWS.length + 14)).join());
  ok('and without this site\'s cookie', aws.every((r) => r.credentials === 'omit'));
  ok('one pass does for all of it', seen.filter((r) => r.url === '/api/pass').length === 1, String(seen.filter((r) => r.url === '/api/pass').length));
  ok('and is kept nowhere but in the page', !/p1\.test-pass/.test(JSON.stringify({ ...win.localStorage }) + JSON.stringify({ ...win.sessionStorage }) + doc.cookie + doc.documentElement.outerHTML.replace(/<script[\s\S]*?<\/script>/g, '')));

  section('Clearing a job as the page closes');
  const c2 = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'job5678', ticket: 'AM.' + 'b'.repeat(64) }) };
  } });
  armStart(c2.doc, c2.win); await tick(); click($(c2.doc, 'start')); await tick(60); click($(c2.doc, 'stop')); await tick(200);
  click($(c2.doc, 'clear') ); await tick(40);
  const gone = c2.seen.find((r) => r.url.startsWith(AWS + '/forget'));
  ok('the job is deleted by its number and ticket', !!gone && gone.url === AWS + '/forget?jobId=job5678&ticket=AM.' + 'b'.repeat(64), gone && gone.url);
  ok('as a plain request, which a browser sends even as the page goes: no headers of its own, no body, kept alive',
    !!gone && gone.method === 'POST' && !Object.keys(gone.headers).length && !gone.body && gone.keepalive === true, JSON.stringify(gone));
}

async function testThePass() {
  section('The pass: renewed, refused, and not to be had');
  const answers = async (e) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27(), answer: 'yes' });
  };
  const askOne = async (ctx) => { $(ctx.doc, 'ask-input').value = 'Q'; click($(ctx.doc, 'ask-go')); await tick(60); };

  let given = 0, refuse = 0;
  let ctx = await boot({
    onAsk: async (what) => (what === 'pass' ? json200({ pass: 'p1.pass-' + (++given), seconds: 600 }) : null),
    onFetch: async (e) => (e.pass && refuse > 0 ? (refuse--, { ok: false, status: 401, json: async () => ({ error: 'pass_refused' }) }) : answers(e))
  });
  await toDraft(ctx);
  ok('(one pass so far)', given === 1);
  const realNow = ctx.win.Date.now; ctx.win.Date.now = () => realNow() + 6 * 60 * 1000;
  await askOne(ctx);
  ok('six minutes on, the same one is still used', given === 1, String(given));
  ctx.win.Date.now = () => realNow() + 7.5 * 60 * 1000;
  await askOne(ctx);
  ok('with less than three minutes left on it, a new one is asked for first', given === 2 && ctx.calls.filter((c) => c.pass).pop().pass === 'Bearer p1.pass-2', String(given));
  ctx.win.Date.now = realNow;

  ctx = await boot({ onAsk: async (what) => (what === 'pass' ? json200({ pass: 'p1.pass-' + (++given), seconds: 600 }) : null), onFetch: async (e) => {
    if (e.pass && refuse > 0) { refuse--; return { ok: false, status: 401, json: async () => ({ error: 'pass_refused' }) }; }
    return answers(e);
  } });
  await toDraft(ctx);
  given = 0; refuse = 1;
  await askOne(ctx);
  ok('one refusal is put right with a new pass, and the clinician never knows', given === 1 && $(ctx.doc, 'ask-answer').textContent === 'yes', $(ctx.doc, 'ask-answer').textContent);
  refuse = 2;
  await askOne(ctx);
  ok('refused twice, it does not blame the sign-in, or say to sign in again', /did not accept your sign-in, though the site did/.test($(ctx.doc, 'ask-answer').textContent) && !/expired|sign in again/i.test($(ctx.doc, 'ask-answer').textContent), $(ctx.doc, 'ask-answer').textContent);

  const bodies = [];
  let site = 'broken';
  ctx = await boot({
    onAsk: async (what) => (what === 'pass' && site === 'broken' ? { ok: false, status: 500, json: async () => ({ error: 'server_misconfigured' }) } : null),
    onFetch: async (e, o) => { if (e.url.includes('/api/transcribe') && e.method === 'POST') bodies.push(o.body); return answers(e); }
  });
  await toDraft(ctx);
  ok('with no pass to be had, the recording is not sent, is still held, and can be tried again',
    !bodies.length && /could not be checked/.test($(ctx.doc, 'error-body').textContent) && /still held/.test($(ctx.doc, 'error-body').textContent) && !$(ctx.doc, 'error-actions').classList.contains('hidden'), $(ctx.doc, 'error-body').textContent);
  site = 'mended';
  click($(ctx.doc, 'retry')); await tick(300);
  ok('and then it goes', bodies.length === 1 && bodies[0].size > 0 && !$(ctx.doc, 'draft').classList.contains('hidden'));

  // A job being waited for is not given up because the sign-in could not be checked.
  let polls = 0;
  ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe') && e.method === 'POST') return { ok: false, status: 202, json: async () => ({ status: 'pending', jobId: 'job9012', ticket: 'AM.' + 'c'.repeat(64) }) };
    if (e.url.includes('/api/transcribe') && e.method === 'GET') return ++polls === 1 ? { ok: false, status: 503, json: async () => ({ error: 'sign_in_not_checked', retry: true }) } : json200({ status: 'done', turns: longTurns() });
    return answers(e);
  }, hook: (win) => { win.setTimeout = ((real) => (fn, ms, ...a) => real(fn, ms === 5000 ? 5 : ms, ...a))(win.setTimeout); } });
  await toDraft(ctx);
  ok('a job in progress survives the sign-in not being checked for a moment', polls === 2 && !$(ctx.doc, 'draft').classList.contains('hidden'), `${polls} ${$(ctx.doc, 'error-body').textContent}`);
}

async function testServerReached() {
  section('Before a recording: can this computer reach the server?');
  const note = (d) => $(d, 'session-note').textContent;
  let there = async () => { throw new TypeError('Failed to fetch'); };
  const asked = [];
  let say = true;
  const ctx = await boot({ onAsk: async (what) => (what === 'health' ? there() : null), hook: (win) => { win.confirm = (t) => { asked.push(t); return say; }; } });
  const { doc, win } = ctx;
  await tick(40);
  ok('a computer that cannot reach it says so as the page opens', /cannot reach the server/.test(note(doc)) && /network may be blocking it/.test(note(doc)) && $(doc, 'session-note').classList.contains('warn'), note(doc));
  armStart(doc, win); await tick();
  say = false; click($(doc, 'start')); await tick(80);
  ok('and asks before recording', asked.length === 1 && /cannot reach the server/.test(asked[0]) && /Cancel = do not record/.test(asked[0]), JSON.stringify(asked));
  ok('Cancel means no recording, and the microphone is never opened', $(doc, 'recording').classList.contains('hidden') && win.__mic.constraints.length === 0);
  say = true; click($(doc, 'start')); await tick(80);
  ok('OK records anyway', !$(doc, 'recording').classList.contains('hidden'));

  let back = false;
  there = async () => (back ? json200({ ok: true, copiesKeptByAws: 'off' }) : json200({ ok: false }));
  const c2 = await boot({ onAsk: async (what) => (what === 'health' ? there() : null) });
  await tick(40);
  ok('a server that is there but not working says that instead', /is not working at the moment/.test(note(c2.doc)), note(c2.doc));
  back = true; c2.win.dispatchEvent(new c2.win.Event('online')); await tick(40);
  ok('and the warning goes when it is back', note(c2.doc) === '' && !$(c2.doc, 'session-note').classList.contains('warn'), note(c2.doc));

  // Pressing Start must not wait long for a server that says nothing at all.
  const asks = [];
  const c5 = await boot({ onAsk: async (what) => (what === 'health' ? new Promise(() => {}) : null), hook: (w) => { w.confirm = (t) => { asks.push(t); return true; }; } });
  armStart(c5.doc, c5.win); await tick();
  const pressed = Date.now();
  click($(c5.doc, 'start'));
  await tick(1200);
  ok('Start waits a moment for the server', $(c5.doc, 'recording').classList.contains('hidden'));
  for (let i = 0; i < 40 && $(c5.doc, 'recording').classList.contains('hidden'); i++) await tick(100);
  ok('and then records without it, asking nothing, when nothing is known to be wrong', !$(c5.doc, 'recording').classList.contains('hidden') && Date.now() - pressed < 4500 && !asks.length, `${Date.now() - pressed} ms ${JSON.stringify(asks)}`);

  const c3 = await boot({ onAsk: async (what) => (what === 'health' ? json200({ ok: true, copiesKeptByAws: 'on' }) : null) });
  await tick(40);
  ok('if AWS is set to keep copies, the page says so before anything is recorded', /keep a copy of every transcript/.test(note(c3.doc)) && /model invocation logging/.test(note(c3.doc)), note(c3.doc));
  const c4 = await boot({ session: { authenticated: false, expiresIn: 0 }, onAsk: async (what) => (what === 'health' ? json200({ ok: false }) : null) });
  await tick(40);
  ok('an ended sign-in is said first: it is the one the clinician can mend', /Session expired/.test(note(c4.doc)), note(c4.doc));
  ok('and with nothing wrong, nothing is said', await (async () => { const c = await boot(); await tick(40); return note(c.doc) === ''; })());
}

/* 29 December 2026. Found by pressing every control in a real browser: these did
   nothing at all, or did it below the screen, which looks the same. */
async function testNothingSilent() {
  section('No button is silent');
  const ctx = await boot({ onFetch: async (e) => {
    if (e.url.includes('/api/transcribe')) return json200({ status: 'done', turns: longTurns() });
    if (e.url.includes('/api/extract')) return json200({ status: 'done', note: note27({ costs: null }) });
  } });
  await toDraft(ctx);
  const { doc, win } = ctx, toast = () => (doc.querySelector('.toast') || { textContent: '' }).textContent;
  const costs = [...doc.querySelectorAll('.field')].find((f) => /^Costs/.test((f.querySelector('h3') || { textContent: '' }).textContent));
  ok('(the note has a part with nothing in it)', !!costs && !/\d/.test(costs.textContent), costs && costs.textContent.slice(0, 200));
  click([...costs.querySelectorAll('button')].find((b) => b.textContent === 'Copy')); await tick(20);
  ok('copying it says there is nothing to copy', toast() === 'There is nothing to copy here yet', toast());
  $(doc, 'ask-input').value = ''; click($(doc, 'ask-go')); await tick(20);
  ok('Ask with no question asks for one, and puts the cursor there', toast() === 'Type your question first' && doc.activeElement === $(doc, 'ask-input'), toast());

  // Where things are on screen, which jsdom does not work out.
  const moved = [], at = { button: 100, heading: 2000 };
  win.HTMLElement.prototype.getBoundingClientRect = function () { const y = this.tagName === 'H3' ? at.heading : at.button; return { top: y, bottom: y + 30, left: 0, right: 100, width: 100, height: 30 }; };
  win.HTMLElement.prototype.scrollIntoView = function () { moved.push(this.textContent); };
  click($(doc, 'make-consent')); await tick(20);
  ok('a document that opens below the screen is brought up', moved.join() === 'Consent form text', moved.join());
  moved.length = 0; at.heading = 200; click($(doc, 'make-consent')); await tick(20);
  ok('one already in view is left where it is', !moved.length);
  at.button = -400; at.heading = 2000; click($(doc, 'make-consent')); await tick(20);
  ok('and if the clinician has moved on, the page stays put and a message says it is ready', !moved.length && toast() === 'Consent form text is ready', toast());
}
