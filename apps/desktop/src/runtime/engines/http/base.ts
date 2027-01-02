// Base for stateless HTTP engines (openai, anthropic, compatible).
// Owns: API key lookup (in-process only; read again before every later request of a turn, 6.1.45), model listing via GET /models (12 s, ≤MODEL_LIST_BYTES; more
// than MAX_LISTED_MODELS ids are cut with a warning, ids that contain the key are dropped; where that list
// needs no key, a path that does is read first), account checks, image loading, the per-turn tool loop driver and the turn's usage: tokens (and the cached parts a request reports) summed over its requests, and a provider-reported cost (PR9:
// OpenRouter) only when every request of the turn reported one – a partial sum would undercount,
// so models/pricing.ts prices the tokens instead.
// MM10: audio parts. splitInput turns them into a note unless the adapter hears them (only
// compatible.ts asks for them); `audio()` loads one WAV/MP3 of at most AUDIO_INPUT_BYTES.
// Steering (21.10. 17:09): steer() queues text for a running turn; the loop adds it as a user
// message before its next request – after the tool results of the current round, never inside a
// tool call – and an answer that ended while text waited gets one more request to take it in. Not
// after a provider pause (pause_turn is resumed unchanged). A call of the round that has not started
// when text waits is not run (NOT_RUN_STEERED as its result): the model decides it again with the
// message – a call in flight always finishes. An `aside` (a note about the turn's own delivery)
// joins the next request the same way and holds no call back.
// Beta (CEO 20.12.2026): input.ends true after a round (chat.send with done: true) ends the turn done without another request.
// Never: stores keys, puts them in events/errors, or retries a tool call.

import { KEY_MISSING, PROVIDER_NAMES, SERVER_HAS_NO_MODEL, type Account, type EngineId } from '../../../shared/model/providers.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { promises as fsp } from 'node:fs';
import type { AccountCheck, CacheTokens, Engine, EngineCaps, EngineEvent, EngineModel, EngineTurnInput, EngineTurnResult } from '../types.ts';
import type { ToolOutput } from '../../tools/types.ts';
import { MAX_LISTED_MODELS, ToolNames, addCache, safeCall, outputText, isRecord, unheardText } from '../shared.ts';
import { localRuntime } from '../provider-outage.ts';
import { HttpEngineError, LOCAL_PROVIDERS, MAX_JSON, endpointFor, noAnswer, readJson, redact, refusal, statusError, turnError, type FetchFn } from './common.ts';
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

/** 11.12.2026 (follow-up to #596): the account service refused the stored key itself (a card or payment entry, accounts/connect.ts vaultReader) – no request was made. */
const isCardKeyRefusal = (error: unknown): error is WorkforceError => error instanceof WorkforceError && error.details?.keyRefused === true;

/** A call the model chose before a steered message arrived is not started; the model re-checks it with the message. */
export const NOT_RUN_STEERED = 'Not run: a new message from the person arrived. Read it and decide again before doing this.';

/** MM10: the most audio one input_audio part carries (base64 makes the request about a third larger). */
export const AUDIO_INPUT_BYTES = 10 * 1024 * 1024;

/** The largest model list read: OpenRouter's is 980 kB for 488 models (22.12.2026), so MAX_LISTED_MODELS of that size fit. */
const MODEL_LIST_BYTES = 10 * MAX_JSON;

export type AudioFormat = 'wav' | 'mp3';

const AUDIO_FORMATS: Record<string, AudioFormat> = {
  'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/vnd.wave': 'wav',
  'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mpeg3': 'mp3', 'audio/x-mpeg-3': 'mp3',
};

/** The input_audio format of a file (its type first; the name only for an untyped file), else undefined. */
export function audioFormat(mime: string, name = ''): AudioFormat | undefined {
  const type = mime.split(';')[0].trim().toLowerCase();
  if (AUDIO_FORMATS[type]) return AUDIO_FORMATS[type];
  if (type && type !== 'application/octet-stream') return undefined;
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase();
  return extension === 'wav' || extension === 'mp3' ? extension : undefined;
}

