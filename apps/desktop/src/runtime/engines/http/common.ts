// Shared security rules for HTTP engines (ported from legacy connections.cjs / inference.cjs).
// Owns: endpoint validation (HTTPS or loopback HTTP, no userinfo/query/fragment), `redirect:'error'`,
// 1 MiB cap per JSON body / SSE event, fixed user-safe error messages per status, key redaction,
// and an SSE reader. B-083: a used-up prepaid credit (a plan's monthly API credits or any key's balance) is recognised
// from the first bytes of a refused 400/429 body – read only to classify – and cools the account for a day. A 400 body that
// calls the key wrong (Google, xAI) reads like a 401. #388: a local server's refused 400/413/422/500 body is read the same
// way for a context that is too small (context-error.ts: its numbers only).
// A connection test asks for the provider's own words of a refusal (`quote`): only the body's error message, redacted and cut.
// 11.12.2026 (3.4.24): a refused 400/403/404/422 carries the same one message line (and its status) in `details` for the run log
// (agents/turn.ts), never in a chat. A 404/400 that says the model is not there for this account is `details.modelGone`.
// Never: puts provider response bodies or keys into errors, logs or events (but for those message lines: redacted, 200 characters).

import { WorkforceError, type WorkforceErrorData } from '../../../shared/errors.ts';
import { redactText } from '../../../shared/secrets/redact-text.ts';
import { excerpt } from '../../../shared/text/chat-names.ts';
import type { Account } from '../../../shared/model/providers.ts';
import { ERR, tryJson } from '../shared.ts';
import { limitFromText } from '../quota-wait.ts';
import { contextError, type LocalServer } from './context-error.ts';

export type FetchFn = (url: string, init: RequestInit) => Promise<Response>;

export const MAX_JSON = 1024 * 1024;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

export const DEFAULT_BASE: Record<string, string> = {
  openai: 'https://api.openai.com/v1',
  anthropic: 'https://api.anthropic.com/v1',
  openrouter: 'https://openrouter.ai/api/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta/openai',
  xai: 'https://api.x.ai/v1',
  deepseek: 'https://api.deepseek.com/v1',
  groq: 'https://api.groq.com/openai/v1', // B-058: OpenAI-compatible (chat, /audio/transcriptions, /models)
  elevenlabs: 'https://api.elevenlabs.io/v1', // B-058: media only (runtime/media/providers/elevenlabs.ts)
  fal: 'https://queue.fal.run', // B-058: media only, queue API (runtime/media/providers/fal.ts)
  ollama: 'http://127.0.0.1:11434/v1',
  lmstudio: 'http://127.0.0.1:1234/v1',
  llamacpp: 'http://127.0.0.1:8080/v1',
  vllm: 'http://127.0.0.1:8000/v1',
};

export const LOCAL_PROVIDERS = new Set(['ollama', 'lmstudio', 'llamacpp', 'vllm']);

/** Validates and normalizes a base URL; throws a user-safe Error. */
export function endpointFor(account: Pick<Account, 'provider' | 'baseUrl'>): string {
  const raw = account.baseUrl ?? DEFAULT_BASE[account.provider];
  if (!raw) throw new Error('This connection has no server URL.');
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error('Enter a valid server URL.'); }
  const loopback = LOOPBACK.has(url.hostname);
  const local = LOCAL_PROVIDERS.has(account.provider);
  if (!(url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) || (local && !loopback) || url.username || url.password || url.search || url.hash) {
    throw new Error(local ? 'Local connections must use a loopback address without credentials in the URL.' : 'Use an HTTPS server URL without credentials, query parameters or fragments.');
  }
  // 11.12.2026 (#620 leftover, Sara on 0.3.53): a server on this PC named by its root ("http://127.0.0.1:11434") answers its API under /v1 – Ollama,
  // LM Studio, llama.cpp and vLLM alike – so the root reads as root + /v1 (here for every caller; connect.ts stores it that way). A URL with a path is left as typed.
  if (local && url.pathname === '/') url.pathname = '/v1';
  return url.href.replace(/\/+$/, '');
}

