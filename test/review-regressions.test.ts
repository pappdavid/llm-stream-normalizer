import { describe, expect, it } from "vitest";
import {
  createNormalizer, normalizeSse, normalizeStream, NormalizeError,
  type NormalizedEvent, type Provider,
} from "../src/index.js";
import { fixture } from "./helpers.js";

const frame = (value: unknown) => `data: ${JSON.stringify(value)}\n\n`;
const openai = (tool_calls: unknown[], finish_reason: string | null = null) =>
  frame({ choices: [{ index: 0, delta: { tool_calls }, finish_reason }] });
const ends = (events: NormalizedEvent[]) => events.filter((event) => event.type === "tool-call-end");
type Call = { id?: string; name?: string | undefined; args?: unknown };

function calls(provider: Provider, values: Call[]): string {
  switch (provider) {
    case "openai":
      return openai(values.map(({ id, name, args }, index) => ({
        index, id, function: { name, arguments: JSON.stringify(args ?? {}) },
      })), "tool_calls") + "data: [DONE]\n\n";
    case "anthropic":
      return values.map(({ id, name, args }, index) =>
        frame({ type: "content_block_start", index, content_block: { type: "tool_use", id, name } }) +
        frame({ type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(args ?? {}) } }) +
        frame({ type: "content_block_stop", index }),
      ).join("") + frame({ type: "message_delta", delta: { stop_reason: "tool_use" } }) + frame({ type: "message_stop" });
    case "gemini":
      return frame({ candidates: [{ content: { parts: values.map((functionCall) => ({ functionCall })) }, finishReason: "STOP" }] });
  }
}

async function drain(source: AsyncIterable<NormalizedEvent>, events: NormalizedEvent[] = []) {
  for await (const event of source) events.push(event);
  return events;
}

