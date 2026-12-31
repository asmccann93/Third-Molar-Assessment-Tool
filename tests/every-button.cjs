/* Every button and link does something you can see (29 December 2026).
 *
 * "Link to this video" passed every test on this site and was useless: it was a
 * link to the section it was already in, so on an iPhone pressing it changed
 * nothing. The tests had asked whether a link went somewhere, never whether
 * anyone would notice. Looking for the same fault elsewhere found four more:
 * the minus button at nought cartridges, Clear under an empty signature, and two
 * in AI Notes.
 *
 * So this presses everything. On each public page, and on each step of each
 * tool, at the size of a phone, it presses every control in turn and compares
 * what is on the screen before and after. A press must do one of these:
 *
 *   - change something on the part of the page that is showing;
 *   - open something of the phone's own (print, share, a file, a call, an email);
 *   - go to another page that exists, or to another part of this one.
 *
 * Copying does not count by itself: the page has to say that it copied. A button
 * with nothing to do should be greyed out.
 *
 * And while it is on each screen it looks at it, at a phone's width and at a
 * computer's: nothing cut off, nothing over the edge or on top of anything else,
 * no hint too long for its box ("e.g. 2.5" showed as "e.g. 2."), nothing too
 * small to tap, and no box an iPhone would zoom in on.
 *
 *   node -r ./tests/browser-shim.cjs tests/every-button.cjs [part of a page's name]
 */
'use strict';
const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.woff2': 'font/woff2', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.mp4': 'video/mp4', '.webmanifest': 'application/manifest+json' };
const only = process.argv[2];

let pass = 0, fail = 0;
const failures = [];
function ok(what, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + what); return; }
  fail++; failures.push(what);
  console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 900) : ''));
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }

