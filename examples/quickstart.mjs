// Run after `npm run build`. Imports the package by name via package.json "exports" (self-reference).
import { createReadStream } from "node:fs";
import { normalizeStream } from "llm-stream-normalizer";

const file = new URL("../fixtures/openai/tool-call.sse", import.meta.url);
for await (const event of normalizeStream("openai", createReadStream(file), { onWarning: console.warn })) {
  if (event.type === "tool-call-end") console.log("tool call:", event.id, event.args);
  if (event.type === "finish") console.log("finish:", event.reason, event.usage);
}
