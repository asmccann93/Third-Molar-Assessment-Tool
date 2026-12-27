// tests/audit-api.mjs — /api/audit, the complication audit's account storage.
//
//   node tests/audit-api.mjs
//
// Runs the real handler against a fake Upstash REST endpoint (globalThis.fetch
// stubbed). Pins: admin only; no database answers configured:false; only
// same-origin writes; a whitelist of fields (a smuggled name never reaches
// the database); newer copy wins; tombstones; each clinician under their own
// key; batch and size limits; the field lists match the page's. And
// /api/keepalive, the daily request that stops the free database being deleted
// for want of use: open, but it reads and changes no audit entry.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);

// Passcode-era sessions (no account store): admin comes from ADMIN_USERS while
// APP_USERS is set. Enough to drive the handler's own checks.
process.env.SESSION_SECRET = 'x'.repeat(48);
process.env.APP_USERS = 'AM:passcode1,MM:passcode2';
process.env.ADMIN_USERS = 'AM';
delete process.env.GLOBAL_CONFIG; delete process.env.EDGE_CONFIG;
delete process.env.KV_REST_API_URL; delete process.env.KV_REST_API_TOKEN;

const { default: handler, _limit } = await import('../api/audit.mjs');
const { PROC_COMPS, SED, NERVE_OUT, keyFor, MAX_BATCH } = await import('../api/_audit.mjs');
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
const call = async (o) => { const r = res(); await handler(req(o), r); return r; };
const canon = (x) => JSON.stringify(x, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort()) : v));

/* Fake Upstash: HGETALL, HSET, SET and GET over its REST shape, one to a
   request, or several in one transaction at /multi-exec. */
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
  if (op === 'HSET') { for (let i = 0; i < rest.length; i += 2) h.set(rest[i], rest[i + 1]); redis.set(key, h); result = rest.length / 2; }
  return result;
}

const T = 1766400000000;
const visit = (id, over = {}) => ({ id, date: '2026-11-02', sedation: true, sedEvents: { desat: true }, reviewed: '2026-11-12', updated: T,
  items: [{ id: id + 'i', proc: 'ltm', tooth: '48', ianRisk: 'increased', lingRisk: 'standard', smoker: false, comps: { ian: 'ongoing', dry_socket: true } }], ...over });

const AM = await cookieFor('AM'), MM = await cookieFor('MM');

section('Who may use it');
{
  let r = await call({});
  ok('signed out: 401', r.statusCode === 401);
  r = await call({ cookie: MM });
  ok('a clinician who is not the admin: 403', r.statusCode === 403 && r.body.error === 'not_permitted');
  r = await call({ cookie: AM });
  ok('the admin, with no database yet: configured false, nothing sent anywhere', r.statusCode === 200 && r.body.configured === false && sent.length === 0);
  ok('never cached, never indexed', r.headers['cache-control'] === 'no-store' && /noindex/.test(r.headers['x-robots-tag']));
  r = await call({ cookie: AM, method: 'DELETE' });
  ok('only GET and POST', r.statusCode === 405);
}

process.env.KV_REST_API_URL = 'https://eu1-fake.upstash.io';
process.env.KV_REST_API_TOKEN = 'tok_test';

section('Saving and reading');
{
  let r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('audit000001')] } });
  ok('the admin saves an appointment', r.statusCode === 200 && r.body.written === 1, JSON.stringify(r.body));
  ok('over HTTPS to the database, with its token', sent.at(-1).url === 'https://eu1-fake.upstash.io' && sent.at(-1).auth === 'Bearer tok_test');
  ok('under their own key', redis.has(keyFor('AM')) && !redis.has(keyFor('MM')));
  r = await call({ cookie: AM });
  ok('and reads it back exactly', r.body.configured === true && r.body.visits.length === 1 &&
    canon(r.body.visits[0]) === canon(visit('audit000001')), JSON.stringify(r.body.visits[0]));

  r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('audit000001', { updated: T - 1, reviewed: null })] } });
  ok('an older copy does not overwrite a newer one', r.body.written === 0 && JSON.parse(redis.get(keyFor('AM')).get('audit000001')).reviewed === '2026-11-12');
  r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('audit000001', { updated: T + 1, reviewed: '2026-11-30' })] } });
  ok('a newer one does', r.body.written === 1 && JSON.parse(redis.get(keyFor('AM')).get('audit000001')).reviewed === '2026-11-30');
  r = await call({ cookie: AM, method: 'POST', body: { visits: [{ id: 'audit000001', deleted: true, updated: T + 2 }] } });
  ok('a deletion is kept as a tombstone', r.body.written === 1 && JSON.parse(redis.get(keyFor('AM')).get('audit000001')).deleted === true);
  r = await call({ cookie: AM });
  ok('and returned as one, so other devices drop it', r.body.visits[0].deleted === true && !r.body.visits[0].items);
}

section('What it refuses');
{
  const before = JSON.stringify([...redis.get(keyFor('AM')).entries()]);
  let r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('audit000002')] }, headers: { origin: 'https://evil.example' } });
  ok('a write from another site', r.statusCode === 403 && r.body.error === 'bad_origin');
  r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('audit000002', { items: [{ ...visit('x').items[0], id: 'audit000002i', comps: { secret_note: true } }] })] } });
  ok('an unknown complication', r.statusCode === 400);
  r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('audit000002', { date: '22/12/2026' })] } });
  ok('a malformed date', r.statusCode === 400);
  r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('audit000002', { items: [{ ...visit('x').items[0], id: 'audit000002i', tooth: '49' }] })] } });
  ok('a tooth that does not exist', r.statusCode === 400);
  r = await call({ cookie: AM, method: 'POST', body: { visits: [visit('../../x')] } });
  ok('an id that is not a plain id', r.statusCode === 400);
  r = await call({ cookie: AM, method: 'POST', body: { visits: Array.from({ length: MAX_BATCH + 1 }, (_, i) => visit('audit' + String(i).padStart(6, '0'))) } });
  ok('a batch over the limit', r.statusCode === 413);
  ok('none of which changed what is stored', JSON.stringify([...redis.get(keyFor('AM')).entries()]) === before);
  r = await call({ cookie: AM, method: 'POST', body: { visits: [{ ...visit('audit000003'), name: 'Jane Smith', chi: '0101011234', notes: 'pt anxious' }] } });
  const stored = redis.get(keyFor('AM')).get('audit000003');
  ok('fields it does not know are dropped, not stored', r.statusCode === 200 && stored && !/Jane|0101011234|anxious|name|chi|notes/.test(stored), stored);
}

section('Each clinician\'s own');
{
  process.env.ADMIN_USERS = 'AM,MM';
  _limit.clear();
  let r = await call({ cookie: MM });
  ok('a second admin sees only their own appointments', r.statusCode === 200 && r.body.visits.length === 0, JSON.stringify(r.body));
  process.env.ADMIN_USERS = 'AM';
}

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

section('The daily keep-alive');
{
  const { default: keepalive, _state } = await import('../api/keepalive.mjs');
  const { KEEPALIVE_KEY } = await import('../api/_audit.mjs');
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