/* Runs in the page, before its own scripts. */
function helper() {
  const SEL = 'a[href],button,summary,[role=button],[role=tab],[role=radio],[role=checkbox],input[type=checkbox],input[type=radio]';
  const went = [];
  const note = (k) => () => { went.push(k); };
  const set = (o, k, v) => { try { Object.defineProperty(o, k, { configurable: true, value: v }); } catch (e) { /* not in this browser */ } };
  window.print = note('print');
  window.open = () => { went.push('window'); return null; };
  window.confirm = () => { went.push('question'); return true; };
  window.alert = note('message');
  set(navigator, 'share', () => { went.push('share'); return Promise.resolve(); });
  set(navigator, 'clipboard', { writeText: () => { went.push('copy'); return Promise.resolve(); } });
  const link = HTMLAnchorElement.prototype.click, file = HTMLInputElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () { if (this.hasAttribute('download')) went.push('download'); else link.call(this); };
  HTMLInputElement.prototype.click = function () { if (this.type === 'file') went.push('file'); else file.call(this); };
  HTMLMediaElement.prototype.play = function () { went.push('play'); return Promise.resolve(); };

  const top = () => { const b = document.querySelector('nav.ostb'); return b ? b.getBoundingClientRect().bottom : 0; };
  const shows = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width > 1;
  const shown = (e) => shows(e) || (e.labels && e.labels[0] && shows(e.labels[0]));
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || (e.labels && e.labels[0] && e.labels[0].innerText) || e.id || '').replace(/\s+/g, ' ').trim().slice(0, 70);
  const controls = () => [...document.querySelectorAll(SEL)].filter((e) => !e.closest('nav.ostb, footer') && shown(e));
  const off = (e) => e.disabled || e.getAttribute('aria-disabled') === 'true';
  /* A count of what is left changes with every answer, and is still one button. */
  const plain = (e) => name(e).replace(/^\d+ (?=more below|to answer|unanswered)/, 'N ');
  const key = (all, e) => { const n = e.tagName + ' ' + plain(e); return n + ' #' + all.filter((x) => x.tagName + ' ' + plain(x) === n).indexOf(e); };
  /* Everything showing: where it is, what it says and how it looks. */
  const screen = () => {
    const t = top(), out = [];
    for (const e of document.body.querySelectorAll('*')) {
      const r = e.getBoundingClientRect();
      if (r.width < 1 || r.height < 1 || r.bottom <= t || r.top >= innerHeight) continue;
      const own = [...e.childNodes].map((n) => (n.nodeType === 3 ? n.nodeValue.trim() : '')).join('');
      const answer = e.matches(SEL + ',input,select,textarea,details');
      if (!own && !answer) continue;
      const c = getComputedStyle(e);
      out.push([own, answer ? [e.value, e.checked, e.open, e.getAttribute('aria-pressed'), e.getAttribute('aria-checked')].join() : '',
        Math.round(r.left), Math.round(r.top), Math.round(r.width), c.color, c.backgroundColor, c.borderTopColor, c.opacity].join('|'));
    }
    return out.join('\n');
  };
  const heading = () => [...document.querySelectorAll('h1,h2')].filter(shows).map((e) => e.innerText).slice(0, 3).join(' // ') + '|' + (document.querySelector('.tma-progress, .progress') || { innerText: '' }).innerText;

  /* What is wrong with how the screen looks, in words. */
  const looks = () => {
    const vw = innerWidth, phone = vw < 500, out = new Set(), rects = [];
    const seen = (e) => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true });
    const up = (e, f) => { for (let x = e; x && x !== document.body; x = x.parentElement) if (f(x, getComputedStyle(x))) return x; return null; };
    const pen = document.createElement('canvas').getContext('2d');
    const long = (t, c) => { pen.font = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; return pen.measureText(t).width; };
    if (document.documentElement.scrollWidth > vw + 1) out.add(`the page scrolls sideways (${document.documentElement.scrollWidth} wide on ${vw})`);
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const t = n.nodeValue.replace(/\s+/g, ' ').trim(), e = n.parentElement;
      if (!t || !e || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(e.tagName) || e.closest('svg, nav.ostb') || !seen(e)) continue;
      const range = document.createRange(); range.selectNodeContents(n);
      const boxes = [...range.getClientRects()].filter((q) => q.width > 1 && q.height > 1);
      if (!boxes.length) continue;
      const clip = up(e, (x, c) => {
        if (!/hidden|clip/.test(c.overflowX + c.overflowY)) return false;
        const b = x.getBoundingClientRect();
        return b.width <= 2 || b.height <= 2 || boxes.some((q) => q.right > b.right + 1 || q.left < b.left - 1 || q.bottom > b.bottom + 2 || q.top < b.top - 2);
      });
      if (clip && clip.getBoundingClientRect().width <= 2) continue;        // only for a screen reader
      if (/\bundefined\b|\bNaN\b|\[object/.test(t)) out.add(`says "${t.slice(0, 70)}"`);
      if (clip) out.add(`cut off: "${t.slice(0, 60)}"`);
      if (!up(e, (x, c) => /auto|scroll/.test(c.overflowX)) && boxes.some((q) => q.right > vw + 1 || q.left < -1)) out.add(`over the edge: "${t.slice(0, 60)}"`);
      if (!up(e, (x, c) => /fixed|sticky/.test(c.position))) for (const q of boxes) rects.push([q, e, t]);
    }
    rects.sort((a, b) => a[0].top - b[0].top);
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length && rects[j][0].top < rects[i][0].bottom; j++) {
        const [a, ea, ta] = rects[i], [b, eb, tb] = rects[j];
        if (ea === eb || ea.contains(eb) || eb.contains(ea)) continue;
        if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 3 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 5) out.add(`on top of each other: "${ta.slice(0, 36)}" and "${tb.slice(0, 36)}"`);
      }
    }
    for (const i of document.querySelectorAll('input:not([type=hidden]):not([type=radio]):not([type=checkbox]):not([type=file]), select, textarea')) {
      if (!seen(i)) continue;
      const c = getComputedStyle(i), name = i.id || i.dataset.field || i.className || i.tagName;
      const room = i.getBoundingClientRect().width - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((n, k) => n + parseFloat(c[k]), 0);
      const says = i.tagName === 'SELECT' ? (i.options[i.selectedIndex] || {}).text : i.tagName === 'INPUT' && !i.value ? i.placeholder : '';
      if (says && room > 0 && long(says, c) > room + 1) out.add(`too long for its box: "${says}" (${Math.round(long(says, c))} in ${Math.round(room)})`);
      if (phone && parseFloat(c.fontSize) < 16) out.add(`an iPhone zooms in when "${name}" is tapped: its writing is ${c.fontSize}`);
    }
    if (phone) for (const e of document.querySelectorAll('button, summary, select, [role=button], [role=radio], [role=checkbox]')) {
      const r = e.getBoundingClientRect();
      const inText = getComputedStyle(e).display === 'inline' || (e.parentElement.innerText || '').length > (e.innerText || '').length + 60;
      if (seen(e) && r.width > 1 && r.height < 24 && !inText) out.add(`too small to tap: "${name(e)}" is ${Math.round(r.height)} high`);
    }
    return [...out];
  };

  window.__press = {
    looks,
    controls: () => { const all = controls(); return all.filter((e) => !off(e)).map((e) => key(all, e)); },
    heading, went,
    click: (re) => { const e = controls().find((x) => new RegExp(re).test(name(x)) && !off(x)); if (e) e.click(); return !!e; },
    async one(k) {
      const all = controls(), e = all.find((x) => key(all, x) === k);
      if (!e || off(e)) return { gone: true };
      const chosen = (x) => x.getAttribute('aria-pressed') === 'true' || x.getAttribute('aria-checked') === 'true' || !!x.getAttribute('aria-current') || (x.type === 'radio' && x.checked);
      const at = shows(e) ? e : e.labels[0], r = at.getBoundingClientRect();
      if (r.top < top() || r.bottom > innerHeight - 90) at.scrollIntoView({ block: 'center', behavior: 'instant' });
      const href = e.getAttribute('href');
      if (href && href.startsWith('#') && href.length > 1 && !document.querySelector('[data-hash-pages]')) {
        const to = document.getElementById(decodeURIComponent(href.slice(1)));
        if (!to) return { why: 'goes to a part of the page that is not there' };
        if (to.contains(e)) return { why: 'is a link to the section it is already in' };
        return {};
      }
      if (href) return { href: e.href };
      const was = chosen(e), n = went.length, before = screen();
      e.click();
      await new Promise((done) => setTimeout(done, 25));
      await new Promise(requestAnimationFrame);
      const did = went.slice(n), same = screen() === before;
      if (did.some((x) => x !== 'copy')) return { did };
      if (!same) return {};
      if (was) return {};                                  // the answer already chosen
      return { why: did.includes('copy') ? 'copies without saying so' : 'does nothing you can see' };
    },
  };
}

