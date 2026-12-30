// middleware.js  (project root — Vercel Edge Middleware)
//
// Gates /ai-notes/, /implant/, /audit/ and /api/ only. Everything else on the
// site is untouched.
//
// /audit/ (the complication audit, gated 22 December 2026) is for the practice's
// account administrator only. Its cases live in the browser on the device, so
// on a shared surgery computer anyone who could open the page could read them;
// keeping the page to the admin keeps them to the clinician whose audit it is.
//
// /implant/ is gated more tightly than /ai-notes/: a valid session is not
// enough, the person behind it must be named in IMPLANT_USERS. The clinical
// figures in that tool are drafts, and until they are reviewed the clinical
// lead is the only one who should see them. If IMPLANT_USERS is unset the tool
// is closed to everybody, including him: an unset variable must never be the
// thing that opens a door.
//
// Returning undefined lets the request continue to its destination. This is the
// one behaviour to confirm on first deploy: if the five public tools 401 after
// deploying, the matcher is wrong — check it before anything else.
//
// Unauthenticated requests get a 401. Navigations get a 401 *with* an HTML
// sign-in form as the body, so site-check.js sees an unambiguous status code
// and a human sees somewhere to type. No separate login page to keep noindexed.
//
// "Signed in" means resolveSession in api/_store.mjs says so: a genuine cookie
// whose staff account is still active at the same epoch, or, while APP_USERS is
// still set (or there is no account store at all), a passcode-era cookie. The
// Node handlers ask the same question again with their own copy of the list.
//
// /ai-notes/admin/ is for admins only, and /ai-notes/setup/ is open: a
// colleague setting up their account has no session yet, and the invite token
// in the link is what lets them in (see api/account.mjs).

import { resolveSession, storeState, appUsersSet } from './api/_store.mjs';
import { readCookie } from './api/_session.mjs';

export const config = { matcher: ['/ai-notes/:path*', '/implant/:path*', '/audit/:path*', '/api/:path*'] };

// "AM, SM" -> ['AM','SM']. Case and spacing are the author's business, not the
// reader's, so both are normalised before comparing.
const allowedFrom = (value) =>
  String(value || '').split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);

// Pages that need more than a valid session.
const RESTRICTED = {
  '/implant/': {
    name: 'Implant Case Assessment',
    json: 'not_permitted',
    // Who signed in matters here, not just that someone did. The env var names
    // the people; unset means nobody.
    check: (session) => {
      const allowed = allowedFrom(process.env.IMPLANT_USERS);
      const who = String(session.who || '').toUpperCase();
      return allowed.length && who && allowed.indexOf(who) !== -1
        ? null
        : allowed.length ? 'This tool is not available to you at the moment.' : 'This tool is closed: no one is on its access list yet.';
    },
    blurb: 'It is a preview: every clinical figure in it is a draft awaiting review, so it is kept to its author until that review is done.'
  },
  '/audit/': {
    name: 'Complication Audit',
    json: 'not_permitted',
    check: (session) => (session.admin ? null : 'The audit is kept to the practice\u2019s account administrator.'),
    blurb: 'It shows one clinician\u2019s cases, which are stored on this device.'
  },
  '/ai-notes/admin/': {
    name: 'Staff accounts',
    json: 'not_permitted',
    check: (session) => (session.admin ? null : 'This page is for the practice\u2019s account administrator.'),
    blurb: 'Ask the practice owner if a colleague needs adding, or you need a new setup link.'
  }
};

// The bare path counts too. The matcher sends '/implant' (no slash) here and
// Vercel serves the same index.html for it, so checking only '/implant/...'
// let any signed-in clinician walk in by leaving the slash off.
// Always called with the NORMALISED path (see normalisePath).
const restrictionFor = (pathname) => {
  for (const prefix of Object.keys(RESTRICTED)) {
    if (pathname.indexOf(prefix) === 0 || pathname === prefix.slice(0, -1)) return RESTRICTED[prefix];
  }
  return null;
};

