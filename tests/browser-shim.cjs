/* Preload for the browser suites (21 December 2026).
 *
 *   node -r ./tests/browser-shim.cjs tests/third-molar.cjs
 *
 * Two jobs, so the suites need no edits of their own:
 *
 * 1. Run anywhere. The suites `require('playwright')` and call
 *    `chromium.launch()`, which wants Playwright's own downloaded browser. CI
 *    installs only playwright-core and uses the runner's Chrome (as the implant
 *    viewer step already does), so: fall back to playwright-core when
 *    playwright is not installed, and launch $CHROME when it is set.
 *
 * 2. Serve the real headers. Each suite starts its own local server, which
 *    sends none of the headers Vercel adds from vercel.json — so a content
 *    security policy that blocks something on the live site would pass every
 *    suite. Here every response from the local server is given the headers
 *    vercel.json assigns to its path, the page runs under them, and any policy
 *    violation fails the run. Set VERCEL_HEADERS=0 to switch this off.
 *
 * Service workers are blocked in the contexts this creates: a page served from
 * a worker's cache would skip the injected headers, and no suite relies on one.
 *
 * vercel.json `source` patterns are path-to-regexp 6. The converter below
 * covers what this repo uses — literal text, `(regex)` groups and a trailing
 * `/:name*` — and refuses anything else, rather than guess.
 */
'use strict';
const Module = require('module');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const APPLY = process.env.VERCEL_HEADERS !== '0';

function sourceToRegExp(src) {
  let out = '^', i = 0;
  while (i < src.length) {
    if (src.startsWith('/:', i)) {
      const m = /^\/:([A-Za-z_]\w*)\*/.exec(src.slice(i));
      if (!m || i + m[0].length !== src.length) throw new Error(`browser-shim: unsupported pattern ${src}`);
      out += '(?:/.*)?';
      i += m[0].length;
    } else if (src[i] === '(') {
      let depth = 0, j = i;
      for (; j < src.length; j++) {
        if (src[j] === '\\') { j++; continue; }
        if (src[j] === '(') depth++;
        if (src[j] === ')' && --depth === 0) break;
      }
      out += '(?:' + src.slice(i + 1, j) + ')';
      i = j + 1;
    } else if (/[A-Za-z0-9\-/._~]/.test(src[i])) {
      out += src[i].replace(/[.]/g, '\\.');
      i++;
    } else {
      throw new Error(`browser-shim: unsupported character in ${src}`);
    }
  }
  return new RegExp(out + '/?$', 'i');
}

const RULES = (JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).headers || [])
  .map((r) => ({ source: r.source, re: sourceToRegExp(r.source), headers: r.headers }));

function headersFor(pathname) {
  const out = {};
  for (const r of RULES) {
    if (r.re.test(pathname)) for (const h of r.headers) out[h.key.toLowerCase()] = h.value;
  }
  return out;
}

const violations = [];
const LOCAL = /^(127\.0\.0\.1|localhost|\[::1\])$/;

async function instrument(ctx) {
  await ctx.route('**/*', async (route) => {
    let url;
    try { url = new URL(route.request().url()); } catch (e) { return route.continue(); }
    if (!LOCAL.test(url.hostname)) return route.continue();
    const extra = headersFor(decodeURIComponent(url.pathname));
    if (!Object.keys(extra).length) return route.continue();
    const resp = await route.fetch();
    await route.fulfill({ response: resp, headers: Object.assign({}, resp.headers(), extra) });
  });
  await ctx.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => {
      console.error('CSP-VIOLATION ' + e.effectiveDirective + ' blocked ' + (e.blockedURI || 'inline') +
        ' on ' + location.pathname + (e.sourceFile ? ' (' + e.sourceFile.split('/').pop() + ':' + e.lineNumber + ')' : ''));
    });
  });
  ctx.on('console', (msg) => {
    const t = msg.text();
    if (t.startsWith('CSP-VIOLATION')) violations.push(t);
  });
}

function patchBrowser(browser) {
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async (opts) => {
    const ctx = await newContext(Object.assign({}, opts, { serviceWorkers: 'block' }));
    await instrument(ctx);
    return ctx;
  };
  browser.newPage = async (opts) => {
    const ctx = await browser.newContext(opts);
    const page = await ctx.newPage();
    page.on('close', () => { ctx.close().catch(() => {}); });
    return page;
  };
  return browser;
}

function patchPlaywright(pw) {
  if (!pw || pw.__browserShim) return pw;
  const chromium = pw.chromium;
  const launch = chromium.launch.bind(chromium);
  chromium.launch = async (opts) => {
    const o = Object.assign({}, opts);
    if (process.env.CHROME && !o.executablePath) o.executablePath = process.env.CHROME;
    const browser = await launch(o);
    return APPLY ? patchBrowser(browser) : browser;
  };
  pw.__browserShim = true;
  return pw;
}

const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'playwright') {
    let pw;
    try { pw = load.apply(this, arguments); }
    catch (e) { pw = load.call(this, 'playwright-core', parent, isMain); }
    return patchPlaywright(pw);
  }
  return load.apply(this, arguments);
};

if (APPLY) {
  process.on('exit', () => {
    if (!violations.length) {
      console.log('\n  browser-shim: ran under the vercel.json headers, no content security policy violations');
      return;
    }
    const unique = [...new Set(violations)];
    console.log(`\n  browser-shim: ${violations.length} content security policy violation(s) under the vercel.json headers:`);
    unique.slice(0, 20).forEach((v) => console.log('    ' + v));
    process.exitCode = 1;
  });
}

module.exports = { sourceToRegExp, headersFor };
