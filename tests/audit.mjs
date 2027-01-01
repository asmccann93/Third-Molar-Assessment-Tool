// tests/audit.mjs — the complication audit, in jsdom.
//
//   npm install jsdom@30.1.3 --no-save && node tests/audit.mjs
//
// What this pins:
// - a case is saved only when complete, and stores no field beyond the ones
//   the tool writes (an imported "name" is dropped);
// - every appointment counts (there is no review step); a nerve change counts towards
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
const AWS = 'https://testtesttesttest.lambda-url.eu-west-2.on.aws';
const asIs = readFileSync(join(here, '..', 'audit', 'index.html'), 'utf8');
// The address on AWS is filled in when it is known (aws/connect.mjs); a made-up one here.
const html = asIs.replace(/var SERVER = '[^']*';/, `var SERVER = '${AWS}';`);
let pass = 0, fail = 0;
const ok = (label, cond, detail = '') => { cond ? pass++ : fail++; console.log(`  ${cond ? 'PASS' : 'FAIL'}  ${label}${!cond && detail ? '  — ' + detail : ''}`); };
const section = (t) => console.log(`\n${t}`);
const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const near = (a, b, tol = 0.0005) => Math.abs(a - b) < tol;

function boot(seed, server, opts = {}) {
  const errors = [];
  const dom = new JSDOM(opts.html || html, {
    runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://oralsurgeryassess.com/audit/',
    beforeParse(win) {
      win.scrollTo = () => {}; win.print = () => {};
      if (seed) win.localStorage.setItem('osa.audit.v1', JSON.stringify(seed));
      if (opts.storage) for (const [k, v] of Object.entries(opts.storage)) win.localStorage.setItem(k, v);
      if (opts.offline) Object.defineProperty(win.navigator, 'onLine', { get: () => !!opts.online?.(), configurable: true });
      if (server) win.fetch = server.fetch;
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
  ok('a lower third molar needs both nerve risks', /Record the inferior alveolar nerve risk/.test(t.text()) && /Record the lingual nerve risk/.test(t.text()));
  t.btn('ian', 0, null, 'increased'); t.btn('ling', 0, null, 'standard');
  t.btn('comp', 0, 'ian');
  t.$('#save').click(); await tick();
  ok('a nerve change needs its outcome', /Record the outcome of the inferior alveolar nerve altered sensation/.test(t.text()));
  t.btn('nerve', 0, 'ian', 'ongoing');
  t.$("#save").click(); await tick(30);
  const saved = t.A.visits();
  ok('then it saves', saved.length === 1 && saved[0].items[0].tooth === '48' && saved[0].items[0].comps.ian === 'ongoing', JSON.stringify(saved));
  ok('and the list shows the nerve outcome as due', /Nerve outcome due/.test(t.text()));
  const stored = JSON.parse(t.win.localStorage.getItem('osa.audit.v1'));
  ok('storage holds exactly what was entered', stored.length === 1 && stored[0].items[0].ianRisk === 'increased');
  const keys = Object.keys(stored[0]).sort().join(',');
  ok('and no fields beyond the tool\'s own', keys === 'date,id,items,reviewed,sedEvents,sedation,updated', keys);
  ok('only osa.audit keys are written', Object.keys(t.win.localStorage).every((k) => k.startsWith('osa.audit.')));
  ok('there is no review step: nothing waits on one', !/review/i.test(t.text()), t.text().match(/.{30}review.{30}/i));
  await t.go('#edit/' + saved[0].id);
  ok('the form has no review section', !/review/i.test(t.text()) && !t.$('#f-reviewed'));
  ok('the nerves are named properly', /Inferior alveolar nerve risk/.test(t.text()) && /Lingual nerve risk/.test(t.text()) &&
    /Lingual nerve altered sensation/.test(t.text()) && !/tongue|lip and chin/i.test(t.text()));
}
{
  const t = boot([visit([ltm({ comps: { dry_socket: true } })], { reviewed: null }), visit([ltm()], { reviewed: null })]);
  await t.go('#cases');
  ok('the list offers the appointments with a complication', /With a complication \(1\)/.test(t.text()));
  t.$('[data-filter="comp"]').click(); await tick();
  ok('and filters to them', t.win.document.querySelectorAll('.case-row').length === 1 && /Complication/.test(t.$('.case-row').textContent));
  await t.go('#rates');
  ok('both count in the rates', /2 teeth or sites/.test(t.text()) && !/awaiting review/i.test(t.text()));
  ok('which say a complication counts once it is added, including later reports', /reports later/.test(t.text()));
  const head = t.A.toCSV().split('\n')[0];
  ok('the spreadsheet names the nerves and has no review column', /ian_risk/.test(head) && /lingual_nerve_risk/.test(head) && !/review|tongue|lip/.test(head), head);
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
    visit([ltm({ comps: { dry_socket: true } })], { reviewed: null }),            // never reviewed: still counts
    visit([{ id: 'u1', proc: 'simple', tooth: '16', smoker: true, comps: { oac: true, dry_socket: true } },
           { id: 'u2', proc: 'simple', tooth: '46', smoker: false, comps: {} }], { sedation: true, sedEvents: { desat: true } })
  ];
  const { A } = boot(data);
  const R = A.computeRates(A.visits(), 'all');
  const L = R.procs.find((p) => p.id === 'ltm');
  const row = (p, key) => p.rows.find((r) => r.key === key);
  ok('an appointment counts whether or not the patient was seen again', R.pending === undefined && L.n === 7, `n ${L.n}`);
  const ds = row(L, 'ltm:dry_socket');
  ok('dry socket: 2 of 7', ds.x === 2 && ds.n === 7, JSON.stringify(ds));
  const anyStd = row(L, 'ltm:ian:standard:any');
  ok('inferior alveolar nerve, standard risk, any: 3 of 6', anyStd.x === 3 && anyStd.n === 6, JSON.stringify(anyStd));
  const permStd = row(L, 'ltm:ian:standard:persistent');
  ok('6 months or more: the ongoing case leaves the denominator (1 of 5)', permStd.x === 1 && permStd.n === 5 && /1 still under 6 months/.test(permStd.sub), JSON.stringify(permStd));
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

/* This site and the server on AWS, as far as the page can tell. `store` is what AWS has,
   and it keeps the later copy of each entry, as the real one does. `old` is what was
   saved through this site before. `log` is every request, in order. */
function fakeAccount({ configured = true, status = 200, signedIn = true, old = null, oldStatus = 200, perRead = 1000 } = {}) {
  const store = new Map();
  const log = [];
  const me = { store, log, configured, status, signedIn, old, oldStatus, refuse: 0, onSave: null, thenStatus: null };
  const res = (code, body) => ({ ok: code >= 200 && code < 300, status: code, json: async () => body });
  let passes = 0;
  me.fetch = async (url, o = {}) => {
    const method = (o.method || 'GET').toUpperCase(), h = o.headers || {};
    log.push({ method, url, body: o.body, pass: h.authorization, credentials: o.credentials });
    if (url === '/api/pass') return me.signedIn && method === 'POST' ? res(200, { pass: 'p1.made-up-' + (++passes), seconds: 600 }) : res(401, { error: 'unauthenticated' });
    if (url === '/api/audit') {
      if (method !== 'GET') return res(405, {});
      if (!me.signedIn) return res(401, {});
      if (me.oldStatus !== 200) return res(me.oldStatus, {});
      return res(200, me.old ? { configured: true, visits: me.old } : { configured: false });
    }
    if (!url.startsWith(AWS + '/audit')) return res(404, {});
    if (!/^Bearer p1\.made-up-\d+$/.test(h.authorization || '')) return res(401, { error: 'pass_refused' });
    if (me.refuse > 0) { me.refuse--; return res(401, { error: 'pass_refused' }); }
    if (me.status !== 200) return res(me.status, { error: 'x' });
    if (!me.configured) return res(200, { configured: false });
    if (method === 'GET') {
      const after = new URL(url).searchParams.get('after') || '';
      const rest = [...store.values()].filter((v) => v.id > after).sort((a, b) => (a.id < b.id ? -1 : 1));
      return res(200, { configured: true, visits: rest.slice(0, perRead), next: rest.length > perRead ? rest[perRead - 1].id : null });
    }
    const body = JSON.parse(o.body);
    if (me.onSave) { const f = me.onSave; me.onSave = null; await f(); }
    let written = 0;
    for (const v of body.visits) { const have = store.get(v.id); if (!have || have.updated < v.updated) { store.set(v.id, v); written++; } }
    if (me.thenStatus) { me.status = me.thenStatus; me.thenStatus = null; }
    return res(200, { configured: true, written });
  };
  return me;
}
const longId = (n) => 'audit' + String(n).padStart(6, '0');
const T0 = 1766400000000;  // 22 Dec 2025
const sv = (id, over = {}) => ({ id, date: '2026-11-02', sedation: false, sedEvents: {}, reviewed: '2026-11-12', updated: T0,
  items: [{ id: id + 'i', proc: 'ltm', tooth: '48', ianRisk: 'standard', lingRisk: 'standard', smoker: false, comps: {} }], ...over });
const MOVED = { storage: { 'osa.audit.moved.v1': JSON.stringify({ at: T0, count: 0 }) } };   // a device that has already been through it
const settle = (t) => (async () => { for (let i = 0; i < 80 && ['idle', 'checking'].includes(t.A.sync().state); i++) await tick(5); await tick(10); })();

section('Saving to the account');
{
  const acct = fakeAccount({ configured: false });
  const t = boot([sv(longId(1))], acct, MOVED);
  await settle(t);
  ok('no table on AWS yet: says it is saving on this device only', t.A.sync().state === 'unconfigured' &&
    /Saving to your account has not been set up yet/.test(t.text()), t.A.sync().state);
}
{
  const acct = fakeAccount();
  acct.store.set(longId(2), sv(longId(2), { date: '2026-10-05' }));
  const t = boot([sv(longId(1))], acct, MOVED);
  await settle(t);
  ok('a case only on this device goes up to the account', acct.store.has(longId(1)) && Object.keys(t.A.pending()).length === 0, JSON.stringify([...acct.store.keys()]));
  ok('a case only in the account comes down to this device', t.A.visits().some((v) => v.id === longId(2)));
  ok('and the page says it is saved to the account', t.A.sync().state === 'ok' && /Saved to your account/.test(t.text()));
  ok('without also warning that the cases exist only in this browser', !/exist only in this browser/.test(t.text()) && !t.$('#backup-nag'));
  ok('and the intro does not say "this device only"', !/device only/.test(t.$('.intro').textContent));
  const aws = acct.log.filter((r) => r.url.startsWith(AWS)), here = acct.log.filter((r) => !r.url.startsWith(AWS));
  ok('AWS is shown the pass, and not the sign-in cookie', aws.length === 2 && aws.every((r) => /^Bearer p1\./.test(r.pass) && r.credentials === 'omit'), JSON.stringify(aws));
  ok('this site is asked for a pass and nothing else, and is told nothing', here.length === 1 && here[0].method === 'POST' && here[0].url === '/api/pass' && here[0].body === undefined, JSON.stringify(here));
}
{
  // newer wins, both ways
  const acct = fakeAccount();
  acct.store.set(longId(3), sv(longId(3), { updated: T0 + 5000, reviewed: '2026-11-20' }));
  acct.store.set(longId(4), sv(longId(4), { updated: T0 }));
  const t = boot([sv(longId(3), { updated: T0 }), sv(longId(4), { updated: T0 + 9000, reviewed: '2026-12-01' })], acct, MOVED);
  await settle(t);
  ok('a newer copy in the account replaces this device\'s', t.A.visits().find((v) => v.id === longId(3)).reviewed === '2026-11-20');
  ok('a newer copy here replaces the account\'s', acct.store.get(longId(4)).reviewed === '2026-12-01');
}
{
  // a deletion travels, and is not undone by the other device
  const acct = fakeAccount();
  const a = boot([sv(longId(5)), sv(longId(6))], acct, MOVED);
  await settle(a);
  await a.go('#edit/' + longId(5));
  a.$('#delete').click(); a.$('#delete').click(); await tick(40);
  ok('deleting here sends a tombstone to the account', acct.store.get(longId(5))?.deleted === true, JSON.stringify(acct.store.get(longId(5))));
  const b = boot([sv(longId(5)), sv(longId(6))], acct, MOVED);   // another device still holding it
  await settle(b);
  ok('another device drops it instead of putting it back', !b.A.visits().some((v) => v.id === longId(5)) && b.A.visits().some((v) => v.id === longId(6)));
  ok('and does not resend it', acct.store.get(longId(5)).deleted === true);
}
{
  const acct = fakeAccount({ signedIn: false });
  const t = boot([sv(longId(7))], acct, MOVED);
  await settle(t);
  ok('signed out: asks to sign in again, keeps the case here', t.A.sync().state === 'signedout' && t.A.visits().length === 1);
  ok('and AWS is not asked', !acct.log.some((r) => r.url.startsWith(AWS)));
}
{
  let online = false;
  const acct = fakeAccount();
  const t = boot([sv(longId(8))], acct, { ...MOVED, offline: true, online: () => online });
  await tick(30);
  ok('offline: saved here and waiting', t.A.sync().state === 'offline' && !acct.store.size, t.A.sync().state);
  online = true; t.win.dispatchEvent(new t.win.Event('online')); await settle(t); await tick(20);
  ok('back online: it catches up by itself', acct.store.has(longId(8)) && t.A.sync().state === 'ok', t.A.sync().state);
}
{
  // a case saved in the form goes up straight away
  const acct = fakeAccount();
  const t = boot(null, acct, MOVED);
  await settle(t);
  await t.go('#new');
  t.btn('sedation', null, null, 'no'); t.btn('proc', 0, null, 'simple');
  const tooth = t.$('#tooth-0'); tooth.value = '24'; tooth.dispatchEvent(new t.win.Event('input', { bubbles: true })); await tick();
  t.$('#save').click(); await tick(50);
  const id = t.A.visits()[0].id;
  ok('a new case reaches the account when it is saved', acct.store.has(id) && acct.store.get(id).items[0].tooth === '24');
  ok('its id is one the server accepts', /^[A-Za-z0-9_-]{4,40}$/.test(id) && /^[A-Za-z0-9_-]{4,40}$/.test(t.A.visits()[0].items[0].id));
}
{
  // more than AWS gives out at once
  const acct = fakeAccount({ perRead: 40 });
  for (let i = 0; i < 95; i++) acct.store.set(longId(i), sv(longId(i)));
  const t = boot(null, acct, MOVED);
  await settle(t);
  ok('a long list is read to the end', t.A.visits().length === 95 && acct.log.filter((r) => r.method === 'GET' && r.url.startsWith(AWS)).length === 3, String(t.A.visits().length));
}
{
  // a pass that AWS will not have
  const acct = fakeAccount(); acct.refuse = 1;
  let t = boot([sv(longId(1))], acct, MOVED);
  await settle(t);
  ok('a pass that is refused: a new one is fetched, once', t.A.sync().state === 'ok' && acct.store.has(longId(1)) && acct.log.filter((r) => r.url === '/api/pass').length === 2);
  const again = fakeAccount(); again.refuse = 99;
  t = boot([sv(longId(1))], again, MOVED);
  await settle(t);
  ok('refused again: not taken for a sign-in that has ended, and tried again later', t.A.sync().state === 'error' && again.log.filter((r) => r.url.startsWith(AWS)).length === 2, t.A.sync().state);
}
{
  // changed again while the first change was on its way
  const acct = fakeAccount();
  const t = boot([sv(longId(1))], acct, MOVED);
  await settle(t);
  const edit = async (date) => { await t.go('#edit/' + longId(1)); const d = t.$('#f-date'); d.value = date; d.dispatchEvent(new t.win.Event('input', { bubbles: true })); await tick(3); t.$('#save').click(); };
  acct.onSave = async () => { await edit('2026-10-20'); await tick(3); };
  await edit('2026-10-10'); await tick(120);
  ok('a case changed again while it was being saved: the last change is what the account has', acct.store.get(longId(1)).date === '2026-10-20' && !Object.keys(t.A.pending()).length, acct.store.get(longId(1)).date);
  // The same, and AWS stops answering before the second change can go.
  acct.onSave = async () => { await edit('2026-10-25'); await tick(3); acct.thenStatus = 502; };
  await edit('2026-10-22'); await tick(120);
  ok('and if AWS stops answering in between, it is still down as waiting', acct.store.get(longId(1)).date === '2026-10-22' && Object.keys(t.A.pending()).join() === longId(1) && t.A.sync().state === 'error', `${acct.store.get(longId(1)).date} ${JSON.stringify(t.A.pending())} ${t.A.sync().state}`);
}

section('Bringing the cases over from the old store');
{
  // On this device: 1 (same as the old store), 2 (changed here since), 5 (never sent).
  // Only in the old store: 3, and 4, which was deleted.
  const old = [sv(longId(1)), sv(longId(2)), sv(longId(3), { date: '2026-10-05' }), { id: longId(4), deleted: true, updated: T0 }];
  const acct = fakeAccount({ old });
  const t = boot([sv(longId(1)), sv(longId(2), { updated: T0 + 9, reviewed: '2026-12-02' }), sv(longId(5))], acct);
  await settle(t);
  ok('everything ends up on AWS: what was here, what was only there, and what was deleted', [...acct.store.keys()].sort().join() === [1, 2, 3, 4, 5].map(longId).join() && acct.store.get(longId(4)).deleted === true, [...acct.store.keys()].join());
  ok('the later copy of each', acct.store.get(longId(2)).reviewed === '2026-12-02' && acct.store.get(longId(3)).date === '2026-10-05');
  ok('and is on this device too', t.A.visits().map((v) => v.id).sort().join() === [1, 2, 3, 5].map(longId).join());
  const olds = acct.log.filter((r) => r.url === '/api/audit');
  ok('the old store was read once, and told nothing', olds.length === 1 && olds[0].method === 'GET' && olds[0].body === undefined, JSON.stringify(olds));
  await t.go('#backup');
  ok('the page says how many came over, and when', /Brought over from the old store on \d{1,2} \w+ \d{4}: 3 appointments\./.test(t.text()), t.text().slice(0, 400));
  await t.A.syncNow(); await tick(10);
  ok('and does not ask it again', acct.log.filter((r) => r.url === '/api/audit').length === 1);
}
{
  const acct = fakeAccount({ old: [sv(longId(1))], oldStatus: 502 });
  const t = boot([sv(longId(2))], acct);
  await settle(t);
  ok('the old store does not answer: the rest is saved as usual, and nothing is said to have come over', t.A.sync().state === 'ok' && acct.store.has(longId(2)) && !t.win.localStorage.getItem('osa.audit.moved.v1'));
  acct.oldStatus = 200; await t.A.syncNow(); await tick(10);
  ok('it is asked again next time', acct.store.has(longId(1)) && JSON.parse(t.win.localStorage.getItem('osa.audit.moved.v1')).count === 1);
}
{
  const acct = fakeAccount({ old: [sv(longId(1))], status: 502 });
  const t = boot(null, acct);
  await settle(t);
  ok('AWS does not answer: the cases are on this device, and not said to have come over', t.A.sync().state === 'error' && t.A.visits().length === 1 && !t.win.localStorage.getItem('osa.audit.moved.v1'), t.A.sync().state);
  acct.status = 200; await t.A.syncNow(); await tick(10);
  ok('and go up when it does', acct.store.has(longId(1)) && !!t.win.localStorage.getItem('osa.audit.moved.v1'));
}
{
  // deleted here after it was last saved there
  const acct = fakeAccount({ old: [sv(longId(1))] });
  const t = boot([], acct, { storage: { 'osa.audit.tomb.v1': JSON.stringify({ [longId(1)]: T0 + 50 }) } });
  await settle(t);
  ok('a case deleted on this device is not brought back', !t.A.visits().length && acct.store.get(longId(1)).deleted === true, JSON.stringify([...acct.store]));
}
{
  const acct = fakeAccount({ oldStatus: 404 });
  const t = boot([sv(longId(1))], acct);
  await settle(t);
  ok('the old store has been closed: carries on, and does not ask again', t.A.sync().state === 'ok' && acct.store.has(longId(1)) && !!t.win.localStorage.getItem('osa.audit.moved.v1'));
}
{
  const acct = fakeAccount({ old: [] });
  const t = boot([sv(longId(1))], acct, { html: asIs.replace(/var SERVER = '[^']*';/, "var SERVER = '';") });
  await settle(t);
  ok('no address filled in: nothing is sent to this site in its place', t.A.sync().state === 'unconfigured' && acct.log.every((r) => r.method === 'GET' && r.url === '/api/audit'), JSON.stringify(acct.log));
}

section('Page');
{
  const t = boot();
  ok('no script errors', t.errors.length === 0, t.errors.join(' | '));
  const app = html.slice(html.lastIndexOf('"use strict";'), html.indexOf('<footer class="osft">'));
  const calls = app.match(/fetch\([^,)]*/g) || [];
  ok('the audit script asks this site for a pass and for the old cases, and AWS for everything else', app.length > 1000 &&
    calls.join(' ') === 'fetch("/api/pass" fetch(SERVER + "/audit" + query fetch("/api/audit"' && !/XMLHttpRequest|sendBeacon|WebSocket/.test(app), calls.join(' '));
}

console.log(`\n==============================================\n  ${pass} passed, ${fail} failed\n==============================================`);
process.exit(fail ? 1 : 0);
