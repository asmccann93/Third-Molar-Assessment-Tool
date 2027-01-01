// aws/index.mjs
//
// The site's server for anything about a patient: one AWS Lambda function, in London.
// The AI Notes page and the complication audit call it directly at its own address.
//
//   POST /transcribe                      a recording in, its transcript out (or a
//                                         job number, if it needs longer)
//   GET  /transcribe?jobId=&ticket=       is that job finished yet?
//   POST /forget?jobId=&ticket=           delete the job at Speechmatics. The page
//                                         sends this as it closes, when only a
//                                         plain request with no special headers is
//                                         sure to get out, so it needs a ticket and
//                                         no pass
//   POST /extract                         a transcript in; a draft note, summary,
//                                         referral, post-op sheet or answer out
//   GET, POST /audit                      the complication audit's cases, for an admin
//   GET  /health                          which version is running, and whether AWS
//                                         is keeping copies. Nothing about a patient.
//                                         /health?audit asks after the audit's table too
//
// WHY IT IS HERE. AWS's agreement covers health data. Vercel, which serves the rest of the
// site, may not be sent anything about a patient: site-check.js fails if either page
// would.
//
// WHO MAY USE IT. The address is public, so every request except the two above must
// carry a pass: a note of who is signed in, made by the site and good for ten
// minutes (api/_pass.mjs). The site publishes the key to check it with.
//
// Web addresses other than the site's are refused by the browser: the list of who
// may call is on the address itself (template.yaml), and AWS answers for it.

import { readFileSync } from 'node:fs';
import { readPass } from '../api/_pass.mjs';
import transcribe from './transcribe.mjs';
import extract, { MODEL_ID, REGION } from './extract.mjs';
import audit from './audit.mjs';
import { answering } from './_cases.mjs';
import { copiesKept } from './_logging.mjs';
import { ask } from './_ask.mjs';

const SITE = String(process.env.SITE || 'https://oralsurgeryassess.com').replace(/\/+$/, '');
const WORK = { '/transcribe': transcribe, '/extract': extract, '/audit': audit };

/* ---------- who is asking ---------- */

let siteKey = null;
let askedAt = 0;
const ASK_AGAIN_MS = 30_000;

async function keyFromSite() {
  askedAt = Date.now();
  const r = await ask(`${SITE}/api/pass`, { headers: { accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`the site answered ${r.status}`);
  const said = await r.json();
  if (!said || !/^[A-Za-z0-9_-]{43}$/.test(String(said.key))) throw new Error('the site gave no key');
  siteKey = said.key;
}

async function whoIs(headers) {
  const m = /^Bearer (\S{20,400})$/.exec(String(headers.authorization || ''));
  if (!m) return null;
  if (!siteKey) await keyFromSite();
  const known = readPass(siteKey, m[1]);
  if (known) return known;
  // The site's key changes when SESSION_SECRET does, so ask for it again. But not
  // each time a stranger makes a pass up: twice a minute at the most.
  if (Date.now() - askedAt < ASK_AGAIN_MS) return null;
  await keyFromSite();
  return readPass(siteKey, m[1]);
}

/* ---------- two shapes ----------
   The work is done by functions that take a request and fill in a response, the way
   they did on Vercel and the way the tests call them. Lambda hands over one object
   and wants one back. */

const ALWAYS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow',
  'referrer-policy': 'no-referrer'
};
const answer = (statusCode, said) => ({ statusCode, headers: { ...ALWAYS }, body: JSON.stringify(said), isBase64Encoded: false });

async function run(work, { method, url, headers, body, caller }) {
  const out = answer(500, { error: 'no_answer' });
  const res = {
    setHeader(k, v) { out.headers[String(k).toLowerCase()] = String(v); return res; },
    status(code) { out.statusCode = code; return res; },
    json(said) { out.body = JSON.stringify(said); return res; }
  };
  const req = {
    method, url, headers,
    who: caller ? caller.who : null,
    admin: !!(caller && caller.admin),
    async *[Symbol.asyncIterator]() { if (body && body.length) yield body; }
  };
  await work(req, res);
  return out;
}

export async function handler(event) {
  const http = (event && event.requestContext && event.requestContext.http) || {};
  const method = String(http.method || '').toUpperCase();
  const path = String((event && event.rawPath) || '/').replace(/\/+$/, '') || '/';
  const query = event && event.rawQueryString ? `?${event.rawQueryString}` : '';
  const headers = (event && event.headers) || {};

  try {
    if (path === '/health') {
      return method === 'GET' ? answer(200, await health(/(^|[?&])audit\b/.test(query))) : answer(405, { error: 'method_not_allowed' });
    }
    if (path === '/forget') {
      return method === 'POST'
        ? await run(transcribe, { method: 'DELETE', url: `/transcribe${query}`, headers })
        : answer(405, { error: 'method_not_allowed' });
    }
    if (!Object.prototype.hasOwnProperty.call(WORK, path)) return answer(404, { error: 'not_found' });

    let caller;
    try { caller = await whoIs(headers); } catch (err) {
      console.error('server: could not get the key that passes are checked with:', err && err.message);
      return answer(503, {
        error: 'sign_in_not_checked', retry: true,
        detail: 'The server could not check your sign-in with the site. Nothing has been lost. Wait a moment and try again.'
      });
    }
    if (!caller) return answer(401, { error: 'pass_refused' });

    const body = event.body ? Buffer.from(event.body, event.isBase64Encoded ? 'base64' : 'utf8') : null;
    return await run(WORK[path], { method, url: path + query, headers, body, caller });
  } catch (err) {
    // The message only, never what was sent.
    console.error('server failed:', err && err.message);
    return answer(500, { error: 'server_failed', retry: true, detail: 'Something went wrong on the server. Try again.' });
  }
}

/* ---------- how it is ---------- */

let version = null;
function runningVersion() {
  if (version === null) {
    try { version = readFileSync(new URL('../version.txt', import.meta.url), 'utf8').trim().slice(0, 40); } catch { version = 'unknown'; }
  }
  return version;
}

// The audit's table is asked after only when the daily check wants to know, so that a
// table that is slow to answer never holds up a recording.
async function health(auditToo) {
  const [copies, cases] = await Promise.all([copiesKept(), auditToo ? answering() : null]);
  return {
    ok: !!process.env.SPEECHMATICS_API_KEY,
    version: runningVersion(),
    region: REGION,
    model: MODEL_ID,
    // off, on or unknown. "on" means AWS would keep a copy of every transcript and
    // note; the drafting step refuses to work while it is.
    copiesKeptByAws: copies,
    ...(auditToo ? { audit: cases } : {})
  };
}

// For the tests: forget the site's key, as a new copy of this server would.
export function _forgetSiteKey() { siteKey = null; askedAt = 0; }
