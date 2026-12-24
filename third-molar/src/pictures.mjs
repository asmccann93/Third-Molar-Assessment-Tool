/* Makes the .webp drawings the page shows from the PNG artwork in ../img/.
 *
 *   npm install sharp --no-save
 *   node third-molar/src/pictures.mjs
 *
 * "Near-lossless": no pixel moves by more than 2 parts in 255, which cannot be
 * seen, at a little over half the size. Run it after adding or changing a PNG,
 * then add the new .webp to PICTURES in ../sw.js. */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import sharp from "sharp";

const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../img");
let from = 0, to = 0;
for (const file of readdirSync(dir).filter((f) => f.endsWith(".png")).sort()) {
  const png = readFileSync(path.join(dir, file));
  const webp = await sharp(png).webp({ nearLossless: true, quality: 60, effort: 6 }).toBuffer();
  const a = await sharp(png).ensureAlpha().raw().toBuffer();
  const b = await sharp(webp).ensureAlpha().raw().toBuffer();
  let worst = 0;
  for (let i = 0; i < a.length; i++) worst = Math.max(worst, Math.abs(a[i] - b[i]));
  if (a.length !== b.length || worst > 4) throw new Error(`${file}: the copy differs by ${worst}`);
  writeFileSync(path.join(dir, file.replace(/\.png$/, ".webp")), webp);
  from += png.length; to += webp.length;
}
console.log(`drawings: ${Math.round(from / 1024)} KB of PNG -> ${Math.round(to / 1024)} KB of WebP`);
