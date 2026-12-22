// tests/audit.mjs — the complication audit, in jsdom.
//
//   npm install jsdom@30.1.3 --no-save && node tests/audit.mjs
//
// What this pins:
// - a case is saved only when complete, and stores no field beyond the ones
//   the tool writes (an imported "name" is dropped);
// - rates count reviewed appointments only; a nerve change counts towards
//   "any" at once and towards "6 months or more" only once its outcome is
//   known; arch-specific complications only count teeth in that arch;
//   sedation events are per appointment, not per tooth;
// - the Wilson interval matches published values, and a rate is called above
//   or below the quoted figure only when the whole interval is;
// - backup, restore and CSV round-trip without losing or inventing data.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, '..', 'audit', 'index.html'), 'utf8');
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol = 0.0005) => Math.abs(a - b) < tol;

function boot(seed) {
  const errors = [];
  const dom = new JSDOM(html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/audit/',
    beforeParse(win) {
      win.scrollTo = () => {}; win.print = () => {};
      if (seed) win.localStorage.setItem('osa.audit.v1', JSON.stringify(seed));
      win.addEventListener('error', (e) => errors.push(e.message));
    }
  });
  const win = dom.window, doc = win.document;
  const $ = (s) => doc.querySelector(s);
  const btn = (act, i, c, v) => {
    const s = `[data-act="${act}"]` + (i != null ? `[data-i="${i}"]` : '') + (c != null ? `[data-c="${c}"]` : '') + (v != null ? `[data-v="${v}"]` : '');
    const el = $(s); if (!el) throw new Error('no button ' + s); el.click();
  };
  const go = async (hash) => { win.location.hash = hash; await tick(25); };
  return { win, doc, $, btn, go, errors, A: win.__audit, text: () => $('#view').textContent.replace(/\s+/g, ' ') };
}

// a reviewed lower third molar, for building data sets
let n = 0;
const ltm = (over = {}) => ({ id: 'i' + (++n), proc: 'ltm', tooth: '48', ianRisk: 'standard', lingRisk: 'standard', smoker: false, comps: {}, ...over });
const visit = (items, over = {}) => ({ id: 'v' + (++n), date: '2026-06-01', sedation: false, sedEvents: {}, items, reviewed: '2026-06-10', updated: 1, ...over });

section('Recording an appointment');
{
  const t = boot();
  ok('starts empty', /No appointments recorded yet/.test(t.text()));
  await t.go('#new');
  t.$('#save').click(); await tick();
  ok('an empty form is refused with reasons', /Say whether the appointment was under IV sedation/.test(t.text()) && /Choose the procedure/.test(t.text()));
  t.btn('sedation', null, null, 'no');
  t.btn('proc', 0, null, 'ltm');
  t.btn('quick', 0, null, '48');
  t.$('#save').click(); await tick();
  ok('a lower third molar needs both nerve risks', /Record the lip and chin nerve risk/.test(t.text()) && /Record the tongue nerve risk/.test(t.text()));
  t.btn('ian', 0, null, 'increased'); t.btn('ling', 0, null, 'standard');
  t.btn('comp', 0, 'ian');
  t.$('#save').click(); await tick();
  ok('a nerve change needs its outcome', /Record the outcome of the lip and chin altered sensation/.test(t.text()));
  t.btn('nerve', 0, 'ian', 'ongoing');
  t.btn('reviewed', null, null, 'yes');
  t.$("#save").click(); await tick(30);
  const saved = t.A.visits();
  ok('then it saves', saved.length === 1 && saved[0].items[0].tooth === '48' && saved[0].items[0].comps.ian === 'ongoing', JSON.stringify(saved));
  ok('and the list shows the nerve outcome as due', /Nerve outcome due/.test(t.text()));
  const stored = JSON.parse(t.win.localStorage.getItem('osa.audit.v1'));
  ok('storage holds exactly what was entered', stored.length === 1 && stored[0].items[0].ianRisk === 'increased');
  const keys = Object.keys(stored[0]).sort().join(',');
  ok('and no fields beyond the tool\'s own', keys === 'date,id,items,reviewed,sedEvents,sedation,updated', keys);
  ok('only osa.audit keys are written', Object.keys(t.win.localStorage).every((k) => k.startsWith('osa.audit.')));
}
{
  const t = boot();
  await t.go('#new');
  t.btn('sedation', null, null, 'no');
  t.btn('proc', 0, null, 'upper');
  const tooth = t.$('#tooth-0'); tooth.value = '46'; tooth.dispatchEvent(new t.win.Event('input', { bubbles: true })); await tick();
  ok('an upper extraction refuses a lower tooth', /recorded on an upper tooth/.test(t.text()));
  const t2 = t.$('#tooth-0'); t2.value = '26'; t2.dispatchEvent(new t.win.Event('input', { bubbles: true })); await tick();
  ok('and offers sinus complications for an upper tooth', !!t.$('[data-act="comp"][data-i="0"][data-c="oac"]'));
  t.btn('proc', 0, null, 'simple');
  const t3 = t.$('#tooth-0'); t3.value = '36'; t3.dispatchEvent(new t.win.Event('input', { bubbles: true })); await tick();
  ok('a lower simple extraction does not offer a sinus opening', !t.$('[data-act="comp"][data-i="0"][data-c="oac"]'));
  t.$('#f-date').value = '2999-01-01'; t.$('#f-date').dispatchEvent(new t.win.Event('input', { bubbles: true }));
  t.$('#save').click(); await tick();
  ok('a future date is refused', /cannot be in the future/.test(t.text()));
}

