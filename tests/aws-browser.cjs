/* AI Notes and the complication audit, whole, in a real browser (31 December 2026).
 *
 *   node tests/aws-browser.cjs
 *
 * Everything between the clinician's screen and the suppliers is the real thing:
 * middleware.js, the functions in api/, the headers in vercel.json, the pages, the
 * recorder and encoder, and the server exactly as it is packed for AWS. Two local
 * servers stand in for Vercel and AWS, under the real names, over https, so that
 * Chrome applies the rules it would apply on the day: each page's security header,
 * and who may call the address on AWS (read from aws/template.yaml). Only
 * Speechmatics, Amazon Bedrock, the table on AWS and the audit's old store are made up.
 *
 * It asks the question the move to AWS was for: does anything about a patient reach
 * Vercel?
 */
'use strict';
// The stand-in for Vercel sends the headers itself, and the page's service worker is
// left on, as it is on the day. So the shim is wanted only for finding the browser
// and for reading vercel.json.
process.env.VERCEL_HEADERS = '0';
const { headersFor } = require('./browser-shim.cjs');
const { chromium } = require('playwright');
const https = require('node:https');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');

const REPO = path.resolve(__dirname, '..');
const SITE = 'https://oralsurgeryassess.com', AWS = 'https://testtesttesttest.lambda-url.eu-west-2.on.aws';
let pass = 0, fail = 0;
const ok = (what, cond, detail) => { if (cond) { pass++; console.log('  PASS  ' + what); } else { fail++; console.log('  FAIL  ' + what + (detail ? '\n        ' + String(detail).slice(0, 500) : '')); } };
const section = (t) => console.log('\n' + t + '\n' + '-'.repeat(t.length));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// (a look at the page while it is changing to the next one throws: look again)
const until = async (f, ms = 15000) => { for (let t = 0; t < ms; t += 50) { const v = await Promise.resolve().then(f).catch(() => null); if (v) return v; await wait(50); } return null; };

/* ---------- a copy of the project, connected to the made-up address ---------- */
const box = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-notes-whole-'));
const ROOT = path.join(box, 'site');
fs.cpSync(REPO, ROOT, { recursive: true, filter: (f) => !/(^|\/)(\.git|node_modules|videos|tests)$/.test(path.relative(REPO, f)) });
execFileSync('node', ['aws/connect.mjs', AWS, 'arn:aws:iam::123456789012:role/for-tests'], { cwd: ROOT });
execFileSync('bash', [path.join(ROOT, 'aws/pack.sh'), path.join(box, 'server.zip'), 'whole-test']);
execFileSync('unzip', ['-q', 'server.zip', '-d', 'server'], { cwd: box });
execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=test', '-keyout', 'key.pem', '-out', 'cert.pem',
  '-addext', 'subjectAltName=DNS:oralsurgeryassess.com,DNS:*.lambda-url.eu-west-2.on.aws'], { cwd: box, stdio: 'ignore' });
const tls = { key: fs.readFileSync(path.join(box, 'key.pem')), cert: fs.readFileSync(path.join(box, 'cert.pem')) };
const load = (f) => import(pathToFileURL(f).href);

for (const k of Object.keys(process.env)) if (/^(AWS_|BEDROCK|SPEECH|DATA_RES|GLOBAL_CONFIG|EDGE_CONFIG|VERCEL)/.test(k)) delete process.env[k];
Object.assign(process.env, { SESSION_SECRET: 'whole-test-secret', APP_USERS: 'AM:whole-test-passcode', ADMIN_USERS: 'AM', SPEECHMATICS_API_KEY: 'whole-test-speechmatics',
  AUDIT_TABLE: 'cases-table', KV_REST_API_URL: 'https://old-store.upstash.io', KV_REST_API_TOKEN: 'old-store-token',
  AWS_ACCESS_KEY_ID: 'ASIAWHOLETEST0001', AWS_SECRET_ACCESS_KEY: 'whole-test-aws', AWS_SESSION_TOKEN: 'whole-test-token', AWS_REGION: 'eu-west-2' });

