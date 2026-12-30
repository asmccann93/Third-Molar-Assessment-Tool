/* Does the sedation record actually print on A4? (15 November 2026)
 *
 * jsdom cannot answer this: it has no CSS cascade and no pagination, so a
 * print rule is only ever checked there as source text. Every print defect
 * found in this repo has been found by printing — the clipped drug strength on
 * 7 November, the affirmative PMPR line beside an empty box on the 8th — and
 * each was invisible to a DOM-level assertion.
 *
 * So this prints the finished record to a real A4 PDF through the real Print
 * button, reads the text back out with pdftotext, and asks the paper:
 *   - is every section of the record on it?
 *   - is the screen's guidance off it?
 *   - are the form controls off it, with their values still there?
 *   - does anything run off the right edge?
 *
 * Not in CI: the runner has no browser. Run it by hand after touching the
 * form or its print rules.
 */
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const PORT = 8841;
const OUT = process.env.SEDATION_PDF_DIR || path.join(os.tmpdir(), 'sedation-print');

let pass = 0, fail = 0;
const failures = [];
function ok(what, cond, detail) {
  if (cond) { pass++; console.log('  PASS  ' + what); return true; }
  fail++; failures.push(what);
  console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 320) : ''));
  return false;
}
function section(t) { console.log('\n' + t + '\n' + '-'.repeat(t.length)); }

/* A literal word from a pattern, used to quote the paper around a failure
   without building a regex from a half-cut source. */
function quoteNear(text, re) {
  const word = (re.source.match(/[A-Za-z][A-Za-z ]{3,}/) || [''])[0].trim();
  if (!word) return 'not found on the paper';
  const at = text.toLowerCase().indexOf(word.toLowerCase());
  if (at < 0) return `"${word}" is nowhere on the paper`;
  return '\u2026' + text.slice(Math.max(0, at - 60), at + 110) + '\u2026';
}

