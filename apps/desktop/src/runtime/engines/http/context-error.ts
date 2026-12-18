// A local model server that refuses a turn because its context is too small (#388, tester 08.12.2026: "Die erste Anfrage
// hatte bei mir schon rund 20.000 Token, mit 16.000 Kontext kam nur ein Fehler"): one chat line with the server's own
// numbers and the one step that fixes it, instead of "The model did not accept this request".
// Shapes, from the servers' sources and reports (08.12.2026):
//   llama.cpp: HTTP 400 `{"error":{"type":"exceed_context_size_error","n_prompt_tokens":…,"n_ctx":…}}`; a KV cache that fills
//     while decoding: HTTP 500 or an SSE `data: {"error":{"message":"Context size has been exceeded."}}`, no numbers;
//   LM Studio: "Trying to keep the first X tokens when context the overflows. However, the model is loaded with context
//     length of only Y tokens …" or "The number of tokens to keep from the initial prompt is greater than the context length
//     (n_keep: X >= n_ctx: Y)" – the numbers optional, `error` an object or a plain string, also inside the stream;
//   vLLM: "This model's maximum context length is Y tokens. However, your prompt contains [at least ]X input tokens" (older:
//     "you requested X tokens", "your request has X input tokens"), "The decoder prompt (length X) is longer than the maximum
//     model length of Y"; "at least" is a lower bound and stays one;
//   any server: the OpenAI code `context_length_exceeded`.
// Owns: recognising these shapes, the line and the suggested size (the next of 16k/32k/64k/128k that holds the request plus
// ANSWER_TOKENS for the answer – said as a suggestion). The error is 'bad_request' with details.setup: the person changes the
// server; no account cools, no other model takes the turn (accounts/failure.ts), the turn's wake does not go back.
// Never: echoes a server's text (only its numbers leave a body), adds the answer room into a number given as the server's,
// reads a body as an overflow unless its shape says so, or classifies a cloud provider's refusal (localServer).

import type { WorkforceErrorData } from '../../../shared/errors.ts';

/** Room for the answer on top of the prompt, also in ollama-context.ts – a thinking model's reasoning counts (gemma4: 1.8k for a one-word answer). */
export const ANSWER_TOKENS = 8192;
const SIZES = [16_384, 32_768, 65_536, 131_072];
/** How much of a server's message is read to recognise it. */
const READ = 2000;
/** The host names of this PC in a server's URL. */
export const LOOPBACK: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/** Which server's step the line gives: a named local runtime, or any OpenAI-compatible server on this PC. */
export type LocalServer = 'llamacpp' | 'lmstudio' | 'vllm' | 'compatible';

export interface Overflow { by?: Exclude<LocalServer, 'compatible'>; held?: number; needed?: number; atLeast?: boolean }

/** The server whose overflow this account can meet; undefined for Ollama (ollama-context.ts sizes its window itself) and cloud providers. */
export function localServer(provider: string, baseUrl: string): LocalServer | undefined {
  if (provider === 'llamacpp' || provider === 'lmstudio' || provider === 'vllm') return provider;
  if (provider !== 'compatible') return undefined;
  try { return LOOPBACK.has(new URL(baseUrl).hostname) ? 'compatible' : undefined; } catch { return undefined; }
}

const count = (value: unknown): number | undefined => {
  const n = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : value;
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0 && n <= 100_000_000 ? n : undefined;
};

const PATTERNS: Array<{ by: Overflow['by']; re: RegExp; held: number; needed?: number; atLeast?: number }> = [
  { by: 'llamacpp', re: /(?:request \((\d+) tokens\) )?exceeds the available context size(?: \((\d+) tokens\))?, try increasing it/i, needed: 1, held: 2 },
  { by: 'llamacpp', re: /input \((\d+) tokens\) is larger than the max context size \((\d+) tokens\)/i, needed: 1, held: 2 },
  { by: 'lmstudio', re: /keep the first (\d+) tokens when context (?:the )?overflows[\s\S]{0,80}?context length of only (\d+) tokens/i, needed: 1, held: 2 },
  { by: 'lmstudio', re: /tokens to keep from the initial prompt is greater than the context length(?:\s*\(n_keep:\s*(\d+)\s*>=?\s*n_ctx:\s*(\d+)\))?/i, needed: 1, held: 2 },
  { by: 'vllm', re: /maximum context length is (\d+) tokens\.? However, your prompt contains (at least )?(\d+) input tokens/i, held: 1, atLeast: 2, needed: 3 },
  { by: 'vllm', re: /maximum context length is (\d+) tokens\.? However, you requested (\d+) tokens/i, held: 1, needed: 2 },
  { by: 'vllm', re: /maximum context length is (\d+) tokens and your request has (\d+) input tokens/i, held: 1, needed: 2 },
  { by: 'vllm', re: /maximum context length is (\d+) tokens\.? However, your prompt contains \d+ characters/i, held: 1 },
  { by: 'vllm', re: /prompt \(length (\d+)\) is longer than the maximum model length of (\d+)/i, needed: 1, held: 2 },
];

