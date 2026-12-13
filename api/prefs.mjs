// api/prefs.mjs
//
// Saving a clinician's phrases and note style (13 December 2026).
//
// The twin of api/layouts.mjs, and deliberately built the same way:
//
//   READING is not here. Preferences come back with GET /api/auth, out of the
//   cached staff list, so they cost no Global Config reads.
//
//   WRITING is one deliberate Save, throttled, because writes are the scarce
//   thing (100 a month on Hobby, then charged). The page edits a copy and
//   sends the whole of it once.
//
//   WHAT IS STORED is the clinician's own standard wording and two choices.
//   Nothing about any patient or any consultation: see api/_prefs.mjs for what
//   it refuses, and why.

import { resolveSession, storeState, loadUsers, userKey, storeBytes, accountRecord,
         PERSONAL_SAFE_BYTES } from './_store.mjs';
import { readCookie } from './_session.mjs';
import { writeItems, writesConfigured, makeThrottle, sameOrigin, readJsonBody } from './_accounts.mjs';
import { validatePrefs, bytesOfPrefs, phraseKeys } from './_prefs.mjs';

// Saving phrases is a human pressing Save, not a loop.
const hourly = makeThrottle({ windowMs: 60 * 60_000, max: 12 });
const daily = makeThrottle({ windowMs: 24 * 60 * 60_000, max: 30 });
export const _writeLimit = { clear() { hourly.clear(); daily.clear(); }, hourly, daily };

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  // A form on another site must not be able to put words into a clinician's
  // phrases, which they would then paste into a record without suspecting.
  if (!sameOrigin(req)) return res.status(403).json({ error: 'bad_origin' });

  const secret = process.env.SESSION_SECRET;
  const session = secret ? await resolveSession(secret, readCookie(req.headers.cookie)) : null;
  if (!session) return res.status(401).json({ error: 'unauthenticated' });
  if (session.via !== 'account') return res.status(409).json({ error: 'no_account' });
  if (storeState() !== 'ok' || !writesConfigured()) return res.status(503).json({ error: 'store_unavailable' });

  const now = Date.now();
  if (hourly.blocked(session.who, now) || daily.blocked(session.who, now)) {
    return res.status(429).json({ error: 'write_limit' });
  }

  const body = await readJsonBody(req);
  const v = validatePrefs(body.prefs, phraseKeys());
  if (!v.ok) return res.status(400).json({ error: 'bad_prefs', problems: v.problems.slice(0, 8) });

  // Fresh, because this merges onto the record (see layouts.mjs).
  let me;
  try {
    const users = await loadUsers({ maxAgeMs: 0 });
    me = users.get(session.who);
  } catch {
    return res.status(503).json({ error: 'store_unreadable' });
  }
  if (!me) return res.status(401).json({ error: 'unauthenticated' });

  const prefs = v.prefs;
  // undefined removes the key: nothing chosen stores nothing.
  const value = accountRecord(me, { prefs: Object.keys(prefs).length ? prefs : undefined });

  const grown = bytesOfPrefs(prefs) - bytesOfPrefs(me.prefs);
  if (grown > 0 && storeBytes() + grown > PERSONAL_SAFE_BYTES) {
    return res.status(409).json({ error: 'store_full' });
  }

  hourly.count(session.who);
  daily.count(session.who);
  try {
    await writeItems([{ operation: 'update', key: userKey(me.initials), value }]);
  } catch (err) {
    console.error('prefs: store write failed for', me.initials, err && err.message);
    return res.status(502).json({ error: 'save_failed' });
  }
  return res.status(200).json({ ok: true, prefs });
}
