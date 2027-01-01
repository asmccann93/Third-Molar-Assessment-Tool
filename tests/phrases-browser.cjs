// tests/phrases-browser.cjs — run with: node tests/phrases-browser.cjs
//
// Phrases, F8 and the floating recorder in a REAL Chromium (13 December 2026).
// jsdom has no execCommand, so the page tests exercise the fallback insertion
// path; the browser takes the other one, and only a browser can say whether a
// phrase lands where the caret is, whether Ctrl+Z takes it back out, and what
// the dialog and the floating window actually look like.
//
// Needs Playwright and Chromium. Not run in CI. Screenshots go to /tmp.

const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PORT = 8751;
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}${detail ? '  — ' + detail : ''}`); }
};

const NOTE = {
  reasonForAttendance: 'Pain from the lower left third molar.', medicalHistory: null,
  proposed: 'Surgical removal of LL8.', alternatives: 'Leave it.', risks: 'Numbness of the lip.',
  benefits: null, costs: null, patientQuestions: 'Will I be numb forever?', patientFactors: null,
  informationGiven: null, decision: 'Proceed.', nextStep: 'Book.', gaps: [], notSaid: [], teeth: ['38']
};
let PREFS = { style: 'shorthand', phrases: [
  { label: 'MH no change', text: 'MH reviewed, no changes.', key: 'medicalHistory' },
  { label: 'POIG', text: 'Post-op instructions given verbally and in writing.', key: 'informationGiven' },
  { label: 'Keen', text: 'Pt keen to proceed' }
] };

(async () => {
  const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
  process.on('exit', () => { try { server.kill(); } catch {} });
  await new Promise((r) => setTimeout(r, 1200));
  const browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  try {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 1200 }, permissions: ['microphone', 'clipboard-read', 'clipboard-write'] });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    /* Served with the Content-Security-Policy production sends (vercel.json),
       which the local server does not: the floating window's styles and the
       dialog must work under it, not merely without it. */
    const csp = require('../vercel.json').headers.find((h) => h.source === '/ai-notes/:path*')
      .headers.find((h) => h.key === 'Content-Security-Policy').value;
    const violations = [];
    page.on('console', (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
    await page.route('**/ai-notes/index.html', async (r) => {
      const res = await r.fetch();
      r.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': csp } });
    });
    const extracts = [], saves = [];
    await page.route('**/api/auth*', (r) => r.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ authenticated: true, who: 'AM', expiresIn: 40000, canSaveLayouts: true, layouts: null, prefs: PREFS }) }));
    await page.route('**/api/checklist*', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"items":[]}' }));
    // The server on AWS, wherever aws/address.json says it is (tests/aws-browser.cjs uses the real one).
    const reply = (body) => (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    await page.route('**/api/pass', reply({ pass: 'p1.made-up', seconds: 600 }));
    await page.route('**/health', reply({ ok: true, copiesKeptByAws: 'off' }));
    await page.route('**/transcribe', (r) => r.fulfill({ status: 200, contentType: 'application/json',
      body: JSON.stringify({ status: 'done', turns: [{ speaker: 'S1', text: 'The lower left wisdom tooth needs to come out.' }] }) }));
    await page.route('**/extract', (r) => {
      extracts.push(JSON.parse(r.request().postData() || '{}'));
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'done', note: NOTE }) });
    });
    await page.route('**/api/prefs', (r) => {
      const b = JSON.parse(r.request().postData() || '{}');
      saves.push(b);
      PREFS = b.prefs;
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, prefs: b.prefs }) });
    });

    console.log('\nThe settings, in a real browser\n-------------------------------');
    await page.goto(`http://127.0.0.1:${PORT}/ai-notes/index.html`);
    await page.waitForTimeout(900);
    // Not eval: Playwright's evaluate is exempt from the page's eval rule.
    ok('(the production policy really is in force: a cross-origin image is refused)',
      /img-src/.test(await page.evaluate(() => new Promise((res) => {
        document.addEventListener('securitypolicyviolation', (e) => res(e.violatedDirective), { once: true });
        const i = document.createElement('img'); i.src = 'http://127.0.0.2:9/x.png'; document.body.appendChild(i);
        setTimeout(() => { i.remove(); res('none'); }, 1500);
      }))));
    await page.waitForTimeout(100);
    violations.length = 0;          // that refusal was the point
    ok('offered on the way in', await page.isVisible('#prefs-open-setup'));
    await page.click('#prefs-open-setup');
    await page.waitForTimeout(200);
    await page.screenshot({ path: '/tmp/prefs-dialog.png' });
    const panel = await page.$eval('#my-prefs .lb-panel', (e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: innerHeight }; });
    ok('the dialog fits the screen, Save included', panel.top >= 0 && panel.bottom <= panel.h, JSON.stringify(panel));
    ok('Save is on screen', await page.isVisible('#mp-save'));
    const pip = await page.evaluate(() => !!window.documentPictureInPicture);
    console.log('  (this Chromium ' + (pip ? 'has' : 'does not have') + ' Document Picture-in-Picture)');
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 390, height: 800 });
    await page.click('#prefs-open-setup');
    await page.waitForTimeout(200);
    await page.screenshot({ path: '/tmp/prefs-dialog-phone.png' });
    const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    ok('at phone width, nothing scrolls sideways', !wide);
    ok('and Save is still on screen', await page.isVisible('#mp-save'));
    await page.keyboard.press('Escape');
    await page.setViewportSize({ width: 1000, height: 1200 });

    console.log('\nA real recording, F8, and a shorthand draft\n-------------------------------------------');
    await page.check('#consent');
    await page.click('#types button:has-text("Third molar")');
    await page.click('#start');
    await page.waitForTimeout(1500);
    ok('the F8 line is on the recording card', await page.isVisible('#pedal-note'));
    ok('the Float button is offered exactly when the browser can float', (await page.isVisible('#float')) === pip);
    await page.screenshot({ path: '/tmp/recording-card.png' });
    if (pip) {
      // Headless Chromium may or may not open one; report which, either way.
      await page.click('#float');
      await page.waitForTimeout(600);
      const opened = await page.evaluate(() => !!(window.documentPictureInPicture && window.documentPictureInPicture.window));
      console.log('  (Float on top ' + (opened ? 'opened a window' : 'was refused by this headless browser') + ')');
      if (opened) {
        const f = await page.evaluate(() => {
          const d = window.documentPictureInPicture.window.document;
          return { time: d.getElementById('f-time').textContent, state: d.getElementById('f-state').textContent,
                   level: d.getElementById('f-level').style.width, w: window.documentPictureInPicture.window.innerWidth };
        });
        ok('the floating window shows the clock and the state', /^\d+:\d\d$/.test(f.time) && /Recording/.test(f.state), JSON.stringify(f));
        const styled = await page.evaluate(() => {
          const d = window.documentPictureInPicture.window.document;
          const cs = (sel) => d.defaultView.getComputedStyle(d.querySelector(sel));
          return { actions: cs('.float-actions').display, time: cs('#f-time').fontFamily, stop: cs('#f-stop').backgroundColor };
        });
        ok('and is styled under the production policy (its own and the page\'s styles both apply)',
          styled.actions === 'flex' && /Plex Mono|mono/i.test(styled.time) && styled.stop !== 'rgba(0, 0, 0, 0)', JSON.stringify(styled));
        ok('and the Float button steps aside', !(await page.isVisible('#float')));
      } else {
        ok('a refused window leaves the button and the recording as they were', (await page.isVisible('#float')) &&
          (await page.textContent('#pause')) === 'Pause');
      }
    }
    await page.keyboard.press('F8');
    await page.waitForTimeout(200);
    ok('F8 pauses the real recording', (await page.textContent('#pause')) === 'Resume' && /Paused/.test(await page.textContent('#recbar-label')));
    await page.waitForTimeout(1600);     // over the second a pause must last to be reported
    await page.keyboard.press('F8');
    await page.waitForTimeout(200);
    ok('and resumes it', (await page.textContent('#pause')) === 'Pause');
    await page.waitForTimeout(800);
    await page.click('#stop');
    await page.waitForSelector('#draft:not(.hidden)', { timeout: 60000 });
    await page.waitForTimeout(500);
    ok('a genuinely encoded recording drafts', await page.$eval('#fields', (e) => e.textContent.includes('Surgical removal')));
    /* 31 December 2026. Edge checks spelling online by default: what is typed goes to
       Microsoft. Asked of the browser, for every part of a real note that can be typed in. */
    const typed = await page.$$eval('#fields [contenteditable], #fields input, #fields textarea, #ask-input, #referral-context',
      (all) => all.filter((e) => e.isContentEditable || 'value' in e).map((e) => [e.spellcheck, e.writingSuggestions].join()));
    ok('nothing typed into the note is sent to an online spell checker', typed.length > 10 && typed.every((t) => t === 'false,false'), typed.length + ' ' + [...new Set(typed)].join(' | '));
    ok('asking for shorthand', extracts.length === 1 && extracts[0].style === 'shorthand', JSON.stringify(extracts.map((x) => x.style)));
    ok('with the F8 pause reported to the drafting prompt, as a pause from the button is',
      Array.isArray(extracts[0].pauses) && extracts[0].pauses.length === 1 && extracts[0].pauses[0].forS >= 1 || /"pauses":\[\{/.test(JSON.stringify(extracts[0])),
      JSON.stringify(extracts[0].pauses));

    console.log('\nPhrases, through the browser\'s own editing\n------------------------------------------');
    const pre = (label) => `#fields pre[aria-label="${label}"]`;
    const read = (label) => page.$eval(pre(label), (e) => e.innerText);
    await page.click('.phrase-chip:has-text("MH no change")');
    await page.waitForTimeout(150);
    ok('a sectioned phrase lands in its section', (await read('Relevant medical history')).trim() === 'MH reviewed, no changes.',
      JSON.stringify(await read('Relevant medical history')));
    await page.click('.phrase-chip:has-text("MH no change")');
    await page.waitForTimeout(150);
    ok('on its own line the second time', (await read('Relevant medical history')).trim() === 'MH reviewed, no changes.\nMH reviewed, no changes.',
      JSON.stringify(await read('Relevant medical history')));
    // Ctrl+Z, in the field it went into.
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(150);
    ok('Ctrl+Z takes the last one back out', (await read('Relevant medical history')).trim() === 'MH reviewed, no changes.',
      JSON.stringify(await read('Relevant medical history')));
    // A cursor phrase, after clicking at the end of Decision.
    await page.click(pre('Decision'));
    await page.keyboard.press('End');
    await page.click('.phrase-chip:has-text("Keen")');
    await page.waitForTimeout(150);
    ok('a cursor phrase goes where the cursor is, spaced', (await read('Decision')).trim() === 'Proceed. Pt keen to proceed',
      JSON.stringify(await read('Decision')));
    await page.click('#copy-all');
    await page.waitForTimeout(200);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    ok('everything inserted is in the copied note', /MH reviewed, no changes\./.test(copied) && /Proceed\. Pt keen to proceed/.test(copied),
      copied.slice(0, 300));
    await page.$eval('#draft-heading', (e) => e.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(200);
    await page.screenshot({ path: '/tmp/phrase-bar.png' });
    await page.click('#make-consent');
    await page.waitForTimeout(150);
    ok('the consent text warns that it came from a shorthand note', await page.isVisible('#consent-style-note'));

    console.log('\nThe treatment section, and SOAP without S and O\n------------------------------------------------');
    const tt = '#fields .field[data-key="treatmentToday"]';
    ok('the treatment section is on screen though nothing was dictated', await page.isVisible(tt));
    ok('empty, it says nothing was recorded as done, not that something is missing',
      /Nothing recorded as done today/.test(await page.$eval(tt + ' pre', (e) => e.dataset.placeholder)) &&
      (await page.$eval(tt, (e) => e.classList.contains('is-na'))));
    await page.emulateMedia({ media: 'print' });
    const printed = await page.evaluate((sel) => {
      const f = document.querySelector(sel);
      let h = f.previousElementSibling;
      while (h && !h.classList.contains('section-heading')) h = h.previousElementSibling;
      return { field: getComputedStyle(f).display, heading: h ? getComputedStyle(h).display : 'none', headingText: h ? h.textContent : '' };
    }, tt);
    await page.emulateMedia({ media: 'screen' });
    ok('on paper, the empty treatment section and its heading are left off', printed.field === 'none' && printed.heading === 'none',
      JSON.stringify(printed));
    await page.click(tt + ' pre');
    await page.keyboard.type('XLA 38.');
    await page.emulateMedia({ media: 'print' });
    const printed2 = await page.evaluate((sel) => {
      const f = document.querySelector(sel);
      let h = f.previousElementSibling;
      while (h && !h.classList.contains('section-heading')) h = h.previousElementSibling;
      return { field: getComputedStyle(f).display, heading: h ? getComputedStyle(h).display : 'none' };
    }, tt);
    await page.emulateMedia({ media: 'screen' });
    ok('typed in, both come back onto the paper', printed2.field !== 'none' && printed2.heading !== 'none', JSON.stringify(printed2));

    // An exam opens in SOAP.
    page.once('dialog', (d) => d.accept());
    await page.click('#clear');
    await page.waitForTimeout(300);
    await page.check('#consent');          // Clear resets it, as it should
    await page.click('#types button:has-text("Exam")');
    await page.click('#start');
    await page.waitForTimeout(3500);
    await page.click('#stop');
    await page.waitForSelector('#draft:not(.hidden), #error:not(.hidden)', { timeout: 60000 });
    const err = await page.$eval('#error', (e) => e.classList.contains('hidden') ? '' : e.textContent.trim().slice(0, 200));
    ok('(the second recording drafted)', !err, err);
    await page.waitForTimeout(400);
    const heads = await page.$$eval('#fields .section-heading', (els) => els.map((e) => e.textContent));
    ok('an exam in SOAP shows no Subjective or Objective heading', !heads.some((h) => /Subjective|Objective/i.test(h)) && heads.includes('Assessment'),
      heads.join('|'));
    await page.click('#copy-all');
    await page.waitForTimeout(200);
    const soapText = await page.evaluate(() => navigator.clipboard.readText());
    ok('and its copied record says neither', !/subjective|objective/i.test(soapText) && /^Reason for attendance\n/.test(soapText), soapText.slice(0, 160));
    await page.screenshot({ path: '/tmp/soap-exam.png' });

    /* No heading printed over nothing, on an exam, in any built-in layout,
       with the PMPR box ticked or not (found in the sweep of 13 December
       2026: TREATMENT printed over an unticked box). Real print CSS, which
       jsdom cannot apply. */
    const orphansIn = async () => {
      await page.emulateMedia({ media: 'print' });
      const r = await page.evaluate(() => [...document.querySelectorAll('#fields > *')].map((e) => ({
        h: e.classList.contains('section-heading') ? e.textContent : null, shown: getComputedStyle(e).display !== 'none' })));
      await page.emulateMedia({ media: 'screen' });
      const out = [];
      r.forEach((x, i) => { if (x.h && x.shown) { let j = i + 1, any = false; while (j < r.length && !r[j].h) { if (r[j].shown) any = true; j++; } if (!any) out.push(x.h); } });
      return out;
    };
    for (const t of ['clinical', 'consent', 'soap']) {
      await page.click(`#template-picker button[data-template="${t}"]`);
      await page.waitForTimeout(200);
      let o = await orphansIn();
      ok(`exam, ${t} layout: no heading printed over nothing`, o.length === 0, o.join(', '));
      await page.check('#pmpr');
      o = await orphansIn();
      const pm = await page.evaluate(() => document.body.innerText.includes('Full mouth professional mechanical plaque removal'));
      ok(`and with PMPR ticked, none either, and the line is there`, o.length === 0 && pm, o.join(', '));
      await page.uncheck('#pmpr');
    }

    ok('no page errors anywhere', errors.length === 0, errors.join(' | '));
    ok('and nothing refused by the production Content-Security-Policy', violations.length === 0, violations.slice(0, 2).join(' | '));
  } finally {
    await browser.close();
  }
  console.log(`\n${'='.repeat(46)}\n  ${pass} passed, ${fail} failed\n${'='.repeat(46)}\n`);
  process.exit(fail ? 1 : 0);
})();
