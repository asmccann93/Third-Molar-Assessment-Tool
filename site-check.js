#!/usr/bin/env node
/**
 * oralsurgeryassess.com - site check
 *
 *   node site-check.js <site-root>            verify
 *   node site-check.js <site-root> --record   accept the current state as the baseline
 *
 * The hub at / and four tools share this origin, each a self-contained index.html
 * with its own service worker. Two failure modes have already bitten this site, and both are
 * silent - the app looks fine, the damage shows up later on someone's device:
 *
 *   1. index.html changes but the service worker CACHE name does not, so
 *      browsers keep serving the old copy from cache indefinitely.
 *   2. A page is deployed carrying an out-of-date switcher, so one tool
 *      disappears from the bar on that page only.
 *
 * This checks for both across the hub and all four tools.
 *
 * AI Notes is its owner's own tool. It has a card in the hub's Sign-in required
 * section, which is how he opens it, and no other public page names it or links to
 * it, at his request (check 4b). It is checked separately rather than being added to
 * TOOLS, because the other rules do not apply to it: it has no cache and must have
 * none, and it must stay out of the sitemap.
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const vm = require("vm");

const root = process.argv[2];
const record = process.argv.includes("--record");
/* CI compares cache bumps against git history instead, where the stored
   baseline is stale the moment anything is committed. */
const skipCache = process.argv.includes("--skip-cache");

if (!root) {
  console.error("usage: node site-check.js <site-root> [--record]");
  process.exit(2);
}

/* Each page: where it lives, and the link that should be marked as current. */
const TOOLS = [
  { name: "Overview", dir: ".", href: "/" },
  { name: "Third Molar", dir: "third-molar", href: "/third-molar/" },
  { name: "Sedation", dir: "sedation", href: "/sedation/" },
  { name: "Local Anaesthetic", dir: "local-anaesthetic", href: "/local-anaesthetic/" },
  { name: "ASA Assessment", dir: "asa-assessment", href: "/asa-assessment/" },
  { name: "Anticoagulants", dir: "anticoagulants", href: "/anticoagulants/" },
  { name: "MRONJ Risk", dir: "mronj", href: "/mronj/" },
  { name: "Endocarditis Prophylaxis", dir: "endocarditis", href: "/endocarditis/" },
  { name: "Problems After an Extraction", dir: "extraction-problems", href: "/extraction-problems/" },
];

/* Public pages that are not tools (22 December 2026): no offline worker, but the
   same bar and footer as everywhere else, listed in the sitemap, and covered by
   the public security headers. The leaflets and the videos have an entry in the
   bar (the videos since 30 December 2026); the others do not. */
const CONTENT = [
  { name: "Patient leaflets", dir: "aftercare", href: "/aftercare/" },
  { name: "Patient information videos", dir: "videos", href: "/videos/" },
  { name: "About the tools", dir: "about", href: "/about/" },
  { name: "Terms of use", dir: "terms", href: "/terms/" },
  { name: "Privacy", dir: "privacy", href: "/privacy/" },
];

/* The private tool. Not a member of TOOLS on purpose - see the header note.
   Its sw.js has no CACHE name because it caches nothing, which is the point,
   so the cache-bump rule does not apply to it and the reverse is asserted. */
const GATED = { name: "AI Notes", dir: "ai-notes", href: "/ai-notes/" };

const FINGERPRINTS = path.join(root, "site-fingerprints.json");
const problems = [];
const notes = [];

const read = (p) => (fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null);

/** Hash the page ignoring nothing: any byte change counts as a content change. */
const hash = (s) => crypto.createHash("sha256").update(s).digest("hex").slice(0, 16);

/* Source with comments removed. The AI Notes checks below search for the NAMES
   of forbidden APIs, and those names legitimately appear in the comments that
   explain why they are absent. Without this, the file's own documentation
   fails the check. */
const stripComments = (src) =>
  src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const cacheNameOf = (sw) => {
  // Either quote style: a worker that declared its cache with single quotes
  // used to read as having no cache at all, which is the wrong way round for
  // the tools that must not have one.
  const m = sw && sw.match(/CACHE\s*=\s*["']([^"']+)["']/);
  return m ? m[1] : null;
};

/* The switcher bar itself: the contents of <nav class="ostb">, with HTML
   comments removed. The link checks look ONLY here. They used to search the
   whole page, and the hub's cards carry the same hrefs, so a link could vanish
   from the hub's bar while the check stayed green. */
const navBar = (html) => {
  const m = html && html.replace(/<!--[\s\S]*?-->/g, "").match(/<nav class="ostb"[^>]*>([\s\S]*?)<\/nav>/);
  return m ? m[1] : null;
};
const barLinks = (bar, href) => bar.includes(`href="${href}"`);
const barCurrent = (bar) => {
  const m = bar.match(/href="([^"]+)"\s+aria-current="(?:page|true)"/);
  return m ? m[1] : null;
};

/* The bar (23 December 2026): every page carries the same one. It lists the
   public tools, the leaflets, the videos, and one "Sign-in tools" link to the hub's
   Sign-in required section, so a visitor is not offered three tools they
   cannot open and the bar fits on one line. The gated tools sit behind that
   link; on their own pages it is the link marked current. */
const SIGN_IN = "/#sign-in";
const BAR = TOOLS.map((t) => ({ name: t.name, href: t.href }))
  .concat([{ name: "Leaflets", href: "/aftercare/" }, { name: "Videos", href: "/videos/" }, { name: "Sign-in tools", href: SIGN_IN }]);
const GATED_HREFS = ["/ai-notes/", "/implant/", "/audit/"];
function checkBar(name, bar, currentHref) {
  if (!bar) { problems.push(`${name}: the switcher bar is missing.`); return; }
  for (const other of BAR) {
    if (!barLinks(bar, other.href)) {
      problems.push(`${name}: the switcher has no link to ${other.name} (${other.href}). That entry will vanish from the bar on this page only.`);
    }
  }
  for (const g of GATED_HREFS) {
    if (barLinks(bar, g)) problems.push(`${name}: the switcher links straight to ${g}. Sign-in tools are reached through ${SIGN_IN}, which keeps the bar short.`);
  }
  const links = (bar.match(/<a\b/g) || []).length - 1; // less the brand mark
  if (links !== BAR.length) problems.push(`${name}: the switcher has ${links} links besides the brand mark; it should have exactly ${BAR.length}.`);
  const marked = barCurrent(bar);
  if (currentHref && marked !== currentHref) problems.push(`${name}: aria-current is on "${marked}" but should be on "${currentHref}".`);
  if (!currentHref && marked) problems.push(`${name}: marks "${marked}" as current, but this page has no entry of its own.`);
}

const previous = fs.existsSync(FINGERPRINTS) ? JSON.parse(read(FINGERPRINTS)) : {};
const current = {};

