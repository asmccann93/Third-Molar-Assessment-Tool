/*
 * Third molar tool - the text to copy, the referral, and what red means.
 *
 *   npm install playwright --no-save
 *   node tests/third-molar-referral.cjs
 *
 * First added 30 December 2026, with the reasons for extraction, "Copy for the
 * notes", "Write a referral" and amber cautions.
 */
'use strict';
const { chromium } = require('playwright');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const ROOT = path.resolve(__dirname, '..');
const PAGE = process.env.TM_PAGE || '/third-molar/';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.json': 'application/json', '.webmanifest': 'application/manifest+json' };
let pass = 0, fail = 0;
const ok = (l, c, d = '') => { if (c) { pass++; console.log(`  PASS  ${l}`); } else { fail++; console.log(`  FAIL  ${l}${d ? '  — ' + d : ''}`); } };
const section = (t) => console.log(`\n${t}\n${'-'.repeat(t.length)}`);
const steps = require('./third-molar-steps.cjs');
const source = fs.readFileSync(path.join(ROOT, 'third-molar/src/bundle_entry.jsx'), 'utf8');
const CHECKED = (source.match(/const CHECKED = "([^"]+)"/) || [])[1];

const server = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split('?')[0]); let f = path.join(ROOT, u); if (u.endsWith('/')) f = path.join(f, 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); r.end(); return; }
  r.writeHead(200, { 'Content-Type': TYPES[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r);
});
server.listen(0, '127.0.0.1', async () => {
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage(); const errors = [];
  p.on('pageerror', (e) => errors.push(String(e)));
  await steps.install(p);
  const go = () => steps.next(p), tap = (t) => steps.tap(p, t), yn = (n, v) => steps.yesNo(p, n, v);
  const clip = () => p.evaluate(() => navigator.clipboard.readText());
  const box = () => p.inputValue('#tma-referral-text');
  const panel = () => p.locator('.tma-referral');
  const pick = async (name) => { await panel().getByRole('button', { name, exact: true }).click(); await p.waitForTimeout(30); };
  const said = async () => (await panel().locator('[role="status"]').last().innerText()).trim();
  /* Every finding on the summary, as the colour of its edge and its first words. */
  const findings = () => p.evaluate(() => [...document.querySelectorAll('#root p')].filter((e) => /^4px$/.test(getComputedStyle(e.parentElement).borderLeftWidth))
    .map((e) => { const [r, g, b] = getComputedStyle(e.parentElement).borderLeftColor.match(/\d+/g).map(Number); return { colour: r > 140 && g < 60 ? 'red' : r > 140 && g > 80 && b < 60 ? 'amber' : b > 120 && r < 60 ? 'blue' : `${r},${g},${b}`, text: e.textContent.slice(0, 70) }; }));
  const line = (t, name) => (t.match(new RegExp(`^${name}: (.*)$`, 'm')) || [])[1];

  /* One assessment. Every answer is the easy one unless it is given. */
  const run = async (a = {}) => {
    await steps.begin(p, base + PAGE);
    const upper = (a.tooth || '').includes('upper');
    await tap(a.tooth || '48 (lower right)'); await go();
    for (const r of a.reasons || ['Pericoronitis: repeated episodes']) await steps.reason(p, r); await go();
    await yn(0, a.film || 'Yes'); await go();
    await tap(a.age || '26 to 40'); await go();
    await yn(0, a.medical ? 'Yes' : 'No'); for (const m of a.medical || []) await tap(m); await go();
    await yn(0, a.smoker || 'No'); await yn(1, 'No'); await go();
    await yn(0, 'No'); await go();
    for (const c of a.crown || []) await tap(c); await go();
    if (a.film !== 'No') {
      await tap(a.root || 'Straight'); await go();
      await tap(a.angulation || 'Vertical'); await go();
      if (upper) { await tap('Clear of the second molar'); await go(); await tap('Buccal'); await go(); await tap(a.sinus || 'clearly separate'); await go(); await tap(a.depth || 'Level with or above'); await go(); await go(); }
      else { await tap(a.depth || 'Level with or above'); await go(); await tap('adequate space'); await go(); for (const s of a.signs || []) await tap(s); await go(); }
    }
    await p.waitForTimeout(60);
  };

  try {
    section('Red means stop or refer');
    await run();
    let f = await findings();
    ok('an easy tooth in a healthy 30-year-old has nothing red on it', f.length > 1 && !f.some((x) => x.colour === 'red'), JSON.stringify(f));
    ok('being over 25 is a caution, in amber', f.some((x) => x.colour === 'amber' && /^Patient is aged 26 or over/.test(x.text)), JSON.stringify(f));
    ok('and what is only information is blue', f.filter((x) => /^Lingual nerve|^Root morphology/.test(x.text)).every((x) => x.colour === 'blue'), JSON.stringify(f));
    await run({ age: '51+', smoker: 'Yes', medical: ['Haemophilia or von Willebrand disease', 'Type 1 or type 2 diabetes', 'High risk of infective endocarditis'], signs: ['Darkening of the root', 'Diversion of the inferior alveolar canal'] });
    f = await findings();
    ok('haemophilia is a referral, and the only red', f.filter((x) => x.colour === 'red').map((x) => x.text.slice(0, 11)).join() === 'Haemophilia', JSON.stringify(f));
    ok('the cautions are amber: age over 50, endocarditis cover, two nerve signs, diabetes, smoking', ['Patient is aged 51', 'High risk of infective', 'Two of the three', 'Diabetes', 'The patient is a smoker'].every((t) => f.some((x) => x.colour === 'amber' && x.text.startsWith(t))), JSON.stringify(f));
    const rank = { red: 0, amber: 1, blue: 2 };
    ok('red comes first, then amber, then blue', f.every((x, i) => !i || rank[f[i - 1].colour] <= rank[x.colour]), f.map((x) => x.colour).join());
    await run({ tooth: '28 (upper left)', sinus: 'projecting into or superimposed' });
    f = await findings();
    ok('roots in the sinus set a referral, so they are red', f.some((x) => x.colour === 'red' && /project into or overlie the antrum/.test(x.text)), JSON.stringify(f));

    section('Why the tooth is coming out');
    await run({ reasons: ['Caries in the second molar', 'High risk of disease'], angulation: 'Mesio-angular' });
    let body = await p.locator('#root').innerText();
    ok('the summary gives every reason, in words', /Reason for extraction\s*(?:Change)?\s*Caries in the second molar, or removal needed so that it can be restored; high risk of disease \(partially erupted, and angled mesially or horizontally by 30 to 90 degrees\)/.test(body), (body.match(/Reason for extraction[\s\S]{0,220}/) || [''])[0]);
    ok('and a reason already given is not suggested back', !/high risk of disease.? category/i.test(body));
    await p.evaluate(() => { const k = 'third-molar-assessment-state-v1', s = JSON.parse(localStorage.getItem(k)); delete s.answers.reasons; localStorage.setItem(k, JSON.stringify(s)); });
    await p.reload({ waitUntil: 'load' }); await p.clock.fastForward(600); await tap('Resume'); await p.waitForTimeout(80);
    body = await p.locator('#root').innerText();
    ok('one saved before the question existed says that the reason was not recorded', /Yes \(the reason was not recorded\)/.test(body), (body.match(/Reason for extraction[\s\S]{0,120}/) || [''])[0]);

    section('Copy for the notes');
    await run({ medical: ['Warfarin or another vitamin K antagonist'] });
    await p.locator('input[type="text"]').first().fill('A McCann');
    await tap('Copy for the notes');
    let t = await clip();
    ok('the tooth, the reason, the score and the provider', /^Third molar assessment, \d+ \w+ 20\d\d\nAssessed by: A McCann\n/.test(t) && /- Tooth assessed: 48 \(lower right\)/.test(t) && /- Reason for extraction: Repeated episodes of pericoronitis/.test(t) &&
      /Surgical difficulty: 3 out of 10, minimal difficulty/.test(t) && /Suggested provider: Suitable for removal by a general dental practitioner\./.test(t), t.slice(0, 400));
    ok('what to act on, without the background notes', /Points to act on:\n- Warfarin or another vitamin K antagonist/.test(t) && !/Lingual nerve risk/.test(t));
    ok('and when the guidance was checked, with no version number', t.endsWith(`Guidance last checked ${CHECKED}.`) && !/\bv?\d+\.\d+\.\d+\b/.test(t), t.slice(-120));
    ok('the page says it is copied', /Copied\. Paste it into the notes\./.test(await p.locator('#root').innerText()));

    section('Write a referral');
    await run({ medical: ['Type 1 or type 2 diabetes'], angulation: 'Mesio-angular', depth: 'Below the occlusal plane', signs: ['Darkening of the root'] });
    ok('it is not in the way until asked for', !(await panel().count()));
    await tap('Write a referral');
    t = await box();
    ok('it fills in what the tool holds', line(t, 'Reason') === 'repeated episodes of pericoronitis' && line(t, 'Angulation') === 'mesio-angular' && line(t, 'Crown') === 'nothing of note' &&
      line(t, 'Inferior alveolar nerve') === 'darkening of the root' && line(t, 'Expected surgical difficulty') === '5 out of 10, moderate' && line(t, 'Medical history') === 'Type 1 or type 2 diabetes' && line(t, 'Age group') === '26 to 40' && line(t, 'Mouth opening') === 'not restricted', t);
    ok('and leaves a gap in brackets for each thing it does not: history, medication, allergies, second molar, opposing tooth, film, request',
      ['History', 'Medication', 'Allergies', 'Second molar', 'Opposing third molar', 'Eruption', 'Support needed', 'Treatment requested', 'Referred by'].every((n) => /\[.+\]/.test(line(t, n) || '')) && /taken \[date\]/.test(line(t, 'Radiograph')), t);
    const gaps = async () => ((await box()).match(/\[[^\]\n]+\]/g) || []).length;
    const before = await gaps();
    ok('saying how many are left', (await said()) === `${before} parts in [square brackets] still to fill in`, await said());
    await pick('Partial'); await pick('Sound'); await pick('Absent'); await pick('OPT'); await pick('Sedation');
    t = await box();
    ok('one tap fills a line', line(t, 'Eruption') === 'partially erupted' && line(t, 'Second molar') === 'sound, deepest probing depth [mm]' && line(t, 'Opposing third molar') === 'absent' && line(t, 'Radiograph') === 'OPT, taken [date], attached' && line(t, 'Treatment requested') === 'removal with sedation', t);
    await pick('Full'); ok('a second tap changes it, and leaves one line', (t = await box(), line(t, 'Eruption') === 'fully erupted' && t.match(/^Eruption:/gm).length === 1), t);
    await pick('Urgent'); ok('urgent asks why', line(await box(), 'Urgency') === 'urgent, because [the reason]');
    await p.fill('#tma-referral-text', (await box()).replace(/^History: .*$/m, 'History: three episodes in a year, metronidazole twice'));
    await pick('Routine');
    ok('a tap leaves what was typed alone', line(await box(), 'History') === 'three episodes in a year, metronidazole twice' && line(await box(), 'Urgency') === 'routine');
    await panel().getByRole('button', { name: 'Copy the referral' }).click(); await p.waitForTimeout(80);
    ok('it copies the text as it stands, and warns of the gaps', (await clip()) === (await box()) && new RegExp(`^Copied, with ${await gaps()} parts in \\[square brackets\\] still to fill in\\.$`).test(await said()), await said());
    await tap('Close the referral'); ok('it can be put away', !(await panel().count()));
    await tap('Write a referral'); ok('and comes back as it was', line(await box(), 'History') === 'three episodes in a year, metronidazole twice');

    section('An answer changed after the referral was written');
    await p.getByRole('button', { name: 'Change: Age group', exact: true }).click(); await p.clock.fastForward(600); await tap('51+'); await p.clock.fastForward(600); await p.waitForTimeout(80);
    ok('text that has been edited is kept, and the page says to check it', line(await box(), 'History') === 'three episodes in a year, metronidazole twice' && line(await box(), 'Age group') === '26 to 40' && /An answer has changed since you edited this text/.test(await panel().innerText()));
    await panel().getByRole('button', { name: 'write it again' }).click(); await p.waitForTimeout(60);
    t = await box();
    ok('or it can be written again, with the taps kept', line(t, 'Age group') === '51+' && /^\[/.test(line(t, 'History')) && line(t, 'Eruption') === 'fully erupted' && !/An answer has changed/.test(await panel().innerText()), t);
    await p.getByRole('button', { name: 'Change: Age group', exact: true }).click(); await p.clock.fastForward(600); await tap('18 to 25'); await p.clock.fastForward(600); await p.waitForTimeout(80);
    ok('text nobody has edited simply follows the answers', line(await box(), 'Age group') === '18 to 25' && line(await box(), 'Eruption') === 'fully erupted');

    section('Other cases');
    await run({ tooth: '18 (upper right)', reasons: ['Another clear reason'], crown: ['Carious or unrestorable crown'] });
    await tap('Write a referral'); t = await box();
    ok('an upper tooth: the sinus, the second molar and the tuberosity, and nothing about the nerve', /clearly separate/.test(line(t, 'Maxillary sinus')) && /clear of the second molar/.test(line(t, 'Relationship to the second molar')) && line(t, 'Tuberosity') === 'no risk factors for fracture recorded' && !/alveolar nerve|^Space/m.test(t), t);
    ok('another reason is left for the dentist to give', line(t, 'Reason') === '[the reason]' && line(t, 'Crown') === 'carious or unrestorable crown', t);
    await run({ medical: ['High risk of infective endocarditis'] });
    await tap('Write a referral'); t = await box();
    ok('an endocarditis risk asks which heart condition, and does not list them all', line(t, 'Medical history') === 'High risk of infective endocarditis [which heart condition]', line(t, 'Medical history'));
    await run({ film: 'No' });
    await tap('Write a referral'); t = await box();
    ok('no radiograph: it says so and asks why, with no score and no film to choose', line(t, 'Radiograph') === 'none taken, because [the reason]' && !/Angulation|difficulty/.test(t) && !(await panel().getByRole('button', { name: 'OPT', exact: true }).count()), t);
    await p.emulateMedia({ media: 'print' });
    ok('the referral is not printed with the summary', !(await panel().isVisible()));
    await p.emulateMedia({ media: 'screen' });
    await p.getByRole('button', { name: 'Assess 38 (lower left) for the same patient' }).click(); await p.clock.fastForward(600); await p.waitForTimeout(60);
    await steps.reason(p, 'Fractured third molar'); await go(); await yn(0, 'No'); await go(); await go(); await p.waitForTimeout(60);
    ok('another tooth starts a referral of its own', !(await panel().count()) && (await tap('Write a referral'), /^Referral: 38 \(lower left\) third molar/.test(await box()) && line(await box(), 'Reason') === 'a fractured third molar'), await box().catch(() => ''));
    const wide = await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    ok('nothing runs off the side of a phone', wide <= 1, String(wide));
    ok('no page errors', !errors.length, errors.join(' | '));
  } catch (e) {
    fail++; console.log(`  FAIL  stopped: ${String(e.stack).split('\n').slice(0, 3).join(' | ')}`);
  }
  console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
  await browser.close(); server.close(); process.exit(fail ? 1 : 0);
});