export interface HttpEngineDeps {
  fetch?: FetchFn;
  /** Decrypted key for an account (AccountService.apiKey). `running`: read again during a turn; undefined then = the turn keeps the key it has. */
  apiKey: (account: Account, running?: boolean) => Promise<string | undefined>;
  readFile?: (path: string) => Promise<Uint8Array>;
  /** A warning for the runtime log (a model list that was cut). */
  warn?: (message: string, data: Record<string, unknown>) => void;
}

export interface LoopStep {
  text: string; // text of this request
  calls: Array<{ id: string; name: string; args: unknown }>; // wire names
  usage?: StepUsage;
  done: boolean; // no tool calls → final
  continue?: boolean; // provider paused the turn: send again without new input
  cut?: boolean; // the answer hit the output limit (no tool calls): the loop asks once to go on
  structured?: unknown;
}

/** 16.12.2026: an answer cut off at the output limit gets one request to go on; a second cut fails the turn. */
export const CONTINUE_CUT = 'Your answer was cut off at the output limit. Continue exactly where it stopped, without repeating anything.';

/** Tokens of one request (the cached part of the input beside them, when reported); `costUsd` = the provider's own price of it (PR9), when it reports one. */
export interface StepUsage extends CacheTokens { inputTokens: number; outputTokens: number; costUsd?: number }

/** Sums the requests of one turn; the cost only while every request reported one. */
class TurnUsage {
  private inputTokens = 0;
  private outputTokens = 0;
  private cache: CacheTokens = {};
  private cost = 0;
  private requests = 0;
  private priced = 0;

  add(usage: StepUsage | undefined): void {
    this.requests++;
    if (!usage) return;
    this.inputTokens += usage.inputTokens;
    this.outputTokens += usage.outputTokens;
    this.cache = addCache(this.cache, usage);
    if (typeof usage.costUsd === 'number' && Number.isFinite(usage.costUsd) && usage.costUsd >= 0) { this.cost += usage.costUsd; this.priced++; }
  }

  result(): StepUsage {
    const out: StepUsage = { inputTokens: this.inputTokens, outputTokens: this.outputTokens, ...this.cache };
    if (this.requests > 0 && this.priced === this.requests) out.costUsd = Math.round(this.cost * 1e9) / 1e9;
    return out;
  }
}

/** No answer at all: a local server has to be started first (01.01.2027, 3.1.125), anything else is the connection. */
function unreachableText(account: Account): string {
  const name = PROVIDER_NAMES[account.provider];
  if (LOCAL_PROVIDERS.has(account.provider)) return `${name} does not answer. Start ${name}, then try again.`;
  if (localRuntime(account)) return 'The server at this address does not answer. Start it, then try again.';
  return 'Could not reach the provider. Check the connection and try again.';
}

export abstract class HttpEngine implements Engine {
  abstract readonly id: EngineId;
  readonly caps: EngineCaps = { sessions: false, dynamicTools: true, mcp: false, images: true, rebase: false, structured: true, ownTools: false, history: true };
  protected readonly fetchFn: FetchFn;
  protected readonly deps: HttpEngineDeps;
  /** runId → steered text waiting for the next request (only while that turn runs). */
  private readonly steering = new Map<string, Array<{ text: string; taken?: () => void; aside?: boolean }>>();
  readonly steerConfirms = true;

  constructor(deps: HttpEngineDeps) {
    this.deps = deps;
    this.fetchFn = deps.fetch ?? streamFetch; // 09.12.2026: not the global fetch – its 5-minute timers cut a slow local model (streamFetch below)
  }

  protected authHeaders(key: string | undefined): Record<string, string> {
    return key ? { Authorization: `Bearer ${key}` } : {};
  }

