// api/_oldstore.mjs
//
// Where the complication audit's cases were kept until the move to AWS: a Redis
// database from the Vercel Marketplace (Upstash), reached over its REST API. It is read
// now and never written to, so that the cases in it can be brought across (audit.mjs).
//
// TO BE DELETED with audit.mjs, keepalive.mjs and the database itself, once the audit
// page says the cases have been brought over: see "Closing the old store" in
// aws/README.md.
//
// The integration sets KV_REST_API_URL and KV_REST_API_TOKEN; UPSTASH_REDIS_REST_URL
// and _TOKEN are accepted too. Unset means there is nothing to bring.
//
// SHAPE: one hash per clinician, field = appointment id, value = the JSON entry.

import { validateVisit } from './_audit.mjs';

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
