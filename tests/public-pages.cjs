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
const os = require('node:os');
const { execFileSync } = require('node:child_process');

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
    const OPEN = ['third-molar', 'anticoagulants', 'mronj', 'endocarditis', 'asa-assessment', 'sedation', 'local-anaesthetic', 'extraction-problems', 'aftercare', 'videos'];
    const listed = await page.$$eval('main a.tool', (a) => a.map((x) => x.getAttribute('href').replace(/\//g, '')));
    ok('the hub lists the eight public tools, the leaflets and the videos, once each', JSON.stringify(listed.slice(0, OPEN.length)) === JSON.stringify(OPEN), listed.join());
    ok('and says how visits are counted', /Vercel Web Analytics/.test(await page.textContent('main')));
    ok('and that the public tools keep what is entered on the device', /The public tools keep what you enter on\s+your device/.test(await page.textContent('main')));
    ok('the three sign-in tools are listed, in the Sign-in required section (AI Notes back at its owner\'s request, 1 January 2027)', JSON.stringify(listed.slice(OPEN.length)) === JSON.stringify(['audit', 'implant', 'ai-notes']) && JSON.stringify(await page.$$eval('#sign-in + ul a.tool', (a) => a.map((x) => x.getAttribute('href')))) === JSON.stringify(['/audit/', '/implant/', '/ai-notes/']), listed.join());
    ok('and have a name and no description, where every other card has both (2 January 2027)', JSON.stringify(await page.$$eval('#sign-in + ul a.tool', (a) => a.map((x) => x.querySelector('.tool-body').textContent.replace(/\s+/g, ' ').trim()))) === JSON.stringify(['Complication Audit. Sign-in required.', 'Implant Case Assessment. Sign-in required.', 'AI Notes. Sign-in required.']) &&
      (await page.$$eval('main a.tool', (a) => a.filter((x) => x.querySelector('.tool-desc')).length)) === OPEN.length, await page.innerText('#sign-in + ul'));
    const level = await page.$$eval('#sign-in + ul a.tool', (a) => a.map((x) => { const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; }; return Math.abs(mid(x.querySelector('.tool-icon')) - mid(x.querySelector('.tool-name'))); }));
    ok('each name sits level with its icon', level.length === 3 && level.every((d) => d <= 2), level.join());
    ok('AI Notes is named on its card and nowhere else on the page', (await page.innerText('a.tool[href="/ai-notes/"]')).includes('AI Notes') && !/AI Notes/i.test((await page.innerText('body')).replace(await page.innerText('a.tool[href="/ai-notes/"]'), '')), (await page.innerText('body')).match(/.{0,60}AI Notes.{0,60}/gi));
    ok('the notice at the foot does not mention the audit either (31 December 2026)', !/audit/i.test(await page.innerText('#data')), await page.innerText('#data'));
    ok('and lists the sign-in tools where every bar sends you', (await page.locator('#sign-in').count()) === 1 && (await page.locator('nav.ostb a[href="/#sign-in"]').count()) === 1);

    /* The videos had no entry in the bar until 30 December 2026: they could be
       reached only from the hub and the foot of a page. The entry for the page
       you are on must be marked, and in sight, on a phone and on a tablet. */
    section('The bar');
    for (const [name, href] of [['Endocarditis', '/endocarditis/'], ['Post-extraction', '/extraction-problems/'], ['Leaflets', '/aftercare/'], ['Videos', '/videos/']]) {
      await page.goto(base + '/', { waitUntil: 'load' });
      await page.locator(`nav.ostb a[href="${href}"]`).tap();
      await page.waitForURL(base + href);
      const at = await page.evaluate(() => { const a = document.querySelector('nav.ostb [aria-current]'); if (!a) return null; const r = a.getBoundingClientRect(); return { words: a.textContent, seen: r.left >= 0 && r.right <= innerWidth }; });
      ok(`"${name}" opens its page, marked and in sight`, !!at && at.words === name && at.seen, JSON.stringify(at));
    }
    for (const [what, width, touch] of [['a tablet held sideways', 1180, true], ['a larger tablet held sideways', 1194, true], ['a laptop', 1280, false], ['a wider laptop', 1366, false], ['a computer', 1440, false]]) {
      const wide = await browser.newContext({ viewport: { width, height: 834 }, isMobile: touch, hasTouch: touch });
      const screen = await wide.newPage();
      await screen.goto(base + '/', { waitUntil: 'load' });
      const over = await screen.evaluate(async () => { await document.fonts.ready; const n = document.querySelector('nav.ostb'); return n.scrollWidth - n.clientWidth; });
      ok(`the whole bar fits on ${what} (${width})`, over <= 0, `${over} px too wide`);
      await wide.close();
    }

    section('Local anaesthetic maximum dose');
    await page.goto(base + '/local-anaesthetic/', { waitUntil: 'load' });
    await page.fill('#weight', '70');
    await page.locator('#weight').dispatchEvent('input');
    await page.waitForTimeout(150);
    const asked = (await page.textContent('#most')) || '';
    ok('a weight alone asks for the patient group and the cardiac answer', /choose Adult or Child and answer the cardiac question/.test(asked), asked.slice(0, 160));
    await page.click('[data-group="adult"]');
    await page.click('[data-cardiac="no"]');
    await page.waitForTimeout(150);
    const result = (await page.textContent('#most')) || '';
    ok('then gives the most the patient can have, in cartridges', /Most this patient can have/.test(result) && /cartridges/.test(result), result.slice(0, 160));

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

    section('Endocarditis prophylaxis');
    await page.goto(base + '/endocarditis/', { waitUntil: 'load' });
    for (const s of ['[data-heart="valve"]', '[data-proc="ext"]', '[data-age="adult"]', '[data-allergy="no"]']) await page.locator(s).tap();
    ok('four taps, for a replaced valve before an extraction: offer it, and what to prescribe', /Offer antibiotic prophylaxis/.test((await page.textContent('#result')) || '') && /Amoxicillin 2.g by mouth/.test((await page.textContent('#result')) || ''));
    await page.waitForTimeout(150); // the pinned answer waits for the browser to say where the plan is
    ok('the answer is on the screen at once, in the plan or pinned below it', await page.evaluate(() => { const seen = (e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= 0 && r.bottom <= innerHeight + 1; }; return seen(document.querySelector('.peek')) || seen(document.querySelector('#result .res-head')); }));

    section('Problems after an extraction');
    await page.goto(base + '/extraction-problems/', { waitUntil: 'load' });
    ok('all six problems are on the first screen of a phone', await page.evaluate(() => [...document.querySelectorAll('[data-problem]')].length === 6 && [...document.querySelectorAll('[data-problem]')].every((b) => b.getBoundingClientRect().bottom <= innerHeight)));
    await page.locator('[data-problem="bleeding"]').tap();
    ok('one tap gives a plan', /Pressure first, then find the source/.test((await page.textContent('#result')) || ''));
    await page.locator('[data-tick="thinner"]').tap();
    await page.locator('.plan-links a[href="/anticoagulants/"]').tap();
    await page.waitForURL(base + '/anticoagulants/');
    ok('and its links open the other tools', /Anticoagulants and Antiplatelets/.test(await page.textContent('h1')));

    /* A plan longer than what was left of its page used to be moved whole to the next
       one, which left the tool's title on a sheet by itself (until 30 December 2026). */
    section('The plans, on paper');
    for (const [what, taps, headline] of [
      ['anticoagulants', ['[data-drug="apixaban"]', '[data-proc="flap"]'], 'Adjust the dose on the day'],
      ['mronj', ['[data-drug="alendronate"]', '[data-reason="benign"]', '[data-bpyears="5plus"]', '[data-steroids="no"]', '[data-previous="no"]', '[data-stage="established"]'], 'Higher risk of MRONJ'],
      ['endocarditis', ['[data-heart="valve"]', '[data-proc="ext"]', '[data-age="adult"]', '[data-allergy="yes"]', '[data-check="statin"]'], 'Offer antibiotic prophylaxis'],
      ['extraction-problems', ['[data-problem="swelling"]', '[data-tick="face"]', '[data-tick="pen"]'], 'Drain it, and prescribe an antibiotic'],
    ]) {
      await page.goto(`${base}/${what}/`, { waitUntil: 'load' });
      for (const s of taps) await page.locator(s).tap();
      const file = path.join(os.tmpdir(), `plan-${process.pid}-${what}.pdf`);
      await page.pdf({ path: file, format: 'A4', margin: { top: '12mm', bottom: '12mm', left: '12mm', right: '12mm' }, printBackground: true });
      const sheets = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' }).split('\f').map((t) => t.replace(/[\s\u00a0]+/g, ' ').trim()).filter(Boolean);
      fs.rmSync(file, { force: true });
      const title = (await page.textContent('h1')).trim();
      ok(`${what}: the plan starts under its title, on two sheets at most`, sheets.length <= 2 && sheets[0].includes(title) && sheets[0].includes(headline) && /Guidance last checked/.test(sheets[0]), `${sheets.length} sheets; the first: ${(sheets[0] || '').slice(0, 160)}`);
      if (/endocarditis|extraction/.test(what)) ok(`${what}: and says what it rests on`, /(Heart history|Problem): /.test(sheets[0]));
    }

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
    ok('the about page does not mention the sign-in tools, apart from the link in the bar', !/AI Notes|implant case|complication audit/i.test(await page.innerText('body')) && (await page.innerText('main')).length > 2000 && !/sign-in/i.test(await page.innerText('main')));
    ok('the about page covers every public tool, the leaflets and the videos',
      (await page.locator('.tool-about').count()) === 10);
    ok('with dates, and no version numbers', !/\b\d+\.\d+\.\d+\b|[Vv]ersion \d+\.\d/.test((await page.textContent('.prose')).replace(/V1\.1\. 2020/g, '')) && (await page.locator('.tool-about .ver', { hasText: /(Updated|New on) \d+ December 2026/ }).count()) === 10);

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

    /* 31 December 2026. Edge checks spelling online by default, and Chrome does if
       asked, so what is typed goes to Microsoft or Google. Asked of the browser, not
       of the page's text: this is the answer it acts on. */
    section('What is typed stays in the browser');
    for (const [name, where] of [['sedation', '/sedation/'], ['third molar', '/third-molar/']]) {
      await page.goto(base + where);
      const said = await page.evaluate(() => {
        const make = (tag, more) => { const e = Object.assign(document.createElement(tag), more || {}); document.body.append(e); const r = [e.spellcheck, 'writingSuggestions' in e ? e.writingSuggestions : 'false']; e.remove(); return r.join(); };
        return [make('textarea'), make('input', { type: 'text' }), make('div', { contentEditable: 'true' })].join(' ');
      });
      ok(`${name}: the browser will not send typed words to be checked`, said === 'false,false false,false false,false', said);
    }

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
