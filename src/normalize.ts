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
  /** Signal end of input. */
  end(): NormalizedEvent[];
  /** True once the finish event has been emitted. All later input is ignored. */
  readonly finished: boolean;
}

/** Synchronous, push-based normaliser for one provider stream. Emits exactly one finish event, last. */
export function createNormalizer(provider: Provider, options: NormalizeOptions = {}): Normalizer {
  const factory = ADAPTERS[provider];
  if (!factory) throw new TypeError(`unknown provider: ${String(provider)}`);
  const ctx = new Context(options);
  const adapter = factory(ctx);
  const sse = new SseParser();
  let finished = false;

  /** Run adapter steps until one emits finish; nothing after it is processed. */
  function take(steps: Array<() => NormalizedEvent[]>): NormalizedEvent[] {
    const out: NormalizedEvent[] = [];
    for (const step of steps) {
      if (finished) break;
      for (const event of step()) {
        out.push(event);
        if (event.type === "finish") {
          finished = true;
          break;
        }
      }
    }
    return out;
  }

  return {
    push: (text) => (finished ? [] : take(sse.push(text).map((m) => () => adapter.data(m.data, m.event)))),
    end: () => {
      if (finished) return [];
      if (sse.end()) ctx.warn("discarded an incomplete SSE event at end of input");
      return take([() => adapter.end()]);
    },
    get finished() {
      return finished;
    },
  };
}

/** Normalise a complete recorded SSE body in one call. */
export function normalizeSse(provider: Provider, body: string, options?: NormalizeOptions): NormalizedEvent[] {
  const n = createNormalizer(provider, options);
  return [...n.push(body), ...n.end()];
}

/**
 * Normalise an async stream (e.g. a fetch response body or a file stream). The source must yield
 * only strings or only Uint8Array chunks. Reading stops as soon as the finish event is emitted.
 */
export async function* normalizeStream(
  provider: Provider,
  source: AsyncIterable<string | Uint8Array>,
  options?: NormalizeOptions,
): AsyncGenerator<NormalizedEvent> {
  const n = createNormalizer(provider, options);
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true }); // SseParser strips the BOM itself
  let kind: "string" | "bytes" | undefined;
  for await (const chunk of source) {
    const k = typeof chunk === "string" ? "string" : "bytes";
    if ((kind ??= k) !== k) throw new TypeError("source must yield only strings or only Uint8Array chunks");
    yield* n.push(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
    if (n.finished) return;
  }
  yield* n.push(decoder.decode());
  yield* n.end();
}
