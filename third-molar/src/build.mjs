/* Builds ../index.html and ../pdf.js from the source in this folder.
 *
 *   npm install react@19.2.5 react-dom@19.2.5 pdf-lib@1.17.1 esbuild@0.28.2 --no-save
 *   node third-molar/src/build.mjs [output-page.html]
 *
 * Pass a file name to write the page somewhere else in third-molar/, for running
 * the test suites against a rebuild before it replaces index.html. Bump CACHE and
 * the pdf.js version in ../sw.js with APP_VERSION; site-check.js fails if they differ. */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { build } from "esbuild";

const src = path.dirname(fileURLToPath(import.meta.url));
const out = path.resolve(src, "..");
const common = {
  bundle: true, minify: true, write: false, legalComments: "eof", target: "es2020",
  loader: { ".js": "js", ".jsx": "jsx" }, jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  nodePaths: (process.env.NODE_PATH || "").split(path.delimiter).filter(Boolean),
};
const run = async (entry, format) =>
  (await build({ ...common, format, entryPoints: [path.join(src, entry)] })).outputFiles[0].text;

const page = await run("bundle_entry.jsx", "iife");
const pdf = await run("pdf.js", "esm");
if (page.includes("</script")) throw new Error("the bundle would close its own script tag");

const read = (f) => readFileSync(path.join(out, f), "utf8");
const html = read("html_head.txt") + page + read("html_tail.txt");
const target = process.argv[2] || "index.html";
writeFileSync(path.join(out, target), html);
writeFileSync(path.join(out, "pdf.js"), pdf);
const kb = (s) => Math.round(Buffer.byteLength(s) / 1024);
console.log(`${target} ${kb(html)} KB, pdf.js ${kb(pdf)} KB`);
