/*
 * Third molar tool - getting through it quickly without recording something by accident.
 *
 *   npm install playwright --no-save
 *   node tests/third-molar-flow.cjs            (CI preloads browser-shim.cjs)
 *
 * Since v1.10.0 an answer moves on by itself, so this runs in real time: what it
 * checks is as much the pauses as the steps. A tap has to be seen before the
 * screen changes, a second tap must not answer the next question, and an answer
 * that stops or redirects the assessment has to wait for a deliberate Continue.
 */
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { ({ chromium } = require('playwright-core')); }
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const T = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' };
const KEY = 'third-molar-assessment-state-v1';

let pass = 0, fail = 0;
const ok = (l, c, d = '') => { if (c) { pass++; console.log(`  PASS  ${l}`); } else { fail++; console.log(`  FAIL  ${l}${d ? '  — ' + d : ''}`); } };
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);
const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]);
  let f = path.join(ROOT, u); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': T[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});

server.listen(0, '127.0.0.1', async () => {
  const url = `http://127.0.0.1:${server.address().port}/third-molar/`;
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 664 }, isMobile: true, hasTouch: true, acceptDownloads: true });
  const p = await ctx.newPage(); const errors = [];
  p.on('pageerror', (e) => errors.push(e.message));

  const q = async () => (await p.locator('#root h2').first().textContent()).trim();
  const text = () => p.locator('#root').innerText();
  const btn = (t) => p.locator('#root button', { hasText: t }).first();
  const yn = (v, n = 0) => p.getByRole('button', { name: v, exact: true }).nth(n);
  const foot = () => p.locator('.tma-nav button').last();
  const recorded = async () => (await p.locator('.tma-recorded').textContent()).trim();
  /* Tap, then wait for the next question and for it to accept taps again. */
  const moves = async (loc) => {
    const from = await q(); await loc.click();
    await p.waitForFunction((f) => document.querySelector('#root h2').textContent.trim() !== f, from, { timeout: 5000 });
    await p.waitForTimeout(420);
    return q();
  };
  /* Tap, and give it longer than an answer that moves on would take. */
  const stays = async (loc) => { const from = await q(); await loc.click(); await p.waitForTimeout(700); return (await q()) === from; };
  const cover = async () => { await p.goto(url, { waitUntil: 'load' }); await btn('48 (lower right)').waitFor(); await p.waitForTimeout(420); };
  const row = async (label) => p.evaluate((l) => {
    const r = [...document.querySelectorAll('.tma-row')].find((x) => x.querySelector('.tma-row-label').textContent === l);
    return r ? r.querySelector('.tma-row-value').textContent : null;
  }, label);
  const changeRow = async (label) => { await p.getByRole('button', { name: `Change: ${label}`, exact: true }).click(); await p.waitForTimeout(420); return q(); };
  /* Why the tooth is being considered: tick a reason, then Continue. */
  const why = async (reason = 'Pericoronitis: repeated episodes') => { await btn(reason).click(); return moves(foot()); };
  const lowerTooth = async (angulation = 'Mesio-angular') => {
    await why(); await moves(yn('Yes'));
    if (/age group/.test(await q())) { await moves(btn('26 to 40')); await moves(yn('No')); await yn('No', 0).click(); await moves(yn('No', 1)); await moves(yn('No')); }
    await moves(foot()); await moves(btn('Straight')); await moves(btn(angulation)); await moves(btn('Middle')); await moves(btn('Reduced space'));
  };

  try {
    section('An answer moves on by itself');
    await cover();
    ok('a tooth is one tap from opening the page', /being considered for extraction/.test(await moves(btn('48 (lower right)'))));
    ok('and the next screen says which one was recorded', (await recorded()) === 'Tooth: 48 (lower right)', await recorded());
    ok('a reason stays put, as there may be a second', await stays(btn('Pericoronitis: repeated episodes')));
    ok('and Continue opens the next question', /radiograph available/.test(await moves(foot())));
    ok('with what was recorded shown above it', (await recorded()) === 'Reason: Pericoronitis', await recorded());

    section('A second tap is not an answer to the next question');
    /* Inside the page, so nothing is lost to the test driver: tap, and tap an
       answer on the next question the moment it is drawn. */
    const hasty = await p.evaluate(async () => {
      const h = () => document.querySelector('#root h2').textContent;
      const from = h(); const t0 = performance.now();
      [...document.querySelectorAll('#root button')].find((x) => x.textContent === 'Yes').click();
      await new Promise(requestAnimationFrame);
      const chosen = [...document.querySelectorAll('#root button')].find((x) => x.textContent === 'Yes').getAttribute('aria-pressed');
      while (h() === from) await new Promise(requestAnimationFrame);
      const shown = performance.now() - t0;
      [...document.querySelectorAll('#root button')].find((x) => /26 to 40/.test(x.textContent)).click();
      const tapped = performance.now() - t0;
      await new Promise((r) => setTimeout(r, 700));
      return { chosen, shown: Math.round(shown), tapped: Math.round(tapped), q: h(), pressed: [...document.querySelectorAll('#root [aria-pressed="true"]')].length };
    });
    ok('the tapped answer shows as chosen before the screen changes', hasty.chosen === 'true' && hasty.shown >= 150, JSON.stringify(hasty));
    ok('a tap straight after it does nothing', hasty.tapped > 390 || (/age group/.test(hasty.q) && hasty.pressed === 0), JSON.stringify(hasty));
    ok('and a considered one does', /medical conditions/.test(await moves(btn('26 to 40'))));

    /* The No buttons sit in the same place on consecutive questions, and the
       browser once reused the pressed one: it faded out of its chosen colour under
       the next question. */
    await cover(); await moves(btn('48 (lower right)')); await why(); await moves(yn('Yes')); await moves(btn('26 to 40'));
    const fresh = await p.evaluate(async () => {
      const h = () => document.querySelector('#root h2').textContent, yes = () => [...document.querySelectorAll('#root button')].find((x) => x.textContent === 'No');
      const plain = getComputedStyle(yes()).backgroundColor, from = h(); yes().click();
      while (h() === from) await new Promise(requestAnimationFrame);
      const seen = []; for (let i = 0; i < 6; i++) { seen.push(getComputedStyle(yes()).backgroundColor); await new Promise(requestAnimationFrame); }
      return { plain, seen: [...new Set(seen)] };
    });
    ok('and the next question never looks answered, not even for a moment', fresh.seen.length === 1 && fresh.seen[0] === fresh.plain, JSON.stringify(fresh));
    await cover(); await moves(btn('48 (lower right)')); await why(); await moves(yn('Yes')); await moves(btn('26 to 40'));

    section('Answers that stop, redirect or open more wait for Continue');
    ok('medical history: Yes stays, and opens the list', await stays(yn('Yes')) && /select all that apply/.test(await text()));
    ok('the foot of the screen says how much of the list is out of sight', /\d+ more below/.test(await p.locator('.tma-nav').innerText()), await p.locator('.tma-nav').innerText());
    await btn('Type 1 or type 2 diabetes').click();
    ok('and Continue moves on', /Smoking and alcohol/.test(await moves(foot())));
    ok('the first of two questions on a screen does not move on', await stays(yn('No', 0)));
    ok('alcohol: Yes stays for the units question', await stays(yn('Yes', 1)) && /14 units/.test(await text()));
    ok('which completes the step', /mouth opening/.test(await moves(yn('No', 2))));
    ok('two answers on one step are both read back', (await recorded()) === 'Smoker: No, alcohol: Yes', await recorded());

    await cover(); await moves(btn('38 (lower left)'));
    ok('nothing chosen: there is no way on', /Choose an answer/.test(await p.locator('.tma-nav').innerText()));
    await btn('Fractured third molar').click(); await btn('Fractured third molar').click();
    ok('nor with a reason ticked and taken off again', /Choose an answer/.test(await p.locator('.tma-nav').innerText()));
    await btn('Fractured third molar').click();
    ok('no clear reason: stays until Continue, and clears the reasons', await stays(btn('No clear reason for extraction')) && (await btn('Fractured third molar').getAttribute('aria-pressed')) === 'false');
    await foot().click(); await p.waitForTimeout(420);
    ok('and then stops the assessment', !/radiograph available/.test(await text()) && !/Surgical Difficulty Score/i.test(await text()), (await q()));
    await btn('Back to the reasons').click(); await p.waitForTimeout(420);
    ok('with a way back for a slip of the finger', /being considered for extraction/.test(await q()) && (await btn('No clear reason for extraction').getAttribute('aria-pressed')) === 'true');
    await btn('Fractured third molar').click();
    ok('where a reason takes its place', (await btn('No clear reason for extraction').getAttribute('aria-pressed')) === 'false' && /radiograph available/.test(await moves(foot())));
    await cover(); await moves(btn('38 (lower left)')); await why();
    ok('no radiograph: stays, with the advice in view', await stays(yn('No')) && /Consider taking a PA or OPT/.test(await text()));

    section('Checklists');
    await cover(); await moves(btn('48 (lower right)'));
    await why(); await moves(yn('Yes')); await moves(btn('26 to 40')); await moves(yn('No')); await yn('No', 0).click(); await moves(yn('No', 1)); await moves(yn('No'));
    ok('with nothing ticked the button says so', /None of these/.test(await foot().innerText()));
    ok('ticking does not move on', await stays(btn('Mobile')));
    ok('and the button becomes Continue', /Continue/.test(await foot().innerText()));
    await moves(foot());
    ok('what was ticked is read back', (await recorded()) === 'Crown: Mobile', await recorded());

    section('Going back to look');
    await p.locator('.tma-nav button').first().click(); await p.waitForTimeout(420);
    await p.locator('.tma-nav button').first().click(); await p.waitForTimeout(420);
    ok('an earlier answer is still marked', (await yn('No').getAttribute('aria-pressed')) === 'true');
    ok('and changing it waits for Continue, so it can be looked at', await stays(yn('Yes')));
    ok('which carries on from there', /select any of the following/.test(await moves(foot())));

    section('A summary, and one answer changed from it');
    await cover(); await moves(btn('48 (lower right)')); await lowerTooth();
    ok('fifteen taps from opening the page to the summary, the reason among them', /surgical risk profile/.test(await moves(foot())));
    ok('every recorded response can be changed', (await p.locator('.tma-change').count()) === (await p.locator('.tma-row').count()), `${await p.locator('.tma-change').count()} of ${await p.locator('.tma-row').count()}`);
    ok('Change opens the question', /age group/.test(await changeRow('Age group')));
    ok('one tap answers it and returns to the summary', /surgical risk profile/.test(await moves(btn('51+'))));
    ok('with the new answer and the rest as they were', (await row('Age group')) === '51+' && (await row('Angulation of impaction')) === 'Mesio-angular');
    await changeRow('IAN proximity signs');
    await btn('Darkening of the root').click();
    ok('a checklist goes back with the button at the foot', /Back to summary/.test(await foot().innerText()));
    await moves(foot());
    ok('and is recorded', /Darkening of the root/.test(await row('IAN proximity signs')));
    ok('looking without changing also goes straight back', /mouth opening/.test(await changeRow('Restricted mouth opening')) && /risk profile/.test(await moves(foot())));

    section('A change that raises new questions asks them');
    ok('changing to an upper tooth goes to the first upper question', /Which third molar/.test(await changeRow('Tooth assessed')) && /second molar/.test(await moves(btn('18 (upper right)'))), await q());
    await moves(btn('Clear of the second molar'));
    const upper = [];
    for (let i = 0; i < 8 && !/risk profile/.test(await q()); i++) {
      const h = await q(); upper.push(h);
      if (/sinus/.test(h)) await moves(btn('clearly separate')); else if (/Buccal/.test(h)) await moves(btn('Buccal')); else await moves(foot());
    }
    ok('and asks every one of them, checklist included', ['sinus', 'Buccal', 'Depth', 'select any'].every((w) => upper.some((h) => h.includes(w))), upper.join(' | '));
    ok('the lower-only answers are gone', (await row('IAN proximity signs')) === null && (await row('Available space (Pell & Gregory Class)')) === null && (await row('Sinus proximity')) !== null);

    section('Another tooth for the same patient');
    await p.getByRole('button', { name: 'Assess 38 (lower left) for the same patient' }).click(); await p.waitForTimeout(420);
    ok('it starts at the reason, for the new tooth', /being considered for extraction/.test(await q()) && (await recorded()) === 'Tooth: 38 (lower left)', await recorded());
    ok('and says what has been carried over', /have been carried over/.test(await p.locator('.tma-carried').innerText()));
    ok('with nothing there that skips the questions before it', !(await btn('Check them').count()));
    ok('with none ticked: it belongs to the tooth, not the patient', (await p.locator('#root [aria-pressed="true"]').count()) === 0);
    await why('Caries in the third molar'); await moves(yn('Yes'));
    ok('the questions about the patient are passed over', /select any of the following/.test(await q()), await q());
    ok('and the line above does not claim they were just answered', (await recorded()) === 'Radiograph: Yes', await recorded());
    await btn('Check them').click(); await p.waitForTimeout(420);
    ok('Check them opens the first of them, already answered', /age group/.test(await q()) && (await btn('51+').getAttribute('aria-pressed')) === 'true');
    for (let i = 0; i < 4; i++) await moves(foot());
    ok('and Continue runs through to the tooth', /select any of the following/.test(await q()), await q());
    ok('nothing about the last tooth came across', (await p.evaluate((k) => { const a = JSON.parse(localStorage.getItem(k)).answers; return [a.rootMorphology, a.angulation, a.depth, a.spaceAvailable, a.sinusProximity, a.secondMolarRelation, a.buccalPalatal].every((x) => x === null) && !a.ianSigns.length && !a.crownState.length && !a.tuberosityRisk.length && !a.radiographImage; }, KEY)));
    await moves(foot()); await moves(btn('Straight')); await moves(btn('Vertical')); await moves(btn('Occlusal')); await moves(btn('Adequate space')); await moves(foot());
    ok('the summary is for the new tooth, with the patient as before', (await row('Tooth assessed')) === '38 (lower left)' && (await row('Age group')) === '51+');
    ok('and the first tooth is kept with the previous assessments', await p.evaluate(() => Object.keys(localStorage).some((k) => /history/.test(k) && /18 \(upper right\)/.test(localStorage.getItem(k)))));

    section('No summary with a question unanswered');
    /* However it came about - here, a saved assessment with a hole in it. */
    await p.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.answers.justification = null; s.answers.reasons = []; s.answers.medicalHistory = null; s.finished = false; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
    await cover(); await btn('Resume').click(); await p.waitForTimeout(420);
    ok('the last step does not offer the summary', !/View summary/.test(await p.locator('.tma-nav').innerText()), await p.locator('.tma-nav').innerText());
    ok('it goes to the question that was missed', /being considered for extraction/.test(await moves(foot())), await q());
    await p.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.finished = true; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
    await cover(); await btn('Resume').click(); await p.waitForTimeout(420);
    if (await p.locator('.tma-row').count()) ok('and a history nobody answered is not shown as "No"', (await row('Relevant medical history')) === '–', await row('Relevant medical history'));
    else ok('and a history nobody answered is not shown as "No"', false, 'no summary to read');

    section('The radiograph image, now added on the summary');
    await cover(); await moves(btn('48 (lower right)')); await lowerTooth('Horizontal'); await moves(foot());
    await p.locator('input[type="file"]').setInputFiles(path.join(ROOT, 'third-molar/img/angulation-horizontal.png'));
    await p.locator('#root img[src^="data:image"]').waitFor({ timeout: 8000 });
    ok('it can be attached there', true);
    await p.reload({ waitUntil: 'load' }); await btn('Resume').click(); await p.waitForTimeout(420);
    ok('and survives a reload', (await p.locator('#root img[src^="data:image"]').count()) === 1);
    await btn('Remove image').click(); await p.waitForTimeout(100);
    ok('and can be taken off again', (await p.locator('#root img[src^="data:image"]').count()) === 0 && (await p.locator('input[type="file"]').count()) === 1);

    section('Nothing runs off the side of the screen');
    /* The line that reads the last answer back: a long one once pushed the whole
       question wider than the phone, and then was cut short to stop it. */
    const wide = [];
    const wideNow = () => p.evaluate(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll('#root h2, #root p, #root button, .tma-recorded, .tma-nav')].some((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 0.5 || r.left < -0.5); }); });
    for (const width of [320, 390, 701, 744, 820, 1280]) {
      await p.setViewportSize({ width, height: 700 }); await cover();
      await moves(btn('48 (lower right)')); await why('Periapical abscess'); if (await wideNow()) wide.push(`${width}: ${await recorded()}`); await moves(yn('Yes')); await moves(btn('26 to 40'));
      await yn('Yes').click(); await btn('Chemotherapy now, or radiotherapy').click(); await moves(foot());
      const over = () => p.evaluate(() => { const w = document.documentElement.clientWidth; return [...document.querySelectorAll('#root h2, #root p, #root button, .tma-recorded, .tma-nav')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > w + 0.5 || r.left < -0.5); }).length || (document.documentElement.scrollWidth > w + 0.5 ? 1 : 0); });
      if (await over()) wide.push(`${width}: ${await recorded()}`);
      await yn('Yes', 0).click(); await yn('Yes', 1).click(); await moves(yn('Yes', 2));
      if (await over()) wide.push(`${width}: ${await recorded()}`);
    }
    ok('after the longest answers, from a small phone to a desktop', !wide.length, wide.join(' | '));
    const cut = [];
    for (const width of [320, 375, 390, 1280]) {
      await p.setViewportSize({ width, height: 700 }); await cover();
      await moves(btn('48 (lower right)')); await why(); await moves(yn('Yes')); await moves(btn('26 to 40'));
      await yn('Yes').click(); await btn('Cancer treatment with bisphosphonates').click(); await moves(foot());
      if ((await recorded()) !== 'Medical history: 1 recorded') cut.push(`${width}: ${await recorded()}`);
      await yn('No', 0).click(); await moves(yn('No', 1)); await moves(yn('No'));
      await btn('Heavily restored or structurally weakened crown').click(); await moves(foot());
      const s = await p.evaluate(() => { const e = document.querySelector('.tma-recorded'), c = getComputedStyle(e); return { cut: c.textOverflow === 'ellipsis' || e.scrollWidth > e.clientWidth + 1, high: e.getBoundingClientRect().height }; });
      if (s.cut || s.high > 60 || (await recorded()) !== 'Crown: Heavily restored or structurally weakened crown') cut.push(`${width}: ${await recorded()} ${JSON.stringify(s)}`);
    }
    ok('and the last answer is read back whole, on a line or two', !cut.length, cut.join(' | '));
    await p.setViewportSize({ width: 390, height: 664 });
    await cover(); await moves(btn('48 (lower right)')); await lowerTooth(); await moves(foot());
    await p.reload({ waitUntil: 'load' }); await btn('Resume').click(); await p.waitForTimeout(420);

    section('Browser Back');
    await changeRow('Smoker');
    await p.goBack(); await p.waitForTimeout(420);
    ok('from a question opened with Change, back to the summary', /risk profile/.test(await q()), await q());
    await p.goBack(); await p.waitForTimeout(420);
    ok('and from a summary that was resumed, back to the first screen', /which third molar/.test(await q()), await q());

    section('Runtime');
    ok('no page errors', errors.length === 0, errors.join(' | '));
  } catch (e) {
    fail++; console.log(`  FAIL  stopped: ${String(e.message).split('\n')[0]}\n        on: ${await q().catch(() => '?')}`);
  }
  console.log(`\n  ${pass} passed, ${fail} failed`);
  await b.close(); server.close(); process.exit(fail ? 1 : 0);
});
