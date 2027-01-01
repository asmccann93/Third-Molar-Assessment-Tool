// tests/audit-api.mjs: where the complication audit's cases are kept.
//
//   node tests/audit-api.mjs
//
// The real server from aws/, asked the way the page asks it, with a pass, and a made-up
// DynamoDB table behind it (fake-dynamo.mjs). Pins: admin only; a whitelist of fields (a
// smuggled name never reaches the table); the later copy wins, whoever is first;
// deletions are kept as such; everyone has their own list; a long list is read in
// pieces; what it does when AWS is busy or refuses; the field lists match the page's.
//
// Then the old store, /api/audit, which may only be read now. And /api/keepalive, the
// daily request that stops the old store being deleted before its cases have been
// brought over: open, but it reads and changes no audit entry.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fakeDynamo } from './fake-dynamo.mjs';

const here = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);

for (const k of Object.keys(process.env)) if (/^(AWS_|KV_REST|UPSTASH|GLOBAL_CONFIG|EDGE_CONFIG|AUDIT_TABLE|SITE$)/.test(k)) delete process.env[k];
// Passcode-era sessions (no account store): admin comes from ADMIN_USERS while
// APP_USERS is set. Enough to drive the old store's own checks.
Object.assign(process.env, { SESSION_SECRET: 'x'.repeat(48), APP_USERS: 'AM:passcode1,MM:passcode2', ADMIN_USERS: 'AM',
  AWS_ACCESS_KEY_ID: 'ASIATESTTESTTEST', AWS_SECRET_ACCESS_KEY: 'aws-secret-for-tests', AWS_SESSION_TOKEN: 'session-token-for-tests', AWS_REGION: 'eu-west-2',
  SPEECHMATICS_API_KEY: 'speechmatics-key-for-tests' });

const { handler: server } = await import('../aws/index.mjs');
const { _limit } = await import('../aws/audit.mjs');
const { _retry, _forgetTable } = await import('../aws/_cases.mjs');
const { mintPass, passKey } = await import('../api/_pass.mjs');
const { PROC_COMPS, SED, NERVE_OUT, MAX_BATCH } = await import('../api/_audit.mjs');
_retry.sleepMs = 0;

/* ---------- the outside world ---------- */

let aws = fakeDynamo();
const elsewhere = [];
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  if (u === 'https://oralsurgeryassess.com/api/pass') return { ok: true, status: 200, json: async () => ({ key: passKey(process.env.SESSION_SECRET) }) };
  if (u === 'https://dynamodb.eu-west-2.amazonaws.com/') return aws.answer(u, o);
  if (u === 'https://bedrock.eu-west-2.amazonaws.com/logging/modelinvocations') return { ok: true, status: 200, json: async () => ({}) };
  elsewhere.push(u);
  throw new Error('somewhere it should not go: ' + u);
};
const said = []; const realError = console.error;
console.error = (...a) => said.push(a.map(String).join(' '));

const passFor = (who, admin = true) => mintPass(process.env.SESSION_SECRET, who, admin);
async function call({ method = 'GET', who = 'AM', admin = true, bearer = passFor(who, admin), query = '', body } = {}) {
  const r = await server({ version: '2.0', rawPath: '/audit', rawQueryString: query, headers: { origin: 'https://oralsurgeryassess.com', ...(bearer ? { authorization: 'Bearer ' + bearer } : {}), 'content-type': 'application/json' },
    requestContext: { http: { method, path: '/audit' } }, ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }), isBase64Encoded: false });
  return { statusCode: r.statusCode, headers: r.headers, body: JSON.parse(r.body) };
}
const save = (visits, o = {}) => call({ method: 'POST', body: { visits }, ...o });
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));
const T = 1766400000000;
const visit = (id, over = {}) => ({ id, date: '2026-11-02', sedation: true, sedEvents: { desat: true }, reviewed: '2026-11-12', updated: T,
  items: [{ id: id + 'i', proc: 'ltm', tooth: '48', ianRisk: 'increased', lingRisk: 'standard', smoker: false, comps: { ian: 'ongoing', dry_socket: true } }], ...over });
const id = (n) => 'audit' + String(n).padStart(6, '0');