// Paths that must stay reachable without a session.
const OPEN_PATHS = new Set([
  '/api/auth',            // otherwise there is no way to ever log in
  '/api/account',         // account setup: the invite token is the key, and it
                          // is checked there (throttled, enumeration-safe)
  '/api/keepalive',       // called daily by Vercel's scheduler and the canary,
                          // neither of which has a session; reveals nothing
                          // (see api/keepalive.mjs)
  '/ai-notes/setup',      // the setup page: static, and the person using it
  '/ai-notes/setup/',     // cannot have a session yet
  '/ai-notes/setup/index.html',
  '/ai-notes/sw.js',      // service worker script; contains nothing, but registration
                          // must not depend on cookie freshness
  '/audit/sw.js',         // network-only worker that evicts the caching one the
                          // audit shipped with before it was gated; same reason
  '/implant/sw.js',       // the replacement worker: it exists to evict the caching
                          // one installed before the tool was gated, so it must be
                          // fetchable by a browser that has no session
  '/ai-notes/encoder.js'  // the Opus encoder (opus-recorder, MIT). A public
                          // library with nothing of ours in it; the AudioWorklet
                          // module fetch must not depend on cookie handling.
]);

/* The path as the file system will see it, for deciding which rules apply.
   Comparing the raw path let spellings of the same place past the
   restrictions: /%69mplant/, /IMPLANT/, /ai-notes//admin/, /ai-notes/%61dmin/.
   Decoded, repeated slashes collapsed, dot segments resolved, lower-cased.
   Null if it cannot be decoded at all. Used only to decide MORE checks, never
   fewer: the open paths are still matched on the raw path, exactly. */
function normalisePath(pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return null; }
  let resolved;
  try { resolved = new URL(decoded.replace(/\\/g, '/').replace(/\/{2,}/g, '/'), 'https://x.invalid').pathname; } catch { return null; }
  return resolved.toLowerCase();
}
const GUARDED = ['/ai-notes', '/implant', '/audit', '/api'];
const underGuard = (p) => GUARDED.some((g) => p === g || p.indexOf(g + '/') === 0);
// Encoded slashes, backslashes and dots, or a doubled slash: no page or route
// here has a use for them, and each is a way of making one path look like
// another. Refused outright under the gated prefixes.
const SUSPECT = /%2f|%5c|%2e|\\|\/\//i;

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow' };

