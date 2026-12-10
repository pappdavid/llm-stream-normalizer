import { Finisher, ToolCalls, index, isObj, mapReason, num, str, type Context } from "../shared.js";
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
  const callsByKey = new Map<string, { id: string; name: string }>();
  let refused = false;

  function call(key: string, id: string | undefined, fn: Record<string, unknown>): NormalizedEvent[] {
    const out: NormalizedEvent[] = [];
    let known = callsByKey.get(key);
    const name = str(fn.name) ?? "";
    if (known && ((id !== undefined && id !== known.id) || (name.trim() && known.name && name !== known.name))) {
      const message = "unsupported OpenAI tool identity change (IDs must arrive first; names must be whole)";
      ctx.warn(message);
      return fin.fail(message);
    }
    if (Object.hasOwn(fn, "arguments") && typeof fn.arguments !== "string") {
      const message = "OpenAI function.arguments must be a string";
      ctx.warn(message);
      return fin.fail(message);
    }
    if (known === undefined) {
      known = { id: id ?? tools.generatedId(`call_${key}`), name: name.trim() ? name : "" };
      const started = tools.start(known.id, name);
      if (!started) return fin.fail(`duplicate tool call id ${known.id}`);
      callsByKey.set(key, known);
      out.push(...started);
    } else {
      out.push(...tools.setName(known.id, name));
      if (name.trim()) known.name = name;
    }
    const args = str(fn.arguments);
    if (args !== undefined) out.push(...tools.delta(known.id, args));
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
      for (const choice of ctx.array(chunk.choices, "OpenAI choices")) {
        if (!isObj(choice)) {
          ctx.damage("OpenAI choice must be an object");
          continue;
        }
        const choiceIndex = index(choice.index);
        if (choiceIndex === undefined) ctx.damage(`skipped choice with invalid index ${JSON.stringify(choice.index)}`);
        if (choiceIndex !== 0) continue;
        const delta = ctx.object(choice.delta, "OpenAI delta");
        const content = str(delta.content);
        if (content) out.push({ type: "text-delta", text: content });
        const refusal = str(delta.refusal);
        if (refusal) {
          refused = true;
          out.push({ type: "text-delta", text: refusal });
        }
        for (const tc of ctx.array(delta.tool_calls, "OpenAI delta.tool_calls")) {
          if (!isObj(tc)) {
            ctx.damage("OpenAI tool call fragment must be an object");
            continue;
          }
          if (tc.type !== undefined && tc.type !== "function") {
            const message = "unsupported OpenAI tool type (only function tools are supported)";
            ctx.warn(message);
            return [...out, ...fin.fail(message)];
          }
          const tcIndex = index(tc.index);
          if (tcIndex === undefined) ctx.damage(`skipped tool call fragment with invalid index ${JSON.stringify(tc.index)}`);
          else {
            out.push(...call(String(tcIndex), str(tc.id), ctx.object(tc.function, "OpenAI tool call function")));
            if (out.at(-1)?.type === "finish") return out;
          }
        }
        if (delta.function_call !== undefined) {
          out.push(...call("legacy", "function_call", ctx.object(delta.function_call, "OpenAI function_call")));
        }

        const reason = str(choice.finish_reason);
        if (reason !== undefined) {
          fin.reason = refused && reason === "stop" ? "content-filter" : mapReason(REASONS, reason);
          tools.closeAll();
        }
      }
      return out;
    },
    end: () => fin.eof(),
    fail: (message) => fin.fail(message),
  };
}
