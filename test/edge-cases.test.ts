import { describe, expect, it } from "vitest";
import { normalizeSse } from "../src/index.js";
import { fixture, warningsOf } from "./helpers.js";

const gemini = (...chunks: unknown[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("");
const candidate = (index: number | undefined, text: string, finishReason?: string) => ({
  ...(index === undefined ? {} : { index }),
  content: { role: "model", parts: [{ text }] },
  ...(finishReason ? { finishReason } : {}),
});

const anthropicStop = (reason: string) =>
  `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"${reason}"}}\n\n` +
  `event: message_stop\ndata: {"type":"message_stop"}\n\n`;

describe("finish reason mapping", () => {
  it.each([
    ["STOP", "stop"],
    ["MAX_TOKENS", "length"],
    ["SAFETY", "content-filter"],
    ["IMAGE_PROHIBITED_CONTENT", "content-filter"],
    ["IMAGE_RECITATION", "content-filter"],
    ["MALFORMED_FUNCTION_CALL", "error"],
    ["SOMETHING_NEW", "other"],
  ])("gemini %s -> %s", (raw, reason) => {
    const finish = normalizeSse("gemini", gemini({ candidates: [candidate(0, "", raw)] })).at(-1);
    expect(finish).toMatchObject({ type: "finish", reason });
    expect(finish && "error" in finish).toBe(reason === "error");
  });

  it.each([
    ["end_turn", "stop"],
    ["max_tokens", "length"],
    ["model_context_window_exceeded", "length"],
    ["refusal", "content-filter"],
    ["pause_turn", "other"],
    ["something_new", "other"],
  ])("anthropic %s -> %s", (raw, reason) => {
    expect(normalizeSse("anthropic", anthropicStop(raw))).toEqual([{ type: "finish", reason }]);
  });
});

describe("gemini candidate identity", () => {
  it("ignores a chunk that only contains a non-zero candidate", () => {
    const body = gemini(
      { candidates: [candidate(0, "zero ")] },
      { candidates: [candidate(1, "ONE", "MAX_TOKENS")] },
      { candidates: [candidate(undefined, "again", "STOP")] }, // omitted index means 0
    );
    expect(normalizeSse("gemini", body)).toEqual([
      { type: "text-delta", text: "zero " },
      { type: "text-delta", text: "again" },
      { type: "finish", reason: "stop" },
    ]);
  });

  it("picks candidate 0 even when it is not first in the array", () => {
    const body = gemini({ candidates: [candidate(1, "ONE"), candidate(0, "zero", "STOP")] });
    expect(normalizeSse("gemini", body)[0]).toEqual({ type: "text-delta", text: "zero" });
  });
});

describe("gemini streamed function-call arguments (Vertex AI) are rejected", () => {
  it("finishes with an error instead of emitting an empty completed call", () => {
    const { warnings, options } = warningsOf();
    const body = gemini({
      candidates: [{ index: 0, content: { role: "model", parts: [{ functionCall: { name: "get_weather", willContinue: true } }] } }],
    });
    expect(normalizeSse("gemini", body, options)).toEqual([
      { type: "finish", reason: "error", error: "streamed function call arguments (partialArgs/willContinue) are not supported" },
    ]);
    expect(warnings).toEqual([]);
  });
});

describe("routing indexes are validated, never coerced", () => {
  it("openai: an invalid tool index prevents completing tools (warns, throws in strict)", () => {
    const bad = 'data: {"choices":[{"index":0,"delta":{"tool_calls":[{"index":"0","function":{"arguments":"GARBAGE"}}]}}]}';
    const fs = fixture("openai", "tool-call").split("\n\n");
    fs.splice(3, 0, bad);
    const body = fs.join("\n\n");
    const { warnings, options } = warningsOf();
    const events = normalizeSse("openai", body, options);
    expect(events.some((event) => event.type === "tool-call-end")).toBe(false);
    expect(events.at(-1)).toMatchObject({ reason: "error" });
    expect(warnings).toEqual([expect.stringContaining('invalid index "0"')]);
    expect(() => normalizeSse("openai", body, { strict: true })).toThrow("invalid index");
  });

  it("openai: a choice with an invalid index is skipped", () => {
    const { warnings, options } = warningsOf();
    const body = 'data: {"choices":[{"index":"0","delta":{"content":"bad"}}]}\n\n' + fixture("openai", "text");
    expect(normalizeSse("openai", body, options)).toEqual(normalizeSse("openai", fixture("openai", "text")));
    expect(warnings).toHaveLength(1);
  });

  it("gemini: a candidate with a string index cannot mask candidate 0", () => {
    const { warnings, options } = warningsOf();
    const body = gemini({ candidates: [{ ...candidate(0, "x"), index: "0" }, candidate(0, "real", "STOP")] });
    expect(normalizeSse("gemini", body, options)).toEqual([
      { type: "text-delta", text: "real" },
      { type: "finish", reason: "stop" },
    ]);
    expect(warnings).toEqual([expect.stringContaining("invalid index")]);
  });

  it("anthropic: an invalid block index prevents completing tools", () => {
    const fs = fixture("anthropic", "tool-call").split("\n\n");
    const at = fs.findIndex((f) => f.includes('"partial_json":"\\"Budapest\\""'));
    fs.splice(at, 0, 'event: content_block_delta\ndata: {"type":"content_block_delta","index":"1","delta":{"type":"input_json_delta","partial_json":"GARBAGE"}}');
    const { warnings, options } = warningsOf();
    const events = normalizeSse("anthropic", fs.join("\n\n"), options);
    expect(events.some((event) => event.type === "tool-call-end")).toBe(false);
    expect(events.at(-1)).toMatchObject({ reason: "error" });
    expect(warnings).toEqual([expect.stringContaining("invalid index")]);
  });
});

describe("unknown finish reasons that collide with Object.prototype names", () => {
  it.each(["toString", "constructor", "__proto__", "hasOwnProperty"])("%s maps to other for every provider", (raw) => {
    expect(normalizeSse("gemini", gemini({ candidates: [candidate(0, "", raw)] })).at(-1)).toEqual({ type: "finish", reason: "other" });
    expect(normalizeSse("anthropic", anthropicStop(raw))).toEqual([{ type: "finish", reason: "other" }]);
    const openai = `data: {"choices":[{"index":0,"delta":{},"finish_reason":"${raw}"}]}\n\ndata: [DONE]\n\n`;
    expect(JSON.parse(JSON.stringify(normalizeSse("openai", openai)))).toEqual([{ type: "finish", reason: "other" }]);
  });
});

describe("gemini failure finish reasons", () => {
  it.each(["MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS", "MISSING_THOUGHT_SIGNATURE", "MALFORMED_RESPONSE"])(
    "%s maps to error",
    (raw) => {
      expect(normalizeSse("gemini", gemini({ candidates: [candidate(0, "", raw)] })).at(-1)).toMatchObject({ reason: "error" });
    },
  );

  it("keeps the provider's finishMessage", () => {
    const body = gemini({ candidates: [{ ...candidate(0, "", "MALFORMED_FUNCTION_CALL"), finishMessage: "Malformed function call: get_weather(" }] });
    expect(normalizeSse("gemini", body)).toEqual([
      { type: "finish", reason: "error", error: "MALFORMED_FUNCTION_CALL: Malformed function call: get_weather(" },
    ]);
  });

  it("keeps other for genuinely unclassified outcomes", () => {
    expect(normalizeSse("gemini", gemini({ candidates: [candidate(0, "", "OTHER")] })).at(-1)).toEqual({ type: "finish", reason: "other" });
  });
});

describe("tool arguments must be a JSON object", () => {
  const openaiCall = (a: string) =>
    `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "f", arguments: a } }] } }] })}\n\n` +
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n';
  const geminiCall = (call: object) =>
    gemini({ candidates: [{ index: 0, content: { role: "model", parts: [{ functionCall: { name: "f", ...call } }] }, finishReason: "STOP" }] });

  it.each([
    ["openai whitespace-only arguments", () => normalizeSse("openai", openaiCall("  "), warningsOf().options), "c1"],
    ["openai array arguments", () => normalizeSse("openai", openaiCall("[1,2]"), warningsOf().options), "c1"],
    ["gemini args: null", () => normalizeSse("gemini", geminiCall({ args: null }), warningsOf().options), "gemini_call_0"],
    ["gemini args: array", () => normalizeSse("gemini", geminiCall({ args: [1] }), warningsOf().options), "gemini_call_0"],
  ])("%s gives args null (lenient)", (_, run, id) => {
    expect(run()).toContainEqual({ type: "tool-call-end", id, args: null });
  });

  it("warns in lenient mode and throws in strict mode", () => {
    const { warnings, options } = warningsOf();
    normalizeSse("openai", openaiCall("  "), options);
    expect(warnings).toEqual([expect.stringContaining("not valid JSON")]);
    expect(() => normalizeSse("openai", openaiCall("  "), { strict: true })).toThrow("not valid JSON");
    expect(() => normalizeSse("gemini", geminiCall({ args: [1] }), { strict: true })).toThrow("not a JSON object");
  });

  it("absent arguments are still {}", () => {
    expect(normalizeSse("openai", openaiCall(""))).toContainEqual({ type: "tool-call-end", id: "c1", args: {} });
    expect(normalizeSse("gemini", geminiCall({}))).toContainEqual({ type: "tool-call-end", id: "gemini_call_0", args: {} });
  });
});