for (const tool of TOOLS) {
  const dir = path.join(root, tool.dir);
  const indexPath = path.join(dir, "index.html");
  const swPath = path.join(dir, "sw.js");

  const index = read(indexPath);
  if (!index) {
    problems.push(`${tool.name}: no index.html at ${path.relative(root, indexPath)}`);
    continue;
  }
  const sw = read(swPath);
  const cache = cacheNameOf(sw);
  if (!cache) problems.push(`${tool.name}: could not read the CACHE name from sw.js`);

  current[tool.dir] = { hash: hash(index), cache };

  /* --- 1. content changed without a cache bump --- */
  const before = skipCache ? null : previous[tool.dir];
  if (before) {
    const changed = before.hash !== current[tool.dir].hash;
    const bumped = before.cache !== current[tool.dir].cache;
    if (changed && !bumped) {
      problems.push(
        `${tool.name}: index.html changed but the cache name is still "${cache}". ` +
          `Installed browsers will keep serving the old page. Bump it in ${tool.dir}/sw.js.`
      );
    }
    if (changed && bumped) notes.push(`${tool.name}: content changed, cache bumped to "${cache}"`);
    if (!changed && bumped) notes.push(`${tool.name}: cache bumped to "${cache}" with no content change`);
  }

  /* --- 2. switcher completeness and current-page marking --- */
  checkBar(tool.name, navBar(index), tool.href);
  if (!/ostbFit|ostb-fit/.test(index)) problems.push(`${tool.name}: the bar has no script to bring the current tool into view on a phone.`);
}

/* --- 2a. one way of opening the saved copy ----------------------------------
   Every worker that keeps an offline copy carries the same code for it (24
   December 2026). Copied rather than imported, like everything else the tools
   share, so the copies have to be checked against each other. What the code does
   is tested in a browser, by tests/offline.cjs. */
