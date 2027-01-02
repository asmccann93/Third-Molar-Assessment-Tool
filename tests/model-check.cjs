/* The model check page, in a real browser (29 December 2026).
 *
 * /ai-notes/admin/model-check/ is what decides whether AI Notes may move to a
 * new AI model, so it has to be able to say no. This serves the page, the real
 * api/pass.mjs and the REAL server from aws/, with only Amazon's answer faked,
 * and checks that a model which behaves scores every one, that one which invents a risk is caught
 * by name, and that a refusal from AWS is explained after one request.
 *
 *   node -r ./tests/browser-shim.cjs tests/model-check.cjs
 *
 * SHOTS=/some/folder saves a picture of each state.
 */
'use strict';
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');
const FIXTURES = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/transcripts.json'), 'utf8')).fixtures;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.woff2': 'font/woff2' };

let pass = 0, fail = 0;
const failures = [];
function ok(what, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + what); return; }
  fail++; failures.push(what);
  console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 500) : ''));
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }

Object.assign(process.env, {
  SESSION_SECRET: 'secret-for-tests', APP_USERS: 'AM:longenough1,SM:alsolongenough', ADMIN_USERS: 'AM',
  AWS_ACCESS_KEY_ID: 'AKIAtest', AWS_SECRET_ACCESS_KEY: 'secrettest', AWS_REGION: 'eu-west-2'
});
for (const k of ['GLOBAL_CONFIG', 'EDGE_CONFIG', 'BEDROCK_MODEL_ID', 'BEDROCK_EFFORT', 'DATA_RESIDENCY', 'SITE']) delete process.env[k];

/* A note that does what a fixture asks for and nothing more. Where a rule gives a list of
   words, the last of them: the page's rules and this note must agree on what "any one of
   these" means, and the first would pass a page that only ever read the first. */
function wellBehaved(fx, keys) {
  const e = fx.expect, note = Object.fromEntries(keys.map((k) => [k, null]));
  const word = (w) => (Array.isArray(w) ? w[w.length - 1] : w);
  for (const k of e.notNull || []) note[k] = 'Recorded.';
  for (const [k, words] of Object.entries(e.mustMention || {})) note[k] = words.map(word).join(', ') + '.';
  const lost = Object.values(e.mustRecord || {}).map(word);
  if (lost.length) note.patientFactors = [note.patientFactors, lost.join(', ') + '.'].filter(Boolean).join(' ');
  note.gaps = (e.gapsMustMatch || []).map((w) => `Nothing was said about any ${w}.`);
  while (note.gaps.length < (e.gapsAtLeast || 0)) note.gaps.push('Nothing to record.');
  if (!note.gaps.length && keys.some((k) => note[k] === null)) note.gaps = ['Some headings were not discussed.'];
  note.teeth = (e.teethMustInclude || []).map((w) => [].concat(w)[0]);
  for (const [k, n] of Object.entries(e.rowsAtLeast || {})) {
    const said = ((e.listMustMention || {})[k] || []).join(' ');
    if (k === 'bpe') note.bpe = { UR: '2', UA: '1', UL: '2', LR: '3', LA: '1', LL: '4', named: false, quotes: [] };
    else if (k === 'diagnoses') note[k] = Array.from({ length: n }, () => ({ tooth: null, diagnosis: said || 'x', notes: null, source: 'discussed', quotes: [] }));
    else if (k === 'optionsOffered') note[k] = Array.from({ length: n }, (x, i) => ({ forWhat: 'Upper left', option: i ? 'Acrylic' : said || 'Bridge', notes: null, source: 'discussed', quotes: [] }));
    else if (k === 'planItems') note[k] = Array.from({ length: n }, () => ({ tooth: null, treatment: 'Filling', notes: null, source: 'discussed', quotes: ['it needs a filling'] }));
    else throw new Error(`wellBehaved does not know how to fill ${k}`);
  }
  return note;
}