section('Who may use it');
{
  let r = await call();
  ok('set up without a table: says so, and asks AWS nothing', r.statusCode === 200 && r.body.configured === false && !aws.asked.length, JSON.stringify(r.body));
  process.env.AUDIT_TABLE = aws.name;
  r = await call({ bearer: null });
  ok('no pass: 401', r.statusCode === 401);
  r = await call({ bearer: passFor('AM').slice(0, -2) + 'xx' });
  ok('a pass somebody made up: 401', r.statusCode === 401);
  r = await call({ who: 'MM', admin: false });
  ok('a clinician who is not the admin: 403', r.statusCode === 403 && r.body.error === 'not_permitted');
  r = await save([visit(id(1))], { who: 'MM', admin: false });
  ok('and cannot save either', r.statusCode === 403 && !aws.asked.length);
  r = await call();
  ok('the admin: nothing saved yet', r.statusCode === 200 && r.body.configured === true && r.body.visits.length === 0 && r.body.next === null, JSON.stringify(r.body));
  ok('never kept by the browser, never indexed', r.headers['cache-control'] === 'no-store' && /noindex/.test(r.headers['x-robots-tag']));
  r = await call({ method: 'DELETE' });
  ok('only GET and POST', r.statusCode === 405);
}

section('Saving and reading');
{
  let r = await save([visit(id(1))]);
  ok('the admin saves an appointment', r.statusCode === 200 && r.body.written === 1, JSON.stringify(r.body));
  ok('under their own initials, in London', aws.ids('AM').join() === id(1) && !aws.ids('MM').length && aws.asked.every((a) => a.url === 'https://dynamodb.eu-west-2.amazonaws.com/'));
  r = await call();
  ok('and reads it back exactly', r.body.visits.length === 1 && canon(r.body.visits[0]) === canon(visit(id(1))), JSON.stringify(r.body.visits[0]));

  r = await save([visit(id(1), { updated: T - 1, reviewed: null })]);
  ok('an older copy does not replace a later one', r.statusCode === 200 && r.body.written === 0 && aws.entry('AM', id(1)).reviewed === '2026-11-12');
  r = await save([visit(id(1), { reviewed: null })]);
  ok('nor does one of the same age', r.body.written === 0 && aws.entry('AM', id(1)).reviewed === '2026-11-12');
  r = await save([visit(id(1), { updated: T + 1, reviewed: '2026-11-30' })]);
  ok('a later one does', r.body.written === 1 && aws.entry('AM', id(1)).reviewed === '2026-11-30');
  r = await save([{ id: id(1), deleted: true, updated: T + 2 }]);
  ok('a deletion replaces what was there', r.body.written === 1 && aws.text('AM', id(1)) === JSON.stringify({ id: id(1), deleted: true, updated: T + 2 }), aws.text('AM', id(1)));
  r = await call();
  ok('and is given out as one, so other devices drop it', r.body.visits.length === 1 && r.body.visits[0].deleted === true && !r.body.visits[0].items);

  // Two devices at the same moment, the earlier copy arriving second.
  await Promise.all([save([visit(id(2), { updated: T + 9, reviewed: '2026-12-01' })]), save([visit(id(2), { updated: T + 5, reviewed: null })])]);
  ok('two devices saving at once: the later copy is what is left', aws.entry('AM', id(2)).updated === T + 9);
  r = await save([visit(id(3), { updated: T + 1 }), visit(id(3), { updated: T + 3, reviewed: '2026-12-03' }), visit(id(3), { updated: T + 2 })]);
  ok('the same one three times in a request: the latest is kept, and counted once', r.body.written === 1 && aws.entry('AM', id(3)).updated === T + 3);
}