/* ---------- the two suppliers ---------- */
const WORDS = 'the lower left wisdom tooth is impacted and I would advise taking it out there is a small chance of numbness of the lip'.split(' ');
const outside = [];          // what the two servers asked of anyone else
let table;                   // the audit's cases on AWS (fake-dynamo.mjs), and what the old store has
const oldCase = (id, tooth, date) => ({ id, date, sedation: false, sedEvents: {}, reviewed: null, updated: 1766400000000, items: [{ id: id + 'i', proc: 'ltm', tooth, ianRisk: 'standard', lingRisk: 'standard', smoker: false, comps: { dry_socket: true } }] });
const OLD = [oldCase('oldcase0001', '38', '2026-12-22'), oldCase('oldcase0002', '48', '2026-12-23')];
let slow = false;            // Speechmatics still working
const back = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
globalThis.fetch = async (url, o = {}) => {
  const u = String(url), method = (o.method || 'GET').toUpperCase();
  if (u === SITE + '/api/pass') { const r = await runApi('pass', { method: 'GET', url: '/api/pass', headers: {}, body: undefined }); return back(r.status, JSON.parse(r.body)); }
  const entry = { url: u, method }; outside.push(entry);
  if (u.includes('/logging/')) return back(200, {});
  if (u.startsWith('https://eu1.asr.api.speechmatics.com/')) {
    if (method === 'POST') { entry.audio = Buffer.from(await o.body.get('data_file').arrayBuffer()); return back(201, { id: 'jobWHOLE' + outside.length }); }
    if (method === 'DELETE') return back(200, {});
    if (u.includes('/transcript')) return back(200, { results: WORDS.map((w, i) => ({ type: 'word', start_time: i / 4, end_time: i / 4 + 0.2, alternatives: [{ content: w, speaker: 'S1' }] })) });
    return back(200, { job: { status: slow ? 'running' : 'done' } });
  }
  if (u.startsWith('https://bedrock-runtime.eu-west-2.amazonaws.com/')) {
    const asked = JSON.parse(o.body); entry.said = JSON.stringify(asked.messages);
    const { FIELDS } = await load(path.join(ROOT, 'api/_prompt.mjs'));
    const question = /The dentist asks:/.test(entry.said);
    const note = Object.fromEntries(FIELDS.map(([k]) => [k, 'Removal of the lower left wisdom tooth.'])); note.gaps = [];
    return back(200, { content: [{ type: 'text', text: question ? 'Yes: numbness of the lip was mentioned.' : JSON.stringify(note) }], stop_reason: 'end_turn' });
  }
  if (u === 'https://dynamodb.eu-west-2.amazonaws.com/') return table.answer(u, o);
  if (u === 'https://old-store.upstash.io') { const q = JSON.parse(o.body); entry.said = q.join(' '); return back(200, { result: q[0] === 'HGETALL' ? OLD.flatMap((v) => [v.id, JSON.stringify(v)]) : null }); }
  throw new Error('somewhere it should not go: ' + u);
};

