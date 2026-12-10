import { describe, expect, it } from "vitest";
import { normalizeSse, normalizeStream, NormalizeError, type NormalizedEvent, type Provider } from "../src/index.js";

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const choice = (delta: unknown, finish_reason: string | null = null, index: unknown = 0) => ({ index, delta, finish_reason });
const fragment = (args: string) => ({ index: 0, function: { arguments: args } });
const openai = (delta: unknown, reason: string | null = null) => frame({ choices: [choice(delta, reason)] });
const toolDelta = (args: string) => ({ tool_calls: [fragment(args)] });
const done = 'data: [DONE]\n\n';
const start = openai({ tool_calls: [{ index: 0, id: 'money', function: { name: 'transfer', arguments: '{"amount":1' } }] });
const tail = openai(toolDelta('}'), 'tool_calls') + done;
const anthropicStart = frame({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'money', name: 'transfer' } });
const anthropicDelta = (args: string, index: unknown = 0) => ({ type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: args } });
const anthropicTail = frame(anthropicDelta('}')) + frame({ type: 'content_block_stop', index: 0 }) +
  frame({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }) + frame({ type: 'message_stop' });
const ends = (events: NormalizedEvent[]) => events.filter((event) => event.type === 'tool-call-end');

async function streamed(provider: Provider, body: string, strict: boolean, warnings: string[] = []) {
  const bytes = new TextEncoder().encode(body);
  async function* chunks() {
    for (let at = 0; at < bytes.length; at += 7) yield bytes.slice(at, at + 7);
  }
  const events: NormalizedEvent[] = [];
  for await (const event of normalizeStream(provider, chunks(), { strict, onWarning: (message) => warnings.push(message) })) events.push(event);
  return events;
}

const discarded: { label: string; provider: Provider; body: string }[] = [
  ...[
    { label: 'choices object', chunk: { choices: choice(toolDelta('00')) } },
    { label: 'non-object choice', chunk: { choices: [[choice(toolDelta('00'))]] } },
    { label: 'invalid choice index', chunk: { choices: [choice(toolDelta('00'), null, '0')] } },
    { label: 'delta array', chunk: { choices: [choice([toolDelta('00')])] } },
    { label: 'tool_calls object', chunk: { choices: [choice({ tool_calls: fragment('00') })] } },
    { label: 'non-object tool fragment', chunk: { choices: [choice({ tool_calls: [[fragment('00')]] })] } },
    { label: 'invalid tool index', chunk: { choices: [choice({ tool_calls: [{ ...fragment('00'), index: '0' }] })] } },
    { label: 'function array', chunk: { choices: [choice({ tool_calls: [{ index: 0, function: [{ arguments: '00' }] }] })] } },
    { label: 'legacy function array', chunk: { choices: [choice({ function_call: [{ arguments: '00' }] })] } },
  ].map(({ label, chunk }) => ({ label, provider: 'openai' as const, body: start + frame(chunk) + tail })),
  ...[
    { label: 'invalid block index', chunk: anthropicDelta('00', '0') },
    { label: 'unstarted block', chunk: anthropicDelta('00', 1) },
    { label: 'delta array', chunk: { type: 'content_block_delta', index: 0, delta: [anthropicDelta('00').delta] } },
  ].map(({ label, chunk }) => ({ label, provider: 'anthropic' as const,
    body: anthropicStart + frame(anthropicDelta('{"amount":1')) + frame(chunk) + anthropicTail })),
];

describe('discarded argument data cannot complete a different call', () => {
  it.each(['openai', 'anthropic'] as const)('%s valid control preserves amount 100', async (provider) => {
    const body = provider === 'openai' ? start + openai(toolDelta('00')) + tail
      : anthropicStart + frame(anthropicDelta('{"amount":1')) + frame(anthropicDelta('00')) + anthropicTail;
    for (const strict of [false, true]) {
      const events = normalizeSse(provider, body, { strict });
      expect(ends(events)).toEqual([{ type: 'tool-call-end', id: 'money', args: { amount: 100 } }]);
      expect(await streamed(provider, body, strict)).toEqual(events);
    }
  });

  it.each(discarded)('$provider: $label fails instead of returning amount 1', async ({ provider, body }) => {
    const warnings: string[] = [];
    const events = normalizeSse(provider, body, { onWarning: (message) => warnings.push(message) });
    expect(ends(events)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ type: 'finish', reason: 'error' });
    expect(warnings.length).toBeGreaterThan(0);
    const streamWarnings: string[] = [];
    expect(await streamed(provider, body, false, streamWarnings)).toEqual(events);
    expect(streamWarnings).toEqual(warnings);
    expect(() => normalizeSse(provider, body, { strict: true })).toThrow(NormalizeError);
    await expect(streamed(provider, body, true)).rejects.toThrow(NormalizeError);
  });

  it('does not complete a call after discarding a post-close fragment', async () => {
    const body = start + openai(toolDelta('}'), 'tool_calls') + openai(toolDelta('00')) + done;
    const warnings: string[] = [];
    const events = normalizeSse('openai', body, { onWarning: (message) => warnings.push(message) });
    expect(ends(events)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ reason: 'error' });
    expect(warnings).toEqual([expect.stringContaining('unknown tool call')]);
    expect(await streamed('openai', body, false)).toEqual(events);
    expect(() => normalizeSse('openai', body, { strict: true })).toThrow(NormalizeError);
    await expect(streamed('openai', body, true)).rejects.toThrow(NormalizeError);
  });
});

describe('unsuccessful finish reasons cannot resurrect tools', () => {
  it.each(['length', 'content_filter'] as const)('OpenAI %s remains final after later successful reasons', async (reason) => {
    const closed = start + openai(toolDelta('}'), reason);
    for (const later of ['', openai({}, 'tool_calls'), openai({}, 'stop'), openai({}, 'tool_calls') + openai({}, 'stop')]) {
      for (const strict of [false, true]) {
        const warnings: string[] = [];
        const body = closed + later + done;
        const events = normalizeSse('openai', body, { strict, onWarning: (message) => warnings.push(message) });
        expect(ends(events)).toEqual([]);
        expect(events.at(-1)).toEqual({ type: 'finish', reason: reason === 'length' ? 'length' : 'content-filter' });
        expect(warnings).toEqual([]);
        expect(await streamed('openai', body, strict)).toEqual(events);
      }
    }
  });
});
