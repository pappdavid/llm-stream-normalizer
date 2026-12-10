import type { Provider } from "./types.js";

// Optional live mode: one streaming request with a `get_weather` tool. Tests only use a stub fetch.
// There is no default model: model names get retired, so the caller must pass --model.
export const API_KEY_ENV: Record<Provider, string> = {
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  gemini: "GEMINI_API_KEY",
};

const TOOL = {
  name: "get_weather",
  description: "Get the current weather for a city.",
  parameters: {
    type: "object",
    properties: { city: { type: "string" }, unit: { type: "string", enum: ["celsius", "fahrenheit"] } },
    required: ["city"],
  },
};

interface LiveRequest {
  url: string;
  headers: Record<string, string>;
  body: unknown;
}

export function buildLiveRequest(provider: Provider, apiKey: string, model: string, prompt: string): LiveRequest {
  const json = { "content-type": "application/json" };
  switch (provider) {
    case "openai":
      return {
        url: "https://api.openai.com/v1/chat/completions",
        headers: { ...json, authorization: `Bearer ${apiKey}` },
        body: {
          model,
          stream: true,
          stream_options: { include_usage: true },
          messages: [{ role: "user", content: prompt }],
          tools: [{ type: "function", function: TOOL }],
        },
      };
    case "anthropic":
      return {
        url: "https://api.anthropic.com/v1/messages",
        headers: { ...json, "x-api-key": apiKey, "anthropic-version": "2023-06-01" },
        body: {
          model,
          max_tokens: 1024,
          stream: true,
          messages: [{ role: "user", content: prompt }],
          tools: [{ name: TOOL.name, description: TOOL.description, input_schema: TOOL.parameters }],
        },
      };
    case "gemini":
      return {
        url: `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse`,
        headers: { ...json, "x-goog-api-key": apiKey },
        body: {
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          tools: [{ functionDeclarations: [TOOL] }],
        },
      };
  }
}

/** Open a live stream and return its body as an async iterable of bytes. */
export async function openLiveStream(
  provider: Provider,
  apiKey: string,
  model: string,
  prompt: string,
  fetchImpl: typeof fetch = fetch,
): Promise<AsyncIterable<Uint8Array>> {
  const req = buildLiveRequest(provider, apiKey, model, prompt);
  const res = await fetchImpl(req.url, { method: "POST", headers: req.headers, body: JSON.stringify(req.body) });
  if (!res.ok || !res.body) {
    const detail = await res.text().catch(() => "");
    throw new Error(`${provider} returned HTTP ${res.status}: ${detail.slice(0, 500)}`);
  }
  return res.body;
}