const SHARED_SW = /\/\* --- shared code[\s\S]*?\/\* --- end of shared code --- \*\//;
const sharedSw = [];
for (const tool of TOOLS) {
  const sw = read(path.join(root, tool.dir, "sw.js")) || "";
  const block = (sw.match(SHARED_SW) || [])[0];
  if (!block) { problems.push(`${tool.name}: sw.js does not carry the shared code for opening the saved copy, so it goes blank when the connection is up but not answering.`); continue; }
  if (!/respondWith\(openPage\(/.test(sw.replace(block, ""))) problems.push(`${tool.name}: sw.js carries the shared code but does not open its page with it.`);
  sharedSw.push([tool.name, hash(block)]);
}
const oddSw = sharedSw.filter(([, h]) => h !== sharedSw[0][1]).map(([name]) => name);
if (oddSw.length) problems.push(`The shared code in sw.js is not the same in ${oddSw.join(", ")} as in ${sharedSw[0][0]}.`);

/* --- 2b. the third molar page stays light, and works offline in full --------
   Until 24 December 2026 its drawings and its PDF maker were embedded in the
   page: 1.7 MB to download and read before the first question, and a second
   copy fetched for offline use. They are files now, so the things that can go
   wrong are the page growing back, and the offline list naming a file that is
   not there or belongs to another release. */
{
  const dir = path.join(root, "third-molar");
  const page = read(path.join(dir, "index.html")) || "";
  const worker = read(path.join(dir, "sw.js")) || "";
  const kb = Math.round(Buffer.byteLength(page) / 1024);
  if (kb > 400) problems.push(`Third Molar: index.html is ${kb} KB (limit 400). Everything in it is downloaded and read before the first question appears.`);
  if (/data:image\/[a-z]+;base64,[A-Za-z0-9+/]{4000}/.test(page)) problems.push(`Third Molar: a drawing is embedded in index.html. Save it in third-molar/img/ and refer to it by name.`);
  let list = null;
  try {
    list = new Function("self", `${worker}\n;return { EXTRAS, CACHE };`)({ addEventListener() {} });
  } catch (e) {
    problems.push(`Third Molar: could not read the offline list from sw.js (${e.message}).`);
  }
  if (list) {
    const files = list.EXTRAS.map((u) => u.split("?")[0]);
    for (const f of files) {
      const at = f.startsWith("/") ? path.join(root, f) : path.join(dir, f);
      if (!fs.existsSync(at)) problems.push(`Third Molar: sw.js saves ${f} for offline use, but there is no such file.`);
    }
    for (const f of fs.existsSync(path.join(dir, "img")) ? fs.readdirSync(path.join(dir, "img")) : []) {
      if (f.endsWith(".webp") && !files.includes(`./img/${f}`)) problems.push(`Third Molar: img/${f} is not in the offline list in sw.js, so it is missing without a connection.`);
    }
    const v = ((list.EXTRAS.find((u) => u.includes("pdf.js")) || "").match(/[?&]v=([\d.]+)/) || [])[1];
    if (!v || !page.includes(`"${v}"`)) problems.push(`Third Molar: sw.js saves pdf.js for version ${v || "(none)"}, which is not the version of index.html.`);
    if (v && !list.CACHE.startsWith(`tm-v${v.replace(/\./g, "-")}`)) problems.push(`Third Molar: the cache is "${list.CACHE}" but the PDF maker it saves is for ${v}.`);
  }
}

/* --- 3. the private tool ---------------------------------------------------
   Absent is fine: this script still has to run against trees from before AI
   Notes existed, and against the four public tools on their own. Present means
   fully checked. */
const gatedIndexPath = path.join(root, GATED.dir, "index.html");
const gatedIndex = read(gatedIndexPath);

if (!gatedIndex) {
  notes.push(`${GATED.name}: not present in this tree, skipped`);
} else {
  current[GATED.dir] = { hash: hash(gatedIndex), cache: null };

  /* 3a. The same bar as everywhere, with Sign-in tools marked current. */
  checkBar(GATED.name, navBar(gatedIndex), SIGN_IN);

  /* 3b. It must persist nothing. The other tools are checked for HAVING a cache;
     this one is checked for having none. An offline-first cache on a page that
     must keep nothing is the whole risk this tool was designed around. */
  const gatedSwRaw = read(path.join(root, GATED.dir, "sw.js"));
  const gatedSw = gatedSwRaw && stripComments(gatedSwRaw);
  if (!gatedSwRaw) {
    problems.push(`${GATED.name}: sw.js is missing. Without it the hub worker at scope "/" claims this path and will cache the page.`);
  } else {
    if (cacheNameOf(gatedSw)) {
      problems.push(`${GATED.name}: sw.js declares a CACHE name. This worker must be network-only.`);
    }
    if (/caches\s*\.\s*(open|match|keys|delete)/.test(gatedSw)) {
      problems.push(`${GATED.name}: sw.js uses the Cache API. This worker must store nothing.`);
    }
    if (/respondWith/.test(gatedSw)) {
      problems.push(`${GATED.name}: sw.js calls respondWith. It must hand every request straight back to the browser.`);
    }
  }

  /* 3c. No browser storage of any kind on the page itself. */
  const gatedCode = stripComments(gatedIndex);
  const storage = ["localStorage", "sessionStorage", "indexedDB"].filter((api) =>
    new RegExp(`\\b${api}\\b`).test(gatedCode)
  );
  for (const api of storage) {
    problems.push(`${GATED.name}: index.html references ${api}. Nothing may be persisted.`);
  }
}

/* --- 3d. and it must not be in the sitemap --------------------------------- */
const sitemap = read(path.join(root, "sitemap.xml"));
if (sitemap && sitemap.includes(GATED.dir)) {
  problems.push(
    `sitemap.xml lists ${GATED.href}. That tool is private - submitting it to ` +
      `search engines is the opposite of what the 401 and the noindex header are for.`
  );
}

/* --- 4. the hub section the Sign-in tools link points at ----------------------
   Since 23 December 2026 no bar links to a gated tool directly; they are all
   reached through the hub's Sign-in required section, so it must exist. */
{
  const hubHtml = read(path.join(root, "index.html")) || "";
  if (!/id="sign-in"/.test(hubHtml.replace(/<!--[\s\S]*?-->/g, ""))) {
    problems.push(`Hub: has no element with id="sign-in", so every bar's Sign-in tools link lands at the top of the page.`);
  }
}

const AUTHORS_OWN = [{ name: "Implant", dir: "implant", href: "/implant/", gate: "IMPLANT_USERS" }];

/* Gated tools whose purpose is to keep records in the browser (22 December
   2026: the complication audit). Unlike AI Notes and the implant tool they
   DO use local storage, by design, so that rule does not apply; everything else
   about a gated page does. */
const SIGNED_IN = [{ name: "Complication Audit", dir: "audit", href: "/audit/" }];

/* --- 3e. the hub's worker must not cache a gated tool, or the API -------------
   Its scope is the whole origin, so on the very first visit to a gated page,
   before that page's own worker has installed, the hub worker is the one that
   sees the request. Unless it steps aside, the signed-in page goes into its
   cache and opens without the passcode from then on. It skipped AI Notes; it
   did not skip the implant tool until 21 September 2026.

   This used to be a text search for startsWith("/ai-notes/"), which passed
   while the bare path "/ai-notes" and every /api/ request (a GET /api/auth
   session record among them) were still being cached. It now RUNS
   the worker in a sandbox with fake caches and a fake network, fires fetch
   events at it, and asserts on what it actually does. */
const ORIGIN = "https://oralsurgeryassess.com";
async function checkHubWorker() {
  const src = read(path.join(root, "sw.js"));
  if (!src) { problems.push("Hub sw.js is missing."); return; }
  const hubCache = cacheNameOf(src);

  const handlers = {};
  const puts = [];
  const deleted = [];
  let keys = [];
  const cacheObj = (name) => ({
    put: async (req) => { puts.push(`${name} ${req.url || req}`); },
    add: async () => {}, addAll: async () => {}, match: async () => undefined,
  });
  const caches = {
    open: async (name) => cacheObj(name),
    match: async () => undefined,
    keys: async () => keys.slice(),
    delete: async (k) => { deleted.push(k); return true; },
  };
  const response = (url) => {
    const same = new URL(url).origin === ORIGIN;
    return { ok: same, status: same ? 200 : 0, type: same ? "basic" : "opaque", url, clone() { return this; } };
  };
  const self = {
    addEventListener: (type, fn) => { handlers[type] = fn; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
    location: new URL(ORIGIN + "/sw.js"),
    caches,
  };
  try {
    vm.runInNewContext(src, {
      self, caches, fetch: async (req) => response(req.url || String(req)),
      URL, Response, Request, Headers, Promise, console, setTimeout,
    }, { timeout: 2000 });
  } catch (err) {
    problems.push(`Hub sw.js could not be run for checking: ${err.message}`);
    return;
  }
  if (!handlers.fetch) { problems.push("Hub sw.js registers no fetch handler."); return; }
  const settle = () => new Promise((r) => setImmediate(r));

  /* One request through the handler: did it answer, and what did it store? */
  async function fire(url, mode) {
    const before = puts.length;
    let responded = null;
    const event = {
      request: { url, method: "GET", mode, headers: new Headers() },
      respondWith: (p) => { responded = Promise.resolve(p); },
      waitUntil: () => {},
    };
    handlers.fetch(event);
    if (responded) await responded.catch(() => {});
    for (let i = 0; i < 5; i++) await settle();
    return { responded: !!responded, stored: puts.slice(before) };
  }

  /* Must be left entirely to the browser: every gated tool, bare, slashed and
     deeper (a .png under it included, which the asset rule would otherwise
     take), and the whole of /api/. As a navigation and as a subresource. */
  const hands_off = [];
  for (const gated of [GATED].concat(AUTHORS_OWN, SIGNED_IN)) {
    const bare = gated.href.replace(/\/$/, "");
    hands_off.push(bare, gated.href, gated.href + "index.html", gated.href + "icon.png", bare + "?x=1");
  }
  hands_off.push("/ai-notes/setup/", "/ai-notes/admin/", "/ai-notes/admin/model-check/");
  hands_off.push("/api", "/api/", "/api/auth", "/api/account", "/api/users", "/api/pass", "/api/checklist?type=endo", "/api/x.png");
  // a video: a player asks for it in pieces, and it must never be saved as a page
  hands_off.push("/videos/any.mp4");
  const handled = [];
  for (const p of hands_off) {
    const modes = [];
    for (const mode of ["navigate", "cors", "no-cors"]) {
      const r = await fire(ORIGIN + p, mode);
      if (r.responded || r.stored.length) modes.push(mode + (r.stored.length ? ", cached" : ""));
    }
    if (modes.length) handled.push(`${p} (${modes.join("; ")})`);
  }
  if (handled.length) {
    problems.push(
      `Hub sw.js handles requests it must leave alone: ${handled.join(", ")}. ` +
        `It must return before respondWith() for the gated tools, bare or slashed, for /api/ and for videos: ` +
        `a cached gated page opens without the passcode, and a cached API answer is a stale session.`
    );
  }

  /* The cache-first branch stores the hub's static files only: not an
     arbitrary same-origin route, not another origin. */
  for (const u of [ORIGIN + "/some-route?x=1", ORIGIN + "/data.json", "https://example.com/font.woff2"]) {
    const r = await fire(u, "no-cors");
    if (r.stored.length) problems.push(`Hub sw.js caches ${u}. The cache-first branch may only keep the hub's own static files.`);
  }

  /* And it still does its job, or the checks above prove nothing. */
  const home = await fire(ORIGIN + "/", "navigate");
  if (!home.responded || !home.stored.length) problems.push("Hub sw.js no longer caches the hub page on a navigation to /. The hub has lost its offline copy.");
  const icon = await fire(ORIGIN + "/icon-192.png", "no-cors");
  if (!icon.responded || !icon.stored.length) problems.push("Hub sw.js no longer caches /icon-192.png. The hub's static assets have lost their offline copy.");

  /* Activation clears every older hub cache (older ones may hold a cached
     /api/auth or a gated page) and nobody else's. */
  if (handlers.activate && hubCache) {
    keys = ["tma-hub-v1", "tma-hub-v14", hubCache, "tm-v1-4-25-g", "sedation-v11", "la-v0-14-2-i", "asa-v14", "anticoag-v0-1-0", "mronj-v0-1-0", "endo-v1", "xprob-v1", "audit-v0-1-0"];
    let done = null;
    handlers.activate({ waitUntil: (p) => { done = Promise.resolve(p); } });
    if (done) await done.catch(() => {});
    for (let i = 0; i < 5; i++) await settle();
    for (const k of keys) {
      const hubOld = k.indexOf("tma-hub-") === 0 && k !== hubCache;
      if (hubOld && !deleted.includes(k)) problems.push(`Hub sw.js does not delete the old cache "${k}" on activation.`);
      if (!hubOld && deleted.includes(k)) problems.push(`Hub sw.js deletes "${k}" on activation. It may only clear its own old versions.`);
    }
  } else {
    problems.push("Hub sw.js registers no activate handler, so old hub caches are never cleared.");
  }
}

/* --- 4a. the 404 page carries the same bar -----------------------------------
   It is a page a colleague reaches by mistyping a URL, which is exactly when a
   complete bar is worth having, and nothing checked it until 20 September 2026
   (it had been missing AI Notes since 2 September). */
const notFound = read(path.join(root, "404.html"));
const notFoundBar = navBar(notFound);
if (notFound && !notFoundBar) problems.push(`404.html: the switcher bar is missing.`);
if (notFoundBar) checkBar("404.html", notFoundBar, null);

/* --- 4b. the sign-in tools' cards on the hub, and AI Notes nowhere else ---------
   All three have a card in the hub's Sign-in required section, where every bar's
   Sign-in tools link lands. A card gives the tool's name and no description: their
   owner is the only one who uses them, and he asked for that on 2 January 2027. Whose
   patients the implant tool is for is said at the top of its own page (check 5).
   AI Notes is for its owner's own use. On 31 December 2026 he asked for every mention
   of it to go, and the next day for its card to come back, so that he can see it and
   open it. So the card is there and nothing else is: not in the notice at the foot of
   the hub, and not on any other public page. The privacy page is the exception. A
   recording is sent away when he uses it, and that is the page that says so. */
const hub = read(path.join(root, "index.html"));
// HTML comments removed first, as check 5 does for the robots tag: a card that
// has been commented out is not a card, and commenting a block out is the
// obvious way to roll something back in a repo edited through the web UI.
const hubLive = hub ? hub.replace(/<!--[\s\S]*?-->/g, "") : null;
function hubCard(href) {
  const m = hubLive && hubLive.match(new RegExp(`<a class="tool" href="${href}"[\\s\\S]*?<\\/a>`));
  return m ? m[0] : null;
}
{
  const videoPages = path.join(root, "videos");
  const own = fs.existsSync(videoPages) ? fs.readdirSync(videoPages).filter((d) => fs.existsSync(path.join(videoPages, d, "index.html"))) : [];
  const pages = TOOLS.concat(CONTENT).filter((p) => p.dir !== "privacy").map((p) => [p.name, path.join(root, p.dir, "index.html")])
    .concat(own.map((d) => [`Video page /videos/${d}/`, path.join(videoPages, d, "index.html")]), [["404.html", path.join(root, "404.html")]]);
  const card = hubCard(GATED.href) || "";
  const signIn = hubLive ? hubLive.slice(hubLive.indexOf('id="sign-in"')) : "";
  if (hub && (!card || !signIn.slice(0, signIn.indexOf("</ul>")).includes(card))) {
    problems.push(`${GATED.name}: has no card in the hub's Sign-in required section. That is how its owner opens it.`);
  }
  for (const t of [GATED].concat(AUTHORS_OWN, SIGNED_IN)) {
    if (/tool-desc/.test(hubCard(t.href) || "")) problems.push(`${t.name}: its card on the hub has a description. Its owner asked for the name alone.`);
  }
  for (const [name, file] of pages) {
    const live = stripComments((read(file) || "").replace(/<!--[\s\S]*?-->/g, "").replace(card, ""));
    if (/ai[\s-]*notes/i.test(live)) problems.push(`${name}: mentions ${GATED.name}. It is its owner's own tool: apart from its card on the hub, he asked for no public page to name it or link to it. The privacy page is the only exception.`);
  }
}

/* --- 5. its author's own tools -----------------------------------------------
   The implant tool was a preview until January 2027. Its author now uses it for
   his own patients, and it is for nobody else: software that checks the size of
   an implant is likely to be a medical device, and what lets one dentist make
   and use his own is that it goes to no one else. So it stays GATED: signed in,
   and a name on its own list. Absent is fine. Present means: noindex on, out of
   the sitemap, gated in middleware.js with its own list, headers in vercel.json,
   NO offline cache, nothing stored, a complete bar of its own, a card on the hub,
   and the words on its own page that say whose patients it is for.
   Opening it to other dentists is not a matter of moving the entry into TOOLS:
   see implant/README.md. */
for (const tool of AUTHORS_OWN) {
  const index = read(path.join(root, tool.dir, "index.html"));
  if (!index) { notes.push(`${tool.name}: not present in this tree, skipped`); continue; }
  // HTML comments removed first: a robots tag that has been commented out is not a robots tag.
  const live = index.replace(/<!--[\s\S]*?-->/g, "");
  if (!/<meta name="robots" content="noindex/.test(live)) {
    problems.push(`${tool.name}: has no noindex meta tag. It is its author's own tool and is not offered to anyone.`);
  }
  if (sitemap && sitemap.includes(tool.href)) {
    problems.push(`${tool.name}: is its author's own tool but listed in sitemap.xml.`);
  }
  /* Gated since 20 September 2026, so it is checked the way AI Notes is: it
     must keep NO offline copy. A cached page opens without the passcode on any
     device that signed in once, which would quietly undo the gate. */
  const swRaw = read(path.join(root, tool.dir, "sw.js"));
  const sw = swRaw && stripComments(swRaw);
  if (!swRaw) {
    problems.push(`${tool.name}: sw.js is missing. Without it the hub worker at scope "/" claims this path and will cache the page.`);
  } else {
    if (cacheNameOf(sw)) problems.push(`${tool.name}: sw.js declares a CACHE name. While the tool is gated this worker must be network-only.`);
    if (/respondWith/.test(sw)) problems.push(`${tool.name}: sw.js calls respondWith. It must hand every request straight back to the browser.`);
    if (/caches\s*\.\s*(open|match|put|add)/.test(sw)) problems.push(`${tool.name}: sw.js fills a cache. While the tool is gated it may only delete.`);
  }
  // And the gate itself: the matcher is the only thing standing in front of it.
  const mw = read(path.join(root, "middleware.js"));
  if (mw) {
    if (!mw.includes(`'${tool.href}:path*'`)) {
      problems.push(`${tool.name}: middleware.js does not gate ${tool.href}. It would be open to anyone with the link.`);
    }
    if (!mw.includes(tool.gate)) {
      problems.push(`${tool.name}: middleware.js no longer names ${tool.gate}, so nothing restricts which signed-in person may open it.`);
    }
  }
  const headers = read(path.join(root, "vercel.json"));
  if (headers && !headers.includes(`"/implant/:path*"`)) {
    problems.push(`${tool.name}: vercel.json has no header block for ${tool.href}; the gated page would be cacheable and indexable by header.`);
  }

  const code = stripComments(index);
  for (const api of ["localStorage", "sessionStorage", "indexedDB"]) {
    if (new RegExp(`\\b${api}\\b`).test(code)) problems.push(`${tool.name}: index.html references ${api}. It promises to store nothing.`);
  }
  checkBar(tool.name, navBar(index), SIGN_IN);
  // Whose patients it is for, where he sees it each time, and the scan viewer's state
  // beside it: the page fills that in from VIEWER_CHECKED, which is empty or a date.
  const banner = live.match(/<div class="own"[^>]*>([\s\S]*?)<\/div>/);
  if (!banner || !/own patients only/i.test(banner[1]) || !/id="viewer-state"/.test(banner[1])) {
    problems.push(`${tool.name}: no longer says at the top of the page whose patients it is for, and whether its scan viewer has been checked.`);
  }
  const checked = code.match(/var VIEWER_CHECKED = "([^"]*)";/);
  if (!checked || (checked[1] && !/^\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d$/.test(checked[1]))) {
    problems.push(`${tool.name}: VIEWER_CHECKED must be empty, or the date the scan viewer was compared with CS 3D Imaging.`);
  }
  const card = hubCard(tool.href);
  if (hub && !card) {
    problems.push(`${tool.name}: has no card on the hub. It is in the bar only, which scrolls out of sight on a phone.`);
  } else if (card && !/Sign-in required/.test(card)) {
    problems.push(`${tool.name}: its hub card does not say a sign-in is required, so the passcode prompt will look like a fault.`);
  }
  notes.push(`${tool.name}: its author's own, gated (noindex, not in the sitemap, no offline copy, reached from every bar through Sign-in tools; scan viewer ${checked && checked[1] ? "checked " + checked[1] : "not checked yet"})`);
}

/* --- 5b. gated tools that keep records on the device ---------------------------
   Gated exactly like the implant tool (middleware matcher and its own restriction,
   noindex, out of the sitemap, robots, a gated header block, NO offline copy of
   the page, a complete bar, linked from every other bar, a hub card that says
   a sign-in is needed, and not in the public footer). Local storage is allowed:
   it is what the tool is for, and the page says the cases stay on the device. */
for (const tool of SIGNED_IN) {
  const index = read(path.join(root, tool.dir, "index.html"));
  if (!index) { notes.push(`${tool.name}: not present in this tree, skipped`); continue; }
  const live = index.replace(/<!--[\s\S]*?-->/g, "");
  if (!/<meta name="robots" content="noindex/.test(live)) problems.push(`${tool.name}: is gated but has no noindex meta tag.`);
  if (sitemap && sitemap.includes(tool.href)) problems.push(`${tool.name}: is gated but listed in sitemap.xml.`);
  const robots = read(path.join(root, "robots.txt")) || "";
  if (!robots.includes(`Disallow: ${tool.href}`)) problems.push(`${tool.name}: robots.txt does not disallow ${tool.href}.`);
  const swRaw = read(path.join(root, tool.dir, "sw.js"));
  const sw = swRaw && stripComments(swRaw);
  if (!swRaw) {
    problems.push(`${tool.name}: sw.js is missing. Without it the hub worker at scope "/" claims this path and will cache the page.`);
  } else {
    if (cacheNameOf(sw)) problems.push(`${tool.name}: sw.js declares a CACHE name. While the tool is gated this worker must be network-only.`);
    if (/respondWith/.test(sw)) problems.push(`${tool.name}: sw.js calls respondWith. It must hand every request straight back to the browser.`);
    if (/caches\s*\.\s*(open|match|put|add)/.test(sw)) problems.push(`${tool.name}: sw.js fills a cache. While the tool is gated it may only delete.`);
  }
  const mw = read(path.join(root, "middleware.js")) || "";
  if (!mw.includes(`'${tool.href}:path*'`)) problems.push(`${tool.name}: middleware.js does not gate ${tool.href}. It would be open to anyone with the link.`);
  if (!mw.includes(`'${tool.href}': {`)) problems.push(`${tool.name}: middleware.js has no restriction for ${tool.href}, so any signed-in colleague could open it.`);
  if (!mw.includes(`'${tool.href}sw.js'`)) problems.push(`${tool.name}: middleware.js does not leave ${tool.href}sw.js open, so a browser holding the old caching worker cannot fetch the one that clears it.`);
  let rules = [];
  try { rules = JSON.parse(read(path.join(root, "vercel.json")) || "{}").headers || []; } catch { /* reported by Vercel */ }
  const own = rules.find((h) => h.source === `${tool.href}:path*`);
  const val = (k) => ((own && own.headers.find((h) => h.key.toLowerCase() === k)) || {}).value || "";
  if (!own) problems.push(`${tool.name}: vercel.json has no header block for ${tool.href}:path*.`);
  else {
    if (!/noindex/.test(val("x-robots-tag"))) problems.push(`${tool.name}: its vercel.json block does not send X-Robots-Tag: noindex.`);
    if (!/no-store/.test(val("cache-control"))) problems.push(`${tool.name}: its vercel.json block does not send Cache-Control: no-store.`);
  }
  if (rules.some((h) => h.source !== `${tool.href}:path*` && h.source.includes(tool.dir))) {
    problems.push(`${tool.name}: another vercel.json block also matches ${tool.href}; the public headers must not apply to a gated page.`);
  }
  checkBar(tool.name, navBar(index), SIGN_IN);
  const card = hubCard(tool.href);
  if (hub && !card) problems.push(`${tool.name}: has no card on the hub.`);
  else if (card && !/Sign-in required/.test(card)) problems.push(`${tool.name}: its hub card does not say a sign-in is required.`);
  if (hubLive) {
    const body = (hubLive.split("<main")[1] || "");
    const chairside = (body.split('Sign-in required</h2>')[0] || "");
    if (chairside.includes(`href="${tool.href}"`)) problems.push(`${tool.name}: is listed among the public tools on the hub, not under Sign-in required.`);
  }
  for (const page of TOOLS.concat([{ name: "404.html", dir: "." }])) {
    const html = read(page.dir === "." ? path.join(root, "404.html") : path.join(root, page.dir, "index.html"));
    const foot = html && (html.match(/<footer class="osft">[\s\S]*?<\/footer>/) || [""])[0];
    if (foot && foot.includes(`href="${tool.href}"`)) problems.push(`${page.name}: its footer links to ${tool.name}, a gated tool. The footer lists the public tools only.`);
  }
  notes.push(`${tool.name}: gated to the admin (noindex, not in the sitemap, no offline copy of the page, records kept on the device)`);
}

/* --- 6. utility pages under the gated tool ------------------------------------
   Staff accounts (25 September 2026) added two pages that are not tools: the
   admin page, where the owner adds and removes staff, and the setup page a
   colleague opens once from their setup link. They must never look like
   tools: not in any switcher, not on the hub, not in the sitemap, noindex.
   Setup is reachable WITHOUT a session (its visitor has none yet), so it
   carries the stricter rules: nothing loaded from anywhere but this origin,
   nothing stored. Absent is fine (older trees); present means fully checked. */
const UTILITY = [
  { name: "Staff accounts", dir: "ai-notes/admin", href: "/ai-notes/admin/", gate: "admin" },
  // Under the staff page's own gate and headers: both match everything below it.
  { name: "Model check", dir: "ai-notes/admin/model-check", href: "/ai-notes/admin/model-check/", gate: "admin", under: "/ai-notes/admin/" },
  { name: "Account setup", dir: "ai-notes/setup", href: "/ai-notes/setup/", gate: "open" },
];
{
  const mw = read(path.join(root, "middleware.js")) || "";
  const headers = read(path.join(root, "vercel.json")) || "";
  let headerRules = [];
  try { headerRules = JSON.parse(headers).headers || []; } catch { /* reported by Vercel, not here */ }
  const allBars = TOOLS.concat([GATED], AUTHORS_OWN, SIGNED_IN).map((t) => ({ name: t.name, bar: navBar(read(path.join(root, t.dir, "index.html"))) }))
    .concat([{ name: "404.html", bar: notFoundBar }]);
  for (const page of UTILITY) {
    const index = read(path.join(root, page.dir, "index.html"));
    if (!index) { notes.push(`${page.name}: not present in this tree, skipped`); continue; }
    const live = index.replace(/<!--[\s\S]*?-->/g, "");
    if (!/<meta name="robots" content="noindex/.test(live)) problems.push(`${page.name}: has no noindex meta tag.`);
    if (sitemap && sitemap.includes(page.href)) problems.push(`${page.name}: is listed in sitemap.xml.`);
    if (navBar(index)) problems.push(`${page.name}: carries the tool switcher bar. It is a utility page, not a tool.`);
    for (const { name, bar } of allBars) {
      if (bar && bar.includes(`href="${page.href}`)) problems.push(`${name}: the switcher links to ${page.name} (${page.href}). Utility pages stay out of the bar.`);
    }
    if (hubLive && hubLive.includes(`href="${page.href}`)) problems.push(`Hub: links to ${page.name} (${page.href}). Utility pages stay off the hub.`);
    const code = stripComments(index);
    for (const api of ["localStorage", "sessionStorage", "indexedDB"]) {
      if (new RegExp(`\\b${api}\\b`).test(code)) problems.push(`${page.name}: index.html references ${api}. It must store nothing in the browser.`);
    }
    if (/serviceWorker\s*\.\s*register/.test(code)) problems.push(`${page.name}: registers a service worker. It must not.`);
    // Everything from this origin: a script, stylesheet or image from anywhere
    // else would see (or could alter) a page holding a password and a secret.
    const external = live.match(/\b(?:src|href|action)\s*=\s*["'](?:https?:)?\/\/[^"']*/gi);
    if (external) problems.push(`${page.name}: loads or links to another origin (${external.join(", ")}). It may use this origin only.`);
    const covers = page.under || page.href;
    const rule = headerRules.find((h) => h.source === `${covers}:path*`);
    const value = (k) => ((rule && rule.headers.find((h) => h.key.toLowerCase() === k)) || {}).value || "";
    if (!rule) {
      problems.push(`${page.name}: vercel.json has no header block for ${covers}:path*.`);
    } else {
      if (!/noindex/.test(value("x-robots-tag"))) problems.push(`${page.name}: its vercel.json block does not send X-Robots-Tag: noindex.`);
      if (!/no-store/.test(value("cache-control"))) problems.push(`${page.name}: its vercel.json block does not send Cache-Control: no-store.`);
      const csp = value("content-security-policy");
      if (!/frame-ancestors 'none'/.test(csp) || !/default-src 'none'/.test(csp) || /https?:/.test(csp)) {
        problems.push(`${page.name}: its CSP must be default-src 'none', allow no other origin, and set frame-ancestors 'none'.`);
      }
      // Vercel applies every matching block, the LAST one winning on a shared
      // header name. This block must come after the /ai-notes/ one or that
      // block's CSP (microphone allowed, wasm allowed) is what the page gets.
      const at = headerRules.indexOf(rule);
      const parent = headerRules.findIndex((h) => h.source === `${GATED.href}:path*`);
      if (parent > at) problems.push(`${page.name}: its vercel.json block must come AFTER the ${GATED.href}:path* block, which would otherwise override it.`);
    }
    if (page.gate === "admin" && !mw.includes(`'${covers}'`)) {
      problems.push(`${page.name}: middleware.js does not restrict ${page.href}. Any signed-in colleague could manage staff.`);
    }
    if (page.gate === "open" && !mw.includes(`'${page.href}'`)) {
      problems.push(`${page.name}: middleware.js does not leave ${page.href} open. A colleague setting up has no session and would be sent to sign in.`);
    }
  }
  notes.push("Utility pages (staff accounts, model check, setup): noindex, off every bar and the hub, same-origin only, storing nothing");
}

/* --- 7. content pages ------------------------------------------------------- */
{
  const pub = (JSON.parse(read(path.join(root, "vercel.json")) || "{}").headers || [])
    .map((h) => h.source);
  for (const page of CONTENT) {
    const html = read(path.join(root, page.dir, "index.html"));
    if (!html) { problems.push(`${page.name}: no index.html at ${page.dir}/index.html`); continue; }
    const bar = navBar(html);
    if (!bar) { problems.push(`${page.name}: the switcher bar is missing.`); continue; }
    checkBar(page.name, bar, BAR.some((b) => b.href === page.href) ? page.href : null);
    if (!/<footer class="osft">/.test(html)) problems.push(`${page.name}: has no site footer.`);
    if (sitemap && !sitemap.includes(`https://oralsurgeryassess.com${page.href}<`)) problems.push(`${page.name}: is not in sitemap.xml.`);
    if (!pub.some((src) => src.includes(page.dir))) problems.push(`${page.name}: no vercel.json header rule covers ${page.href}.`);
    if (/serviceWorker\s*\.\s*register/.test(stripComments(html))) problems.push(`${page.name}: registers a service worker; content pages have none.`);
  }
  // Every public page's footer links to every content page.
  for (const page of TOOLS.map((t) => ({ name: t.name, file: path.join(root, t.dir, "index.html") }))
    .concat(CONTENT.map((c) => ({ name: c.name, file: path.join(root, c.dir, "index.html") })),
      [{ name: "404.html", file: path.join(root, "404.html") }])) {
    const html = read(page.file);
    const foot = html && (html.match(/<footer class="osft">[\s\S]*?<\/footer>/) || [""])[0];
    if (!foot) { problems.push(`${page.name}: has no site footer.`); continue; }
    for (const c of CONTENT) if (!foot.includes(`href="${c.href}"`)) problems.push(`${page.name}: its footer has no link to ${c.name}.`);
    if (!foot.includes('href="/privacy/#contact"')) problems.push(`${page.name}: its footer has no link to Contact about this website.`);
    /* Patients read this site too. The address is on the privacy page only, always
       under the line telling them to phone, so that nobody emails about bleeding. */
    if (page.name !== "Privacy" && /mailto:|contact@oralsurgeryassess\.com/i.test(html)) problems.push(`${page.name}: gives the email address. Link to /privacy/#contact instead, where patients are told to phone first.`);
  }
  {
    const html = read(path.join(root, "privacy", "index.html")) || "";
    const at = html.indexOf('id="contact"'), phone = html.indexOf("NHS 24 on 111", at), mail = html.indexOf('href="mailto:contact@oralsurgeryassess.com"', at);
    if (at < 0 || mail < 0) problems.push("Privacy: has no contact section with the site's email address.");
    else if (phone < 0 || phone > mail) problems.push("Privacy: the email address comes before the line telling patients to phone.");
  }
  /* The videos. The page plays exactly the files in its folder, and each is small
     enough to watch on a phone and for the host (100 MB of files on the free plan). */
  {
    const dir = path.join(root, "videos"), html = read(path.join(dir, "index.html")) || "";
    const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => /\.(mp4|jpg)$/.test(f)) : [];
    /* Full addresses: the site also answers /videos without the last slash, and there a file
       looked for beside the page is not found (every video was blank until 31 December 2026). */
    const asked = [...html.matchAll(/(?:src|poster)="([^"]+\.(?:mp4|jpg))"/g)].map((m) => m[1]);
    for (const a of asked) if (!a.startsWith("/videos/")) problems.push(`Patient information videos: ${a} must be written /videos/${a}, or it is not found when somebody types the address without its last slash.`);
    const used = new Set(asked.map((a) => a.replace("/videos/", "")));
    for (const f of files) if (!used.has(f)) problems.push(`Patient information videos: ${f} is in videos/ but no video on the page uses it.`);
    for (const u of used) if (!files.includes(u)) problems.push(`Patient information videos: the page asks for ${u}, which is not in videos/.`);
    if (!files.some((f) => f.endsWith(".mp4"))) problems.push("Patient information videos: there are no videos in videos/.");
    let total = 0;
    for (const f of files) {
      const b = fs.readFileSync(path.join(dir, f)); total += b.length;
      const name = f.match(/\.([0-9a-f]{8})\.(?:mp4|jpg)$/);
      if (!name || crypto.createHash("sha256").update(b).digest("hex").slice(0, 8) !== name[1]) problems.push(`Patient information videos: ${f} is not named after its contents. Browsers keep these files for a year, so a changed video needs a new name.`);
      if (f.endsWith(".mp4") && b.length > 15e6) problems.push(`Patient information videos: ${f} is ${(b.length / 1e6).toFixed(1)} MB. Keep each video under 15 MB.`);
      // the index must come before the pictures, or a phone downloads the whole video before it starts
      if (f.endsWith(".mp4") && !(b.indexOf("moov") > 0 && b.indexOf("moov") < b.indexOf("mdat"))) problems.push(`Patient information videos: ${f} will not start until it has all downloaded (make it with -movflags +faststart).`);
    }
    /* Each video's own page (31 December 2026): Google shows a video only from a page
       like this. It is under the bar's Videos entry, and plays what /videos/ plays. */
    const cards = [...html.matchAll(/<section class="card video" id="([a-z-]+)"[\s\S]*?<\/section>/g)];
    const own = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => fs.statSync(path.join(dir, f)).isDirectory()) : [];
    if (!cards.length) problems.push("Patient information videos: no video cards found on /videos/.");
    for (const d of own) if (!cards.some((c) => c[1] === d)) problems.push(`Patient information videos: /videos/${d}/ has no video on /videos/. Leaflets on paper and links already sent open /videos/#${d}.`);
    for (const [card, id] of cards) {
      const name = `Video page /videos/${id}/`, page = read(path.join(dir, id, "index.html"));
      const plays = (s) => (s.match(/<video src="([^"]+)" poster="([^"]+)"/) || []).slice(1).join(" ");
      if (!page) { problems.push(`${name}: is missing.`); continue; }
      if (!card.includes(`href="/videos/${id}/"`)) problems.push(`${name}: /videos/ has no link to it.`);
      checkBar(name, navBar(page), "/videos/");
      if (!/<footer class="osft">/.test(page)) problems.push(`${name}: has no site footer.`);
      if (sitemap && !sitemap.includes(`https://oralsurgeryassess.com/videos/${id}/<`)) problems.push(`${name}: is not in sitemap.xml.`);
      if (/serviceWorker\s*\.\s*register/.test(stripComments(page))) problems.push(`${name}: registers a service worker; content pages have none.`);
      if ((page.match(/<video /g) || []).length !== 1 || !plays(card) || plays(page) !== plays(card)) problems.push(`${name}: must play one video, the same file as /videos/ plays.`);
      if (/mailto:|contact@oralsurgeryassess\.com/i.test(page)) problems.push(`${name}: gives the email address. Link to /privacy/#contact instead, where patients are told to phone first.`);
    }
    if (total > 80e6) problems.push(`Patient information videos: the folder holds ${(total / 1e6).toFixed(0)} MB. Keep it under 80 MB: the free hosting plan allows 100 MB for the whole site.`);
  }
  notes.push("Content pages (patient leaflets, patient information videos and the page for each, about, terms, privacy): full bar, footer, sitemap, headers, no worker");
}

/* --- the copy GitHub publishes ------------------------------------------------
   GitHub Pages is on for this repository, so every push is also published at
   github.io, by GitHub, with none of the sign-in that middleware.js provides on
   Vercel. _config.yml leaves every file out of that copy; until it was added,
   anyone with the address could open the implant tool there. The exact line
   is wanted: a shorter list would publish whatever it forgot. */
{
  const conf = read(path.join(root, "_config.yml"));
  const lines = (conf || "").split("\n").map((l) => l.replace(/#.*$/, "").trim()).filter(Boolean);
  if (!conf) problems.push('GitHub copy: _config.yml is missing. GitHub would publish the whole site again at github.io, with no sign-in in front of AI Notes, the implant tool and the audit.');
  else if (lines.length !== 1 || lines[0] !== 'exclude: ["*"]') problems.push('GitHub copy: _config.yml must hold the one setting exclude: ["*"] and nothing else. Anything it lets through is published at github.io with no sign-in.');
  else notes.push("GitHub copy: _config.yml keeps every file out of it");
  if (fs.existsSync(path.join(root, ".nojekyll"))) problems.push("GitHub copy: a .nojekyll file makes GitHub ignore _config.yml and publish everything at github.io, with no sign-in. Delete it.");
}

/* --- 7. what is typed about a patient stays in the browser ------------------
   Since 31 December 2026. Microsoft Edge checks spelling online by default, and
   Chrome does if asked: whatever is typed is sent to Microsoft or Google. Edge's
   text prediction sends it too. These pages say that nothing entered is sent to
   anyone, so they ask the browser for neither, on the opening tag, which every
   box on the page follows. A box may not turn it back on. */
for (const [name, dir] of [["Sedation", "sedation"], ["Third Molar", "third-molar"], [GATED.name, "ai-notes"], ["Staff accounts", "ai-notes/admin"]]) {
  const page = read(path.join(root, dir, "index.html"));
  if (!page) { notes.push(`${name}: not present in this tree, spell-check setting skipped`); continue; }
  const tag = (page.match(/<html[^>]*>/) || [""])[0];
  for (const want of ['spellcheck="false"', 'writingsuggestions="false"']) {
    if (!tag.includes(want)) problems.push(`${name}: the opening html tag has no ${want}, so a browser may send what is typed about a patient to an online spell checker.`);
  }
  if (/spellcheck\s*=\s*["']?true|spellCheck:\s*(!0|true)|\.spellcheck\s*=\s*true/.test(page)) problems.push(`${name}: a box turns the browser's spell check back on.`);
}

/* --- 8. nothing about a patient goes through Vercel --------------------------
   AI Notes' recordings, transcripts and notes, and the complication audit's cases, go
   from the page straight to AWS in London (aws/), whose agreement covers health data.
   Vercel serves this site and may not be sent any of it. This holds that in place:
     - the steps that handle them are not among Vercel's functions, and the one left
       from before (the audit's old store) can only be read
     - each page asks this site only for the things on its short list below, none of
       which carries anything about a patient (tests/page.mjs follows a whole
       appointment and looks at every request; tests/aws-browser.cjs does both in Chrome)
     - none of them loads Vercel's visit counter, which could read all of it
     - each page, its security header and aws/address.json name the same server, in
       London, and the header lets the page reach nowhere else */
{
  const PAGES = [
    { name: "AI Notes", dir: "ai-notes", may: ["/api/auth", "/api/pass", "/api/checklist", "/api/prefs", "/api/layouts"], without: "nothing could be transcribed" },
    // /api/audit: read once by each device, to bring over what was saved there before
    { name: "Complication Audit", dir: "audit", may: ["/api/pass", "/api/audit"], without: "cases would be saved on the device only" },
    // /api/auth: asked, with nothing sent, which style this account's notes are written in
    { name: "The model check", dir: "ai-notes/admin/model-check", may: ["/api/pass", "/api/auth"], without: "no model could be checked" },
  ];
  for (const f of ["transcribe.mjs", "extract.mjs"]) {
    if (fs.existsSync(path.join(root, "api", f))) problems.push(`api/${f} exists, so Vercel would run it. Recordings and notes may only be handled in aws/.`);
  }
  const routes = fs.existsSync(path.join(root, "api")) ? fs.readdirSync(path.join(root, "api")).filter((f) => f.endsWith(".mjs")) : [];
  for (const f of routes) {
    if (/["'`]H?M?SET(?:NX)?["'`]\s*,\s*keyFor/.test(stripComments(read(path.join(root, "api", f))))) problems.push(`api/${f} saves the audit's cases through Vercel. They may only be saved by aws/audit.mjs.`);
  }
  let address = {}, headers = [];
  try { address = JSON.parse(read(path.join(root, "aws", "address.json")) || "{}"); } catch { problems.push("aws/address.json is not valid JSON."); }
  try { headers = JSON.parse(read(path.join(root, "vercel.json")) || "{}").headers || []; } catch { /* reported above */ }
  for (const { name, dir, may, without } of PAGES) {
    const page = read(path.join(root, dir, "index.html"));
    if (!page) { notes.push(`${name}: not present in this tree, the AWS checks skipped`); continue; }
    for (const m of stripComments(page).matchAll(/["'`](\/api\/[a-z-]+)/g)) {
      if (!may.includes(m[1])) problems.push(`${name}: the page uses ${m[1]} on this site. Vercel may not be sent anything about a patient; if this carries nothing of the kind, add it to the list in check 8.`);
    }
    if (page.includes("/_vercel/")) problems.push(`${name}: loads a script from Vercel, which could read everything on the page.`);
    const server = (page.match(/var SERVER = '([^']*)';/) || [])[1];
    const block = headers.find((h) => h.source === `/${dir}/:path*`);
    const policy = ((block && block.headers.find((h) => h.key === "Content-Security-Policy")) || {}).value || "";
    const reach = ((policy.match(/connect-src ([^;]*);/) || [])[1] || "").trim();
    if (server === undefined) problems.push(`${name}: could not find SERVER, the address on AWS that the page uses.`);
    else if (!server) problems.push(`${name}: the address of the server on AWS has not been filled in, so ${without}. Set it up (aws/README.md), then run node aws/connect.mjs.`);
    else {
      if (!/^https:\/\/[a-z0-9]+\.lambda-url\.eu-west-2\.on\.aws$/.test(server)) problems.push(`${name}: SERVER is ${server}, which is not a function address in London (eu-west-2).`);
      if (server !== address.server) problems.push(`${name}: SERVER on the page and in aws/address.json are different. Run node aws/connect.mjs.`);
      if (reach !== `'self' ${server}`) problems.push(`${name}: the page's security header lets it reach "${reach}". It should be exactly 'self' and ${server}. Run node aws/connect.mjs.`);
    }
  }
}

/* --- report --- */
checkHubWorker().then(report, (err) => {
  problems.push(`Hub sw.js check crashed: ${err && err.stack}`);
  report();
});

function report() {
  console.log("");
  for (const n of notes) console.log("  " + n);

  if (record) {
    fs.writeFileSync(FINGERPRINTS, JSON.stringify(current, null, 2) + "\n");
    console.log(`\n  Baseline recorded in ${path.basename(FINGERPRINTS)}:`);
    for (const [dir, v] of Object.entries(current)) {
      console.log(`    ${dir.padEnd(20)} ${v.hash}  ${v.cache}`);
    }
    console.log("");
    process.exit(0);
  }

  if (problems.length) {
    console.log("\n  SITE CHECK FAILED\n");
    for (const p of problems) console.log("  - " + p);
    console.log("");
    process.exit(1);
  }

  console.log("\n  Site check passed: hub and eight public tools, one bar on every page, caches in step, content pages wired,\n  the three sign-in tools listed on the hub, AI Notes named on no other public page, and all three gated.\n");
  process.exit(0);
}