export default async function middleware(request) {
  const url = new URL(request.url);
  const { pathname } = url;

  if (OPEN_PATHS.has(pathname)) return;

  const norm = normalisePath(pathname);
  if (norm === null || ((underGuard(norm) || underGuard(pathname.toLowerCase())) && SUSPECT.test(pathname))) {
    return new Response(JSON.stringify({ error: 'bad_path' }), { status: 400, headers: JSON_HEADERS });
  }

  // Deleting a transcription job must work even for a page whose session has
  // just ended: expired, or disabled from the admin page mid-consultation.
  // Otherwise the page's Clear cannot remove the job and the audio sits at
  // Speechmatics for a week, against the zero-retention claim. It needs the
  // job's ticket, which only this server can sign and which transcribe.mjs
  // checks; a ticket deletes a job and hands nobody anything.
  if (pathname === '/api/transcribe' && request.method === 'DELETE' &&
      /^[A-Za-z0-9_-]{4,64}$/.test(url.searchParams.get('jobId') || '') &&
      /^[a-f0-9]{64}$/.test(url.searchParams.get('ticket') || '')) return;

  const token = readCookie(request.headers.get('cookie'));
  const secret = process.env.SESSION_SECRET;
  const restricted = restrictionFor(norm);
  const wantsHtml = (request.headers.get('accept') || '').includes('text/html');
  const session = secret ? await resolveSession(secret, token) : null;

  if (session && !restricted) return;

  if (session && restricted) {
    const why = restricted.check(session);
    if (!why) return;
    // Signed in, but not this person (or the list is unset). A 403 says the
    // sign-in worked and the door is still shut, so nobody wastes an
    // afternoon retyping a password that was right all along.
    if (!wantsHtml) {
      return new Response(JSON.stringify({ error: restricted.json }), { status: 403, headers: JSON_HEADERS });
    }
    return new Response(deniedPage(restricted.name, why, restricted.blurb), {
      status: 403,
      headers: {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
        'x-robots-tag': 'noindex, nofollow',
        'referrer-policy': 'no-referrer',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; base-uri 'none'; frame-ancestors 'none'",
        'x-content-type-options': 'nosniff'
      }
    });
  }

  if (!wantsHtml) {
    return new Response(JSON.stringify({ error: 'unauthenticated' }), { status: 401, headers: JSON_HEADERS });
  }

  // Which sign-in forms to offer. No account store: the passcode form, exactly
  // as before accounts existed. A store: email and password, plus the
  // passcode form behind a link for as long as APP_USERS is set.
  const accounts = storeState() !== 'off';
  const passcodes = !accounts || appUsersSet();
  return new Response(challengePage(restricted ? restricted.name : 'AI Notes', { accounts, passcodes }), {
    status: 401,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'x-robots-tag': 'noindex, nofollow',
      'referrer-policy': 'no-referrer',
      // vercel.json headers do not reach this response: middleware short-circuits
      // before that layer. So the sign-in page, the one page carrying an inline
      // script and a password field, would otherwise be the only page on the
      // origin with no CSP at all. Set it here.
      'content-security-policy':
        "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; font-src 'self'; " +
        "connect-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'",
      'x-content-type-options': 'nosniff',
      'permissions-policy': 'microphone=(), camera=(), geolocation=()'
    }
  });
}

/* How the two gate pages look: the site's own type, colours and mark, with a way
   back to it. They were plain black on grey and a dead end (30 December 2026).
   Nothing here decides who gets in. */
const GATE_STYLE = `
  @font-face { font-family: "IBM Plex Sans"; font-weight: 400; font-display: swap; src: url("/fonts/ibm-plex-sans-400.woff2") format("woff2"); }
  @font-face { font-family: "IBM Plex Sans"; font-weight: 600; font-display: swap; src: url("/fonts/ibm-plex-sans-600.woff2") format("woff2"); }
  @font-face { font-family: "Source Serif 4"; font-weight: 700; font-display: swap; src: url("/fonts/source-serif-4-700.woff2") format("woff2"); }
  :root { color-scheme: light; }
  *, *::before, *::after { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; min-height: 100dvh; padding: 24px 16px;
    display: grid; grid-template-columns: minmax(0, 380px); place-content: center; gap: 18px;
    background: #F7F9FC; color: #0F2F63;
    font: 400 16px/1.55 "IBM Plex Sans", ui-sans-serif, -apple-system, "Segoe UI", sans-serif;
  }
  .brand { display: flex; align-items: center; gap: 10px; width: max-content; color: #0F2F63; text-decoration: none;
    font: 700 17px/1.2 "Source Serif 4", "Iowan Old Style", Georgia, serif; }
  .brand svg { width: 30px; height: 30px; display: block; }
  form, .card { width: 100%; margin: 0; background: #fff; border: 1px solid #D6DCE8; border-radius: 12px; padding: 24px 22px; }
  form[hidden] { display: none; }
  h1 { margin: 0 0 4px; font: 700 1.5rem/1.25 "Source Serif 4", "Iowan Old Style", Georgia, serif; }
  p { margin: 0 0 18px; font-size: .9375rem; color: #3F5A8A; }
  a { color: #1E4D9B; text-underline-offset: 2px; }
  a:focus-visible, button:focus-visible, input:focus-visible { outline: 2px solid #1E4D9B; outline-offset: 2px; border-radius: 6px; }
  .back { margin: 0; font-size: .875rem; }
  .back a { display: inline-block; padding: 8px 0; }`;
