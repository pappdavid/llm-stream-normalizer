const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const { normalizeSse } = await import('../dist/index.js');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 980 }, colorScheme: 'light' });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    page.on('requestfailed', (request) => errors.push(request.url() + ': ' + request.failure().errorText));
    page.on('response', (response) => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
    await page.goto(process.env.DEMO_URL || 'http://127.0.0.1:8000/', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Complete'));
    await context.setOffline(true);

    const files = {
      openai: ['tool-call', 'text', 'refusal', 'legacy-function-call'],
      anthropic: ['tool-call', 'text', 'server-tool'],
      gemini: ['tool-call', 'text'],
    };
    const result = async () => (await page.locator('#output').innerText()).trim().split('\n').filter(Boolean).map(JSON.parse);
    const run = async () => {
      await page.locator('#run').click();
      await page.waitForFunction(() => document.getElementById('status').textContent.startsWith('Complete'));
    };
    let runs = 0;
    for (const [provider, fixtures] of Object.entries(files)) {
      assert.equal(readdirSync(resolve(__dirname, '../fixtures', provider)).filter((file) => file.endsWith('.sse')).length, fixtures.length);
      await page.locator('#provider').selectOption(provider);
      assert.equal(await page.locator('#sample option').count(), fixtures.length);
      for (const [index, fixture] of fixtures.entries()) {
        await page.locator('#sample').selectOption(String(index));
        const body = readFileSync(resolve(__dirname, '../fixtures', provider, fixture + '.sse'), 'utf8');
        // Textarea values normalize CRLF to LF, as browsers do for pasted text.
        assert.equal(await page.locator('#input').inputValue(), body.replace(/\r\n?/g, '\n'));
        const expected = normalizeSse(provider, body);
        for (const animate of [false, true]) {
          await page.locator('#animate').setChecked(animate);
          await run();
          assert.deepEqual(await result(), expected, `${provider}/${fixture}, animated=${animate}`);
          assert.equal(await page.locator('#warnings').isVisible(), false);
          runs++;
        }
      }
    }

    await page.locator('#provider').selectOption('openai');
    await page.locator('#animate').uncheck();
    const pasted = 'data: {"choices":[{"index":0,"delta":{"content":"<script>test</script>"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    await page.locator('#input').fill(pasted);
    await run();
    assert.deepEqual(await result(), normalizeSse('openai', pasted));
    assert.equal(await page.locator('#source').innerText(), 'Custom input');

    await page.locator('#input').fill('data: invalid-json\n\n');
    await run();
    assert.equal(await page.locator('#warnings').isVisible(), true);
    assert.equal((await result()).at(-1).reason, 'error');
    await page.locator('#input').fill('');
    await page.locator('#run').click();
    assert.equal(await page.locator('#status').innerText(), 'Paste an SSE stream first');

    await page.locator('#sample').selectOption('0');
    await page.locator('#animate').check();
    await page.locator('#run').click();
    await page.locator('#stop').click();
    const stopped = await page.locator('#output').innerText();
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#output').innerText(), stopped);
    assert.match(await page.locator('#status').innerText(), /^Stopped/);
    await run();
    await page.locator('#run').click();
    await page.locator('#provider').selectOption('gemini');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#output').innerText(), '');
    assert.match(await page.locator('#status').innerText(), /^Ready/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await page.locator('#animate').uncheck();
    await run();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Mobile layout overflows');
    await page.screenshot({ path: resolve(__dirname, '../node_modules/.cache/demo-mobile-dark.png'), fullPage: true });

    await page.setViewportSize({ width: 1280, height: 980 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.locator('#provider').selectOption('openai');
    await page.locator('#animate').check();
    await run();
    await page.locator('#output').evaluate((element) => { element.scrollTop = 0; });
    await page.screenshot({ path: resolve(__dirname, '../docs/screenshot.png'), fullPage: true });
    assert.deepEqual(errors, [], 'Browser errors');
    console.log(`PASS: ${runs} fixture runs (9 samples × 2 modes), pasted/malformed/empty input, cancellation/restart, offline, mobile/dark; no browser errors. Screenshot: docs/screenshot.png`);
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