/** B-079: how long a key whose credit is used up (HTTP 402) stays out of routing before one call tries it again. */
export const CREDIT_COOLDOWN_MS = 6 * 60 * 60_000;
/** B-083: how long an account whose prepaid credit the provider calls used up waits – tried again daily, so a new billing
 *  month's plan credits are found within a day. */
export const CREDIT_EXHAUSTED_COOLDOWN_MS = 24 * 60 * 60_000;
/** B-083: the providers' error fields for it – Anthropic HTTP 400 `"message": "Your credit balance is too low …"`, OpenAI
 *  HTTP 429 `"code": "insufficient_quota" | "credit_balance_exhausted"`. Fields, not free text: a body that echoes a request
 *  or an upstream text (escaped quotes) never matches. */
const CREDIT_USED_UP = /"code"\s*:\s*"(?:insufficient_quota|credit_balance_exhausted)"|"message"\s*:\s*"Your credit balance is too low/;
/** Google and xAI refuse a wrong key with HTTP 400, not 401 (live 08.12.2026) – their words for it: Google `"message":
 *  "Please pass a valid API key"` ("Invalid Auth key." for an AQ. key; its native API says "API key not valid" / "expired"
 *  with reason API_KEY_INVALID), xAI `"error": "Incorrect API key provided. …"`. Fields, as above: every other 400 stays
 *  a problem of the request. */
const KEY_WRONG = /"reason"\s*:\s*"API_KEY_INVALID"|"message"\s*:\s*"(?:Please pass a valid API key|Invalid Auth key|API key (?:not valid|expired))|"error"\s*:\s*"Incorrect API key provided/;
/** 11.12.2026 (3.4.24 proof on 0.3.52: a Gemini key-only first run, Auto chose "gemini-4-argon" and Google answered 404 "no longer
 *  available to new users"): the provider's words for a model that does not exist for this account. OpenAI/Mistral/xAI
 *  `"code": "model_not_found"`, Anthropic's 404 message `"model: <id>"`, Google's message ("… is not found for API version …",
 *  "… is no longer available to new users"), Ollama `model "x" not found`. The message field and a model word – never a bare 404
 *  or "not found" (a wrong address or path stays the request's problem). */
const MODEL_GONE = /"code"\s*:\s*"model_not_found"|"message"\s*:\s*"model: |"message"\s*:\s*"(?:[^"\\]|\\.)*?\bmodels?\b(?:[^"\\]|\\.)*?\b(?:no longer available|not available (?:to|for)|does not exist|not found|is not supported)/i;
/** The refusals whose body is read for those words (a 404 is the model's or a path's, never the key's). */
const GONE_STATUS = new Set([400, 403, 404, 422]);
/** How much of a refused request's body is read to recognise them. */
const ERROR_PEEK = 16 * 1024;

/** The model of this request is gone for this account: routing marks it (accounts/failure.ts 'gone') and takes another one. */
export function goneError(): WorkforceErrorData {
  return { code: 'unavailable', message: 'This model is not available for this account. Another model takes over.', details: { modelGone: true } };
}

/** The Anthropic response field (not arbitrary body text); never emit its original message. */
export function anthropicCreditError(payload: unknown): boolean {
  const error = (payload as { error?: { type?: unknown; message?: unknown } } | undefined)?.error;
  return error?.type === 'invalid_request_error' && typeof error.message === 'string' && error.message.startsWith('Your credit balance is too low');
}

/** B-083: other accounts cool a day; #504's owner-approved Anthropic accounts latch a hold at the request boundary. */
export function creditError(): WorkforceErrorData {
  return { code: 'rate_limited', message: 'The credit of this key is used up. Another model takes over; this key is tried again in a day.', retryAfterMs: CREDIT_EXHAUSTED_COOLDOWN_MS };
}

