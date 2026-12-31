/* What each page tells a search engine. No browser: it reads the files as they are served.
 *
 *   node tests/search.mjs
 *
 * A page with no title of its own, two pages with the same one, or a public page marked
 * noindex all look fine on the screen, and are only noticed months later in Google. */
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
const SITE = 'https://oralsurgeryassess.com';
let passed = 0, failed = 0;
const ok = (what, good, detail = '') => { if (good) passed++; else { failed++; console.log('  FAIL', what, detail); } };
const text = (s) => s.replace(/&middot;/g, '·').replace(/&amp;/g, '&').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"');

const PUBLIC = ['/', '/third-molar/', '/sedation/', '/local-anaesthetic/', '/asa-assessment/', '/anticoagulants/', '/mronj/', '/endocarditis/',
  '/extraction-problems/', '/aftercare/', '/videos/', '/about/', '/terms/', '/privacy/'];
/* Each video has a page of its own, because Google shows a video only from a page like that. */
const VIDEOS = ['iv-sedation', 'escort', 'wisdom-tooth-options', 'wisdom-tooth-day', 'implant-options', 'implant-day', 'implant-care'].map((id) => `/videos/${id}/`);
PUBLIC.splice(PUBLIC.indexOf('/videos/') + 1, 0, ...VIDEOS);
const PRIVATE = ['ai-notes/index.html', 'audit/index.html', 'implant/index.html'];
const listed = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(SITE, ''));
ok('the site map lists every public page, and nothing else', JSON.stringify([...listed].sort()) === JSON.stringify([...PUBLIC].sort()), listed.join(' '));
const robots = read('robots.txt');
ok('robots.txt lets every public page be read', /^Allow: \/$/m.test(robots) && !PUBLIC.some((p) => robots.includes(`Disallow: ${p}\n`)));
ok('and names the site map', robots.includes(`Sitemap: ${SITE}/sitemap.xml`));
const map = [...read('sitemap.xml').matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => m[1]);
ok('the site map has one video for each of their pages, and none anywhere else', map.every((u) => (u.match(/<video:video>/g) || []).length === (VIDEOS.some((p) => u.includes(`<loc>${SITE}${p}</loc>`)) ? 1 : 0)));
ok('and says what kind of entry that is', read('sitemap.xml').includes('xmlns:video="http://www.google.com/schemas/sitemap-video/1.1"'));

