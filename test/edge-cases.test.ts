import { describe, expect, it } from "vitest";
import { normalizeSse } from "../src/index.js";
import { warningsOf } from "./helpers.js";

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
