const CACHE = "tma-hub-v33";

/* Paths this worker must never handle: the gated tools, bare or slashed, and
   the API. site-check.js runs this worker against these paths, bare, slashed
   and deeper, and fails if it answers any of them. */
const SKIP = ["/ai-notes", "/implant", "/audit", "/api"];
const skipped = (path) => SKIP.some((p) => path === p || path.startsWith(p + "/"));

/* What the cache-first branch may store: the hub's own static files. */
const cacheableAsset = (path) =>
  /\.(png|ico|svg|webmanifest|woff2)$/.test(path);

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE).then((c) => c.add("/")).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      // Only tidy up THIS page's old versions. Every tool shares this origin and
      // owns its own cache - deleting theirs breaks their offline support until
      // the user next opens them with a signal, which is exactly the situation
      // the offline support exists for. The trailing hyphen matters: "tma-" must
      // not match the third molar tool's "tm-" caches, and vice versa.
      //
      // This does clear "tma-v1-4-*", the caches of the third molar tool that
      // used to live here. That is intended: those installs are not being
      // migrated, and the tool now serves itself from /third-molar/ on "tm-".
      //
      // It must also clear "tma-hub-v14" and earlier: those versions cached GET
      // /api/auth (a session record) and could hold a gated page under its bare
      // path. That is why v15 is a bump and not just an edit.
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.indexOf("tma-") === 0 && k !== CACHE).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  // AI Notes is never cached. This worker's scope is the whole origin, so a
  // navigation to /ai-notes/ lands here first and the network-first branch below
  // would put the page in the cache. /ai-notes/sw.js is network-only and scoped
  // more specifically, but it cannot help on the very first visit, before it has
  // installed. Returning without calling respondWith() hands the request back to
  // the browser untouched.
  //
  // This must stay the first statement in the handler. Do not move it below the
  // method check: a non-GET request falls through to the browser anyway, but a
  // future edit that reorders these would silently reopen the hole.
  //
  // The implant tool is gated the same way since 21 September 2026 and is
  // skipped for the same reason: a copy cached here would open without the
  // passcode, on any device that had signed in once.
  //
  // The bare paths count too. "/ai-notes" without the slash is a navigation the
  // browser can make (typed, bookmarked, redirected), and a startsWith("/ai-notes/")
  // test does not match it - so the signed-in page was being cached under that
  // key and opened offline without the passcode.
  //
  // /api/ is never touched either. Those responses are per-session and live:
  // GET /api/auth is a session record, and /api/transcribe?jobId= is polled until
  // it finishes. Cached here, the first would leave a "signed in" record on a
  // device promised to keep nothing, and the second would never complete.
  const url = new URL(e.request.url);
  const path = url.pathname;
  if (skipped(path)) return;

  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;

  // Videos go straight to the browser. A player asks for them a piece at a time,
  // which a saved copy cannot answer, and one opened in its own tab would
  // otherwise be saved whole, as if it were a page.
  if (/\.mp4$/.test(path)) return;

  // Each page under its own address: Overview, the leaflets, About, Terms and
  // Privacy, which have no worker of their own, and a tool on its very first
  // visit, before its own worker has installed. A page that was never saved is
  // left to the network: showing Overview in its place would look like the tool
  // had been replaced.
  if (e.request.mode === "navigate") {
    e.respondWith(openPage(e, path.replace(/index\.html$/, "")));
    return;
  }

  // The hub's own static files (icons, manifest, fonts), and nothing else.
  // Anything this list does not name - a script, an API, a data file - goes
  // straight to the browser, uncached. An allowlist, not a blocklist: a new
  // dynamic route must not become cacheable by default.
  if (cacheableAsset(path)) e.respondWith(savedFirst(e.request));
});

/* --- shared code: the same in every worker that keeps an offline copy -------
   site-check.js fails if one of them differs. */

/* How long to wait for the network before opening the saved copy. A practice
   Wi-Fi that is connected but not answering used to leave a blank page for as
   long as the browser cared to wait - over 45 seconds when measured on 24
   December 2026 - with a complete copy already on the device. */
const WAIT_MS = 2500;

/* Network first, so a working connection always gets the latest version. The
   saved copy steps in when the network fails, when the server is in trouble, or
   when the whole page has not arrived in time. */
function openPage(e, key) {
  let saving = null;
  const live = fetch(e.request).then((resp) => {
    // Only a good page is kept. A 404 or 500 - a bad deploy, a mistyped address -
    // would otherwise be pinned here until the next version.
    if (resp && resp.ok) {
      const copy = resp.clone();
      saving = caches.open(CACHE).then((c) => c.put(key, copy)).catch(() => {});
    }
    return resp;
  });
  // A slow answer is not wasted: it still replaces the saved copy, ready for the
  // next visit, after the page has opened from the old one.
  e.waitUntil(live.then(() => saving).catch(() => {}));
  return caches.open(CACHE).then((c) => c.match(key)).then((saved) => {
    if (!saved) return live;
    const whole = live
      .then((resp) => (resp.status >= 500 ? saved : Promise.resolve(saving).then(() => resp)))
      .catch(() => saved);
    const late = new Promise((done) => setTimeout(() => done(saved), WAIT_MS));
    return Promise.race([whole, late]);
  });
}

/* Saved copy first for the files a page asks for: fonts, icons, drawings. */
async function savedFirst(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const resp = await fetch(request);
  if (resp && resp.ok && resp.type === "basic") {
    const copy = resp.clone();
    caches.open(CACHE).then((c) => c.put(request, copy)).catch(() => {});
  }
  return resp;
}
/* --- end of shared code --- */
