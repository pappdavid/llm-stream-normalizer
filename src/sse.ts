export interface SseMessage {
  event: string | undefined;
  data: string;
}

/**
 * Incremental Server-Sent Events parser (the subset of the WHATWG spec that
 * LLM APIs use). Chunks may split lines, CRLF pairs or events anywhere.
 * One leading BOM is stripped. An event is only dispatched at its terminating blank line.
 */
export class SseParser {
  /** Pieces of the current unfinished line; joined once when its terminator arrives (linear time). */
  private partial: string[] = [];
  private dataLines: string[] = [];
  private event: string | undefined;
  private started = false;
  private skipLF = false;

  push(text: string): SseMessage[] {
    if (text === "") return [];
    if (!this.started) {
      this.started = true;
      if (text.startsWith("\uFEFF")) text = text.slice(1);
    }
    // A chunk ending in "\r" already ended its line; skip the "\n" of a CRLF split across chunks.
    if (this.skipLF && text.startsWith("\n")) text = text.slice(1);
    this.skipLF = text.endsWith("\r");
    const out: SseMessage[] = [];
    const eol = /\r\n|\r|\n/g;
    let start = 0;
    for (let m = eol.exec(text); m !== null; m = eol.exec(text)) {
      this.partial.push(text.slice(start, m.index));
      this.line(this.partial.join(""), out);
      this.partial = [];
      start = m.index + m[0].length;
    }
    if (start < text.length) this.partial.push(text.slice(start));
    return out;
  }

  /**
   * End of input. Per the SSE spec an event without its terminating blank line is discarded,
   * never dispatched. Returns true if such incomplete data was thrown away.
   */
  end(): boolean {
    const trailingField = this.partial.join("").split(":", 1)[0];
    const incomplete = trailingField === "data" || this.dataLines.length > 0;
    this.partial = [];
    this.dataLines = [];
    this.event = undefined;
    return incomplete;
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
