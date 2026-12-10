import { Finisher, ToolCalls, index, mapReason, num, obj, str, type Context } from "../shared.js";
import type { Adapter, FinishReason } from "../types.js";

const REASONS: Record<string, FinishReason> = {
  end_turn: "stop",
  stop_sequence: "stop",
  max_tokens: "length",
  model_context_window_exceeded: "length",
  tool_use: "tool-calls",
  refusal: "content-filter",
};

/**
 * Anthropic Messages streaming (`stream: true`).
 * Event flow: message_start, then per content block content_block_start /
 * content_block_delta* / content_block_stop, then message_delta (stop_reason, usage)
 * and message_stop, which is required for a clean finish. Only `text` and client `tool_use`
 * blocks are surfaced; deltas of other known blocks (thinking, server_tool_use, ...) are
 * skipped silently. `ping` and unknown event types are ignored, as the docs recommend.
 * A closed tool_use block is only reported at message_stop with a successful stop reason.
 * Block events with an invalid `index` are skipped with a warning.
 */
export function anthropicAdapter(ctx: Context): Adapter {
  const tools = new ToolCalls(ctx);
  const fin = new Finisher(ctx, tools, "message_stop");
  /** Open blocks by index: the client tool id, or null for any other block type. */
  const blocks = new Map<number, string | null>();
  let inputTokens: number | undefined;
  let outputTokens = 0;

  const syncUsage = () => {
    if (inputTokens !== undefined) fin.usage = { inputTokens, outputTokens };
  };

  return {
    data(data) {
      const msg = ctx.parseData(data);
      if (!msg) return [];
      const type = str(msg.type);
      if (type === undefined) {
        ctx.warn("Anthropic event type must be a string");
        return [];
      }
      const blockIndex = index(msg.index);
      if (type.startsWith("content_block_") && blockIndex === undefined) {
        ctx.damage(`skipped ${type} with invalid index ${JSON.stringify(msg.index)}`);
        return [];
      }
      const i = blockIndex ?? -1;

      switch (type) {
        case "message_start": {
          const usage = obj(obj(msg.message).usage);
          inputTokens = num(usage.input_tokens);
          outputTokens = num(usage.output_tokens);
          syncUsage();
          return [];
        }
        case "content_block_start": {
          const block = ctx.object(msg.content_block, "Anthropic content_block");
          if (block.type === "tool_use") {
            const id = str(block.id) ?? tools.generatedId(`toolu_${i}`);
            const started = tools.start(id, str(block.name) ?? "");
            if (!started) return fin.fail(`duplicate tool call id ${id}`);
            blocks.set(i, id);
            return started;
          }
          blocks.set(i, null);
          const text = block.type === "text" ? str(block.text) : undefined;
          return text ? [{ type: "text-delta", text }] : [];
        }
        case "content_block_delta": {
          const delta = ctx.object(msg.delta, "Anthropic block delta");
          if (!blocks.has(i)) {
            ctx.damage(`content_block_delta for block ${i}, which was never started`);
            return [];
          }
          const toolId = blocks.get(i);
          if (delta.type === "text_delta") {
            const text = str(delta.text);
            return text ? [{ type: "text-delta", text }] : [];
          }
          if (delta.type === "input_json_delta" && toolId) {
            if (typeof delta.partial_json !== "string") {
              const message = "Anthropic partial_json must be a string";
              ctx.warn(message);
              return fin.fail(message);
            }
            return tools.delta(toolId, delta.partial_json);
          }
          return [];
        }
        case "content_block_stop": {
          const toolId = blocks.get(i);
          blocks.delete(i);
          if (toolId) tools.close(toolId);
          return [];
        }
        case "message_delta": {
          const reason = str(obj(msg.delta).stop_reason);
          if (reason !== undefined) fin.reason = mapReason(REASONS, reason);
          const usage = obj(msg.usage);
          if (typeof usage.output_tokens === "number") outputTokens = usage.output_tokens;
          if (typeof usage.input_tokens === "number") inputTokens = usage.input_tokens;
          syncUsage();
          return [];
        }
        case "message_stop":
          return fin.complete();
        case "error": {
          const error = obj(msg.error);
          return fin.fail(str(error.message) ?? str(error.type) ?? "provider error");
        }
        default:
          return [];
      }
    },
    end: () => fin.eof(),
    fail: (message) => fin.fail(message),
  };
}