const titles = new Map(), descs = new Map(), names = new Map();
for (const p of PUBLIC) {
  const s = read(p.slice(1) + 'index.html'), head = s.slice(0, s.indexOf('</head>'));
  const all = (re) => [...head.matchAll(re)].map((m) => text(m[1]));
  const [t, ...more] = all(/<title>([^<]*)<\/title>/g);
  ok(`${p}: one title`, !!t && !more.length);
  const own = (t || '').replace(' · Oral Surgery Assess', '');
  ok(`${p}: its key words come first, and fit a search result`, own.length > 4 && own.length <= 62, `${own.length}: ${own}`);
  ok(`${p}: no other page has the same title`, !titles.has(t), `${t} is also on ${titles.get(t)}`); titles.set(t, p);
  const d = all(/<meta name="description" content="([^"]*)"/g);
  ok(`${p}: one description, of a useful length`, d.length === 1 && d[0].length <= 170 && (d[0].length >= 100 || p === '/terms/'), `${d.length}, ${(d[0] || '').length}`);
  ok(`${p}: no other page has the same description`, !descs.has(d[0]), descs.get(d[0])); descs.set(d[0], p);
  ok(`${p}: a shared link shows the same description`, all(/<meta property="og:description" content="([^"]*)"/g)[0] === d[0] && all(/<meta name="twitter:description" content="([^"]*)"/g)[0] === d[0]);
  ok(`${p}: names its own address`, all(/<link rel="canonical" href="([^"]*)"/g).join() === SITE + p);
  ok(`${p}: not hidden from search engines`, !/name="(?:robots|googlebot)"[^>]*noindex/.test(head));
  let g = [];
  try { g = JSON.parse(/<script type="application\/ld\+json" id="page-data">([\s\S]*?)<\/script>/.exec(head)[1])['@graph']; } catch (e) { ok(`${p}: its page data can be read`, false, String(e)); continue; }
  const by = (k) => g.find((x) => x['@type'] === k);
  if (p === '/') {
    ok('/: gives the site its name', by('WebSite')?.name === 'Oral Surgery Assess' && by('WebSite')?.url === SITE + '/');
    ok('/: and its author', by('Person')?.name === 'Aiden McCann' && by('Person')?.url === `${SITE}/about/#author`);
    ok('/: an icon big enough for a search result', /<link rel="icon" type="image\/png" sizes="192x192" href="\/icon-192\.png"/.test(head));
  } else {
    const page = by('WebPage') || by('AboutPage'), trail = by('BreadcrumbList')?.itemListElement || [];
    ok(`${p}: says who wrote it`, page?.author?.name === 'Aiden McCann' && page?.url === SITE + p && page?.description === d[0]);
    const way = VIDEOS.includes(p) ? ['/', '/videos/', p] : ['/', p];
    ok(`${p}: the trail runs from the home page to this one`, trail.map((t) => t.item).join() === way.map((x) => SITE + x).join() && trail.every((t, i) => t.position === i + 1 && t.name));
  }
  /* The page, its data and the site map must agree about a video, or Google may drop it. tests/videos.cjs
     compares the data with what a reader sees. Dates need a time zone, and the files must be there. */
  const told = g.filter((x) => x['@type'] === 'VideoObject');
  ok(`${p}: ${VIDEOS.includes(p) ? 'tells a search engine about its one video' : 'claims no video'}`, told.length === (VIDEOS.includes(p) ? 1 : 0) && (s.match(/"VideoObject"/g) || []).length === told.length);
  if (VIDEOS.includes(p)) {
    const v = told[0], entry = map.find((u) => u.includes(`<loc>${SITE}${p}</loc>`)) || '', tag = (k) => text((new RegExp(`<video:${k}>([^<]*)</video:${k}>`).exec(entry) || [])[1] || '').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const [, mm, ss] = /^PT(\d+)M(\d+)S$/.exec(v.duration) || [];
    ok(`${p}: the site map says the same about it`, tag('title') === v.name && tag('description') === v.description && v.description === d[0] && tag('content_loc') === v.contentUrl && tag('thumbnail_loc') === v.thumbnailUrl[0] && +tag('duration') === mm * 60 + +ss && tag('publication_date') === v.uploadDate, entry);
    ok(`${p}: no other video has the same name`, !names.has(v.name), names.get(v.name)); names.set(v.name, p);
    ok(`${p}: its date has a time zone`, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+\d\d:\d\d$/.test(v.uploadDate) && Date.parse(v.uploadDate) < Date.now(), v.uploadDate);
    ok(`${p}: its files are where it says`, [v.contentUrl, v.thumbnailUrl[0]].every((u) => u.startsWith(SITE + '/videos/') && existsSync(path.join(ROOT, u.slice(SITE.length + 1)))));
    ok(`${p}: its parts are in order, and start inside it`, v.hasPart.length > 3 && v.hasPart.every((c, i, a) => c.name && c.startOffset < c.endOffset && c.endOffset === (a[i + 1] ? a[i + 1].startOffset : mm * 60 + +ss) && c.url === `${SITE}${p}?t=${c.startOffset}`));
    ok(`${p}: the page of all seven links to it`, read('videos/index.html').includes(`<a href="${p}">`));
  }
  const foot = (/<footer class="osft">[\s\S]*?<\/footer>/.exec(s) || [''])[0];
  ok(`${p}: the author's name in the footer leads to the About page`, foot.includes('<a href="/about/#author">Aiden McCann</a>'));
}
ok('the About page has a section on the author', /<section class="about-author" id="author">[\s\S]*?Bachelor of Dental Surgery/.test(read('about/index.html')));
for (const f of PRIVATE) { const s = read(f); ok(`${f}: kept out of search results`, /<meta name="robots" content="noindex, nofollow"/.test(s) && !s.includes('id="page-data"')); }

// Google checks from time to time that this file is still there. Without it, Aiden loses
// the site's page in Google Search Console, and nothing on the site shows that he has.
const PROOF = 'googleabf8fb40dfe1f89e.html';
ok('the file that proves to Google whose site this is', read(PROOF) === `google-site-verification: ${PROOF}`);

// The four tools whose pages are drawn by script say what they are in the page itself.
for (const t of ['third-molar', 'sedation', 'local-anaesthetic', 'asa-assessment']) {
  const s = read(`${t}/index.html`), b = (/<section class="abt"[\s\S]*?<\/section>/.exec(s) || [''])[0], words = b.replace(/<[^>]+>/g, ' ').trim().split(/\s+/).length;
  ok(`${t}: describes itself without its script`, words > 60 && b.includes(`href="/about/#${t}"`), `${words} words`);
  ok(`${t}: and the description does not print`, /@media print\{ \.abt\{display:none !important;\} \}/.test(s));
}
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