const A4 = { format: 'A4', printBackground: false,
  margin: { top: '14mm', bottom: '14mm', left: '14mm', right: '14mm' } };

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = spawn('python3', ['-m', 'http.server', String(PORT), '--bind', '127.0.0.1'],
    { cwd: ROOT, stdio: 'ignore' });
  process.on('exit', () => { try { server.kill(); } catch {} });
  await new Promise((r) => setTimeout(r, 1200));

  const browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 1400 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
    await page.goto(`http://127.0.0.1:${PORT}/sedation/index.html`);
    await page.waitForTimeout(700);

    /* ---------- fill it in, through the UI ---------- */
    section('Filling a complete record');
    const tapAct = async (a, extra = '') => {
      const sel = `[data-act="${a}"]${extra}`;
      if (await page.$(sel)) { await page.click(sel); await page.waitForTimeout(90); return true; }
      return false;
    };
    const tapVal = async (a, key, val) => {
      const el = await page.$(`[data-act="${a}"][data-key="${key}"][data-val="${val}"]`);
      if (!el) throw new Error(`${a} ${key}=${val} not on screen`);
      await el.click(); await page.waitForTimeout(80);
    };
    const put = async (name, value) => {
      const el = await page.$(`[data-field="${name}"]`);
      if (!el) throw new Error(`field ${name} not on screen`);
      await el.fill(String(value));
      await el.dispatchEvent('input'); await el.dispatchEvent('change');
      await page.waitForTimeout(60);
    };
    const gotoStep = async (re) => {
      const labels = await page.$$eval('.rail-label', (es) => es.map((e) => e.textContent.trim()));
      const i = labels.findIndex((l) => new RegExp(re, 'i').test(l));
      if (i < 0) throw new Error(`no step ${re} — have ${labels.join(', ')}`);
      // A locator, not a held element handle: typing schedules a redraw of the
      // step rail, and a handle taken just before it can be detached by the
      // time it is clicked (failed this way on 22 December 2026).
      await page.locator('[data-act="goto"]').nth(i).click();
      await page.waitForTimeout(140);
    };

    await tapAct('begin');
    await put('name', 'Margaret Example');
    await put('dob', '1958-03-09');
    await tapVal('radio', 'sex', 'Female');
    await put('phone', '0141 647 3135');
    await put('assessedBy', 'A McCann');
    await put('date', '2026-11-16');
    await put('treatmentDate', '2026-12-04');
    await tapVal('radio', 'asa', 'II');
    await put('wtKg', '82');
    await put('htCm', '163');
    await put('bpSys', '148'); await put('bpDia', '88');
    await put('pulse', '76'); await put('spo2', '97');

    await gotoStep('Medical history');
    // Pregnancy lives on the history step, asked for every sex but Male.
    await tapVal('radio', 'pregnancy', 'Not applicable');
    await tapVal('toggleGroup', 'history', 'hypertension');
    await tapVal('toggleGroup', 'history', 'asthma');
    await put('historyDetail', 'Hypertension on amlodipine, well controlled. Asthma — brown inhaler daily, blue inhaler twice a month, never admitted.');
    await tapAct('normal', '[data-block="history"]');

    await gotoStep('Airway');
    await tapVal('radio', 'mallampati', 'II');
    await tapAct('normal', '[data-block="airway"]');
    await put('airwayNotes', 'Previous uneventful IV sedation for a lower wisdom tooth in 2019.');

    await gotoStep('Medications');
    const med = async (i, name, dose, freq, reason) => {
      for (const [col, v] of [['name', name], ['dose', dose], ['freq', freq], ['reason', reason]]) {
        const el = await page.$(`[data-med="${i}"][data-col="${col}"]`);
        await el.fill(v); await el.dispatchEvent('input'); await page.waitForTimeout(40);
      }
    };
    await tapVal('radio', 'medsStatus', 'Medications listed below');
    await med(0, 'Amlodipine', '5 mg', 'Once daily', 'Hypertension');
    await tapAct('addMed');
    await med(1, 'Beclometasone inhaler', '200 mcg', 'Twice daily', 'Asthma');
    await tapAct('normal', '[data-block="meds"]');
    await tapAct('normal', '[data-block="social"]');
    await put('alcohol', '6');

    await gotoStep('Anxiety');
    for (const q of ['q1', 'q2', 'q3', 'q4', 'q5']) await tapVal('num', 'mdas_' + q, 4);
    await tapVal('num', 'iosn2', 2);
    await tapVal('num', 'iosn3', 3);

    await gotoStep('Technique');
    await put('plannedTreatment', 'Surgical removal of lower left second and third molars');
    await tapVal('radio', 'technique', 'IV Midazolam');
    await tapAct('normal', '[data-block="contra"]');
    await tapVal('radio', 'venousAccess', 'Straightforward');
    await tapVal('toggle', 'indications', 'Dental phobia / anxiety');
    await tapVal('radio', 'prevSedation', 'Yes');
    await put('prevOutcome', 'IV midazolam 5 mg in 2019, uneventful, good amnesia.');
    await put('whySedation', 'Two lower molars for surgical removal. Behavioural management and local anaesthesia alone attempted at two previous visits and abandoned both times. Staging would not reduce the anxiety. IV midazolam with a titrated dose and an escort.');

    await gotoStep('Plan');
    await tapVal('radio', 'fit', 'Yes');
    await put('clinician', 'A McCann');
    await put('signDate', '2026-11-16');
    await tapAct('normal', '[data-block="arrangements"]');
    await put('escortName', 'David Example, husband');
    await put('escortPhone', '07700 900123');
    await tapVal('radio', 'fastingPolicy', 'Light meal up to 2 hours before');

    await gotoStep('Declarations');
    for (const role of ['patient', 'clinician']) {
      const sw = await page.$(`[data-act="signMode"][data-role="${role}"]`);
      if (sw) { await sw.click(); await page.waitForTimeout(90); }
      await put(role + 'TypedName', role === 'patient' ? 'Margaret Example' : 'A McCann');
    }
    await tapAct('next');
    await page.waitForTimeout(300);

    ok('the record filled in with no page error', errors.length === 0, errors.join(' | '));
    const onScreen = await page.evaluate(() => document.body.innerText.replace(/\s+/g, ' '));
    ok('and reports nothing outstanding', !/\bIncomplete:/.test(onScreen),
      (onScreen.match(/Incomplete:.{0,220}/) || [''])[0]);

    /* ---------- print it ---------- */
    section('On A4');
    const printed = await tapAct('print');
    ok('there is a Print button on the summary, and it was pressed', printed);
    await page.waitForTimeout(250);

    const pdf = path.join(OUT, 'sedation-record.pdf');
    await page.emulateMedia({ media: null });   // print media, the default
    await page.pdf({ path: pdf, ...A4 });
    const raw = execFileSync('pdftotext', ['-layout', pdf, '-']).toString();
    const paper = raw.replace(/\s+/g, ' ');
    const pages = raw.split('\f').filter((p) => p.trim()).length;
    fs.writeFileSync(path.join(OUT, 'sedation-record.txt'), raw);
    console.log(`        (${pages} A4 pages, ${raw.length} characters of text)`);

    /* Every section of the record, by name. A record missing a heading is a
       record someone will assume was never asked. */
    for (const h of ['Patient', 'Physical status', 'Medical history', 'Technique',
                     'Airway', 'Medications', 'Anxiety', 'Justification', 'Plan',
                     'Escort', 'Declarations']) {
      ok(`the ${h} section is on the paper`, new RegExp(h, 'i').test(paper),
        'not found on the printed record');
    }

    /* The content itself — a sample from each end of the record, so a
       truncated print cannot pass. */
    for (const [what, re] of [
      ['the patient and the age', /Margaret Example/],
      ['the ASA grade and BMI', /ASA II/i],
      ['the medical history as entered', /amlodipine, well controlled/i],
      /* Asserted per medication, not as a sequence: the record prints them in
         two columns, so every name comes before any dose, and CSS upper-cases
         the names. The first version expected them interleaved and failed on a
         record that was perfectly correct. */
      ['the first medication and its dose', /Amlodipine[\s\S]{0,120}5 mg[\s\S]{0,30}Once daily/i],
      ['the second medication and its dose', /Beclometasone[\s\S]{0,120}200 mcg[\s\S]{0,30}Twice daily/i],
      ['the planned treatment', /lower left second and third molars/i],
      ['the planned technique', /IV Midazolam/i],
      ['the benzodiazepine allergy question and its answer', /Allergy to a benzodiazepine[\s\S]{0,120}\bNo\b/i],
      ['the 24-hour advice', /24-hour advice given: no driving/i],
      ['the prompt for a patient over 60', /Age 68 — sedatives act more strongly/i],
      ['venous access', /Venous access[\s\S]{0,30}Straightforward/i],
      ['the MDAS and IOSN totals', /20\s*\/\s*25/],
      ['the reasoning, in full, not cut off', /Staging would not reduce the anxiety/i],
      ['the escort and the fasting instruction', /David Example, husband/],
      ['that the medications were listed rather than assumed', /Regular medications[\s\S]{0,40}listed below/i],
      /* Asserted on the phrase alone: the record prints in two columns, so the
         whole confirmed list sits between the "Outstanding" label and its
         value, and any window tight enough to look deliberate is too tight. */
      ['nothing outstanding, stated rather than left blank', /None\s*\u2014\s*all confirmed/i],
      ['the eating and drinking advice as chosen', /Light meal up to 2 hours before/i],
      ['both declarations', /Margaret Example[\s\S]*A McCann/],
      ['and the record is stamped with the day the form last changed', /form updated \d+ \w+ 20\d\d/i]
    /* The failure detail quotes the paper around the FIRST literal word of the
       pattern. Building a regex out of a truncated source — which the first
       version did — can cut a character class in half and throw while
       reporting a failure, which is a poor way to learn about one. */
    ]) ok(what + ' is on the paper', re.test(paper), quoteNear(paper, re));

    /* What must NOT be on it: the screen's instructions to the clinician, and
       the shortcuts. A clinical record is not a user interface. */
    for (const [what, re] of [
      ['the step instructions', /Select all that apply/i],
      ['the fill-as-normal buttons', /Asked, nothing of note|Examined, otherwise unremarkable|Asked, none present/i],
      ['the rail and its step numbers', /Begin assessment/i],
      ['the draft switch', /Keep a working copy on this device/i],
      ['the hand-the-device-over note', /Hand the device over/i],
      ['the "add medication" control', /Add medication/i]
    ]) ok('the paper does not carry ' + what, !re.test(paper), quoteNear(paper, re));

    /* Nothing running off the right edge. Asked of the LAYOUT under print
       media at A4 width, because a PDF text dump cannot tell a clipped line
       from a short one. */
    await page.emulateMedia({ media: 'print' });
    await page.setViewportSize({ width: 794, height: 1123 });   // A4 at 96dpi
    await page.waitForTimeout(250);
    const over = await page.evaluate(() => {
      const w = document.documentElement.clientWidth;
      return [...document.querySelectorAll('body *')]
        .filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > w + 1)
        .slice(0, 8)
        .map((e) => (e.id || e.className || e.tagName) + '@' + Math.round(e.getBoundingClientRect().right) + '/' + w);
    });
    ok('nothing runs off the right edge of the page', over.length === 0, over.join(', '));

    const tall = await page.evaluate(() => {
      /* A block taller than a page cannot break cleanly, so it decides where
         the break falls instead of the stylesheet. 1123px is A4 at 96dpi. */
      const limit = 1123 - 2 * 53;
      return [...document.querySelectorAll('.panel, .sigblock, .resultcard')]
        .filter((e) => e.getBoundingClientRect().height > limit)
        .map((e) => (e.className || e.tagName) + ' ' + Math.round(e.getBoundingClientRect().height) + 'px');
    });
    ok('no single panel is taller than a page', tall.length === 0, tall.join(', '));
    await page.emulateMedia({ media: null });

    ok('the record fits a sensible number of pages', pages >= 2 && pages <= 6, pages + ' pages');

    /* THE RUNNING IDENTIFIER BELONGS AT THE TOP OF EACH PAGE. A negative `top`
       on a fixed element once made Chromium paint it at the BOTTOM OF THE
       PREVIOUS ONE, straight through whatever clinical content was there.
       Checked by reading the pages apart: the identifier must open a page,
       never close one. And it must have the space to itself (below). */
    const sheets = raw.split('\f').filter((x) => x.trim());
    /* Matched on the patient-and-age string, which only the running header
       carries — the foot of the record also holds the record number, so a
       pattern built from that would call the legitimate footer a failure.
       Within the first three lines rather than the first, because pdftotext
       -layout folds the two header columns and the page's own eyebrow onto
       neighbouring lines. */
    /* The header is "<name> · age <n>", and pdftotext -layout interleaves it
       with whatever body text shares those lines — on page one it comes back
       as "Margaret  · ADULT· PRE-ASSESSMENT" / "age 68". So the first three
       lines are JOINED before matching, and the needle is "age 68", which the
       Patient panel never says (it says "68 years"). */
    const ident = /age\s*68/;
    const near = (pg, which) => {
      const lines = pg.split('\n').filter((l) => l.trim());
      return ident.test((which === 'top' ? lines.slice(0, 3) : lines.slice(-3)).join(' '));
    };
    const opens = sheets.filter((pg) => near(pg, 'top')).length;
    const closes = sheets.filter((pg) => !near(pg, 'top') && near(pg, 'bottom')).length;
    ok('the running identifier opens every page', opens === sheets.length,
      `${opens} of ${sheets.length} pages carry it at the top`);
    ok('and closes none of them, which is what the negative top did',
      closes === 0, `${closes} page(s) end with it instead`);

    /* A heading under the identifier is still in the PDF's text, so nothing
       above could see that "Airway" and "Declarations" were painted over on
       pages two and three (found by looking, 26 December 2026). This asks
       where every word sits: none may share the identifier's lines. */
    const boxes = execFileSync('pdftotext', ['-bbox', pdf, '-']).toString().split('<page ').slice(1)
      .map((pg) => [...pg.matchAll(/<word xMin="[\d.]+" yMin="([\d.]+)" xMax="[\d.]+" yMax="([\d.]+)">([^<]*)</g)]
        .map((m) => ({ top: +m[1], bottom: +m[2], text: m[3] })));
    const covered = boxes.map((words, n) => {
      const id = words.find((w) => /^SPA-/.test(w.text));
      if (!id) return `page ${n + 1}: no identifier`;
      const own = /^(Margaret|Example|·|age|68|Sedation|pre-assessment|SPA-.*)$/;
      const hit = words.filter((w) => w.top < id.bottom + 1 && !(own.test(w.text) && Math.abs(w.top - id.top) < 2));
      return hit.length ? `page ${n + 1}: ${hit.map((w) => w.text).join(' ')}` : null;
    }).filter(Boolean);
    ok('and it covers nothing: no heading sits under it', covered.length === 0 && boxes.length === sheets.length, covered.join('; '));
    console.log(`\n        PDF and text written to ${OUT}`);
  } finally {
    await browser.close();
    try { server.kill(); } catch {}
  }

  console.log('\n' + '='.repeat(60));
  console.log(`  ${pass} passed, ${fail} failed`);
  if (fail) { console.log('\nFailed:\n' + failures.map((f) => '  - ' + f).join('\n')); process.exit(1); }
})().catch((e) => { console.error('\nPRINT CHECK CRASHED\n', e); process.exit(1); });