const CONTINUE = '^(Continue|View summary|See grade|See the plan|None of these)';
const PAGES = [
  { path: '/' }, { path: '/aftercare/' }, { path: '/videos/' },
  ...['iv-sedation', 'escort', 'wisdom-tooth-options', 'wisdom-tooth-day', 'implant-options', 'implant-day', 'implant-care'].map((id) => ({ path: `/videos/${id}/` })), { path: '/about/' }, { path: '/terms/' }, { path: '/privacy/' }, { path: '/404.html' },
  { path: '/anticoagulants/' }, { path: '/mronj/' }, { path: '/endocarditis/' }, { path: '/extraction-problems/' },
  { path: '/endocarditis/', name: 'an extraction for a child', ready: async (p) => { for (const s of ['[data-heart="chd"]', '[data-proc="ext"]', '[data-age="child"]']) await p.click(s); await p.fill('#kg', '20'); await p.click('[data-allergy="yes"]'); } },
  ...['bleeding', 'pain', 'swelling', 'numb', 'sinus', 'healing'].map((x) => ({ path: '/extraction-problems/', name: x, ready: async (p) => { await p.click(`[data-problem="${x}"]`); if (x === 'swelling') await p.click('[data-tick="face"]'); } })),
  { path: '/local-anaesthetic/', name: 'with a weight entered', ready: async (p) => { await p.fill('#weight', '70'); } },
  { path: '/asa-assessment/' }, ...Array.from({ length: 7 }, (_, i) => ({ path: '/asa-assessment/', name: `screen ${i + 1}`, begin: true, steps: i })),
  { path: '/sedation/' }, ...Array.from({ length: 9 }, (_, i) => ({ path: '/sedation/', name: i < 8 ? `step ${i + 1}` : 'the record', begin: true, steps: i })),
  { path: '/third-molar/', clock: true },
  /* Every question for one lower tooth, and for an upper one those that differ. */
  { path: '/third-molar/', tooth: '48', clock: true, walk: true }, { path: '/third-molar/', tooth: '18', clock: true, walk: true, from: 8 },
];

