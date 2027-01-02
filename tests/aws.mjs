// tests/aws.mjs — run with: node tests/aws.mjs
//
// The server on AWS as it is really used (31 December 2026): requests in the shape
// AWS sends them, through its one front door, with a pass from the site. What the
// two steps do once inside is tests/integration.mjs. The page's side is tests/page.mjs
// and tests/aws-browser.cjs.
//
// No network. No credentials.

import { readFileSync, mkdtempSync, existsSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';

let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}${detail ? '  — ' + detail : ''}`); }
};
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);
const at = (f) => new URL('../' + f, import.meta.url);
const text = (f) => readFileSync(at(f), 'utf8');

process.env.SESSION_SECRET = 'secret-for-tests';
process.env.SPEECHMATICS_API_KEY = 'speechmatics-key-for-tests';
process.env.AWS_ACCESS_KEY_ID = 'ASIATESTTESTTEST';
process.env.AWS_SECRET_ACCESS_KEY = 'aws-secret-for-tests';
process.env.AWS_SESSION_TOKEN = 'session-token-for-tests';
process.env.AWS_REGION = 'eu-west-2';
for (const k of ['GLOBAL_CONFIG', 'EDGE_CONFIG', 'BEDROCK_MODEL_ID', 'DATA_RESIDENCY', 'SPEECHMATICS_API_BASE', 'AUDIT_TABLE']) delete process.env[k];

const { mintPass, readPass, passKey, PASS_SECONDS } = await import('../api/_pass.mjs');
const { default: passRoute } = await import('../api/pass.mjs');
const { mintToken, COOKIE_NAME } = await import('../api/_session.mjs');
const { handler, _forgetSiteKey } = await import('../aws/index.mjs');
const { _forgetLogging } = await import('../aws/_logging.mjs');
const { mintTicket } = await import('../aws/_ticket.mjs');
const { FIELDS } = await import('../api/_prompt.mjs');

/* ---------- the outside world ---------- */

let calls = [], site = 'up', logging = {}, loggingStatus = 200, speech, bedrock, logged = [];
const everyCall = [];
globalThis.fetch = async (url, opts = {}) => {
  const c = { url: String(url), method: (opts.method || 'GET').toUpperCase(), headers: opts.headers || {}, body: opts.body };
  calls.push(c); everyCall.push(c);
  const back = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
  if (c.url === 'https://oralsurgeryassess.com/api/pass') {
    if (site === 'down') throw new Error('connect ETIMEDOUT');
    if (site !== 'up') return back(site, {});
    return back(200, { key: passKey(process.env.SESSION_SECRET) });
  }
  if (c.url === 'https://bedrock.eu-west-2.amazonaws.com/logging/modelinvocations') return back(loggingStatus, logging);
  if (c.url.startsWith('https://eu1.asr.api.speechmatics.com/')) return speech(c, back);
  if (c.url.startsWith('https://bedrock-runtime.eu-west-2.amazonaws.com/')) {
    // The second look (api/_second.mjs) has its own tests in integration.mjs: here it finds
    // nothing, and is not counted among the requests that a draft makes.
    if (/^You check a draft clinical note/.test(JSON.parse(c.body).system || '')) { calls.pop(); return back(200, { content: [{ type: 'text', text: '{"add":[]}' }], stop_reason: 'end_turn' }); }
    return bedrock(c, back);
  }
  throw new Error('the server went somewhere it should not: ' + c.url);
};
for (const k of ['log', 'warn', 'error']) {
  const real = console[k];
  console[k] = (...a) => { if (k === 'log' && /^(\n| {2}(PASS|FAIL) )/.test(String(a[0]))) return real(...a); logged.push(a.map(String).join(' ')); };
}
const say = (s) => process.stdout.write(s + '\n');

const goodNote = Object.fromEntries(FIELDS.map(([k]) => [k, 'Recorded.']));
goodNote.gaps = [];
const doneNow = (c, back) => {
  if (c.method === 'POST' && c.url.endsWith('/jobs')) return back(201, { id: 'job123' });
  if (c.url.endsWith('/transcript?format=json-v2')) return back(200, { results: [
    { type: 'word', start_time: 0, end_time: 0.4, alternatives: [{ content: 'Extraction', speaker: 'S1' }] },
    { type: 'word', start_time: 0.4, end_time: 0.8, alternatives: [{ content: 'today', speaker: 'S1' }] }] });
  if (c.method === 'GET') return back(200, { job: { status: 'done' } });
  return back(200, {});
};
const drafts = (c, back) => back(200, { content: [{ type: 'text', text: JSON.stringify(goodNote) }], stop_reason: 'end_turn' });
const fresh = () => { calls = []; logged = []; site = 'up'; logging = {}; loggingStatus = 200; speech = doneNow; bedrock = drafts; _forgetSiteKey(); _forgetLogging(); };

/* ---------- what the page sends, in the shape AWS hands it over ---------- */

const SITE = 'https://oralsurgeryassess.com';
function event(method, address, { bearer, type, body, headers = {} } = {}) {
  const u = new URL(address, 'https://x.invalid');
  const binary = Buffer.isBuffer(body);
  return {
    version: '2.0', routeKey: '$default', rawPath: u.pathname, rawQueryString: u.search.slice(1),
    headers: { origin: SITE, ...(bearer ? { authorization: `Bearer ${bearer}` } : {}), ...(type ? { 'content-type': type } : {}), ...headers },
    requestContext: { http: { method, path: u.pathname, protocol: 'HTTP/1.1', sourceIp: '203.0.113.9', userAgent: 'test' }, requestId: 'r1', stage: '$default' },
    ...(body === undefined ? {} : { body: binary ? body.toString('base64') : body }),
    isBase64Encoded: binary
  };
}
const ask = async (...a) => { const r = await handler(event(...a)); return { ...r, said: JSON.parse(r.body) }; };
const OGG = Buffer.concat([Buffer.from('OggS', 'latin1'), Buffer.alloc(5996, 5)]);
const TALK = JSON.stringify({ consultType: 'extraction-surgery', turns: [{ speaker: 'S1', text: 'We will take out the lower left eight today.', start: 0, end: 4 }] });
const goodPass = () => mintPass(process.env.SESSION_SECRET, 'AM', true);
const outside = () => calls.filter((c) => !c.url.startsWith(SITE) && !c.url.includes('/logging/'));

/* ================================================================ */
section('The pass');
{
  const S = process.env.SESSION_SECRET, key = passKey(S), p = goodPass();
  ok('says who is signed in, and whether they are the admin', JSON.stringify(readPass(key, p)).startsWith('{"who":"AM","admin":true,'));
  ok('a clinician\'s does not say admin', readPass(key, mintPass(S, 'MM', false)).admin === false);
  // At a time of its own: by the real clock this failed whenever a second ticked over in between.
  const noon = Date.parse('2027-01-01T12:00:00.900Z'), atNoon = mintPass(S, 'AM', true, noon);
  ok('runs out after ten minutes', PASS_SECONDS === 600 && readPass(key, atNoon, noon + 599e3) !== null && readPass(key, atNoon, noon + 600e3) === null);
  ok('cannot be changed to someone else', readPass(key, p.replace('.AM.', '.MM.')) === null);
  ok('or to an admin\'s', readPass(key, mintPass(S, 'MM', false).replace('.c.', '.a.')) === null);
  ok('or to last longer', readPass(key, p.replace(/^p1\.\d+/, (m) => 'p1.' + (Number(m.slice(3)) + 9999))) === null);
  ok('is worth nothing with another site\'s key', readPass(passKey('another secret'), p) === null);
  ok('and nonsense is refused, not thrown', [null, '', 'p1', 'p1.1.AM.a.x', 'x'.repeat(300), p + '.'].every((x) => readPass(key, x) === null) && readPass('short', p) === null);
  ok('the key gives nothing away: it is not made from the secret in the clear', !Buffer.from(key, 'base64url').includes(Buffer.from(S)) && key !== S);

  const route = async (method, headers = {}) => {
    const r = { code: null, body: null, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } };
    await passRoute({ method, headers }, r); return r;
  };
  let r = await route('GET');
  ok('anyone may have the public key, and only that', r.code === 200 && JSON.stringify(r.body) === JSON.stringify({ key }));
  r = await route('POST');
  ok('nobody gets a pass without signing in', r.code === 401 && !JSON.stringify(r.body).includes('p1.'));
  r = await route('POST', { cookie: `${COOKIE_NAME}=${await mintToken('forged', 3600, 'AM')}` });
  ok('or with a forged sign-in', r.code === 401);
  r = await route('POST', { cookie: `${COOKIE_NAME}=${await mintToken(S, 3600, 'AM')}` });
  ok('signed in, a pass comes back with how long it lasts', r.code === 200 && r.body.seconds === 600 && readPass(key, r.body.pass)?.who === 'AM');
  ok('and is never kept by the browser', r.headers['cache-control'] === 'no-store');
  ok('nothing else is allowed', (await route('DELETE')).code === 405);
}

section('Getting in');
{
  for (const [what, method, path, more] of [
    ['a recording', 'POST', '/transcribe', { type: 'audio/ogg', body: OGG }],
    ['a transcript', 'POST', '/extract', { type: 'application/json', body: TALK }],
    ['a check on a job', 'GET', '/transcribe?jobId=job123&ticket=' + mintTicket('job123', 'AM'), {}]]) {
    fresh();
    let r = await ask(method, path, more);
    ok(`${what} with no pass is refused, and goes nowhere`, r.statusCode === 401 && r.said.error === 'pass_refused' && !calls.length, `${r.statusCode} ${calls.map((c) => c.url)}`);
    r = await ask(method, path, { ...more, bearer: mintPass('someone else\'s secret', 'AM', true) });
    ok(`${what} with a forged pass is refused`, r.statusCode === 401 && !outside().length, String(r.statusCode));
    r = await ask(method, path, { ...more, bearer: mintPass(process.env.SESSION_SECRET, 'AM', true, Date.now() - 700e3) });
    ok(`${what} with a pass that has run out is refused`, r.statusCode === 401 && !outside().length, String(r.statusCode));
  }
  fresh();
  for (let i = 0; i < 20; i++) await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: mintPass('made up ' + i, 'AM', true) });
  ok('twenty made-up passes ask the site for its key once, not twenty times', calls.length === 1, String(calls.length));
  let r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  ok('and a real one still gets in', r.statusCode === 200, String(r.statusCode));

  fresh();
  r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  const before = process.env.SESSION_SECRET;
  process.env.SESSION_SECRET = 'a new secret';
  const realNow = Date.now; Date.now = () => realNow() + 31e3;
  r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: mintPass('a new secret', 'AM', true) });
  ok('when the site\'s secret is changed, new passes work without touching AWS', r.statusCode === 200, String(r.statusCode));
  r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: mintPass(before, 'AM', true) });
  ok('and passes from before it do not', r.statusCode === 401, String(r.statusCode));
  Date.now = realNow; process.env.SESSION_SECRET = before;

  for (const how of ['down', 500]) {
    fresh(); site = how;
    r = await ask('POST', '/transcribe', { type: 'audio/ogg', body: OGG, bearer: goodPass() });
    ok(`with the site ${how === 'down' ? 'unreachable' : 'answering 500'}, nobody is let in, and the page is told to try again`,
      r.statusCode === 503 && r.said.retry === true && /Nothing has been lost/.test(r.said.detail) && !outside().length, JSON.stringify(r.said));
  }
  fresh();
  ok('there is nothing at any other address', (await ask('GET', '/')).statusCode === 404 && (await ask('POST', '/constructor', { bearer: goodPass() })).statusCode === 404 && (await ask('GET', '/api/extract', { bearer: goodPass() })).statusCode === 404);
  ok('and the wrong kind of request is refused', (await ask('GET', '/extract', { bearer: goodPass() })).statusCode === 405 && (await ask('PUT', '/transcribe', { bearer: goodPass() })).statusCode === 405 &&
    (await ask('GET', '/forget')).statusCode === 405 && (await ask('POST', '/health')).statusCode === 405);
}

section('A recording');
{
  fresh();
  let r = await ask('POST', '/transcribe', { type: 'audio/ogg', body: OGG, bearer: goodPass() });
  ok('comes back as text', r.statusCode === 200 && r.said.status === 'done' && r.said.turns[0].text === 'Extraction today', JSON.stringify(r.said));
  const sent = calls.find((c) => c.method === 'POST' && c.url.endsWith('/jobs'));
  const file = sent && sent.body && sent.body.get && sent.body.get('data_file');
  ok('every byte of it reaches Speechmatics as it left the page', !!file && Buffer.from(await file.arrayBuffer()).equals(OGG));
  ok('the job is deleted there', calls.some((c) => c.method === 'DELETE' && c.url.includes('/jobs/job123')));
  ok('answers are never kept by a browser, and never guessed at', r.headers['cache-control'] === 'no-store' && r.headers['x-content-type-options'] === 'nosniff' && r.headers['content-type'].startsWith('application/json'));
  ok('and leave the list of who may call to the address itself', !Object.keys(r.headers).some((k) => k.startsWith('access-control')));

  // the largest the page will send: it must fit in what AWS will take
  const page = text('ai-notes/index.html');
  const cap = Number((/MAX_BYTES:\s+([\d.]+) \* 1024 \* 1024/.exec(page) || [])[1]) * 1024 * 1024;
  const most = Number((/const MAX_BYTES = ([\d.]+) \* 1024 \* 1024/.exec(text('aws/transcribe.mjs')) || [])[1]) * 1024 * 1024;
  const wrapped = JSON.stringify(event('POST', '/transcribe', { type: 'audio/ogg', body: Buffer.alloc(Math.floor(most)), bearer: goodPass() })).length;
  ok('the longest recording the page makes fits in one request to AWS', cap > 4e6 && cap <= most && wrapped < 6 * 1024 * 1024, `${cap} ${most} ${wrapped}`);
  fresh();
  r = await ask('POST', '/transcribe', { type: 'audio/ogg', body: Buffer.concat([Buffer.from('OggS'), Buffer.alloc(Math.floor(most))]), bearer: goodPass() });
  ok('one that is too big is refused by name', r.statusCode === 413 && r.said.error === 'audio_too_large' && !outside().length, String(r.statusCode));

  // one that takes longer
  fresh();
  speech = (c, back) => (c.method === 'POST' ? back(201, { id: 'job456' }) : c.method === 'GET' ? back(200, { job: { status: 'running' } }) : back(200, {}));
  const realNow = Date.now; let shift = 0; Date.now = () => realNow() + shift;
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (u, o) => { if (String(u).endsWith('/jobs')) shift += 40e3; return realFetch(u, o); };
  r = await ask('POST', '/transcribe', { type: 'audio/ogg', body: OGG, bearer: goodPass() });
  globalThis.fetch = realFetch; Date.now = realNow;
  ok('one that takes longer comes back with a job number and a ticket for it', r.statusCode === 202 && r.said.jobId === 'job456' && r.said.ticket.startsWith('AM.'), JSON.stringify(r.said));
  const q = `jobId=job456&ticket=${encodeURIComponent(r.said.ticket)}`;
  fresh(); speech = (c, back) => (c.method === 'GET' ? back(200, { job: { status: 'running' } }) : back(200, {}));
  r = await ask('GET', '/transcribe?' + q, { bearer: goodPass() });
  ok('and can be asked after', r.statusCode === 202 && r.said.status === 'pending');
  r = await ask('GET', '/transcribe?' + q, { bearer: mintPass(process.env.SESSION_SECRET, 'MM', false) });
  ok('but not by a colleague', r.statusCode === 403 && r.said.error === 'job_not_yours');

  // the page closing
  fresh();
  r = await ask('POST', '/forget?' + q);
  ok('the page can delete the job as it closes, with the ticket alone', r.statusCode === 200 && calls.length === 1 && calls[0].method === 'DELETE' && calls[0].url.includes('/jobs/job456'), JSON.stringify(r.said));
  fresh();
  r = await ask('POST', '/forget?jobId=job456&ticket=AM.' + 'a'.repeat(64));
  ok('a stranger cannot', r.statusCode === 403 && !calls.length);
  r = await ask('POST', '/forget?jobId=../../x&ticket=' + mintTicket('../../x', 'AM'));
  ok('nor can the job number be used to reach anything else', r.statusCode === 400 && !calls.length, String(r.statusCode));
}

section('A draft');
{
  fresh();
  let r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  const sent = outside()[0];
  ok('a transcript comes back as a note', r.statusCode === 200 && r.said.status === 'done' && !!r.said.note, JSON.stringify(r.said).slice(0, 120));
  ok('drafted by the model in the DPIA, in London and nowhere else', sent.url === 'https://bedrock-runtime.eu-west-2.amazonaws.com/model/anthropic.claude-sonnet-4-6/invoke', sent.url);
  ok('with the keys AWS lends the function, not one that is stored', sent.headers['x-amz-security-token'] === 'session-token-for-tests' && /^AWS4-HMAC-SHA256 Credential=ASIATESTTESTTEST\//.test(sent.headers.authorization));
  fresh();
  r = await ask('POST', '/extract', { type: 'application/json', body: 'not json', bearer: goodPass() });
  ok('nonsense is refused before anything is sent', r.statusCode === 400 && !outside().length, String(r.statusCode));

  /* the model check: choosing a model is for an admin, and the pass says who is one */
  const CHECK = JSON.stringify({ ...JSON.parse(TALK), check: 'sonnet-5-5' });
  fresh();
  r = await ask('POST', '/extract', { type: 'application/json', body: CHECK, bearer: mintPass(process.env.SESSION_SECRET, 'SM', false) });
  ok('a clinician cannot choose the model', r.statusCode === 403 && r.said.error === 'not_permitted' && !outside().length, JSON.stringify(r.said));
  r = await ask('POST', '/extract', { type: 'application/json', body: CHECK, bearer: goodPass() });
  ok('an admin can, for a check', r.statusCode === 200 && outside().length === 1 && outside()[0].url === 'https://bedrock-runtime.eu-west-2.amazonaws.com/model/anthropic.claude-sonnet-5-5/invoke', outside().map((c) => c.url).join());

  /* AWS keeping copies */
  fresh(); logging = { loggingConfig: { cloudWatchConfig: { logGroupName: 'bedrock' }, textDataDeliveryEnabled: true } };
  r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  ok('if AWS is set to keep copies, nothing is sent and the page is told why', r.statusCode === 503 && r.said.error === 'aws_is_keeping_copies' && /model invocation logging/.test(r.said.detail) && !outside().length, JSON.stringify(r.said));
  logging = { loggingConfig: { s3Config: { bucketName: 'b' } } };
  r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  ok('the same if the copies go to storage', r.statusCode === 503 && !outside().length);
  logging = {};
  r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  ok('and drafting starts again as soon as it is turned off', r.statusCode === 200);
  calls = [];
  await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  ok('"off" is remembered for a while, so each draft does not wait to ask', !calls.some((c) => c.url.includes('/logging/')));
  for (const [what, answer] of [['nothing at all', {}], ['an empty setting', { loggingConfig: {} }], ['no setting', { loggingConfig: null }], ['copies with the words left out', { loggingConfig: { cloudWatchConfig: { logGroupName: 'x' }, textDataDeliveryEnabled: false } }]]) {
    fresh(); logging = answer;
    ok(`AWS saying ${what} means no copies`, (await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() })).statusCode === 200);
  }
  fresh(); loggingStatus = 403;
  r = await ask('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() });
  ok('if AWS will not say, the clinician is not stopped, and it is written down', r.statusCode === 200 && logged.some((l) => /could not ask AWS whether it keeps copies \(403\)/.test(l)));
}

section('How it is');
{
  fresh();
  let r = await ask('GET', '/health');
  ok('says it is working, where, on what, and that AWS keeps no copies', r.statusCode === 200 && r.said.ok === true && r.said.region === 'eu-west-2' && r.said.model === 'anthropic.claude-sonnet-4-6' && r.said.copiesKeptByAws === 'off', JSON.stringify(r.said));
  ok('and nothing else', Object.keys(r.said).sort().join() === 'copiesKeptByAws,model,ok,region,version');
  fresh(); logging = { loggingConfig: { cloudWatchConfig: { logGroupName: 'bedrock' } } };
  ok('it says so if AWS does', (await ask('GET', '/health')).said.copiesKeptByAws === 'on');
  fresh(); loggingStatus = 500;
  ok('and says it does not know, rather than guess', (await ask('GET', '/health')).said.copiesKeptByAws === 'unknown');
  const key = process.env.SPEECHMATICS_API_KEY; delete process.env.SPEECHMATICS_API_KEY;
  ok('without the Speechmatics key it is not working', (await ask('GET', '/health')).said.ok === false);
  process.env.SPEECHMATICS_API_KEY = key;
}

section('What is written down');
{
  const SECRETS = ['lower left eight', 'Mrs Example', 'speechmatics-key-for-tests', 'aws-secret-for-tests', 'session-token-for-tests', 'secret-for-tests'];
  const kept = [];
  const talk = JSON.stringify({ consultType: 'extraction-surgery', turns: [{ speaker: 'S1', text: 'Mrs Example, the lower left eight.', start: 0, end: 4 }] });
  const tries = [
    () => { bedrock = (c, back) => back(400, { message: 'x-amz-security-token:session-token-for-tests Credential=ASIATESTTESTTEST/2026' }); },
    () => { bedrock = (c, back) => back(200, { content: [{ type: 'text', text: 'Mrs Example declined removal of the lower left eight' }], stop_reason: 'end_turn' }); },
    () => { bedrock = () => { throw new Error('socket hang up'); }; },
    () => { bedrock = drafts; site = 'down'; _forgetSiteKey(); }
  ];
  for (const go of tries) {
    fresh(); go();
    // no waiting between tries of the drafting service
    const { _retry } = await import('../aws/extract.mjs'); _retry.sleepMs = 1;
    const r = await ask('POST', '/extract', { type: 'application/json', body: talk, bearer: goodPass() });
    ok(`a failure is reported as one (${r.statusCode})`, r.statusCode >= 500, String(r.statusCode));
    kept.push(...logged);
  }
  const found = SECRETS.filter((x) => kept.some((l) => l.includes(x)));
  ok('no patient, no transcript, no key and no pass is ever in the log', kept.length > 0 && !found.length && !kept.some((l) => /p1\.\d{10}\./.test(l)), JSON.stringify(found) + JSON.stringify(kept).slice(0, 300));
  // a request that is not even the right shape
  fresh();
  const odd = await handler({});
  ok('a request in the wrong shape is refused, not a crash', odd.statusCode === 404 && (await handler(undefined)).statusCode === 404);
}

section('Between requests AWS freezes it, and a connection left open may be dead when it wakes');
{
  const kinds = new Set(everyCall.map((c) => `${c.method} ${new URL(c.url).host}`));
  ok('so every request it made in all of the above asked for a connection of its own', kinds.size === 6 && everyCall.every((c) => c.headers.connection === 'close'), [...kinds].join(', '));
  ok('and there is one place they are made', readdirSync(at('aws/')).filter((f) => f.endsWith('.mjs')).filter((f) => /\bfetch\(/.test(text('aws/' + f).replace(/^\s*\/\/.*$/gm, ''))).join() === '_ask.mjs');
}

section('The set-up file and what is sent to AWS');
{
  const t = text('aws/template.yaml');
  ok('it can only be set up in London', /OnlyInLondon:\s+eu-west-2:/.test(t) && (t.match(/^    [a-z]{2}-[a-z]+-\d:$/gm) || []).length === 1 && /FindInMap \[OnlyInLondon, !Ref AWS::Region, Name\]/.test(t));
  ok('only the site may call it from a browser', /AllowOrigins: \['https:\/\/oralsurgeryassess\.com'\]/.test(t) && !/AllowOrigins: \[?'?\*/.test(t));
  const asks = t.match(/bedrock:[a-z0-9-]+:[^']*(?:foundation-model|inference-profile)\/[^']+/g) || [], LONDON = 'bedrock:eu-west-2::foundation-model/anthropic.claude-*';
  ok('it may ask Claude models only: Sonnet 4.5 in the UK and the EU, and any other in London',
    asks.length >= 9 && asks.filter((x) => x === LONDON).length === 1 &&
    asks.every((x) => x === LONDON || (/^bedrock:eu-(west-[123]|central-1|north-1|south-[12]):/.test(x) && /claude-sonnet-4-5-20250929-v1:0$/.test(x))), asks.join(' '));
  ok('"anything" is allowed once, for asking whether copies are kept, which has no narrower way, and "any Claude model" once, in London',
    (t.match(/Resource: ['"]?\*/g) || []).length === 1 && /Action: bedrock:GetModelInvocationLoggingConfiguration\s+Resource: '\*'/.test(t) && (t.match(/arn:[^'\n]*\*/g) || []).length === 1);
  const { LIVE_MODEL, TRIALS } = await import('../aws/_models.mjs');
  const allowed = (id) => (/^eu\./.test(id) ? t.includes(`:inference-profile/${id}'`) : id.startsWith('anthropic.claude-') && t.includes(LONDON + "'"));
  ok('and every model the code can ask for is one of them', [LIVE_MODEL, ...Object.values(TRIALS)].every((m) => allowed(m.id)), [LIVE_MODEL, ...Object.values(TRIALS)].map((m) => m.id).join());
  const actions = [...t.matchAll(/Action: (.+)/g)].map((m) => m[1].trim());
  ok('and do nothing else in the account', JSON.stringify([...new Set(actions)].sort()) === JSON.stringify([
    '[logs:CreateLogStream, logs:PutLogEvents]', '[dynamodb:Query, dynamodb:PutItem]', 'bedrock:GetModelInvocationLoggingConfiguration', 'bedrock:InvokeModel',
    'lambda:InvokeFunction', 'lambda:InvokeFunctionUrl', 'lambda:UpdateFunctionCode', 'sts:AssumeRole', 'sts:AssumeRoleWithWebIdentity'].sort()), JSON.stringify([...new Set(actions)]));
  const table = t.slice(t.indexOf('\n  AuditCases:\n'), t.indexOf('\n  ServerRole:\n'));
  ok('the audit\'s table is the only one it may reach', /Action: \[dynamodb:Query, dynamodb:PutItem\]\s+Resource: !GetAtt AuditCases\.Arn\n/.test(t) && (t.match(/dynamodb:/g) || []).length === 2 && /\n {10}AUDIT_TABLE: !Ref AuditCases\n/.test(t));
  ok('the table outlives this set-up, and AWS can put it back to how it was', /Type: AWS::DynamoDB::Table\s+DeletionPolicy: RetainExceptOnCreate\s+UpdateReplacePolicy: Retain\n/.test(table) && /PointInTimeRecoveryEnabled: true\s+RecoveryPeriodInDays: 35\n/.test(table), table);
  ok('GitHub updates the function this makes', text('.github/workflows/aws.yml').includes(`--function-name ${(/FunctionName: ([a-z-]+)\n/.exec(t) || [])[1]} `));
  ok('GitHub gets in only from this project\'s main branch', (t.match(/^ +- repo:.*$/gm) || []).length === 2 && (t.match(/^ +- repo:.*$/gm) || []).every((l) => /asmccann93.*Third-Molar-Assessment-Tool.*:ref:refs\/heads\/main$/.test(l)));
  ok('the Speechmatics key is hidden as it is typed, and is in no file', /SpeechmaticsKey:\s+Type: String\s+NoEcho: true/.test(t));

  // the zip, opened somewhere with nothing else around it, and run
  const dir = mkdtempSync(join(tmpdir(), 'server-on-aws-'));
  execFileSync(fileURLToPath(at('aws/pack.sh')), [join(dir, 'server.zip'), 'version-for-tests']);
  execFileSync('unzip', ['-q', 'server.zip', '-d', 'out'], { cwd: dir });
  const packed = await import(pathToFileURL(join(dir, 'out/index.mjs')).href);
  fresh();
  let r = JSON.parse((await packed.handler(event('GET', '/health'))).body);
  ok('the zip runs on its own, and knows its version', r.ok === true && r.version === 'version-for-tests', JSON.stringify(r));
  r = await packed.handler(event('POST', '/extract', { type: 'application/json', body: TALK, bearer: goodPass() }));
  ok('and drafts', r.statusCode === 200, r.body.slice(0, 200));
  r = await packed.handler(event('GET', '/audit', { bearer: goodPass() }));
  ok('and has the audit in it', r.statusCode === 200 && r.body === '{"configured":false}', r.body.slice(0, 200));
  const inside = ['aws', 'api'].flatMap((d) => readdirSync(join(dir, 'out', d)).map((f) => `${d}/${f}`));
  ok('its files are the ones in this project, unchanged', inside.length === 17 && inside.every((f) => readFileSync(join(dir, 'out', f), 'utf8') === text(f)), inside.join());
  ok('nothing about sign-in is packed with it', !existsSync(join(dir, 'out/api/_store.mjs')) && !existsSync(join(dir, 'out/api/_session.mjs')) && !existsSync(join(dir, 'out/api/auth.mjs')));
}

