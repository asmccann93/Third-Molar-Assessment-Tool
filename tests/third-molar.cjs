/*
 * Third molar tool - behaviour.
 *
 *   npm install playwright --no-save
 *   node tests/third-molar.cjs
 *
 * The tool is a minified React build, so reading the source proves nothing
 * about what the page does. This drives the real page the way a clinician
 * would and reads the score, the category and the suggested provider back off
 * the screen.
 *
 * Written against the DEPLOYED bundle before the source was ever built, and
 * used to establish that a build of the source behaved identically. See
 * third-molar/src/README.md.
 *
 * TM_PAGE overrides the page under test, for checking a rebuild before it
 * replaces index.html:  TM_PAGE=/third-molar/index.rebuild.html
 */

const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = require('node:path').resolve(__dirname, '..');
const PAGE = process.env.TM_PAGE || '/third-molar/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp',
                '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };

let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => {
  if (cond) { pass++; console.log(`  PASS  ${label}`); }
  else { fail++; console.log(`  FAIL  ${label}${detail ? '  — ' + detail : ''}`); }
};
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);

function serve() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = decodeURIComponent(req.url.split('?')[0]);
      let file = path.join(ROOT, url);
      if (url.endsWith('/')) file = path.join(file, 'index.html');
      if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
        res.writeHead(404); res.end('not found'); return;
      }
      res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
      fs.createReadStream(file).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

// Stepping is shared with the other suites that drive this tool.
const steps = require('./third-molar-steps.cjs');
const clickText = steps.tap;
const next = steps.next;
const ynNth = steps.yesNo;
const begin = (page, base) => steps.begin(page, base + PAGE);

/* One complete pass. `answers` names the option text to click at each step. */
async function run(page, base, a) {
  await begin(page, base);

  await clickText(page, a.tooth); await next(page);                 // tooth
  for (const r of a.reasons || ['Yes']) await steps.reason(page, r);  // why
  await next(page);
  await ynNth(page, 0, a.radiograph || 'Yes'); await next(page);     // radiograph
  await clickText(page, a.age || '18 to 25'); await next(page);      // age

  // medical history
  await ynNth(page, 0, a.medical ? 'Yes' : 'No');
  for (const item of a.medicalItems || []) await clickText(page, item);
  await next(page);

  // social: smoker, alcohol
  await ynNth(page, 0, a.smoker ? 'Yes' : 'No');                    // smoker
  await ynNth(page, 1, a.alcohol ? 'Yes' : 'No');                   // alcohol
  if (a.alcohol) await ynNth(page, 2, a.alcoholOver14 ? 'Yes' : 'No');
  await next(page);

  // mouth opening
  await ynNth(page, 0, a.limitedOpening ? 'Yes' : 'No'); await next(page);

  // crown state (v1.7.0) - multi-select, clinical rather than radiographic, so it
  // is shown on the provisional path too.
  for (const c of a.crownState || []) await clickText(page, c);
  await next(page);

  await clickText(page, a.root); await next(page);                   // root morphology
  await clickText(page, a.angulation); await next(page);             // angulation

  if (a.tooth.includes('upper')) {
    await clickText(page, a.secondMolar); await next(page);
    await clickText(page, a.buccalPalatal); await next(page);
    await clickText(page, a.sinus); await next(page);
    await clickText(page, a.depth); await next(page);
    for (const f of a.tuberosity || []) await clickText(page, f);
    await next(page);
  } else {
    await clickText(page, a.depth); await next(page);
    await clickText(page, a.space); await next(page);
    for (const sign of a.ianSigns || []) await clickText(page, sign);
    await next(page);
  }

  await page.waitForSelector('text=Surgical Difficulty Score', { timeout: 8000 }).catch(() => {});
  return page;
}

async function readSummary(page) {
  const body = await page.locator('#root').innerText();
  const score = (body.match(/SURGICAL DIFFICULTY SCORE\s*\n\s*(\d+)/) || [])[1];
  const category = (body.match(/(Minimal|Moderate|High) difficulty/) || [])[0];
  const provider = (body.match(/SUGGESTED PROVIDER(?: \(MINIMUM\))?\s*\n\s*([^\n]+)/) || [])[1];
  const escalated = /(?:Escalated above the surgical difficulty score due to|Minimum set by the medical history[^:]*): ([^\n]+)/.exec(body);
  return { score, category, provider: provider && provider.trim(), escalated: escalated && escalated[1], body };
}

