/* The patient information videos, in a real browser (27 December 2026).
 *
 * A patient opens this page on a phone, often on mobile data, so it asks:
 *
 *   - does each video play, at the length the page says, under the live site's
 *     headers? (Chrome, not Playwright's own Chromium, which has no H.264.)
 *   - does nothing download until somebody presses play?
 *   - are the words of every video written out, for anyone who cannot see the
 *     captions or needs them translated?
 *   - does each link to a leaflet land on that leaflet?
 *   - does "Share this video" do something you can see, on any phone or computer,
 *     and does the address it gives open at that video?
 *   - does each code scan, on a phone's screen and a computer's?
 *   - does the page fit a small phone?
 *   - does each video's own page play it, start at any part that is pressed, and tell a
 *     search engine the same as it tells the reader?
 *   - do the words keep to what the owner decided in December 2026: lingual nerve
 *     and not "tongue nerve", NHS 24 out of hours, no 999 and no practice's name?
 *     Do not change these without asking him.
 *
 * The videos are made outside this repository. site-check.js covers the files
 * themselves: named after their contents, small, and able to start at once.
 *
 *   node -r ./tests/browser-shim.cjs tests/videos.cjs
 */
'use strict';
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2', '.mp4': 'video/mp4' };

let pass = 0, fail = 0;
const failures = [];
function ok(what, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + what); return; }
  fail++; failures.push(what);
  console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 400) : ''));
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }
const flat = (s) => String(s || '').replace(/\s+/g, ' ').trim();

