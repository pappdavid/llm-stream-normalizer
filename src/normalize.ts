import { anthropicAdapter } from "./providers/anthropic.js";
import { geminiAdapter } from "./providers/gemini.js";
import { openaiAdapter } from "./providers/openai.js";
import { Context } from "./shared.js";
import { SseParser } from "./sse.js";
import type { Adapter, NormalizeOptions, NormalizedEvent, Provider } from "./types.js";

const ADAPTERS: Record<Provider, (ctx: Context) => Adapter> = {
  openai: openaiAdapter,
  anthropic: anthropicAdapter,
  gemini: geminiAdapter,
};

export interface Normalizer {
  /** Feed the next piece of raw SSE text (any size, split anywhere). */
  push(text: string): NormalizedEvent[];
  /** Signal end of input. Always ends with exactly one finish event over the stream's lifetime. */
  end(): NormalizedEvent[];
}

/** Synchronous, push-based normaliser for one provider stream. */
export function createNormalizer(provider: Provider, options: NormalizeOptions = {}): Normalizer {
  const factory = ADAPTERS[provider];
  if (!factory) throw new TypeError(`unknown provider: ${String(provider)}`);
  const adapter = factory(new Context(options));
  const sse = new SseParser();
  return {
    push: (text) => sse.push(text).flatMap((m) => adapter.data(m.data, m.event)),
    end: () => [...sse.end().flatMap((m) => adapter.data(m.data, m.event)), ...adapter.end()],
  };
}

/** Normalise a complete recorded SSE body in one call. */
export function normalizeSse(provider: Provider, body: string, options?: NormalizeOptions): NormalizedEvent[] {
  const n = createNormalizer(provider, options);
  return [...n.push(body), ...n.end()];
}

/** Normalise an async byte or text stream (e.g. a fetch response body or a file stream). */
export async function* normalizeStream(
  provider: Provider,
  source: AsyncIterable<string | Uint8Array>,
  options?: NormalizeOptions,
): AsyncGenerator<NormalizedEvent> {
  const n = createNormalizer(provider, options);
  const decoder = new TextDecoder();
  for await (const chunk of source) {
    yield* n.push(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
  }
  yield* n.push(decoder.decode());
  yield* n.end();
}
