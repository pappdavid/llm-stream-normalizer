import { describe, expect, it } from "vitest";
import { NormalizeError, normalizeSse } from "../src/index.js";
import { fixture, warningsOf } from "./helpers.js";

/** Insert a raw SSE block after the n-th blank-line-terminated event of a fixture. */
function inject(body: string, afterEvent: number, block: string): string {
  const events = body.split("\n\n");
  events.splice(afterEvent, 0, block);
  return events.join("\n\n");
}

describe("malformed chunk handling", () => {
  it.each([
    ["openai", 2, "data: {\"choices\":[{\"index\":0,"],
    ["anthropic", 4, "event: content_block_delta\ndata: {not json"],
    ["gemini", 1, "data: [1, 2, 3]"],
  ] as const)("%s: skips a malformed chunk but cannot certify tool completion", (provider, at, bad) => {
    const { warnings, options } = warningsOf();
    const events = normalizeSse(provider, inject(fixture(provider, "tool-call"), at, bad), options);
    expect(events.filter((event) => event.type === "tool-call-end")).toEqual([]);
    expect(events.at(-1)).toMatchObject({ reason: "error" });
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^(malformed JSON chunk|chunk is not a JSON object): /);
  });

  it("throws NormalizeError in strict mode", () => {
    const body = inject(fixture("openai", "text"), 1, "data: {oops");
    expect(() => normalizeSse("openai", body, { strict: true })).toThrow(NormalizeError);
  });

  it("ignores valid chunks with unexpected shapes without crashing", () => {
    const body = 'data: {"choices":"nope"}\n\ndata: {"choices":[null,{"index":0,"delta":7}]}\n\n' +
      'data: {"choices":[{"index":0,"delta":{"content":"ok"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
    expect(normalizeSse("openai", body)).toEqual([
      { type: "text-delta", text: "ok" },
      { type: "finish", reason: "stop" },
    ]);
  });

  it("ignores unknown Anthropic event types (forward compatibility)", () => {
    const { warnings, options } = warningsOf();
    const body = inject(fixture("anthropic", "text"), 3, 'event: brand_new\ndata: {"type":"brand_new","x":1}');
    expect(normalizeSse("anthropic", body, options)).toEqual(normalizeSse("anthropic", fixture("anthropic", "text")));
    expect(warnings).toEqual([]);
  });

  it("warns about argument fragments for a block that was never started", () => {
    const { warnings, options } = warningsOf();
    const body = 'event: content_block_delta\ndata: {"type":"content_block_delta","index":5,"delta":{"type":"input_json_delta","partial_json":"{}"}}\n\n' +
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\nevent: message_stop\ndata: {"type":"message_stop"}\n\n';
    expect(normalizeSse("anthropic", body, options)).toEqual([{ type: "finish", reason: "stop" }]);
    expect(warnings).toEqual([expect.stringContaining("never started")]);
  });

  it("emits args null with a warning when a closed call has invalid JSON arguments", () => {
    const { warnings, options } = warningsOf();
    const body = fixture("openai", "tool-call").replace('sius\\"}', 'sius\\"');
    const events = normalizeSse("openai", body, options);
    expect(events).toContainEqual({ type: "tool-call-end", id: "call_demo_weather_1", args: null });
    expect(events.at(-1)).toMatchObject({ type: "finish", reason: "tool-calls" });
    expect(warnings).toEqual([expect.stringContaining("arguments are not valid JSON")]);
  });

  it.each([
    ["openai", 'data: {"error":{"message":"Rate limit reached","type":"requests"}}\n\n', "Rate limit reached"],
    ["anthropic", 'event: error\ndata: {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}\n\n', "Overloaded"],
    ["gemini", 'data: {"error":{"code":503,"message":"The model is overloaded.","status":"UNAVAILABLE"}}\n\n', "The model is overloaded."],
  ] as const)("%s: maps an in-stream provider error to finish reason error", (provider, body, message) => {
    expect(normalizeSse(provider, body)).toEqual([{ type: "finish", reason: "error", error: message }]);
  });

  it("maps a Gemini prompt block to content-filter", () => {
    const body = 'data: {"promptFeedback":{"blockReason":"SAFETY"},"usageMetadata":{"promptTokenCount":7,"totalTokenCount":7}}\n\n';
    expect(normalizeSse("gemini", body)).toEqual([
      { type: "finish", reason: "content-filter", usage: { inputTokens: 7, outputTokens: 0 } },
    ]);
  });
});
