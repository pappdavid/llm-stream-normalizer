import { describe, expect, it } from "vitest";
import { createNormalizer, normalizeSse, normalizeStream, PROVIDERS, type NormalizedEvent } from "../src/index.js";
import { collect, fixture, warningsOf } from "./helpers.js";

/** Split a fixture into its SSE events (each without the trailing blank line). */
const frames = (body: string) => body.split("\n\n").filter((f) => f !== "");
const join = (fs: string[]) => fs.map((f) => `${f}\n\n`).join("");
const types = (events: NormalizedEvent[]) => events.map((e) => e.type);

describe("terminal markers are required for a clean finish", () => {
  it.each([
    ["openai", "text", "[DONE]", "with a usage chunk"],
    ["anthropic", "text", "message_stop", ""],
    ["anthropic", "tool-call", "message_stop", ""],
  ] as const)("%s/%s: EOF right before %s gives reason error %s", (provider, name, marker, _note) => {
    const { warnings, options } = warningsOf();
    const events = normalizeSse(provider, join(frames(fixture(provider, name)).slice(0, -1)), options);
    expect(events.at(-1)).toMatchObject({ type: "finish", reason: "error", error: `stream ended before ${marker}` });
    expect(warnings).toEqual([`stream ended before ${marker}`]);
  });

  it("openai: EOF right before [DONE] without a usage chunk gives reason error", () => {
    const fs = frames(fixture("openai", "text"));
    const body = join(fs.filter((f) => !f.includes('"choices":[]') && f !== "data: [DONE]"));
    expect(normalizeSse("openai", body).at(-1)).toEqual({
      type: "finish", reason: "error", error: "stream ended before [DONE]",
    });
  });

  it("openai: usage is kept on the error finish when it already arrived", () => {
    const body = join(frames(fixture("openai", "text")).slice(0, -1));
    expect(normalizeSse("openai", body).at(-1)).toMatchObject({ usage: { inputTokens: 18, outputTokens: 11 } });
  });

  it("gemini: EOF without any finishReason gives reason error", () => {
    const body = join(frames(fixture("gemini", "text")).slice(0, -1));
    expect(normalizeSse("gemini", body).at(-1)).toMatchObject({ type: "finish", reason: "error" });
  });

  it("a cut-off terminal frame is not dispatched", () => {
    const body = fixture("openai", "text").replace(/\n\n$/, ""); // "data: [DONE]" without its blank line
    const { warnings, options } = warningsOf();
    expect(normalizeSse("openai", body, options).at(-1)).toMatchObject({ reason: "error" });
    expect(warnings).toEqual(["discarded an incomplete SSE event at end of input", "stream ended before [DONE]"]);
  });

  it("strict mode throws on a missing terminal marker", () => {
    const body = join(frames(fixture("anthropic", "text")).slice(0, -1));
    expect(() => normalizeSse("anthropic", body, { strict: true })).toThrow("stream ended before message_stop");
  });
});

describe("finish is terminal", () => {
  const errorFrame = 'data: {"error":{"message":"boom"}}\n\n';
  const textFrame = 'data: {"choices":[{"index":0,"delta":{"content":"late"}}]}\n\n';

  it("ignores frames after finish in the same chunk", () => {
    expect(normalizeSse("openai", errorFrame + textFrame)).toEqual([{ type: "finish", reason: "error", error: "boom" }]);
  });

  it("ignores frames after finish in a later chunk, without parsing them even in strict mode", async () => {
    expect(await collect("openai", [errorFrame, textFrame])).toEqual([{ type: "finish", reason: "error", error: "boom" }]);
    const clean = fixture("openai", "text");
    expect(normalizeSse("openai", clean + "data: {oops\n\n", { strict: true }).at(-1)).toMatchObject({ reason: "stop" });
    expect(await collect("openai", [clean, "data: {oops\n\n"], { strict: true })).toHaveLength(4);
  });

  it("createNormalizer ignores every push and end after finish", () => {
    const n = createNormalizer("openai", { strict: true });
    expect(n.push(errorFrame)).toEqual([{ type: "finish", reason: "error", error: "boom" }]);
    expect(n.finished).toBe(true);
    expect(n.push(textFrame)).toEqual([]);
    expect(n.push("data: {oops\n\n")).toEqual([]); // would throw in strict mode if parsed
    expect(n.end()).toEqual([]);
  });

  it("stops reading the async source after finish", async () => {
    let pulled = 0;
    let closed = false;
    async function* source() {
      try {
        for (const part of [errorFrame, textFrame, textFrame]) {
          pulled++;
          yield part;
        }
      } finally {
        closed = true;
      }
    }
    const events: NormalizedEvent[] = [];
    for await (const e of normalizeStream("openai", source())) events.push(e);
    expect(types(events)).toEqual(["finish"]);
    expect(pulled).toBe(1);
    expect(closed).toBe(true);
  });

  it.each(PROVIDERS)("%s: every fixture ends with exactly one finish", (provider) => {
    for (const name of ["text", "tool-call"]) {
      const events = normalizeSse(provider, fixture(provider, name));
      expect(types(events).filter((t) => t === "finish")).toHaveLength(1);
      expect(events.at(-1)?.type).toBe("finish");
    }
  });
});

