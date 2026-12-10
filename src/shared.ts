import { NormalizeError, type FinishReason, type NormalizeOptions, type NormalizedEvent, type Usage } from "./types.js";

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
export const obj = (v: unknown): Obj => (isObj(v) ? v : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
/** For token counts only: anything that is not a finite number counts as 0. */
export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
/** For routing (choice, candidate, block and tool indexes): a non-negative integer or undefined. */
export const index = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : undefined;

/** Map a provider reason string; only own keys count, so "toString" is not a known reason. */
export function mapReason(table: Record<string, FinishReason>, raw: string): FinishReason {
  return Object.hasOwn(table, raw) ? (table[raw] as FinishReason) : "other";
}

/** Only these finish reasons mean that generation (and so any pending tool call) completed normally. */
const COMPLETED: ReadonlySet<FinishReason> = new Set(["stop", "tool-calls"]);

const preview = (s: string): string => JSON.stringify(s.length > 80 ? `${s.slice(0, 80)}...` : s);

/** Shared per-stream context: warning policy and JSON decoding. */
export class Context {
  constructor(private readonly options: NormalizeOptions) {}

  warn(message: string): void {
    if (this.options.strict) throw new NormalizeError(message);
    this.options.onWarning?.(message);
  }

  /** Parse one SSE data payload; returns undefined (after warning) if it is not a JSON object. */
  parseData(data: string): Obj | undefined {
    let value: unknown;
    try {
      value = JSON.parse(data);
    } catch {
      this.warn(`malformed JSON chunk: ${preview(data)}`);
      return undefined;
    }
    if (isObj(value)) return value;
    this.warn(`chunk is not a JSON object: ${preview(data)}`);
    return undefined;
  }
}

/**
 * Tracks tool calls: open (receiving argument fragments), closed by the provider (waiting for the
 * response's finish reason), and reported. Arguments must be a JSON object.
 */
export class ToolCalls {
  private readonly open = new Map<string, string>();
  private readonly closed = new Map<string, string>();
  count = 0;

  constructor(private readonly ctx: Context) {}

  start(id: string, name: string): NormalizedEvent[] {
    this.open.set(id, "");
    this.count++;
    return [{ type: "tool-call-start", id, name }];
  }

  delta(id: string, argsDelta: string): NormalizedEvent[] {
    const sofar = this.open.get(id);
    if (sofar === undefined) {
      this.ctx.warn(`argument fragment for unknown tool call ${id}`);
      return [];
    }
    if (argsDelta === "") return [];
    this.open.set(id, sofar + argsDelta);
    return [{ type: "tool-call-delta", id, argsDelta }];
  }

  /** The provider closed this call; it is reported once the finish reason is known (see settle). */
  close(id: string): void {
    const raw = this.open.get(id);
    if (raw === undefined) return;
    this.open.delete(id);
    this.closed.set(id, raw);
  }

  closeAll(): void {
    for (const id of [...this.open.keys()]) this.close(id);
  }

  /**
   * The response's finish reason is known. On "stop" or "tool-calls" the closed calls are reported.
   * On anything else (e.g. "length") every pending call is dropped, since its arguments may be cut off.
   */
  settle(reason: FinishReason): NormalizedEvent[] {
    if (!COMPLETED.has(reason)) {
      this.abandon();
      return [];
    }
    const out = [...this.closed].map(([id, raw]) => this.report(id, raw));
    this.closed.clear();
    return out;
  }

  /** Drop every pending call. Dropped calls never get a tool-call-end. Returns how many were dropped. */
  abandon(): number {
    const n = this.open.size + this.closed.size;
    this.open.clear();
    this.closed.clear();
    return n;
  }

  /** No fragments at all means no arguments ({}). Anything else must parse to a JSON object. */
  private report(id: string, raw: string): NormalizedEvent {
    if (raw === "") return { type: "tool-call-end", id, args: {} };
    let args: unknown;
    try {
      args = JSON.parse(raw);
    } catch {
      this.ctx.warn(`tool call ${id} arguments are not valid JSON: ${preview(raw)}`);
      return { type: "tool-call-end", id, args: null };
    }
    if (isObj(args)) return { type: "tool-call-end", id, args };
    this.ctx.warn(`tool call ${id} arguments are not a JSON object: ${preview(raw)}`);
    return { type: "tool-call-end", id, args: null };
  }
}

/**
 * Emits exactly one finish event. The model's stop reason (`reason`) is not enough on its own:
 * a clean finish also needs the provider's terminal marker (`complete()`), and no tool call may
 * still be open. Everything else finishes with reason "error".
 */
export class Finisher {
  private done = false;
  reason: FinishReason | undefined;
  usage: Usage | undefined;
  /** Provider-supplied explanation, used when the finish reason maps to "error". */
  message: string | undefined;

  constructor(
    private readonly ctx: Context,
    private readonly tools: ToolCalls,
    private readonly marker: string,
  ) {}

  /** The provider's terminal marker arrived. */
  complete(): NormalizedEvent[] {
    if (this.reason === undefined) return this.abort(`${this.marker} arrived without a stop reason`, true);
    if (this.tools.abandon() > 0) return this.abort(`${this.marker} arrived with an unclosed tool call`, true);
    if (this.reason !== "error") return this.emit(this.reason, undefined);
    return this.emit("error", this.message ?? "the provider's finish reason indicates an error");
  }

  /** Input ended before the terminal marker. */
  eof(): NormalizedEvent[] {
    return this.done ? [] : this.abort(`stream ended before ${this.marker}`, true);
  }

  /** The provider reported an error inside the stream. */
  fail(message: string): NormalizedEvent[] {
    return this.abort(message, false);
  }

  private abort(message: string, warn: boolean): NormalizedEvent[] {
    if (this.done) return [];
    if (warn) this.ctx.warn(message);
    this.tools.abandon();
    return this.emit("error", message);
  }

  private emit(reason: FinishReason, error: string | undefined): NormalizedEvent[] {
    if (this.done) return [];
    this.done = true;
    const event: NormalizedEvent = { type: "finish", reason };
    if (this.usage) event.usage = this.usage;
    if (error !== undefined) event.error = error;
    return [event];
  }
}