  /** Prepares provider state for a turn; `step` runs one request; `addResults` appends tool results. */
  protected abstract startConversation(input: EngineTurnInput, names: ToolNames, base: string): Promise<{
    step(key: string | undefined, emit: (e: EngineEvent) => void): Promise<LoopStep>;
    addResults(results: Array<{ id: string; name: string; output: ToolOutput }>): void;
    /** Steering: one more user message before the next request. */
    addUserText?(text: string): void;
  }>;

  /** Queues text for the running turn `runId` (its next request); false when that turn is not running here. */
  async steer(runId: string, text: string, taken?: () => void, aside?: boolean): Promise<boolean> {
    const queue = this.steering.get(runId);
    if (!queue || !text.trim()) return false;
    queue.push({ text, taken, aside });
    return true;
  }

  /** Adds the waiting steered text to the conversation; true when there was some. `carried`: confirmed once the next request answered. */
  private takeSteered(runId: string, convo: { addUserText?(text: string): void }, carried: Array<() => void>): boolean {
    const queue = this.steering.get(runId);
    if (!queue?.length || !convo.addUserText) return false;
    const lines = queue.splice(0);
    convo.addUserText(lines.map(({ text }) => text).join('\n\n'));
    for (const { taken } of lines) if (taken) carried.push(taken);
    return true;
  }

  protected keyRequired(account: Account): boolean {
    return !LOCAL_PROVIDERS.has(account.provider) && account.provider !== 'compatible';
  }

  private readFile(path: string): Promise<Uint8Array> {
    return (this.deps.readFile ?? ((p: string) => fsp.readFile(p)))(path);
  }

  protected async image(path: string): Promise<string> {
    return Buffer.from(await this.readFile(path)).toString('base64');
  }

  /** MM10: a recording as base64, or undefined when it is larger than AUDIO_INPUT_BYTES. */
  protected async audio(path: string): Promise<string | undefined> {
    const data = await this.readFile(path);
    return data.byteLength <= AUDIO_INPUT_BYTES ? Buffer.from(data).toString('base64') : undefined;
  }

  async listModels(account: Account): Promise<EngineModel[]> {
    const base = endpointFor(account);
    const key = await this.deps.apiKey(account);
    const keyPath = this.keyCheckPath(base);
    if (keyPath) await (await this.get(`${base}${keyPath}`, key, account)).body?.cancel().catch(() => {});
    const response = await this.get(`${base}${this.modelsPath()}`, key, account);
    const data = await readJson(response, MODEL_LIST_BYTES) as { data?: unknown };
    if (!Array.isArray(data?.data)) throw new HttpEngineError({ code: 'unavailable', message: 'The server did not return a supported model list.' });
    const ids = data.data
      .map((m) => (m && typeof m === 'object' ? (m as { id?: unknown; display_name?: unknown }) : {}))
      .filter((m): m is { id: string; display_name?: unknown } => typeof m.id === 'string' && m.id.length <= 200 && (!key || !m.id.includes(key)))
      .sort((a, b) => a.id.localeCompare(b.id));
    if (ids.length > MAX_LISTED_MODELS) this.deps.warn?.('model list cut', { accountId: account.id, provider: account.provider, listed: ids.length, kept: MAX_LISTED_MODELS });
    return ids.slice(0, MAX_LISTED_MODELS).map((m) => this.listedModel(m, account));
  }

  /** One GET with the key (12 s); a refusal reads like a refused turn's (common.ts). */
  private async get(url: string, key: string | undefined, account: Account): Promise<Response> {
    let response: Response;
    try {
      response = await this.fetchFn(url, { headers: { Accept: 'application/json', ...this.authHeaders(key) }, redirect: 'error', signal: AbortSignal.timeout(12_000) });
    } catch (error) { throw noAnswer(unreachableText(account), error); }
    if (!response.ok) throw new HttpEngineError(await refusal(response));
    return response;
  }