export function statusError(status: number): WorkforceErrorData {
  // 10.12.2026 (task 24.4.82): `keyRefused` marks it for accounts/failure.ts – a refused key waits for a new one, no short pause.
  if (status === 401) return { code: 'unavailable', message: 'The provider did not accept this API key. Add a working key in Settings › Models.', details: { keyRefused: true } };
  // B-079 (live 07.11.: a gateway's free credit ran out and every decision call failed with 402 for hours, never moving
  // on): a used-up credit is a limit of the account – it cools, and routing takes another model until it is topped up.
  if (status === 402) return { code: 'rate_limited', message: 'The credit of this key is used up (HTTP 402). Another model takes over until it is topped up.', retryAfterMs: CREDIT_COOLDOWN_MS };
  // Gateways can allow some models and deny others on the same valid key (e.g. free credits).
  // A 403 establishes neither an invalid key nor an outage of the whole account.
  if (status === 403) return { code: 'forbidden', message: 'The provider denied access to this model or request (HTTP 403). Check model permissions or paid-credit requirements; this does not establish that the API key is invalid.' };
  if (status === 429) return ERR.limit();
  if (status === 400 || status === 404 || status === 422) return { code: 'bad_request', message: 'The model did not accept this request. Check the selected model.' };
  if (status === 529 || status === 503) return { code: 'unavailable', message: 'The provider is overloaded. Retry later.' };
  return { code: 'internal', message: `The model request failed (HTTP ${status}).` };
}

export function retryAfter(response: Response): number | undefined {
  const ms = response.headers.get('retry-after-ms');
  if (ms !== null && Number.isFinite(Number(ms))) return Math.max(0, Number(ms));
  const value = response.headers.get('retry-after');
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : undefined;
}

export class HttpEngineError extends Error {
  readonly data: WorkforceErrorData;
  /** Tokens the failed request already consumed (a cut-off or refused answer is still billed). */
  readonly usage?: { inputTokens: number; outputTokens: number };
  constructor(data: WorkforceErrorData, usage?: { inputTokens: number; outputTokens: number }) { super(data.message); this.data = data; this.usage = usage; }
}

const LOST: WorkforceErrorData = { code: 'unavailable', message: 'The connection to the model was lost. Retry later.' };

/** reader.read() that turns transport failures (reset, idle timeout) into a safe "unavailable". */
async function readChunk(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<ReadableStreamReadResult<Uint8Array>> {
  try { return await reader.read(); } catch { throw new HttpEngineError({ ...LOST }); }
}

/**
 * 09.12.2026 (Sara's 0.3.42 finding): the error of a request that got no answer at all (nothing listens, no route) – not a
 * slow one (a timeout is a busy server, not a missing one). `details.unreachable` is what accounts/failure.ts reads: for a
 * server on this PC it means "not running", which is not a pause like an overload.
 */
export function noAnswer(message: string, cause: unknown): HttpEngineError {
  const slow = cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError');
  return new HttpEngineError({ code: 'unavailable', message, ...(slow ? {} : { details: { unreachable: true, ...(neverConnected(cause) ? { sent: false } : {}) } }) });
}

/** Felix on #612: "not billed" only where no connection was ever made – no name, refused, no route, a failed TLS handshake.
 *  A reset after the body went out (ECONNRESET, UND_ERR_SOCKET) may already be generating, so it stays 'unknown'.
 *  The code sits on the error itself (streamFetch: Node's request error) or on its cause (fetch: TypeError 'fetch failed'). */
const NO_CONNECTION = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH']);
function neverConnected(cause: unknown): boolean {
  const codeOf = (value: unknown) => (value && typeof value === 'object' && typeof (value as { code?: unknown }).code === 'string' ? (value as { code: string }).code : undefined);
  const code = codeOf(cause) ?? codeOf((cause as { cause?: unknown } | undefined)?.cause);
  return code !== undefined && (NO_CONNECTION.has(code) || /CERT|^ERR_TLS_|^ERR_SSL_/.test(code));
}

/** The statuses a provider answers before it generates anything (wrong key, no credit, a limit, a refused request): nothing was billed. A 5xx or a stream that broke later may have been. */
const REFUSED_BEFORE_GENERATION = new Set([400, 401, 402, 403, 429]);
/** 3.4.63 (Felix's SHOULD on #570): `details.sent: false` – the one marker (acp/turn.ts too) that models.ask reads as "not billed". */
const notSent = (status: number, data: WorkforceErrorData): WorkforceErrorData => (REFUSED_BEFORE_GENERATION.has(status) ? { ...data, details: { ...data.details, sent: false } } : data);

/** POST JSON with the security rules; returns the Response (ok) or throws HttpEngineError. `local`: the server whose too small context a refusal may name; `quote`: a connection test, which shows the provider's words (`details.providerSaid`). */
export async function postJson(fetchFn: FetchFn, url: string, headers: Record<string, string>, body: unknown, signal: AbortSignal, local?: LocalServer, quote?: { key?: string }, capture?: import('../../context/request-capture.ts').ContextCapture): Promise<Response> {
  let response: Response;
  try {
    const wire = JSON.stringify(body);
    capture?.('outgoing', wire);
    response = await fetchFn(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: wire, redirect: 'error', signal });
  } catch (error) {
    if (signal.aborted) throw new HttpEngineError(ERR.cancelled());
    throw noAnswer('Could not reach the model. Check the connection before retrying.', error);
  }
  if (response.ok) return response;
  const key = quote?.key ?? /^Bearer\s+(.+)$/.exec(headers.Authorization ?? '')?.[1] ?? headers['x-api-key'] ?? headers['x-goog-api-key'];
  if (!quote) throw new HttpEngineError(notSent(response.status, await refusal(response, local, key)));
  const text = await peek(response);
  const data = notSent(response.status, await refusal(new Response(text, { status: response.status, headers: response.headers }), local, key));
  const said = providerSaid(text, quote.key);
  throw new HttpEngineError(said ? { ...data, details: { ...data.details, providerSaid: said } } : data);
}

