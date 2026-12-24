/* Third molar tool - offline support.
   Bump CACHE and the pdf.js version with APP_VERSION, or installed browsers keep
   serving the old copy. site-check.js fails if the three disagree. */
const CACHE = "tm-v1-11-1-b";

const PAGE = "./";
const PICTURES = [
  "tooth-conical", "tooth-straight", "tooth-curved",
  "angulation-vertical", "angulation-mesioangular", "angulation-distoangular", "angulation-horizontal",
  "position-a", "position-b", "position-c",
  "space-class-i", "space-class-ii", "space-class-iii",
  "u-angulation-vertical", "u-angulation-mesioangular", "u-angulation-distoangular", "u-angulation-horizontal",
  "u-position-a", "u-position-b", "u-position-c",
  "sinus-separate", "sinus-close", "sinus-into",
];
const FONTS = [
  "source-serif-4-600", "source-serif-4-700",
  "ibm-plex-sans-400", "ibm-plex-sans-500", "ibm-plex-sans-600", "ibm-plex-sans-700",
  "ibm-plex-mono-400",
];
const EXTRAS = [
  "./pdf.js?v=1.11.1",
  ...PICTURES.map((n) => `./img/${n}.webp`),
  ...FONTS.map((n) => `/fonts/${n}.woff2`),
  "./apple-touch-icon.png",
  "/favicon-32.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      // The page must be saved. The rest are worth having but not worth failing
      // over: without a drawing its option still reads, and without the PDF
      // maker the summary still prints.
      .then((c) => c.add(PAGE).then(() => Promise.all(EXTRAS.map((u) => c.add(u).catch(() => null)))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches
      .keys()
      // Only tidy up THIS tool's old versions. Other tools share this origin and
      // own their own caches - deleting theirs breaks their offline support until
      // the user next opens them with a signal, which is exactly the situation
      // the offline support exists for. Without the prefix test this removes
      // sedation-*, la-* and asa-* on every deploy. The trailing hyphen matters:
      // "tm-" must not match the hub's "tma-" caches, and vice versa.
      .then((keys) =>
        Promise.all(
          keys.filter((k) => k.indexOf("tm-") === 0 && k !== CACHE).map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  if (url.origin !== self.location.origin) return;
  if (e.request.mode === "navigate") {
    // The tool itself, and nothing else in its folder. An icon opened in its own
    // tab, or a mistyped address, used to be saved as if it were the tool, and
    // opened in its place without a connection.
    const home = new URL(PAGE, self.location).pathname;
    if (url.pathname === home || url.pathname === home + "index.html") e.respondWith(openPage(e, PAGE));
    return;
  }
  e.respondWith(savedFirst(e.request));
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
