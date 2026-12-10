import { Finisher, ToolCalls, arr, index, isObj, mapReason, num, obj, str, type Context } from "../shared.js";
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
 * Each SSE `data:` line is a `chat.completion.chunk`; the stream is only complete at `data: [DONE]`.
 * With `stream_options.include_usage`, a chunk with empty `choices` carries usage before `[DONE]`.
 * Tool calls are closed by `finish_reason` and only reported on `stop` / `tool_calls`; on `length` or
 * `content_filter` they are dropped. Legacy `delta.function_call` is handled as one tool call.
 * Refusal text is emitted as text, and a refused `stop` becomes "content-filter".
 * Only choice index 0 is normalised; choices or tool calls with an invalid index are skipped with a warning.
 */
export function openaiAdapter(ctx: Context): Adapter {
  const tools = new ToolCalls(ctx);
  const fin = new Finisher(ctx, tools, "[DONE]");
  const idsByKey = new Map<string, string>();
  let refused = false;

  function call(key: string, id: string | undefined, fn: Record<string, unknown>): NormalizedEvent[] {
    const out: NormalizedEvent[] = [];
    let known = idsByKey.get(key);
    if (known === undefined) {
      known = id ?? `call_${key}`;
      idsByKey.set(key, known);
      out.push(...tools.start(known, str(fn.name) ?? ""));
    }
    const args = str(fn.arguments);
    if (args !== undefined) out.push(...tools.delta(known, args));
    return out;
  }

  return {
    data(data) {
      if (data === "[DONE]") return fin.complete();
      const chunk = ctx.parseData(data);
      if (!chunk) return [];
      if (isObj(chunk.error)) return fin.fail(str(chunk.error.message) ?? "provider error");

      const out: NormalizedEvent[] = [];
      if (isObj(chunk.usage)) {
        fin.usage = { inputTokens: num(chunk.usage.prompt_tokens), outputTokens: num(chunk.usage.completion_tokens) };
      }
      for (const choice of arr(chunk.choices)) {
        if (!isObj(choice)) continue;
        const choiceIndex = index(choice.index);
        if (choiceIndex === undefined) ctx.warn(`skipped choice with invalid index ${JSON.stringify(choice.index)}`);
        if (choiceIndex !== 0) continue;
        const delta = obj(choice.delta);
        const content = str(delta.content);
        if (content) out.push({ type: "text-delta", text: content });
        const refusal = str(delta.refusal);
        if (refusal) {
          refused = true;
          out.push({ type: "text-delta", text: refusal });
        }
        for (const tc of arr(delta.tool_calls)) {
          if (!isObj(tc)) continue;
          const tcIndex = index(tc.index);
          if (tcIndex === undefined) ctx.warn(`skipped tool call fragment with invalid index ${JSON.stringify(tc.index)}`);
          else out.push(...call(String(tcIndex), str(tc.id), obj(tc.function)));
        }
        if (isObj(delta.function_call)) out.push(...call("legacy", "function_call", delta.function_call));

        const reason = str(choice.finish_reason);
        if (reason !== undefined) {
          fin.reason = refused && reason === "stop" ? "content-filter" : mapReason(REASONS, reason);
          tools.closeAll();
          out.push(...tools.settle(fin.reason));
        }
      }
      return out;
    },
    end: () => fin.eof(),
    fail: (message) => fin.fail(message),
  };
}