section('How GitHub puts it there');
{
  // Whoever can see this project can see the logs of what GitHub does for it.
  const w = text('.github/workflows/aws.yml').replace(/^\s*#.*$/gm, '');
  const uses = w.match(/aws lambda [\s\S]*?(?=\n\s*\n|\n {6}- name)/g) || [];
  ok('AWS answers with every setting the function has, the Speechmatics key among them, and only the code\'s fingerprint is shown',
    uses.length === 1 && /^aws lambda update-function-code [\s\S]*--query CodeSha256 --output text\s*$/.test(uses[0]) && !/set -[a-z]*x/.test(w), uses.join('|'));
  ok('it is let in for this project\'s main branch, and has no key of its own', /if: github\.ref == 'refs\/heads\/main'/.test(w) && /branches: \[main\]/.test(w) && !/secrets\./.test(w) && !/pull_request/.test(w));
  ok('it may read the project and say who it is, and nothing else', /\npermissions:\n  contents: read\n  id-token: write\n\n/.test(w) && (w.match(/permissions:/g) || []).length === 1);
  const watched = [...w.matchAll(/^ {6}- '([^']+)'$/gm)].map((m) => m[1]);
  const packed = [...text('aws/pack.sh').matchAll(/"\$root"\/(aws|api)\/\{([^}]+)\}\.mjs/g)].flatMap((m) => m[2].split(',').map((f) => `${m[1]}/${f}.mjs`));
  ok('a change to any file that is packed puts a new version on AWS', packed.length === 17 && packed.every((f) => watched.includes(f) || (f.startsWith('aws/') && watched.includes('aws/**'))), packed.join());
}

section('This site no longer has the two steps');
{
  ok('api/transcribe.mjs and api/extract.mjs are gone', !existsSync(at('api/transcribe.mjs')) && !existsSync(at('api/extract.mjs')));
}

say(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
