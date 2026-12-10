import { Finisher, ToolCalls, arr, isObj, num, obj, str, type Context } from "../shared.js";
import type { Adapter, FinishReason, NormalizedEvent } from "../types.js";

const REASONS: Record<string, FinishReason> = {
  stop: "stop",
  length: "length",
  tool_calls: "tool-calls",
  function_call: "tool-calls",
  content_filter: "content-filter",
};

/**
 * OpenAI Chat Completions streaming (`stream: true`).
 * Each SSE `data:` line is a `chat.completion.chunk`; the stream ends with `data: [DONE]`.
 * With `stream_options.include_usage`, a final chunk with empty `choices` carries usage,
 * so the finish event is held back until `[DONE]` (or end of input).
 * Only choice index 0 is normalised.
 */
export function openaiAdapter(ctx: Context): Adapter {
  const tools = new ToolCalls(ctx);
  const fin = new Finisher(ctx, tools);
  const idsByIndex = new Map<number, string>();

  return {
    data(data) {
      if (data === "[DONE]") return fin.finish();
      const chunk = ctx.parseData(data);
      if (!chunk) return [];
      if (isObj(chunk.error)) return fin.fail(str(chunk.error.message) ?? "provider error");

      const out: NormalizedEvent[] = [];
      if (isObj(chunk.usage)) {
        fin.usage = { inputTokens: num(chunk.usage.prompt_tokens), outputTokens: num(chunk.usage.completion_tokens) };
      }
      for (const choice of arr(chunk.choices)) {
        if (!isObj(choice) || num(choice.index) !== 0) continue;
        const delta = obj(choice.delta);
        const content = str(delta.content);
        if (content) out.push({ type: "text-delta", text: content });

        for (const call of arr(delta.tool_calls)) {
          if (!isObj(call)) continue;
          const index = num(call.index);
          const fn = obj(call.function);
          let id = idsByIndex.get(index);
          if (id === undefined) {
            id = str(call.id) ?? `call_${index}`;
            idsByIndex.set(index, id);
            out.push(...tools.start(id, str(fn.name) ?? ""));
          }
          const args = str(fn.arguments);
          if (args !== undefined) out.push(...tools.delta(id, args));
        }

        const reason = str(choice.finish_reason);
        if (reason !== undefined) {
          fin.reason = REASONS[reason] ?? "other";
          out.push(...tools.endAll());
        }
      }
      return out;
    },
    end: () => fin.finish(),
  };
}
