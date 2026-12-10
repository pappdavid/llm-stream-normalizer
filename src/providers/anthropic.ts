import { Finisher, ToolCalls, num, obj, str, type Context } from "../shared.js";
import type { Adapter, FinishReason, NormalizedEvent } from "../types.js";

const REASONS: Record<string, FinishReason> = {
  end_turn: "stop",
  stop_sequence: "stop",
  max_tokens: "length",
  tool_use: "tool-calls",
  refusal: "content-filter",
};

/**
 * Anthropic Messages streaming (`stream: true`).
 * Event flow: message_start, then per content block content_block_start /
 * content_block_delta* / content_block_stop, then message_delta (stop_reason, usage)
 * and message_stop. `ping` and unknown event types are ignored, as the docs recommend.
 * Thinking blocks are not surfaced.
 */
export function anthropicAdapter(ctx: Context): Adapter {
  const tools = new ToolCalls(ctx);
  const fin = new Finisher(ctx, tools);
  const toolIdByBlock = new Map<number, string>();
  let inputTokens: number | undefined;
  let outputTokens = 0;

  return {
    data(data) {
      const msg = ctx.parseData(data);
      if (!msg) return [];
      const index = num(msg.index);

      switch (msg.type) {
        case "message_start": {
          const usage = obj(obj(msg.message).usage);
          inputTokens = num(usage.input_tokens);
          outputTokens = num(usage.output_tokens);
          return [];
        }
        case "content_block_start": {
          const block = obj(msg.content_block);
          if (block.type === "tool_use") {
            const id = str(block.id) ?? `toolu_${index}`;
            toolIdByBlock.set(index, id);
            return tools.start(id, str(block.name) ?? "");
          }
          const text = block.type === "text" ? str(block.text) : undefined;
          return text ? [{ type: "text-delta", text }] : [];
        }
        case "content_block_delta": {
          const delta = obj(msg.delta);
          if (delta.type === "text_delta") {
            const text = str(delta.text);
            return text ? [{ type: "text-delta", text }] : [];
          }
          if (delta.type === "input_json_delta") {
            const id = toolIdByBlock.get(index);
            if (id === undefined) {
              ctx.warn(`input_json_delta for block ${index}, which is not an open tool_use block`);
              return [];
            }
            return tools.delta(id, str(delta.partial_json) ?? "");
          }
          return [];
        }
        case "content_block_stop": {
          const id = toolIdByBlock.get(index);
          if (id === undefined) return [];
          toolIdByBlock.delete(index);
          return tools.end(id);
        }
        case "message_delta": {
          const reason = str(obj(msg.delta).stop_reason);
          if (reason !== undefined) fin.reason = REASONS[reason] ?? "other";
          const usage = obj(msg.usage);
          if (typeof usage.output_tokens === "number") outputTokens = usage.output_tokens;
          if (typeof usage.input_tokens === "number") inputTokens = usage.input_tokens;
          return [];
        }
        case "message_stop":
          return finishWithUsage();
        case "error": {
          const error = obj(msg.error);
          return fin.fail(str(error.message) ?? str(error.type) ?? "provider error");
        }
        default:
          return [];
      }
    },
    end: () => finishWithUsage(),
  };

  function finishWithUsage(): NormalizedEvent[] {
    if (inputTokens !== undefined) fin.usage = { inputTokens, outputTokens };
    return fin.finish();
  }
}
