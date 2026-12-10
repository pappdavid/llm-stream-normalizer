#!/usr/bin/env node
import { createReadStream } from "node:fs";
import { parseArgs } from "node:util";
import { API_KEY_ENV, DEFAULT_MODEL, openLiveStream } from "./live.js";
import { normalizeStream } from "./normalize.js";
import { PROVIDERS, type Provider } from "./types.js";

const USAGE = `Usage:
  llm-stream-normalizer <openai|anthropic|gemini> <file.sse | ->   normalise a recorded stream
  llm-stream-normalizer --live <openai|anthropic|gemini> [--prompt TEXT] [--model ID]

Prints one normalised event per line as JSON. Warnings go to stderr.
Options:
  --strict   fail on malformed chunks instead of skipping them
  --live     call the real API (needs OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY)`;

function isProvider(value: string | undefined): value is Provider {
  return PROVIDERS.includes(value as Provider);
}

async function main(argv: string[]): Promise<number> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      live: { type: "string" },
      prompt: { type: "string", default: "What is the weather in Budapest right now?" },
      model: { type: "string" },
      strict: { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }

  let provider: string | undefined;
  let source: AsyncIterable<string | Uint8Array>;
  if (values.live !== undefined) {
    provider = values.live;
    if (!isProvider(provider)) return fail(`unknown provider for --live: ${provider}`);
    const apiKey = process.env[API_KEY_ENV[provider]];
    if (!apiKey) return fail(`--live ${provider} needs ${API_KEY_ENV[provider]} to be set; nothing was sent.`);
    source = await openLiveStream(provider, apiKey, values.model ?? DEFAULT_MODEL[provider], values.prompt);
  } else {
    const [name, file] = positionals;
    provider = name;
    if (!isProvider(provider) || file === undefined) return fail(USAGE);
    source = file === "-" ? process.stdin : createReadStream(file);
  }

  const options = { strict: values.strict, onWarning: (m: string) => console.error(`warning: ${m}`) };
  for await (const event of normalizeStream(provider, source, options)) {
    console.log(JSON.stringify(event));
  }
  return 0;
}

function fail(message: string): number {
  console.error(message);
  return 2;
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err instanceof Error ? `${err.name}: ${err.message}` : err);
    process.exitCode = 1;
  },
);
