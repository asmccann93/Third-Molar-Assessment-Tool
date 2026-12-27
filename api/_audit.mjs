// api/_audit.mjs
//
// The complication audit's account storage (22 December 2026): what a saved
// appointment may contain, and the Redis calls that keep it.
//
// WHAT IS STORED: one entry per appointment, exactly the fields the audit page
// writes (date, IV sedation and its events, teeth or sites, procedures,
// complications, nerve outcomes, review date). No patient identifier of any
// kind. validateVisit below is a whitelist: a field it does not know is
// dropped, so nothing else (a name, a note) can reach the database even if a
// request is crafted by hand.
//
// WHERE: a Redis database from the Vercel Marketplace (Upstash), reached over
// its REST API with fetch, so no package is needed. The integration sets
// KV_REST_API_URL and KV_REST_API_TOKEN; UPSTASH_REDIS_REST_URL/_TOKEN are
// accepted too. Unset means "not set up yet": the page keeps saving on the
// device only and says so.
//
// SHAPE: one hash per clinician, field = appointment id, value = the JSON
// entry. A deleted appointment stays as a tombstone { id, deleted: true,
// updated } so other devices learn of the deletion instead of putting it back.
// Every write keeps whichever copy has the later `updated` time.
//
// The lists below must match audit/index.html; tests/audit-api.mjs reads both
// and fails if they drift.

export const PROC_COMPS = {
  ltm: ['ian', 'lingual', 'dry_socket', 'infection', 'bleed', 'adjacent', 'root_left', 'jaw_fracture', 'other'],
  coronectomy: ['roots_loose', 'second_op', 'ian', 'lingual', 'dry_socket', 'infection', 'bleed', 'other'],
  upper: ['oac', 'tuberosity', 'displaced', 'root_left', 'dry_socket', 'infection', 'bleed', 'adjacent', 'other'],
  lower: ['ian', 'root_left', 'dry_socket', 'infection', 'bleed', 'adjacent', 'other'],
  simple: ['dry_socket', 'infection', 'bleed', 'oac', 'root_left', 'adjacent', 'other'],
  implant: ['early_fail', 'late_fail', 'infection', 'dehiscence', 'ian', 'membrane', 'bleed', 'other'],
  sinus: ['membrane', 'sinusitis', 'graft_loss', 'infection', 'bleed', 'other'],
  graft: ['graft_loss', 'dehiscence', 'infection', 'ian', 'bleed', 'other']
};
export const NERVE = ['ian', 'lingual'];
export const NERVE_OUT = ['resolved', 'ongoing', 'persistent'];
export const SED = ['desat', 'verbal', 'flumazenil', 'inadequate', 'paradoxical', 'vomit', 'cannula', 'recovery', 'other'];

export const MAX_VISITS = 20_000;      // a lifetime of appointments, with room to spare
export const MAX_ITEMS = 16;           // teeth or sites in one appointment
export const MAX_BATCH = 200;          // appointments in one request

const ID_RE = /^[A-Za-z0-9_-]{4,40}$/;
const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s));
const isTime = (n) => typeof n === 'number' && Number.isFinite(n) && n > 1.5e12 && n < 4e12;

/* An appointment as the page writes it, or null. Strict: anything malformed
   is refused rather than repaired, because the page always sends a clean one. */
