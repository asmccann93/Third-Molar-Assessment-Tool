/* The patient leaflets, on paper (27 December 2026).
 *
 * What a patient takes home is the printed page, so this presses each print
 * button, prints to a real A4 PDF, reads it back with pdftotext and asks:
 *
 *   - is each leaflet on one page, with nothing filled in and with the longest
 *     practice details the boxes take?
 *   - did the button print the leaflets it names, and no others?
 *   - does the leaflet for before sedation carry the eating and drinking advice
 *     that was chosen, and no other? Are the choices still the sedation form's?
 *   - is anything left chosen for the next patient?
 *   - is what the patient must not do for 24 hours the same on all three
 *     sedation leaflets?
 *   - do they say NHS 24 out of hours, and not 999? The owner decided that on
 *     22 December 2026: do not add a 999 line without asking him.
 *   - do the codes scan (30 December 2026): each leaflet's on the screen, and on
 *     paper the one for the video that goes with it?
 *
 *   node -r ./tests/browser-shim.cjs tests/leaflets.cjs
 */
'use strict';
const { chromium } = require('playwright');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = fs.mkdtempSync(path.join(os.tmpdir(), 'leaflets-'));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.woff2': 'font/woff2' };

let pass = 0, fail = 0;
const failures = [];
function ok(what, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + what); return; }
  fail++; failures.push(what);
  console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 400) : ''));
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }
const flat = (s) => s.replace(/\s+/g, ' ').trim();

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  const f = path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' });
  res.end(fs.readFileSync(f));
});

const TITLE = {
  extraction: 'After your extraction',
  implant: 'After your implant surgery',
  before: 'Before your sedation',
  escort: 'Being a sedation escort',
  sedation: 'After your sedation',
};
/* The longest the two boxes accept (maxlength 80 and 40). */
const LONG = { name: 'The Longest Practice Name Anyone Is Likely To Type, Dental And Implant Clinic Ltd'.slice(0, 80),
  phone: '0141 000 0000, or 07000 000 000 (urgent)'.slice(0, 40) };

