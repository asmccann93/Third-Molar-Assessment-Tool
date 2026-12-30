/* Reads a code to scan from a picture, as a phone would (30 December 2026).
 *
 *   const scan = await require('./scan.cjs')(browser);
 *   await scan(pngBuffer)      // the address in it, or null
 *
 * jsQR (npm, pinned in the workflow) works on the pixels, so a code that is too
 * small, too pale or cut off at an edge fails here as it would on a phone. Not a
 * suite of its own: leaflets.cjs and videos.cjs use it.
 */
'use strict';
module.exports = async function scanner(browser) {
  const page = await browser.newPage();
  await page.setContent('<canvas></canvas>');
  await page.addScriptTag({ path: require.resolve('jsqr') });
  return async (png) => page.evaluate(async (src) => {
    const im = new Image(); im.src = src; await im.decode();
    const c = document.querySelector('canvas'), x = c.getContext('2d', { willReadFrequently: true });
    c.width = im.naturalWidth; c.height = im.naturalHeight; x.drawImage(im, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height), r = window.jsQR(d.data, c.width, c.height);
    return r ? r.data : null;
  }, 'data:image/png;base64,' + png.toString('base64'));
};
