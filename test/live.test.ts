import { describe, expect, it } from "vitest";
import { buildLiveRequest } from "../src/live.js";

// Offline only: checks the request shape that --live would send. Nothing is fetched.
describe("live request builder", () => {
  it("builds a streaming OpenAI request with usage and the tool", () => {
    const req = buildLiveRequest("openai", "k", "m", "hi");
    expect(req.url).toBe("https://api.openai.com/v1/chat/completions");
    expect(req.headers.authorization).toBe("Bearer k");
    expect(req.body).toMatchObject({ model: "m", stream: true, stream_options: { include_usage: true } });
  });

  it("builds a streaming Anthropic request with input_schema", () => {
    const req = buildLiveRequest("anthropic", "k", "m", "hi");
    expect(req.headers["x-api-key"]).toBe("k");
    expect(req.body).toMatchObject({ model: "m", stream: true, tools: [{ name: "get_weather", input_schema: { type: "object" } }] });
  });

  it("asks Gemini for SSE framing", () => {
    const req = buildLiveRequest("gemini", "k", "gemini-x", "hi");
    expect(req.url).toBe("https://generativelanguage.googleapis.com/v1beta/models/gemini-x:streamGenerateContent?alt=sse");
    expect(req.headers["x-goog-api-key"]).toBe("k");
  });
});
