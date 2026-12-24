/*
 * Third molar tool - the A4 print of the summary.
 *
 *   npm install playwright --no-save
 *   TM_ARCH=lower node tests/third-molar-print.cjs
 *   TM_ARCH=upper node tests/third-molar-print.cjs
 *
 * Both arches, because they print different rows. jsdom has no CSS cascade and
 * no pagination, so the only honest way to check a print layout is to render a
 * real PDF and read the text back out of it with pdftotext.
 *
 * Needs poppler-utils for pdftotext. Hand-run; not in CI.
 */

const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = require('node:path').resolve(__dirname, '..');
const PAGE = process.env.TM_PAGE || '/third-molar/';
const OUT = require('node:fs').mkdtempSync(require('node:path').join(require('node:os').tmpdir(), 'tm-print-'));
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp',
                '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

let pass = 0, fail = 0;
const ok = (l, c, d = '') => { if (c) { pass++; console.log(`  PASS  ${l}`); } else { fail++; console.log(`  FAIL  ${l}${d ? '  — ' + d : ''}`); } };

const server = http.createServer((req, res) => {
  const u = decodeURIComponent(req.url.split('?')[0]);
  let f = path.join(ROOT, u);
  if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });

  const ct = async (t) => { await page.locator(`button:has-text(${JSON.stringify(t)})`).first().click(); await page.waitForTimeout(70); };
  const yn = async (n, v) => { await page.getByRole('button', { name: v, exact: true }).nth(n).click(); await page.waitForTimeout(70); };
  const go = async () => {
    for (const L of ['Continue', 'See summary', 'Finish', 'Summary', 'View summary']) {
      const b = page.locator(`button:has-text("${L}")`).first();
      if (await b.count() && await b.isVisible()) { await b.click(); await page.waitForTimeout(130); return; }
    }
    throw new Error('no forward button');
  };

  await page.goto(base + PAGE, { waitUntil: 'load' });
  await page.waitForSelector('button:has-text("assessment")', { timeout: 15000 });
  const sn = page.locator('button:has-text("Start a new assessment")');
  if (await sn.count()) await sn.first().click(); else await ct('Begin assessment');
  await page.waitForTimeout(200);

  // A case that fills the summary: hardest lower tooth, several medical factors,
  // smoker, heavy drinker, older patient, restricted opening, three IAN signs.
  const ARCH = process.env.TM_ARCH || 'lower';
  await ct(ARCH === 'upper' ? '18 (upper right)' : '38 (lower left)'); await go();
  await yn(0, 'Yes'); await go();
  await yn(0, 'Yes'); await go();
  await ct('51+'); await go();
  await yn(0, 'Yes');
  await ct('Haemophilia or von Willebrand disease');
  await ct('A direct oral anticoagulant');
  await ct('Type 1 or type 2 diabetes');
  await go();
  await yn(0, 'Yes'); await yn(1, 'Yes'); await yn(2, 'Yes'); await go();
  await yn(0, 'Yes'); await go();
  await ct('Carious or unrestorable crown'); await go();   // crown state (v1.7.0)
  await ct('Curved'); await go();
  if (ARCH === 'upper') {
    await ct('Mesio-angular'); await go();
    await ct('Impacted against the distal root of the second molar'); await go();
    await ct('Palatal'); await go();
    await ct('projecting into or superimposed on the antrum'); await go();
    await ct('Below the cervical line'); await go();
    await ct('Over-erupted or unopposed');
    await ct('Ankylosis or hypercementosis suspected');
    await ct('Chronic periapical infection');
    await go();
  } else {
    await ct('Disto-angular'); await go();
    await ct('Below the cervical line'); await go();
    await ct('most or all of the third molar lies within the ramus'); await go();
    await ct('Darkening of the root');
    await ct('Diversion of the inferior alveolar canal');
    await ct('Narrowing of the inferior alveolar canal');
    await go();
  }
  await page.waitForTimeout(400);

  await page.locator('input[type="text"]').first().fill('Mr A McCann');
  await page.waitForTimeout(150);

  const screenText = await page.locator('#root').innerText();

  // page.pdf() prints with print media by default; never set emulateMedia here.
  const pdfPath = path.join(OUT, 'summary.pdf');
  await page.pdf({ path: pdfPath, format: 'A4', printBackground: true });
  const text = execFileSync('pdftotext', ['-layout', pdfPath, '-'], { encoding: 'utf8' });
  const pages = text.split('\f').filter((p) => p.trim());

  console.log(`\nA4 print of a full summary\n--------------------------`);
  console.log(`  (${pages.length} pages)`);

  // pdftotext re-wraps prose, so a phrase that fits on one line on screen can
  // be split across two on paper. Every content assertion runs against the
  // whitespace-collapsed text; matching the raw layout was a harness bug that
  // reported findings missing when all eleven were present.
  const flat = text.replace(/\s+/g, ' ');

  ok('the score and category are on the paper',
    /High difficulty/.test(flat) && (ARCH === 'upper' ? /\b8\b/.test(flat) : /\b10\b/.test(flat)), '');
  ok('the suggested provider is on the paper',
    /Specialist Oral Surgeon/.test(flat), '');
  if (ARCH === 'upper') {
    ok('the two rows added for the upper arch both print',
      /Relationship to the second molar/.test(flat) && /Tuberosity risk factors/.test(flat), '');
    /* A row label that wraps in the printed table's narrow left column gets
       interleaved into the value column by the layout, which produced
       "Chronic factors periapical infection" on the first attempt. Asserting
       the value reads as one clean run is what catches that. */
    ok('and neither row label wraps into its own value',
      /Tuberosity risk factors\s+Over-erupted or unopposed, Ankylosis or hypercementosis suspected, Chronic periapical infection/.test(flat) &&
      /Relationship to the second molar\s+Impacted against the distal root of the second molar/.test(flat),
      '');
    ok('and the maxillary band legend prints',
      /maxillary bands sit one point above/.test(flat), '');
  }
  /* Every finding shown on screen, checked one by one rather than by sampling
     three of them. The findings are the paragraphs between the score block and
     the recorded responses; each is matched by its opening words. */
  const screenFlat = screenText.replace(/\s+/g, ' ');
  const findingsBlock = screenText
    .split(/SUGGESTED PROVIDER[^\n]*\n[^\n]*\n/)[1]
    .split(/RECORDED RESPONSES/)[0];
  const screenFindings = findingsBlock.split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 60);
  const missing = screenFindings.filter((f) => {
    const opening = f.split(/\s+/).slice(0, 8).join(' ');
    return !flat.includes(opening);
  });
  ok(`every finding on screen reaches the paper (${screenFindings.length} of them)`,
    screenFindings.length >= 10 && missing.length === 0,
    missing.length ? missing.map((m) => m.slice(0, 50)).join(' | ') : `only ${screenFindings.length} found on screen`);
  ok('the recorded responses reach the paper',
    ARCH === 'upper'
      ? /Mesio-angular/.test(flat) && /Impacted against the distal root/.test(flat) &&
        /Over-erupted or unopposed/.test(flat) && /projecting into or superimposed on the antrum/.test(flat)
      : /Disto-angular/.test(flat) && /Class III/.test(flat) && /Darkening of the root/.test(flat), '');
  ok('a long value no longer wraps its own row label into the value column',
    /Relevant medical history\s+Haemophilia/.test(flat), '');
  ok('the assessor and date line prints (the .tma-printonly line)',
    /Mr A McCann/.test(flat), text.slice(0, 300));

  // The controls are screen furniture; on paper they are noise that looks like
  // part of the record.
  const controls = ['Back to questions', 'Start new assessment', 'Assess other side',
                    'Download PDF summary', 'Print summary', 'Evidence and references'];
  const leaked = controls.filter((c) => flat.includes(c));
  ok('no on-screen controls print', leaked.length === 0, leaked.join(', '));

  // The step list down the side is navigation, not record.
  ok('the step sidebar does not print',
    !/Tooth being assessed/.test(flat), '');

  /* Whether anything is painted outside the printable area, asked of the page
     rather than of a character count: a wrapped prose line is wide in
     pdftotext's layout output and perfectly fine on paper. */
  const clipped = await page.evaluate(() => {
    const root = document.getElementById('root');
    const limit = root.getBoundingClientRect().right + 1;
    return [...root.querySelectorAll('*')]
      .filter((el) => el.getBoundingClientRect().right > limit)
      .slice(0, 5)
      .map((el) => el.tagName + '.' + (el.className || '') + ' +' +
        Math.round(el.getBoundingClientRect().right - limit) + 'px');
  });
  ok('nothing is laid out past the right edge of the content column',
    clipped.length === 0, clipped.join(', '));

  ok('the screen summary and the paper agree on the provider',
    /Specialist Oral Surgeon/.test(screenFlat) && /Specialist Oral Surgeon/.test(flat), '');

  fs.writeFileSync(path.join(OUT, 'print.txt'), text);
  console.log(`\n  (text written to ${path.join(OUT, 'print.txt')})`);
  console.log(`\n==============================================`);
  console.log(`  ${pass} passed, ${fail} failed`);
  console.log(`==============================================`);

  await browser.close();
  server.close();
  process.exit(fail === 0 ? 0 : 1);
});