  /** A path only a valid key can read, for a server whose model list needs none. */
  protected keyCheckPath(_base: string): string | undefined { return undefined; }

  /** Provider metadata stays with its account; basic adapters only need the id. */
  protected listedModel(raw: { id: string; display_name?: unknown }, _account: Account): EngineModel {
    return { model: raw.id, name: typeof raw.display_name === 'string' ? raw.display_name.slice(0, 200) : raw.id, efforts: this.effortsFor(raw.id) };
  }

  protected effortsFor(_model: string): EngineModel['efforts'] {
    return ['none'];
  }

  /** Path (and query) of the model list below the base URL. */
  protected modelsPath(): string {
    return '/models';
  }

  async checkAccount(account: Account): Promise<AccountCheck> {
    let cardKey: string | undefined;
    const key = await this.deps.apiKey(account).catch((error: unknown) => { if (isCardKeyRefusal(error)) cardKey = error.message; return undefined; });
    if (cardKey) return { state: 'key_refused', message: cardKey }; // 11.12.2026 (follow-up to #596): a card or payment entry is no key – nothing is sent
    if (!key && this.keyRequired(account)) return { state: 'needs_login', message: KEY_MISSING };
    try {
      const models = await this.listModels(account);
      return models.length ? { state: 'ok', plan: LOCAL_PROVIDERS.has(account.provider) ? 'local' : 'api' } : { state: 'error', message: SERVER_HAS_NO_MODEL };
    } catch (error) {
      const data = error instanceof HttpEngineError ? error.data : undefined;
      if (data?.code === 'rate_limited') return { state: 'cooling', message: data.message };
      if (data?.details?.unreachable === true && localRuntime(account)) return { state: 'unreachable' }; // 09.12.2026: nothing listens on this PC – its own state, not a pause
      if (data?.details?.keyRefused === true && (account.auth === 'api_key' || account.auth === 'env')) return { state: 'key_refused', message: data.message };
      return { state: 'error', message: data?.message ?? (error instanceof Error ? error.message : 'The connection check failed.') };
    }
  }

