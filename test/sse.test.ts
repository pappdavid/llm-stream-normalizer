import { describe, expect, it } from "vitest";
import { SseParser, type SseMessage } from "../src/index.js";

const parseAll = (...chunks: string[]): { messages: SseMessage[]; discarded: boolean } => {
  const p = new SseParser();
  const messages = chunks.flatMap((c) => p.push(c));
  return { messages, discarded: p.end() };
};

describe("SseParser", () => {
  it("parses event and data fields, ignoring comments, id and retry", () => {
    expect(parseAll(": keep-alive\nid: 7\nretry: 100\nevent: ping\ndata: {}\n\ndata:no-space\n\n").messages).toEqual([
      { event: "ping", data: "{}" },
      { event: undefined, data: "no-space" },
    ]);
  });

  it("joins multi-line data with newlines", () => {
    expect(parseAll("data: a\ndata: b\n\n").messages).toEqual([{ event: undefined, data: "a\nb" }]);
  });

  it("does not treat a CRLF split across chunks as two line breaks", () => {
    expect(parseAll("data: x\r", "\ndata: y\r\n\r\n").messages).toEqual([{ event: undefined, data: "x\ny" }]);
  });

  it("supports bare CR line endings", () => {
    expect(parseAll("data: x\r\rdata: y\r\r").messages).toEqual([
      { event: undefined, data: "x" },
      { event: undefined, data: "y" },
    ]);
  });

  it.each([
    ["no line break", "data: [DONE]"],
    ["one line break", "data: [DONE]\n"],
    ["a split CRLF", "data: [DONE]\r"],
  ])("discards an event that lacks its blank line at end of input (%s)", (_, body) => {
    expect(parseAll("data: first\n\n", body)).toEqual({ messages: [{ event: undefined, data: "first" }], discarded: true });
  });

  it("reports nothing discarded after a clean end", () => {
    expect(parseAll("data: a\n\n").discarded).toBe(false);
    expect(parseAll("\n\n\nevent: x\n\n")).toEqual({ messages: [], discarded: false });
  });

  it("strips exactly one leading BOM, even when it arrives in its own chunk", () => {
    const expected = [{ event: undefined, data: "x" }];
    expect(parseAll("﻿data: x\n\n").messages).toEqual(expected);
    expect(parseAll("", "﻿", "data: x\n\n").messages).toEqual(expected);
    // A second BOM is part of the field name ("﻿data"), which is unknown and ignored.
    expect(parseAll("﻿﻿data: x\n\n").messages).toEqual([]);
    // A BOM later in the stream is not stripped.
    expect(parseAll("data: a\n\n", "﻿data: x\n\n").messages).toEqual([{ event: undefined, data: "a" }]);
  });
});

describe("SseParser performance", () => {
  it("handles a 300 KB line fed one character at a time in linear time", () => {
    const payload = "x".repeat(300_000);
    const text = `data: ${payload}\n\n`;
    const p = new SseParser();
    const t0 = performance.now();
    const out: SseMessage[] = [];
    for (const ch of text) out.push(...p.push(ch));
    const ms = performance.now() - t0;
    expect(out).toEqual([{ event: undefined, data: payload }]);
    // The old quadratic version needed several seconds here; linear scanning takes tens of ms.
    expect(ms).toBeLessThan(2000);
  });
});
