/*
 * Third molar tool - opening it.
 *
 *   npm install playwright --no-save
 *   node tests/third-molar-load.cjs            (CI: with $CHROME and playwright-core)
 *
 * Do NOT preload browser-shim.cjs: it blocks service workers, and this suite is
 * about the service worker. It serves the repo itself, with the headers
 * vercel.json gives the page, and can stop answering on request.
 *
 * The case that matters is the third one. A practice Wi-Fi that is connected but
 * not answering is not "offline" to a browser, so until 24 December 2026 the
 * tool waited on it with a blank page - for over 45 seconds when it was measured
 * - while a complete saved copy sat on the device.
 */
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const HEADERS = Object.fromEntries((JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers
  .find((r) => r.source.includes('third-molar')) || { headers: [] }).headers.map((h) => [h.key, h.value]));

let pass = 0, fail = 0;
const ok = (l, c, d = '') => { if (c) { pass++; console.log(`  PASS  ${l}`); } else { fail++; console.log(`  FAIL  ${l}${d ? '  — ' + d : ''}`); } };
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);

let mode = 'up';        // up | silent (connected, never answers) | broken (500) | slow (answers late)
let edited = false;     // stands in for a new release
let log = [];
const stuck = new Set(); // connections left hanging in "silent", dropped when the network "comes back"
const network = (m) => { mode = m; if (m !== 'silent') { stuck.forEach((c) => c.destroy()); stuck.clear(); } };
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  let f = path.join(ROOT, u); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (mode === 'silent') { stuck.add(q.socket); return; } // the connection opens and nothing comes back
  if (mode === 'broken') { r.writeHead(500); r.end('no'); return; }
  const answer = () => {
    if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
    let body = fs.readFileSync(f);
    if (edited && u === '/third-molar/') body = Buffer.from(body.toString().replace('<title>Third Molar Assessment</title>', '<title>Newer release</title>'));
    log.push({ u: q.url, bytes: body.length });
    r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'public, max-age=0, must-revalidate', ...(u.startsWith('/third-molar/') ? HEADERS : {}) });
    r.end(body);
  };
  if (mode === 'slow') setTimeout(answer, 4000); else answer();
});

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, acceptDownloads: true });
  const errors = [];
  const ready = async (p) => p.waitForSelector('#root button', { timeout: 20000 });
  const open = async () => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('console', (m) => { if (/Content Security Policy/.test(m.text())) errors.push(m.text()); });
    const t0 = Date.now(); await p.goto(base + '/third-molar/', { waitUntil: 'commit', timeout: 30000 }); await ready(p);
    return { p, ms: Date.now() - t0 };
  };

  section('First visit');
  let { p } = await open();
  const first = log.reduce((s, x) => s + x.bytes, 0);
  const page = fs.statSync(path.join(ROOT, 'third-molar/index.html')).size;
  ok('the page itself is light', page < 400 * 1024, `${Math.round(page / 1024)} KB`);
  await p.evaluate(() => navigator.serviceWorker.ready.then(() => 1)); await p.waitForTimeout(1200);
  ok('no picture is embedded in the page', !/data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/]{4000}/.test(await p.content()));
  const saved = await p.evaluate(async () => { const k = (await caches.keys()).find((n) => n.startsWith('tm-')); return (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname); });
  ok('everything needed without a connection is saved: 23 drawings, the PDF maker and the fonts',
    saved.filter((x) => x.endsWith('.webp')).length === 23 && saved.some((x) => x.endsWith('/pdf.js')) && saved.filter((x) => x.endsWith('.woff2')).length === 7, `${saved.length} files`);
  ok('and the page is not downloaded a second time under another name', !saved.includes('/third-molar/index.html') && !log.some((x) => x.u === '/third-molar/index.html'));
  await p.close();

  section('No connection at all');
  await ctx.setOffline(true);
  let r = await open(); p = r.p;
  ok('it opens from the saved copy', r.ms < 3000, `${r.ms} ms`);
  // In real time, unlike the other suites: an answer moves on by itself after a
  // moment, and the next question ignores taps for a further moment.
  const tap = async (t) => { await p.locator('#root button', { hasText: t }).first().click(); await p.waitForTimeout(650); };
  const yn = async (n, v) => { await p.getByRole('button', { name: v, exact: true }).nth(n).click(); await p.waitForTimeout(n ? 650 : 60); };
  const one = async (v) => { await yn(0, v); await p.waitForTimeout(600); };
  const go = async () => { await p.locator('.tma-nav button').last().click(); await p.waitForTimeout(650); };
  const drawn = async () => p.evaluate(async () => { const i = [...document.querySelectorAll('#root img')]; await Promise.all(i.map((x) => x.decode().catch(() => 0))); return i.length && i.every((x) => x.naturalWidth === 500); });
  await tap('48 (lower right)'); await tap('Pericoronitis: repeated episodes'); await go(); await one('Yes');
  await tap('26 to 40'); await one('No'); await yn(0, 'No'); await yn(1, 'No'); await one('No');
  await go(); // nothing wrong with the crown
  let all = await drawn();
  await tap('Straight'); all = all && await drawn();
  await tap('Mesio-angular'); all = all && await drawn();
  await tap('Middle'); all = all && await drawn();
  ok('every drawing on the way through is there', all);
  await tap('Reduced space');
  await go(); // no nerve signs
  await p.waitForSelector('text=Surgical Difficulty Score');
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.locator('button', { hasText: 'Download PDF' }).first().click()]);
  const pdf = fs.readFileSync(await dl.path());
  ok('and the PDF still downloads', pdf.slice(0, 5).toString() === '%PDF-', `${pdf.length} bytes`);
  await p.close(); await ctx.setOffline(false);

  section('Connected, but nothing answers');
  network('silent');
  r = await open();
  ok('the saved copy opens in about two and a half seconds instead of never', r.ms < 4500, `${r.ms} ms`);
  await r.p.close();

  section('A server in trouble');
  network('broken');
  r = await open();
  ok('a failing server does not take the tool away', /Third Molar Assessment/.test(await r.p.locator('#root').innerText()));
  await r.p.close();

  section('A new release');
  network('up'); edited = true;
  r = await open();
  ok('a working connection gets it straight away', (await r.p.title()) === 'Newer release', await r.p.title());
  await r.p.close(); edited = false;
  r = await open(); await r.p.waitForTimeout(300); await r.p.close();
  edited = true; network('slow');
  r = await open();
  ok('on a slow one the saved copy opens first', (await r.p.title()) === 'Third Molar Assessment' && r.ms < 4000, `${await r.p.title()}, ${r.ms} ms`);
  await r.p.waitForTimeout(3500); await r.p.close(); network('silent');
  r = await open();
  ok('and the late answer is kept for the next visit', (await r.p.title()) === 'Newer release', await r.p.title());
  await r.p.close();

  section('Runtime');
  ok('no page errors and no content security policy violations', errors.length === 0, errors.join(' | ').slice(0, 300));
  console.log(`\n  ${pass} passed, ${fail} failed   (first visit read ${Math.round(first / 1024)} KB before compression)`);
  await b.close(); server.close(); process.exit(fail ? 1 : 0);
});
