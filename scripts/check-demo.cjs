const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { resolve } = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const { normalizeSse } = await import('../dist/index.js');
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' });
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
      await page.waitForFunction(() => /^(Complete|Failed)/.test(document.getElementById('status').textContent));
    };
    let runs = 0;
    async function checkSamples() {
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
            assert.equal(await page.locator('#status').getAttribute('data-state'), 'complete');
            runs++;
          }
        }
      }
    }
    let edgeRuns = 0;
    async function checkReviewedInputs() {
      const frame = (value) => `data: ${JSON.stringify(value)}\n\n`;
      const tool = (functionCall) => ({ functionCall });
      const openai = (tool_calls, finish_reason = null) => frame({ choices: [{ index: 0, delta: { tool_calls }, finish_reason }] });
      const done = 'data: [DONE]\n\n';
      const cases = [
        ['anthropic', frame({ type: { toString: null } }) + readFileSync(resolve(__dirname, '../fixtures/anthropic/text.sse'), 'utf8')],
        ['gemini', frame({ candidates: [{ content: { parts: [tool({ id: 'same', name: 'weather', args: { city: 'London' } }), tool({ id: 'same', name: 'weather', args: { city: 'Paris' } })] }, finishReason: 'STOP' }] })],
        ['openai', readFileSync(resolve(__dirname, '../fixtures/openai/tool-call.sse'), 'utf8').replace(done, '')],
        ['anthropic', readFileSync(resolve(__dirname, '../fixtures/anthropic/tool-call.sse'), 'utf8').replace(/event: message_stop[\s\S]*$/, '')],
        ['openai', openai([{ index: 0, id: 'code', type: 'custom', custom: { name: 'run_code', input: 'print(1)' } }], 'tool_calls') + done],
        ['openai', openai([{ index: 0, id: 'late', function: { arguments: '{"city":' } }]) + openai([{ index: 0, function: { name: 'weather', arguments: '"Oslo"}' } }], 'tool_calls') + done],
        ['openai', openai([{ index: 0, id: 'nameless', function: { arguments: '{}' } }], 'tool_calls') + done],
        ['anthropic', frame({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'nameless' } }) + frame({ type: 'content_block_stop', index: 0 }) + frame({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }) + frame({ type: 'message_stop' })],
        ['gemini', frame({ candidates: [{ content: { parts: [tool({ id: 'nameless', args: {} })] }, finishReason: 'STOP' }] })],
      ];
      const amountStart = openai([{ index: 0, id: 'money', function: { name: 'transfer', arguments: '{"amount":1' } }]);
      const amountMiddle = openai([{ index: 0, function: { arguments: '00' } }]);
      const amountEnd = openai([{ index: 0, function: { arguments: '}' } }], 'tool_calls') + done;
      cases.push(
        ['openai', amountStart + amountMiddle.replace(/}\n\n$/, '\n\n') + amountEnd],
        ['openai', openai([{ index: 0, function: { arguments: '{}' } }]) + openai([{ index: 0, id: 'late-id', function: { name: 'weather' } }], 'tool_calls') + done],
        ['openai', openai([{ index: 0, id: 'call', function: { name: 'get_', arguments: '{}' } }]) + openai([{ index: 0, function: { name: 'weather' } }], 'tool_calls') + done],
        ['gemini', frame({ candidates: [{ content: { parts: [{ thought: true, text: 'hidden', functionCall: { name: 'secret', args: { secret: 'hidden' } } }, { text: 'visible' }] }, finishReason: 'STOP' }] })],
        ['gemini', readFileSync(resolve(__dirname, '../fixtures/gemini/text.sse'), 'utf8') + ': ping'],
      );
      for (const value of [null, 42, { city: 'Paris' }]) {
        cases.push(
          ['openai', openai([{ index: 0, id: 'call', function: { name: 'weather', arguments: value } }], 'tool_calls') + done],
          ['anthropic', frame({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call', name: 'weather' } }) + frame({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: value } }) + frame({ type: 'content_block_stop', index: 0 }) + frame({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }) + frame({ type: 'message_stop' })],
        );
      }
      for (const [provider, body] of cases) {
        const warnings = [];
        const expected = normalizeSse(provider, body, { onWarning: (message) => warnings.push(message) });
        await page.locator('#provider').selectOption(provider);
        await page.locator('#input').fill(body);
        for (const animate of [false, true]) {
          await page.locator('#animate').setChecked(animate);
          await run();
          assert.deepEqual(await result(), expected, `${provider} reviewed input, animated=${animate}`);
          assert.equal(await page.locator('#warning-text').textContent(), warnings.length ? warnings.join('\n') + '\n' : '');
          assert.equal(await page.locator('#status').getAttribute('data-state'), expected.at(-1).reason === 'error' ? 'error' : 'complete');
          edgeRuns++;
        }
      }
    }
    await checkSamples();
    await checkReviewedInputs();

    await page.locator('#provider').selectOption('openai');
    await page.locator('#animate').uncheck();
    const pasted = 'data: {"choices":[{"index":0,"delta":{"content":"<script>test</script>"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    await page.locator('#input').fill(pasted);
    await run();
    assert.deepEqual(await result(), normalizeSse('openai', pasted));
    assert.equal(await page.locator('#source').innerText(), 'Custom input');

    const regressions = [];
    await context.setOffline(false);
    await page.route('**/history-away', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Away</title><p>History regression</p>' }));
    await page.goto(new URL('/history-away', page.url()).href);
    await page.goBack({ waitUntil: 'networkidle' });
    await page.waitForTimeout(100);
    if (await page.locator('#input').inputValue() !== pasted || JSON.stringify(await result()) !== JSON.stringify(normalizeSse('openai', pasted)) || await page.locator('#source').innerText() !== 'Custom input') {
      regressions.push('Back restoration must reconcile custom input, output and source label');
    }
    await context.setOffline(true);

    await page.locator('#input').fill('data: invalid-json\n\n');
    await run();
    assert.equal(await page.locator('#warnings').isVisible(), true);
    assert.equal((await result()).at(-1).reason, 'error');
    const failedStatus = await page.locator('#status').innerText();
    const failedColor = await page.locator('#status').evaluate((element) => getComputedStyle(element).color);
    if (failedStatus !== 'Failed · 1 event' || await page.locator('#status').getAttribute('data-state') !== 'error') {
      regressions.push('Error finish must show Failed, error styling and singular event count');
    }
    await page.screenshot({ path: resolve(__dirname, '../node_modules/.cache/demo-error-desktop.png'), fullPage: true });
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
    if (await page.locator('#status').evaluate((element) => getComputedStyle(element).color) === failedColor) {
      regressions.push('Failure and success need distinct status colors');
    }
    await page.locator('#run').click();
    await page.locator('#provider').selectOption('gemini');
    await page.waitForTimeout(100);
    assert.equal(await page.locator('#output').innerText(), '');
    assert.match(await page.locator('#status').innerText(), /^Ready/);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
    await checkSamples();
    await checkReviewedInputs();
    await page.locator('#input').fill('data: invalid-json\n\n');
    await page.locator('#animate').uncheck();
    await run();
    assert.equal(await page.locator('#status').innerText(), 'Failed · 1 event');
    await page.screenshot({ path: resolve(__dirname, '../node_modules/.cache/demo-error-mobile.png'), fullPage: true });
    await page.locator('#sample').selectOption('0');
    await run();
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'Mobile layout overflows');
    await page.screenshot({ path: resolve(__dirname, '../node_modules/.cache/demo-mobile-dark.png'), fullPage: true });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.locator('#provider').selectOption('openai');
    await page.locator('#animate').check();
    await run();
    await page.locator('#output').evaluate((element) => { element.scrollTop = 0; });
    await page.screenshot({ path: resolve(__dirname, '../docs/screenshot.png'), fullPage: true });
    assert.deepEqual(errors, [], 'Browser errors');
    assert.deepEqual(regressions, [], 'Demo regressions');
    console.log(`PASS: ${runs} fixture runs (9 samples × 2 modes × desktop/mobile), ${edgeRuns} reviewed edge runs, Back restoration, error status/style/count, pasted/malformed/empty input, cancellation/restart, offline, mobile/dark; no browser errors. Screenshot: docs/screenshot.png`);
  } finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
