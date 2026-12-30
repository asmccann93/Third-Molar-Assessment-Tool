/*
 * Stepping through the third molar tool, for the suites that drive it.
 *
 * Since v1.10.0 a question with one answer moves on by itself: the tapped answer
 * shows for a moment, then the next question opens and ignores taps for a further
 * moment, so a double tap cannot answer it. Waiting that out in real time at
 * every step would add minutes, so the page's clock is moved on instead. Time
 * otherwise runs as normal, and the pauses themselves are tested in
 * third-molar-flow.cjs in real time.
 */
'use strict';
const seen = new WeakMap();

const here = (page) => page.evaluate(() => {
  const h = document.querySelector('#root h2');
  const n = document.querySelector('.tma-progress');
  return `${h ? h.textContent : ''}|${n ? n.textContent : ''}`;
});

async function install(page) { await page.clock.install(); }

/* To the cover, where the first question is. */
async function begin(page, url) {
  await page.goto(url, { waitUntil: 'load' });
  await page.waitForSelector('#root button:has-text("48 (lower right)")', { timeout: 15000 });
  await page.clock.fastForward(600);
  seen.set(page, await here(page));
}

async function tap(page, text) {
  seen.set(page, await here(page));
  const el = page.locator(`#root button:has-text(${JSON.stringify(text)})`).first();
  await el.waitFor({ state: 'visible', timeout: 8000 });
  await el.click();
  await page.waitForTimeout(30);
}

/* The nth Yes or No on the step, for the steps that hold more than one. */
async function yesNo(page, n, value) {
  seen.set(page, await here(page));
  await page.getByRole('button', { name: value, exact: true }).nth(n).click();
  await page.waitForTimeout(30);
}

/* Why the tooth is being considered (30 December 2026: until then, a plain Yes or No).
   Any reason will do for a case that is not about the reason. */
async function reason(page, value = 'Yes') {
  await tap(page, value === 'Yes' ? 'Pericoronitis: repeated episodes' : value === 'No' ? 'No clear reason for extraction' : value);
}

/* On to the next step: by itself if the answer moves on, otherwise with the
   button at the foot, whatever it says. */
async function next(page) {
  const from = seen.get(page);
  await page.clock.fastForward(600);
  await page.waitForTimeout(30);
  if ((await here(page)) === from) {
    await page.locator('.tma-nav button').last().click();
    await page.waitForTimeout(30);
    await page.clock.fastForward(600);
  }
  for (let i = 0; i < 100 && (await here(page)) === from; i++) await page.waitForTimeout(20);
  if ((await here(page)) === from) throw new Error(`stuck on: ${from}`);
  seen.set(page, await here(page));
}

module.exports = { install, begin, tap, yesNo, reason, next, here };