const GATE_BRAND = `<a class="brand" href="/" aria-label="Oral Surgery Assess, overview"><svg viewBox='0 0 100 100' xmlns='http://www.w3.org/2000/svg' aria-hidden='true' focusable='false'><rect width='100' height='100' rx='22' fill='#0F2F63'/><g transform='translate(-2.5 -3) scale(1.05)'><path fill='#FFFFFF' fill-rule='evenodd' d='M36.33 19.73 34.18 20.90 32.62 22.46 31.45 24.22 30.47 27.15 30.47 31.64 32.23 35.74 33.20 37.30 35.35 39.65 35.94 40.82 35.94 45.12 35.55 46.88 35.74 58.40 36.72 67.58 37.70 72.85 38.87 77.15 39.65 78.91 40.62 80.27 41.21 80.66 41.80 80.66 43.55 77.15 44.92 65.43 45.31 64.26 45.31 62.89 45.70 61.72 47.07 52.93 49.02 47.46 50.00 46.68 51.17 48.24 52.73 52.93 54.10 61.72 54.49 62.89 54.49 64.26 54.88 65.43 56.25 77.15 57.62 80.27 58.01 80.66 58.59 80.66 59.77 79.49 60.94 77.15 62.70 69.92 63.48 64.84 63.48 62.89 64.06 58.40 64.06 55.47 64.26 55.27 64.26 46.88 63.87 45.12 63.87 40.82 64.45 39.65 66.60 37.30 67.58 35.74 69.34 31.64 69.34 27.15 68.75 25.20 67.19 22.46 65.62 20.90 63.48 19.73 61.52 19.14 59.77 18.95 58.40 19.14 54.30 21.09 50.98 21.88 48.83 21.88 45.51 21.09 41.99 19.34 40.43 18.95 38.28 19.14Z'/></g></svg><span>Oral Surgery Assess</span></a>`;
const GATE_BACK = '<p class="back"><a href="/">Back to the other tools</a></p>';

