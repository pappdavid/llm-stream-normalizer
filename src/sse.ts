export interface SseMessage {
  event: string | undefined;
  data: string;
}

/**
 * Incremental Server-Sent Events parser (the subset of the WHATWG spec that
 * LLM APIs use). Chunks may split lines, CRLF pairs or events anywhere.
 */
export class SseParser {
  private buffer = "";
  private dataLines: string[] = [];
  private event: string | undefined;

  push(text: string): SseMessage[] {
    this.buffer += text;
    // A trailing "\r" might be the first half of "\r\n"; wait for the next chunk.
    const holdBack = this.buffer.endsWith("\r") ? 1 : 0;
    const ready = this.buffer.slice(0, this.buffer.length - holdBack);
    const lines = ready.split(/\r\n|\r|\n/);
    this.buffer = (lines.pop() ?? "") + this.buffer.slice(this.buffer.length - holdBack);
    const out: SseMessage[] = [];
    for (const line of lines) this.line(line, out);
    return out;
  }

  /** Flush at end of input. Dispatches a final event even without a trailing blank line. */
  end(): SseMessage[] {
    const out: SseMessage[] = [];
    const rest = this.buffer.replace(/\r$/, "");
    this.buffer = "";
    if (rest) this.line(rest, out);
    this.line("", out);
    return out;
  }

  private line(line: string, out: SseMessage[]): void {
    if (line === "") {
      if (this.dataLines.length > 0) out.push({ event: this.event, data: this.dataLines.join("\n") });
      this.dataLines = [];
      this.event = undefined;
      return;
    }
    if (line.startsWith(":")) return; // comment / keep-alive
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "data") this.dataLines.push(value);
    else if (field === "event") this.event = value;
    // "id" and "retry" are irrelevant here and ignored.
  }
}
