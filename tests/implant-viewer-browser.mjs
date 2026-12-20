// tests/implant-viewer-browser.mjs — the scan viewer screen, in Chrome.
//
//   npm install playwright-core --no-save
//   CHROME=/path/to/chrome node tests/implant-viewer-browser.mjs [shots-dir]
//
// Serves the site locally with the implant tool's own headers from
// vercel.json (so the page's Content-Security-Policy is in force), opens the
// curved synthetic phantom through the page's own file picker, and works the
// screen as a clinician would: draws the arch on the axial view, measures the
// ridge and the bone above the canal with the ruler, puts both readings into
// the form, and traces the canal. Each click is placed at the screen position
// of a known point of the phantom; the readings must come out right.
//
// It also checks the privacy promises: once the scan is chosen the page makes
// no network request at all, and nothing identifying from the files reaches
// the screen. Not run in CI (it needs Chrome); run it before pushing changes
// to the viewer.
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdtempSync, existsSync, statSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { curvedPhantom, CURVED, onArch, zipFiles } from './phantom.mjs';

const here = dirname(fileURLToPath(import.meta.url)), repo = join(here, '..');
const shots = process.argv[2] || null;
if (shots) mkdirSync(shots, { recursive: true });
let chromium;
try { ({ chromium } = await import('playwright-core')); }
catch { ({ chromium } = await import('/home/claude/render/node_modules/playwright-core/index.mjs')); }

let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };

// The phantom, written to disk as a clinician's export folder would be.
const dir = mkdtempSync(join(tmpdir(), 'phantom-'));
const paths = curvedPhantom().map((bytes, k) => { const p = join(dir, 'IMG' + String(k + 1).padStart(4, '0')); writeFileSync(p, bytes); return p; });
// The same slices zipped, in folders named as an export might name them, with a Mac's extras.
const zipBytes = await zipFiles([...curvedPhantom().map((bytes, k) => ({ name: `Export/SURNAME FORENAME/IMG${String(k + 1).padStart(4, '0')}.dcm`, bytes })),
  { name: '__MACOSX/Export/._IMG0001.dcm', bytes: new Uint8Array(120) }, { name: 'Export/.DS_Store', bytes: new Uint8Array(30) }]);
const zipPath = join(dir, 'export.zip'); writeFileSync(zipPath, zipBytes);

