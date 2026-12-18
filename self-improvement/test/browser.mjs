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
    for (const [width, height] of [[320, 575], [360, 640], [390, 844], [667, 375], [1024, 768], [1366, 768]]) {
      await page.setViewportSize({ width, height });
      // Check the transition as well as the rounded size Chessground
      // computes in its ResizeObserver callback.
      const sizes = await page.evaluate(async () => {
        const initial = document.documentElement.scrollWidth;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const board = document.querySelector('.screen:not(.hidden) .board');
        const bounds = board.querySelector('cg-board').getBoundingClientRect();
        return { initial, settled: document.documentElement.scrollWidth,
          available: board.clientWidth, board: bounds.width, height: bounds.height };
      });
      assert.equal(sizes.initial, width);
      assert.equal(sizes.settled, width);
      assert.ok(sizes.board <= sizes.available + 1 && sizes.board >= sizes.available - 8, JSON.stringify(sizes));
      assert.ok(Math.abs(sizes.board - sizes.height) < 1, JSON.stringify(sizes));
    }
  };
  await page.goto(new URL('app.html', url).href);
  await page.waitForSelector('#sample-board cg-board');
  await checkWidths();
  await page.click('#show-settings');
  await page.click('input[value="slate"]');
  await page.click('#coords');
  await page.keyboard.press('Escape');
  await page.reload();
  await page.waitForSelector('body[data-theme="slate"] #sample-board cg-board');
  assert.equal(await page.locator('#sample-board coords').count(), 0);
  await page.click('#show-settings');
  await page.click('#coords');
  await page.click('input[value="sage"]');
  await page.keyboard.press('Escape');
  await page.waitForSelector('#sample-board coords');
  await page.click('#sample-next');
  assert.match(await page.innerText('#sample-state'), /Qxf7#/);
  await page.click('#analyze-btn');
  assert.equal(await page.isVisible('#input-error'), true);

  await page.fill('#pgn-input', '1. f3 e5 2. g4 Qh4#');
  await page.waitForFunction(() => document.querySelector('#preview-tag').textContent === 'Preview');
  assert.match(await page.innerText('#sample-state'), /Qh4#/);
  await page.selectOption('#tier', 'deep');
  await page.click('#analyze-btn');
  await page.click('#progress-cancel');
  await page.selectOption('#tier', 'fast');
  await page.click('#sample-review');
  await page.waitForSelector('#board cg-board', { timeout: 60000 });
  assert.match(await page.innerText('#coach .reason'), /bishop on c4/i);
  assert.match(await page.innerText('#coach .alternative'), /Qe7/);
  // Cancel an in-flight check, then repeat it without leaving the review.
  await page.click('#deeper');
  assert.equal(await page.innerText('#deeper'), 'Cancel check');
  await page.click('#deeper');
  await page.click('#deeper');
  await page.waitForSelector('.comparison', { timeout: 60000 });
  assert.match(await page.innerText('#coach .reason'), /Qxf7#/);
  await page.click('#deeper');
  await page.click('[aria-controls="moments"]');
  await page.click('#moments .practice-start:has-text("Black")');
  await page.waitForSelector('#board.orientation-black');
  assert.equal(await page.isVisible('#eval-bar'), false);
  assert.doesNotMatch(await page.innerText('#coach'), /Qe7/);
  await page.click('.practice-hint summary');
  assert.match(await page.innerText('.practice-hint'), /f7/);
  await page.click('#live-back');
  await page.click('#btn-flip');
  await page.waitForSelector('#board.orientation-white');
  await page.click('#moments button:last-child');
  assert.match(await page.innerText('#coach'), /Qxf7#/);
  await page.click('#turning-point');
  await page.click('[aria-controls="stats"]');
  assert.match(await page.innerText('#stats'), /Accuracy/);
  await page.click('[aria-controls="moves"]');
  await page.click('.var-chip:has-text("Test")');
  await page.keyboard.press('ArrowRight');
  assert.match(await page.innerText('#coach'), /Qe7/);
  await page.keyboard.press('Escape');
  await checkWidths();
  await page.click('.cta-refutation');
  await page.keyboard.press('ArrowRight');
  assert.match(await page.innerText('#coach'), /checkmate/i);
  await page.click('.flight-map button:has-text("f7")');
  assert.match(await page.innerText('.flight-map'), /bishop on c4 covers f7/);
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
  await page.click('#retry');
  assert.match(await page.innerText('#coach'), /Black to move/);
  for (const [file, rank] of [[3, 0], [4, 1]]) {
    await board.click({ position: { x: (file + .5) * rect.width / 8, y: (rank + .5) * rect.height / 8 } });
  }
  await page.waitForSelector('.live-tag');
  assert.match(await page.innerText('#coach .verdict-row'), /Qe7/);
  assert.match(await page.innerText('.retry-result'), /no longer mate.*Qxf7/);
  await page.click('#live-back');
  await page.click('#btn-flip');
  await page.waitForSelector('#board.orientation-black');
  await page.click('#nav-input');
  await page.click('#analyze-btn');
  await page.waitForSelector('#board cg-board', { timeout: 60000 });
  assert.match(await page.innerText('#coach'), /Qh4#/);
  await page.click('#nav-input');
  await page.click('#nav-review');
  assert.match(await page.innerText('#coach'), /Qh4#/);
  await page.click('#nav-input');
  await page.fill('#pgn-input', '[FEN "7k/P7/8/8/8/8/8/4K3 w - - 0 1"]\n\n1. a8=Q+');
  await page.click('#analyze-btn');
  await page.waitForSelector('#board cg-board', { timeout: 60000 });
  await page.click('#btn-start');
  for (const choice of ['Cancel', 'Knight']) {
    for (const rank of [1, 0]) {
      await board.click({ position: { x: rect.width / 16, y: (rank + .5) * rect.height / 8 } });
    }
    await page.getByRole('button', { name: choice, exact: true }).click();
    await page.waitForSelector('#promotion-dialog', { state: 'detached' });
  }
  await page.waitForSelector('.live-tag');
  assert.match(await page.innerText('#coach .verdict-row'), /a8=N/);
  await page.click('#nav-input');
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
  // Reduced motion holds a readable final frame. Playback and seeking
  // remain available by request, even on the narrowest phone layout.
  await page.setViewportSize({ width: 320, height: 575 });
  await page.goto(new URL('frontend/landing/?perf=min', url).href);
  const stage = page.locator('#n2rStage');
  await stage.scrollIntoViewIfNeeded();
  const controls = page.locator('.cv-stage .demo-controls');
  await controls.waitFor();
  const slider = controls.locator('input');
  await slider.press('End');
  assert.match(await stage.locator('.proof-copy').innerText(), /queen from e7/i);
  assert.equal(await stage.locator('.proof-board piece').count(), 32);
  assert.equal(await controls.locator('a').getAttribute('href'),
    'https://vscode.dev/github/MalikAhed/stockthink/blob/main/backend/src/analyze.ts');
  await slider.press('Home');
  await page.waitForFunction(() => document.querySelector('.demo-proof').style.opacity === '0');
  await page.waitForFunction(() => Array.from(document.querySelectorAll('.workbench img')).every(img => img.naturalWidth > 0));
  assert.equal(await page.locator('.demo-controls').count(), 5);
  assert.ok(await controls.evaluate(el => el.scrollWidth <= el.clientWidth + 1));
  assert.deepEqual(errors.filter(e => !e.startsWith('Unexpected remote request: https://api.chess.com/pub/')), []);
  console.log('Browser review, practice, replay, cancel, new game, local requests, demos and layout checks passed.');
} finally {
  await browser?.close();
  await server.close();
}