section('What it refuses');
{
  const before = JSON.stringify([...aws.rows]);
  const asked = aws.asked.length;
  const one = visit('x').items[0];
  let r = await save([visit(id(4), { items: [{ ...one, id: id(4), comps: { secret_note: true } }] })]);
  ok('an unknown complication', r.statusCode === 400);
  r = await save([visit(id(4), { date: '22/12/2026' })]);
  ok('a malformed date', r.statusCode === 400);
  r = await save([visit(id(4), { items: [{ ...one, id: id(4), tooth: '49' }] })]);
  ok('a tooth that does not exist', r.statusCode === 400);
  r = await save([visit('../../x')]);
  ok('an id that is not a plain id', r.statusCode === 400);
  r = await save(Array.from({ length: MAX_BATCH + 1 }, (_, i) => visit(id(i))));
  ok('too many at once', r.statusCode === 413);
  r = await call({ method: 'POST', body: 'not json' });
  ok('something that is not JSON', r.statusCode === 400);
  r = await call({ method: 'POST', body: JSON.stringify({ visits: [], padding: 'x'.repeat(600_000) }) });
  ok('something far too long', r.statusCode === 400);
  r = await call({ query: 'after=' + encodeURIComponent('AM\u0000../x') });
  ok('a place to carry on from that is not an id', r.statusCode === 400);
  ok('none of which asked AWS for anything', aws.asked.length === asked && JSON.stringify([...aws.rows]) === before);
  r = await save([{ ...visit(id(5)), name: 'Jane Smith', chi: '0101011234', notes: 'pt anxious' }]);
  const kept = aws.text('AM', id(5));
  ok('fields it does not know are dropped, not kept', r.statusCode === 200 && kept && !/Jane|0101011234|anxious|name|chi|notes/.test(kept), kept);
  ok('nor is any of it in what AWS was sent', !/Jane|0101011234|anxious/.test(JSON.stringify(aws.asked)));
}

section('Each clinician\'s own');
{
  let r = await call({ who: 'MM' });
  ok('a second admin sees only their own appointments', r.statusCode === 200 && r.body.visits.length === 0, JSON.stringify(r.body));
  const before = aws.text('AM', id(5));
  await save([visit(id(5), { updated: T + 99, reviewed: null })], { who: 'MM' });
  ok('and cannot write over somebody else\'s, with the same id', aws.text('AM', id(5)) === before && aws.entry('MM', id(5)).updated === T + 99);
}

section('A long list');
{
  aws = fakeDynamo({ perPage: 40 });
  _limit.clear();
  const all = Array.from({ length: 95 }, (_, i) => visit(id(i)));
  let r = await save(all);
  ok('ninety-five at once are all saved', r.statusCode === 200 && r.body.written === 95 && aws.ids('AM').length === 95);
  const got = []; let after = '', reads = 0;
  do { r = await call({ query: after ? 'after=' + after : '' }); got.push(...r.body.visits); after = r.body.next; reads++; } while (after && reads < 9);
  ok('and are read back in pieces, each once', reads === 3 && got.length === 95 && new Set(got.map((v) => v.id)).size === 95, `${reads} ${got.length}`);
}

