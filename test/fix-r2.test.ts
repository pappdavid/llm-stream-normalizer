import { describe, expect, it } from "vitest";
import { createNormalizer, normalizeSse, NormalizeError, type NormalizedEvent } from "../src/index.js";
import { fixture } from "./helpers.js";

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const openai = (fn: object, id?: string, finish_reason: string | null = null) =>
  frame({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id, function: fn }] }, finish_reason }] });
const done = 'data: [DONE]\n\n';
const ends = (events: NormalizedEvent[]) => events.filter((event) => event.type === 'tool-call-end');

describe('fix round 2', () => {
  it.each(['openai', 'anthropic', 'gemini'] as const)('%s never completes tools after a damaged data payload', (provider) => {
    const body = fixture(provider, 'tool-call');
    const frames = body.split('\n\n');
    for (const at of [0, 2, frames.length - 2]) {
      const damaged = [...frames.slice(0, at), 'data: {broken', ...frames.slice(at)].join('\n\n');
      const warnings: string[] = [];
      const events = normalizeSse(provider, damaged, { onWarning: (message) => warnings.push(message) });
      expect(ends(events)).toEqual([]);
      expect(events.at(-1)).toMatchObject({ reason: 'error' });
      expect(warnings).toHaveLength(1);
      expect(() => normalizeSse(provider, damaged, { strict: true })).toThrow(NormalizeError);
    }
  });

  it('does not turn a missing argument fragment into a different valid amount', () => {
    const middle = openai({ arguments: '00' });
    const start = openai({ name: 'transfer', arguments: '{"amount":1' }, 'money');
    const tail = openai({ arguments: '}' }, undefined, 'tool_calls') + done;
    expect(ends(normalizeSse('openai', start + middle + tail))[0]).toMatchObject({ args: { amount: 100 } });
    const damaged = start + middle.replace(/}\n\n$/, '\n\n') + tail;
    const n = createNormalizer('openai');
    const events = [...damaged].flatMap((character) => n.push(character));
    events.push(...n.end());
    expect(ends(events)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ reason: 'error' });
  });

  it.each(['openai', 'anthropic'] as const)('%s rejects non-string argument fragments', (provider) => {
    for (const value of [null, 42, { city: 'Paris' }, [], true]) {
      const body = provider === 'openai'
        ? openai({ name: 'weather', arguments: value }, 'call', 'tool_calls') + done
        : frame({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'call', name: 'weather' } }) +
          frame({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: value } }) +
          frame({ type: 'content_block_stop', index: 0 }) + frame({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }) + frame({ type: 'message_stop' });
      const warnings: string[] = [];
      const events = normalizeSse(provider, body, { onWarning: (message) => warnings.push(message) });
      expect(ends(events)).toEqual([]);
      expect(events.at(-1)).toMatchObject({ reason: 'error' });
      expect(warnings).toEqual([expect.stringContaining('must be a string')]);
      expect(() => normalizeSse(provider, body, { strict: true })).toThrow(NormalizeError);
    }
  });

  it.each([
    { label: 'late supplied ID', first: { arguments: '{}' }, id: undefined, second: { name: 'weather' }, nextId: 'real_id' },
    { label: 'fragmented name', first: { name: 'get_', arguments: '{}' }, id: 'call', second: { name: 'weather' }, nextId: 'call' },
  ])('explicitly rejects unsupported OpenAI identity changes: $label', ({ first, id, second, nextId }) => {
    const body = openai(first, id) + openai(second, nextId, 'tool_calls') + done;
    const warnings: string[] = [];
    const events = normalizeSse('openai', body, { onWarning: (message) => warnings.push(message) });
    expect(ends(events)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ reason: 'error' });
    expect(warnings).toHaveLength(1);
    expect(() => normalizeSse('openai', body, { strict: true })).toThrow(NormalizeError);
  });

  it.each([false, true])('filters the entire Gemini thought part (strict=%s)', (strict) => {
    const body = frame({ candidates: [{ content: { parts: [
      { thought: true, text: 'hidden', functionCall: { name: 'secret', args: { secret: 'hidden' } } },
      { text: 'visible' },
    ] }, finishReason: 'STOP' }] });
    expect(normalizeSse('gemini', body, { strict })).toEqual([
      { type: 'text-delta', text: 'visible' }, { type: 'finish', reason: 'stop' },
    ]);
  });

  it.each([': ping', 'id: 7', 'retry: 100', 'event: ping', 'unknown: ignored'])('ignores a trailing non-data SSE line: %s', (suffix) => {
    const body = fixture('gemini', 'text');
    expect(normalizeSse('gemini', body + suffix, { strict: true })).toEqual(normalizeSse('gemini', body, { strict: true }));
    expect(() => normalizeSse('gemini', body + 'data: {}', { strict: true })).toThrow(/incomplete SSE/);
    expect(() => normalizeSse('gemini', body + 'data: {}\n' + suffix, { strict: true })).toThrow(/incomplete SSE/);
  });
});
