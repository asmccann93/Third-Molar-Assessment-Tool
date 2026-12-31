/*
 * Every page that keeps a copy of itself on the device, on every kind of bad
 * connection.
 *
 *   npm install playwright --no-save
 *   node tests/offline.cjs            (CI: with $CHROME and playwright-core)
 *
 * Do NOT preload browser-shim.cjs: it blocks service workers, and this is about
 * them. It serves the repo itself and can stop answering on request.
 *
 * "Connected but not answering" is the case that matters. A browser does not call
 * that offline, so until 24 December 2026 every tool waited on it with a blank
 * page while a complete copy sat on the device.
 */
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const ROOT = process.env.SITE_ROOT || path.resolve(__dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json' };

const TOOLS = ['/third-molar/', '/sedation/', '/local-anaesthetic/', '/asa-assessment/', '/anticoagulants/', '/mronj/', '/endocarditis/', '/extraction-problems/'];
const HUB = ['/', '/aftercare/', '/videos/', '/videos/iv-sedation/', '/about/', '/terms/', '/privacy/']; // the hub's worker looks after all of these, and the other six videos' pages
const PAGES = [...HUB, ...TOOLS];
const GATED = ['/audit/', '/implant/', '/ai-notes/'];
const SOON = 7000; // the wait is 2.5 s; the rest is room for a slow machine opening fifteen pages at once

let pass = 0, fail = 0;
const ok = (l, c, d = '') => { if (c) { pass++; console.log(`  PASS  ${l}`); } else { fail++; console.log(`  FAIL  ${l}${d ? '  — ' + d : ''}`); } };
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);

