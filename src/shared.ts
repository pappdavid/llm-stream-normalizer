import { NormalizeError, type FinishReason, type NormalizeOptions, type NormalizedEvent, type Usage } from "./types.js";

export type Obj = Record<string, unknown>;

export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
export const obj = (v: unknown): Obj => (isObj(v) ? v : {});
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
export const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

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

/** Tracks open tool calls, accumulates argument fragments and parses them on close. */
export class ToolCalls {
  private readonly open = new Map<string, string>();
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

  end(id: string): NormalizedEvent[] {
    const raw = this.open.get(id);
    if (raw === undefined) return [];
    this.open.delete(id);
    let args: unknown = {};
    if (raw.trim() !== "") {
      try {
        args = JSON.parse(raw);
      } catch {
        args = null;
        this.ctx.warn(`tool call ${id} arguments are not valid JSON: ${preview(raw)}`);
      }
    }
    return [{ type: "tool-call-end", id, args }];
  }

  endAll(): NormalizedEvent[] {
    return [...this.open.keys()].flatMap((id) => this.end(id));
  }
}

/** Emits exactly one finish event (closing any open tool calls first). */
export class Finisher {
  private done = false;
  reason: FinishReason | undefined;
  usage: Usage | undefined;
  error: string | undefined;

  constructor(
    private readonly ctx: Context,
    private readonly tools: ToolCalls,
  ) {}

  finish(): NormalizedEvent[] {
    if (this.done) return [];
    this.done = true;
    const out = this.tools.endAll();
    if (this.reason === undefined) {
      this.reason = "error";
      this.error ??= "stream ended without a finish signal";
      this.ctx.warn(this.error);
    }
    const event: NormalizedEvent = { type: "finish", reason: this.reason };
    if (this.usage) event.usage = this.usage;
    if (this.error !== undefined) event.error = this.error;
    out.push(event);
    return out;
  }

  fail(message: string): NormalizedEvent[] {
    this.reason = "error";
    this.error = message;
    return this.finish();
  }
}
