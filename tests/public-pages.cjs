/* Public pages in a real browser (21 December 2026).
 *
 * The hub, the local anaesthetic calculator, the ASA tool and the 404 page had
 * (and, from 22 December 2026, the anticoagulant and MRONJ tools, the patient
 * leaflets and the about, terms and privacy pages; the videos have their own test)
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
    /* An icon cut off is not an icon missing. A page's icon is the last thing it
       fetches, and the browser drops it if the test has already moved on: on
       30 December 2026 that failed a run on GitHub's slower machine. */
    const cutOff = (r) => /\/favicon-32\.png$/.test(r.url()) && (r.failure() || {}).errorText === 'net::ERR_ABORTED';
    page.on('requestfailed', (r) => { if (!/_vercel\/insights/.test(r.url()) && !cutOff(r)) errors.push('failed ' + r.url()); });

    section('Overview');
    await page.goto(base + '/', { waitUntil: 'load' });
    ok('the hub lists the six public tools and the leaflets', (await page.locator('main a[href="/third-molar/"], main a[href="/sedation/"], main a[href="/local-anaesthetic/"], main a[href="/asa-assessment/"], main a[href="/anticoagulants/"], main a[href="/mronj/"], main a[href="/aftercare/"]').count()) === 7);
    ok('and says how visits are counted', /Vercel Web Analytics/.test(await page.textContent('main')));
    ok('and that the public tools keep what is entered on the device', /The public tools keep what you enter on\s+your device/.test(await page.textContent('main')));
    ok('and lists the sign-in tools where every bar sends you', (await page.locator('#sign-in').count()) === 1 && (await page.locator('nav.ostb a[href="/#sign-in"]').count()) === 1);

    /* The videos had no entry in the bar until 30 December 2026: they could be
       reached only from the hub and the foot of a page. The entry for the page
       you are on must be marked, and in sight, on a phone and on a tablet. */
    section('The bar');
    for (const [name, href] of [['Leaflets', '/aftercare/'], ['Videos', '/videos/']]) {
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.locator(`nav.ostb a[href="${href}"]`).tap();
      await page.waitForURL(base + href);
      const at = await page.evaluate(() => { const a = document.querySelector('nav.ostb [aria-current]'); if (!a) return null; const r = a.getBoundingClientRect(); return { words: a.textContent, seen: r.left >= 0 && r.right <= innerWidth }; });
      ok(`"${name}" opens its page, marked and in sight`, !!at && at.words === name && at.seen, JSON.stringify(at));
    }
    const wide = await browser.newContext({ viewport: { width: 1210, height: 834 }, isMobile: true, hasTouch: true });
    const tablet = await wide.newPage();
    await tablet.goto(base + '/', { waitUntil: 'load' });
    ok('the whole bar fits on a tablet held sideways', await tablet.evaluate(async () => { await document.fonts.ready; const n = document.querySelector('nav.ostb'); return n.scrollWidth <= n.clientWidth; }));
    await wide.close();

    section('Local anaesthetic maximum dose');
    await page.goto(base + '/local-anaesthetic/', { waitUntil: 'load' });
    await page.fill('#weight', '70');
    await page.locator('#weight').dispatchEvent('input');
    await page.waitForTimeout(150);
    const asked = (await page.textContent('#result')) || '';
    ok('a weight alone asks for the patient group and the cardiac answer', /choose Adult or Child and answer the cardiac question/.test(asked), asked.slice(0, 160));
    await page.click('[data-group="adult"]');
    await page.click('[data-cardiac="no"]');
    await page.waitForTimeout(150);
    const result = (await page.textContent('#result')) || '';
    ok('then gives a maximum dose', /\bmg\b/.test(result), result.slice(0, 160));

    section('ASA assessment');
    await page.goto(base + '/asa-assessment/', { waitUntil: 'load' });
    await page.click('[data-act="begin"]');
    await page.waitForTimeout(150);
    ok('Begin opens the first step', /Step 1 of/i.test(await page.textContent('#root')));

    section('Anticoagulants and antiplatelets');
    await page.goto(base + '/anticoagulants/', { waitUntil: 'load' });
    await page.click('[data-drug="apixaban"]');
    await page.click('[data-proc="flap"]');
    await page.waitForTimeout(100);
    ok('a DOAC and a flap procedure give a dose instruction',
      /Miss the morning dose of apixaban/.test((await page.textContent('#result')) || ''));

    section('MRONJ risk');
    await page.goto(base + '/mronj/', { waitUntil: 'load' });
    await page.click('[data-drug="zoledronic"]');
    await page.click('[data-reason="cancer"]');
    await page.click('[data-previous="no"]');
    await page.click('[data-stage="established"]');
    await page.waitForTimeout(100);
    ok('a bisphosphonate for cancer is higher risk', /Higher risk of MRONJ/.test((await page.textContent('#result')) || ''));

    section('Patient leaflets');
    await page.goto(base + '/aftercare/', { waitUntil: 'load' });
    await page.fill('#p-phone', '0141 000 0000');
    await page.locator('#p-phone').dispatchEvent('input');
    ok('the practice phone number appears on all five leaflets',
      (await page.locator('[data-fill="p-phone"]', { hasText: '0141 000 0000' }).count()) === 5);

    section('About, terms and privacy');
    for (const [href, title] of [['/about/', 'About the tools'], ['/terms/', 'Terms of use'], ['/privacy/', 'Privacy']]) {
      const resp = await page.goto(base + href, { waitUntil: 'load' });
      ok(`${href} opens with its title`, resp.status() === 200 && (await page.textContent('h1')).trim() === title);
    }
    await page.goto(base + '/about/', { waitUntil: 'load' });
    ok('the about page covers every public tool, the leaflets and the videos',
      (await page.locator('.tool-about').count()) === 8);

    section('Contact about this website');
    /* The link is on every page, the leaflets and videos included, so a patient may
       follow it. What they meet first is the line telling them to phone. */
    await page.goto(base + '/aftercare/', { waitUntil: 'load' });
    await page.locator('footer.osft a', { hasText: 'Contact about this website' }).click();
    await page.waitForURL('**/privacy/#contact');
    const seen = await page.evaluate(async () => {
      await document.fonts.ready; await new Promise((r) => setTimeout(r, 400));
      const top = (el) => el.getBoundingClientRect().top, bar = document.querySelector('.ostb').getBoundingClientRect().bottom;
      const h = document.getElementById('contact'), warn = h.nextElementSibling, mail = document.querySelector('a[href^="mailto:"]');
      return { bar, h: top(h), warn: top(warn), warnText: warn.textContent.replace(/\s+/g, ' ').trim(), mail: top(mail), href: mail.getAttribute('href'), text: mail.textContent.trim(), n: document.querySelectorAll('a[href^="mailto:"]').length, high: innerHeight };
    });
    ok('the footer link opens the contact section, clear of the bar', seen.h >= seen.bar && seen.h < seen.high / 2, JSON.stringify(seen));
    ok('patients are told to phone, not email, before they reach the address',
      /^If you have a problem after treatment, do not email\. Phone your dental practice, or NHS 24 on 111 when it is closed\./.test(seen.warnText) && seen.warn < seen.mail, JSON.stringify(seen));
    ok('the address is shown once, in full, and opens an email to it',
      seen.n === 1 && seen.text === 'contact@oralsurgeryassess.com' && seen.href === 'mailto:contact@oralsurgeryassess.com', JSON.stringify(seen));
    ok('dental teams are asked not to send patient details', /please do not send anything that identifies a patient/.test(await page.textContent('body')));
    ok('it says what emails are used for and how long they are kept', /Emails are used only to answer you, and kept only as long as that takes\./.test(await page.textContent('body')));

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
