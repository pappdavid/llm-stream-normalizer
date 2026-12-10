import { readFileSync } from "node:fs";
import { normalizeStream, type NormalizeOptions, type NormalizedEvent, type Provider } from "../src/index.js";

export const fixture = (provider: Provider, name: string): string =>
  readFileSync(new URL(`../fixtures/${provider}/${name}.sse`, import.meta.url), "utf8");

/** Feed `parts` through the async API exactly as given (strings or byte arrays). */
export async function collect(
  provider: Provider,
  parts: Array<string | Uint8Array>,
  options?: NormalizeOptions,
): Promise<NormalizedEvent[]> {
  async function* source() {
    yield* parts;
  }
  const out: NormalizedEvent[] = [];
  for await (const e of normalizeStream(provider, source(), options)) out.push(e);
  return out;
}

/** Split bytes into fixed-size pieces, deliberately cutting through lines and UTF-8 sequences. */
export function chunkBytes(text: string, size: number): Uint8Array[] {
  const bytes = new TextEncoder().encode(text);
  const out: Uint8Array[] = [];
  for (let i = 0; i < bytes.length; i += size) out.push(bytes.subarray(i, i + size));
  return out;
}

export function warningsOf(): { warnings: string[]; options: NormalizeOptions } {
  const warnings: string[] = [];
  return { warnings, options: { onWarning: (m) => warnings.push(m) } };
}
