// api/pass.mjs
//
//   GET  /api/pass    the public key that passes are checked with. Open: AWS asks
//                     for it, it has no sign-in, and the key is not a secret.
//   POST /api/pass    a pass for the person who is signed in, for ten minutes.
//
// See api/_pass.mjs for what a pass is and why there is one. Nothing about a
// patient goes in or comes out.
//
// middleware.js lets this path through without a session, for the GET. The POST
// asks about the session here, with this function's own copy of the staff list.

import { mintPass, passKey, PASS_SECONDS } from './_pass.mjs';
import { resolveSession } from './_store.mjs';
import { readCookie } from './_session.mjs';

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  const secret = process.env.SESSION_SECRET;
  if (!secret) {
    console.error('pass: SESSION_SECRET not set');
    return res.status(500).json({ error: 'server_misconfigured' });
  }
  if (req.method === 'GET') return res.status(200).json({ key: passKey(secret) });
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }

  const session = await resolveSession(secret, readCookie(req.headers.cookie));
  if (!session) return res.status(401).json({ error: 'unauthenticated' });
  return res.status(200).json({ pass: mintPass(secret, session.who, !!session.admin), seconds: PASS_SECONDS });
}