section('Statistics');
{
  const { A } = boot();
  const w0 = A.wilson(0, 10), w5 = A.wilson(5, 10), w4 = A.wilson(4, 40);
  ok('Wilson 0 of 10: 0% to 27.8%', near(w0.lo, 0) && near(w0.hi, 0.2775, 0.001), JSON.stringify(w0));
  ok('Wilson 5 of 10: 23.7% to 76.3%', near(w5.lo, 0.2366, 0.001) && near(w5.hi, 0.7634, 0.001), JSON.stringify(w5));
  ok('Wilson 4 of 40: 4.0% to 23.1%', near(w4.lo, 0.0396, 0.001) && near(w4.hi, 0.2306, 0.001), JSON.stringify(w4));
  ok('0 of 100 against "up to 1 in 3": below', A.verdict(0, 100, 3).cls === 'below');
  ok('10 of 20 against "up to 1 in 20": above', A.verdict(10, 20, 20).cls === 'above');
  ok('1 of 10 against "up to 1 in 20": higher so far, unsure', A.verdict(1, 10, 20).cls === 'unsure' && /Higher so far/.test(A.verdict(1, 10, 20).text));
  ok('0 of 5 against "up to 1 in 3": too few to show lower', A.verdict(0, 5, 3).cls === 'unsure' && /Too few/.test(A.verdict(0, 5, 3).text));
  ok('no quoted figure, no verdict', A.verdict(3, 10, null) === null);
  ok('the consent form figures are the defaults', A.benchFor('ltm:dry_socket') === 3 && A.benchFor('ltm:ian:increased:persistent') === 25 &&
    A.benchFor('coronectomy:ian:persistent') === 500 && A.benchFor('upper:oac') === 20);
}

