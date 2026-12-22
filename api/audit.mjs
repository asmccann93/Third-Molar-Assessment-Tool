// api/audit.mjs
//
// The complication audit's account storage (22 December 2026).
//
//   GET  /api/audit   everything saved for the signed-in clinician
//   POST /api/audit   { visits: [...] } save the entries that are newer than
//                     what is stored (a deletion is an entry with deleted: true)
//
// Admin only, matching the page: middleware.js keeps /audit/ to the account
// administrator, and this repeats the check, because /api/ itself is open to
// any signed-in colleague. Each clinician's entries are kept under their own
// initials, so even a second admin would see only their own.
//
// No database configured answers { configured: false } and the page carries on
// saving on the device. See api/_audit.mjs for what may be stored.

import { resolveSession } from './_store.mjs';
import { readCookie } from './_session.mjs';
import { sameOrigin, makeThrottle } from './_accounts.mjs';
import { validateVisit, redisConfig, loadAll, saveNewer, MAX_BATCH } from './_audit.mjs';

// A busy clinic saves a few dozen times a day; restoring a backup sends a
// batch per 200 appointments. This only stops a runaway loop.
const hourly = makeThrottle({ windowMs: 60 * 60_000, max: 600 });
export const _limit = { clear() { hourly.clear(); } };

const MAX_BODY = 512 * 1024;

async function readBody(req) {
  let body = req.body;
  if (body === undefined || body === null) {
    const chunks = []; let size = 0;
    try {
      for await (const c of req) {
        size += c.length;
        if (size > MAX_BODY) return null;
        chunks.push(Buffer.from(c));
      }
    } catch { /* already consumed */ }
    body = chunks.length ? Buffer.concat(chunks).toString('utf8') : '';
  }
  if (Buffer.isBuffer(body)) body = body.toString('utf8');
  if (typeof body === 'string') {
    if (body.length > MAX_BODY) return null;
    try { body = JSON.parse(body); } catch { return null; }
  }
  return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const secret = process.env.SESSION_SECRET;
  const session = secret ? await resolveSession(secret, readCookie(req.headers.cookie)) : null;
  if (!session || !session.who) return res.status(401).json({ error: 'unauthenticated' });
  if (!session.admin) return res.status(403).json({ error: 'not_permitted' });

  const cfg = redisConfig();
  if (!cfg) return res.status(200).json({ configured: false });

  if (req.method === 'GET') {
    try {
      return res.status(200).json({ configured: true, visits: await loadAll(cfg, session.who) });
    } catch {
      return res.status(502).json({ error: 'storage_unavailable' });
    }
  }

  // A page on another site must not be able to write into someone's audit.
  if (!sameOrigin(req)) return res.status(403).json({ error: 'bad_origin' });
  if (hourly.blocked(session.who)) return res.status(429).json({ error: 'write_limit' });

  const body = await readBody(req);
  if (!body || !Array.isArray(body.visits)) return res.status(400).json({ error: 'bad_request' });
  if (body.visits.length > MAX_BATCH) return res.status(413).json({ error: 'batch_too_large', max: MAX_BATCH });
  const clean = [];
  for (const v of body.visits) {
    const c = validateVisit(v);
    if (!c) return res.status(400).json({ error: 'bad_visit', id: v && typeof v.id === 'string' ? v.id.slice(0, 40) : null });
    clean.push(c);
  }

  hourly.count(session.who);
  try {
    const written = await saveNewer(cfg, session.who, clean);
    return res.status(200).json({ configured: true, written });
  } catch (e) {
    if (e && e.message === 'too_many') return res.status(409).json({ error: 'too_many' });
    return res.status(502).json({ error: 'storage_unavailable' });
  }
}
