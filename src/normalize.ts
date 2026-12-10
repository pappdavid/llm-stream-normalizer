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
  /** The input source failed; finish with reason "error" and this message. */
  fail(message: string): NormalizedEvent[];
  /** True once the finish event has been emitted. All later input is ignored. */
  readonly finished: boolean;
}

/** Synchronous, push-based normaliser for one provider stream. Emits exactly one finish event, last. */
export function createNormalizer(provider: Provider, options: NormalizeOptions = {}): Normalizer {
  if (!Object.hasOwn(ADAPTERS, provider)) throw new TypeError(`unknown provider: ${String(provider)}`);
  const factory = ADAPTERS[provider];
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
      if (sse.end()) {
        ctx.damagedData = true;
        ctx.warn("discarded an incomplete SSE event at end of input");
      }
      return take([() => adapter.end()]);
    },
    fail: (message) => (finished ? [] : take([() => adapter.fail(message)])),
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
 * If the source itself throws (e.g. a dropped connection), the stream finishes with reason "error".
 * Errors raised by this library (strict-mode NormalizeError, mixed-chunk TypeError) are thrown.
 */
export async function* normalizeStream(
  provider: Provider,
  source: AsyncIterable<string | Uint8Array>,
  options?: NormalizeOptions,
): AsyncGenerator<NormalizedEvent> {
  const n = createNormalizer(provider, options);
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true }); // SseParser strips the BOM itself
  const it = source[Symbol.asyncIterator]();
  let kind: "string" | "bytes" | undefined;
  let exhausted = false;
  try {
    for (;;) {
      let next: IteratorResult<string | Uint8Array>;
      try {
        next = await it.next();
      } catch (err) {
        exhausted = true;
        yield* n.fail(`source failed: ${err instanceof Error ? err.message : String(err)}`);
        return;
      }
      if (next.done) {
        exhausted = true;
        break;
      }
      const chunk = next.value;
      const k = typeof chunk === "string" ? "string" : "bytes";
      if ((kind ??= k) !== k) throw new TypeError("source must yield only strings or only Uint8Array chunks");
      yield* n.push(typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true }));
      if (n.finished) return;
    }
  } finally {
    if (!exhausted) {
      try {
        await it.return?.();
      } catch {
        // Cleanup must not replace a finish event or the primary validation error.
      }
    }
  }
  yield* n.push(decoder.decode());
  yield* n.end();
}