describe("interrupted tool calls never look complete", () => {
  it("openai: interrupted before the first argument fragment", () => {
    const body = join(frames(fixture("openai", "tool-call")).slice(0, 1));
    expect(normalizeSse("openai", body)).toEqual([
      { type: "tool-call-start", id: "call_demo_weather_1", name: "get_weather" },
      { type: "finish", reason: "error", error: "stream ended before [DONE]" },
    ]);
  });

  it("openai: all arguments parse, but finish_reason never arrived", () => {
    const events = normalizeSse("openai", join(frames(fixture("openai", "tool-call")).slice(0, 6)));
    expect(types(events)).not.toContain("tool-call-end");
    expect(events.at(-1)).toMatchObject({ reason: "error" });
  });

  it("anthropic: all arguments parse, but content_block_stop never arrived", () => {
    const fs = frames(fixture("anthropic", "tool-call"));
    const cut = fs.findIndex((f) => f.includes('"content_block_stop","index":1'));
    const events = normalizeSse("anthropic", join(fs.slice(0, cut)));
    expect(types(events)).not.toContain("tool-call-end");
    expect(events.at(-1)).toMatchObject({ reason: "error" });
  });

  it("anthropic: message_stop with a tool block still open is an error", () => {
    const fs = frames(fixture("anthropic", "tool-call")).filter((f) => !f.includes('"content_block_stop","index":1'));
    const events = normalizeSse("anthropic", join(fs));
    expect(types(events)).not.toContain("tool-call-end");
    expect(events.at(-1)).toMatchObject({ reason: "error", error: "message_stop arrived with an unclosed tool call" });
  });

  it("provider error mid-call: no tool-call-end", () => {
    const fs = frames(fixture("openai", "tool-call")).slice(0, 3);
    const events = normalizeSse("openai", join([...fs, 'data: {"error":{"message":"boom"}}']));
    expect(types(events)).toEqual(["tool-call-start", "tool-call-delta", "tool-call-delta", "finish"]);
  });
});

describe("decoding", () => {
  const body = `﻿${fixture("openai", "text")}`;
  const bytes = new TextEncoder().encode(body);
  const clean = normalizeSse("openai", fixture("openai", "text"));

  it("strips a leading BOM the same way for strings and bytes, at any split", async () => {
    expect(normalizeSse("openai", body)).toEqual(clean);
    for (let cut = 0; cut <= 4; cut++) {
      expect(await collect("openai", [bytes.subarray(0, cut), bytes.subarray(cut)])).toEqual(clean);
      expect(await collect("openai", [body.slice(0, cut), body.slice(cut)])).toEqual(clean);
    }
  });

  it("rejects a source that mixes strings and bytes", async () => {
    const o = new TextEncoder().encode("ó");
    await expect(collect("openai", [o.subarray(0, 1), "!", o.subarray(1)])).rejects.toThrow(TypeError);
  });
});

describe("tool calls cut off by a non-completing finish reason are dropped", () => {
  const start = 'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"f","arguments":""}}]}}]}\n\n';
  const args = (a: string) => `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: a } }] } }] })}\n\n`;
  const stop = (r: string) => `data: {"choices":[{"index":0,"delta":{},"finish_reason":"${r}"}]}\n\ndata: [DONE]\n\n`;

  it.each([
    ["no arguments", ""],
    ["partial JSON", args('{"city": "Bud')],
    ["parseable JSON", args('{"city": "Budapest"}')],
  ])("openai length with %s: no tool-call-end, reason preserved, no warning", (_, frames) => {
    for (const [raw, reason] of [["length", "length"], ["content_filter", "content-filter"]] as const) {
      const { warnings, options } = warningsOf();
      const events = normalizeSse("openai", start + frames + stop(raw), options);
      expect(types(events)).not.toContain("tool-call-end");
      expect(events.at(-1)).toEqual({ type: "finish", reason });
      expect(warnings).toEqual([]);
    }
  });

  it.each([
    ["MAX_TOKENS", "length"],
    ["MALFORMED_FUNCTION_CALL", "error"],
  ])("gemini functionCall followed by %s: no tool-call-end", (raw, reason) => {
    const call = { index: 0, content: { role: "model", parts: [{ functionCall: { name: "f", args: { a: 1 } } }] } };
    const body = `data: ${JSON.stringify({ candidates: [call] })}\n\ndata: ${JSON.stringify({ candidates: [{ index: 0, finishReason: raw }] })}\n\n`;
    const events = normalizeSse("gemini", body);
    expect(types(events)).toEqual(["tool-call-start", "tool-call-delta", "finish"]);
    expect(events.at(-1)).toMatchObject({ reason });
  });

  it("anthropic max_tokens after a closed tool block: no tool-call-end, reason length", () => {
    const body = fixture("anthropic", "tool-call").replace('"stop_reason":"tool_use"', '"stop_reason":"max_tokens"');
    const events = normalizeSse("anthropic", body, { strict: true });
    expect(types(events)).not.toContain("tool-call-end");
    expect(events.at(-1)).toMatchObject({ type: "finish", reason: "length" });
  });
});

describe("source failures", () => {
  async function* failingSource(...parts: string[]) {
    yield* parts;
    throw new Error("connection reset");
  }

  it("a source that rejects after yielding text finishes with reason error", async () => {
    const first = frames(fixture("openai", "text")).slice(0, 2).map((f) => `${f}\n\n`);
    const events: NormalizedEvent[] = [];
    for await (const e of normalizeStream("openai", failingSource(...first))) events.push(e);
    expect(events).toEqual([
      { type: "text-delta", text: '"Good morning"' },
      { type: "finish", reason: "error", error: "source failed: connection reset" },
    ]);
  });

  it("library validation errors still throw (strict mode)", async () => {
    const run = async () => {
      for await (const _ of normalizeStream("openai", failingSource("data: {bad\n\n"), { strict: true })) void _;
    };
    await expect(run()).rejects.toThrow("malformed JSON chunk");
  });
});
