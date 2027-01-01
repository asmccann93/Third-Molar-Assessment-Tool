// api/_pass.mjs
//
// The pass that lets AI Notes and the complication audit use the server on AWS.
//
// Everything about a patient goes straight from the page to AWS in London (aws/). AWS
// cannot see who is signed in: the session cookie belongs to this site. So the page
// asks this site for a pass, and shows that to AWS.
//
// A pass says who is signed in and when it runs out. It is signed here and can be
// checked by anyone holding the matching public key, which /api/pass gives out.
// So nothing secret is shared with AWS, and AWS can check a pass but not make one.
//
// The signing key is made from SESSION_SECRET, so there is nothing new to set up,
// and changing SESSION_SECRET changes it. Being made with a label of its own, it
// cannot be used to work out the secret or to forge a session cookie.
//
// Used by api/pass.mjs (makes them) and aws/index.mjs (checks them).

import { createPrivateKey, createPublicKey, hkdfSync, sign, verify } from 'node:crypto';

// Long enough for a slow upload, short enough that a disabled account loses AI
// Notes within minutes. The page asks for a new one well before this is up.
export const PASS_SECONDS = 600;

const WHO = /^[A-Za-z0-9_-]{1,16}$/;
// The fixed opening bytes of an Ed25519 key in the two standard wrappers.
const PRIVATE_WRAP = Buffer.from('302e020100300506032b657004220420', 'hex');
const PUBLIC_WRAP = Buffer.from('302a300506032b6570032100', 'hex');

function signingKey(secret) {
  const seed = Buffer.from(hkdfSync('sha256', String(secret), 'oralsurgeryassess.com', 'ai-notes pass v1', 32));
  return createPrivateKey({ key: Buffer.concat([PRIVATE_WRAP, seed]), format: 'der', type: 'pkcs8' });
}

/** The public half, as text: safe to give to anyone. */
export function passKey(secret) {
  return createPublicKey(signingKey(secret)).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
}

/** p1.<when it ends, in seconds>.<who>.<a for an admin, c for a clinician>.<signature> */
export function mintPass(secret, who, admin, now = Date.now()) {
  if (!secret) throw new Error('mintPass: no secret');
  const holder = who && WHO.test(who) ? who : '-';
  const said = `p1.${Math.floor(now / 1000) + PASS_SECONDS}.${holder}.${admin ? 'a' : 'c'}`;
  return `${said}.${sign(null, Buffer.from(said), signingKey(secret)).toString('base64url')}`;
}

/** Who holds this pass, or null if it is not genuine or has run out. Never throws. */
export function readPass(key, pass, now = Date.now()) {
  const parts = String(pass || '').split('.');
  if (parts.length !== 5 || parts[0] !== 'p1') return null;
  const [, ends, who, role, signature] = parts;
  if (!/^\d{10}$/.test(ends) || (who !== '-' && !WHO.test(who)) || !/^[ac]$/.test(role) || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return null;
  try {
    const raw = Buffer.from(String(key), 'base64url');
    if (raw.length !== 32) return null;
    const publicKey = createPublicKey({ key: Buffer.concat([PUBLIC_WRAP, raw]), format: 'der', type: 'spki' });
    if (!verify(null, Buffer.from(parts.slice(0, 4).join('.')), publicKey, Buffer.from(signature, 'base64url'))) return null;
  } catch { return null; }
  if (Number(ends) <= Math.floor(now / 1000)) return null;
  return { who: who === '-' ? null : who, admin: role === 'a', ends: Number(ends) };
}
