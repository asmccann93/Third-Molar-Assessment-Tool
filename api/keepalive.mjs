// api/keepalive.mjs
//
// Keeps the complication audit's database from being deleted (26 December 2026).
//
//   GET /api/keepalive   200 { ok: true } once the database has taken today's
//                        date and given it back
//
// WHY: the audit is stored in a free Upstash database, and Upstash deletes a
// free database that has had no requests for about 30 days. The audit page is
// the only thing that uses it, so a month without opening the audit (a long
// holiday, a quiet spell) would have deleted the online copy.
//
// WHO CALLS IT: Vercel, once a day (the "crons" entry in vercel.json), and the
// daily check in .github/workflows/site-check.yml, which fails and emails if
// the answer is not ok. Two callers on purpose: Vercel does not promise every
// run, and GitHub switches a public repository's schedule off after 60 days
// without a commit. Either alone keeps the database in use.
//
// OPEN, with no sign-in, because neither caller has a session. So it gives
// nothing away and can do nothing: it writes one fixed key of its own, never
// reads or names an audit entry, takes no input, and answers only ok or not.
// Repeat calls are answered from memory, so it cannot be used to run through
// the database's monthly allowance.

import { redisConfig, touch } from './_oldstore.mjs';

const KEEP_OK_MS = 10 * 60_000;   // after a success, answer from memory for ten minutes
const KEEP_BAD_MS = 30_000;       // after a failure, look again after half a minute
let last = null;                  // { at, status, body }
let running = null;               // calls that arrive together share one request
export const _state = { pause: 1500, clear() { last = null; running = null; } };

/* Two tries, so that one dropped connection is not reported as a database that
   has gone. Why a try failed goes to the function's own log, never to the
   caller: a status code or the kind of error, nothing that names the database. */
async function check() {
  const cfg = redisConfig();
  if (!cfg) return { status: 503, body: { ok: false, error: 'not_configured' } };
  for (let tries = 1; tries <= 2; tries++) {
    if (tries > 1) await new Promise((r) => setTimeout(r, _state.pause));
    let why = 'mismatch';
    try {
      if (await touch(cfg, new Date().toISOString())) return { status: 200, body: { ok: true } };
    } catch (e) {
      why = /^redis_\w+$/.test(e && e.message) ? e.message : String((e && e.name) || 'error');
    }
    console.error(`keepalive: try ${tries} of 2 failed (${why})`);
  }
  return { status: 502, body: { ok: false, error: 'storage_unavailable' } };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ ok: false, error: 'method_not_allowed' });
  }
  const fresh = last && Date.now() - last.at < (last.body.ok ? KEEP_OK_MS : KEEP_BAD_MS);
  if (!fresh) {
    if (!running) running = check().then((r) => { last = { at: Date.now(), ...r }; running = null; return last; });
    await running;
  }
  return res.status(last.status).json(last.body);
}
