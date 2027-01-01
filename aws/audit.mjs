// aws/audit.mjs
//
// The complication audit's cases: reading them and saving them.
//
//   GET  /audit?after=ID   the cases saved by whoever is asking, about 3,000 at a time.
//                          `next` is what to put in `after` for the rest
//   POST /audit            { visits: [...] }: save those that are later than what is
//                          kept. A deletion is one of them, { id, deleted: true, updated }
//
// For an admin only, matching the page, which the site keeps to the account
// administrator. Who is asking, and whether they are one, is on their pass (index.mjs).
// Everyone has their own list, so even a second admin would see only their own.
//
// What may be saved is decided in api/_audit.mjs, and where, in _cases.mjs.

import { validateVisit, ID_RE, MAX_BATCH } from '../api/_audit.mjs';
import { isSetUp, readSome, saveNewer } from './_cases.mjs';

const MAX_BODY = 512 * 1024;

// A busy clinic saves a few dozen times a day. This only stops a page stuck in a loop.
const PER_HOUR = 600;
let hour = 0, saves = 0;
function tooMany() {
  const now = Math.floor(Date.now() / 3_600_000);
  if (now !== hour) { hour = now; saves = 0; }
  return ++saves > PER_HOUR;
}
export const _limit = { clear() { hour = 0; saves = 0; } };

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) return null;
    chunks.push(c);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    return body && typeof body === 'object' && !Array.isArray(body) ? body : null;
  } catch { return null; }
}

export default async function handler(req, res) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).json({ error: 'method_not_allowed' });
  }
  if (!req.who || !req.admin) return res.status(403).json({ error: 'not_permitted' });
  if (!isSetUp()) return res.status(200).json({ configured: false });

  if (req.method === 'GET') {
    const after = new URL(req.url, 'https://x.invalid').searchParams.get('after');
    if (after !== null && !ID_RE.test(after)) return res.status(400).json({ error: 'bad_request' });
    try {
      return res.status(200).json({ configured: true, ...(await readSome(req.who, after)) });
    } catch (err) {
      console.error('audit: could not read:', err && err.message);
      return res.status(502).json({ error: 'storage_unavailable' });
    }
  }

  if (tooMany()) return res.status(429).json({ error: 'write_limit' });
  const body = await readBody(req);
  if (!body || !Array.isArray(body.visits)) return res.status(400).json({ error: 'bad_request' });
  if (body.visits.length > MAX_BATCH) return res.status(413).json({ error: 'batch_too_large', max: MAX_BATCH });
  const clean = [];
  for (const v of body.visits) {
    const c = validateVisit(v);
    if (!c) return res.status(400).json({ error: 'bad_visit', id: v && typeof v.id === 'string' ? v.id.slice(0, 40) : null });
    clean.push(c);
  }
  try {
    return res.status(200).json({ configured: true, written: await saveNewer(req.who, clean) });
  } catch (err) {
    console.error('audit: could not save:', err && err.message);
    return res.status(502).json({ error: 'storage_unavailable' });
  }
}
