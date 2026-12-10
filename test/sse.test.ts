import { describe, expect, it } from "vitest";
import { SseParser } from "../src/index.js";

const parseAll = (...chunks: string[]) => {
  const p = new SseParser();
  return [...chunks.flatMap((c) => p.push(c)), ...p.end()];
};

describe("SseParser", () => {
  it("parses event and data fields, ignoring comments, id and retry", () => {
    expect(parseAll(": keep-alive\nid: 7\nretry: 100\nevent: ping\ndata: {}\n\ndata:no-space\n\n")).toEqual([
      { event: "ping", data: "{}" },
      { event: undefined, data: "no-space" },
    ]);
  });

  it("joins multi-line data with newlines", () => {
    expect(parseAll("data: a\ndata: b\n\n")).toEqual([{ event: undefined, data: "a\nb" }]);
  });

  it("does not treat a CRLF split across chunks as two line breaks", () => {
    expect(parseAll("data: x\r", "\ndata: y\r\n\r\n")).toEqual([{ event: undefined, data: "x\ny" }]);
  });

  it("supports bare CR line endings", () => {
    expect(parseAll("data: x\r\rdata: y\r\r")).toEqual([
      { event: undefined, data: "x" },
      { event: undefined, data: "y" },
    ]);
  });

  it("dispatches a final event that lacks the trailing blank line", () => {
    expect(parseAll("data: [DONE]")).toEqual([{ event: undefined, data: "[DONE]" }]);
  });

  it("skips blank-line-only events", () => {
    expect(parseAll("\n\n\nevent: x\n\n")).toEqual([]);
  });
});