(async () => {
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/aftercare/`;
  const browser = await chromium.launch();
  const errors = [];

  async function open(opts) {
    const ctx = await browser.newContext(Object.assign({ viewport: { width: 1100, height: 900 } }, opts));
    await ctx.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(url, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    return page;
  }
  /* The paper: one string of text for each page. */
  let n = 0;
  async function paper(page) {
    const file = path.join(OUT, `${++n}.pdf`);
    await page.pdf({ path: file, preferCSSPageSize: true, printBackground: true });
    const text = execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' });
    return text.split('\f').map(flat).filter(Boolean);
  }
  const titles = (pages) => pages.map((t) => Object.keys(TITLE).filter((k) => t.includes(TITLE[k] + ' ')).join('+'));

  try {
    const page = await open();

    section('The choices are the sedation form\u2019s own');
    const form = fs.readFileSync(path.join(ROOT, 'sedation', 'index.html'), 'utf8');
    const list = form.match(/var FASTING = (\[[\s\S]*?\]);/);
    const FASTING = list ? JSON.parse(list[1]) : [];
    ok('the form\u2019s list was found', FASTING.length > 1);
    const other = FASTING.filter((f) => /^Other/.test(f));
    const buttons = await page.$$eval('button[data-eat]', (bs) => bs.map((b) => b.textContent.trim()));
    ok('there is a button for each choice on the form',
      JSON.stringify(buttons) === JSON.stringify(FASTING.filter((f) => !/^Other/.test(f)).map((f) => f.split(':')[0])),
      `form: ${FASTING.join(' | ')}   buttons: ${buttons.join(' | ')}`);
    ok('and a line to write on, for the form\u2019s Other', other.length === 1 &&
      /^Other:/.test(await page.locator('.lf-ticks .lf-write').textContent()));

    section('Each button, on paper');
    const advice = await page.$$eval('[data-advice]', (els) => Object.fromEntries(
      els.map((e) => [e.getAttribute('data-advice'), e.textContent.replace(/\s+/g, ' ').trim()])));
    ok('each choice has its own advice', Object.keys(advice).length === buttons.length &&
      new Set(Object.values(advice)).size === buttons.length);
    const all = await page.$$eval('button[data-print]', (bs) => bs.map((b) => ({
      label: b.textContent.trim(), names: b.getAttribute('data-print').split(' '), eat: b.getAttribute('data-eat') })));
    ok('every leaflet has a button that prints it', Object.keys(TITLE).every((k) => all.some((b) => b.names.includes(k))));
    ok('the leaflet for before sedation always brings the escort\u2019s with it',
      all.filter((b) => b.names.includes('before')).every((b) => b.names.includes('escort')));
    await page.context().close();

    for (let i = 0; i < all.length; i++) {
      const b = all[i], what = b.names.join(' and ') + (b.names.includes('before') ? `, ${b.label}` : '');
      for (const filled of [false, true]) {
        const p = await open();
        if (filled) { await p.fill('#p-name', LONG.name); await p.fill('#p-phone', LONG.phone); }
        await p.locator('button[data-print]').nth(i).click();
        const pages = await paper(p);
        ok(`${what}: one page each, and nothing else (${filled ? 'longest details' : 'left blank'})`,
          JSON.stringify(titles(pages)) === JSON.stringify(b.names) && (await p.evaluate(() => window.__printed)) === 1,
          `pages: ${titles(pages).map((t) => t || '(no title)').join(' / ')}`);
        if (filled) {
          ok(`${what}: with the practice\u2019s details on every page`,
            pages.every((t) => t.includes(LONG.phone) && t.includes(LONG.name)), pages[0]);
        }
        if (filled && b.names.includes('before')) {
          const sheet = pages[0], on = Object.keys(advice).filter((k) => sheet.includes(advice[k]));
          await p.emulateMedia({ media: 'print' });
          const boxes = await p.locator('.tick').evaluateAll((els) => els.filter((e) => e.getClientRects().length).length);
          await p.emulateMedia({ media: null });
          if (b.eat) {
            ok(`${what}: that advice and no other, with nothing left to tick`,
              JSON.stringify(on) === JSON.stringify([b.eat]) && boxes === 0 && !/ticked|Other:/.test(sheet), `${on.join()} boxes ${boxes}`);
          } else {
            ok(`${what}: every choice with a box, and what to do if none is ticked`,
              on.length === buttons.length && boxes === buttons.length + 1 && /Other:/.test(sheet) &&
              /If nothing is ticked, phone us\./.test(sheet), `${on.join()} boxes ${boxes}`);
          }
          ok(`${what}: and the diabetes line`, /If you have diabetes, check with us before the day/.test(sheet));
        }
        await p.context().close();
      }
    }

    section('Codes to scan');
    const scan = await require('./scan.cjs')(browser);
    const SITE = 'https://oralsurgeryassess.com';
    const VIDEO = { extraction: 'wisdom-tooth-day', implant: 'implant-day', before: 'iv-sedation', escort: 'escort', sedation: null };
    const videoPage = fs.readFileSync(path.join(ROOT, 'videos', 'index.html'), 'utf8');
    {
      const c = await open({ viewport: { width: 375, height: 667 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });
      for (const k of Object.keys(TITLE)) {
        await c.locator(`[data-code="leaflet-${k}"]`).tap();
        const box = c.locator('#code-box');
        const got = await scan(await box.screenshot());
        ok(`${k}: its code opens this leaflet`, got === `${SITE}/aftercare/#leaflet-${k}` && (await c.locator(`#leaflet-${k}`).count()) === 1, got);
        ok(`${k}: and says which leaflet it is`, flat(await box.locator('h2').textContent()) === TITLE[k] && await box.locator('h2').evaluate((e) => e === document.activeElement));
        const fits = await box.evaluate((e) => { const r = e.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth && e.scrollHeight <= e.clientHeight + 1; });
        ok(`${k}: all of it on a small phone's screen`, fits);
        await box.getByRole('button', { name: 'Close' }).tap();
        ok(`${k}: Close closes it`, !(await box.isVisible()));
      }
      await c.locator('[data-code="leaflet-implant"]').tap(); await c.keyboard.press('Escape');
      ok('Escape closes it too', !(await c.locator('#code-box').isVisible()));
      await c.locator('[data-code="leaflet-implant"]').tap(); await c.touchscreen.tap(8, 8);
      ok('and so does a tap beside it', !(await c.locator('#code-box').isVisible()));
      /* Nobody has typed the practice's details on a patient's phone. */
      const told = await c.$$eval('#leaflet-extraction .v[data-fill]', (els) => els.map((e) => getComputedStyle(e, '::before').content));
      ok('on a phone, the empty contact boxes say who to phone', /Your dental practice/.test(told[0]) && /usual number/.test(told[1]), told.join());
      const landed = [];
      for (const k of Object.keys(TITLE)) {
        const l = await c.context().newPage(); await l.goto(`${url}#leaflet-${k}`, { waitUntil: 'load' }); await l.waitForTimeout(120);
        const at = await l.evaluate((k) => document.querySelector(`#leaflet-${k} h2`).getBoundingClientRect().top - document.querySelector('nav.ostb').getBoundingClientRect().bottom, k);
        if (at < 0 || at > 90) landed.push(`${k} ${Math.round(at)}`);
        await l.close();
      }
      ok('each address opens at the top of its leaflet, clear of the bar', !landed.length, landed.join(', '));
      await c.emulateMedia({ media: 'print' });
      ok('on paper they stay blank, to write on', (await c.$$eval('#leaflet-extraction .v[data-fill]', (els) => els.map((e) => getComputedStyle(e, '::before').content))).every((t) => t === 'none'));
      await c.context().close();
    }
    for (const k of Object.keys(TITLE)) {
      const c = await open();
      await c.locator(k === 'before' ? 'button[data-eat="normal"]' : `button[data-print="${k}"]`).click();
      const file = path.join(OUT, `code-${k}`);
      await c.pdf({ path: file + '.pdf', preferCSSPageSize: true, printBackground: true });
      execFileSync('pdftoppm', ['-r', '200', '-f', '1', '-l', '1', '-x', '0', '-y', '0', '-W', '1654', '-H', '420', '-png', '-singlefile', file + '.pdf', file]);
      const got = await scan(fs.readFileSync(file + '.png'));
      ok(VIDEO[k] ? `${k}, on paper: its code opens the video that goes with it` : `${k}, on paper: no code, as no video goes with it`,
        got === (VIDEO[k] ? `${SITE}/videos/#${VIDEO[k]}` : null) && (!VIDEO[k] || videoPage.includes(`id="${VIDEO[k]}"`)), String(got));
      const link = await c.$$eval(`#leaflet-${k} .lf-watch`, (a) => a.map((x) => x.getAttribute('href')));
      ok(`${k}, on the screen: ${VIDEO[k] ? 'a link to the same video' : 'no link either'}`, link.join() === (VIDEO[k] ? `/videos/#${VIDEO[k]}` : ''), link.join());
      await c.context().close();
    }

    section('Nothing is left chosen for the next patient');
    const p = await open();
    const marks = () => p.evaluate(() => [document.body.getAttribute('data-print'), document.body.getAttribute('data-eat')].join('|'));
    await p.locator('button[data-eat="fast"]').click();
    ok('a button marks what to print', (await marks()) === 'before escort|fast');
    /* A tablet can send this while its print sheet is still open, and print
       again from the page as it then stands. */
    await p.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    ok('the marks outlast the browser saying it has printed', (await marks()) === 'before escort|fast');
    await p.mouse.move(20, 20);
    ok('and go when the page is next touched', (await marks()) === '|');
    const whole = await paper(p);
    ok('the browser\u2019s own Print then gives all five, a page each',
      JSON.stringify(titles(whole)) === JSON.stringify(['extraction', 'implant', 'before', 'escort', 'sedation']), titles(whole).join(' / '));
    ok('with the eating and drinking boxes blank again', /Follow the advice we have ticked/.test(whole[2] || ''));
    await p.locator('button[data-eat="light"]').click();
    await p.locator('button[data-print="sedation"]').click();
    ok('one button never carries over another\u2019s choice', (await marks()) === 'sedation|');

    section('What they say');
    const said = await p.$$eval('.leaflet', (els) => Object.fromEntries(
      els.map((e) => [e.id.replace('leaflet-', ''), e.textContent.replace(/\s+/g, ' ')])));
    ok('the same five leaflets are on the page', JSON.stringify(Object.keys(said)) === JSON.stringify(Object.keys(TITLE)));
    for (const k of Object.keys(TITLE)) ok(`${k}: no 999`, !/999/.test(said[k]));
    for (const k of ['extraction', 'implant', 'escort', 'sedation']) ok(`${k}: NHS 24 on 111 when closed`, /If we are closed, phone NHS 24 on 111\./.test(said[k]));
    const lists = await p.$$eval('.lf-24', (els) => Object.fromEntries(els.map((e) => [e.closest('.leaflet').id.replace('leaflet-', ''),
      [...e.querySelectorAll('li')].map((li) => li.textContent.replace(/\s+/g, ' ').trim())])));
    const RULES = ['drive', 'ride a bike', 'machinery or tools', 'climb ladders', 'go to work', 'drink alcohol', 'sleeping tablets',
      'recreational drugs', 'cook', 'kitchen appliances', 'sign anything important', 'make big decisions', 'buy things or post online', 'look after children'];
    for (const k of ['before', 'escort', 'sedation']) {
      const missing = RULES.filter((r) => !(lists[k] || []).join('; ').includes(r));
      ok(`${k}: everything to avoid for 24 hours`, lists[k] && !missing.length, missing.join(', '));
    }
    ok('the escort\u2019s list is the patient\u2019s, word for word',
      JSON.stringify((lists.sedation || []).map((t) => t.replace(/\byour own\b/, 'their own').replace(/\bwith you\b/, 'with them'))) ===
      JSON.stringify(lists.escort), JSON.stringify(lists.escort));
    /* The warnings that cannot wait: a nerve that is still numb, swelling that
       can close the airway, and a patient who is too deeply sedated. */
    ok('implant: phone straight away if still numb the next morning',
      /your lip, chin or tongue is still numb the next morning\. Contact us straight away\./.test(said.implant));
    ok('implant: urgent help for swelling under the tongue, or trouble swallowing or breathing',
      /Get urgent help straight away for swelling under your tongue, or if it is hard to swallow or breathe\./.test(said.implant));
    ok('extraction: urgent help for trouble swallowing or breathing, as the wisdom tooth video says',
      /Get urgent help straight away if it is hard to swallow or breathe\./.test(said.extraction));
    for (const k of ['escort', 'sedation']) ok(`${k}: urgent help if they are hard to wake, or have trouble breathing`,
      /Get urgent help straight away if they are hard to wake, or have trouble breathing\./.test(said[k]));
    ok('implant: who should not use the mouthwash', /Do not use it if you have ever reacted to chlorhexidine\./.test(said.implant));
    ok('no escort, no sedation, on both sheets given beforehand',
      /We cannot sedate you without an escort\./.test(said.before) && /We cannot sedate anyone without an escort\./.test(said.escort));

    section('Reading it');
    await p.emulateMedia({ media: 'print' });
    const small = await p.$$eval('.leaflet li, .leaflet p', (els) => els.map((e) => ({
      big: e.closest('.leaflet').classList.contains('big'), px: parseFloat(getComputedStyle(e).fontSize), t: e.textContent.trim().slice(0, 40) }))
      .filter((e) => e.px < (e.big ? 14 : 12)));
    ok('the sedation and implant leaflets print at 10.5 point or larger', !small.length, JSON.stringify(small.slice(0, 4)));
    await p.emulateMedia({ media: null });
    await p.context().close();
    const phone = await open({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true });
    ok('nothing runs off the side of a phone', (await phone.evaluate(() => document.documentElement.scrollWidth)) <= 360);
    const low = await phone.$$eval('button[data-print]', (bs) => bs.filter((b) => b.getBoundingClientRect().height < 44).map((b) => b.textContent.trim()));
    ok('every print button is big enough to tap', !low.length, low.join(', '));
    await phone.fill('#p-name', 'Example Dental');
    ok('nothing typed is stored', (await phone.evaluate(() => localStorage.length + sessionStorage.length)) === 0);
    await phone.goto(url, { waitUntil: 'load' });
    ok('and a new visit starts blank', (await phone.inputValue('#p-name')) === '');

    ok('nothing threw', errors.length === 0, errors.join(' | '));
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(OUT, { recursive: true, force: true });
  }
  console.log('\n' + '='.repeat(60));
  console.log(`  ${pass} passed, ${fail} failed`);
  if (fail) { console.log('\nFailed:\n' + failures.map((f) => '  - ' + f).join('\n')); process.exitCode = 1; }
})().catch((e) => { console.error('\nSUITE CRASHED\n', e); process.exit(1); });