section('When AWS is busy, or refuses');
{
  aws = fakeDynamo(); said.length = 0;
  let n = 0;
  aws.fault = (q) => (++n === 1 ? { status: 400, body: { __type: 'com.amazonaws.dynamodb.v20120810#ThrottlingException', message: 'Rate exceeded' } } : null);
  let r = await save([visit(id(1))]);
  ok('busy once: tried again, and saved', r.statusCode === 200 && r.body.written === 1 && aws.asked.length === 2);
  n = 0; aws.fault = () => { if (++n <= 2) throw new TypeError('fetch failed'); return null; };
  r = await call();
  ok('no answer twice: tried again, and read', r.statusCode === 200 && r.body.visits.length === 1 && n === 3);
  n = 0; aws.fault = () => { n++; return { status: 500, body: { __type: 'com.amazonaws.dynamodb.v20120810#InternalServerError' } }; };
  r = await call();
  ok('broken: three tries, then says so', r.statusCode === 502 && r.body.error === 'storage_unavailable' && n === 3, `${r.statusCode} ${n}`);
  n = 0; aws.fault = () => { n++; return { status: 400, body: { __type: 'com.amazon.coral.service#AccessDeniedException', message: 'User: arn:aws:sts::123456789012:assumed-role is not authorized' } }; };
  r = await save([visit(id(2))]);
  ok('not allowed: asked once, and not reported as saved', r.statusCode === 502 && n === 1 && r.body.written === undefined, `${r.statusCode} ${n}`);
  // Half of a request saved, then AWS stops answering. The page sends the lot again.
  const lot = Array.from({ length: 30 }, (_, i) => visit(id(100 + i)));
  n = 0; aws.fault = () => (++n > 12 ? { status: 503, body: {} } : null);
  r = await save(lot);
  const some = aws.ids('AM').filter((x) => x >= id(100)).length;
  aws.fault = null;
  const second = await save(lot);
  ok('stopped half way: not reported as saved, and sending it again finishes the job', r.statusCode === 502 && some > 0 && some < 30 && second.statusCode === 200 && second.body.written === 30 - some && aws.ids('AM').filter((x) => x >= id(100)).length === 30, `${some} then ${second.body.written}`);
  ok('what is written down says what failed, by name, and nothing of the case', said.length >= 3 && said.every((l) => /^audit: could not (read|save): the audit's table: (Query|PutItem), [\w ]+$/.test(l)), said.join(' | '));
  _limit.clear();
  let refused = 0;
  for (let i = 0; i < 605; i++) if ((await call({ method: 'POST', body: { visits: [] } })).statusCode === 429) refused++;
  ok('a page stuck in a loop is stopped after 600 in an hour', refused === 5, String(refused));
  _limit.clear();
}

section('For the daily check');
{
  const health = async (q) => JSON.parse((await server({ rawPath: '/health', rawQueryString: q, headers: {}, requestContext: { http: { method: 'GET' } } })).body);
  aws = fakeDynamo(); _forgetTable();
  let h = await health('');
  ok('the table is not asked after unless it is wanted', h.ok === true && !('audit' in h) && !aws.asked.length, JSON.stringify(h));
  h = await health('audit');
  ok('it is, by reading a list nobody can have', h.audit === 'ok' && aws.asked.length === 1 && aws.asked[0].action === 'Query' && aws.asked[0].q.ExpressionAttributeValues[':who'].S === '-', JSON.stringify(h));
  await Promise.all(Array.from({ length: 30 }, () => health('audit')));
  ok('and a good answer is remembered', aws.asked.length === 1);
  _forgetTable(); aws.fault = () => ({ status: 400, body: { __type: 'x#ResourceNotFoundException' } });
  h = await health('audit');
  ok('a table that is gone is reported, without its name', h.audit === 'failing' && !JSON.stringify(h).includes(aws.name), JSON.stringify(h));
  _forgetTable(); delete process.env.AUDIT_TABLE;
  h = await health('audit');
  ok('and one that was never made', h.audit === 'not set up');
  process.env.AUDIT_TABLE = aws.name;
}
ok('nothing went anywhere else', !elsewhere.length, elsewhere.join());

section('The lists match the page');
{
  const page = readFileSync(join(here, '..', 'audit', 'index.html'), 'utf8');
  const block = page.slice(page.indexOf('var PROC_COMPS = {'), page.indexOf('};', page.indexOf('var PROC_COMPS = {')) + 2);
  const pagePC = Function('return ' + block.replace('var PROC_COMPS = ', '').replace(/;$/, ''))();
  ok('procedures and complications', JSON.stringify(pagePC) === JSON.stringify(PROC_COMPS));
  const sedIds = [...page.slice(page.indexOf('var SED = ['), page.indexOf('];', page.indexOf('var SED = ['))).matchAll(/id: "(\w+)"/g)].map((m) => m[1]);
  ok('sedation events', JSON.stringify(sedIds) === JSON.stringify(SED), sedIds.join(','));
  const nerve = [...page.slice(page.indexOf('var NERVE_OUT = ['), page.indexOf('];', page.indexOf('var NERVE_OUT = ['))).matchAll(/\["(\w+)"/g)].map((m) => m[1]);
  ok('nerve outcomes', JSON.stringify(nerve) === JSON.stringify(NERVE_OUT), nerve.join(','));
}

/* ==================== the old store, until it is closed ==================== */

const { default: handler } = await import('../api/audit.mjs');
const { keyFor } = await import('../api/_oldstore.mjs');
const { mintToken, buildCookie } = await import('../api/_session.mjs');

const cookieFor = async (who) => buildCookie(await mintToken(process.env.SESSION_SECRET, 3600, who)).split(';')[0];
const SITE = { host: 'oralsurgeryassess.com', origin: 'https://oralsurgeryassess.com' };
function req({ method = 'GET', cookie, body, headers = {} } = {}) {
  const r = { method, url: '/api/audit', headers: { ...SITE, ...(cookie ? { cookie } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) };
  r[Symbol.asyncIterator] = async function* () {};
  return r;
}
function res() {
  return { statusCode: null, body: null, headers: {},
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; return this; },
    status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; } };
}
const callOld = async (o) => { const r = res(); await handler(req(o), r); return r; };

/* Fake Upstash: HGETALL, SET and GET over its REST shape, one to a request, or
   several in one transaction at /multi-exec. */
const redis = new Map(); const sent = [];
globalThis.fetch = async (url, o = {}) => {
  const cmd = JSON.parse(o.body);
  sent.push({ url: String(url), auth: o.headers.authorization, cmd });
  if (String(url).endsWith('/multi-exec')) {
    const out = cmd.map((c) => ({ result: run(c) }));
    return { ok: true, status: 200, json: async () => out };
  }
  const result = run(cmd);
  return { ok: true, status: 200, json: async () => ({ result }) };
};
function run([op, key, ...rest]) {
  const h = redis.get(key) || new Map();
  let result = null;
  if (op === 'HGETALL') result = [...h.entries()].flat();
  if (op === 'SET') { redis.set(key, new Map([['value', rest[0]]])); result = 'OK'; }
  if (op === 'GET') result = h.has('value') ? h.get('value') : null;
  return result;
}
const AM = await cookieFor('AM'), MM = await cookieFor('MM');

section('The old store: read, and never written to');
{
  let r = await callOld({});
  ok('signed out: 401', r.statusCode === 401);
  r = await callOld({ cookie: MM });
  ok('a clinician who is not the admin: 403', r.statusCode === 403 && r.body.error === 'not_permitted');
  r = await callOld({ cookie: AM });
  ok('no old database: says there is nothing, and asks nobody', r.statusCode === 200 && r.body.configured === false && sent.length === 0);
  ok('never cached, never indexed', r.headers['cache-control'] === 'no-store' && /noindex/.test(r.headers['x-robots-tag']));

  process.env.KV_REST_API_URL = 'https://eu1-fake.upstash.io';
  process.env.KV_REST_API_TOKEN = 'tok_test';
  redis.set(keyFor('AM'), new Map([[id(1), JSON.stringify(visit(id(1)))], [id(2), JSON.stringify({ id: id(2), deleted: true, updated: T })], [id(3), '{half a rec']]));
  r = await callOld({ cookie: AM });
  ok('the admin reads what was saved there, deletions included', r.body.configured === true && r.body.visits.length === 2 && canon(r.body.visits[0]) === canon(visit(id(1))) && r.body.visits[1].deleted === true, JSON.stringify(r.body));
  ok('over HTTPS, with its token, and by reading alone', sent.length === 1 && sent[0].url === 'https://eu1-fake.upstash.io' && sent[0].auth === 'Bearer tok_test' && sent[0].cmd.join(' ') === 'HGETALL ' + keyFor('AM'));
  const before = JSON.stringify([...redis.get(keyFor('AM'))]);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    r = await callOld({ cookie: AM, method, body: { visits: [visit(id(9))] } });
    if (r.statusCode !== 405 || r.headers.allow !== 'GET') { ok(method + ' is refused', false, String(r.statusCode)); break; }
    if (method === 'DELETE') ok('it will not save, change or delete anything, however it is asked', sent.length === 1 && JSON.stringify([...redis.get(keyFor('AM'))]) === before);
  }
}

section('The daily keep-alive');
{
  const { default: keepalive, _state } = await import('../api/keepalive.mjs');
  const { KEEPALIVE_KEY } = await import('../api/_oldstore.mjs');
  const { default: middleware } = await import('../middleware.js');
  const ka = async (method = 'GET') => { const r = res(); await keepalive({ method, url: '/api/keepalive', headers: {} }, r); return r; };
  const audits = () => JSON.stringify([...redis.entries()].filter(([k]) => k.startsWith('audit:')).map(([k, h]) => [k, [...h.entries()]]));

  _state.pause = 0;               // no need to wait between tries here
  const complaints = []; const log = console.error;
  console.error = (...a) => complaints.push(a.join(' '));
  const before = audits(); let mark = sent.length;
  _state.clear();
  let r = await ka();
  const asked = sent.slice(mark), cmds = asked.flatMap((s) => s.cmd);
  ok('with no sign-in, it answers ok and nothing else', r.statusCode === 200 && JSON.stringify(r.body) === '{"ok":true}', JSON.stringify(r.body));
  ok('after a real write and a read of its own key', cmds.length === 2 && cmds[0][0] === 'SET' && cmds[1][0] === 'GET' &&
    cmds.every((c) => c[1] === KEEPALIVE_KEY), JSON.stringify(cmds));
  // Two requests would let the read be answered by a copy that has not had the
  // write yet: the false alarm of 27 December 2026.
  ok('in one transaction, so the read cannot miss the write', asked.length === 1 && asked[0].url.endsWith('/multi-exec'), asked.map((s) => s.url).join(' '));
  ok('a key no clinician can have, since theirs all begin audit:', !KEEPALIVE_KEY.startsWith('audit:') && keyFor('keepalive') !== KEEPALIVE_KEY);
  ok('and no audit entry is read or changed', audits() === before && !cmds.some((c) => /audit:/.test(String(c[1]))));
  ok('never cached, never indexed', r.headers['cache-control'] === 'no-store' && /noindex/.test(r.headers['x-robots-tag']));

  mark = sent.length;
  await Promise.all(Array.from({ length: 50 }, () => ka()));
  ok('fifty more calls send nothing to the database', sent.length === mark);
  _state.clear();
  await Promise.all(Array.from({ length: 20 }, () => ka()));
  ok('and twenty at once share one request', sent.length === mark + 1, String(sent.length - mark));
  ok('only GET', (await ka('POST')).statusCode === 405 && (await ka('DELETE')).statusCode === 405);

  const real = globalThis.fetch;
  _state.clear();
  globalThis.fetch = async () => ({ ok: false, status: 401, json: async () => ({ error: 'WRONGPASS token tok_test' }) });
  r = await ka();
  ok('a database that refuses is not reported as ok, and why is not repeated', r.statusCode === 502 && r.body.ok === false && !/tok_test|WRONGPASS/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
  _state.clear();
  globalThis.fetch = async () => { throw new Error('getaddrinfo ENOTFOUND eu1-fake.upstash.io'); };
  r = await ka();
  ok('nor one that is no longer there', r.statusCode === 502 && r.body.ok === false && !/upstash/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
  for (const [what, answer] of [['does not give back what was written', [{ result: 'OK' }, { result: 'something else' }]],
    ['refuses the transaction', { error: 'ERR max requests limit exceeded' }],
    ['refuses the write', [{ error: 'ERR read only' }, { result: null }]]]) {
    _state.clear();
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => answer });
    r = await ka();
    ok('nor one that ' + what, r.statusCode === 502 && r.body.ok === false && !/ERR/.test(JSON.stringify(r.body)), JSON.stringify(r.body));
  }
  // One dropped connection, then the database as usual.
  _state.clear();
  let tries = 0;
  globalThis.fetch = async (...a) => { if (++tries === 1) throw new TypeError('fetch failed'); return real(...a); };
  r = await ka();
  ok('one dropped connection is not reported as a failure', r.statusCode === 200 && r.body.ok === true && tries === 2, `${r.statusCode} after ${tries}`);
  ok('each failed try is in the function\u2019s log, by kind and nothing more', complaints.length === 11 &&
    complaints.every((c) => /^keepalive: try [12] of 2 failed \((redis_401|redis_error|mismatch|Error|TypeError)\)$/.test(c)), complaints.join(' | '));
  console.error = log;
  globalThis.fetch = real;
  _state.clear();
  const url = process.env.KV_REST_API_URL; delete process.env.KV_REST_API_URL;
  r = await ka();
  ok('nor a missing one', r.statusCode === 503 && r.body.ok === false);
  process.env.KV_REST_API_URL = url;

  const gate = (path) => middleware(new Request('https://oralsurgeryassess.com' + path, { headers: { accept: '*/*' } }));
  ok('the sign-in gate lets it through', (await gate('/api/keepalive')) === undefined);
  ok('and only it: the audit and its storage stay shut', (await gate('/api/audit'))?.status === 401 && (await gate('/audit/'))?.status === 401);
  ok('as does anything under or beside it', (await gate('/api/keepalive/x'))?.status === 401 && (await gate('/api/keepalive2'))?.status === 401);

  const cfg = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'));
  const cron = (cfg.crons || []).filter((c) => c.path === '/api/keepalive');
  // The free plan refuses to deploy anything more often than once a day.
  ok('Vercel is told to call it once a day', cron.length === 1 && /^\d{1,2} \d{1,2} \* \* \*$/.test(cron[0].schedule), JSON.stringify(cfg.crons));
  const wf = readFileSync(join(here, '..', '.github', 'workflows', 'site-check.yml'), 'utf8');
  ok('and the daily check calls it as well, trying again before it complains', /for try in 1 2 3; do\s+body=\$\(curl [^\n]*\$SITE\/api\/keepalive/.test(wf));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
