// tests/audit-api.mjs — /api/audit, the complication audit's account storage.
//
//   node tests/audit-api.mjs
//
// Runs the real handler against a fake Upstash REST endpoint (globalThis.fetch
// stubbed). Pins: admin only; no database answers configured:false; only
// same-origin writes; a whitelist of fields (a smuggled name never reaches
// the database); newer copy wins; tombstones; each clinician under their own
// key; batch and size limits; the field lists match the page's.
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

/* Fake Upstash: HGETALL and HSET over its REST shape. */
const redis = new Map(); const sent = [];
globalThis.fetch = async (url, o = {}) => {
  const cmd = JSON.parse(o.body);
  sent.push({ url: String(url), auth: o.headers.authorization, cmd });
  const [op, key, ...rest] = cmd;
  const h = redis.get(key) || new Map();
  let result = null;
  if (op === 'HGETALL') result = [...h.entries()].flat();
  if (op === 'HSET') { for (let i = 0; i < rest.length; i += 2) h.set(rest[i], rest[i + 1]); redis.set(key, h); result = rest.length / 2; }
  return { ok: true, status: 200, json: async () => ({ result }) };
};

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

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
