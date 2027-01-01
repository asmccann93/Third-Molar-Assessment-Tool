// api/audit.mjs
//
// The complication audit's OLD store, for reading only.
//
//   GET /api/audit   everything that was saved here for the signed-in clinician
//
// Cases are kept by the server on AWS now (aws/audit.mjs), and nothing can be saved here.
//
// It still answers so that the audit page can bring over what is in it: the first time
// each device reaches the new store, it reads this one as well, and sends the lot to AWS.
// After that it goes: see "Closing the old store" in aws/README.md.
//
// Admin only, matching the page: middleware.js keeps /audit/ to the account
// administrator, and this repeats the check, because /api/ itself is open to
// any signed-in colleague. Each clinician's entries are under their own initials.

import { resolveSession } from './_store.mjs';
import { readCookie } from './_session.mjs';
import { redisConfig, loadAll } from './_oldstore.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const secret = process.env.SESSION_SECRET;
  const session = secret ? await resolveSession(secret, readCookie(req.headers.cookie)) : null;
  if (!session || !session.who) return res.status(401).json({ error: 'unauthenticated' });
  if (!session.admin) return res.status(403).json({ error: 'not_permitted' });

  const cfg = redisConfig();
  if (!cfg) return res.status(200).json({ configured: false });
  try {
    return res.status(200).json({ configured: true, visits: await loadAll(cfg, session.who) });
  } catch {
    return res.status(502).json({ error: 'storage_unavailable' });
  }
}
