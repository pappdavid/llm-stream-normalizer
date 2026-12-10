import { createNormalizer, normalizeSse } from '../src/index.ts';
import openaiText from '../fixtures/openai/text.sse';
import openaiTool from '../fixtures/openai/tool-call.sse';
import openaiRefusal from '../fixtures/openai/refusal.sse';
import openaiLegacy from '../fixtures/openai/legacy-function-call.sse';
import anthropicText from '../fixtures/anthropic/text.sse';
import anthropicTool from '../fixtures/anthropic/tool-call.sse';
import anthropicServer from '../fixtures/anthropic/server-tool.sse';
import geminiText from '../fixtures/gemini/text.sse';
import geminiTool from '../fixtures/gemini/tool-call.sse';

const samples = {
  openai: [['Tool call', openaiTool], ['Text', openaiText], ['Refusal', openaiRefusal], ['Legacy function call', openaiLegacy]],
  anthropic: [['Tool call', anthropicTool], ['Text', anthropicText], ['Server tool (filtered)', anthropicServer]],
  gemini: [['Tool call', geminiTool], ['Text', geminiText]],
};
const $ = (id) => document.getElementById(id);
const provider = $('provider');
const sample = $('sample');
const input = $('input');
const output = $('output');
let timer;
let eventCount = 0;
let finishReason;

function stop(message = 'Stopped · run again to restart', state = 'ready') {
  clearTimeout(timer);
  $('run').disabled = false;
  $('stop').disabled = true;
  $('status').textContent = message;
  $('status').dataset.state = state;
}

function reset() {
  stop('Ready · run to normalize');
  output.textContent = '';
  eventCount = 0;
  finishReason = undefined;
  $('count').textContent = '0 events';
  $('warnings').hidden = true;
  $('warning-text').textContent = '';
  progress(0, input.value.length);
}

function progress(fed, total) {
  $('progress').textContent = `${fed.toLocaleString()} / ${total.toLocaleString()} characters fed`;
  $('meter').max = total || 1;
  $('meter').value = fed;
}

function append(events) {
  if (!events.length) return;
  output.append(document.createTextNode(events.map((event) => JSON.stringify(event)).join('\n') + '\n'));
  eventCount += events.length;
  for (const event of events) {
    if (event.type === 'finish') finishReason = event.reason;
  }
  $('count').textContent = `${eventCount} ${eventCount === 1 ? 'event' : 'events'}`;
  output.scrollTop = output.scrollHeight;
}

function run() {
  reset();
  const body = input.value;
  if (!body.trim()) {
    $('status').textContent = 'Paste an SSE stream first';
    return;
  }
  $('run').disabled = true;
  $('stop').disabled = false;
  $('status').textContent = 'Streaming · 64-character chunks';
  const options = { onWarning(message) {
    $('warnings').hidden = false;
    $('warning-text').append(document.createTextNode(message + '\n'));
  } };
  function complete() {
    const failed = finishReason === 'error';
    stop(`${failed ? 'Failed' : 'Complete'} · ${$('count').textContent}`, failed ? 'error' : 'complete');
  }
  function failed(error) {
    stop('Could not normalize input', 'error');
    $('warnings').hidden = false;
    $('warning-text').append(document.createTextNode(String(error)));
  }
  try {
    if (!$('animate').checked) {
      append(normalizeSse(provider.value, body, options));
      progress(body.length, body.length);
      complete();
      return;
    }
    const normalizer = createNormalizer(provider.value, options);
    let offset = 0;
    function tick() {
      try {
        const chunk = body.slice(offset, offset + 64);
        offset += chunk.length;
        append(normalizer.push(chunk));
        progress(offset, body.length);
        if (normalizer.finished || offset === body.length) {
          append(normalizer.end());
          complete();
        } else {
          timer = setTimeout(tick, 25);
        }
      } catch (error) { failed(error); }
    }
    tick();
  } catch (error) { failed(error); }
}

function loadSample() {
  input.value = samples[provider.value][Number(sample.value)][1];
  $('source').textContent = 'Synthetic fixture';
  reset();
}

provider.addEventListener('change', () => {
  sample.replaceChildren(...samples[provider.value].map(([label], index) => new Option(label, index)));
  loadSample();
});
sample.addEventListener('change', loadSample);
input.addEventListener('input', () => {
  reset();
  $('source').textContent = 'Custom input';
});
$('animate').addEventListener('change', () => stop('Ready · run with the selected playback mode'));
$('run').addEventListener('click', run);
$('stop').addEventListener('click', () => stop());
provider.dispatchEvent(new Event('change'));
// Render the first fixture immediately; subsequent runs use the selected playback mode.
$('animate').checked = false;
run();
$('animate').checked = !matchMedia('(prefers-reduced-motion: reduce)').matches;

addEventListener('pageshow', () => {
  // Form values are restored after pageshow without firing input or change events.
  setTimeout(() => {
    const selected = sample.value;
    sample.replaceChildren(...samples[provider.value].map(([label], index) => new Option(label, index)));
    sample.value = samples[provider.value][Number(selected)] ? selected : '0';
    const fixture = samples[provider.value][Number(sample.value)][1].replace(/\r\n?/g, '\n');
    $('source').textContent = input.value === fixture ? 'Synthetic fixture' : 'Custom input';
    const animate = $('animate').checked;
    $('animate').checked = false;
    run();
    $('animate').checked = animate;
  }, 0);
});
