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

describe.each(PROVIDERS)("%s fixtures", (provider) => {
  describe.each(["text", "tool-call"] as const)("%s", (name) => {
    const body = fixture(provider, name);

    it("normalises to the expected events without warnings", () => {
      const { warnings, options } = warningsOf();
      expect(normalizeSse(provider, body, options)).toEqual(expected[provider][name]);
      expect(warnings).toEqual([]);
    });

    it("gives identical events however the byte stream is chunked", async () => {
      for (const size of [1, 2, 3, 7, 64]) {
        expect(await collect(provider, chunkBytes(body, size))).toEqual(expected[provider][name]);
      }
    });

    it("gives identical events with CRLF line endings", () => {
      expect(normalizeSse(provider, body.replace(/\n/g, "\r\n"))).toEqual(expected[provider][name]);
    });

    it("emits exactly one finish event, last", () => {
      const events = normalizeSse(provider, body);
      expect(events.filter((e) => e.type === "finish")).toHaveLength(1);
      expect(events.at(-1)?.type).toBe("finish");
    });
  });
});
