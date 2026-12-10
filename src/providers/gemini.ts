import { Finisher, ToolCalls, arr, index, isObj, mapReason, num, obj, str, type Context } from "../shared.js";
import type { Adapter, FinishReason, NormalizedEvent } from "../types.js";

const FILTERED = [
  "SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII",
  "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION",
];
const FAILED = [
  "MALFORMED_FUNCTION_CALL", "UNEXPECTED_TOOL_CALL", "TOO_MANY_TOOL_CALLS",
  "MISSING_THOUGHT_SIGNATURE", "MALFORMED_RESPONSE",
];
const REASONS: Record<string, FinishReason> = {
  STOP: "stop",
  MAX_TOKENS: "length",
  ...Object.fromEntries(FILTERED.map((r) => [r, "content-filter" as const])),
  ...Object.fromEntries(FAILED.map((r) => [r, "error" as const])),
};

/**
 * Gemini Developer API `streamGenerateContent?alt=sse` (generativelanguage.googleapis.com).
 * Each SSE `data:` line is a full GenerateContentResponse. There is no terminal marker, so a
 * candidate `finishReason` (or a prompt block) followed by end of input is the clean finish.
 * Each `functionCall` arrives with complete `args`, so it becomes start + one delta, and its end is
 * reported at end of input if the final finish reason is "stop"/"tool-calls".
 * Vertex AI's streamed arguments (`partialArgs` / `willContinue`) are rejected, not guessed at.
 * Only the candidate with `index` 0 is normalised. An omitted index is the proto3 default, 0;
 * a present but invalid index is skipped with a warning. `args` must be an object if present.
 * Failure finish reasons map to "error", carrying `finishMessage` when the provider sends one.
 * Gemini reports STOP even when it calls a tool; that is mapped to "tool-calls".
 */
export function geminiAdapter(ctx: Context): Adapter {
  const tools = new ToolCalls(ctx);
  const fin = new Finisher(ctx, tools, "a finishReason");

  function candidateIndex(v: unknown): number | undefined {
    if (v === undefined) return 0;
    const i = index(v);
    if (i === undefined) ctx.warn(`skipped candidate with invalid index ${JSON.stringify(v)}`);
    return i;
  }

  return {
    data(data) {
      const chunk = ctx.parseData(data);
      if (!chunk) return [];
      if (isObj(chunk.error)) return fin.fail(str(chunk.error.message) ?? "provider error");

      if (isObj(chunk.usageMetadata)) {
        const u = chunk.usageMetadata;
        fin.usage = { inputTokens: num(u.promptTokenCount), outputTokens: num(u.candidatesTokenCount) };
      }
      if (str(obj(chunk.promptFeedback).blockReason) !== undefined) fin.reason = "content-filter";

      const out: NormalizedEvent[] = [];
      const candidate = obj(arr(chunk.candidates).find((c) => isObj(c) && candidateIndex(c.index) === 0));
      for (const part of arr(obj(candidate.content).parts)) {
        if (!isObj(part) || part.thought === true) continue;
        const text = str(part.text);
        if (text) out.push({ type: "text-delta", text });
        if (isObj(part.functionCall)) {
          const call = part.functionCall;
          if ("partialArgs" in call || "willContinue" in call) {
            return [...out, ...fin.fail("streamed function call arguments (partialArgs/willContinue) are not supported")];
          }
          const id = str(call.id) ?? tools.generatedId(`gemini_call_${tools.count}`);
          const started = tools.start(id, str(call.name) ?? "");
          if (!started) return [...out, ...fin.fail(`duplicate tool call id ${id}`)];
          out.push(...started);
          if (call.args !== undefined) out.push(...tools.delta(id, JSON.stringify(call.args)));
          tools.close(id); // reported at end of input, once the final finish reason is known
        }
      }
      const reason = str(candidate.finishReason);
      if (reason !== undefined) fin.reason = mapReason(REASONS, reason);
      const finishMessage = str(candidate.finishMessage);
      if (finishMessage) fin.message = `${reason ?? "finish"}: ${finishMessage}`;
      return out;
    },
    fail: (message) => fin.fail(message),
    end() {
      if (fin.reason === undefined) return fin.eof();
      if (fin.reason === "stop" && tools.count > 0) fin.reason = "tool-calls";
      return fin.complete();
    },
  };
}
