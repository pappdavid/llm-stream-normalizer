import { open } from "node:fs/promises";
import { parseArgs } from "node:util";
import { API_KEY_ENV, openLiveStream } from "./live.js";
import { normalizeStream } from "./normalize.js";
import { PROVIDERS, type Provider } from "./types.js";

export const USAGE = `Usage:
  llm-stream-normalizer <openai|anthropic|gemini> <file.sse | ->   normalise a recorded stream
  llm-stream-normalizer --live <openai|anthropic|gemini> --model ID [--prompt TEXT]

Prints one normalised event per line as JSON. Warnings go to stderr.
Options:
  --strict   fail on malformed chunks instead of skipping them
  --live     call the real API (needs OPENAI_API_KEY, ANTHROPIC_API_KEY or GEMINI_API_KEY)
Exit codes: 0 ok, 1 exception (e.g. --strict), 2 usage or missing key/model, 3 finish reason "error"`;

export interface CliIO {
  env: Record<string, string | undefined>;
  stdin: AsyncIterable<string | Uint8Array>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  fetch: typeof fetch;
}

const isProvider = (v: string | undefined): v is Provider => PROVIDERS.includes(v as Provider);

/** The whole CLI as a function, so tests can drive it with fake stdin, env and fetch. */
export async function runCli(argv: string[], io: CliIO): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        live: { type: "string" },
        prompt: { type: "string" },
        model: { type: "string" },
        strict: { type: "boolean", default: false },
        help: { type: "boolean", short: "h", default: false },
      },
    });
  } catch (err) {
    return usage(io, `${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`);
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.stdout(USAGE);
    return 0;
  }

  // Validate the whole invocation before opening a file or sending anything.
  const live = values.live !== undefined;
  if (live && positionals.length > 0) return usage(io, `--live does not take a file or provider argument; nothing was sent.`);
  if (!live && (values.model !== undefined || values.prompt !== undefined)) {
    return usage(io, `--model and --prompt only apply to --live.\n\n${USAGE}`);
  }
  const provider = live ? values.live : positionals[0];
  if (!isProvider(provider)) return usage(io, live ? `unknown provider for --live: ${provider}` : USAGE);
  if (!live && positionals.length !== 2) return usage(io, USAGE);
  const apiKey = live ? io.env[API_KEY_ENV[provider]] : undefined;
  if (live && !apiKey) return usage(io, `--live ${provider} needs ${API_KEY_ENV[provider]} to be set; nothing was sent.`);
  if (live && !values.model) return usage(io, `--live needs --model (no default, model names get retired); nothing was sent.`);

  try {
    let source: AsyncIterable<string | Uint8Array>;
    if (live) {
      const prompt = values.prompt ?? "What is the weather in Budapest right now?";
      source = await openLiveStream(provider, apiKey ?? "", values.model ?? "", prompt, io.fetch);
    } else {
      const file = positionals[1] ?? "-";
      source = file === "-" ? io.stdin : (await open(file)).createReadStream();
    }

    const options = { strict: values.strict, onWarning: (m: string) => io.stderr(`warning: ${m}`) };
    let code = 0;
    for await (const event of normalizeStream(provider, source, options)) {
      io.stdout(JSON.stringify(event));
      if (event.type === "finish" && event.reason === "error") code = 3;
    }
    return code;
  } catch (err) {
    io.stderr(err instanceof Error ? `${err.name}: ${err.message}` : String(err));
    return 1;
  }
}

function usage(io: CliIO, message: string): number {
  io.stderr(message);
  return 2;
}