/** The error message of a refused request's body (OpenAI, Anthropic, Google, xAI, Mistral shapes) in one short line, without the key; anything else stays unread. */
function providerSaid(body: string, key: string | undefined): string | undefined {
  const json = tryJson(body) as unknown;
  const top = (Array.isArray(json) ? json[0] : json) as { error?: unknown; message?: unknown; detail?: unknown } | undefined;
  const error = (top?.error ?? top) as { message?: unknown; detail?: unknown } | string | undefined;
  const text = typeof error === 'string' ? error : [error?.message, error?.detail, top?.message, top?.detail].find((value): value is string => typeof value === 'string');
  const line = text?.replace(/\s+/g, ' ').trim();
  return line ? excerpt(redactText(redact(line, key)), 200) : undefined;
}

/** The safe error of a refused request: by its status, or what its body names – a used-up credit (B-083), a wrong key, or a local server's too small context (#388). */
export async function refusal(response: Response, local?: LocalServer, key?: string): Promise<WorkforceErrorData> {
  const overflowing = local !== undefined && OVERFLOW_STATUS.has(response.status);
  const peekable = GONE_STATUS.has(response.status) || response.status === 429 || overflowing;
  const text = peekable ? await peek(response) : '';
  if (!peekable) await response.body?.cancel().catch(() => {});
  if (CREDIT_USED_UP.test(text)) {
    const data = creditError();
    return anthropicCreditError(tryJson(text)) ? { ...data, details: { anthropicCreditExhausted: true } } : data;
  }
  if (response.status === 400 && KEY_WRONG.test(text)) return statusError(401);
  const overflow = overflowing ? contextError(tryJson(text), local) : undefined;
  if (overflow) return overflow;
  if (GONE_STATUS.has(response.status) && MODEL_GONE.test(text)) return withSaid(goneError(), response.status, text, key);
  const data = statusError(response.status);
  // 11.12.2026: the provider's own message of a refused request – the next failure says why (the user-facing line stays fixed)
  if (GONE_STATUS.has(response.status)) return withSaid(data, response.status, text, key);
  if (response.status === 429) {
    // AF-024 (Autark-Plus): the wait and a daily quota the body names (Gemini's API) – only these numbers leave it
    const hinted = limitFromText(text);
    data.retryAfterMs = retryAfter(response) ?? hinted.retryAfterMs;
    if (hinted.details) data.details = hinted.details;
    return withSaid(data, response.status, text, key); // 11.12.2026 (#620 leftover): a limit carries what the provider said (per minute, per day, a spend cap …), read by failure.ts failureWhy and the log line's `said`
  }
  return data;
}

