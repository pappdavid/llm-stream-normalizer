import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli, type CliIO } from "../src/run-cli.js";
import { fixture } from "./helpers.js";

/** Offline CLI harness: fake stdin/env, captured output, and a fetch stub that records calls. */
function harness(stdin: string[] = [], env: Record<string, string> = {}, response?: string) {
  const out: string[] = [];
  const err: string[] = [];
  const requests: string[] = [];
  const io: CliIO = {
    env,
    stdin: (async function* () {
      yield* stdin;
    })(),
    stdout: (l) => out.push(l),
    stderr: (l) => err.push(l),
    fetch: async (url) => {
      requests.push(String(url));
      if (response === undefined) throw new Error("network must not be used");
      return new Response(response);
    },
  };
  return { io, out, err, requests, events: () => out.map((l) => JSON.parse(l) as { type: string; reason?: string }) };
}

const fixturePath = (p: string) => fileURLToPath(new URL(`../fixtures/${p}`, import.meta.url));

describe("CLI", () => {
  it("normalises a fixture file and exits 0", async () => {
    const h = harness();
    expect(await runCli(["anthropic", fixturePath("anthropic/tool-call.sse")], h.io)).toBe(0);
    expect(h.events().at(-1)).toMatchObject({ type: "finish", reason: "tool-calls" });
  });

  it("reads stdin with '-'", async () => {
    const h = harness([fixture("gemini", "text")]);
    expect(await runCli(["gemini", "-"], h.io)).toBe(0);
    expect(h.events().map((e) => e.type)).toEqual(["text-delta", "text-delta", "finish"]);
  });

  it("exits 3 but still prints the finish line on a provider error", async () => {
    const h = harness(['data: {"error":{"message":"Rate limit reached"}}\n\n']);
    expect(await runCli(["openai", "-"], h.io)).toBe(3);
    expect(h.events()).toEqual([{ type: "finish", reason: "error", error: "Rate limit reached" }]);
  });

  it("exits 3 on a truncated stream and warns on stderr", async () => {
    const h = harness([fixture("openai", "text").replace("data: [DONE]\n\n", "")]);
    expect(await runCli(["openai", "-"], h.io)).toBe(3);
    expect(h.err).toEqual(["warning: stream ended before [DONE]"]);
  });

  it("exits 1 in strict mode on a malformed chunk", async () => {
    const h = harness(["data: {bad\n\n"]);
    expect(await runCli(["openai", "-", "--strict"], h.io)).toBe(1);
    expect(h.err[0]).toMatch(/^NormalizeError: malformed JSON chunk/);
  });

  it("exits 1 for a missing file", async () => {
    const h = harness();
    expect(await runCli(["openai", "does-not-exist.sse"], h.io)).toBe(1);
  });

  it.each([
    [["--live", "openai", "--model", "m"], {}, "OPENAI_API_KEY"],
    [["--live", "anthropic"], { ANTHROPIC_API_KEY: "k" }, "--model"],
    [["--live", "nope", "--model", "m"], {}, "unknown provider"],
    [["openai"], {}, "Usage"],
    [["openai", "a.sse", "extra.sse"], {}, "Usage"],
    [["--live", "openai", "--model", "m", "openai", "fixtures/openai/text.sse"], { OPENAI_API_KEY: "k" }, "does not take"],
    [["--live", "openai", "--model", "m", "-"], { OPENAI_API_KEY: "k" }, "does not take"],
    [["openai", "-", "--model", "m"], { OPENAI_API_KEY: "k" }, "only apply to --live"],
    [["openai", "-", "--prompt", "hi"], {}, "only apply to --live"],
    [["--live", "openai", "--model"], { OPENAI_API_KEY: "k" }, "argument missing"],
    [["--live", "openai", "--model", "--strict"], { OPENAI_API_KEY: "k" }, "ambiguous"],
    [["openai", "-", "--bogus"], {}, "Unknown option"],
  ])("exits 2 without sending a request: %j", async (argv, env, message) => {
    const h = harness([], env);
    expect(await runCli(argv, h.io)).toBe(2);
    expect(h.err.join("\n")).toContain(message);
    expect(h.requests).toEqual([]);
  });

  it("exits 3 on a Gemini failure finish reason, keeping finishMessage", async () => {
    const frame = { candidates: [{ index: 0, content: { parts: [] }, finishReason: "MALFORMED_RESPONSE", finishMessage: "bad output" }] };
    const h = harness([`data: ${JSON.stringify(frame)}\n\n`]);
    expect(await runCli(["gemini", "-"], h.io)).toBe(3);
    expect(h.events()).toEqual([{ type: "finish", reason: "error", error: "MALFORMED_RESPONSE: bad output" }]);
  });

  it("live mode streams through the injected fetch (stubbed, offline)", async () => {
    const h = harness([], { GEMINI_API_KEY: "k" }, fixture("gemini", "tool-call"));
    expect(await runCli(["--live", "gemini", "--model", "some-model"], h.io)).toBe(0);
    expect(h.requests).toEqual([
      "https://generativelanguage.googleapis.com/v1beta/models/some-model:streamGenerateContent?alt=sse",
    ]);
    expect(h.events().at(-1)).toMatchObject({ type: "finish", reason: "tool-calls" });
  });
});
