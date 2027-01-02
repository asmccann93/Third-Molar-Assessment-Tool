// tests/changed.mjs — which checks does a change need?
//
//   node tests/changed.mjs BEFORE [AFTER]     the checks for what changed between two versions
//   node tests/changed.mjs --everything       all of them
//   node tests/changed.mjs --check            is this list itself right?
//
// GitHub gives private projects 2,000 minutes of checking a month between them, on a computer
// half the size of the one a public project gets, and everything on every push was fifteen.
// A note reworded in AI Notes had the third molar tool printed on paper twice. So each check
// says here which files it is about, and a push runs the ones whose files it touched.
// (Found by writing down every file each check opens, 2 January 2027.)
//
// Nothing goes unchecked for long. What everything rests on runs them all. So does a file
// that no check has claimed, which is what a new tool is until it is added here. And so does
// every Sunday, whatever changed in the week (site-check.yml).
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = /^(?:index|404)\.html$|^(?:third-molar|sedation|local-anaesthetic|asa-assessment|anticoagulants|mronj|endocarditis|extraction-problems|aftercare|videos|about|terms|privacy)\//;
const NOTES = /^(?:ai-notes|api|aws)\//;
const TALKS = /^tests\/(?:fixtures\/|eval-assert\.mjs$|build-eval\.mjs$|prompt-eval\.|model-check\.template\.html$)/;
const THIRD = [/^third-molar\//, /^tests\/third-molar-steps\.cjs$/];

// The gate, the headers, the site's own rules, and what runs the checks.
const EVERYTHING = /^(?:middleware\.js|vercel\.json|site-check\.js|manifest\.webmanifest|fonts\/.*|\.github\/workflows\/site-check\.yml|tests\/(?:changed\.mjs|browser-shim\.cjs))$/;
// Words about the site, which no check reads, and files that the Structure step looks at.
const NOTHING = /\.md$|^(?:_config\.yml|site-fingerprints\.json|\.env\.example|\.gitignore)$|^[\w-]+\.png$/;

// name: what it is about. Its own test file is added below.
export const CHECKS = {
  search: [PUBLIC, /^(?:robots\.txt|sitemap\.xml|googleabf8fb40dfe1f89e\.html)$/, /^(?:ai-notes|audit|implant)\/index\.html$/],
  integration: [NOTES, TALKS],
  aws: [/^(?:api|aws|audit)\//, /^ai-notes\/index\.html$/, /^\.github\/workflows\/aws\.yml$/],
  'build-eval': [NOTES, TALKS],
  page: [NOTES, TALKS, /^sw\.js$/],
  implant: [/^implant\//, /^tests\/phantom\.mjs$/],
  'implant-fuzz': [/^implant\//],
  'implant-viewer-browser': [/^implant\//, /^tests\/phantom\.mjs$/],
  'implant-build': [/^implant\//],
  la: [/^local-anaesthetic\//],
  sedation: [/^sedation\//],
  asa: [/^asa-assessment\//],
  'sedation-asa-agree': [/^(?:sedation|asa-assessment)\//],
  anticoagulants: [/^anticoagulants\//],
  mronj: [/^mronj\//],
  endocarditis: [/^endocarditis\//],
  'extraction-problems': [/^(?:extraction-problems|endocarditis|mronj|anticoagulants)\//],
  audit: [/^audit\//],
  'audit-api': [/^(?:api|aws|audit)\//, /^tests\/fake-dynamo\.mjs$/]
};
// These need a browser.
export const IN_CHROME = {
  // It opens the three signed-in pages too, but asks only that the home page's links lead to
  // something, which the Structure step asks as well.
  'every-button': [PUBLIC],
  'public-pages': [PUBLIC],
  leaflets: [/^(?:aftercare|videos|sedation)\//, /^tests\/scan\.cjs$/],
  videos: [/^(?:aftercare|videos)\/|^index\.html$/, /^tests\/scan\.cjs$/],
  'third-molar': THIRD.concat([/^(?:mronj|anticoagulants|endocarditis)\//]),
  'third-molar-flow': THIRD,
  'third-molar-referral': THIRD,
  'third-molar-mobile': THIRD,
  'third-molar-pdf': THIRD,
  'third-molar-print': THIRD,
  'third-molar-load': THIRD.concat([/^sw\.js$/]),
  'sedation-print': [/^sedation\//],
  'print-check': [/^ai-notes\//],
  'model-check': [NOTES, TALKS],
  offline: [PUBLIC, /(?:^|\/)sw\.js$/],
  'aws-browser': [NOTES, /^audit\//, /^tests\/fake-dynamo\.mjs$/]
};
for (const list of [CHECKS, IN_CHROME]) for (const name of Object.keys(list)) list[name] = list[name].concat(new RegExp(`^tests/${name}\\.[cm]js$`));
// Run by hand before a push (README.md), and not by GitHub.
const BY_HAND = ['phrases-browser.cjs'];

export function needed(changed) {
  const files = changed.filter((f) => !NOTHING.test(f));
  const all = files.some((f) => EVERYTHING.test(f) || ![CHECKS, IN_CHROME].some((list) => Object.values(list).flat().some((re) => re.test(f))));
  const of = (list) => Object.keys(list).filter((name) => all || files.some((f) => list[name].some((re) => re.test(f))));
  return { all, run: of(CHECKS), chrome: of(IN_CHROME) };
}

// Is the list right? Every test is on it, the workflow runs exactly what is on it, and a few
// changes of the kind that really happen run what they should.
function check() {
  const here = dirname(fileURLToPath(import.meta.url)), wrong = [];
  const say = (ok, what) => { if (!ok) wrong.push(what); };
  const names = [...Object.keys(CHECKS), ...Object.keys(IN_CHROME)];
  const parts = ['browser-shim.cjs', 'changed.mjs', 'eval-assert.mjs', 'fake-dynamo.mjs', 'phantom.mjs', 'prompt-eval.paste.js', 'prompt-eval.template.js', 'scan.cjs', 'third-molar-steps.cjs'];
  for (const f of readdirSync(here).filter((x) => /\.[cm]?js$/.test(x) && !parts.includes(x) && !BY_HAND.includes(x))) say(names.includes(f.replace(/\.[cm]?js$/, '')), `tests/${f} is not on the list in tests/changed.mjs, so GitHub would never run it`);
  const flow = readFileSync(join(here, '../.github/workflows/site-check.yml'), 'utf8');
  for (const n of Object.keys(CHECKS)) say(flow.includes(`contains(steps.changed.outputs.run, '|${n}|')`), `the workflow has no step for ${n}`);
  for (const m of flow.matchAll(/outputs\.run, '\|([\w-]+)\|'/g)) say(CHECKS[m[1]], `the workflow asks about ${m[1]}, which is not on the list`);
  const SAMPLES = [
    [['ai-notes/index.html'], ['page', 'integration', 'build-eval', 'model-check', 'aws-browser', 'print-check'], ['third-molar', 'every-button', 'implant', 'sedation']],
    [['aws/extract.mjs', 'api/_wording.mjs'], ['aws', 'integration', 'page', 'audit-api', 'aws-browser'], ['videos', 'la']],
    [['implant/index.html', 'implant/README.md'], ['implant', 'implant-fuzz', 'implant-viewer-browser', 'implant-build', 'search'], ['page', 'every-button']],
    [['index.html', 'sw.js'], ['search', 'every-button', 'public-pages', 'offline', 'third-molar-load', 'page'], ['implant', 'aws', 'sedation']],
    [['mronj/index.html', 'mronj/sw.js'], ['mronj', 'extraction-problems', 'third-molar', 'every-button', 'offline'], ['page', 'sedation']],
    [['.github/workflows/aws.yml'], ['aws'], ['page', 'every-button']],
    [['tests/la.mjs'], ['la'], ['page', 'every-button']]
  ];
  for (const [files, yes, no] of SAMPLES) {
    const n = needed(files), got = [...n.run, ...n.chrome];
    say(!n.all && yes.every((x) => got.includes(x)) && no.every((x) => !got.includes(x)), `${files.join(' + ')} runs ${got.join(' ') || 'nothing'}`);
  }
  for (const f of ['README.md', 'aws/README.md', 'implant/README.md', '_config.yml', 'icon-192.png']) {
    const n = needed([f]); say(!n.all && !n.run.length && !n.chrome.length, `${f} should run nothing but the structure`);
  }
  for (const f of ['middleware.js', 'vercel.json', 'site-check.js', '.github/workflows/site-check.yml', 'tests/changed.mjs', 'tests/browser-shim.cjs', 'fonts/ibm-plex-sans-400.woff2', 'new-tool/index.html', 'scripts/new.mjs']) {
    const n = needed([f]); say(n.all && n.run.length === Object.keys(CHECKS).length && n.chrome.length === Object.keys(IN_CHROME).length, `${f} should run everything`);
  }
  for (const w of wrong) console.log(`FAIL  ${w}`);
  if (!wrong.length) console.log(`ok    all ${names.length} checks are tied to the files they are about`);
  process.exit(wrong.length ? 1 : 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [first, second = 'HEAD'] = process.argv.slice(2);
  if (first === '--check') check();
  let files = null;
  if (first && first !== '--everything' && !/^0+$/.test(first)) {
    try { files = execFileSync('git', ['diff', '--name-only', '--no-renames', first, second], { encoding: 'utf8' }).split('\n').filter(Boolean); } catch { files = null; }
  }
  // With nothing to compare against, everything: never nothing.
  const n = files ? needed(files) : needed(['tests/changed.mjs']);
  console.log(`run=|${n.run.join('|')}|`);
  console.log(`chrome=${n.chrome.join(' ')}`);
  console.error(files ? `${files.length} files changed: ${n.all ? 'everything' : [...n.run, ...n.chrome].join(', ') || 'nothing but the structure'}` : 'everything');
}