(async () => {
  const server = await serve();
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1200, height: 900 } });
  const page = await ctx.newPage();
  await steps.install(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  const ignorable = (t) => /_vercel\/insights/.test(t);
  page.on('console', (m) => {
    const where = (m.location() && m.location().url) || '';
    // A bare "Failed to load resource" console line carries no URL in its text;
    // the URL is in its location, and the response handler below sees it too.
    if (m.type() !== 'error') return;
    if (ignorable(m.text()) || ignorable(where)) return;
    if (/Failed to load resource/.test(m.text()) && !where) return;
    errors.push(`${m.text()} @ ${where || 'unknown'}`);
  });
  // A file still on its way when the test moves on is cut short. That is not a
  // fault in the page, and on GitHub's slower computer it happened now and then.
  page.on('requestfailed', (r) => { const why = (r.failure() || {}).errorText; if (why !== 'net::ERR_ABORTED' && !ignorable(r.url())) errors.push(`requestfailed ${why} ${r.url()}`); });
  page.on('response', (r) => {
    if (r.status() >= 400 && !ignorable(r.url())) errors.push(`${r.status()} ${r.url()}`);
  });

  try {
    section('Lower third molar, every factor at its easiest');
    await run(page, base, {
      tooth: '48 (lower right)', root: 'Straight', angulation: 'Vertical',
      depth: 'Level with or above the occlusal surface',
      space: 'adequate space between the ramus',
    });
    let s = await readSummary(page);
    ok('score is 3 (1 angulation + 1 depth + 1 space)', s.score === '3', `score=${s.score}`);
    ok('category is minimal difficulty', s.category === 'Minimal difficulty', s.category);
    ok('provider is the GDP', /general dental practitioner/i.test(s.provider || ''), s.provider);

    section('Lower third molar, every factor at its hardest');
    await run(page, base, {
      tooth: '38 (lower left)', root: 'Curved', angulation: 'Disto-angular',
      depth: 'Below the cervical line',
      space: 'most or all of the third molar lies within the ramus',
    });
    s = await readSummary(page);
    ok('score is 10 (4 + 3 + 3), the top of the scale', s.score === '10', `score=${s.score}`);
    ok('category is high difficulty', s.category === 'High difficulty', s.category);
    ok('provider is a Specialist Oral Surgeon',
      /Specialist Oral Surgeon/.test(s.provider || '') && !/DWSI/.test(s.provider || ''), s.provider);

    section('Upper third molar: the angulation order is not the mandibular one');
    const easyUpper = {
      tooth: '18 (upper right)', root: 'Straight', angulation: 'Disto-angular',
      depth: 'Level with or above the occlusal surface',
      secondMolar: 'Clear of the second molar',
      sinus: 'clearly separate from the sinus floor', buccalPalatal: 'Buccal',
    };
    await run(page, base, easyUpper);
    s = await readSummary(page);
    ok('disto-angular upper scores 2, not the mandibular 4 (total 4)', s.score === '4', `score=${s.score}`);
    ok('and that is still minimal difficulty', s.category === 'Minimal difficulty', s.category);
    ok('the third scored factor is now the second molar relationship, not the sinus',
      /Second molar: 1/.test(s.body) && !/Sinus proximity: \d/.test(s.body), '');
    ok('sinus proximity is still recorded on the summary',
      /Sinus proximity[\s\S]{0,80}clearly separate/.test(s.body), '');

    section('Upper third molar: the maxillary bands sit one point above the mandibular ones');
    await run(page, base, {
      tooth: '18 (upper right)', root: 'Straight', angulation: 'Mesio-angular',
      depth: 'Below the occlusal plane',
      secondMolar: 'Contacting the crown of the second molar',
      sinus: 'clearly separate from the sinus floor', buccalPalatal: 'Buccal',
    });
    s = await readSummary(page);
    // 3 + 2 + 2. On the mandibular bands this is "high difficulty" and tier 2;
    // on the maxillary bands it is moderate and a DWSI.
    ok('an upper tooth scoring 7 is moderate, not high', s.score === '7' && s.category === 'Moderate difficulty',
      `${s.score} / ${s.category}`);
    ok('and goes to a DWSI rather than being offered to a specialist',
      /Special Interest/.test(s.provider || '') && !/Specialist Oral Surgeon/.test(s.provider || ''), s.provider);
    ok('the band legend on the summary states the maxillary bands',
      /Scores of 3.5 indicate minimal difficulty, 6.7 moderate/.test(s.body.replace(/[\u2013-]/g, '.')) &&
      /maxillary bands sit one point above/.test(s.body), '');

    section('Upper third molar: roots in the antrum set a referral floor of their own');
    await run(page, base, {
      tooth: '28 (upper left)', root: 'Straight', angulation: 'Vertical',
      depth: 'Level with or above the occlusal surface',
      secondMolar: 'Clear of the second molar',
      sinus: 'projecting into or superimposed on the antrum', buccalPalatal: 'Buccal',
    });
    s = await readSummary(page);
    ok('the easiest possible upper tooth still scores 3', s.score === '3', `score=${s.score}`);
    ok('but roots in the antrum lift it off the GDP tier',
      /Special Interest/.test(s.provider || ''), s.provider);
    ok('and the summary names the antrum as the reason',
      /antrum/i.test(s.escalated || ''), s.escalated);
    ok('and the oro-antral warning is still given',
      /substantial risk of oro-antral communication/.test(s.body), '');

    section('Upper third molar: impaction against the second molar');
    await run(page, base, {
      tooth: '18 (upper right)', root: 'Straight', angulation: 'Vertical',
      depth: 'Level with or above the occlusal surface',
      secondMolar: 'Impacted against the distal root of the second molar',
      sinus: 'clearly separate from the sinus floor', buccalPalatal: 'Buccal',
    });
    s = await readSummary(page);
    ok('it scores 3 points as the third factor (total 5)', s.score === '5' && /Second molar: 3/.test(s.body),
      `score=${s.score}`);
    ok('and the finding explains why it matters and what to protect',
      /impacted against the distal root of the second molar/i.test(s.body) &&
      /protect the second molar during elevation/.test(s.body), '');

    section('Upper third molar: tuberosity fracture risk');
    await run(page, base, {
      tooth: '18 (upper right)', root: 'Straight', angulation: 'Vertical',
      depth: 'Level with or above the occlusal surface',
      secondMolar: 'Clear of the second molar',
      sinus: 'clearly separate from the sinus floor', buccalPalatal: 'Buccal',
      tuberosity: ['Over-erupted or unopposed', 'Ankylosis or hypercementosis suspected'],
    });
    s = await readSummary(page);
    ok('the recorded factors are named back',
      /over-erupted or unopposed/.test(s.body) && /ankylosis or hypercementosis suspected/.test(s.body), '');
    ok('with the figure that makes it worth saying',
      /18\.1% of non-surgical upper third molar extractions/.test(s.body), '');
    ok('and it carries no points: the score is still 3', s.score === '3', `score=${s.score}`);

    /* 29 December 2026: every tooth used to be given the nerve. */
    section('An upper tooth is told about the sinus, a lower one about the nerve');
    ok('the note under an upper score names what was recorded for it', /additional factors below \(root morphology, sinus proximity, position, tuberosity risk factors, mouth opening/.test(s.body), (s.body.match(/additional factors below[^)]*/) || [''])[0]);
    ok('and nothing on an upper summary mentions the inferior alveolar nerve', !/IAN\b|inferior alveolar/i.test(s.body), (s.body.match(/.{40}(?:IAN\b|inferior alveolar)/i) || [''])[0]);
    for (const [tooth, says, not] of [['18 (upper right)', /relationship to the maxillary sinus/, /alveolar nerve|IAN\b/], ['48 (lower right)', /relationship of the tooth to the inferior alveolar nerve/, /maxillary sinus/]]) {
      await begin(page, base); await clickText(page, tooth); await next(page); await steps.reason(page); await next(page);
      const asked = await page.locator('#root').innerText(); await ynNth(page, 0, 'No'); const advised = await page.locator('#root').innerText();
      ok(`${tooth}: the radiograph question says what it is for`, says.test(asked) && !not.test(asked), asked.slice(0, 400));
      ok(`${tooth}: so does the advice when there is none`, says.test(advised.slice(advised.indexOf('Consider taking'))) && !not.test(advised), advised.slice(-300));
    }

    // Age and root morphology are reported risk factors recorded on their own
    // steps. The finding has to read them from there, or a 55-year-old with
    // curved roots and no box ticked gets no warning at all.
    await run(page, base, {
      tooth: '18 (upper right)', root: 'Curved', angulation: 'Vertical', age: '51+',
      depth: 'Level with or above the occlusal surface',
      secondMolar: 'Clear of the second molar',
      sinus: 'clearly separate from the sinus floor', buccalPalatal: 'Buccal',
    });
    s = await readSummary(page);
    ok('curved roots and age raise it with no box ticked',
      /Risk factors for maxillary tuberosity fracture are present/.test(s.body) &&
      /divergent or markedly curved roots/.test(s.body) && /age over 40/.test(s.body), '');

    section('The medical history can raise the provider above the score');
    await run(page, base, {
      tooth: '48 (lower right)', root: 'Straight', angulation: 'Vertical',
      depth: 'Level with or above the occlusal surface',
      space: 'adequate space between the ramus',
      medical: true, medicalItems: ['Haemophilia or von Willebrand disease'],
    });
    s = await readSummary(page);
    ok('an easiest-case score of 3 still escalates for haemophilia', s.score === '3', `score=${s.score}`);
    ok('to a Specialist Oral Surgeon', /Specialist Oral Surgeon/.test(s.provider || ''), s.provider);
    ok('and the summary names why', /[Hh]aemophilia/.test(s.escalated || ''), s.escalated);

    section('MRONJ: SDCEP\'s risk groups, and no referral for the drug alone');
    const easyLower = {
      tooth: '48 (lower right)', root: 'Straight', angulation: 'Vertical',
      depth: 'Level with or above the occlusal surface',
      space: 'adequate space between the ramus',
    };
    const gdp = 'Suitable for removal by a general dental practitioner.';
    const under5 = 'Bisphosphonates for less than five years', plus5 = 'Bisphosphonates for five years or more';
    const forCancer = 'or an anti-angiogenic drug such as bevacizumab', steroids = 'Adrenal insufficiency';
    const mronjLine = (t) => t.split('\n').filter((l) => /osteonecrosis of the jaw \(MRONJ\)/.test(l));

    await run(page, base, { ...easyLower, medical: true, medicalItems: [under5] });
    s = await readSummary(page);
    ok('less than five years: low risk, and an easy tooth stays with the GDP',
      /less than five years \u2013 a low risk of medication-related osteonecrosis/.test(s.body) && s.provider === gdp && !s.escalated, `${s.provider} / ${s.escalated}`);
    ok('saying that the risk alone is not a reason to refer, nor the drug to be stopped',
      /The MRONJ risk alone is not a reason to refer\. Do not advise stopping the medication\./.test(s.body), '');
    ok('and what makes the socket a reason to',
      /refer if the socket has not healed at eight weeks and MRONJ is suspected/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true, medicalItems: [plus5] });
    s = await readSummary(page);
    ok('five years or more: higher risk, alternatives first, still with the GDP',
      /five years or more \u2013 a higher risk of/.test(s.body) && /Consider an alternative to extraction first/.test(s.body) && s.provider === gdp && !s.escalated, `${s.provider} / ${s.escalated}`);

    await run(page, base, { ...easyLower, angulation: 'Mesio-angular', depth: 'Below the occlusal plane', medical: true, medicalItems: [plus5] });
    s = await readSummary(page);
    ok('a harder tooth is referred for its difficulty, and nothing else is blamed',
      s.score === '5' && /Special Interest \(DWSI\) in Oral Surgery\.$/.test(s.provider || '') && !s.escalated, `score=${s.score} ${s.provider} / ${s.escalated}`);

    await run(page, base, { ...easyLower, medical: true, medicalItems: [steroids, under5] });
    s = await readSummary(page);
    ok('long-term steroids move a short course into the higher-risk group',
      /less than five years, alongside long-term steroids \u2013 a higher risk of/.test(s.body) && !/a low risk of/.test(s.body), '');
    ok('and the referral is put down to the steroids, not the bisphosphonate',
      /Adrenal insufficiency/.test(s.escalated || '') && !/[Bb]isphosphonate/.test(s.escalated || ''), s.escalated);

    await run(page, base, { ...easyLower, medical: true, medicalItems: [plus5, 'Denosumab for osteoporosis'] });
    s = await readSummary(page);
    ok('a long course followed by denosumab is one finding, at higher risk',
      mronjLine(s.body).length === 1 && /five years or more, and denosumab for osteoporosis \u2013 a higher risk of/.test(s.body), `${mronjLine(s.body).length} findings`);

    await run(page, base, { ...easyLower, medical: true, medicalItems: [under5, plus5] });
    s = await readSummary(page);
    ok('choosing one length clears the other',
      !/less than five years/.test(s.body) && /five years or more \u2013 a higher risk/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true, medicalItems: [forCancer] });
    s = await readSummary(page);
    ok('a drug for cancer: substantially higher risk, no referral level of its own',
      /for cancer \u2013 a substantially higher risk of/.test(s.body) && s.provider === gdp && !s.escalated, `${s.provider} / ${s.escalated}`);
    ok('but the suggested provider is not left to stand alone: consider a specialist on the plan',
      /general dental practitioner\.\s*\n+\s*Consider consulting a specialist about the assessment and treatment plan: a drug linked to MRONJ is recorded for cancer\./.test(s.body), '');
    ok('and the advice names whom to consult, with the oncology team',
      /Liaise with the oncology team, and consider consulting a Specialist Oral Surgeon or a Specialist in Special Care Dentistry/.test(s.body), '');

    await run(page, base, { tooth: '38 (lower left)', root: 'Curved', angulation: 'Disto-angular', depth: 'Below the cervical line',
      space: 'most or all of the third molar lies within the ramus', medical: true, medicalItems: [forCancer] });
    s = await readSummary(page);
    ok('the note goes when the difficulty already sends the patient to a specialist',
      s.provider === 'Refer to a Specialist Oral Surgeon.' && !/Consider consulting a specialist about/.test(s.body), s.provider);

    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['Haemophilia or von Willebrand disease'] });
    s = await readSummary(page);
    ok('haemophilia keeps its specialist referral and its hospital-setting advice',
      /Refer to a Specialist Oral Surgeon\. A hospital setting is preferred\./.test(s.body), '');

    /* The two tools are read side by side by the same clinician, and until 25
       December 2026 they disagreed: this one referred what the MRONJ tool kept in
       primary care. Every patient either can describe, compared. */
    section('The MRONJ tool puts the same patient in the same group');
    const mronj = await page.context().newPage();
    await mronj.goto(`${base}/mronj/`, { waitUntil: 'load' });
    const asMronjTool = (drugs, set) => mronj.evaluate(([ds, st]) => {
      reset(); ds.forEach((d) => { S.drugs[d] = true; });
      Object.assign(S, { reason: 'benign', dmabRecent: 'yes', steroids: 'no', previous: 'no', stage: 'established' }, st);
      const r = assess();
      return { group: r.level, consult: /consider consulting an oral surgery or special care dentistry specialist/.test(r.extraction.join(' ')), refer: /not a reason to refer/.test(r.extraction.join(' ')), empty: r.empty };
    }, [drugs, set]);
    const patients = [
      [['bisphosphonatesUnder5'], ['alendronate'], { bpYears: 'under5' }],
      [['bisphosphonatesUnder5'], ['zoledronic'], { bpYears: 'under5' }],
      [['bisphosphonates5plus'], ['risedronate'], { bpYears: '5plus' }],
      [['bisphosphonates5plus'], ['zoledronic'], { bpYears: '5plus' }],
      [['denosumab'], ['prolia'], {}],
      [['bisphosphonatesUnder5', 'denosumab'], ['alendronate', 'prolia'], { bpYears: 'under5' }],
      [['bisphosphonates5plus', 'denosumab'], ['alendronate', 'prolia'], { bpYears: '5plus' }],
      [['cancerBisphosphonates'], ['zoledronic'], { reason: 'cancer' }],
      [['cancerBisphosphonates'], ['xgeva'], { reason: 'cancer' }],
      [['cancerBisphosphonates'], ['bevacizumab'], { reason: 'cancer' }],
    ];
    const apart = [];
    for (const [items, drugs, set] of patients) for (const onSteroids of [false, true]) {
      const there = await asMronjTool(drugs, { ...set, steroids: onSteroids ? 'yes' : 'no' });
      await page.evaluate((list) => {
        const K = 'third-molar-assessment-state-v1', saved = JSON.parse(localStorage.getItem(K));
        Object.assign(saved.answers, { medicalHistory: 'Yes', medicalItems: list });
        localStorage.setItem(K, JSON.stringify(saved));
      }, onSteroids ? ['adrenal', ...items] : items);
      await page.reload({ waitUntil: 'load' });
      await page.waitForSelector('button:has-text("Resume")', { timeout: 8000 });
      await page.locator('button:has-text("Resume")').first().click();
      await page.waitForSelector('text=Assessment summary', { timeout: 8000 });
      const lines = mronjLine(await page.locator('#root').innerText());
      const here = { group: /a low risk of/.test(lines[0]) ? 'low' : /higher risk of/.test(lines[0]) ? 'high' : '?', consult: /consider consulting a Specialist/.test(lines[0]) };
      if (lines.length !== 1 || there.empty || !there.refer || here.group !== there.group || here.consult !== there.consult)
        apart.push(`${items.join('+')}${onSteroids ? '+steroids' : ''}: here ${here.group}/${here.consult}, MRONJ tool ${there.empty || `${there.group}/${there.consult}`}`);
    }
    await mronj.close();
    ok(`all ${patients.length * 2} patients: same risk group, same word on specialists`, !apart.length, apart.join('; '));

    /* The documented risk area of any rebuild. v1.4.19 restored saved progress
       automatically; v1.4.25 always shows the cover page and offers Resume.
       Getting this wrong drops a clinician back into someone else's
       assessment, or loses one that was in progress. */
    section('Saved progress: the cover page offers it rather than restoring silently');
    await begin(page, base);
    await clickText(page, '48 (lower right)'); await next(page);
    await steps.reason(page); await next(page);
    await ynNth(page, 0, 'Yes'); await next(page);
    await clickText(page, '41 to 50'); await next(page);
    await page.waitForTimeout(250);
    const midway = await page.locator('#root').innerText();

    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(600);
    let cover = await page.locator('#root').innerText();
    ok('a reload lands on the cover page, not back inside the assessment',
      /unfinished assessment was found on this device/i.test(cover) &&
      !/Relevant medical history/.test(cover), cover.slice(0, 200));
    ok('and the main button offers a new assessment rather than Begin',
      /Start a new assessment/.test(cover) && !/Begin assessment/.test(cover), '');
    ok('and nothing is silently restored behind it',
      !/An unfinished assessment was restored/.test(cover), '');

    const resume = page.locator('button:has-text("Resume")').first();
    ok('a Resume button is offered', await resume.count() > 0, '');
    await resume.click();
    await page.waitForTimeout(400);
    const resumed = await page.locator('#root').innerText();
    ok('resuming returns to the step the assessment was left on',
      /Relevant medical history/.test(resumed), resumed.slice(0, 200));
    // Stepping back is how you see an earlier answer; the resumed screen shows
    // the step it stopped on, so looking for the age there proved nothing.
    await page.locator('button:has-text("Back")').first().click();
    await page.waitForTimeout(250);
    const backOne = await page.locator('#root').innerText();
    const agePressed = await page.getByRole('button', { name: /41 to 50/ }).first()
      .getAttribute('aria-pressed').catch(() => null);
    ok('and the answers given before the reload survived it',
      /Age group|age/i.test(backOne) && (agePressed === 'true' || /41 to 50/.test(backOne)),
      `aria-pressed=${agePressed}`);

    /* ---- current UK guidance, 29 November 2026 ---- */

    section('Anticoagulants: SDCEP advice per drug class, not one line for all of them');
    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['A direct oral anticoagulant'] });
    s = await readSummary(page);
    ok('a surgical third molar removal is named as a higher bleeding risk procedure',
      /higher bleeding risk procedure/.test(s.body), '');
    ok('and the advice is to adjust the dose, not to stop the drug',
      /miss the morning dose of apixaban or dabigatran/.test(s.body) &&
      /delay a morning dose of rivaroxaban or edoxaban/.test(s.body), '');
    ok('every next dose waits four hours, the evening one of a twice-daily drug included',
      /The next dose, whether delayed or the usual evening one, is taken no earlier than four hours after haemostasis/.test(s.body), '');
    ok('and a simple extraction does not interrupt the drug at all',
      /a simple extraction carries a low risk of bleeding complications, so treat without interrupting/.test(s.body), '');
    ok('the instruction that contradicted SDCEP is gone',
      !/Do not stop the medication without advice from the prescribing clinician/.test(s.body), '');
    ok('and the never-interrupt exceptions are stated',
      /mechanical heart valve or a coronary stent/.test(s.body) &&
      /within the last three months/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['Warfarin or another vitamin K antagonist'] });
    s = await readSummary(page);
    ok('warfarin carries the INR threshold and the timing, which were missing entirely',
      /within 24 hours/.test(s.body) && /within 72 hours/.test(s.body) &&
      /Below 4, treat without interrupting/.test(s.body) &&
      /At 4 or above, delay invasive treatment/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true, medicalItems: ['Aspirin'] });
    s = await readSummary(page);
    ok('aspirin is treated through',
      /Aspirin \u2013 bleeding may be prolonged\. Treat without interrupting the medication/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['Clopidogrel, prasugrel, ticagrelor or dipyridamole'] });
    s = await readSummary(page);
    /* This asserted the opposite until 24 December 2026: that a patient on
       clopidogrel needed the prescriber's advice. That is SDCEP's advice for an
       anticoagulant WITH an antiplatelet; single or dual antiplatelet therapy is
       a strong recommendation to treat without interruption. */
    ok('and so are the other antiplatelets, with or without aspirin',
      /Clopidogrel, prasugrel, ticagrelor or dipyridamole, with or without aspirin \u2013 bleeding may be prolonged, possibly for up to an hour\. Treat without interrupting the medication/.test(s.body) &&
      !/Consult the prescribing clinician before planning the extraction, and do not stop either/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['Aspirin', 'Clopidogrel, prasugrel, ticagrelor or dipyridamole'] });
    s = await readSummary(page);
    ok('dual therapy gets one finding, not two',
      /with or without aspirin \u2013 bleeding may be prolonged/.test(s.body) && !/Aspirin \u2013 bleeding/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['A direct oral anticoagulant', 'Aspirin'] });
    s = await readSummary(page);
    ok('an anticoagulant with an antiplatelet does go to the prescriber',
      /An anticoagulant and an antiplatelet drug together/.test(s.body) &&
      /Consult the prescribing clinician before planning the extraction, and do not stop either drug/.test(s.body), '');
    ok('in place of the advice for each, which would contradict it',
      !/miss the morning dose/.test(s.body) && !/Aspirin \u2013 bleeding/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true, medicalItems: ['Low molecular weight heparin'] });
    s = await readSummary(page);
    ok('low molecular weight heparin turns on the dose',
      /On a prophylactic dose, treat without interrupting/.test(s.body) &&
      /On a treatment dose, consult the prescribing clinician/.test(s.body) && /mechanical heart valve/.test(s.body), '');

    section('Denosumab for osteoporosis can be recorded');
    await run(page, base, { ...easyLower, medical: true, medicalItems: ['Denosumab for osteoporosis'] });
    s = await readSummary(page);
    ok('with its MRONJ risk, and no advice to stop it',
      /Denosumab for osteoporosis \u2013 a low risk of medication-related osteonecrosis/.test(s.body) && /Do not advise stopping the medication/.test(s.body), '');
    ok('and the injection it can be timed around, given again once the socket has healed',
      /month before the next denosumab injection, with that injection delayed until the socket has healed, in agreement with the patient's doctor/.test(s.body), '');
    ok('and no referral minimum: the drug alone is not a reason to refer',
      /general dental practitioner/.test(s.provider || '') && !s.escalated, `${s.provider} / ${s.escalated}`);

    section('Endocarditis: high risk and moderate risk now part company');
    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['High risk of infective endocarditis'] });
    s = await readSummary(page);
    ok('prophylaxis is offered to the high-risk group',
      /antibiotic prophylaxis should be offered to this group/.test(s.body), '');
    ok('which takes in the conditions SDCEP lists for the first 6 months, and a transplant',
      /a heart transplant, or a heart defect repaired or a vascular graft fitted in the last 6 months/.test(s.body), '');
    ok('with the regimen, both options and the penicillin alternative',
      /amoxicillin 2 g or 3 g/.test(s.body) && /30 to 60 minutes beforehand/.test(s.body) &&
      /clarithromycin or azithromycin 500 mg/.test(s.body), '');
    ok('and the harms to discuss, because this is a shared decision',
      /hypersensitivity and anaphylaxis/.test(s.body), '');

    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['Moderate risk of infective endocarditis'] });
    s = await readSummary(page);
    ok('prophylaxis is not recommended for the moderate-risk group',
      /prophylaxis is not recommended for this group/.test(s.body) &&
      /only where the patient's cardiac team has specified it/.test(s.body), '');
    ok('and no regimen is offered to a patient who should not have one',
      !/amoxicillin/.test(s.body), '');

    /* A prosthetic valve and an implanted cardiac device is one patient. Until 25
       December 2026 the summary told them both that prophylaxis is recommended and
       that it is not. */
    await run(page, base, { ...easyLower, medical: true,
      medicalItems: ['High risk of infective endocarditis', 'Moderate risk of infective endocarditis'] });
    s = await readSummary(page);
    ok('with both recorded the high-risk advice holds, on its own',
      /antibiotic prophylaxis should be offered to this group/.test(s.body) && !/prophylaxis is not recommended for this group/.test(s.body), '');

    section('Coronectomy is no longer recommended without its contraindications');
    const coronectomyCase = {
      tooth: '48 (lower right)', root: 'Straight', angulation: 'Vertical',
      depth: 'Below the cervical line',
      space: 'adequate space between the ramus',
      ianSigns: ['Darkening of the root'],
    };
    await run(page, base, coronectomyCase);
    s = await readSummary(page);
    ok('coronectomy is still prompted by a deep impaction with a predictive sign',
      /Coronectomy should be considered/.test(s.body), '');
    ok('and the absence of a tooth-related contraindication is stated, not caveated',
      /No tooth-related contraindication to coronectomy was recorded/.test(s.body) &&
      !/this tool does not ask about any of them/.test(s.body), '');
    ok('with no patient-related contraindication claimed when none is recorded',
      !/this record includes/.test(s.body), '');
    ok('and the crown row reads none recorded',
      /Condition of the crown\s*\n?\s*None recorded/.test(s.body), '');

    /* v1.7.0: the four tooth-related contraindications used to be named and then
       disclaimed; the tool now holds the answer, so a recorded one has to invert
       the recommendation rather than sit underneath it as a footnote. */
    await run(page, base, { ...coronectomyCase, crownState: ['Carious or unrestorable crown'] });
    s = await readSummary(page);
    ok('a carious crown stops the tool recommending coronectomy',
      !/Coronectomy should be considered/.test(s.body) &&
      /Coronectomy would ordinarily be considered here/.test(s.body), '');
    ok('and the contraindication is named back, in the singular',
      /this record includes a carious or unrestorable crown/.test(s.body) &&
      /which is a tooth-related contraindication RCS England lists/.test(s.body), '');
    ok('the efficacy figures are withheld for an operation that should not be offered',
      !/89% reduction/.test(s.body), '');
    ok('the crown is separately flagged as liable to fracture, without saying crown twice',
      /recorded as carious or unrestorable\. A crown in this condition is liable to fracture under an elevator/.test(s.body), '');

    await run(page, base, { ...coronectomyCase,
      crownState: ['Carious or unrestorable crown', 'Mobile', 'Apical disease'] });
    s = await readSummary(page);
    ok('several contraindications are listed and agree in the plural',
      /a carious or unrestorable crown, a mobile tooth and apical disease/.test(s.body) &&
      /which are tooth-related contraindications RCS England lists/.test(s.body), '');

    /* A crown state with no RCS flag must not suppress the recommendation. */
    await run(page, base, { ...coronectomyCase,
      crownState: ['Heavily restored or structurally weakened crown'] });
    s = await readSummary(page);
    ok('a weakened but not contraindicating crown leaves coronectomy on the table',
      /Coronectomy should be considered/.test(s.body) &&
      /recorded as heavily restored or structurally weakened\./.test(s.body), '');

    /* A record saved before v1.7.0 has no crownState. It must not be read as
       "none present": the question was never asked. */
    await run(page, base, coronectomyCase);
    await page.waitForTimeout(200);
    const pre17 = await page.evaluate(() => {
      const K = 'third-molar-assessment-state-v1';
      const saved = JSON.parse(localStorage.getItem(K));
      delete saved.answers.crownState;
      delete saved.answers.crownStateUnasked;
      localStorage.setItem(K, JSON.stringify(saved));
      return 'ok';
    });
    ok('the saved record could be reduced to a pre-v1.7.0 shape', pre17 === 'ok', pre17);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(600);
    const resume17 = page.locator('button:has-text("Resume")').first();
    if (await resume17.count()) { await resume17.click(); await page.waitForTimeout(500); }
    const old17 = await page.locator('#root').innerText();
    ok('an older record says the crown was not asked, rather than none present',
      /Not asked \(recorded before this question existed\)/.test(old17) &&
      !/No tooth-related contraindication to coronectomy was recorded/.test(old17), old17.slice(0, 200));
    ok('and hands the contraindication check back to the clinician',
      /recorded before the tool asked about the condition of the crown/.test(old17) &&
      /check them before offering the procedure/.test(old17), '');

    await run(page, base, { ...coronectomyCase, medical: true,
      medicalItems: ['Type 1 or type 2 diabetes'] });
    s = await readSummary(page);
    ok('a recorded contraindication is named back from the medical history',
      /patient-related contraindications RCS lists, of which this record includes diabetes/.test(s.body), '');

    section('IAN signs: escalation keys off the three RCS endorses');
    await run(page, base, { ...easyLower,
      ianSigns: ['Deflection of the root', 'Narrowing of the inferior alveolar canal'] });
    s = await readSummary(page);
    ok('two signs RCS does not endorse no longer raise the highest level',
      /none is among the three that RCS England associates with nerve injury/.test(s.body), '');
    ok('and no longer prompt a coronectomy on their own',
      !/Coronectomy should be considered/.test(s.body), '');
    ok('while still being recorded and reported',
      /2 radiographic signs of a close relationship/.test(s.body), '');

    /* One such sign was reported as being "among the three" until 24 December
       2026, the opposite of the truth. Only two were ever tested. */
    for (const sign of ['Deflection of the root', 'Narrowing of the root', 'Narrowing of the inferior alveolar canal', 'Dark and bifid root apex']) {
      await run(page, base, { ...easyLower, ianSigns: [sign] });
      s = await readSummary(page);
      ok(`one on its own is not said to be among the three (${sign.toLowerCase()})`,
        /1 radiographic sign of a close relationship between the tooth and the mandibular canal is recorded, though it is not among the three/.test(s.body), '');
    }

    await run(page, base, { ...easyLower,
      ianSigns: ['Darkening of the root', 'Diversion of the inferior alveolar canal'] });
    s = await readSummary(page);
    ok('two endorsed signs do raise it, and prompt a coronectomy',
      /Two of the three radiographic signs that RCS England associates with nerve injury are present/.test(s.body) &&
      /Coronectomy should be considered/.test(s.body), '');

    section('The RCS high-risk-of-disease indication, surfaced from answers already held');
    await run(page, base, {
      tooth: '48 (lower right)', root: 'Straight', angulation: 'Mesio-angular',
      depth: 'Level with or above the occlusal surface',
      space: 'adequate space between the ramus',
    });
    s = await readSummary(page);
    ok('a partially erupted mesio-angular lower eight is flagged',
      /high risk of disease/.test(s.body) && /sooner rather than later/.test(s.body), '');
    ok('and it is kept apart from the difficulty question',
      /bears on whether the tooth should be removed, not on how difficult/.test(s.body), '');
    await run(page, base, { ...easyLower });
    s = await readSummary(page);
    ok('a vertical one is not', !/high risk of disease/.test(s.body), '');

    section('An assessment saved by an earlier version keeps what it recorded');
    // keepKnownIds drops ids the current build does not offer, so a recorded
    // anticoagulant would have vanished from a restored assessment entirely.
    // Driven to a saved mid-assessment state first, then the saved medical
    // items are replaced with the ids an earlier version would have written.
    await begin(page, base);
    await clickText(page, '48 (lower right)'); await next(page);
    await steps.reason(page); await next(page);
    await ynNth(page, 0, 'Yes'); await next(page);
    await clickText(page, '41 to 50'); await next(page);
    await ynNth(page, 0, 'Yes');
    await clickText(page, 'Type 1 or type 2 diabetes');
    await next(page);
    await page.waitForTimeout(300);

    const rewritten = await page.evaluate(() => {
      const KEY = 'third-molar-assessment-state-v1';
      const raw = localStorage.getItem(KEY);
      if (!raw) return 'no saved state';
      const saved = JSON.parse(raw);
      saved.answers.medicalItems = ['anticoag', 'ie', 'bisphosphonates'];
      localStorage.setItem(KEY, JSON.stringify(saved));
      return 'ok';
    });
    ok('the saved state could be rewritten to an earlier version\'s ids', rewritten === 'ok', rewritten);

    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(600);
    const resumeBtn = page.locator('button:has-text("Resume")').first();
    ok('a reload still offers to resume it', await resumeBtn.count() > 0, '');
    await resumeBtn.click();
    await page.waitForTimeout(500);
    /* The resumed screen is the step the assessment stopped on, which does not
       show findings, so the guarantee is read where it lives: the answers the
       app re-saves after sanitising them on load. keepKnownIds is what would
       have dropped these. */
    const survived = await page.evaluate(() => {
      const raw = localStorage.getItem('third-molar-assessment-state-v1');
      return raw ? JSON.parse(raw).answers.medicalItems : null;
    });
    ok('the retired entries survived the reload rather than being dropped',
      Array.isArray(survived) && ['anticoag', 'ie', 'bisphosphonates'].every((id) => survived.includes(id)),
      JSON.stringify(survived));
    // Resume returns to the step after the medical history, so step back to it.
    await page.locator('button:has-text("Back")').first().click();
    await page.waitForTimeout(300);
    const medicalStep = await page.locator('#root').innerText();
    ok('and the retired entries are not offered as choices',
      /Type 1 or type 2 diabetes/.test(medicalStep) &&
      !/recorded by an earlier version/.test(medicalStep), medicalStep.slice(0, 200));

    /* Each retired entry's advice asks for it to be recorded again. Until 25 December
       2026 doing so left the old one behind, with its request, because an entry no
       longer offered cannot be unticked. */
    await clickText(page, 'Warfarin or another');
    await clickText(page, 'High risk of infective endocarditis');
    const partly = await page.evaluate(() => JSON.parse(localStorage.getItem('third-molar-assessment-state-v1')).answers.medicalItems);
    await clickText(page, 'Bisphosphonates for less than five years');
    await page.waitForTimeout(200);
    const again = await page.evaluate(() => JSON.parse(localStorage.getItem('third-molar-assessment-state-v1')).answers.medicalItems);
    ok('recording one again clears its old entry and leaves the others',
      !partly.includes('anticoag') && !partly.includes('ie') && partly.includes('bisphosphonates'), JSON.stringify(partly));
    ok('and once all are recorded again, only the new entries are left',
      JSON.stringify([...again].sort()) === JSON.stringify(['bisphosphonatesUnder5', 'ieHigh', 'warfarin']), JSON.stringify(again));

    /* An upper assessment saved before the second-molar step existed has
       sinusProximity but no secondMolarRelation, so no score can be
       calculated - while roots in the antrum still set a referral floor. The
       panel that renders a floor without a score called every reason for it
       the medical history, so it told the clinician that roots in the antrum
       were a medical-history finding (reproduced 29 November 2026). */
    section('A referral floor without a score is not attributed to the medical history');
    await run(page, base, {
      tooth: '18 (upper right)', root: 'Straight', angulation: 'Vertical',
      depth: 'Level with or above the occlusal surface',
      secondMolar: 'Clear of the second molar',
      sinus: 'projecting into or superimposed on the antrum', buccalPalatal: 'Buccal',
    });
    await page.waitForTimeout(200);
    const stripped = await page.evaluate(() => {
      const K = 'third-molar-assessment-state-v1';
      const saved = JSON.parse(localStorage.getItem(K));
      delete saved.answers.secondMolarRelation;      // as a pre-v1.5.0 record
      localStorage.setItem(K, JSON.stringify(saved));
      return 'ok';
    });
    ok('the saved record could be reduced to a pre-v1.5.0 shape', stripped === 'ok', stripped);
    await page.reload({ waitUntil: 'load' });
    await page.waitForTimeout(600);
    const resumeOld = page.locator('button:has-text("Resume")').first();
    if (await resumeOld.count()) { await resumeOld.click(); await page.waitForTimeout(500); }
    const legacy = await page.locator('#root').innerText();

    ok('no score is calculated, and a minimum provider is still named',
      /SUGGESTED PROVIDER \(MINIMUM\)/.test(legacy) && /Special Interest/.test(legacy),
      legacy.slice(0, 200));
    ok('the antrum is not described as a medical-history finding',
      !/Minimum set by the medical history/.test(legacy), '');
    ok('and the reason is still named, just not miscategorised',
      /Minimum set by the factors recorded/.test(legacy) &&
      /Roots projecting into the antrum/.test(legacy), '');

    section('Runtime');
    ok('no page errors or console errors through five assessments',
      errors.length === 0, errors.slice(0, 4).join(' | '));
  } catch (err) {
    fail++;
    console.log(`\n  HARNESS ERROR  ${err.message}`);
    try { console.log((await page.locator('#root').innerText()).slice(0, 700)); } catch (e) {}
  }

  console.log(`\n==============================================`);
  console.log(`  ${pass} passed, ${fail} failed`);
  console.log(`==============================================`);
  await browser.close();
  server.close();
  process.exit(fail === 0 ? 0 : 1);
})();