/* Answers a request for part of a file with that part, as the live site does. */
const asked = [];
const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(ROOT, u);
  if (!f.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
  if (u.endsWith('/') || (fs.existsSync(f) && fs.statSync(f).isDirectory())) f = path.join(f, 'index.html');   // the live site answers /videos as well as /videos/
  asked.push(u);
  if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end('not found'); }
  const size = fs.statSync(f).size, type = TYPES[path.extname(f)] || 'application/octet-stream';
  const m = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { 'content-type': type, 'content-length': size, 'accept-ranges': 'bytes' }); return fs.createReadStream(f).pipe(res); }
  const from = +m[1], to = Math.min(m[2] ? +m[2] : size - 1, size - 1);
  res.writeHead(206, { 'content-type': type, 'content-length': to - from + 1, 'content-range': `bytes ${from}-${to}/${size}`, 'accept-ranges': 'bytes' });
  fs.createReadStream(f, { start: from, end: to }).pipe(res);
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
    page.on('console', (m) => { if (m.type() === 'error' && !/_vercel\/insights|Failed to load resource/.test(m.text())) errors.push(m.text()); });

    section('The page');
    const resp = await page.goto(base + '/videos/', { waitUntil: 'load' });
    ok('it opens with its title', resp.status() === 200 && flat(await page.textContent('h1')) === 'Patient Information Videos');
    const videos = await page.$$eval('section.video', (all) => all.map((s) => {
      const v = s.querySelector('video');
      const b = s.querySelector('.play'), r = b.getBoundingClientRect(), w = v.getBoundingClientRect();
      return { id: s.id, title: s.querySelector('h2').textContent, said: (s.querySelector('.len') || {}).textContent, auto: v.autoplay, preload: v.preload, inline: v.playsInline,
        button: !b.hidden && Math.abs(r.width - w.width) < 2 && Math.abs(r.height - w.height) < 2 && b.getAttribute('aria-label').includes(s.querySelector('h2').textContent), bare: !v.controls,
        poster: v.getAttribute('poster'), src: v.getAttribute('src'), label: v.getAttribute('aria-label') || '',
        words: [...s.querySelectorAll('details.words p')].map((p) => p.textContent), link: (s.querySelector('.video-links a[href^="/aftercare/"]') || { getAttribute() {} }).getAttribute('href') };
    }));
    ok('it has seven videos', videos.length === 7, videos.map((f) => f.id).join(' '));
    ok('each has one play button, as big as the picture, that says which video it plays', videos.every((f) => f.button && f.bare));
    ok('each plays where it is on a phone, and never starts by itself', videos.every((f) => f.inline && !f.auto));
    ok('without scripts, each still has the browser\'s own controls', (fs.readFileSync(path.join(ROOT, 'videos/index.html'), 'utf8').match(/<video [^>]*\bcontrols\b/g) || []).length === 7);
    ok('each says what it is to a screen reader', videos.every((f) => f.label.includes(f.title)));
    await page.waitForTimeout(600);
    ok('nothing downloads until somebody presses play', videos.every((f) => f.preload === 'none') && !asked.some((u) => u.endsWith('.mp4')), asked.filter((u) => u.endsWith('.mp4')).join(' '));
    ok('the list at the top goes to all seven', JSON.stringify(await page.$$eval('nav.toc a', (a) => a.map((x) => x.getAttribute('href').slice(1)))) === JSON.stringify(videos.map((f) => f.id)));

    section('Playing');
    for (const f of videos) {
      await page.click(`#${f.id} .play`);
      const got = await page.evaluate(async (id) => {
        const v = document.querySelector('#' + id + ' video');
        const wait = (test, ms) => new Promise((r) => { const t0 = Date.now(), t = setInterval(() => { if (test() || Date.now() - t0 > ms) { clearInterval(t); r(); } }, 50); });
        const others = [...document.querySelectorAll('.video video')].filter((o) => o !== v && !o.paused).length;
        await wait(() => v.currentTime > 1, 20000); const early = v.currentTime;
        // the watermark: the top right corner is empty in the first scene of every video, but for the mark
        await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = 8.5; setTimeout(r, 8000); }); await new Promise((r) => setTimeout(r, 150));
        const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = 424; c.height = 55; x.drawImage(v, 1467, 10, 424, 55, 0, 0, 424, 55);
        const d = x.getImageData(0, 0, 424, 55).data; let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 200) dark++; const mark = dark / 424 / 55;
        v.currentTime = v.duration - 3; await wait(() => v.currentTime > v.duration - 2, 20000); const late = v.currentTime;
        return { others, controls: v.controls, button: !v.parentNode.querySelector('.play').hidden, early, late, mark, duration: v.duration, width: v.videoWidth, height: v.videoHeight, error: v.error && v.error.message };
      }, f.id);
      const m = /(\d+) minutes? (\d+) seconds?/.exec(f.said) || [0, 0, 0], said = +m[1] * 60 + +m[2];
      ok(`${f.title}: pressing play shows the controls and stops any other video`, got.controls && !got.button && got.others === 0, JSON.stringify(got));
      ok(`${f.title}: plays, and can be moved to the end`, !got.error && got.early > 1 && got.late > got.duration - 2.5, JSON.stringify(got));
      ok(`${f.title}: is as long as the page says`, Math.abs(got.duration - said) < 1, `${got.duration} against ${said}`);
      ok(`${f.title}: has the watermark`, got.mark > .1 && got.mark < .5, `${(got.mark * 100).toFixed(1)}% of the corner is marked`);
      ok(`${f.title}: is full HD`, got.width === 1920 && got.height === 1080, `${got.width} by ${got.height}`);
    }
    // a lost connection: say so, and let them try again
    const lost = await ctx.newPage(); await lost.goto(base + '/videos/', { waitUntil: 'load' });
    let down = true; await lost.route('**/*.mp4', (r) => (down ? r.abort() : r.fallback()));
    await lost.click('#escort .play'); await lost.locator('#escort .video-sorry').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
    ok('a video that cannot load says so, and offers play again', await lost.isVisible('#escort .video-sorry') && await lost.isVisible('#escort .play'));
    down = false; await lost.click('#escort .play'); await lost.waitForFunction(() => document.querySelector('#escort video').currentTime > .5, null, { timeout: 20000 }).catch(() => {});
    ok('and plays when the connection comes back', await lost.evaluate(() => document.querySelector('#escort video').currentTime > .5) && !(await lost.isVisible('#escort .video-sorry'))); await lost.close();

    section('The words');
    for (const f of videos) ok(`${f.title}: its words are written out`, f.words.length >= 20 && /This video gives general advice/.test(f.words[f.words.length - 2]), f.words.length);
    for (const f of videos) ok(`${f.title}: ends with who made it`, f.words[f.words.length - 1] === 'Created by Aiden McCann, dentist with a special interest in oral surgery.', f.words[f.words.length - 1]);
    const words = videos.map((f) => f.words.join(' ')).join(' '), body = flat(await page.textContent('body'));
    ok('the summary opens them', await (async () => { await page.click('#escort summary'); return page.isVisible('#escort details.words p'); })());
    ok('they name both nerves properly', /inferior alveolar nerve/.test(words) && /lingual nerve/.test(words) && !/tongue nerve/i.test(body));
    ok('they say what only the pictures show: no chlorhexidine for anyone allergic to it, and how common each risk is', /not if you are allergic to it/.test(words) && (words.match(/That is (?:about )?1 in \d+/g) || []).length >= 10, (words.match(/That is (?:about )?1 in \d+/g) || []).join(', '));
    ok('they send people to NHS 24, and not to 999', /phone NHS 24 on 111/.test(words) && !/\b999\b/.test(body));
    ok('they name no practice', !/Prestige/i.test(body));
    ok('they do not speak of "your form" beside a figure, which another practice\'s patients would not have', !/on your form/.test(body));

    /* "Link to this video" was a jump link until 29 December 2026: on an iPhone,
       tapping it changed nothing you could see. So each case here asks for
       something visible: the share sheet, or words under the button. */
    section('Sharing one');
    /* What is shared is the video's own page, since 31 December 2026. Before that it was this
       page, at the video, and that is what the codes on paper leaflets hold: both must work.
       Patients have been sent these, so never change one. */
    const ENDS = ['iv-sedation', 'escort', 'wisdom-tooth-options', 'wisdom-tooth-day', 'implant-options', 'implant-day', 'implant-care'];
    const HOST = 'https://oralsurgeryassess.com', OWN = (id) => `${HOST}/videos/${id}/`;
    ok('the seven addresses have not changed', videos.map((f) => f.id).join() === ENDS.join(), videos.map((f) => f.id).join());
    const device = async (options, sheet, clipboard, at = '/videos/') => {
      const c = await browser.newContext(options), p = await c.newPage();
      p.on('pageerror', (e) => errors.push(e.message));
      await p.addInitScript(([sheet, clipboard]) => {
        window.shared = []; window.copied = [];
        const refuse = (name) => Promise.reject(new DOMException(name, name));
        Object.defineProperty(navigator, 'share', { configurable: true, value: sheet === 'none' ? undefined
          : (what) => { window.shared.push(what); return sheet === 'opens' ? Promise.resolve() : refuse(sheet); } });
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard === 'none' ? undefined
          : { writeText: (t) => { if (clipboard !== 'works') return refuse(clipboard); window.copied.push(t); return Promise.resolve(); } } });
      }, [sheet, clipboard]);
      await p.goto(base + at, { waitUntil: 'load' });
      const press = async (id) => { await p.click(`#${id} .share`); await p.waitForTimeout(60); return p.evaluate((id) => ({ shared: window.shared, copied: window.copied, said: document.querySelector(`#${id} .share-said`).textContent, others: [...document.querySelectorAll('.share-said')].filter((e) => e.textContent).length }), id); };
      return { p, press, close: () => c.close() };
    };
    const PHONE = { viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true }, COMPUTER = { viewport: { width: 1280, height: 800 } };

    let d = await device(PHONE, 'opens', 'works');
    ok('every video has the button, and the old link is gone', (await d.p.locator('.share:visible').count()) === 7 && !/Link to this video/.test(await d.p.innerText('body')));
    let r; for (const id of ENDS) r = await d.press(id);
    ok('on a phone it opens the phone\'s own share sheet, with that video\'s name and address', r.shared.length === 7 && r.shared.every((s, i) => s.url === OWN(ENDS[i]) && s.title === videos[i].title && Object.keys(s).length === 2) && !r.copied.length, JSON.stringify(r.shared));
    await d.close();
    d = await device(PHONE, 'AbortError', 'works'); r = await d.press('escort');
    ok('closing the sheet without choosing is left alone', r.shared.length === 1 && !r.copied.length && !r.said, r.said); await d.close();
    d = await device(PHONE, 'NotAllowedError', 'works'); r = await d.press('escort');
    ok('if the sheet will not open, it copies the address and says so', r.copied[0] === OWN('escort') && /^Link copied\./.test(r.said), r.said); await d.close();
    d = await device(PHONE, 'none', 'works'); r = await d.press('escort');
    ok('a phone with no share sheet copies it and says so', r.copied[0] === OWN('escort') && /^Link copied\./.test(r.said), r.said); await d.close();
    for (const clipboard of ['NotAllowedError', 'none']) {
      d = await device(PHONE, 'NotAllowedError', clipboard); r = await d.press('escort');
      ok(`if it cannot copy either (${clipboard === 'none' ? 'an old browser' : 'refused'}), it shows the address`, r.said === 'Copy this address: ' + OWN('escort'), r.said);
      if (clipboard === 'none') ok('and that still fits the phone', await d.p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      await d.close();
    }
    d = await device(COMPUTER, 'opens', 'works'); await d.press('escort'); r = await d.press('implant-care');
    ok('a computer copies it and says so, under that video only', r.copied.join() === [OWN('escort'), OWN('implant-care')].join() && !r.shared.length && /^Link copied\./.test(r.said) && r.others === 1, JSON.stringify(r)); await d.close();
    d = await device({ ...PHONE, javaScriptEnabled: false }, 'opens', 'works');
    ok('without the page\'s script, the plain link is there instead, and no button that would do nothing', (await d.p.locator('.share-link:visible').count()) === 7 && (await d.p.locator('.share:visible').count()) === 0 && (await d.p.locator('[data-code]:visible').count()) === 0); await d.close();
    const landed = [];
    for (const id of ENDS) {
      const l = await ctx.newPage(); await l.goto(base + '/videos/#' + id, { waitUntil: 'load' }); await l.waitForTimeout(120);
      const at = await l.evaluate((id) => { const bar = document.querySelector('nav.ostb').getBoundingClientRect().bottom, h = document.querySelector(`#${id} h2`).getBoundingClientRect(), v = document.querySelector(`#${id} video`).getBoundingClientRect(); return { hidden: h.top < bar, far: h.top - bar, seen: v.bottom <= innerHeight }; }, id);
      if (at.hidden || at.far > 80 || !at.seen) landed.push(`${id} ${JSON.stringify(at)}`);
      await l.close();
    }
    ok('each address on paper, and each sent before, opens here with its video on screen, clear of the bar at the top', !landed.length, landed.join(' | '));

    /* The patient's own phone, pointed at the dentist's screen (30 December 2026). */
    section('Codes to scan');
    const scan = await require('./scan.cjs')(browser);
    for (const [name, options] of [['a phone', PHONE], ['a computer', COMPUTER]]) {
      const c = await browser.newContext({ ...options, deviceScaleFactor: 2 }), p = await c.newPage(), read = [];
      p.on('pageerror', (e) => errors.push(e.message));
      await p.goto(base + '/videos/', { waitUntil: 'load' });
      for (const f of videos) {
        await p.click(`#${f.id} [data-code]`);
        const box = p.locator('#code-box');
        read.push(`${await scan(await box.screenshot())} ${flat(await box.locator('h2').textContent()) === flat(f.title) ? 'named' : 'not named'}`);
        await box.getByRole('button', { name: 'Close' }).click();
      }
      ok(`shown on ${name}, all seven scan, each to its video's own page`, read.join() === videos.map((f) => `${OWN(f.id)} named`).join(), read.join(' | '));
      await c.close();
    }

    /* Google shows a video only from a page that is there for that video, with the video near
       the top and nothing over it, and the same facts in the page, in its data and in the site
       map (tests/search.mjs compares the last two). A part of a video has an address too, which
       ends in ?t= and a number of seconds. */
    section('Each video\'s own page');
    for (const f of videos) {
      const c = await browser.newContext(PHONE), p = await c.newPage(), before = asked.length;
      p.on('pageerror', (e) => errors.push(e.message));
      p.on('console', (m) => { if (m.type() === 'error' && !/_vercel\/insights|Failed to load resource/.test(m.text())) errors.push(m.text()); });
      const resp = await p.goto(`${base}/videos/${f.id}/`, { waitUntil: 'load' }); await p.waitForTimeout(400);
      const got = await p.evaluate(() => {
        const q = (s) => document.querySelector(s), all = (s, g) => [...document.querySelectorAll(s)].map(g), flat = (e) => e.textContent.replace(/\s+/g, ' ').trim();
        const v = q('video'), r = v.getBoundingClientRect(), over = [];
        for (const x of [.04, .5, .96]) for (const y of [.06, .5, .94]) {
          const e = document.elementFromPoint(r.left + r.width * x, r.top + r.height * y);
          if (e !== v && !(x === .5 && y === .5 && e && e.closest('.play'))) over.push(`${x},${y} ${e && e.outerHTML.slice(0, 60)}`);
        }
        return { h1: flat(q('h1')), said: flat(q('.len')), n: document.querySelectorAll('video').length, src: v.getAttribute('src'), poster: v.getAttribute('poster'), preload: v.preload, auto: v.autoplay, inline: v.playsInline, over,
          first: r.top >= q('nav.ostb').getBoundingClientRect().bottom && r.bottom <= innerHeight && r.width > innerWidth * .9, words: all('.words p', (e) => e.textContent), box: q('.watch details.words').open,
          parts: all('.part', (b) => ({ name: flat(b.querySelector('.name')), at: flat(b.querySelector('.at')), from: +b.dataset.from, high: b.getBoundingClientRect().height })), heads: all('.words h3', flat),
          told: JSON.parse(q('#page-data').textContent)['@graph'].filter((d) => d['@type'] === 'VideoObject'), desc: q('meta[name="description"]').content, picture: q('meta[property="og:image"]').content,
          note: flat(q('.video-note')), about: flat(q('.about-videos')),
          bar: flat(q('nav.ostb [aria-current]')), more: all('.more a', (a) => a.getAttribute('href')), back: q('.back a').getAttribute('href'), leaflet: (q('.video-links a') || { getAttribute() {} }).getAttribute('href'),
          small: all('.video-links a, .video-links button, .part, .back a, .more a, .words summary', (e) => e).filter((e) => e.offsetHeight && e.getBoundingClientRect().height < 44).map(flat) };
      });
      const m = /(\d+) minutes? (\d+) seconds?/.exec(got.said) || [0, 0, 0], seconds = +m[1] * 60 + +m[2], clock = (n) => `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
      ok(`${f.title}: has a page of its own, with the same video, length, leaflet and words`, resp.status() === 200 && got.h1 === flat(f.title) && got.n === 1 && got.src === f.src && got.poster === f.poster && flat(got.said) === flat(f.said) && got.leaflet === f.link && JSON.stringify(got.words) === JSON.stringify(f.words), JSON.stringify({ ...got, words: got.words.length, told: 0 }));
      ok(`${f.title}: the whole video is on a phone's first screen, with nothing over it but the play button`, got.first && !got.over.length && got.inline && !got.auto, got.over.join(' | '));
      ok(`${f.title}: nothing downloads until somebody presses play`, got.preload === 'none' && !asked.slice(before).some((u) => u.endsWith('.mp4')));
      const words = p.locator('.words p').first(), closed = !got.box && !(await words.isVisible());
      await p.locator('.words summary').tap(); const opened = await words.isVisible();
      await p.locator('.words summary').tap(); await p.evaluate(() => scrollTo(0, 0));
      ok(`${f.title}: its words are in a box, which opens and closes when it is pressed, and everything to press is big enough`, closed && opened && !(await words.isVisible()) && !got.small.length, `${closed} ${opened} ${got.small.join(', ')}`);
      ok(`${f.title}: it says who "we" and "us" are, for somebody who found it with a search engine`, /\u201cwe\u201d and \u201cus\u201d mean your own dental team\./i.test(got.note) && /111[^.]*\. The same number works in England and Wales\./.test(got.about), got.note);
      ok(`${f.title}: it sits under Videos, and leads to the other six and to the page of all seven`, got.bar === 'Videos' && got.back === '/videos/' && [...got.more].sort().join() === videos.filter((o) => o !== f).map((o) => `/videos/${o.id}/`).sort().join(), got.more.join(' '));
      const d = got.told[0] || {};
      ok(`${f.title}: a search engine is told what the page says`, got.told.length === 1 && d.name === got.h1 && d.description === got.desc && d.contentUrl === HOST + f.src && d.thumbnailUrl.join() === HOST + f.poster && got.picture === HOST + f.poster && d.duration === `PT${m[1]}M${m[2]}S` && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+\d\d:\d\d$/.test(d.uploadDate) && d.creator.name === 'Aiden McCann', JSON.stringify(d).slice(0, 380));
      ok(`${f.title}: and where each part starts`, got.parts.length > 3 && JSON.stringify(got.parts.map((x) => x.name)) === JSON.stringify(got.heads) && got.parts.every((x, i) => x.at === clock(x.from) && d.hasPart[i].name === x.name && d.hasPart[i].startOffset === x.from && d.hasPart[i].endOffset === (got.parts[i + 1] ? got.parts[i + 1].from : seconds) && d.hasPart[i].url === `${OWN(f.id)}?t=${x.from}`), JSON.stringify(d.hasPart));
      const missed = [];
      for (const [i, part] of got.parts.entries()) {
        await p.locator('.part').nth(i).tap();
        const at = await p.evaluate(async (from) => {
          const v = document.querySelector('video'), wait = (test, ms) => new Promise((r) => { const t0 = Date.now(), t = setInterval(() => { if (test() || Date.now() - t0 > ms) { clearInterval(t); r(); } }, 40); });
          const seen = () => { const r = v.getBoundingClientRect(); return r.top >= document.querySelector('nav.ostb').getBoundingClientRect().bottom - 1 && r.bottom <= innerHeight + 1; };
          await wait(() => !v.paused && !v.seeking && v.readyState > 2 && v.currentTime > from && v.currentTime < from + 5, 20000);
          const started = v.currentTime, playing = !v.paused, marked = [...document.querySelectorAll('.part[aria-current]')].map((b) => b.querySelector('.name').textContent).join();
          await wait(seen, 3000); const inView = seen();
          v.pause(); await new Promise((r) => { v.addEventListener('seeked', r, { once: true }); v.currentTime = from + .7; setTimeout(r, 8000); }); await new Promise((r) => setTimeout(r, 120));
          // each part opens on a navy card with its name: more than three quarters of the picture is navy
          const c = document.createElement('canvas'), x = c.getContext('2d'); c.width = 64; c.height = 36; x.drawImage(v, 0, 0, 64, 36);
          const px = x.getImageData(0, 0, 64, 36).data; let navy = 0; for (let k = 0; k < px.length; k += 4) if (px[k] < 50 && px[k + 1] < 80 && px[k + 2] > 70 && px[k + 2] < 140) navy++;
          return { started, playing, marked, inView, navy: navy / 64 / 36 };
        }, part.from);
        if (!(at.playing && at.started > part.from && at.started < part.from + 5 && at.marked === part.name && at.inView && at.navy > .75)) missed.push(`${part.name} ${JSON.stringify(at)}`);
      }
      ok(`${f.title}: pressing any of its ${got.parts.length} parts plays from that part's title, marks it, and brings the video into view`, !missed.length, missed.join(' | '));
      const part = got.parts[2];
      await p.goto(`${base}/videos/${f.id}/?t=${part.from}`, { waitUntil: 'load' });
      const line = p.locator('.video-from'), told = (await line.isVisible()) && flat(await line.textContent());
      await p.locator('.play').tap();
      const t = await p.evaluate(async (from) => { const v = document.querySelector('video'); for (let i = 0; i < 400 && !(v.currentTime > from + .3); i++) await new Promise((r) => setTimeout(r, 50)); return v.currentTime; }, part.from);
      ok(`${f.title}: an address for a part says so, and play starts there`, told === `Press play to start from \u201c${part.name}\u201d, at ${part.at}.` && t > part.from && t < part.from + 5 && !(await line.isVisible()), `${told} then ${t}`);
      await c.close();
      const s = await device(PHONE, 'opens', 'works', `/videos/${f.id}/`), sent = await s.press(f.id);
      await s.p.click('[data-code]'); const read = await scan(await s.p.locator('#code-box').screenshot());
      ok(`${f.title}: sharing it, and its code, both give this page`, sent.shared.length === 1 && sent.shared[0].url === OWN(f.id) && sent.shared[0].title === f.title && read === OWN(f.id), `${JSON.stringify(sent.shared)} ${read}`);
      await s.close();
    }
    {
      const c = await browser.newContext(COMPUTER), p = await c.newPage(); await p.goto(`${base}/videos/wisdom-tooth-day/`, { waitUntil: 'load' });
      const r = await p.locator('video').boundingBox(), playing = () => p.evaluate(async () => { const v = document.querySelector('video'); for (let i = 0; i < 200 && !(v.currentTime > .4); i++) await new Promise((x) => setTimeout(x, 50)); await new Promise((x) => setTimeout(x, 400)); return !v.paused && v.currentTime > .4 && v.controls; });
      ok('on a computer the video is large, and all of it is on the first screen', r.width >= 800 && r.y + r.height <= 800, JSON.stringify(r));
      await p.mouse.click(r.x + r.width * .1, r.y + r.height * .15);
      ok('pressing the picture beside the button plays it too', await playing());
      await p.reload({ waitUntil: 'load' }); await p.focus('.play'); await p.keyboard.press('Enter');
      ok('and so does the keyboard, which moves on to the video', (await playing()) && await p.evaluate(() => document.activeElement.tagName === 'VIDEO'));
      // a lost connection: the part that was pressed is not forgotten
      let down = true; await p.reload({ waitUntil: 'load' }); await p.route('**/*.mp4', (q) => (down ? q.abort() : q.fallback()));
      await p.locator('.part', { hasText: 'When to phone us' }).click(); await p.locator('.video-sorry').waitFor({ state: 'visible', timeout: 8000 }).catch(() => {});
      const said = await p.isVisible('.video-sorry') && await p.isVisible('.play'); down = false; await p.click('.play');
      const at = await p.evaluate(async () => { const v = document.querySelector('video'); for (let i = 0; i < 400 && !(v.currentTime > 161.3); i++) await new Promise((x) => setTimeout(x, 50)); return v.currentTime; });
      ok('if the connection drops, it says so, and then plays from the part that was pressed', said && at > 161 && at < 166 && !(await p.isVisible('.video-sorry')), `${said} ${at}`);
      for (const t of ['0', '99999', 'abc', '209']) { await p.goto(`${base}/videos/wisdom-tooth-day/?t=${t}`, { waitUntil: 'load' }); if (await p.isVisible('.video-from')) errors.push(`?t=${t} was taken as a part`); }
      await c.close();
      // on paper the words are all there is, so their box is opened to print
      const desk = await browser.newContext(COMPUTER), sheet = await desk.newPage(), file = path.join(os.tmpdir(), `video-${process.pid}.pdf`);
      await sheet.goto(`${base}/videos/implant-care/`, { waitUntil: 'load' }); await sheet.pdf({ path: file, format: 'A4' }); await desk.close(); const paper = flat(execFileSync('pdftotext', ['-raw', file, '-'], { encoding: 'utf8' })); fs.rmSync(file, { force: true });
      ok('printed, the page has the title and every word', paper.includes('Looking after your implants') && videos.find((f) => f.id === 'implant-care').words.every((w) => paper.includes(flat(w))) && !/Jump to a part|More patient videos/.test(paper), paper.slice(0, 300));
      const slow = await browser.newContext(PHONE), still = await slow.newPage();   // a phone that will not glide to the video
      await still.addInitScript(() => { const go = Element.prototype.scrollIntoView; Element.prototype.scrollIntoView = function (o) { if (!o || o.behavior !== 'smooth') go.call(this, o); }; });
      await still.goto(`${base}/videos/escort/`, { waitUntil: 'load' }); await still.evaluate(() => document.querySelector('.parts').scrollIntoView()); await still.locator('.part').nth(2).tap(); await still.waitForTimeout(1100);
      ok('pressing a part brings the video back into view even on a phone that does not glide there', await still.evaluate(() => { const r = document.querySelector('video').getBoundingClientRect(); return r.top >= document.querySelector('nav.ostb').getBoundingClientRect().bottom - 1 && r.bottom <= innerHeight; })); await slow.close();
      const n = await browser.newContext({ ...PHONE, javaScriptEnabled: false }), q = await n.newPage(); await q.goto(`${base}/videos/escort/`, { waitUntil: 'load' });
      ok('without the page\'s script, the browser\'s own controls and the words are there, and no button that would do nothing', (await q.locator('video[controls]').count()) === 1 && await (async () => { await q.locator('.words summary').click(); return q.locator('.words p').first().isVisible(); })() && (await q.locator('main button:visible').count()) === 0);
      await n.close();
    }

    /* People leave the last slash off when they type an address, and the live site answers it.
       Until 31 December 2026 every video at /videos was blank, because its files were looked
       for beside the page. */
    section('An address typed without its last slash');
    for (const at of ['/videos', '/videos/escort']) {
      const c = await browser.newContext(PHONE), p = await c.newPage(), lost = [];
      p.on('response', (r) => { if (r.status() === 404 && !/_vercel\/insights/.test(r.url())) lost.push(new URL(r.url()).pathname); });
      const picture = p.waitForResponse((r) => r.url().endsWith('.jpg'), { timeout: 8000 }).catch(() => null);
      await p.goto(base + at, { waitUntil: 'load' }); const pic = await picture;
      await p.locator('#escort .play').tap(); await p.waitForFunction(() => document.querySelector('#escort video').currentTime > .5, null, { timeout: 20000 }).catch(() => {});
      ok(`${at}: the pictures are there, and the video plays`, !!pic && pic.status() === 200 && !lost.length && await p.evaluate(() => document.querySelector('#escort video').currentTime > .5), `${lost.join(' ')} ${pic && pic.url()}`);
      await c.close();
    }

    section('Around it');
    for (const f of videos.filter((x) => x.link)) {
      const [p, id] = f.link.split('#'); const l = await ctx.newPage(); await l.goto(base + p, { waitUntil: 'load' });
      ok(`${f.title}: its leaflet link lands on a leaflet`, (await l.locator('article.leaflet#' + id).count()) === 1, f.link); await l.close();
    }
    ok('each title opens that video\'s own page', JSON.stringify(await page.$$eval('section.video h2 a', (a) => a.map((x) => x.getAttribute('href')))) === JSON.stringify(videos.map((f) => `/videos/${f.id}/`)));
    ok('a search engine is sent to those, and not told about seven videos here', !/VideoObject/.test(fs.readFileSync(path.join(ROOT, 'videos/index.html'), 'utf8')));
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 700 });
      const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      ok(`it fits a phone ${width} wide`, over <= 0, `${over} too wide`);
      const wide = [], own = await ctx.newPage(); await own.setViewportSize({ width, height: 700 });
      for (const f of videos) { await own.goto(`${base}/videos/${f.id}/`, { waitUntil: 'load' }); const o = await own.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (o > 0) wide.push(`${f.id} ${o}`); }
      ok(`and so does each video's own page`, !wide.length, wide.join(', ')); await own.close();
    }
    const small = await page.$$eval('section.video summary, .video-links a, .video-links button', (all) => all.filter((e) => e.getBoundingClientRect().height < 44).map((e) => e.textContent));
    ok('everything to press is big enough for a thumb', !small.length, small.join(', '));
    const home = await ctx.newPage(); await home.goto(base + '/', { waitUntil: 'load' });
    ok('the home page and the leaflets page link here', (await home.locator('main a.tool[href="/videos/"]').count()) === 1 && /href="\/videos\/"/.test(fs.readFileSync(path.join(ROOT, 'aftercare/index.html'), 'utf8').split('<footer')[0]));
    ok('nothing threw', !errors.length, errors.join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) { console.log(failures.map((f) => '  - ' + f).join('\n')); process.exitCode = 1; }
})().catch((e) => { console.error(e); process.exit(1); });
