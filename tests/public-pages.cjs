/* Public pages in a real browser (21 December 2026).
 *
 * The hub, the local anaesthetic calculator, the ASA tool and the 404 page had
 * no browser test at all, so nothing ever ran them under the headers vercel.json
 * gives them. This opens each, does the first thing a clinician would, and
 * checks the page threw nothing. Run it through tests/browser-shim.cjs (as CI
 * does) and the same pass also fails on any content security policy violation:
 *
 *   node -r ./tests/browser-shim.cjs tests/public-pages.cjs
 *
 * Deliberately shallow: each tool's behaviour is pinned by its own suite. This
 * asks only whether the page works at all on the live site's terms.
 */
'use strict';
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2', '.css': 'text/css' };

let pass = 0, fail = 0;
const failures = [];
function ok(what, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + what); return; }
  fail++; failures.push(what);
  console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 300) : ''));
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(ROOT, u);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (u.endsWith('/')) f = path.join(f, 'index.html');
  fs.readFile(f, (err, buf) => {
    if (err) {
      const nf = path.join(ROOT, '404.html');
      res.writeHead(404, { 'content-type': TYPES['.html'] });
      return res.end(fs.existsSync(nf) ? fs.readFileSync(nf) : 'not found');
    }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
    res.end(buf);
  });
});

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    /* Vercel serves its analytics script on the live site only; locally it is
       a 404, which is the one console error allowed here. */
    page.on('console', (m) => {
      if (m.type() === 'error' && !/_vercel\/insights|Failed to load resource/.test(m.text())) errors.push(m.text());
    });
    page.on('requestfailed', (r) => { if (!/_vercel\/insights/.test(r.url())) errors.push('failed ' + r.url()); });

    section('Overview');
    await page.goto(base + '/', { waitUntil: 'load' });
    ok('the hub lists the four public tools', (await page.locator('a[href="/third-molar/"], a[href="/sedation/"], a[href="/local-anaesthetic/"], a[href="/asa-assessment/"]').count()) >= 4);
    ok('and says how visits are counted', /Vercel Web Analytics/.test(await page.textContent('main')));
    ok('and that the sedation form keeps your own name and usual choices only if asked',
      /your own name and usual choices, only if you\s+ask it to/.test(await page.textContent('main')));

    section('Local anaesthetic maximum dose');
    await page.goto(base + '/local-anaesthetic/', { waitUntil: 'load' });
    await page.fill('#weight', '70');
    await page.locator('#weight').dispatchEvent('input');
    await page.waitForTimeout(150);
    const result = (await page.textContent('#result')) || '';
    ok('a weight gives a maximum dose', /\bmg\b/.test(result), result.slice(0, 160));

    section('ASA assessment');
    await page.goto(base + '/asa-assessment/', { waitUntil: 'load' });
    await page.click('[data-act="begin"]');
    await page.waitForTimeout(150);
    ok('Begin opens the first section', /Section 1 of/i.test(await page.textContent('#root')));

    section('Not found');
    const nf = await page.goto(base + '/no-such-page/', { waitUntil: 'load' });
    ok('a missing page gets the branded 404', nf.status() === 404 && /That page isn.t here/.test(await page.textContent('body')));

    section('Every page');
    ok('nothing threw and nothing failed to load', errors.length === 0, errors.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log('\n' + '='.repeat(60));
  console.log(`  ${pass} passed, ${fail} failed`);
  if (fail) { console.log('\nFailed:\n' + failures.map((f) => '  - ' + f).join('\n')); process.exitCode = 1; }
})().catch((e) => { console.error('\nSUITE CRASHED\n', e); process.exit(1); });