/* ---------- Vercel ---------- */
const seen = [];             // every request that reaches either server
// vercel.json as connect.mjs leaves it: the shim read the project's own, whose address is another.
const { headers: OWN } = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const policy = (dir) => OWN.find((r) => r.source === `/${dir}/:path*`).headers.find((h) => h.key === 'Content-Security-Policy').value;
const headersOn = (p) => { const h = headersFor(p); const dir = (/^\/(ai-notes|audit)\//.exec(p) || [])[1]; if (dir) h['content-security-policy'] = policy(dir); return h; };
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.png': 'image/png', '.woff2': 'font/woff2', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
async function runApi(name, req) {
  const file = path.join(ROOT, 'api', name + '.mjs');
  if (name.startsWith('_') || !fs.existsSync(file)) return { status: 404, headers: {}, body: '{"error":"not_found"}' };
  const { default: fn } = await load(file);
  const out = { status: 200, headers: { 'content-type': 'application/json' }, body: '' };
  const res = { setHeader(k, v) { out.headers[k.toLowerCase()] = v; return res; }, status(c) { out.status = c; return res; }, json(b) { out.body = JSON.stringify(b); return res; }, end(b) { out.body = b || ''; } };
  await fn({ ...req, async *[Symbol.asyncIterator]() {} }, res);
  return out;
}
const readAll = async (req) => { const c = []; for await (const x of req) c.push(x); return Buffer.concat(c); };
const vercel = https.createServer(tls, async (req, res) => {
  try {
    const body = await readAll(req), u = new URL(req.url, SITE);
    seen.push({ to: 'site', method: req.method, path: u.pathname + u.search, body });
    const { default: gate } = await load(path.join(ROOT, 'middleware.js'));
    const shut = await gate(new Request(u, { method: req.method, headers: Object.fromEntries(Object.entries(req.headers).filter(([k]) => !k.startsWith(':'))) }));
    if (shut) { res.writeHead(shut.status, Object.fromEntries(shut.headers)); return res.end(await shut.text()); }
    if (u.pathname.startsWith('/api/')) {
      let parsed; try { parsed = body.length ? JSON.parse(body) : undefined; } catch { parsed = undefined; }
      const r = await runApi(u.pathname.slice(5), { method: req.method, url: req.url, headers: { ...req.headers }, body: parsed });
      res.writeHead(r.status, { ...r.headers, ...headersOn(u.pathname) }); return res.end(r.body);
    }
    let f = path.join(ROOT, decodeURIComponent(u.pathname)); if (u.pathname.endsWith('/')) f = path.join(f, 'index.html');
    if (!f.startsWith(ROOT) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { 'content-type': TYPES[path.extname(f)] || 'application/octet-stream', ...headersOn(u.pathname) }); res.end(fs.readFileSync(f));
  } catch (e) { console.log('  (site) ' + e.stack); res.writeHead(500); res.end(); }
});

/* ---------- AWS: a function address, as its documentation describes one ---------- */
const template = fs.readFileSync(path.join(ROOT, 'aws/template.yaml'), 'utf8');
const list = (name) => (new RegExp(name + ': \\[([^\\]]+)\\]').exec(template) || [0, ''])[1].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
const CORS = { origins: list('AllowOrigins'), methods: list('AllowMethods'), headers: list('AllowHeaders') };
const amazon = https.createServer(tls, async (req, res) => {
  try {
    const body = await readAll(req), u = new URL(req.url, AWS), origin = req.headers.origin;
    const mine = CORS.origins.includes(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
    seen.push({ to: 'aws', method: req.method, path: u.pathname + u.search, body, cookie: req.headers.cookie, pass: req.headers.authorization, origin });
    if (req.method === 'OPTIONS') {
      res.writeHead(200, origin && mine.vary ? { ...mine, 'access-control-allow-methods': CORS.methods.join(','), 'access-control-allow-headers': CORS.headers.join(','), 'access-control-max-age': '7200' } : {});
      return res.end();
    }
    const written = /^(text\/|application\/(json|xml|javascript))/.test(req.headers['content-type'] || 'text/plain');
    const event = { version: '2.0', rawPath: u.pathname, rawQueryString: u.search.slice(1), headers: { ...req.headers }, requestContext: { http: { method: req.method, path: u.pathname } },
      ...(body.length ? { body: body.toString(written ? 'utf8' : 'base64') } : {}), isBase64Encoded: body.length > 0 && !written };
    if (JSON.stringify(event).length > 6 * 1024 * 1024) { res.writeHead(413, mine); return res.end(); }
    const { handler } = await load(path.join(box, 'server/index.mjs'));
    const out = await handler(JSON.parse(JSON.stringify(event)));
    res.writeHead(out.statusCode, { ...out.headers, ...mine }); res.end(out.body);
  } catch (e) { console.log('  (aws) ' + e.stack); res.writeHead(502); res.end('Internal Server Error'); }
});

(async () => {
  table = (await import('./fake-dynamo.mjs')).fakeDynamo();
  await new Promise((r) => vercel.listen(0, '127.0.0.1', r)); await new Promise((r) => amazon.listen(0, '127.0.0.1', r));
  const browser = await chromium.launch({ args: ['--no-proxy-server', '--ignore-certificate-errors', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream',
    `--host-resolver-rules=MAP oralsurgeryassess.com 127.0.0.1:${vercel.address().port}, MAP *.lambda-url.eu-west-2.on.aws 127.0.0.1:${amazon.address().port}`] });
  try {
    const ctx = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 1000, height: 1200 }, permissions: ['microphone'] });
    const page = await ctx.newPage();
    const trouble = [];
    page.on('pageerror', (e) => trouble.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/favicon|401|Failed to load resource/.test(m.text())) trouble.push(m.text()); });
    page.on('dialog', (d) => d.accept());

    section('Signing in, and one appointment from start to finish');
    await page.goto(SITE + '/ai-notes/');
    await page.fill('#p', 'whole-test-passcode'); await page.click('#b');
    ok('signed in', !!(await until(() => page.$('#start'))));
    ok('the page has reached the server on AWS, and says nothing is wrong', !!(await until(() => seen.some((r) => r.to === 'aws' && r.path === '/health'))) && (await wait(200), (await page.textContent('#session-note')) === ''), await page.textContent('#session-note'));
    await page.check('#consent'); await page.click('#types button:has-text("Third molar")');
    await page.click('#start'); await page.waitForSelector('#recording:not(.hidden)'); await wait(3000); await page.click('#stop');
    await page.waitForSelector('#draft:not(.hidden)', { timeout: 60000 }).catch(() => {});
    ok('recorded, sent, transcribed and drafted', /Removal of the lower left wisdom tooth/.test(await page.textContent('#fields')), await page.textContent('#error-body'));
    const audio = (outside.find((o) => o.audio) || {}).audio, up = seen.find((r) => r.to === 'aws' && r.method === 'POST' && r.path === '/transcribe');
    ok('Speechmatics got the recording exactly as it left the browser', !!audio && audio.length > 2000 && audio.slice(0, 4).toString() === 'OggS' && audio.equals(up.body), `${audio && audio.length} ${up && up.body.length}`);
    ok('and was told to delete it', outside.some((o) => o.method === 'DELETE' && o.url.includes('speechmatics')));
    await page.fill('#ask-input', 'Was numbness mentioned to Mrs Example?'); await page.click('#ask-go');
    ok('a question is answered', !!(await until(async () => /numbness of the lip was mentioned/.test(await page.textContent('#ask-answer')))), await page.textContent('#ask-answer'));

    section('Where it all went');
    const site = seen.filter((r) => r.to === 'site'), aws = seen.filter((r) => r.to === 'aws');
    const posts = site.filter((r) => r.body.length);
    ok('the only thing sent to Vercel was the sign-in', posts.length === 1 && posts[0].path === '/api/auth' && /passcode/.test(posts[0].body), posts.map((r) => r.path + ' ' + r.body.length).join());
    ok('no word of the appointment is in anything Vercel saw, address included', !site.some((r) => /wisdom|numbness|Example|lower left|OggS/i.test(r.path + r.body.toString('latin1'))));
    ok('Vercel was asked for a pass, with nothing in the asking', site.some((r) => r.method === 'POST' && r.path === '/api/pass' && !r.body.length));
    ok('and has no way to take a recording or a transcript if it were sent one', (await runApi('transcribe', { method: 'POST', headers: {} })).status === 404 && (await runApi('extract', { method: 'POST', headers: {} })).status === 404);
    ok('everything else went to AWS, showing the pass', aws.filter((r) => r.method !== 'OPTIONS' && r.path !== '/health').every((r) => /^Bearer p1\.\d{10}\.AM\.a\./.test(r.pass || '')) && aws.some((r) => r.path === '/extract'), aws.map((r) => `${r.method} ${r.path}`).join(', '));
    ok('and never the sign-in cookie', aws.every((r) => r.cookie === undefined));
    ok('nothing was left in the browser\'s storage', await page.evaluate(async () => !localStorage.length && !sessionStorage.length && !(indexedDB.databases ? (await indexedDB.databases()).length : 0)));

    section('What the browser will not allow');
    const reach = await page.evaluate(() => new Promise((done) => {
      document.addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective + ' ' + e.blockedURI), { once: true });
      fetch('https://another.lambda-url.eu-west-2.on.aws/transcribe', { method: 'POST', body: 'x' }).then(() => done('it went'), () => {});
      setTimeout(() => done('nothing happened'), 3000);
    }));
    ok('the page cannot send anything to any other address, another on AWS included', /^connect-src https:\/\/another\./.test(reach), reach);
    trouble.length = 0;                      // that refusal was the point
    const other = await ctx.newPage();
    await other.goto('about:blank');
    const stranger = await other.evaluate(async (a) => { try { const r = await fetch(a + '/health'); return 'read: ' + r.status; } catch (e) { return 'refused'; } }, AWS);
    ok('another website cannot read anything from the server', stranger === 'refused', stranger);
    const before = outside.length;
    const push = await other.evaluate(async (a) => { try { const r = await fetch(a + '/extract', { method: 'POST', headers: { authorization: 'Bearer x', 'content-type': 'application/json' }, body: '{}' }); return 'sent: ' + r.status; } catch (e) { return 'refused'; } }, AWS);
    ok('or have it do any work', push === 'refused' && outside.length === before && !seen.some((r) => r.to === 'aws' && r.method === 'POST' && r.path === '/extract' && r.origin !== SITE), push);
    await other.close();

    section('Closing the page with a recording still being typed up');
    slow = true;
    await page.click('#clear'); await page.check('#consent'); await page.click('#types button:has-text("Third molar")');
    await page.click('#start'); await page.waitForSelector('#recording:not(.hidden)'); await wait(2500);
    const jobs = () => outside.filter((o) => o.method === 'POST' && o.audio).length, had = jobs();
    const realNow = Date.now; Date.now = () => realNow() + (jobs() > had ? 40000 : 0);   // the server hands a long job back
    await page.click('#stop');
    ok('(the job is handed back to be waited for)', !!(await until(async () => /taking a little longer/.test(await page.textContent('#working-text')), 20000)), await page.textContent('#working-text'));
    Date.now = realNow;
    const deletes = () => outside.filter((o) => o.method === 'DELETE').length, d0 = deletes();
    await page.goto('about:blank');
    ok('the recording at Speechmatics is deleted, though the page has gone', !!(await until(() => deletes() > d0, 8000)), seen.slice(-3).map((r) => r.to + ' ' + r.method + ' ' + r.path).join(', '));
    const bye = seen.filter((r) => r.to === 'aws' && r.path.startsWith('/forget'));
    ok('by a plain request that did not have to ask permission first', bye.length >= 1 && bye.every((r) => r.method === 'POST' && !r.pass) && !seen.some((r) => r.method === 'OPTIONS' && r.path.startsWith('/forget')));
    ok('nothing went wrong on the page along the way', !trouble.length, trouble.join(' | '));

    section('The complication audit');
    seen.length = 0; outside.length = 0;
    const audit = await ctx.newPage(), wrong = [];
    audit.on('pageerror', (e) => wrong.push(String(e)));
    audit.on('console', (m) => { if (m.type() === 'error') wrong.push(m.text()); });
    await audit.goto(SITE + '/audit/');
    const line = () => audit.textContent('#sync-line').catch(() => '');
    await audit.evaluate(() => { location.hash = '#backup'; });
    ok('it opens, and says the cases are saved to the account', !!(await until(async () => /^Saved to your account, \d\d:\d\d\.$/.test(await line()))), await line());
    ok('the cases in the old store are on AWS now', table.ids('AM').join() === 'oldcase0001,oldcase0002' && /Brought over from the old store on .*: 2 appointments\./.test(await audit.textContent('#view')), table.ids('AM').join());
    await audit.evaluate(() => { location.hash = '#new'; });
    await audit.click('[data-act="sedation"][data-v="no"]'); await audit.click('[data-act="proc"][data-v="simple"]');
    await audit.fill('#tooth-0', '24'); await audit.click('#save');
    ok('a new case is saved there as well', !!(await until(() => table.ids('AM').length === 3)) && !!(await until(() => audit.evaluate(() => !Object.keys(window.__audit.pending()).length))));
    const added = table.ids('AM').find((x) => !x.startsWith('oldcase'));
    ok('with its tooth, its date and nothing that says who', table.entry('AM', added).items[0].tooth === '24' && Object.keys(table.entry('AM', added)).sort().join() === 'date,id,items,reviewed,sedEvents,sedation,updated');
    const toSite = seen.filter((r) => r.to === 'site'), toAws = seen.filter((r) => r.to === 'aws' && r.method !== 'OPTIONS');
    ok('nothing at all was sent to Vercel: it was asked for the page, a pass and, once, the old cases', toSite.every((r) => !r.body.length) && toSite.filter((r) => r.path === '/api/audit').length === 1 && toSite.every((r) => /^\/(audit\/|fonts\/|favicon|api\/(pass|audit)$)/.test(r.path)), toSite.map((r) => `${r.method} ${r.path} ${r.body.length}`).join(', '));
    ok('and has no way to save a case if it were sent one', (await runApi('audit', { method: 'POST', headers: {} })).status === 405);
    ok('the old store was read, once, and not written to', outside.filter((o) => o.url.includes('upstash')).map((o) => o.said).join() === 'HGETALL audit:v1:AM');
    ok('AWS was shown the pass and not the cookie', toAws.length >= 3 && toAws.every((r) => r.path.startsWith('/audit') && r.cookie === undefined && /^Bearer p1\.\d{10}\.AM\.a\./.test(r.pass || '')), toAws.map((r) => `${r.method} ${r.path}`).join(', '));
    ok('nothing went wrong on that page either', !wrong.length, wrong.join(' | '));
    const auditReach = await audit.evaluate(() => new Promise((done) => {
      document.addEventListener('securitypolicyviolation', (e) => done(e.effectiveDirective + ' ' + e.blockedURI), { once: true });
      fetch('https://another.lambda-url.eu-west-2.on.aws/audit', { method: 'POST', body: 'x' }).then(() => done('it went'), () => {});
      setTimeout(() => done('nothing happened'), 3000);
    }));
    ok('it cannot send its cases to any other address', /^connect-src https:\/\/another\./.test(auditReach), auditReach);
    // Another computer, never used for the audit before.
    const ctx2 = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 800 } });
    const second = await ctx2.newPage();
    await second.goto(SITE + '/ai-notes/'); await second.fill('#p', 'whole-test-passcode'); await second.click('#b'); await until(() => second.$('#start'));
    await second.goto(SITE + '/audit/');
    ok('on another computer, signing in is enough to have them all', !!(await until(() => second.evaluate(() => window.__audit && window.__audit.visits().length === 3))));
  } finally { await browser.close(); vercel.close(); amazon.close(); fs.rmSync(box, { recursive: true, force: true }); }
  console.log(`\n  ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('  FAIL  ' + e.stack); process.exit(1); });