(async () => {
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split('?')[0]), f = path.join(ROOT, u.endsWith('/') ? u + 'index.html' : u);
    fs.readFile(f, (err, buf) => { res.writeHead(err ? 404 : 200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream' }); res.end(err ? '' : buf); });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const errors = [];
  let pressed = 0;
  const reached = [];

  /* A question in the third molar tool, answered the ordinary way. It moves on by
     itself, so the page's clock is moved on too. */
  const move = async (p) => { await p.clock.fastForward(700); await p.waitForTimeout(25); };
  const heading = (p) => p.evaluate(() => window.__press.heading());
  const answer = async (p) => {
    const from = await heading(p);
    for (let g = 0; g < 4; g++) {
      const more = await p.evaluate((g) => {
        const h = document.querySelector('#root h2').innerText;
        if (/select any of the following/i.test(h)) return false;
        const group = [...new Set([...document.querySelectorAll('#root [aria-pressed]')].map((b) => b.parentElement))][g];
        if (!group) return false;
        const l = [...group.querySelectorAll('[aria-pressed]')], want = /radiograph available/i.test(h) ? 'Yes' : 'No';
        // "Why is this tooth being considered": the first reason, then Continue
        (l.find((x) => x.innerText.trim() === want) || l[/being considered for extraction/i.test(h) ? 0 : 1]).click();
        return true;
      }, g);
      if (!more) break;
      await move(p);
      if ((await heading(p)) !== from) return;
    }
    await p.evaluate(() => { [...document.querySelectorAll('.tma-nav button')].pop().click(); });
    await move(p);
  };
  const reach = async (p, w) => {
    await p.goto(base + w.path, { waitUntil: 'load' });
    if (w.clock) {
      await p.waitForSelector('#root button'); await p.clock.fastForward(700);
      if (w.tooth) { await p.evaluate((t) => window.__press.click('^' + t + ' '), w.tooth); await move(p); }
      for (let i = 0; i < (w.steps || 0); i++) await answer(p);
    } else {
      if (w.begin) await p.evaluate(() => window.__press.click('^Begin assessment'));
      for (let i = 0; i < (w.steps || 0); i++) { await p.waitForTimeout(15); if (!(await p.evaluate((re) => window.__press.click(re), CONTINUE))) throw new Error(`no way on from: ${await p.evaluate(() => window.__press.heading())}`); }
      await p.waitForTimeout(30);
      if (w.ready) { await w.ready(p); await p.waitForTimeout(30); }
    }
    return heading(p);
  };

  try {
    let last = '';
    const list = PAGES.filter((x) => !only || (x.path + ' ' + (x.name || '')).includes(only));
    for (let w = list.shift(); w; w = list.shift()) {
      if (w.path !== last) { section(w.path); last = w.path; }
      const ctx = await browser.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
      const p = await ctx.newPage();
      p.on('pageerror', (e) => errors.push(`${w.path}: ${e.message}`));
      if (w.clock) await p.clock.install();
      await p.addInitScript(helper);
      if (w.walk && w.steps === undefined) w = { ...w, steps: w.from || 0 };
      const home = await reach(p, w), done = new Set(), bad = [], untidy = new Set();
      const look = async (at) => { for (const x of await p.evaluate(() => window.__press.looks())) untidy.add((at || '') + x); };
      await look();
      await p.setViewportSize({ width: 1280, height: 800 });
      await look('on a computer, ');
      await p.setViewportSize({ width: 390, height: 664 });
      if (w.walk) {
        w.name = `${w.tooth === '18' ? 'upper' : 'lower'} tooth, "${home.split('|')[0].split(' // ').pop().replace(/\s+/g, ' ')}"`;
        if (!/risk profile/i.test(home)) list.unshift({ ...w, steps: w.steps + 1 });
        else reached.push(w.tooth);
      }
      let away = false;
      /* Look again until there is nothing new to press. */
      for (let round = 0; round < 4; round++) {
        if (away) { await reach(p, w); away = false; }
        const controls = () => p.evaluate(() => window.__press.controls());
        const todo = (await controls()).filter((k) => !done.has(k));
        if (!todo.length) break;
        for (let k = todo.shift(); k; k = todo.shift()) {
          if (done.has(k)) continue;
          if (away) { await reach(p, w); away = false; }
          let r = await p.evaluate((k) => window.__press.one(k), k);
          if (w.clock) { await p.clock.fastForward(700); await p.waitForTimeout(20); }
          /* Gone, or nothing happened: try it once on the page as it first was. */
          if (r.gone || r.why) { await reach(p, w); const again = await p.evaluate((k) => window.__press.one(k), k); if (w.clock) { await p.clock.fastForward(700); await p.waitForTimeout(20); } if (!again.gone) r = r.gone || !again.why ? again : r; }
          done.add(k);
          if (r.gone) continue;
          pressed++;
          if (r.href) {
            const u = new URL(r.href);
            const there = u.origin !== base ? /^(https:|tel:|mailto:)/.test(r.href) : fs.existsSync(path.join(ROOT, u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname));
            if (!there) r = { why: 'goes to a page that is not there: ' + r.href };
            else if (u.origin === base && u.hash && u.pathname !== w.path && !/^#(sign-in|cases)$/.test(u.hash) && !new RegExp(`id="${u.hash.slice(1)}"`).test(fs.readFileSync(path.join(ROOT, u.pathname, 'index.html'), 'utf8'))) r = { why: 'goes to a part of a page that is not there: ' + r.href };
          }
          if (r.why) bad.push(`"${k.replace(/^\w+ /, '').replace(/ #0$/, '')}" ${r.why}`);
          away = (await heading(p)) !== home;
          if (!away) await look();
          /* A "Yes" can open more questions, and a "No" after it would close them: do those first. */
          if (!away) todo.unshift(...(await controls()).filter((x) => !done.has(x) && !todo.includes(x)));
        }
      }
      ok(`${w.name || 'the page'}: all ${done.size} things to press do something`, done.size > 0 && !bad.length, bad.join('\n        '));
      ok(`${w.name || 'the page'}: nothing cut off, out of place or too small`, !untidy.size, [...untidy].join('\n        '));
      await ctx.close();
    }
    section('Altogether');
    if (!only) ok('and the third molar tool was followed to its summary, for a lower tooth and an upper one', reached.join() === '48,18', reached.join());
    ok(`pressed ${pressed}, with no script errors`, !errors.length, [...new Set(errors)].join(' | '));
  } finally {
    await browser.close();
    server.close();
  }
  console.log(`\n${pass} passed, ${fail} failed`);
  if (fail) { console.log(failures.map((f) => '  - ' + f).join('\n')); process.exitCode = 1; }
})().catch((e) => { console.error(e); process.exit(1); });