export function validateVisit(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  if (!ID_RE.test(String(v.id || '')) || !isTime(v.updated)) return null;
  if (v.deleted === true) return { id: v.id, deleted: true, updated: v.updated };
  if (!isDate(v.date) || typeof v.sedation !== 'boolean') return null;
  if (v.reviewed !== null && v.reviewed !== undefined && !isDate(v.reviewed)) return null;
  if (!Array.isArray(v.items) || !v.items.length || v.items.length > MAX_ITEMS) return null;
  const items = [];
  for (const it of v.items) {
    if (!it || typeof it !== 'object' || !PROC_COMPS[it.proc]) return null;
    if (!/^[1-4][1-8]$/.test(String(it.tooth || '')) || !ID_RE.test(String(it.id || ''))) return null;
    const risk = (r) => (r === 'standard' || r === 'increased' ? r : null);
    const comps = {};
    const src = it.comps && typeof it.comps === 'object' ? it.comps : {};
    for (const c of Object.keys(src)) {
      if (!PROC_COMPS[it.proc].includes(c)) return null;
      if (NERVE.includes(c)) { if (!NERVE_OUT.includes(src[c])) return null; comps[c] = src[c]; }
      else { if (src[c] !== true) return null; comps[c] = true; }
    }
    items.push({
      id: it.id, proc: it.proc, tooth: String(it.tooth),
      ianRisk: risk(it.ianRisk), lingRisk: risk(it.lingRisk),
      smoker: it.smoker === true ? true : it.smoker === false ? false : null,
      comps
    });
  }
  const sedEvents = {};
  if (v.sedation && v.sedEvents && typeof v.sedEvents === 'object') {
    for (const k of Object.keys(v.sedEvents)) {
      if (!SED.includes(k) || v.sedEvents[k] !== true) return null;
      sedEvents[k] = true;
    }
  }
  return { id: v.id, date: v.date, sedation: v.sedation, sedEvents, items, reviewed: v.reviewed || null, updated: v.updated };
}

/* ---------- Redis over REST ---------- */

export function redisConfig(env = process.env) {
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL || '';
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN || '';
  if (!url || !token) return null;
  let u;
  try { u = new URL(url); } catch { return null; }
  // Only an https endpoint: the token must never travel in the clear.
  if (u.protocol !== 'https:') return null;
  return { url: u.origin, token };
}

export const keyFor = (who) => `audit:v1:${String(who).toUpperCase()}`;

async function call(cfg, command) {
  const r = await fetch(cfg.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(command)
  });
  if (!r.ok) throw new Error(`redis_${r.status}`);
  const data = await r.json();
  if (data && data.error) throw new Error('redis_error');
  return data ? data.result : null;
}

/* The daily keep-alive (api/keepalive.mjs): write one key of its own and read
   it back. A write and a read, not a PING, because Upstash does not say which
   commands count as use. Never touches an audit entry.

   The two go together, as one transaction. Until 27 December 2026 they were two
   requests, and Upstash can answer a read from a copy of the database that has
   not had the write yet, so a working database could be reported as failing. */
export const KEEPALIVE_KEY = 'keepalive:v1';
const TOUCH_MS = 4000;
export async function touch(cfg, stamp) {
  const r = await fetch(`${cfg.url}/multi-exec`, {
    method: 'POST',
    headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
    body: JSON.stringify([['SET', KEEPALIVE_KEY, stamp], ['GET', KEEPALIVE_KEY]]),
    signal: AbortSignal.timeout(TOUCH_MS)
  });
  if (!r.ok) throw new Error(`redis_${r.status}`);
  const out = await r.json();
  if (!Array.isArray(out) || out.length !== 2 || out.some((x) => !x || x.error)) throw new Error('redis_error');
  return out[1].result === stamp;
}

/* Everything stored for one clinician, appointments and tombstones. */
export async function loadAll(cfg, who) {
  const flat = await call(cfg, ['HGETALL', keyFor(who)]);
  const out = [];
  if (Array.isArray(flat)) {
    for (let i = 1; i < flat.length; i += 2) {
      try { const v = validateVisit(JSON.parse(flat[i])); if (v) out.push(v); } catch { /* skip a bad entry */ }
    }
  } else if (flat && typeof flat === 'object') {
    for (const k of Object.keys(flat)) {
      try { const v = validateVisit(JSON.parse(flat[k])); if (v) out.push(v); } catch { /* skip */ }
    }
  }
  return out;
}

/* Write the entries that are newer than what is stored; return how many. */
export async function saveNewer(cfg, who, incoming) {
  const key = keyFor(who);
  const stored = new Map((await loadAll(cfg, who)).map((v) => [v.id, v]));
  const args = [];
  for (const v of incoming) {
    const have = stored.get(v.id);
    if (have && have.updated >= v.updated) continue;
    args.push(v.id, JSON.stringify(v));
  }
  if (stored.size + args.length / 2 > MAX_VISITS) throw new Error('too_many');
  if (args.length) await call(cfg, ['HSET', key, ...args]);
  return args.length / 2;
}
