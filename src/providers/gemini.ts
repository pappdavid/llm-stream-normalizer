import { Finisher, ToolCalls, arr, isObj, num, obj, str, type Context } from "../shared.js";
import type { Adapter, FinishReason, NormalizedEvent } from "../types.js";

const FILTERED = ["SAFETY", "RECITATION", "BLOCKLIST", "PROHIBITED_CONTENT", "SPII", "IMAGE_SAFETY"];
const REASONS: Record<string, FinishReason> = {
  STOP: "stop",
  MAX_TOKENS: "length",
  MALFORMED_FUNCTION_CALL: "error",
  ...Object.fromEntries(FILTERED.map((r) => [r, "content-filter" as const])),
};

/**
 * Google Gemini `streamGenerateContent?alt=sse`.
 * Each SSE `data:` line is a full GenerateContentResponse; there is no terminal marker,
 * so the finish event is emitted at end of input. Gemini delivers each `functionCall`
 * with its `args` already as a complete object, so it becomes start + one delta + end.
 * Gemini reports STOP even when it calls a tool; that is mapped to "tool-calls".
 * Only the first candidate is normalised; `thought: true` parts are skipped.
 */
export function geminiAdapter(ctx: Context): Adapter {
  const tools = new ToolCalls(ctx);
  const fin = new Finisher(ctx, tools);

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
      const candidate = obj(arr(chunk.candidates)[0]);
      for (const part of arr(obj(candidate.content).parts)) {
        if (!isObj(part)) continue;
        const text = str(part.text);
        if (text && part.thought !== true) out.push({ type: "text-delta", text });
        if (isObj(part.functionCall)) {
          const call = part.functionCall;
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
      if (fin.reason === "stop" && tools.count > 0) fin.reason = "tool-calls";
      return fin.finish();
    },
  };
}
