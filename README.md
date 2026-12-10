# llm-stream-normalizer

Live demo: https://pappdavid.github.io/llm-stream-normalizer/

Personal demo, built Dec 2026 by David Papp.

![Browser demo showing raw SSE and normalized events](docs/screenshot.png)

### Rebuild the demo

Run `npm ci` then `npm run build:demo`. This bundles the real library from `src/` and all nine synthetic fixtures into `docs/demo.js` using esbuild. Commit the generated bundle alongside the HTML and CSS. Serve `docs/` with `python3 -m http.server 8000 --directory docs` and open `http://localhost:8000/`. The demo is entirely static, processes pasted input locally, and works offline once loaded. To publish, configure GitHub Pages to serve `/docs` from the default branch.

For browser verification, run `npx playwright install chromium` if needed, start the server above, and run `npm run check:demo` in another terminal. It checks every fixture and the reviewed malformed-input cases in both playback modes on desktop and mobile, Back restoration, error status, cancellation, offline operation, and dark layouts, then saves `docs/screenshot.png`.

A small TypeScript library and CLI that takes a streamed chat response with tool calls from one of three providers and turns it into a single event shape:

- OpenAI Chat Completions streaming (`stream: true`)
- Anthropic Messages streaming (`stream: true`)
- Gemini Developer API `streamGenerateContent?alt=sse` (generativelanguage.googleapis.com, not Vertex AI)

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

Guarantees, precisely:

- **One `finish`, last.** `normalizeSse` and `normalizeStream` emit exactly one `finish` as the last event, unless the library throws. It throws only for its own validation: a `NormalizeError` in strict mode, a `TypeError` for a source that mixes strings and bytes, or a `TypeError` for an unknown provider name. An exception thrown by your own `onWarning` callback also propagates. If the source itself throws (for example a dropped connection), that is not rethrown; the stream ends with `finish` reason `"error"` and `error: "source failed: ..."`. With `createNormalizer` the `finish` arrives at the latest when you call `end()` or `fail(message)`. Nothing is emitted, and `normalizeStream` reads nothing more, after `finish`. Iterator `return()` is attempted when reading stops early; cleanup rejections are ignored so they cannot replace a finish event or a primary validation error.
- **`tool-call-end` means a complete call.** It is only emitted when the provider closed the call and the response finished with `"stop"` or `"tool-calls"`. On `"length"`, `"content-filter"`, `"error"` or `"other"`, pending calls are dropped without a `tool-call-end`, because their arguments may be cut off. Each `tool-call-end` has `args` set to a JSON object, or `null` (with a warning) if the arguments were not a valid JSON object.
- `error` on `finish` is a small addition to the base shape, set whenever `reason` is `"error"`.

No runtime dependencies. TypeScript strict.

## Node versions

