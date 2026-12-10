import { Finisher, ToolCalls, arr, isObj, num, obj, str, type Context } from "../shared.js";
import type { Adapter, FinishReason, NormalizedEvent } from "../types.js";

const FILTERED = [
  "SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII",
  "IMAGE_SAFETY", "IMAGE_PROHIBITED_CONTENT", "IMAGE_RECITATION",
];
const REASONS: Record<string, FinishReason> = {
  STOP: "stop",
  MAX_TOKENS: "length",
  MALFORMED_FUNCTION_CALL: "error",
  ...Object.fromEntries(FILTERED.map((r) => [r, "content-filter" as const])),
};

/**
 * Gemini Developer API `streamGenerateContent?alt=sse` (generativelanguage.googleapis.com).
 * Each SSE `data:` line is a full GenerateContentResponse. There is no terminal marker, so a
 * candidate `finishReason` (or a prompt block) followed by end of input is the clean finish.
 * Each `functionCall` arrives with complete `args`, so it becomes start + one delta + end.
 * Vertex AI's streamed arguments (`partialArgs` / `willContinue`) are rejected, not guessed at.
 * Only the candidate with `index` 0 is normalised (an omitted index is the proto3 default, 0).
 * Gemini reports STOP even when it calls a tool; that is mapped to "tool-calls".
 */
export function geminiAdapter(ctx: Context): Adapter {
  const tools = new ToolCalls(ctx);
  const fin = new Finisher(ctx, tools, "a finishReason");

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
      const candidate = obj(arr(chunk.candidates).find((c) => isObj(c) && num(c.index) === 0));
      for (const part of arr(obj(candidate.content).parts)) {
        if (!isObj(part)) continue;
        const text = str(part.text);
        if (text && part.thought !== true) out.push({ type: "text-delta", text });
        if (isObj(part.functionCall)) {
          const call = part.functionCall;
          if ("partialArgs" in call || "willContinue" in call) {
            return [...out, ...fin.fail("streamed function call arguments (partialArgs/willContinue) are not supported")];
          }
          const id = str(call.id) ?? `gemini_call_${tools.count}`;
          out.push(...tools.start(id, str(call.name) ?? ""));
          out.push(...tools.delta(id, JSON.stringify(call.args ?? {})));
          out.push(...tools.end(id));
        }
      }
      const reason = str(candidate.finishReason);
      if (reason !== undefined) fin.reason = REASONS[reason] ?? "other";
      return out;
    },
    end() {
      if (fin.reason === undefined) return fin.eof();
      if (fin.reason === "stop" && tools.count > 0) fin.reason = "tool-calls";
      return fin.complete();
    },
  };
}