let mode = 'up';      // up | silent (connected, never answers) | broken (500) | slow (answers late) | stall (starts, then stops)
let release = '';     // stands in for a new version: added to every page title
let log = [];
const stuck = new Set();
const network = (m) => { mode = m; if (m !== 'silent' && m !== 'stall') { stuck.forEach((c) => c.destroy()); stuck.clear(); } };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  if (mode === 'silent') { stuck.add(q.socket); return; }
  if (mode === 'broken') { r.writeHead(500, { 'Content-Type': 'text/html' }); r.end('<title>Server error</title><h1>Server error</h1>'); return; }
  const answer = () => {
    let f = path.join(ROOT, u); if (u.endsWith('/')) f = path.join(f, 'index.html');
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404, { 'Content-Type': 'text/html' }); r.end('<title>Not found</title><h1>Not found</h1>'); return; }
    let body = fs.readFileSync(f);
    if (release && u.endsWith('/')) body = Buffer.from(body.toString().replace('</title>', ` ${release}</title>`));
    log.push({ u: q.url, dest: q.headers['sec-fetch-dest'] });
    r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=0, must-revalidate', 'Content-Length': body.length });
    if (mode === 'stall' && u.endsWith('/')) { stuck.add(q.socket); r.write(body.subarray(0, 2000)); return; } // half a page, then nothing
    r.end(body);
  };
  if (mode === 'slow') setTimeout(answer, 4500); else answer();
});

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  const want = {};
  /* Open a page and say what it shows and how long that took. */
  const open = async (u, limit = 20000) => {
    const p = await ctx.newPage(), t0 = Date.now();
    try {
      await p.goto(base + u, { waitUntil: 'commit', timeout: limit });
      await p.locator('h1').first().waitFor({ state: 'visible', timeout: Math.max(1, limit - (Date.now() - t0)) });
      return { title: await p.title(), ms: Date.now() - t0 };
    } catch (e) { return { title: null, ms: Date.now() - t0 }; } finally { await p.close(); }
  };
  const all = async (limit) => Object.fromEntries(await Promise.all(PAGES.map(async (u) => [u, await open(u, limit)])));
  const wrong = (got, title) => PAGES.filter((u) => got[u].title !== title(u)).map((u) => `${u} showed ${got[u].title === null ? `nothing after ${got[u].ms} ms` : JSON.stringify(got[u].title)}`).join('; ');
  const settle = (ms = 900) => new Promise((r) => setTimeout(r, ms));
  /* Wait until the server has answered every page. Chrome sends six requests at a
     time to one address, so on the slow connection six of the twelve pages are
     not even asked for until the first six have been answered. A fixed wait here
     passed or failed on how quick the machine was. */
  const allAnswered = async (limit = 40000) => {
    const t0 = Date.now(), missing = () => PAGES.filter((u) => !log.some((x) => x.u === u));
    while (missing().length && Date.now() - t0 < limit) await settle(100);
    return missing();
  };

  section('Two ordinary visits');
  for (const u of ['/', ...TOOLS]) {
    const p = await ctx.newPage(); log = [];
    await p.goto(base + u, { waitUntil: 'load' });
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await p.waitForTimeout(500);
    want[u] = await p.title();
    const copies = log.filter((x) => x.u === u || x.u === `${u}index.html`).length;
    ok(`${u} is fetched twice at most: once to show, once to keep`, copies <= 2, `${copies} times`);
    await p.close();
  }
  let got = await all();
  HUB.forEach((u) => { want[u] = got[u].title; });
  await settle();
  const saved = await (async () => { const p = await ctx.newPage(); await p.goto(base + '/', { waitUntil: 'load' }); const x = await p.evaluate(async () => { const o = {}; for (const k of await caches.keys()) o[k] = (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname); return o; }); await p.close(); return x; })();
  const kept = Object.values(saved).flat();
  ok('every page is saved', PAGES.every((u) => kept.includes(u)), PAGES.filter((u) => !kept.includes(u)).join(' '));

  section('No connection at all');
  network('up'); await ctx.setOffline(true);
  got = await all();
  ok('every page opens from its saved copy', !wrong(got, (u) => want[u]), wrong(got, (u) => want[u]));
  await ctx.setOffline(false);

  section('Connected, but nothing answers');
  network('silent');
  got = await all();
  ok(`every page opens from its saved copy, within ${SOON / 1000} seconds`, !wrong(got, (u) => want[u]) && PAGES.every((u) => got[u].ms < SOON), wrong(got, (u) => want[u]) || PAGES.map((u) => `${u} ${got[u].ms}`).join(', '));
  console.log(`        (slowest ${Math.max(...PAGES.map((u) => got[u].ms))} ms, with all ${PAGES.length} opening at once)`);

  section('The page starts to arrive, then stops');
  network('stall');
  got = await all();
  ok('the saved copy opens, not half a page', !wrong(got, (u) => want[u]) && PAGES.every((u) => got[u].ms < SOON), wrong(got, (u) => want[u]));

  section('A server in trouble');
  network('broken');
  got = await all();
  ok('no page is lost to it', !wrong(got, (u) => want[u]), wrong(got, (u) => want[u]));

  section('Something else opened from the same folder');
  /* A mistyped address, and an icon or drawing in a tab of its own. These were
     being saved as if they were the tool. */
  network('up');
  for (const u of TOOLS) { await open(`${u}no-such-page`, 4000); await open(`${u}favicon-32.png`, 1500); }
  await open('/third-molar/img/tooth-straight.webp', 1500); await open('/no-such-page', 4000);
  await settle(); await ctx.setOffline(true);
  got = await all();
  ok('does not replace the saved copy', !wrong(got, (u) => want[u]), wrong(got, (u) => want[u]));
  await ctx.setOffline(false);

  section('A new version');
  network('up'); release = '(second)';
  got = await all();
  ok('a working connection gets it straight away', !wrong(got, (u) => `${want[u]} (second)`), wrong(got, (u) => `${want[u]} (second)`));
  await settle(); release = '(third)'; log = []; network('slow');
  got = await all();
  ok('on a slow one the saved copy opens first', !wrong(got, (u) => `${want[u]} (second)`) && PAGES.every((u) => got[u].ms < SOON), wrong(got, (u) => `${want[u]} (second)`));
  const unanswered = await allAnswered(); await settle(); network('silent');
  got = await all();
  ok('and the late answer is kept for next time', !unanswered.length && !wrong(got, (u) => `${want[u]} (third)`), unanswered.length ? `the server never answered ${unanswered.join(' ')}` : wrong(got, (u) => `${want[u]} (third)`));

  section('The sign-in tools keep nothing');
  /* On purpose: a saved copy would open without the sign-in. */
  network('up'); release = '';
  for (const u of GATED) { await open(u); await open(u); }
  await settle();
  const p = await ctx.newPage(); await p.goto(base + '/', { waitUntil: 'load' });
  const after = await p.evaluate(async () => { const o = []; for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) o.push(new URL(r.url).pathname); return o; });
  await p.close();
  ok('no copy of any of them is on the device', !after.some((x) => GATED.some((g) => x.startsWith(g.slice(0, -1)))), after.filter((x) => GATED.some((g) => x.startsWith(g.slice(0, -1)))).join(' '));
  network('silent');
  const shut = await Promise.all(GATED.map((u) => open(u, 5000)));
  ok('so without an answer they stay shut', shut.every((x) => x.title === null), shut.map((x) => x.title).join(' | '));

  console.log(`\n  ${pass} passed, ${fail} failed`);
  network('up'); await b.close(); server.close(); process.exit(fail ? 1 : 0);
});