  async run(input: EngineTurnInput): Promise<EngineTurnResult> {
    const emit = (event: EngineEvent) => { try { input.onEvent(event); } catch { /* isolate */ } };
    let key: string | undefined;
    let base: string;
    try {
      base = endpointFor(input.account);
      key = await this.deps.apiKey(input.account);
    } catch (error) {
      // 11.12.2026 (follow-up to #596): a card or payment entry as the key fails like a refused one (accounts/failure.ts → key_refused); nothing was read or sent
      if (isCardKeyRefusal(error)) return { text: '', stop: 'error', error: { code: 'unavailable', message: error.message, details: { keyRefused: true, sent: false } } };
      return { text: '', stop: 'error', error: { code: 'bad_request', message: error instanceof Error ? error.message : 'Invalid connection.', details: { sent: false } } };
    }
    if (!key && this.keyRequired(input.account)) return { text: '', stop: 'error', error: { code: 'unavailable', message: 'Add an API key for this connection.', details: { sent: false } } };
    const names = new ToolNames(input.tools);
    const usage = new TurnUsage();
    const texts: string[] = [];
    // Redact any echoed key from what reaches the UI: every one this turn sent.
    const keys = new Set([key]);
    const hide = (text: string) => [...keys].reduce<string>((out, sent) => redact(out, sent), text);
    const safeEmit = (event: EngineEvent) => emit(event.type === 'text' || event.type === 'reasoning' ? { ...event, delta: hide(event.delta) } : event);
    try {
      const convo = await this.startConversation(input, names, base);
      if (convo.addUserText && !input.outputSchema) this.steering.set(input.runId, []); // helper decisions are never steered
      let paused = false; // the provider paused the turn: resume it unchanged
      let wasCut = false; // the last answer was cut off and is being continued
      const carried: Array<() => void> = []; // steered lines in the conversation that no request has answered yet
      // No cap on how many calls a turn makes, here or anywhere else (02.01.2027).
      for (let first = true; ; first = false) {
        input.signal.throwIfAborted();
        if (!first) { // 25.12.2026 (6.1.45): a key renewed while the turn runs is on its next request; a read that fails or gives nothing keeps the one it has
          key = await this.deps.apiKey(input.account, true).catch(() => undefined) ?? key;
          keys.add(key);
          input.signal.throwIfAborted();
        }
        if (!paused) this.takeSteered(input.runId, convo, carried);
        const step = await convo.step(key, safeEmit);
        for (const taken of carried.splice(0)) taken();
        usage.add(step.usage);
        if (step.text && wasCut && texts.length) texts[texts.length - 1] += step.text; // the continuation joins the cut words
        else if (step.text) texts.push(step.text);
        if (step.cut) {
          if (wasCut || input.outputSchema || !convo.addUserText) throw new HttpEngineError({ code: 'internal', message: 'The model response was cut off.' });
          wasCut = paused = true;
          convo.addUserText(CONTINUE_CUT);
          continue;
        }
        wasCut = false;
        paused = step.continue === true;
        if (step.continue) continue;
        if (step.done || !step.calls.length) {
          // A message arrived while it answered: it answers that too (not after a cut-off tool call – it has no result).
          if (!step.calls.length && this.takeSteered(input.runId, convo, carried)) continue;
          const text = hide(texts.join('\n\n')).trim();
          return { text, stop: 'done', usage: usage.result(), structured: input.outputSchema ? step.structured : undefined };
        }
        const results: Array<{ id: string; name: string; output: ToolOutput }> = [];
        for (const call of step.calls) {
          const name = names.ours(call.name);
          let output: ToolOutput;
          if (!name) output = { content: [{ type: 'text', text: `Unknown tool: ${call.name}` }], isError: true };
          else if (this.steering.get(input.runId)?.some((line) => !line.aside)) output = { content: [{ type: 'text', text: NOT_RUN_STEERED }], isError: true }; // decided before the new message
          // A malformed call is not a no-argument action: let the model correct it before any tool runs.
          else if (!isRecord(call.args)) output = { content: [{ type: 'text', text: 'Tool arguments must be a valid JSON object. Correct the arguments and try again.' }], isError: true };
          else {
            safeEmit({ type: 'tool_start', callId: call.id, name, args: call.args, own: false });
            output = await safeCall(input.callTool, name, call.args, call.id);
            safeEmit({ type: 'tool_end', callId: call.id, ok: !output.isError, summary: outputText(output, 120) });
          }
          results.push({ id: call.id, name: call.name, output });
        }
        // The time ends the last result, as app notes begin one: a line beside the results would be a person's (agents/app-notes.ts).
        const last = results.at(-1);
        if (last && input.clock) last.output = { ...last.output, content: [...last.output.content, { type: 'text', text: `Time: ${input.clock()}` }] };
        convo.addResults(results);
        // Beta: a chat.send with done: true ends the turn after its round; the model reads the results at its next wake.
        if (input.ends?.()) return { text: hide(texts.join('\n\n')).trim(), stop: 'done', usage: usage.result() };
      }
    } catch (error) {
      // A cut-off or refused answer was still billed: keep its tokens (and a reported cost) in the turn's usage.
      if (error instanceof HttpEngineError && error.usage) usage.add(error.usage as StepUsage);
      const failed = turnError(error, input.signal);
      return { text: hide(texts.join('\n\n')).trim(), usage: usage.result(), ...failed };
    } finally {
      this.steering.delete(input.runId); // a turn that ended without taking it: the dispatcher's cursor brings it next turn
    }
  }

  async dispose(): Promise<void> {}
}

type TextPart = { type: 'text'; text: string };
type ImagePart = { type: 'image'; path: string; mime: string };
export type AudioPart = { type: 'audio'; path: string; name: string; mime: string; text?: string; instead?: string };