section('Rates');
{
  const data = [
    visit([ltm({ comps: { dry_socket: true } }), ltm({ tooth: '38' })]),
    visit([ltm({ comps: { ian: 'ongoing' } })]),
    visit([ltm({ comps: { ian: 'persistent' } })]),
    visit([ltm({ comps: { ian: 'resolved' } })]),
    visit([ltm({ ianRisk: 'increased', comps: { ian: 'resolved' } })]),
    visit([ltm({ comps: { dry_socket: true } })], { reviewed: null }),            // not reviewed
    visit([{ id: 'u1', proc: 'simple', tooth: '16', smoker: true, comps: { oac: true, dry_socket: true } },
           { id: 'u2', proc: 'simple', tooth: '46', smoker: false, comps: {} }], { sedation: true, sedEvents: { desat: true } })
  ];
  const { A } = boot(data);
  const R = A.computeRates(A.visits(), 'all');
  const L = R.procs.find((p) => p.id === 'ltm');
  const row = (p, key) => p.rows.find((r) => r.key === key);
  ok('unreviewed appointments are counted as pending, not in the rates', R.pending === 1 && L.n === 6, `pending ${R.pending}, n ${L.n}`);
  const ds = row(L, 'ltm:dry_socket');
  ok('dry socket: 1 of 6 reviewed', ds.x === 1 && ds.n === 6, JSON.stringify(ds));
  const anyStd = row(L, 'ltm:ian:standard:any');
  ok('lip and chin, standard risk, any: 3 of 5', anyStd.x === 3 && anyStd.n === 5, JSON.stringify(anyStd));
  const permStd = row(L, 'ltm:ian:standard:persistent');
  ok('6 months or more: the ongoing case leaves the denominator (1 of 4)', permStd.x === 1 && permStd.n === 4 && /1 still under 6 months/.test(permStd.sub), JSON.stringify(permStd));
  const anyInc = row(L, 'ltm:ian:increased:any');
  ok('increased-risk teeth are rated separately (1 of 1)', anyInc.x === 1 && anyInc.n === 1);
  const S = R.procs.find((p) => p.id === 'simple');
  const oac = row(S, 'simple:oac');
  ok('a sinus opening counts upper teeth only (1 of 1, not 1 of 2)', oac.x === 1 && oac.n === 1, JSON.stringify(oac));
  ok('dry socket is split by smoking when both groups exist', !!row(S, 'simple:dry_socket:smokers') && !!row(S, 'simple:dry_socket:non'));
  ok('but not when only one group exists', !row(L, 'ltm:dry_socket:smokers'));
  ok('sedation events are per appointment: 1 of 1, not per tooth', R.sedation.n === 1 && R.sedation.rows.find((r) => r.key === 'sedation:desat').x === 1);
  const y = A.computeRates(A.visits(), '2025');
  ok('a year with no appointments has no rates', y.procs.length === 0 && y.total === 0);
}
{
  const t = boot([visit([ltm({ comps: { dry_socket: true } })])]);
  await t.go('#rates');
  ok('the rates view shows the comparison', /Dry socket/.test(t.text()) && /you quote up to 1 in 3/.test(t.text()) && /fewer than 30/.test(t.text()));
}

section('Backup, restore and CSV');
{
  const t = boot([visit([ltm()], { id: 'keep', updated: 5 }), visit([ltm()], { id: 'old', updated: 1 })]);
  const backup = JSON.parse(t.A.backupJSON());
  ok('a backup carries every appointment', backup.app === 'oral-surgery-assess-audit' && backup.visits.length === 2);
  const incoming = {
    app: 'oral-surgery-assess-audit', format: 1,
    visits: [
      { ...visit([ltm()]), id: 'keep', updated: 2 },                                   // older copy: ignored
      { ...visit([ltm({ comps: { dry_socket: true } })]), id: 'old', updated: 9 },     // newer copy: replaces
      { ...visit([ltm()]), id: 'new', name: 'Jane Smith', chi: '0101011234' },        // new, with smuggled fields
      { id: 'bad', date: 'yesterday', items: [] }                                       // unreadable
    ]
  };
  const r = t.A.importText(JSON.stringify(incoming));
  ok('restore adds, updates and keeps as it should', r.added === 1 && r.updated === 1 && r.kept === 1 && r.skipped === 1, JSON.stringify(r));
  const all = t.A.visits();
  ok('the newer copy won', all.find((v) => v.id === 'old').items[0].comps.dry_socket === true);
  const raw = t.win.localStorage.getItem('osa.audit.v1');
  ok('smuggled identifiers are not stored', !/Jane|0101011234|chi|name/.test(raw));
  ok('a file from elsewhere is refused', !!t.A.importText('{"hello":1}').error && !!t.A.importText('not json').error);
  const csv = t.A.toCSV();
  const lines = csv.trim().split('\n');
  ok('the CSV has one row per tooth', lines.length === 1 + all.reduce((s, v) => s + v.items.length, 0), lines.length);
  ok('with a fixed header and no identifiers', lines[0].startsWith('appointment,date,iv_sedation') && !/Jane|Smith|0101011234/.test(csv));
}

section('Page');
{
  const t = boot();
  ok('no script errors', t.errors.length === 0, t.errors.join(' | '));
  const app = html.slice(html.indexOf('var APP_VERSION'), html.indexOf('<footer class="osft">'));
  ok('the audit script sends nothing anywhere', app.length > 1000 && !/fetch\(|XMLHttpRequest|sendBeacon|WebSocket/.test(app));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