describe("review regressions", () => {
  it.each([{ toString: null }, [], null, 42].map((type) => ({ type })))(
    "validates Anthropic event type $type without coercion", ({ type }) => {
      const warnings: string[] = [];
      const body = frame({ type }) + fixture("anthropic", "text");
      const events = normalizeSse("anthropic", body, { onWarning: (message) => warnings.push(message) });
      expect(events.at(-1)).toMatchObject({ reason: "stop" });
      expect(warnings).toEqual(["Anthropic event type must be a string"]);
      expect(() => normalizeSse("anthropic", body, { strict: true })).toThrow(NormalizeError);
    },
  );

  it.each(["toString", "constructor", "__proto__", "nonexistent"])("rejects unknown runtime provider %s immediately", (provider) => {
    expect(() => createNormalizer(provider as Provider)).toThrow(`unknown provider: ${provider}`);
  });

  it.each(["openai", "anthropic", "gemini"] as const)("%s rejects duplicate tool IDs before overwriting state", (provider) => {
    const body = calls(provider, [
      { id: "same", name: "weather", args: { city: "London" } },
      { id: "same", name: "weather", args: { city: "Paris" } },
    ]);
    const warnings: string[] = [];
    const events = normalizeSse(provider, body, { onWarning: (message) => warnings.push(message) });
    expect(warnings).toEqual(["duplicate tool call id same"]);
    expect(events.filter((event) => event.type === "tool-call-start")).toHaveLength(1);
    expect(ends(events)).toEqual([]);
    expect(events.at(-1)).toMatchObject({ reason: "error" });
    expect(() => normalizeSse(provider, body, { strict: true })).toThrow(/duplicate tool call id/);
  });

  it.each([
    ["openai", "call_1"], ["anthropic", "toolu_1"], ["gemini", "gemini_call_1"],
  ] as const)("%s generates distinct IDs when supplied IDs use the generated namespace", (provider, id) => {
    const events = normalizeSse(provider, calls(provider, [
      { id, name: "a", args: { n: 1 } }, { name: "b", args: { n: 2 } },
    ]), { strict: true });
    const starts = events.filter((event) => event.type === "tool-call-start");
    expect(new Set(starts.map((event) => event.id)).size).toBe(2);
    expect(ends(events).map((event) => event.args)).toEqual([{ n: 1 }, { n: 2 }]);
  });

  it.each(["openai", "anthropic"] as const)("%s waits for the terminal before reporting a closed call", async (provider) => {
    const body = fixture(provider, "tool-call");
    const terminal = provider === "openai" ? "data: [DONE]\n\n" : body.slice(body.lastIndexOf("event: message_stop"));
    const partial = body.slice(0, body.lastIndexOf(terminal));
    const errorFrame = frame(provider === "openai"
      ? { error: { message: "provider failed" } }
      : { type: "error", error: { message: "provider failed" } });
    for (const strict of [false, true]) {
      for (const failure of ["eof", "fail", "provider", "source", "success"]) {
        const n = createNormalizer(provider, { strict });
        expect(ends(n.push(partial))).toEqual([]);
        if (failure === "eof" && strict) expect(() => n.end()).toThrow(NormalizeError);
        else {
          const final = failure === "eof" ? n.end() : failure === "fail" || failure === "source"
            ? n.fail("connection lost") : n.push(failure === "success" ? terminal : errorFrame);
          expect(ends(final)).toHaveLength(failure === "success" ? 1 : 0);
          expect(final.at(-1)).toMatchObject({ reason: failure === "success" ? "tool-calls" : "error" });
        }

        async function* source() {
          yield partial;
          if (failure === "source" || failure === "fail") throw new Error("connection lost");
          if (failure === "provider") yield errorFrame;
          if (failure === "success") yield terminal;
        }
        const streamed: NormalizedEvent[] = [];
        if (failure === "eof" && strict) {
          await expect(drain(normalizeStream(provider, source(), { strict }), streamed)).rejects.toThrow(NormalizeError);
          expect(ends(streamed)).toEqual([]);
        } else {
          await drain(normalizeStream(provider, source(), { strict }), streamed);
          expect(ends(streamed)).toHaveLength(failure === "success" ? 1 : 0);
          expect(streamed.at(-1)).toMatchObject({ reason: failure === "success" ? "tool-calls" : "error" });
        }
      }
    }
  });

  it.each(["custom", "unknown", null, {}])("rejects unsupported OpenAI tool kind %j", (type) => {
    const body = openai([{
      index: 0, id: "code", type, custom: { name: "run_code", input: "print('hello')" },
    }], "tool_calls") + "data: [DONE]\n\n";
    const warnings: string[] = [];
    const events = normalizeSse("openai", body, { onWarning: (message) => warnings.push(message) });
    expect(events).toEqual([{
      type: "finish", reason: "error", error: "unsupported OpenAI tool type (only function tools are supported)",
    }]);
    expect(warnings).toHaveLength(1);
    expect(() => normalizeSse("openai", body, { strict: true })).toThrow(NormalizeError);
  });

  it.each([false, true])("preserves delayed OpenAI names and buffered argument fragments (strict=%s)", (strict) => {
    const n = createNormalizer("openai", { strict });
    expect(n.push(openai([{ index: 0, id: "late", function: { arguments: '{"city":' } }]))).toEqual([]);
    expect(n.push(openai([{ index: 0, function: { name: "weather", arguments: '"Oslo"}' } }]))).toEqual([
      { type: "tool-call-start", id: "late", name: "weather" },
      { type: "tool-call-delta", id: "late", argsDelta: '{"city":' },
      { type: "tool-call-delta", id: "late", argsDelta: '"Oslo"}' },
    ]);
    expect(ends(n.push(openai([], "tool_calls") + "data: [DONE]\n\n"))).toEqual([
      { type: "tool-call-end", id: "late", args: { city: "Oslo" } },
    ]);
  });

  it.each(["openai", "anthropic", "gemini"] as const)("%s validates missing and blank final tool names", (provider) => {
    for (const name of [undefined, "", "  "]) {
      const body = calls(provider, [{ id: "nameless", name, args: {} }]);
      const warnings: string[] = [];
      const events = normalizeSse(provider, body, { onWarning: (message) => warnings.push(message) });
      expect(events.filter((event) => event.type.startsWith("tool-call"))).toEqual([]);
      expect(warnings).toEqual(["tool call nameless is missing a function name"]);
      expect(() => normalizeSse(provider, body, { strict: true })).toThrow(NormalizeError);
    }
  });

  it("ignores iterator cleanup rejection after finish and preserves primary validation errors", async () => {
    for (const invalid of [false, true]) {
      let returned = 0;
      const source: AsyncIterable<string> = {
        [Symbol.asyncIterator]() {
          return {
            next: async () => ({ done: false, value: invalid ? "data: not-json\n\n" : fixture("openai", "text") }),
            return: async () => { returned++; throw new Error("cleanup rejected"); },
          };
        },
      };
      if (invalid) await expect(drain(normalizeStream("openai", source, { strict: true }))).rejects.toThrow(NormalizeError);
      else expect((await drain(normalizeStream("openai", source))).at(-1)).toMatchObject({ reason: "stop" });
      expect(returned).toBe(1);
    }
  });

});