- **Development** (`npm ci`, tests, build): `^20.19.0 || ^22.12.0 || >=24.0.0`. This is the intersection of the engine ranges of the locked Vite (and its bundler rolldown) and Vitest, and it is what `package.json` `engines` says. Node 21, 23 and 22 before 22.12 are not supported for development.
- **Runtime** of the built library: it only needs `TextDecoder`, `Object.hasOwn` and, for live mode, global `fetch`. No separate runtime floor has been tested; treat the development range as the supported range.
- The CI workflow runs on Node 20.19.0, 22.12.0, latest 22 and latest 24. Published runs are available in [GitHub Actions](https://github.com/pappdavid/llm-stream-normalizer/actions/workflows/ci.yml). The original local checks ran on Node 24.16.
- Node 20 is end-of-life. Prefer 22 or 24.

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

Exit codes: `0` success, `1` exception (for example `--strict` on bad input, a file that cannot be opened, or a live HTTP error status), `2` usage error (nothing is opened or sent), `3` the stream finished with reason `"error"`, including a read failure in the middle of the stream. The finish line is still printed in that case.

The whole command line is validated before any file is opened or request is sent. Offline mode takes exactly `<provider> <file|->` and rejects `--model` and `--prompt`. `--live` takes no positional arguments and needs `--model`. Unknown options and options missing their value are usage errors.

### Library use

This is `examples/quickstart.mjs`, which CI runs after `npm run build` (`npm run example`). The bare package name resolves from inside the checkout through the `exports` field in `package.json`:

```js
import { createReadStream } from "node:fs";
import { normalizeStream } from "llm-stream-normalizer";

const file = new URL("../fixtures/openai/tool-call.sse", import.meta.url);
for await (const event of normalizeStream("openai", createReadStream(file), { onWarning: console.warn })) {
  if (event.type === "tool-call-end") console.log("tool call:", event.id, event.args);
  if (event.type === "finish") console.log("finish:", event.reason, event.usage);
}
```

From another project, use `npm pack` here and install the resulting tarball. The package is marked private and is not on npm.

Other entry points: `normalizeSse(provider, wholeBody)` returns an array synchronously, and `createNormalizer(provider)` gives a push-based `{ push(text), end(), fail(message), finished }`. A stream source must yield only strings or only `Uint8Array` chunks; mixing them throws a `TypeError`, because pending UTF-8 bytes and strings cannot be ordered safely.

### Optional live mode

```sh
export OPENAI_API_KEY="..."      # or ANTHROPIC_API_KEY / GEMINI_API_KEY
MODEL="your-model-id"
node dist/cli.js --live openai --model "$MODEL"
node dist/cli.js --live gemini --model "$MODEL" --prompt "Weather in Vienna?"
```

It sends one streaming request with a single `get_weather` tool and prints the normalised events. There is no default model: model IDs get renamed and retired. The model you choose must support streaming with function tools on the exact endpoint used here: OpenAI Chat Completions (`/v1/chat/completions`; some newer OpenAI models only offer tool calling through the Responses API, which this demo does not use), Anthropic Messages (`/v1/messages`), or Gemini Developer API `streamGenerateContent`. Without the key or `--model` it exits with code 2 before sending anything. The tests check the exact request (method, URL, headers, body) for each provider with a stub `fetch`, and never touch the network.

## What is real and what is not

- **Fixtures are hand-written, not recorded from live traffic.** The nine files in `fixtures/` were written by hand from the providers' public documentation of their streaming formats. They are realistic in structure but the IDs, token counts and text are made up. Each provider has one text-only response and one response with a single `get_weather` tool call. There are also an Anthropic web-search (server tool) stream, an OpenAI refusal and an OpenAI legacy `function_call` stream.
- For OpenAI and Anthropic the tool-call arguments arrive in several fragments, as their docs describe. The Gemini Developer API delivers a `functionCall` with its `args` as a complete object in one chunk, so the Gemini tool fixture yields one `tool-call-delta`. Vertex AI can stream arguments (`partialArgs`, `willContinue`); that format is not supported and is rejected with a `finish` of reason `"error"` rather than guessed at.
- **Tests are offline and deterministic.** They run each fixture in normal and strict mode, re-feed it split into 1, 2, 3, 7 and 64 byte pieces (cutting through lines and multi-byte UTF-8) and with CRLF line endings, and cover truncation, trailing data after `finish`, malformed input, argument assembly, finish reason mapping and the CLI (with fake stdin and a stub `fetch`).
- **Live mode has not been run against the real APIs** as part of this demo. The request formats follow the public docs, but treat it as untested.

## Behaviour on bad input

- **A clean finish needs the provider's terminal marker.** For OpenAI that is `data: [DONE]`, for Anthropic `message_stop`. Gemini has no marker, so a candidate `finishReason` (or a prompt block) followed by end of input counts. If input ends before that, `finish` has reason `"error"` even if the model's stop reason already arrived, and a warning is reported.
- **SSE framing follows the spec.** An event containing data without its terminating blank line at end of input is discarded (with a warning), never dispatched. Trailing comments and ignored fields do not count as incomplete data. One leading BOM is stripped, the same way for string and byte input.
- **Incomplete tool calls get no `tool-call-end`.** A call is dropped if the stream errors or ends before the provider closes it (OpenAI `finish_reason`, Anthropic `content_block_stop`), or if the response then finishes with anything other than `"stop"` or `"tool-calls"` (for example OpenAI `length`, Anthropic `max_tokens`). A `tool-call-start` without a matching end therefore means the call is incomplete. Tool ends arrive immediately before a successful `finish`, after `[DONE]` (OpenAI), `message_stop` (Anthropic), or EOF with a finish reason (Gemini).
- **Tool identities are validated.** Duplicate IDs warn and finish with reason `"error"` (strict mode throws), without replacing an earlier call. Generated IDs avoid IDs already seen. A missing or blank final function name warns and drops the call; strict mode throws. OpenAI argument fragments are buffered until a whole function name arrives. A supplied ID must arrive in the first fragment; IDs and nonblank names must then remain unchanged. Names are treated as whole values, never concatenated. A late differing ID or a differing nonblank name explicitly warns and finishes with reason `"error"` (strict mode throws), rather than silently losing metadata.
- **Routing indexes are validated.** An OpenAI choice or tool call, Gemini candidate, or Anthropic content block whose `index` is present but not a non-negative integer is skipped with a warning (an error in strict mode), so it cannot change another call or candidate. Only an omitted Gemini candidate index defaults to 0.
- A `data:` payload that is not valid JSON, or not a JSON object, is skipped and reported through `onWarning`. Malformed OpenAI choice/delta/tool containers, invalid OpenAI or Anthropic routing indexes, and unstarted or closed tool argument deltas also mark data as damaged. If any tool calls occur in that response, the damaged data makes their completeness uncertain: all pending calls are dropped and the response finishes with reason `"error"`. With `strict: true` a `NormalizeError` is thrown instead. Truncation also throws in strict mode.
- If a completed call's arguments are not a valid JSON object (including whitespace-only text, arrays, scalars, and Gemini `args: null`), `tool-call-end` carries `args: null` plus a warning; strict mode throws. A call with no argument text at all, or a Gemini call without `args`, gets `args: {}`.
- OpenAI `function.arguments`, when present, and Anthropic `input_json_delta.partial_json` must be strings. Invalid types warn and finish with reason `"error"`, without completing calls; strict mode throws.
- Valid JSON with unexpected fields or types is read defensively. Unknown Anthropic event types and `ping` are ignored without a warning, as Anthropic's docs ask clients to do. Deltas for Anthropic blocks this library does not surface (thinking, `server_tool_use`, ...) are skipped silently; a delta for a block index that was never started is warned about.
- An in-stream provider error (OpenAI or Gemini `{"error": ...}`, Anthropic `event: error`) ends the stream with `finish` reason `"error"` and the provider's message.

## Mapping notes

| | OpenAI | Anthropic | Gemini (Developer API) |
|---|---|---|---|
| terminal signal | `data: [DONE]` | `message_stop` | `finishReason`, then end of input |
| `tool-calls` | `tool_calls`, legacy `function_call` | `tool_use` | `STOP` when a `functionCall` was seen |
| `length` | `length` | `max_tokens`, `model_context_window_exceeded` | `MAX_TOKENS` |
| `content-filter` | `content_filter`, or `stop` after refusal text | `refusal` | `SAFETY`, `RECITATION`, `IMAGE_*` filters, `promptFeedback.blockReason`, ... |
| `error` | in-stream error object | `event: error` | in-stream error object, `MALFORMED_FUNCTION_CALL`, `UNEXPECTED_TOOL_CALL`, `TOO_MANY_TOOL_CALLS`, `MISSING_THOUGHT_SIGNATURE`, `MALFORMED_RESPONSE` (with `finishMessage` when sent) |
| usage | final chunk with `stream_options.include_usage` | `message_start` input + `message_delta` output | last `usageMetadata` |
| tool call id | `tool_calls[].id` (`function_call` for the legacy form) | `tool_use.id` | `functionCall.id`, or generated `gemini_call_N` |

Unknown or unclassified finish reasons (including Gemini `OTHER`, and strings like `toString`) map to `"other"`. OpenAI refusal text (`delta.refusal`) is emitted as `text-delta` so it is not lost.

## Limitations

- Only choice index 0 (OpenAI) or candidate index 0 (Gemini, an omitted index counts as 0) is normalised. Other choices or candidates are ignored.
- Anthropic thinking blocks, server tools and their results, Gemini `thought` parts, citations and images are not surfaced.
- Gemini's non-SSE mode (a streamed JSON array without `alt=sse`) and Vertex AI streamed function-call arguments are not supported.
- Only function tools are supported for OpenAI Chat Completions (including legacy `function_call`). Custom and unknown tool kinds warn and finish with reason `"error"`; strict mode throws. Their free-form input is not converted into function arguments.
- OpenAI's Responses API is a different event format and is not covered.
- The original provider finish reason and extra usage fields (cached or reasoning tokens) are not passed through.
- No retries, timeouts or cancellation in live mode.

## Layout

```
src/sse.ts                     incremental SSE parser
src/shared.ts                  warnings, tool-call accumulation, single finish event
src/providers/*.ts             one small state machine per provider
src/normalize.ts               public API (createNormalizer, normalizeSse, normalizeStream)
src/run-cli.ts, src/cli.ts     testable CLI and its entry point
src/live.ts                    optional live mode
fixtures/<provider>/*.sse      hand-written streams
examples/quickstart.mjs        the library example above
test/*.test.ts                 Vitest suites
```

## License

MIT, see [LICENSE](LICENSE).

## How this was built

I wrote the spec (see `TASK.md`) and built this with AI coding agents, then ran two rounds of independent adversarial review and fixed every objection with a regression test (see `REVIEW.md`). All sample data and fixtures are synthetic. It is a prototype, not production software.
