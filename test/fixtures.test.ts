import { describe, expect, it } from "vitest";
import { normalizeSse, PROVIDERS, type NormalizedEvent, type Provider } from "../src/index.js";
import { chunkBytes, collect, fixture, warningsOf } from "./helpers.js";

const WEATHER_ARGS = { city: "Budapest", unit: "celsius" };

const expected: Record<Provider, Record<"text" | "tool-call", NormalizedEvent[]>> = {
  openai: {
    text: [
      { type: "text-delta", text: '"Good morning"' },
      { type: "text-delta", text: " in Hungarian is " },
      { type: "text-delta", text: '"Jó reggelt".' },
      { type: "finish", reason: "stop", usage: { inputTokens: 18, outputTokens: 11 } },
    ],
    "tool-call": [
      { type: "tool-call-start", id: "call_demo_weather_1", name: "get_weather" },
      { type: "tool-call-delta", id: "call_demo_weather_1", argsDelta: '{"ci' },
      { type: "tool-call-delta", id: "call_demo_weather_1", argsDelta: 'ty": "Bud' },
      { type: "tool-call-delta", id: "call_demo_weather_1", argsDelta: 'apest", "un' },
      { type: "tool-call-delta", id: "call_demo_weather_1", argsDelta: 'it": "cel' },
      { type: "tool-call-delta", id: "call_demo_weather_1", argsDelta: 'sius"}' },
      { type: "tool-call-end", id: "call_demo_weather_1", args: WEATHER_ARGS },
      { type: "finish", reason: "tool-calls", usage: { inputTokens: 64, outputTokens: 19 } },
    ],
  },
  anthropic: {
    text: [
      { type: "text-delta", text: '"Good morning"' },
      { type: "text-delta", text: " in Hungarian is " },
      { type: "text-delta", text: '"Jó reggelt".' },
      { type: "finish", reason: "stop", usage: { inputTokens: 17, outputTokens: 12 } },
    ],
    "tool-call": [
      { type: "text-delta", text: "Let me check the weather." },
      { type: "tool-call-start", id: "toolu_demo_weather_1", name: "get_weather" },
      { type: "tool-call-delta", id: "toolu_demo_weather_1", argsDelta: '{"city": ' },
      { type: "tool-call-delta", id: "toolu_demo_weather_1", argsDelta: '"Budapest"' },
      { type: "tool-call-delta", id: "toolu_demo_weather_1", argsDelta: ', "unit": "cel' },
      { type: "tool-call-delta", id: "toolu_demo_weather_1", argsDelta: 'sius"}' },
      { type: "tool-call-end", id: "toolu_demo_weather_1", args: WEATHER_ARGS },
      { type: "finish", reason: "tool-calls", usage: { inputTokens: 402, outputTokens: 71 } },
    ],
  },
  gemini: {
    text: [
      { type: "text-delta", text: '"Good morning" in' },
      { type: "text-delta", text: ' Hungarian is "Jó reggelt".' },
      { type: "finish", reason: "stop", usage: { inputTokens: 9, outputTokens: 12 } },
    ],
    "tool-call": [
      { type: "tool-call-start", id: "gemini_call_0", name: "get_weather" },
      { type: "tool-call-delta", id: "gemini_call_0", argsDelta: '{"city":"Budapest","unit":"celsius"}' },
      { type: "tool-call-end", id: "gemini_call_0", args: WEATHER_ARGS },
      { type: "finish", reason: "tool-calls", usage: { inputTokens: 58, outputTokens: 18 } },
    ],
  },
};

const extras: Array<[Provider, string, NormalizedEvent[]]> = [
  ["anthropic", "server-tool", [
    // server_tool_use and web_search_tool_result blocks are skipped; only the answer text surfaces.
    { type: "text-delta", text: "It is cloudy in Budapest today." },
    { type: "finish", reason: "stop", usage: { inputTokens: 2140, outputTokens: 45 } },
  ]],
  ["openai", "refusal", [
    { type: "text-delta", text: "I'm sorry, I can't " },
    { type: "text-delta", text: "help with that." },
    { type: "finish", reason: "content-filter" },
  ]],
  ["openai", "legacy-function-call", [
    { type: "tool-call-start", id: "function_call", name: "get_weather" },
    { type: "tool-call-delta", id: "function_call", argsDelta: '{"city": "Buda' },
    { type: "tool-call-delta", id: "function_call", argsDelta: 'pest"}' },
    { type: "tool-call-end", id: "function_call", args: { city: "Budapest" } },
    { type: "finish", reason: "tool-calls" },
  ]],
];

const cases: Array<[Provider, string, NormalizedEvent[]]> = [
  ...PROVIDERS.flatMap((p) => (["text", "tool-call"] as const).map((n): [Provider, string, NormalizedEvent[]] => [p, n, expected[p][n]])),
  ...extras,
];

describe.each(cases)("%s/%s fixture", (provider, name, events) => {
  const body = fixture(provider, name);

  it("normalises to the expected events without warnings, even in strict mode", () => {
    const { warnings, options } = warningsOf();
    expect(normalizeSse(provider, body, options)).toEqual(events);
    expect(warnings).toEqual([]);
    expect(normalizeSse(provider, body, { strict: true })).toEqual(events);
  });

  it("gives identical events however the byte stream is chunked", async () => {
    for (const size of [1, 2, 3, 7, 64]) {
      expect(await collect(provider, chunkBytes(body, size))).toEqual(events);
    }
  });

  it("gives identical events with CRLF line endings", () => {
    expect(normalizeSse(provider, body.replace(/\n/g, "\r\n"))).toEqual(events);
  });
});