/** MM10: what reaches a model that cannot hear a recording – 2.1.84: its words where the line shows only its ends (unheardText). */
export function audioNote(item: { name: string; mime: string; text?: string; instead?: string }): string {
  const text = unheardText(item);
  return `[audio: ${item.name} (${item.mime}) – not heard: this model takes no audio]${text ? `\n${text}` : ''}`;
}

/**
 * Renders the stateless turn input into text + images (projection is already in input.input);
 * recordings stay audio parts only for an adapter that asks for them (`audio: true`), else a note.
 */
export function splitInput(input: EngineTurnInput['input']): Array<TextPart | ImagePart>;
export function splitInput(input: EngineTurnInput['input'], options: { audio: true }): Array<TextPart | ImagePart | AudioPart>;
export function splitInput(input: EngineTurnInput['input'], options: { audio?: boolean } = {}): Array<TextPart | ImagePart | AudioPart> {
  return input.map((item): TextPart | ImagePart | AudioPart => {
    if (item.type === 'file') return { type: 'text', text: `[file: ${item.name} (${item.mime})]${item.text ? `\n${item.text}` : ''}` };
    if (item.type === 'audio') return options.audio ? item : { type: 'text', text: audioNote(item) };
    return item;
  });
}

// The HTTP engines' fetch (09.12.2026, task 3.4.32). Node's global fetch (undici) cuts a request that gets no response headers
// for 5 minutes (headersTimeout) or no body bytes for 5 minutes (bodyTimeout) – a timer of its own, under every engine. A local
// model on a weak PC reads a long prompt for longer than that and sends nothing meanwhile: the request was cut at 5:00, the
// error read as an overloaded provider, the account cooled for 5 minutes, and the turn never finished (Sara, llama3.2:3b, 8
// loops in an hour). So a request here has no timer of its own: how long an engine may stay silent is decided in one place,
// agents/stall-watch.ts (the caller's `signal` ends the request, as fetch's does).
// Owns: one request without undici's timers, answered as a fetch Response. Never: retries, redirects (the engines refuse them),
// proxies, decompression (it sends no Accept-Encoding, so answers come plain – keep it that way), or a time limit.
/** `fetch` for these engines: the same Request/Response shape, no headers or body timeout. */
export const streamFetch: FetchFn = (url, init) => streamOver()(url, init);

/** The same over an agent of the caller's, who keeps a connection open between requests (moonwalk/ask-quick.ts). */
export const streamOver = (agent?: https.Agent): FetchFn => (url, init) => new Promise<Response>((resolve, reject) => {
  const target = new URL(url);
  const headers = new Headers(init.headers);
  if (init.body !== undefined && init.body !== null && typeof init.body !== 'string') throw new TypeError('streamFetch sends a text body only.');
  const body = typeof init.body === 'string' ? init.body : undefined;
  if (body !== undefined && !headers.has('content-length')) headers.set('content-length', String(Buffer.byteLength(body)));
  const send = target.protocol === 'https:' ? https.request : http.request;
  const request = send(target, { method: init.method ?? 'GET', headers: Object.fromEntries(headers), ...(init.signal ? { signal: init.signal } : {}), ...(agent && target.protocol === 'https:' ? { agent } : {}) }, (response) => {
    const answer = new Headers();
    for (const [name, value] of Object.entries(response.headers)) for (const item of Array.isArray(value) ? value : value === undefined ? [] : [value]) answer.append(name, item);
    const status = response.statusCode ?? 502;
    const empty = status === 204 || status === 304 || init.method === 'HEAD';
    if (empty) response.resume();
    resolve(new Response(empty ? null : Readable.toWeb(response) as ReadableStream<Uint8Array>, { status, statusText: response.statusMessage ?? '', headers: answer }));
  });
  request.on('error', reject);
  request.end(body);
});
