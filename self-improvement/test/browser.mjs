/** Smoke-test the built Pages entry with the real browser worker and WASM. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({ configFile: false, base: '/stockthink/', preview: { host: '127.0.0.1', port: 0, open: false } });
let browser;
try {
  browser = await chromium.launch(process.env.CHROME_BIN
    ? { executablePath: process.env.CHROME_BIN }
    : { channel: 'chrome' });
  const page = await browser.newPage({ reducedMotion: 'reduce' });
  const url = new URL(server.resolvedUrls.local[0]);
  const errors = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('response', res => {
    if (res.status() >= 400) errors.push(`${res.status()} ${res.url()}`);
  });
  page.on('request', req => {
    if (req.url().startsWith('http') && new URL(req.url()).origin !== url.origin)
      errors.push(`Unexpected remote request: ${req.url()}`);
  });
  const checkWidths = async () => {
    for (const [width, height] of [[360, 640], [390, 844], [667, 375], [1024, 768], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
  };
  await page.goto(new URL('app.html', url).href);
  await page.waitForSelector('#sample-board cg-board');
  await checkWidths();
  await page.click('#sample-next');
  assert.match(await page.innerText('#sample-state'), /Qxf7#/);
  await page.click('#analyze-btn');
  assert.equal(await page.isVisible('#input-error'), true);

  await page.fill('#pgn-input', '1. f3 e5 2. g4 Qh4#');
  await page.selectOption('#tier', 'deep');
  await page.click('#analyze-btn');
  await page.click('#progress-cancel');
  await page.selectOption('#tier', 'fast');
  await page.click('#sample-review');
  await page.waitForSelector('#board cg-board', { timeout: 60000 });
  await page.click('#turning-point');
  assert.match(await page.innerText('#coach'), /Qxf7#/);
  await checkWidths();
  await page.click('.cta-refutation');
  await page.keyboard.press('ArrowRight');
  assert.match(await page.innerText('#coach'), /checkmate/i);
  await page.keyboard.press('Escape');
  // White can actually play the advertised mate from the turning point.
  const board = page.locator('#board cg-board');
  const rect = await board.boundingBox();
  for (const [file, rank] of [[7, 3], [5, 1]]) {
    await board.click({ position: { x: (file + .5) * rect.width / 8, y: (rank + .5) * rect.height / 8 } });
  }
  await page.waitForSelector('#live-back');
  assert.match(await page.innerText('#coach'), /Qxf7#/);
  await page.click('#live-back');
  await page.click('#btn-flip');
  await page.waitForSelector('#board.orientation-black');
  await page.click('#nav-input');
  await page.click('#analyze-btn');
  await page.waitForSelector('#board cg-board', { timeout: 60000 });
  await page.click('#turning-point');
  assert.match(await page.innerText('#coach'), /Qh4#/);
  await page.click('#btn-new');
  await page.waitForSelector('#pgn-input');
  assert.deepEqual(errors, []);

  // Exercise background pre-analysis and tier-aware caching without a live account.
  const archive = 'https://api.chess.com/pub/player/test/games/2026/01';
  await page.route('https://api.chess.com/pub/**', async route => {
    const url = route.request().url();
    const json = url === archive ? { games: [{
      uuid: 'fixture', rules: 'chess', pgn: '1. f3 e5 2. g4 Qh4#',
      white: { username: 'test' }, black: { username: 'opponent' }, end_time: 1767398400,
    }] } : url.endsWith('/archives') ? { archives: [archive] } : { username: 'test' };
    await route.fulfill({ json, headers: { 'Access-Control-Allow-Origin': '*' } });
  });
  await page.click('#tab-btn-cc');
  await page.fill('#cc-user', 'test');
  await page.press('#cc-user', 'Enter');
  await page.click('#cc-sel-page');
  await page.click('#cc-analyze-sel');
  await page.waitForSelector('.cc-row.analyzed');
  await page.selectOption('#tier', 'deep');
  await page.waitForSelector('.cc-row:not(.analyzed)');
  await page.selectOption('#tier', 'fast');
  await page.click('.cc-row.analyzed .cc-game');
  await page.waitForSelector('#board cg-board');
  assert.deepEqual(errors.filter(e => !e.startsWith('Unexpected remote request: https://api.chess.com/pub/')), []);
  console.log('Browser review, replay, cancel, new game, local requests and layout checks passed.');
} finally {
  await browser?.close();
  await server.close();
}