/** `details.refused` = the HTTP status and `details.providerSaid` = the provider's error message (redacted, cut) – read by failure.ts (failureWhy, providerQuote: the "chosen model did not run" card and the account test) and turn.ts's log line (`said`). */
function withSaid(data: WorkforceErrorData, status: number, body: string, key: string | undefined): WorkforceErrorData {
  const said = providerSaid(body, key);
  return { ...data, details: { ...data.details, refused: status, ...(said ? { providerSaid: said } : {}) } };
}

/** The statuses a local server refuses a too long request with: llama.cpp 400 (or 500 when its cache fills), vLLM 400, others 413/422. */
const OVERFLOW_STATUS = new Set([400, 413, 422, 500]);
/** The first ERROR_PEEK bytes of a refused request's body, only to classify it – never into an error, log or event. */
async function peek(response: Response): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < ERROR_PEEK) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } catch { /* unreadable: the status alone decides */ } finally { await reader.cancel().catch(() => {}); }
  return Buffer.concat(chunks).toString('utf8');
}

/** Reads a JSON body with a byte cap. */
export async function readJson(response: Response, max = MAX_JSON): Promise<unknown> {
  if (!response.body) throw new HttpEngineError(ERR.failed('The provider returned an empty response.'));
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await readChunk(reader);
      if (done) break;
      size += value.byteLength;
      if (size > max) throw new HttpEngineError(ERR.failed('The model response is too large.'));
      chunks.push(value);
    }
  } finally { await reader.cancel().catch(() => {}); }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw new HttpEngineError(ERR.failed('The provider returned an invalid response.')); }
}

/**
 * Server-sent events: yields `{event, data}` with `data` parsed as JSON (or the raw string for
 * `[DONE]`). Each event is capped at 1 MiB; the whole stream at `maxTotal`.
 */
export async function* readSse(response: Response, maxTotal = 32 * MAX_JSON): AsyncGenerator<{ event?: string; data: unknown }> {
  if (!response.body) return;
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let total = 0;
  let carriage = false; // the last chunk ended in CR: it may pair with an LF at the start of the next one
  try {
    for (;;) {
      const { done, value } = await readChunk(reader);
      if (done && !carriage) break;
      let text: string = carriage ? '\r' : '';
      if (!done) {
        total += value.byteLength;
        if (total > maxTotal) throw new HttpEngineError(ERR.failed('The model response is too large.'));
        text += decoder.decode(value, { stream: true });
      }
      carriage = !done && text.endsWith('\r');
      buffer += (carriage ? text.slice(0, -1) : text).replace(/\r\n?/g, '\n'); // CRLF, CR and LF all end a line
      if (buffer.length > MAX_JSON && buffer.indexOf('\n\n') < 0) throw new HttpEngineError(ERR.failed('The model response is too large.'));
      let split: number;
      while ((split = buffer.indexOf('\n\n')) >= 0) {
        const block = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        let event: string | undefined;
        const data: string[] = [];
        for (const line of block.split('\n')) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
        }
        if (!data.length) continue;
        const payload = data.join('\n');
        if (payload === '[DONE]') { yield { event, data: payload }; continue; }
        let parsed: unknown;
        try { parsed = JSON.parse(payload); } catch { throw new HttpEngineError(ERR.failed('The provider returned an invalid response.')); }
        yield { event, data: parsed };
      }
      if (done) break;
    }
  } finally { await reader.cancel().catch(() => {}); }
}

/** Removes an echoed key from text. */
export function redact(text: string, key: string | undefined): string {
  return key && key.length >= 8 ? text.split(key).join('[redacted]') : text;
}

/** Converts thrown errors from a turn into safe error data. */
export function turnError(error: unknown, signal: AbortSignal): { stop: 'error' | 'interrupted' | 'limit'; error: WorkforceErrorData } {
  if (signal.aborted) return { stop: 'interrupted', error: ERR.cancelled() };
  const data = error instanceof HttpEngineError ? error.data : error instanceof WorkforceError ? error.toData() : ERR.failed();
  return { stop: data.code === 'rate_limited' ? 'limit' : data.code === 'cancelled' ? 'interrupted' : 'error', error: data };
}

export const MAX_TOOL_ITERATIONS = 40;
