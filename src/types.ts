export type Provider = "openai" | "anthropic" | "gemini";
export const PROVIDERS: readonly Provider[] = ["openai", "anthropic", "gemini"];

export type FinishReason = "stop" | "length" | "tool-calls" | "content-filter" | "error" | "other";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

/** The single event shape every provider stream is normalised into. */
export type NormalizedEvent =
  | { type: "text-delta"; text: string }
  | { type: "tool-call-start"; id: string; name: string }
  | { type: "tool-call-delta"; id: string; argsDelta: string }
  /** `args` is the parsed JSON object, or `null` if the accumulated arguments were not valid JSON. */
  | { type: "tool-call-end"; id: string; args: unknown }
  /** `error` is only set when the provider reported an error or the stream was cut short. */
  | { type: "finish"; reason: FinishReason; usage?: Usage; error?: string };

export interface NormalizeOptions {
  /** Throw a NormalizeError on malformed input instead of skipping it. Default: false. */
  strict?: boolean;
  /** Called with a description of every malformed or unexpected chunk that was skipped. */
  onWarning?: (message: string) => void;
}

export class NormalizeError extends Error {
  override name = "NormalizeError";
}

/** Per-provider state machine. Receives one decoded SSE message at a time. */
export interface Adapter {
  data(data: string, event: string | undefined): NormalizedEvent[];
  end(): NormalizedEvent[];
  /** The input itself failed (e.g. the connection dropped). */
  fail(message: string): NormalizedEvent[];
}
