import { describe, expect, it } from "vitest";
import { openLiveStream } from "../src/live.js";
import type { Provider } from "../src/types.js";

// Offline only: a stub fetch captures the exact request --live would send. Nothing leaves the machine.
async function capture(provider: Provider) {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const stub: typeof fetch = async (url, init) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response("data: [DONE]\n\n");
  };
  await openLiveStream(provider, "KEY", "MODEL", "PROMPT", stub);
  expect(calls).toHaveLength(1);
  const [call] = calls;
  return { url: call?.url, method: call?.init.method, headers: call?.init.headers, body: JSON.parse(String(call?.init.body)) };
}

const PARAMS = {
  type: "object",
  properties: { city: { type: "string" }, unit: { type: "string", enum: ["celsius", "fahrenheit"] } },
  required: ["city"],
};
const DESCRIPTION = "Get the current weather for a city.";

describe("live request contract", () => {
  it("openai: Chat Completions, bearer auth, streaming with usage, one function tool", async () => {
    expect(await capture("openai")).toEqual({
      url: "https://api.openai.com/v1/chat/completions",
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer KEY" },
      body: {
        model: "MODEL",
        stream: true,
        stream_options: { include_usage: true },
        messages: [{ role: "user", content: "PROMPT" }],
        tools: [{ type: "function", function: { name: "get_weather", description: DESCRIPTION, parameters: PARAMS } }],
      },
    });
  });

  it("anthropic: Messages, x-api-key and anthropic-version, streaming, input_schema tool", async () => {
    expect(await capture("anthropic")).toEqual({
      url: "https://api.anthropic.com/v1/messages",
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": "KEY", "anthropic-version": "2023-06-01" },
      body: {
        model: "MODEL",
        max_tokens: 1024,
        stream: true,
        messages: [{ role: "user", content: "PROMPT" }],
        tools: [{ name: "get_weather", description: DESCRIPTION, input_schema: PARAMS }],
      },
    });
  });

  it("gemini: streamGenerateContent with alt=sse, x-goog-api-key, functionDeclarations", async () => {
    expect(await capture("gemini")).toEqual({
      url: "https://generativelanguage.googleapis.com/v1beta/models/MODEL:streamGenerateContent?alt=sse",
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": "KEY" },
      body: {
        contents: [{ role: "user", parts: [{ text: "PROMPT" }] }],
        tools: [{ functionDeclarations: [{ name: "get_weather", description: DESCRIPTION, parameters: PARAMS }] }],
      },
    });
  });

  it("throws with the HTTP status on a non-2xx response", async () => {
    const stub: typeof fetch = async () => new Response("nope", { status: 401 });
    await expect(openLiveStream("openai", "KEY", "MODEL", "PROMPT", stub)).rejects.toThrow("HTTP 401: nope");
  });
});