function deniedPage(toolName, why, blurb) {
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${toolName}</title>
<style>${GATE_STYLE}
  .card h1 { margin-bottom: 8px; }
  .card p { margin-bottom: 10px; }
  .card p:last-child { margin-bottom: 0; }
</style>
</head>
<body>
${GATE_BRAND}
<div class="card">
  <h1>${toolName}</h1>
  <p>${why}</p>
  <p>${blurb}</p>
</div>
${GATE_BACK}
</body>
</html>`;
}

/* The sign-in page. Up to two forms: the account form (email and password)
   when there is an account store, and the passcode form when passcodes still
   work. With both, the passcode one sits behind a link, so nobody new is
   taught the old way in. */
function challengePage(toolName, { accounts = false, passcodes = true } = {}) {
  const accountForm = `
<form id="fa" autocomplete="on"${accounts ? '' : ' hidden'}>
  <h1>${toolName}</h1>
  <p>Sign in with your email and password.</p>
  <label for="em">Email</label>
  <input id="em" name="email" type="email" autocomplete="username" autocapitalize="off" autocorrect="off" spellcheck="false" required${accounts ? ' autofocus' : ''}>
  <label for="pw">Password</label>
  <input id="pw" name="password" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" enterkeyhint="go" required>
  <button id="ba" type="submit">Sign in</button>
  <p class="err" id="ea" role="status" aria-live="polite"></p>
  ${passcodes ? '<p class="alt"><a href="#" id="toP">Sign in with a passcode instead</a></p>' : ''}
</form>`;
  const passcodeForm = `
<form id="fp" autocomplete="off"${accounts ? ' hidden' : ''}>
  <h1>${toolName}</h1>
  <p>Enter the passcode to continue.</p>
  <label for="p">Passcode</label>
  <!-- No inputmode="numeric" here. It was set on the assumption of a numeric PIN,
       which forces iOS to show the number pad and makes a passphrase literally
       impossible to type. The passcode is a passphrase precisely because the
       per-instance throttle cannot stop a determined guesser at four digits, so
       the field has to accept a full keyboard.
       autocapitalize/autocorrect off: iOS would otherwise capitalise the first
       word and autocorrect the rest, silently altering what you typed. -->
  <input id="p" name="passcode" type="password"
         autocomplete="current-password"
         autocapitalize="off" autocorrect="off" spellcheck="false"
         enterkeyhint="go"
         required${accounts ? '' : ' autofocus'}>
  <button id="b" type="submit">Unlock</button>
  <p class="err" id="e" role="status" aria-live="polite"></p>
  ${accounts ? '<p class="alt"><a href="#" id="toA">Sign in with email and password</a></p>' : ''}
</form>`;
  return `<!doctype html>
<html lang="en-GB">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${toolName}</title>
<style>${GATE_STYLE}
  label { display: block; font-size: .875rem; font-weight: 600; margin-bottom: 6px; }
  input {
    width: 100%; min-height: 48px; padding: 10px 12px; font: inherit; font-size: 16px;
    border: 1.5px solid #C9D9F0; border-radius: 8px; background: #fff; color: inherit;
  }
  input + label { margin-top: 14px; }
  button {
    width: 100%; min-height: 48px; margin-top: 18px; padding: 10px 12px; font: inherit; font-weight: 600;
    border: 0; border-radius: 8px; background: #0F2F63; color: #fff; cursor: pointer;
  }
  button:disabled { opacity: .55; cursor: default; }
  .err { margin: 0; font-size: .875rem; color: #A11D2E; }
  .err:not(:empty) { margin-top: 14px; }
  .alt { margin: 14px 0 0; font-size: .875rem; }
</style>
</head>
<body>
${GATE_BRAND}
${accounts ? accountForm : ''}
${passcodes ? passcodeForm : ''}
${GATE_BACK}
<script>
  function $(id) { return document.getElementById(id); }
  function swap(show, hide) {
    $(hide).hidden = true; $(show).hidden = false;
    var first = $(show).querySelector('input'); if (first) first.focus();
  }
  if ($('toP')) $('toP').addEventListener('click', function (ev) { ev.preventDefault(); swap('fp', 'fa'); });
  if ($('toA')) $('toA').addEventListener('click', function (ev) { ev.preventDefault(); swap('fa', 'fp'); });

  // One sender for both forms. Distinguish the failure modes that are the
  // SERVER's: reporting "wrong password" for a server with nothing configured
  // sends you looking in the wrong place. The ones that are about what was
  // typed stay deliberately vague: which part was wrong is for nobody to know.
  async function send(form, button, out, payload, wrong) {
    button.disabled = true; out.textContent = '';
    try {
      var r = await fetch('/api/auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (r.ok) { location.reload(); return; }
      if (r.status === 429) {
        out.textContent = 'Too many attempts. Wait fifteen minutes and try again.';
      } else if (r.status === 500) {
        out.textContent = 'Not a problem with what you typed — sign-in is not set up on the server. Check SESSION_SECRET and APP_USERS or GLOBAL_CONFIG in Vercel (Production scope), then redeploy.';
      } else if (r.status === 503) {
        out.textContent = 'Sign-in is unavailable: the staff list could not be read. Try again in a minute.';
      } else if (r.status === 404 || r.status === 405) {
        out.textContent = 'The sign-in endpoint returned ' + r.status + '. The deployment may be mid-build.';
      } else {
        out.textContent = wrong;
      }
    } catch (err) {
      out.textContent = 'Could not reach the server. Check the connection.';
    }
    button.disabled = false;
  }

  if ($('fa')) $('fa').addEventListener('submit', function (ev) {
    ev.preventDefault();
    send($('fa'), $('ba'), $('ea'),
      { email: $('em').value, password: $('pw').value },
      'That email and password were not recognised.');
  });
  if ($('fp')) $('fp').addEventListener('submit', function (ev) {
    ev.preventDefault();
    send($('fp'), $('b'), $('e'), { passcode: $('p').value }, 'That passcode was not recognised.');
  });
</script>
</body>
</html>`;
}