// The implant tool's headers, as Vercel would send them.
const vercel = JSON.parse(readFileSync(join(repo, 'vercel.json'), 'utf8'));
const implantHeaders = (vercel.headers.find((h) => h.source === '/implant/:path*') || { headers: [] }).headers;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' };
const server = createServer((req, res) => {
  let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path.endsWith('/')) path += 'index.html';
  const file = normalize(join(repo, path));
  if (!file.startsWith(repo) || !existsSync(file) || statSync(file).isDirectory()) { res.writeHead(404); res.end(); return; }
  const h = { 'content-type': TYPES[extname(file)] || 'application/octet-stream' };
  if (path.startsWith('/implant/')) implantHeaders.forEach((x) => { h[x.key] = x.value; });
  res.writeHead(200, h); res.end(readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
const requests = [], problems = [];
const posted = [];
page.on('request', (r) => { requests.push(r.url()); if (r.method() !== 'GET' || r.postData()) posted.push(r.method() + ' ' + r.url()); });
page.on('pageerror', (e) => problems.push('page error: ' + e.message));
page.on('console', (m) => { if (m.type() === 'error' && !/_vercel\/insights|404/.test(m.text())) problems.push('console: ' + m.text()); });

try {
  // The tooth chart on a phone: a tap on the middle of each tooth chooses that
  // tooth. (Chrome nudges taps towards the likeliest target; with the teeth's
  // own outlines as targets, taps on molars went to their neighbours.)
  {
    const phone = await browser.newPage({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
    phone.on('pageerror', (e) => problems.push('page error (phone): ' + e.message));
    await phone.goto(base + '/implant/');
    await phone.tap('[data-act="begin"]');
    const ids = await phone.evaluate(() => [...document.querySelectorAll('[data-tooth]')].map((g) => g.getAttribute('data-tooth')));
    const wrong = [];
    for (const t of ids) {
      const c = await phone.evaluate((t) => { const s = document.querySelector(`[data-tooth="${t}"] + .tvis .shape`); s.scrollIntoView({ block: 'center' }); const r = s.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, t);
      await phone.touchscreen.tap(c[0], c[1]);
      const got = await phone.evaluate(() => window.answers.tooth);
      if (got !== t) wrong.push(t + '→' + got);
    }
    ok('on a 360 px phone, a tap on the middle of each of the 28 teeth chooses that tooth', ids.length === 28 && wrong.length === 0, wrong.join(' '));
    ok('and the chart fits the phone\'s width', await phone.evaluate(() => document.documentElement.scrollWidth) <= 360);
    await phone.close();
  }
  await page.goto(base + '/implant/');
  await page.click('[data-act="begin"]');
  await page.click('[data-for="41"] .shape');
  const small = await page.evaluate(() => window.answers.tooth);
  await page.click('[data-for="36"] .shape');
  ok('the tooth chart answers a click on its smallest tooth (41) and on a molar (36)', small === '41' && await page.evaluate(() => window.answers.tooth) === '36' &&
    await page.inputValue('#tooth') === '36');
  await page.click('[data-act="next"]'); await page.click('[data-act="next"]');
  await page.click('.rail button[data-step="3"]');
  ok('the Southern Implants list loads on the Implant step, from /implant/library.js under the page\'s CSP',
    await page.waitForSelector('#lib-line', { timeout: 5000 }).then(() => true, () => false) && requests.some((u) => u.endsWith('/implant/library.js')));
  await page.selectOption('#lib-line', 'ext-hex'); await page.selectOption('#lib-model', 'IBS'); await page.selectOption('#lib-len', '10');
  await page.click('.rail button[data-step="2"]');
  await page.click('[data-act="scan"]');
  await page.waitForSelector('#scan:not([hidden])');
  ok('the viewer opens over the form, from /implant/viewer.js', requests.some((u) => u.endsWith('/implant/viewer.js')));

  const before = requests.length;
  await page.setInputFiles('#scan .sc-files', paths);
  await page.waitForSelector('#scan .sc-main:not([hidden])', { timeout: 30000 });
  ok('the phantom loads through the page\'s own file picker', await page.isVisible('#scan .sc-main'));
  await page.click('[data-sc-mode="implant"]');
  ok('an implant chosen from the library on the form is named in the viewer too', /Southern Implants External Hex Ø3\.75 parallel, 10 mm/.test(await page.textContent('#scan .sc-impname')));
  await page.evaluate(() => { delete window.answers.dia; delete window.answers.len; delete window.answers.implName; delete window.answers.implSize; });
  await page.click('[data-sc-mode="arch"]');
  const dims = await page.textContent('#scan .sc-dims');
  ok('the screen shows the scan\'s size and voxel spacing', /164 × 90 × 112 voxels/.test(dims) && /0\.3 × 0\.3 × 0\.3 mm/.test(dims), dims);

  await page.click('[data-sc="keys"]');
  ok('"Keys" lists the mouse actions and keys', await page.isVisible('#sc-keys') && /Wheel, over the panoramic/.test(await page.textContent('#sc-keys')) &&
    await page.evaluate(() => document.activeElement.dataset.sc === 'keys-close'));
  await page.keyboard.press('Escape');
  ok('Esc closes the list first, leaving the viewer open', await page.isHidden('#sc-keys') && await page.isVisible('#scan .sc-main'));
  await page.keyboard.press('?');
  const byKey = await page.isVisible('#sc-keys');
  await page.keyboard.press('?');
  ok('? shows and hides it', byKey && await page.isHidden('#sc-keys'));
  await page.click('[data-sc="keys"]');
  await page.click('#scan .sc-dims');
  ok('a click anywhere outside the list puts it away', await page.isHidden('#sc-keys') && await page.getAttribute('[data-sc="keys"]', 'aria-expanded') === 'false');
  const stepText = () => page.evaluate(() => [...document.querySelectorAll('#scan .sc-step')].map((b) => b.textContent));
  ok('the four modes are numbered steps, in working order: arch, canal, ruler, implants',
    JSON.stringify(await stepText()) === JSON.stringify(['1Draw the arch', '2Trace the canal', '3Ruler', '4Place implants']), JSON.stringify(await stepText()));
  // In the page: the screen position of a point in patient mm, on a view.
  const at = (view, p) => page.evaluate(async ([view, p]) => {
    const V = await import('/implant/viewer.js');
    const v = window.__implantScan.views()[view];
    v.canvas.scrollIntoView({ block: 'nearest' });
    const r = v.canvas.getBoundingClientRect();
    const m = view === 'pano' ? V.panoFromMm(v.img, p) : V.mmToImage(v.img, p);
    return [r.left + (m.i + 0.5) * v.scale, r.top + (m.j + 0.5) * v.scale];
  }, [view, p]);
  const clickAt = async (view, p) => { const [x, y] = await at(view, p); await page.mouse.click(x, y); };
  const state = (fn) => page.evaluate(`(${fn})(window.__implantScan.state())`);
  const setRange = (sel, v) => page.evaluate(([sel, v]) => { const el = document.querySelector(sel); el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }, [sel, v]);

  await setRange('#scan .sc-slice', 20);
  // Clicked in no particular order, then the last one undone and clicked again.
  for (const d of [-70, 70, 0, -35, 35]) await clickAt('axial', onArch(d, 20));
  await page.click('[data-sc="undo"]');
  const afterUndo = await state((S) => S.archPts.length);
  await clickAt('axial', onArch(35, 20));
  ok('five clicks on the axial view draw the arch, and the panoramic and section appear',
    await state((S) => S.archPts.length === 5 && !!S.arch) && await page.evaluate(() => window.__implantScan.views().pano.canvas.width > 0 && window.__implantScan.views().section.canvas.width > 0));
  ok('Undo takes off the point clicked last', afterUndo === 4);
  const placed = await state((S) => S.archPts.map((p) => p.slice()));
  const order = [-70, -35, 0, 35, 70];
  const offBy = Math.max(...placed.map((p, k) => Math.hypot(p[0] - onArch(order[k], 20)[0], p[1] - onArch(order[k], 20)[1])));
  ok('each arch point lands where it was clicked, in order round the arch whatever the click order (within 0.25 mm)', offBy < 0.25, offBy.toFixed(3));

  // Choose the section at the front of the arch by clicking the panoramic.
  await clickAt('pano', onArch(0, 20));
  const sFront = await page.evaluate(async (p) => { const V = await import('/implant/viewer.js'); return V.archParam(window.__implantScan.state().arch, p).s; }, onArch(0, 20));
  const sNow = await state((S) => S.s);
  ok('a click on the panoramic moves the section there', Math.abs(sNow - sFront) < 0.5, sNow + ' vs ' + sFront);
  await setRange('#scan .sc-pos', sFront);
  const side = await page.isHidden('#scan .sc-side');
  ok('on a curved arch the buccal side is not flagged as a guess', side);

  ok('with the arch drawn, step 1 shows a tick and says it is done', (await stepText())[0] === '\u2713Draw the arch (done)');
  // The wheel: over the axial view it moves the slice, over the panoramic the section.
  const wheelOver = async (view, dy, times = 1) => {
    const r = await page.evaluate((v) => { const c = window.__implantScan.views()[v].canvas, b = c.getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; }, view);
    await page.mouse.move(r[0], r[1]);
    for (let k = 0; k < times; k++) { await page.mouse.wheel(0, dy); await page.waitForTimeout(30); }
  };
  const h0 = await state((S) => S.h), hStep = await state((S) => S.frame.hStep);
  await wheelOver('axial', -100, 3);
  const h3 = await state((S) => S.h), slider3 = +(await page.inputValue('#scan .sc-slice'));
  await wheelOver('axial', 40, 2);
  const hTrack = await state((S) => S.h);
  await wheelOver('axial', 40);
  const hTrack2 = await state((S) => S.h);
  ok('scrolling up over the axial view moves the slice up one slice a notch, and the slider follows',
    Math.abs(h3 - h0 - 3 * hStep) < 1e-6 && Math.abs(slider3 - h3) < 1e-6, `${h0} → ${h3}, slider ${slider3}`);
  ok('small trackpad movements add up to a notch before the slice moves', Math.abs(hTrack - h3) < 1e-6 && Math.abs(hTrack2 - (h3 - hStep)) < 1e-6, `${h3}, ${hTrack}, ${hTrack2}`);
  await setRange('#scan .sc-slice', 20);
  const s0 = await state((S) => S.s);
  await wheelOver('pano', 100, 2);
  ok('scrolling over the panoramic moves the cross-section along the arch, 1 mm a notch', Math.abs(await state((S) => S.s) - s0 - 2) < 1e-6);
  await setRange('#scan .sc-pos', sFront);
  if (shots) await page.screenshot({ path: join(shots, 'viewer-arch.png') });
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.waitForTimeout(100);
  const fits = await page.evaluate(() => ['axial', 'section', 'pano'].every((k) => {
    const r = window.__implantScan.views()[k].canvas.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight && r.height > 100; }));
  ok('on a 1366 x 768 laptop screen all three views are in sight without scrolling', fits);
  if (shots) await page.screenshot({ path: join(shots, 'viewer-laptop.png') });
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.waitForTimeout(100);

  // Ruler: ridge width at 5 mm below the crest.
  await page.click('[data-sc-mode="ruler"]');
  const { R, half, canalLingual } = CURVED;
  await clickAt('section', onArch(0, 25, R + half));
  await clickAt('section', onArch(0, 25, R - half));
  const width = await state((S) => S.ruler && S.ruler.dist);
  ok('the ruler reads the 7.0 mm ridge as 7.0 (within 0.1)', width !== null && Math.abs(width - 7) <= 0.1, String(width));
  const reading = await page.textContent('#scan .sc-reading');
  ok('and shows it to one decimal place', /7\.0 mm|6\.9 mm|7\.1 mm/.test(reading), reading);
  await page.click('[data-sc-use="bl"]');
  ok('"Bone width" puts the reading into the form', await page.evaluate(() => window.answers.bl) === (Math.round(width * 10) / 10).toFixed(1));
  if (shots) await page.screenshot({ path: join(shots, 'viewer-ruler.png') });

  // Zoom. The wheel zooms about the cursor: the point under it stays under it.
  const under = (x, y) => page.evaluate(async ([x, y]) => {
    const V = await import('/implant/viewer.js'), v = window.__implantScan.views().section, r = v.canvas.getBoundingClientRect();
    return V.imageToMm(v.img, (x - r.left) / v.scale - 0.5, (y - r.top) / v.scale - 0.5);
  }, [x, y]);
  const [ex, ey] = await at('section', onArch(0, 25, R + half));
  const before3d = await under(ex, ey);
  await page.mouse.move(ex, ey);
  await page.mouse.wheel(0, -100);
  await page.waitForTimeout(50);
  const after3d = await under(ex, ey), zoomNow = await state((S) => S.zoom);
  const drift = Math.hypot(...before3d.map((x, k) => x - after3d[k]));
  ok('the mouse wheel zooms the cross-section about the cursor (the point under it moves less than 0.05 mm)', zoomNow > 1.2 && drift < 0.05, `zoom ${zoomNow}, drift ${drift.toFixed(3)}`);
  await page.click('[data-sc="zoom-reset"]');
  for (let k = 0; k < 3; k++) await page.click('[data-sc="zoom-in"]');
  ok('the + button steps the zoom to 3×, and the caption says so', await state((S) => S.zoom) === 3 && (await page.textContent('#scan .sc-zoomval')).trim() === '3×');
  ok('at 3× the section is cut three times finer, not just enlarged', await page.evaluate(() => Math.abs(window.__implantScan.views().section.img.step - 0.1 / 3) < 1e-9));
  await page.click('[data-sc-mode="ruler"]');
  await clickAt('section', onArch(0, 25, R + half));
  await clickAt('section', onArch(0, 25, R - half));
  const width3 = await state((S) => S.ruler && S.ruler.dist);
  ok('at 3× the ruler reads the 7.0 mm ridge to within 0.05 mm', width3 !== null && Math.abs(width3 - 7) <= 0.05, String(width3));
  // A measurement begun zoomed in and finished at the full view still stands.
  await clickAt('section', onArch(0, 25, R + half));
  await page.click('[data-sc="zoom-reset"]');
  const kept = await state((S) => S.ruler && S.ruler.pts.length);
  await clickAt('section', onArch(0, 25, R - half));
  const across = await state((S) => S.ruler && S.ruler.dist);
  ok('a measurement started at 3× and finished at the full view keeps its first point', kept === 1 && Math.abs(across - 7) <= 0.1, `${kept}, ${across}`);
  if (shots) {
    for (let k = 0; k < 2; k++) await page.click('[data-sc="zoom-in"]');
    await page.screenshot({ path: join(shots, 'viewer-zoom.png') });
    await page.click('[data-sc="zoom-reset"]');
  }
  ok('moving to another section ends a measurement on the old one', await (async () => {
    await clickAt('section', onArch(0, 25, R)); await page.click('[data-sc="next"]');
    return await state((S) => S.ruler === null); })());
  await page.click('[data-sc="prev"]');
  await setRange('#scan .sc-pos', sFront);

  // Ruler: crest to the roof of the canal, straight down over the canal.
  await clickAt('section', onArch(0, 30, R - canalLingual));
  await clickAt('section', onArch(0, 16.5, R - canalLingual));
  const height = await state((S) => S.ruler && S.ruler.dist);
  ok('crest to canal roof reads 13.5 mm (within 0.1)', height !== null && Math.abs(height - 13.5) <= 0.1, String(height));
  const heightBtn = await page.textContent('[data-sc-use="ht"]');
  ok('the height button names the structure it is measured to', /inferior alveolar canal/.test(heightBtn), heightBtn);
  await page.click('[data-sc-use="ht"]');
  ok('and puts the reading into the form', await page.evaluate(() => window.answers.ht) === (Math.round(height * 10) / 10).toFixed(1));
  ok('the panel lists what is now in the form', /from the ruler/.test(await page.textContent('#scan .sc-form')));

  // A measurement started on one view and finished on another starts afresh.
  await clickAt('section', onArch(0, 25, R));
  await clickAt('pano', onArch(10, 25));
  const rs = await state((S) => S.ruler && { view: S.ruler.view, n: S.ruler.pts.length });
  ok('a second point on a different view starts a new measurement, never a cross-view distance', rs && rs.view === 'pano' && rs.n === 1, JSON.stringify(rs));
  await page.click('[data-sc="clear"]');

  // Canal: the clinician clicks the canal centre on three sections.
  await page.click('[data-sc-mode="canal"]');
  for (const d of [-40, 0, 40]) {
    const s = await page.evaluate(async (p) => { const V = await import('/implant/viewer.js'); return V.archParam(window.__implantScan.state().arch, p).s; }, onArch(d, 20));
    await setRange('#scan .sc-pos', s);
    await clickAt('section', onArch(d, 15, R - canalLingual));
  }
  const s20 = await page.evaluate(async (p) => { const V = await import('/implant/viewer.js'); return V.archParam(window.__implantScan.state().arch, p).s; }, onArch(20, 20));
  await setRange('#scan .sc-pos', s20);
  const shown = await page.evaluate(async () => {
    const V = await import('/implant/viewer.js'), S = window.__implantScan.state(), img = window.__implantScan.views().section.img;
    const x = V.canalCrossing(S.path, img); return x && x.p;
  });
  const truth = onArch(20, 15, R - canalLingual);
  const miss = shown ? Math.hypot(shown[0] - truth[0], shown[1] - truth[1], shown[2] - truth[2]) : Infinity;
  ok('three canal points; on a section between them the traced canal is drawn on the canal (within 0.3 mm)', miss < 0.3, miss.toFixed(3));
  await clickAt('axial', onArch(0, 20));
  ok('a canal click off the cross-section is refused with a reason', /on the cross-section/.test(await page.textContent('#scan .sc-hint')) && await state((S) => S.canal.length === 3));
  if (shots) await page.screenshot({ path: join(shots, 'viewer-canal.png') });

  // The only requests allowed after the scan is chosen are the site's own
  // font files, fetched the first time the screen uses a typeface: plain GETs
  // that carry nothing. Anything else fails.
  const after = requests.slice(before).filter((u) => !/^http:\/\/127\.0\.0\.1:\d+\/fonts\/[\w-]+\.woff2$/.test(u));
  // The planned implants.
  await page.click('[data-sc-mode="implant"]');
  ok('with no implant size in the form, placing one asks for the size first', /Give implant 1 a size in the panel first/.test(await page.textContent('#scan .sc-hint')));
  await clickAt('section', onArch(20, 30));
  ok('and a click on the section places nothing until the size is given', await state((S) => S.implants[0].platform === null));
  await page.fill('#scan .sc-dia', '4.1'); await page.press('#scan .sc-dia', 'Tab');
  await page.fill('#scan .sc-len', '10'); await page.press('#scan .sc-len', 'Tab');
  ok('the sizes typed in the panel go into the form, for implant 1', await page.evaluate(() => window.answers.dia === '4.1' && window.answers.len === '10'));
  await page.fill('#scan .sc-len', 'ten'); await page.press('#scan .sc-len', 'Tab');
  ok('a size that is not a measurement is refused, and the form keeps 10', await page.evaluate(() => window.answers.len === '10') &&
    /not a measurement/.test(await page.textContent('#scan .sc-impread')));
  await page.fill('#scan .sc-len', '10'); await page.press('#scan .sc-len', 'Tab');
  await clickAt('section', onArch(20, 30));
  ok('one click on the section places it upright, platform where clicked', await state((S) => S.implants[0].platform && !S.implants[0].angled && Math.abs(S.implants[0].axis[2] + 1) < 1e-9));
  await clickAt('section', onArch(20, 34));
  ok('a click above the platform does not angle it, and says why', await state((S) => !S.implants[0].angled) && /below the platform/.test(await page.textContent('#scan .sc-hint')));
  await clickAt('section', onArch(20, 20, R - 1));
  const tilt = await page.evaluate(async () => { const V = await import('/implant/viewer.js'), S = window.__implantScan.state(); return V.implantTilt(S.implants[0], S.frame.up); });
  ok('a click below angles it along that line (1 mm lingual over 10 mm: 5.7°)', await state((S) => S.implants[0].angled) && Math.abs(tilt - Math.atan(1 / 10) * 180 / Math.PI) < 0.6, tilt.toFixed(2));
  ok('the panel gives its size and angle', /Implant 1: 4\.1 × 10\.0 mm, [56]° from upright/.test(await page.textContent('#scan .sc-impread')), await page.textContent('#scan .sc-impread'));
  const drawn = await page.evaluate(async () => {
    const V = await import('/implant/viewer.js'), S = window.__implantScan.state(), vs = window.__implantScan.views();
    const imp = { platform: S.implants[0].platform, axis: S.implants[0].axis, diameter: 4.1, length: 10 };
    return { sec: !!V.implantOnImage(imp, vs.section.img), pano: V.implantOnPano(imp, vs.pano.img).length > 0, ax: !!V.implantOnAxial(imp, vs.axial.img, S.h, S.frame.up) };
  });
  ok('it is drawn on the section, the panoramic and the axial slice through it', drawn.sec && drawn.pano && drawn.ax, JSON.stringify(drawn));
  if (shots) await page.screenshot({ path: join(shots, 'viewer-implant.png') });

  // From the library: a Southern Implants External Hex Co-Axis Ø4.0, 12°, 10 mm.
  await page.selectOption('#scan .sc-libline', 'co-axis');
  await page.selectOption('#scan .sc-libmodel', 'IBT12D');
  await page.selectOption('#scan .sc-liblen', '10');
  ok('choosing it from the library puts its widest diameter and overall length into the form (4.07 x 10.9)',
    await page.evaluate(() => window.answers.dia === '4.07' && window.answers.len === '10.9'));
  ok('and names it in the panel', /Southern Implants External Hex Co-Axis Ø4\.0, 12°, 10 mm \(10\.9 mm overall\)/.test(await page.textContent('#scan .sc-impname')));
  ok('and the form\'s plan names it too', await page.evaluate(() => /Implant: Southern Implants External Hex Co-Axis Ø4\.0, 12°, 10 mm/.test(window.__implant.planText(window.__implant.evaluate(window.answers)))));
  await page.fill('#scan .sc-len', '11'); await page.press('#scan .sc-len', 'Tab');
  ok('typing a size of its own drops the library name, as it is no longer that implant', (await page.textContent('#scan .sc-impname')).trim() === '');
  await page.selectOption('#scan .sc-liblen', '10');

  // Two implants side by side along the arch.
  const pointAlong = (from, mm) => page.evaluate(async ([p, mm]) => {
    const V = await import('/implant/viewer.js'), S = window.__implantScan.state();
    return V.archPointMm(S.arch, V.archParam(S.arch, p).s + mm, 28);
  }, [from, mm]);
  const p1 = await pointAlong(onArch(-30, 28), 0);
  await clickAt('pano', p1);
  await page.click('[data-sc="imp-add"]');
  ok('"Add another implant" makes implant 2, at the size of the one before', await state((S) => S.implants.length === 2 && S.active === 1 && S.implants[1].dia === 4.07 && S.implants[1].len === 10.9));
  await page.selectOption('#scan .sc-liblen', '13');
  ok('and choosing a longer size for implant 2 changes implant 2, not the form', await state((S) => S.implants[1].len === 13.9) &&
    await page.evaluate(() => window.answers.len === '10.9'));
  await clickAt('pano', await pointAlong(onArch(-30, 28), 6));
  const tooClose = await page.textContent('#scan .sc-gaps');
  ok('two 4.07 mm implants 6 mm apart along the arch: about 1.9 mm between them, flagged against 3.0', /Implants 1 and 2: (1\.[7-9]|2\.[0-1]) mm apart \(needs 3\.0 mm\)/.test(tooClose) &&
    await page.evaluate(() => document.querySelector('#scan .sc-gaps li').classList.contains('bad')), tooClose);
  if (shots) await page.screenshot({ path: join(shots, 'viewer-two-implants.png') });
  await clickAt('pano', await pointAlong(onArch(-30, 28), 7.6));
  const spaced = await page.textContent('#scan .sc-gaps');
  ok('moved to 7.6 mm apart: about 3.5 mm, and no longer flagged', /Implants 1 and 2: 3\.[2-7] mm apart/.test(spaced) &&
    await page.evaluate(() => document.querySelector('#scan .sc-gaps li').classList.contains('ok')), spaced);
  await page.click('[data-imp="0"]');
  const sImp1 = await page.evaluate(async () => { const V = await import('/implant/viewer.js'), S = window.__implantScan.state(); return V.archParam(S.arch, S.implants[0].platform).s; });
  ok('choosing implant 1 brings up the cross-section through it', Math.abs(await state((S) => S.s) - sImp1) < 0.01);
  ok('choosing implant 1 makes it the one being edited, and the panel shows its size', await state((S) => S.active === 0) && await page.inputValue('#scan .sc-dia') === '4.07');
  await page.click('[data-imp="1"]'); await page.click('[data-sc="imp-remove"]');
  ok('"Remove this one" takes implant 2 away', await state((S) => S.implants.length === 1 && S.active === 0));
  await page.click('[data-sc="undo"]');
  ok('Undo on implant 1 takes away its position but not its size, which is the form\'s',
    await state((S) => S.implants.length === 1 && S.implants[0].platform === null) && await page.evaluate(() => window.answers.dia === '4.07'));

  ok('steps 1 to 3 are ticked once the arch, canal and a measurement are done; step 4 once an implant is placed',
    JSON.stringify(await stepText()) === JSON.stringify(['\u2713Draw the arch (done)', '\u2713Trace the canal (done)', '\u2713Ruler (done)', '4Place implants']), JSON.stringify(await stepText()));
  // Grey presets, from the scan's own values.
  const win0 = await state((S) => ({ ...S.win }));
  await page.click('[data-sc="grey-bone"]');
  const winBone = await state((S) => ({ ...S.win }));
  const want = await page.evaluate(async () => { const V = await import('/implant/viewer.js'); return V.greyPresets(window.__implantScan.state().vol).bone; });
  ok('"Bone" sets the window from the scan\'s grey values, and moves the sliders to match',
    Math.abs(winBone.level - (want.lo + want.hi) / 2) < 0.01 * win0.width && Math.abs(winBone.width - (want.hi - want.lo)) < 0.02 * win0.width &&
    await page.inputValue('#scan .sc-bright') !== '500', JSON.stringify({ winBone, want }));
  await page.click('[data-sc="grey-soft"]');
  const winSoft = await state((S) => ({ ...S.win }));
  ok('"Soft tissue" sets a lower window than "Bone"', winSoft.level < winBone.level);
  await page.click('[data-sc="grey-reset"]');
  ok('"Reset grey" goes back to the scan\'s own full range', await state((S) => S.win.level) === win0.level && await state((S) => S.win.width) === win0.width);

  // Dragging: what each mode placed can be moved by its grip.
  const dragFrom = async (view, from, to) => {
    const [x0, y0] = await at(view, from), [x1, y1] = await at(view, to);
    await page.mouse.move(x0, y0); await page.mouse.down();
    await page.mouse.move(x1, y1, { steps: 6 }); await page.mouse.up();
    await page.waitForTimeout(30);
  };
  const sOf = (p) => page.evaluate(async (p) => { const V = await import('/implant/viewer.js'); return V.archParam(window.__implantScan.state().arch, p).s; }, p);
  const gap3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  await setRange('#scan .sc-pos', sFront);
  await page.click('[data-sc-mode="ruler"]');
  await clickAt('section', onArch(0, 25, R + half + 1.5));
  await clickAt('section', onArch(0, 25, R - half));
  const wide = await state((S) => S.ruler.dist);
  await dragFrom('section', onArch(0, 25, R + half + 1.5), onArch(0, 25, R + half));
  const dragged = await state((S) => ({ n: S.ruler.pts.length, d: S.ruler.dist }));
  ok('a measurement end can be dragged: 8.5 mm becomes the 7.0 mm ridge (within 0.15), with no new point from the drag',
    Math.abs(wide - 8.5) < 0.15 && dragged.n === 2 && Math.abs(dragged.d - 7) < 0.15, `${wide} → ${JSON.stringify(dragged)}`);
  ok('and the reading follows', /(6\.9|7\.0|7\.1) mm/.test(await page.textContent('#scan .sc-reading')));
  await page.click('[data-sc="clear"]');

  await page.click('[data-sc-mode="canal"]');
  const canalWas = await state((S) => S.canal[1].slice());
  await dragFrom('section', onArch(0, 15, R - canalLingual), onArch(0, 17, R - canalLingual));
  const canalNow = await state((S) => ({ n: S.canal.length, p: S.canal[1].slice() }));
  ok('a canal point can be dragged on its section (2 mm up), and nothing is added', canalNow.n === 3 && Math.abs(canalNow.p[2] - canalWas[2] - 2) < 0.2, JSON.stringify(canalNow));
  await dragFrom('section', onArch(0, 17, R - canalLingual), onArch(0, 15, R - canalLingual));
  ok('and dragged back', await state((S) => Math.abs(S.canal[1][2] - 15) < 0.2));

  await page.click('[data-sc-mode="implant"]');
  await clickAt('section', onArch(0, 30));
  await dragFrom('section', onArch(0, 30), onArch(0, 28, R - 1));
  const moved = await state((S) => ({ p: S.implants[0].platform, axis: S.implants[0].axis, angled: S.implants[0].angled }));
  ok('the implant\'s platform can be dragged on the section, and it keeps its angle', gap3(moved.p, onArch(0, 28, R - 1)) < 0.2 && Math.abs(moved.axis[2] + 1) < 1e-9 && !moved.angled, JSON.stringify(moved));
  const apexAt = onArch(0, 28 - 10.9, R - 1), apexTo = onArch(0, 28 - 10.9, R - 2);
  await dragFrom('section', apexAt, onArch(0, 31, R - 1));
  ok('dragging the apex above the platform is refused, and it stays upright', await state((S) => Math.abs(S.implants[0].axis[2] + 1) < 1e-9));
  await dragFrom('section', apexAt, apexTo);
  const tilt2 = await page.evaluate(async () => { const V = await import('/implant/viewer.js'), S = window.__implantScan.state(); return V.implantTilt({ axis: S.implants[0].axis }, S.frame.up); });
  ok('its apex can be dragged to angle it (1 mm over 10.9 mm: 5.2°)', Math.abs(tilt2 - Math.atan(1 / 10.9) * 180 / Math.PI) < 0.6, tilt2.toFixed(2));
  const pWas = await state((S) => S.implants[0].platform.slice()), sWas = await sOf(pWas);
  await dragFrom('pano', pWas, await pointAlong(pWas, 5));
  const pNow = await state((S) => S.implants[0].platform.slice()), sNow2 = await sOf(pNow);
  const depths = await page.evaluate(async ([a, b]) => { const V = await import('/implant/viewer.js'), S = window.__implantScan.state(); return [V.archParam(S.arch, a).depth, V.archParam(S.arch, b).depth]; }, [pWas, pNow]);
  ok('on the panoramic it drags along the arch (5 mm), keeping its place across the ridge', Math.abs(sNow2 - sWas - 5) < 0.3 && Math.abs(depths[0] - depths[1]) < 0.05, `${(sNow2 - sWas).toFixed(2)}, ${depths.map((d) => d.toFixed(3))}`);
  ok('and the cross-section follows it there', Math.abs(await state((S) => S.s) - sNow2) < 0.3);
  await page.click('[data-sc="undo"]');

  // Angles, the crown axis with the Co-Axis angles, and images for the plan.
  const reqAt = requests.length;
  await setRange('#scan .sc-pos', sFront);
  await page.click('[data-sc-mode="ruler"]');
  await page.click('[data-sc-rk="angle"]');
  ok('the ruler can measure an angle instead, with its own instructions', /three points/.test(await page.textContent('#scan .sc-hint')) &&
    await page.getAttribute('[data-sc-rk="angle"]', 'aria-pressed') === 'true');
  await clickAt('section', onArch(0, 30, R + 6));
  await clickAt('section', onArch(0, 30, R));
  ok('after two points it asks for the end of the second arm', /second arm/.test(await page.textContent('#scan .sc-reading')));
  await clickAt('section', onArch(0, 20, R));
  const right = await state((S) => S.ruler && S.ruler.deg);
  ok('a right angle at the crest reads 90° (within 1°)', right !== null && Math.abs(right - 90) < 1, String(right));
  ok('the reading is in whole degrees, and an angle cannot go into a measurement box', /9[01]°/.test(await page.textContent('#scan .sc-reading')) &&
    await page.evaluate(() => [...document.querySelectorAll('#scan [data-sc-use]')].every((b) => b.disabled)));
  await dragFrom('section', onArch(0, 20, R), onArch(0, 24, R + 6));
  const half45 = await state((S) => ({ n: S.ruler.pts.length, d: S.ruler.deg }));
  ok('its points can be dragged: the second arm moved to 45° reads 45° (within 1.5°)', half45.n === 3 && Math.abs(half45.d - 45) < 1.5, JSON.stringify(half45));
  await clickAt('pano', onArch(10, 25));
  ok('an angle on the panoramic is refused, as the panoramic is unrolled from a curve', /unrolled/.test(await page.textContent('#scan .sc-hint')) && await state((S) => S.ruler.view === 'section'));
  await page.click('[data-sc-rk="distance"]');
  ok('back to distances, the angle is gone', await state((S) => S.ruler === null && S.rulerKind === 'distance'));

  await page.click('[data-sc-mode="implant"]');
  await clickAt('section', onArch(0, 30));
  await page.click('[data-sc="crown"]');
  ok('"Mark the crown axis" asks for two points along the crown', /long axis of the crown/.test(await page.textContent('#scan .sc-hint')) &&
    await page.getAttribute('[data-sc="crown"]', 'aria-pressed') === 'true');
  await clickAt('section', onArch(0, 39, R - 3.6));
  const still = await state((S) => ({ p: S.implants[0].platform.slice(), draft: !!S.crownDraft }));
  ok('and a first click there does not move the implant', gap3(still.p, onArch(0, 30)) < 0.2 && still.draft, JSON.stringify(still));
  await clickAt('section', onArch(0, 27, R));
  const crown = await page.evaluate(async () => {
    const V = await import('/implant/viewer.js'), S = window.__implantScan.state(), c = S.implants[0].crown;
    const d = [c.pts[1][0] - c.pts[0][0], c.pts[1][1] - c.pts[0][1], c.pts[1][2] - c.pts[0][2]];
    return { th: V.crownAngle(S.implants[0].axis, d, c.u, S.frame.up), text: document.querySelector('#scan .sc-crown').textContent, marking: S.crownMark };
  });
  ok('an upright implant under a crown axis leaning 16.7° is 16.7° buccal of it (within 1°)', Math.abs(crown.th - 16.7) < 1 && !crown.marking, crown.th.toFixed(2));
  ok('the panel says where the screw access comes out, in words', /Crown axis: the implant's axis is 1[67]° buccal of it, so a straight implant's screw access comes out buccal to the crown axis\./.test(crown.text), crown.text);
  ok('it allows for the 12° of the Co-Axis implant chosen, turned lingually at a lower site', /As a 12° Co-Axis implant, with its angle turned lingually, it leaves [456]° buccal\./.test(crown.text), crown.text);
  ok('and gives each Co-Axis angle in the library with what it leaves, and the nearest',
    /12° leaves [456]° buccal \(Deep Conical, Deep Conical INVERTA, External Hex Co-Axis\); 24° leaves [678]° lingual \(External Hex Co-Axis\); 36° leaves (1[89]|20)° lingual \(External Hex Co-Axis\)\. Nearest: 12°\./.test(crown.text), crown.text);
  if (shots) await page.screenshot({ path: join(shots, 'viewer-crown.png') });
  await clickAt('pano', await pointAlong(onArch(0, 28), 5));
  ok('with the implant moved 5 mm along the arch, it asks for the crown axis to be marked again there', /marked [45]\.\d mm along the arch from the implant/.test(await page.textContent('#scan .sc-crown')),
    await page.textContent('#scan .sc-crown'));
  await page.click('[data-sc="crown-clear"]');
  ok('"Clear it" takes the crown axis away', await state((S) => !S.implants[0].crown) && /Optional: mark the crown/.test(await page.textContent('#scan .sc-crown')));

  // A second implant beside it: the angle between them.
  await page.click('[data-sc="imp-add"]');
  await clickAt('pano', await pointAlong(onArch(0, 28), 13));
  ok('two upright implants: 0° between their long axes', /; 0° between their long axes/.test(await page.textContent('#scan .sc-gaps')), await page.textContent('#scan .sc-gaps'));
  // On its section: a click on its platform, then one 1 mm lingual and 10 mm below it.
  const p2 = await state((S) => S.implants[1].platform.slice());
  await clickAt('section', p2);
  const lingualOf = await page.evaluate(async (p) => {
    const V = await import('/implant/viewer.js'), S = window.__implantScan.state(), img = window.__implantScan.views().section.img;
    const m = V.mmToImage(img, p); return V.imageToMm(img, m.i + 1 / img.step, m.j + 10 / img.step);
  }, p2);
  await clickAt('section', lingualOf);
  const between = await page.textContent('#scan .sc-gaps');
  ok('angled 1 mm lingually over 10 mm, they are 6° apart (5.7°)', /; [56]° between their long axes/.test(between), between);

  // Images: a view as drawn, into the plan, and nowhere else.
  await page.click('[data-sc="shot"][data-shot="section"]');
  ok('"Add to plan: Cross-section" adds the view to the plan, and says so', /Cross-section added to the plan/.test(await page.textContent('#scan .sc-hint')) &&
    await page.evaluate(() => window.__implant.shotCount() === 1));
  await page.click('[data-sc="shot"][data-shot="pano"]');
  const summary = await page.evaluate(async () => (await import('/implant/viewer.js')).planSummary());
  ok('the viewer\'s summary for the plan lists both implants and the pair, with the angle between them',
    summary.items.length === 3 && /^Implant 1 \(the one assessed here\): Southern Implants External Hex Co-Axis Ø4\.0, 12°, 10 mm/.test(summary.items[0].text) &&
    /^Implants 1 and 2: .* mm apart \(needs 3\.0 mm\), [56]° between their long axes\.$/.test(summary.items[2].text), JSON.stringify(summary));
  await page.click('[data-sc="back"]');
  await page.click('.rail button[data-step="plan"]');
  const plan = await page.evaluate(() => ({
    imgs: [...document.querySelectorAll('.shots:not(.letter-shots) img')].map((i) => i.src.slice(0, 23)),
    caps: [...document.querySelectorAll('.shots:not(.letter-shots) figcaption')].map((f) => f.textContent),
    letter: document.querySelectorAll('#letter .letter-shots img').length,
    onScan: [...document.querySelectorAll('h3.block')].some((h) => h.textContent === 'Planned on the scan'),
    text: window.__implant.planText(window.__implant.evaluate(window.answers))
  }));
  ok('the plan shows the two images, as JPEGs held in the page', plan.imgs.length === 2 && plan.imgs.every((s) => s === 'data:image/jpeg;base64,'), JSON.stringify(plan.imgs));
  ok('each with a caption: the site, the view and the implant on it', /^Site 36\. Cross-section, [\d.]+ mm along the arch; implant 2, 4\.1 × 10\.9 mm, [56]° from upright\./.test(plan.caps[0]), plan.caps[0]);
  ok('the letter holds them too, for when it is printed', plan.letter === 2);
  ok('the plan has the implants as planned on the scan, and the copied plan says the images are in the printed plan',
    plan.onScan && /Planned on the scan:\n  Implant 1 \(the one assessed here\)/.test(plan.text) && /Images: 2 from the scan, in the printed plan\./.test(plan.text), plan.text);
  await page.click('[data-act="shot-remove"][data-i="0"]');
  ok('"Remove" takes an image off the plan', await page.evaluate(() => window.__implant.shotCount() === 1 && document.querySelectorAll('.shots:not(.letter-shots) img').length === 1));
  if (shots) await page.screenshot({ path: join(shots, 'plan-images.png'), fullPage: true });
  const added = requests.slice(reqAt).filter((u) => !/^http:\/\/127\.0\.0\.1:\d+\/fonts\/[\w-]+\.woff2$/.test(u));
  ok('none of this made a request: the images go no further than the page', added.length === 0 && posted.length === 0, added.join(', '));
  await page.click('.rail button[data-step="2"]');
  await page.click('[data-act="scan"]');
  await page.click('[data-imp="1"]'); await page.click('[data-sc="imp-remove"]');
  await page.click('[data-sc="undo"]');

  await page.click('[data-sc-mode="arch"]');
  const archWas = await state((S) => S.archPts[3].slice());
  await setRange('#scan .sc-slice', 40);
  const [hx, hy] = await at('axial', onArch(35, 20)); await page.mouse.move(hx, hy);
  ok('over a point that can be dragged, the pointer becomes a hand', await page.evaluate(() => window.__implantScan.views().axial.canvas.style.cursor === 'grab'));
  const archTo = [...onArch(35, 20, R + 1.5).slice(0, 2), archWas[2]];
  await dragFrom('axial', onArch(35, 20), archTo);
  const archNow = await state((S) => ({ n: S.archPts.length, p: S.archPts[3].slice(), order: S.archOrder.length }));
  const throughIt = await page.evaluate(async (p) => { const V = await import('/implant/viewer.js'); return Math.abs(V.archParam(window.__implantScan.state().arch, p).depth); }, archNow.p);
  ok('an arch point can be dragged on the axial view, at its own height whatever slice is shown; the arch is redrawn through it, and no point is added',
    archNow.n === 5 && archNow.order === 5 && gap3(archNow.p, archTo) < 0.3 && throughIt < 0.05, JSON.stringify(archNow) + ' ' + throughIt);
  ok('letting go redraws the panoramic and the section along the new arch', await page.evaluate(() => {
    const S = window.__implantScan.state(), vs = window.__implantScan.views(); return vs.pano.img.arch === S.arch && vs.section.img.plane.startsWith(S.archVersion + '|'); }));
  ok('the canal is kept when the arch moves', await state((S) => S.canal.length === 3 && S.path.length > 3));
  await dragFrom('axial', archTo, archWas);
  await setRange('#scan .sc-slice', 20);
  await page.mouse.move(10, 10);
  if (shots) await page.screenshot({ path: join(shots, 'viewer-dragged.png') });

  ok('after the scan was chosen, the page made no request but for its own font files', after.length === 0 && posted.length === 0, after.concat(posted).join(', '));
  const text = await page.evaluate(() => document.body.innerText);
  ok('nothing identifying from the files is on the screen (name, ID, birth date, file names)', !/SENTINEL|19000101|IMG0/.test(text));

  await page.goBack();
  await page.waitForTimeout(100);
  ok('the browser\'s Back closes the viewer, leaving the form on Bone and space and the scan loaded',
    await page.isHidden('#scan') && await page.isVisible('[data-act="scan"]') && await state((S) => !!S.vol && S.archPts.length === 5));
  await page.goForward();
  await page.waitForTimeout(100);
  ok('and Forward opens it again, where it was', await page.isVisible('#scan .sc-main') && await state((S) => S.archPts.length === 5));
  await page.click('[data-sc="back"]');
  await page.waitForTimeout(100);
  ok('"Back to the form" takes the viewer\'s history entry off too, so the next Back moves a step',
    await page.evaluate(() => !history.state.scan && history.state.step === 2));
  ok('Back to the form shows the two readings in their boxes',
    await page.inputValue('#in-bl') === (Math.round(width * 10) / 10).toFixed(1) && await page.inputValue('#in-ht') === (Math.round(height * 10) / 10).toFixed(1));
  await page.click('[data-act="scan"]');
  ok('reopening the viewer keeps the scan, the arch and the canal', await state((S) => !!S.vol && S.archPts.length === 5 && S.canal.length === 3));
  await page.click('[data-sc="close"]');
  ok('Close the scan drops it', await state((S) => S.vol === null && S.archPts.length === 0 && S.canal.length === 0) && await page.isHidden('#scan'));

  // A zipped export, chosen with the file button.
  await page.click('[data-act="scan"]');
  await page.setInputFiles('#scan .sc-files', zipPath);
  await page.waitForSelector('#scan .sc-main:not([hidden])', { timeout: 30000 });
  ok('a zip of the export opens through "Choose a file or zip": the same scan', /164 × 90 × 112 voxels/.test(await page.textContent('#scan .sc-dims')));
  ok('the Mac\'s extra files and hidden files in the zip are passed over, not reported as set aside', (await page.textContent('#scan .sc-warn')).trim() === '');
  ok('and no folder or file name from inside the zip is shown', !/SURNAME|FORENAME|IMG0|Export|export\.zip/.test(await page.evaluate(() => document.body.innerText)));
  await page.click('[data-sc="close"]');

  // Dropped onto the viewer.
  const dropZip = (sel) => page.evaluate(async ([sel, b64]) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), dt = new DataTransfer();
    dt.items.add(new File([bytes], 'export.zip'));
    const el = document.querySelector(sel);
    el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt }));
    const lit = document.getElementById('scan').classList.contains('sc-dropping');
    const ev = new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt });
    el.dispatchEvent(ev);
    return { lit, kept: ev.defaultPrevented };
  }, [sel, Buffer.from(zipBytes).toString('base64')]);
  await page.click('[data-act="scan"]');
  const d1 = await dropZip('#scan .sc-open p');
  await page.waitForSelector('#scan .sc-main:not([hidden])', { timeout: 30000 });
  ok('dropping the zip on the opening screen lights the drop area and opens the scan', d1.lit && d1.kept && await state((S) => !!S.vol && S.vol.nz === 112));
  await clickAt('axial', onArch(0, 20));
  const d2 = await dropZip('#scan .sc-views, #scan .sc-main');
  await page.waitForTimeout(200);
  ok('a drop on a scan already open is kept from the browser and changes nothing', d2.kept && !d2.lit && await state((S) => S.archPts.length === 1));
  await page.click('[data-sc="close"]');

  // Start again drops a loaded scan too.
  await page.click('[data-act="scan"]');
  await page.setInputFiles('#scan .sc-files', paths.slice(0, 20));
  await page.waitForSelector('#scan .sc-main:not([hidden])', { timeout: 30000 });
  await page.click('[data-sc="back"]');
  await page.click('[data-act="next"]'); await page.click('[data-act="next"]');
  page.once('dialog', (d) => d.accept());
  await page.click('[data-act="restart"]');
  ok('Start again drops the scan, and any images in the plan', await state((S) => S.vol === null) && await page.evaluate(() => window.__implant.shotCount() === 0));
  ok('no errors in the page, and nothing blocked by its Content-Security-Policy', problems.length === 0, problems.join(' | '));
} catch (e) {
  ok('the run completed', false, e.stack || e.message);
} finally {
  await browser.close();
  server.close();
}
console.log(`\n${'='.repeat(46)}\n  ${pass} passed, ${fail} failed\n${'='.repeat(46)}\n`);
process.exit(fail ? 1 : 0);