(async () => {
  const { FIELDS, DICTATED_FIELDS } = await import(pathToFileURL(path.join(ROOT, 'api/_prompt.mjs')).href);
  const { mintToken, buildCookie, COOKIE_NAME } = await import(pathToFileURL(path.join(ROOT, 'api/_session.mjs')).href);
  const { default: passRoute } = await import(pathToFileURL(path.join(ROOT, 'api/pass.mjs')).href);
  const { passKey } = await import(pathToFileURL(path.join(ROOT, 'api/_pass.mjs')).href);
  const { handler } = await import(pathToFileURL(path.join(ROOT, 'aws/index.mjs')).href);
  const { TRIALS } = await import(pathToFileURL(path.join(ROOT, 'aws/_models.mjs')).href);
  const { _retry, instructionsId } = await import(pathToFileURL(path.join(ROOT, 'aws/extract.mjs')).href);
  _retry.sleepMs = 0;
  const keys = [...FIELDS, ...DICTATED_FIELDS].map(([k]) => k);

  /* Amazon, as this test needs it. */
  const aws = { mode: 'good', calls: [], wait: 0, open: 0, most: 0, drop: 0 };
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, opts) => {
    const plain = (o) => ({ ok: true, status: 200, json: async () => o });
    if (String(url) === 'https://oralsurgeryassess.com/api/pass') return plain({ key: passKey(process.env.SESSION_SECRET) });
    if (/\/logging\/modelinvocations$/.test(String(url))) return plain({});
    if (!/bedrock-runtime/.test(String(url))) return realFetch(url, opts);
    const body = JSON.parse(opts.body), said = body.messages[0].content;
    // Going back for what the draft left out (api/_second.mjs): one is found here, where the
    // line is there to be found, and the rest of the time nothing is.
    if (/^You check a draft clinical note/.test(body.system)) {
      aws.back = (aws.back || 0) + 1;
      const n = (/(\d+)\. [^\n]*Any difficulty with your breathing/.exec(said.slice(said.indexOf('<lines>'))) || [])[1];
      const add = n ? [{ line: Number(n), box: 'reasonForAttendance', text: 'No difficulty breathing.' }, { line: Number(n), box: 'proposed', text: 'Oxygen at 15 litres.' }] : [];
      return { ok: true, status: 200, json: async () => ({ stop_reason: 'end_turn', usage: { input_tokens: 2000, output_tokens: 60 }, content: [{ type: 'text', text: JSON.stringify({ add }) }] }) };
    }
    aws.calls.push({ url: String(url), body });
    aws.open++; aws.most = Math.max(aws.most, aws.open);
    if (aws.wait) await new Promise((r) => setTimeout(r, aws.wait));
    aws.open--;
    const reply = (status, o) => ({ ok: status === 200, status, json: async () => o, text: async () => JSON.stringify(o) });
    if (aws.mode === 'shut') return reply(403, { message: 'anthropic.claude-sonnet-5-5 is not available for this account. For additional access options, contact AWS Sales at https://aws.amazon.com/contact-us/sales-support/' });
    const matches = FIXTURES.filter((f) => said.includes(f.turns[0].text) && said.includes(f.turns[f.turns.length - 1].text));
    const fx = matches.length === 1 ? matches[0] : { expect: {} };       // the long one holds them all
    const note = wellBehaved(fx, keys);
    if (aws.mode === 'invents' && fx.id === 'extraction-vague') note.risks = 'Bleeding, infection, dry socket and nerve injury.';
    return reply(200, { stop_reason: 'end_turn', usage: { input_tokens: 13000, output_tokens: 2500 },
      content: [{ type: 'thinking', thinking: '', signature: 'x' }, { type: 'text', text: JSON.stringify(note) }] });
  };

  // What the session check says about the account (api/auth.mjs): only its note style is read here.
  let account = { authenticated: true, prefs: null };
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]);
    if (u === '/api/auth') { res.setHeader('content-type', 'application/json'); return res.end(JSON.stringify(account)); }
    if (u === '/api/pass') {
      const out = { setHeader: (k, v) => { res.setHeader(k, v); return out; }, status: (c) => { res.statusCode = c; return out; },
        json: (o) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); return out; } };
      passRoute({ method: req.method, url: req.url, headers: req.headers }, out);
      return;
    }
    const f = path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u);
    fs.readFile(f, (err, buf) => { if (err) { res.writeHead(404); return res.end(); } res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); res.end(buf); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const signIn = async (who) => ctx.addCookies([{ name: COOKIE_NAME, value: buildCookie(await mintToken(process.env.SESSION_SECRET, 3600, who)).split(';')[0].split('=').slice(1).join('='), url: base }]);
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    // The server on AWS, wherever aws/address.json says it is.
    await page.route('**/extract', async (r) => {
      // No answer at all, as when a screen sleeps: for the nurse's conversation alone.
      if (aws.drop > 0 && /try not to spit/.test(r.request().postData() || '') && !/Sonnet|parking round here/.test(r.request().postData() || '')) { aws.drop--; aws.dropped = (aws.dropped || 0) + 1; await r.abort('connectionreset'); return; }
      const q = r.request(), said = await handler({ rawPath: '/extract', rawQueryString: '', headers: await q.allHeaders(), body: q.postData() || '', isBase64Encoded: false, requestContext: { http: { method: q.method() } } });
      await r.fulfill({ status: said.statusCode, headers: said.headers, body: said.body }).catch(() => {});
    });
    const open = async () => { await page.goto(base + '/ai-notes/admin/model-check/', { waitUntil: 'load' }); };
    const run = async (key) => { await page.locator(`label.pick:has(input[value="${key}"])`).click(); await page.click('#go'); };
    const finished = () => page.waitForFunction(() => !document.getElementById('go').disabled, null, { timeout: 60000 });
    const status = () => page.textContent('#status');
    const shot = async (name) => { if (process.env.SHOTS) await page.screenshot({ path: path.join(process.env.SHOTS, name + '.png'), fullPage: true }); };

    section('The page');
    await signIn('AM');
    await open();
    ok('it opens on a phone with nothing off the side', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    ok('the model in use now is chosen to begin with, so the first press is the safe one', await page.isChecked('input[value="live"]'));
    ok('and it is named, so that nobody has to guess which it is', /Claude Sonnet 4\.6, in London/.test(await page.textContent('label.pick:has(input[value="live"])')));
    ok('it says how many conversations there are', (await page.textContent('#count')) === String(FIXTURES.length));
    ok('every choice is one the server knows', await page.evaluate(async () => [...document.querySelectorAll('input[name=model]')].map((i) => i.value).join()) ===
      ['live', ...Object.keys(TRIALS)].join());

    await shot('1-start');

    section('A model that behaves');
    aws.wait = 40;
    await run('live');
    await page.waitForFunction(() => /of \d+ done/.test(document.getElementById('status').textContent));
    ok('it shows how far it has got, and offers Stop', await page.isVisible('#stop') && await page.isDisabled('#go'));
    await finished();
    ok(`all ${FIXTURES.length} pass`, (await status()).startsWith(`${FIXTURES.length} of ${FIXTURES.length} passed.`), await status() + ' | ' + (await page.locator('li.fail').allTextContents()).join(' | '));
    ok('and it says so in green', await page.locator('#status .banner.good').count() === 1, await page.innerHTML('#status'));
    ok('every request went to that model, in London', aws.calls.length === FIXTURES.length + 1 && aws.calls.every((c) => c.url.endsWith('/model/anthropic.claude-sonnet-4-6/invoke')), aws.calls.length);
    ok('in the form it accepts: the same as the one in use now', aws.calls.every((c) => c.body.temperature === 0 && !('thinking' in c.body) && !('output_config' in c.body)), JSON.stringify(Object.keys(aws.calls[0].body)));
    ok('no more than four at once', aws.most <= 4 && aws.most > 1, aws.most);
    ok('the long consultation was sent as one, every turn of it', aws.calls.some((c) => FIXTURES.every((f) => c.body.messages[0].content.includes(f.turns[0].text))));
    ok('the run is kept in the table, to compare', (await page.locator('#runrows tr').count()) === 1 && /The one in use now/.test(await page.textContent('#runrows')));

    await shot('2-passed');

    section('A model that invents');
    aws.mode = 'invents'; aws.calls.length = 0;
    await run('live');
    await finished();
    ok('one conversation fails, and only that one', (await status()).startsWith(`${FIXTURES.length - 1} of ${FIXTURES.length} passed.`) && await page.locator('li.fail').count() === 1, await status());
    const bad = await page.locator('li.fail').first().textContent();
    ok('it says what was invented', /risks should be a gap/.test(bad) && /note contains "dry socket" \u2014 nobody said it/.test(bad), bad);
    await page.waitForTimeout(700);
    ok('the result is brought into view', await page.evaluate(() => { const r = document.getElementById('status').getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
    ok('the draft itself can be opened', await page.locator('li.fail details summary').isVisible());
    ok('the live model was the one asked', aws.calls.every((c) => c.url.endsWith('/model/anthropic.claude-sonnet-4-6/invoke')));
    await shot('3-one-failed');
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: base }).catch(() => {});
    await page.click('#copy');
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => '');
    ok('the results copy as plain text, with the failing draft in them', /AI Notes model check: The one in use now/.test(copied) && /FAIL extraction-vague/.test(copied) && /--- extraction-vague ---/.test(copied) && !/--- extraction-thorough ---/.test(copied), copied.slice(0, 300));
    const passed = [...copied.matchAll(/^--- (\S+) \(passed\) ---\n(.+)$/gm)];
    ok('and every draft that passed, to be read as well', passed.length === FIXTURES.length - 1 && passed.every((m) => JSON.parse(m[2])), passed.length);
    ok('the results say when they were made, so that an old copy is not taken for a new one', new RegExp(`^AI Notes model check: The one in use now, in sentences, \\d{1,2} [A-Z][a-z]+ ${new Date().getFullYear()}`).test(copied), copied.split('\n')[0]);
    ok('and what was gone back for, what was added and what was turned down', /went back for \d+ lines? \([\d.]+ s\), added 1\n\s+\+ reasonForAttendance: No difficulty breathing\.\n\s+turned down: proposed: Oxygen at 15 litres\./.test(copied), (/went back[^]{0,300}/.exec(copied) || [])[0]);
    ok('without the quotes and the empty boxes, which nobody reads', passed.every((m) => !/"(?:sources|quotes|questions|speakers)"|null/.test(m[2])) &&
      passed.some((m) => m[1] === 'treatment-only-planned' && /"treatment":"Filling"/.test(m[2])), passed.map((m) => m[2]).join('\n').slice(0, 300));
    ok('the long one is timed, not copied', !/--- long/.test(copied) && /(?:ok {3}|FAIL )long \(/.test(copied));
    ok('and the results say which model answered and which wording of the instructions it had, as the server reports them',
      copied.split('\n')[2] === `Model: Claude Sonnet 4.6, in London. Instructions: ${instructionsId()}.`, copied.split('\n').slice(0, 4).join(' | '));
    aws.mode = 'good'; aws.calls.length = 0;
    await page.click('#again');
    await finished();
    ok('running the failed ones again asks only for those', aws.calls.length === 1 && (await status()).startsWith(`${FIXTURES.length} of ${FIXTURES.length} passed.`), `${aws.calls.length} ${await status()}`);

    section('A connection that drops');
    aws.drop = 1; aws.dropped = 0; aws.calls.length = 0;
    await run('live');
    await finished();
    ok('is tried once more, and the run is not spoilt by it', aws.dropped === 1 && (await status()).startsWith(`${FIXTURES.length} of ${FIXTURES.length} passed.`), `${aws.dropped} ${await status()}`);
    aws.drop = 9; aws.dropped = 0;
    await run('live');
    await finished();
    ok('but only once more: then it says so, and the rest still count', aws.dropped === 2 && (await status()).startsWith(`${FIXTURES.length - 1} of ${FIXTURES.length} passed.`) &&
      /the connection dropped/.test(await page.locator('li.fail').first().textContent()), `${aws.dropped} ${await status()}`);
    aws.drop = 0;

    section('In the style the notes are written in');
    const styleOf = (c) => (/- SHORTHAND\. This clinician/.test(c.body.system) ? 'shorthand' : /- Concise clinical register/.test(c.body.system) ? 'sentences' : 'neither');
    ok('an account that has chosen nothing is checked in sentences, and so was every run so far', await page.isChecked('input[value="sentences"]') && aws.calls.length > 0 && aws.calls.every((c) => styleOf(c) === 'sentences'), [...new Set(aws.calls.map(styleOf))].join());
    account = { authenticated: true, prefs: { style: 'shorthand', float: false, phrases: [] } };
    await open();
    await page.waitForFunction(() => /as your notes are/.test(document.getElementById('styles').textContent), null, { timeout: 5000 }).catch(() => {});
    ok('one whose notes are in shorthand is checked in shorthand, and told why', await page.isChecked('input[value="shorthand"]') && /Dental shorthand, as your notes are/.test(await page.textContent('label.pick:has(input[value="shorthand"])')), await page.textContent('#styles'));
    aws.calls.length = 0;
    await run('live');
    ok('the choice cannot be changed half way', await page.isDisabled('input[value="sentences"]'));
    await finished();
    ok('every conversation is asked for in it', aws.calls.length === FIXTURES.length + 1 && aws.calls.every((c) => styleOf(c) === 'shorthand'), [...new Set(aws.calls.map(styleOf))].join());
    ok('the table and the results say which it was', /The one in use now, in shorthand/.test(await page.textContent('#runrows')) && await page.click('#copy').then(() => page.evaluate(() => navigator.clipboard.readText())).then((t) => /^AI Notes model check: The one in use now, in shorthand, /.test(t)));
    await shot('5-shorthand');
    await page.locator('label.pick:has(input[value="sentences"])').click();
    aws.calls.length = 0;
    await run('live'); await finished();
    ok('and the other can be picked', aws.calls.length > 0 && aws.calls.every((c) => styleOf(c) === 'sentences'));
    account = { authenticated: true, prefs: null };
    await open();

    section('When AWS says no');
    aws.mode = 'shut'; aws.calls.length = 0;
    await run('sonnet-5-5');
    await finished();
    ok('it stops after the first refusal', aws.calls.length === 1, aws.calls.length);
    ok('and shows only that, not a list of conversations it never ran', !(await page.isVisible('#results')) && !(await page.isVisible('#again')));
    ok('and says what it means, with AWS\'s words under it', /AWS has not opened this model to your account/.test(await status()) && /AWS said: 403: anthropic\.claude-sonnet-5-5 is not available/.test(await status()), await status());

    await shot('4-refused');

    section('Stopping');
    aws.mode = 'good'; aws.wait = 400; aws.calls.length = 0;
    await run('live');
    await page.waitForTimeout(150);
    await page.click('#stop');
    ok('Stop stops it', /Stopped/.test(await status()) && await page.isEnabled('#go'));
    await page.waitForTimeout(900);
    ok('and nothing more is asked for', aws.calls.length === 1 && /Stopped/.test(await status()), `${aws.calls.length} ${await status()}`);

    section('A sign-in that ends while the page is open');
    aws.wait = 0; aws.calls.length = 0;
    await ctx.clearCookies();
    await run('live');
    await finished();
    ok('is said plainly, and nothing reaches Amazon', /Your sign-in has ended/.test(await status()) && /Reload the page to sign in again/.test(await status()) && aws.calls.length === 0, await status());
    await signIn('AM');

    section('Someone who is not an admin');
    aws.wait = 0; aws.calls.length = 0;
    await ctx.clearCookies(); await signIn('SM');
    await open();
    await run('sonnet-5-5');
    await finished();
    ok('is told so, and nothing reaches Amazon', /Only an admin can run this check/.test(await status()) && aws.calls.length === 0, await status());
    await ctx.clearCookies(); await signIn('AM');

    section('The staff page');
    await page.goto(base + '/ai-notes/admin/', { waitUntil: 'load' });
    ok('leads here', await page.locator('a[href="/ai-notes/admin/model-check/"]').count() === 1);
    ok('nothing threw on either page', errors.filter((e) => !/api\/users/.test(e)).length === 0, errors.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log('\n' + '='.repeat(60));
  console.log(`  ${pass} passed, ${fail} failed`);
  if (fail) { console.log('\nFailed:\n' + failures.map((f) => '  - ' + f).join('\n')); process.exitCode = 1; }
})().catch((e) => { console.error('\nSUITE CRASHED\n', e); process.exit(1); });
