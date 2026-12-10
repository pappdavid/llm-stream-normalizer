import { describe, expect, it } from "vitest";
import { normalizeSse, PROVIDERS, type NormalizedEvent } from "../src/index.js";
import { fixture } from "./helpers.js";

const openaiArgsChunk = (args: string) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: args } }] } }] })}\n\n`;

const anthropicArgsChunk = (json: string) =>
  `event: content_block_delta\ndata: ${JSON.stringify({ type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: json } })}\n\n`;

const ends = (events: NormalizedEvent[]) => events.filter((e) => e.type === "tool-call-end");

describe("tool-call argument assembly", () => {
  it.each(PROVIDERS)("%s: concatenated deltas equal the JSON that was parsed into args", (provider) => {
    const events = normalizeSse(provider, fixture(provider, "tool-call"));
    const joined = events.flatMap((e) => (e.type === "tool-call-delta" ? [e.argsDelta] : [])).join("");
    const [end] = ends(events);
    expect(JSON.parse(joined)).toEqual(end?.type === "tool-call-end" ? end.args : undefined);
  });

  it("handles fragments split inside escape sequences and multi-byte characters", () => {
    const value = { query: 'say "hi"\nthen \\ leave', city: "Győr", nested: { list: [1, 2.5, null, true] } };
    const json = JSON.stringify(value);
    const parts = json.match(/.{1,3}/gsu) ?? [];
    const body =
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "search", arguments: "" } }] } }] })}\n\n` +
      parts.map((p) => openaiArgsChunk(p)).join("") +
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] })}\n\ndata: [DONE]\n\n`;
    expect(ends(normalizeSse("openai", body))).toEqual([{ type: "tool-call-end", id: "c1", args: value }]);
  });

  it("assembles parallel OpenAI tool calls independently by index", () => {
    const start = (index: number, id: string) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index, id, function: { name: "f", arguments: "" } }] } }] })}\n\n`;
    const frag = (index: number, args: string) =>
      `data: ${JSON.stringify({ choices: [{ index: 0, delta: { tool_calls: [{ index, function: { arguments: args } }] } }] })}\n\n`;
    const body =
      start(0, "a") + frag(0, '{"n":') + start(1, "b") + frag(1, '{"n":') + frag(0, "1}") + frag(1, "2}") +
      `data: {"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\ndata: [DONE]\n\n`;
    expect(ends(normalizeSse("openai", body))).toEqual([
      { type: "tool-call-end", id: "a", args: { n: 1 } },
      { type: "tool-call-end", id: "b", args: { n: 2 } },
    ]);
  });

  it("treats a tool call with no argument fragments as {}", () => {
    const body =
      `event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"t1","name":"now","input":{}}}\n\n` +
      anthropicArgsChunk("") +
      `event: content_block_stop\ndata: {"type":"content_block_stop","index":0}\n\n` +
      `event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"tool_use"}}\n\n` +
      `event: message_stop\ndata: {"type":"message_stop"}\n\n`;
    expect(ends(normalizeSse("anthropic", body))).toEqual([{ type: "tool-call-end", id: "t1", args: {} }]);
  });
});