/** The overflow a refused body or stream event names, with only the numbers the server gave; undefined for anything else. */
export function parseOverflow(value: unknown): Overflow | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const body = value as Record<string, unknown>;
  const error = typeof body.error === 'string' ? { message: body.error } : body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : body;
  if (error.type === 'exceed_context_size_error') return { by: 'llamacpp', held: count(error.n_ctx), needed: count(error.n_prompt_tokens) };
  const message = typeof error.message === 'string' ? error.message.slice(0, READ) : '';
  if (/^context size has been exceeded\.?$/i.test(message.trim())) return { by: 'llamacpp' };
  // vLLM's decoder prompt that fills the window exactly: the prompt plus at least one answer token
  const full = /prompt \(length (\d+)\) plus the number of requested output tokens \(at least 1\) is longer than the maximum model length of (\d+)/i.exec(message);
  if (full) { const prompt = count(full[1]); return { by: 'vllm', held: count(full[2]), ...(prompt ? { needed: prompt + 1, atLeast: true } : {}) }; }
  for (const { by, re, held, needed, atLeast } of PATTERNS) {
    const match = re.exec(message);
    if (match) return { by, held: count(match[held]), needed: needed ? count(match[needed]) : undefined, ...(atLeast && match[atLeast] ? { atLeast: true } : {}) };
  }
  return error.code === 'context_length_exceeded' ? {} : undefined;
}

/** The suggested context: the next usual size that holds the request and the answer, larger than the one the server has. */
export function suggestedSize(overflow: Pick<Overflow, 'held' | 'needed'>): number | undefined {
  if (!overflow.needed) return undefined;
  return SIZES.find((size) => size >= overflow.needed! + ANSWER_TOKENS && size > (overflow.held ?? 0));
}

/** The one chat line: what is too small, the server's numbers, the step that fixes it. */
export function overflowLine(overflow: Overflow, server: LocalServer): string {
  const fmt = (n: number) => n.toLocaleString('en-US');
  const { held, needed } = overflow;
  const what = held && needed ? `Your local model has a context of ${fmt(held)} tokens; this request needs ${overflow.atLeast ? 'at least ' : ''}${fmt(needed)}.`
    : held ? `Your local model has a context of ${fmt(held)} tokens; this request does not fit.`
      : "Your local model's context is too small for this request.";
  const size = suggestedSize(overflow);
  const step = server === 'compatible' && overflow.by ? overflow.by : server;
  const fix = step === 'llamacpp' ? (size ? `restart llama.cpp with --ctx-size ${size} (or larger)` : 'restart llama.cpp with a larger --ctx-size')
    : step === 'vllm' ? (size ? `restart vLLM with --max-model-len ${size} (or larger)` : 'restart vLLM with a larger --max-model-len')
      : step === 'lmstudio' ? (size ? `reload the model in LM Studio with a context length of ${size} (or larger)` : 'reload the model in LM Studio with a larger context length')
        : size ? `start the model server with a context of ${size} tokens (or larger)` : 'start the model server with a larger context';
  return `${what} Fix: ${fix}.`;
}

/**
 * The context a model needs for this request: what it asked plus room for the answer, else more than the server holds
 * (no numbers at all: 1 – any other model; the card's list leaves out the model that refused).
 * 10.12.2026 (task 3.4.60): details.modelContextRequired, the field ollama-context.ts sets – so a local server's overflow
 * gets the same "too small" card (choose a bigger model, Retry), with this line in its Details.
 */
export function requiredContext(overflow: Pick<Overflow, 'held' | 'needed'>): number {
  return overflow.needed ? overflow.needed + ANSWER_TOKENS : (overflow.held ?? 0) + 1;
}

/** A local server's overflow as the turn's error; undefined when the body is not one (its own error stays). */
export function contextError(value: unknown, server: LocalServer | undefined): WorkforceErrorData | undefined {
  if (!server) return undefined;
  const overflow = parseOverflow(value);
  return overflow ? { code: 'bad_request', message: overflowLine(overflow, server), details: { setup: true, modelContextRequired: requiredContext(overflow) } } : undefined;
}
