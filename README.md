# llm-stream-normalizer

Personal demo, built Dec 2026 by David Papp.

A small TypeScript library and CLI that takes a streamed chat response with tool calls from one of three providers and turns it into a single event shape:

- OpenAI Chat Completions streaming (`stream: true`)
- Anthropic Messages streaming (`stream: true`)
- Google Gemini `streamGenerateContent?alt=sse`

```ts
type NormalizedEvent =
  | { type: "text-delta"; text: string }
  | { type: "tool-call-start"; id: string; name: string }
  | { type: "tool-call-delta"; id: string; argsDelta: string }
  | { type: "tool-call-end"; id: string; args: unknown } // parsed JSON, or null if invalid
  | { type: "finish"; reason: FinishReason; usage?: Usage; error?: string };

type FinishReason = "stop" | "length" | "tool-calls" | "content-filter" | "error" | "other";
type Usage = { inputTokens: number; outputTokens: number };
```

`error` on `finish` is a small addition to the base shape. It is only set when the provider sent an in-stream error or the stream ended without a finish signal.

No runtime dependencies. Node 20 or newer, TypeScript strict.

## Run it

```sh
npm ci
npm run typecheck
npm test          # offline, no API keys needed
npm run build
node dist/cli.js anthropic fixtures/anthropic/tool-call.sse
```

Output (one JSON event per line):

```
{"type":"text-delta","text":"Let me check the weather."}
{"type":"tool-call-start","id":"toolu_demo_weather_1","name":"get_weather"}
{"type":"tool-call-delta","id":"toolu_demo_weather_1","argsDelta":"{\"city\": "}
{"type":"tool-call-delta","id":"toolu_demo_weather_1","argsDelta":"\"Budapest\""}
{"type":"tool-call-delta","id":"toolu_demo_weather_1","argsDelta":", \"unit\": \"cel"}
{"type":"tool-call-delta","id":"toolu_demo_weather_1","argsDelta":"sius\"}"}
{"type":"tool-call-end","id":"toolu_demo_weather_1","args":{"city":"Budapest","unit":"celsius"}}
{"type":"finish","reason":"tool-calls","usage":{"inputTokens":402,"outputTokens":71}}
```

The CLI also reads stdin (`-` as the file name). `--strict` makes malformed chunks fail the run instead of being skipped with a warning on stderr.

### Library use

```ts
import { normalizeStream, normalizeSse, createNormalizer } from "llm-stream-normalizer";

// Any AsyncIterable<string | Uint8Array>, e.g. a fetch response body:
for await (const event of normalizeStream("openai", response.body!, { onWarning: console.warn })) {
  if (event.type === "text-delta") process.stdout.write(event.text);
}

normalizeSse("gemini", wholeSseBodyAsString);   // synchronous, returns NormalizedEvent[]
const n = createNormalizer("anthropic");        // push-based: n.push(text), then n.end()
```

### Optional live mode

```sh
OPENAI_API_KEY=...    node dist/cli.js --live openai
ANTHROPIC_API_KEY=... node dist/cli.js --live anthropic
GEMINI_API_KEY=...    node dist/cli.js --live gemini --prompt "Weather in Vienna?" --model gemini-2.5-flash
```

It sends one streaming request with a single `get_weather` tool and prints the normalised events. If the matching key is not set, it exits without sending anything. The tests never call it; they only check the shape of the request it would build.

## What is real and what is not

- **Fixtures are hand-written, not recorded from live traffic.** The six files in `fixtures/` were written by hand from the providers' public documentation of their streaming formats. They are realistic in structure but the IDs, token counts and text are made up. Each provider has one text-only response and one response with a single `get_weather` tool call.
- For OpenAI and Anthropic the tool-call arguments arrive in several fragments, as their docs describe. Gemini's documented `streamGenerateContent` format delivers a `functionCall` with its `args` as a complete object in one chunk, so the Gemini tool fixture yields one `tool-call-delta`. I did not invent a chunked Gemini format.
- **Tests are offline and deterministic.** They run the fixtures through the normaliser, including re-feeding each fixture split into 1, 2, 3, 7 and 64 byte pieces (cutting through lines and multi-byte UTF-8) and with CRLF line endings, and check malformed input handling and argument assembly.
- **Live mode has not been run against the real APIs** as part of this demo. The request formats follow the public docs, but treat it as untested. The default model IDs in `src/live.ts` will go stale; use `--model`.

## Behaviour on bad input

- A `data:` payload that is not valid JSON, or not a JSON object, is skipped and reported through `onWarning`. With `strict: true` a `NormalizeError` is thrown instead.
- Valid JSON with unexpected fields or types is read defensively and ignored where it does not fit. Unknown Anthropic event types (and `ping`) are ignored without a warning, as Anthropic's docs ask clients to do.
- If accumulated tool arguments are not valid JSON when the call closes, `tool-call-end` carries `args: null` plus a warning. A call with no argument text gets `args: {}`.
- If the stream ends without a finish signal (no `[DONE]`, `message_stop` or `finishReason`), open tool calls are closed and `finish` has `reason: "error"`.
- An in-stream provider error (OpenAI or Gemini `{"error": ...}`, Anthropic `event: error`) ends the stream with `finish` `reason: "error"` and the provider's message.

## Mapping notes

| | OpenAI | Anthropic | Gemini |
|---|---|---|---|
| finish signal | `finish_reason`, then `data: [DONE]` | `message_delta.stop_reason`, then `message_stop` | `finishReason` on the last chunk, end of stream |
| `tool-calls` | `tool_calls` | `tool_use` | `STOP` when a `functionCall` was seen |
| `length` | `length` | `max_tokens` | `MAX_TOKENS` |
| `content-filter` | `content_filter` | `refusal` | `SAFETY`, `RECITATION`, `promptFeedback.blockReason`, ... |
| usage | final chunk with `stream_options.include_usage` | `message_start` input + `message_delta` output | last `usageMetadata` |
| tool call id | `tool_calls[].id` | `tool_use.id` | `functionCall.id`, or generated `gemini_call_N` |

## Limitations

- Only the first choice (OpenAI) or candidate (Gemini) is normalised.
- Anthropic thinking blocks, Gemini `thought` parts, citations, images and server-side tools are not surfaced.
- Gemini's non-SSE mode (a streamed JSON array without `alt=sse`) is not supported.
- OpenAI's Responses API is a different event format and is not covered.
- The original provider finish reason and extra usage fields (cached or reasoning tokens) are not passed through.
- No retries, timeouts or cancellation in live mode.

## Layout

```
src/sse.ts                 incremental SSE parser
src/shared.ts              warnings, tool-call accumulation, single finish event
src/providers/*.ts         one small state machine per provider
src/normalize.ts           public API (createNormalizer, normalizeSse, normalizeStream)
src/cli.ts, src/live.ts    CLI and optional live mode
fixtures/<provider>/*.sse  hand-written streams
test/*.test.ts             Vitest suites
```

## License

MIT, see [LICENSE](LICENSE).
