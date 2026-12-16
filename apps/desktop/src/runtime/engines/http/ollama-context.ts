// Ollama's context window (07.12.2026: agents that fell back to gemma4:12b failed with "The model response was cut off" –
// every prompt arrived cut to 4095 tokens). Ollama runs a model at its server default (4096 unless OLLAMA_CONTEXT_LENGTH)
// and drops what does not fit without a word; its /v1 endpoint ignores a request's `options.num_ctx` (checked live on
// 0.30.8), and a model loaded with a larger num_ctx is reloaded at the default by the next /v1 call. What /v1 does honour
// is a model's own num_ctx parameter. So a request goes to a derived model `autark-ctx/<model>:<N>k` – made once with
// /api/create {from, parameters: {num_ctx}}, which copies no weights (80 ms) – whose window fits the prompt: a power of
// two from 16k, at most the model's own maximum (/api/show). A prompt larger than that maximum fails here with the reason,
// instead of a turn on a cut prompt; so does a window Ollama could not make (#388: no silent turn on the small default).
// A confirmed context limit reaches the chat as a setup error, without cooling or failover. An unclassified create
// failure may be an outage; keep it unavailable so routing can recover. Memory: the window follows the prompt.
// Owns: the window's size, the derived model's name and making it. Never: changes a model the person made, or touches a
// cloud model (it has its own window); an Ollama that cannot tell (an older one, a proxy) keeps the model as it is.

import { isRecord, num } from '../shared.ts';
import { HttpEngineError, type FetchFn } from './common.ts';

/** The namespace of the derived models; model lists leave them out (they are this file's, not the person's). */
export const CONTEXT_MODELS = 'autark-ctx/';
/** A high estimate: numbers run 2.4 characters a token. */
const tokensOf = (chars: number) => Math.ceil(chars / 2);
const SMALLEST = 16_384;
/** Room for the answer on top of the prompt – a thinking model's reasoning counts (gemma4: 1.8k for a one-word answer). */
const ANSWER_TOKENS = 8192;
/** How long a server that could not name a model's window is taken at its word. */
const UNTOLD_MS = 5 * 60_000;

export function isContextModel(name: string): boolean {
  return name.startsWith(CONTEXT_MODELS);
}

/** The window for a request of `chars` characters: a power of two ≥ 16k, at most `max`; undefined when even `max` is short. */
export function contextSize(chars: number, max: number): number | undefined {
  const need = tokensOf(chars) + ANSWER_TOKENS; // the platform's one unit (2 characters a token): numbers run 2.4 (live 07.12.2026)
  if (need > max) return undefined;
  let size = SMALLEST;
  while (size < need) size *= 2;
  return Math.min(size, max);
}

/** `autark-ctx/gemma4-12b:32k` – Ollama's name rules: [a-z0-9._-] in the model part. */
export function contextModelName(model: string, size: number): string {
  const bare = model.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'model';
  return `${CONTEXT_MODELS}${bare}:${size % 1024 === 0 ? `${size / 1024}k` : size}`;
}

/** tools: the server's own word (capabilities) – absent when it does not say. */
interface Shown { max?: number; remote: boolean; tools?: boolean }

export class OllamaContext {
  private readonly shown = new Map<string, Promise<Shown>>();
  private readonly made = new Map<string, Promise<void>>();
  /** When a server could not name a model's window (asked again after UNTOLD_MS). */
  private readonly untold = new Map<string, number>();

  private readonly fetchFn: FetchFn;

  constructor(fetchFn: FetchFn) { this.fetchFn = fetchFn; }

  /** The model to name in a /v1 request of `chars` characters to the Ollama server at `base` (its /v1 URL). */
  async modelFor(base: string, headers: Record<string, string>, model: string, chars: number, signal: AbortSignal): Promise<string> {
    if (isContextModel(model)) return model;
    const root = base.replace(/\/v1\/?$/, '');
    const shown = await this.show(root, headers, model, signal);
    if (shown.remote || !shown.max) return model;
    const size = contextSize(chars, shown.max);
    if (size === undefined) {
      const modelContextRequired = Math.ceil(tokensOf(chars) + ANSWER_TOKENS);
      throw new HttpEngineError({ code: 'bad_request', details: { setup: true, modelContextRequired }, message: `This turn needs about ${modelContextRequired} tokens including room for the answer; ${model}'s maximum context is ${shown.max}. Choose a model with a larger context window.` });
    }
    const name = contextModelName(model, size);
    const key = `${root}\n${name}`;
    let making = this.made.get(key);
    if (!making) {
      making = this.create(root, headers, model, name, size, signal);
      this.made.set(key, making);
      making.catch(() => this.made.delete(key));
    }
    try { await making; } catch (error) {
      if (signal.aborted) throw error;
      throw new HttpEngineError({ code: 'unavailable', message: `Autark could not set ${model}'s context to ${size} tokens (about ${Math.ceil(tokensOf(chars) + ANSWER_TOKENS)} needed including the answer). Check that Ollama can create models, then try again.` });
    }
    return name;
  }

  /** Whether the model can call tools, by the server's own capabilities (3.1.223: gemma3 lists none); undefined = the server does not say. */
  async tools(base: string, headers: Record<string, string>, model: string, signal: AbortSignal): Promise<boolean | undefined> {
    return (await this.show(base.replace(/\/v1\/?$/, ''), headers, model, signal)).tools;
  }

  /** Forgets a made model (Ollama refused it – removed by hand: /v1 says 404, which reads as bad_request), so the next request makes it again. */
  forget(base: string, name: string): void {
    this.made.delete(`${base.replace(/\/v1\/?$/, '')}\n${name}`);
  }

  private show(root: string, headers: Record<string, string>, model: string, signal: AbortSignal): Promise<Shown> {
    const key = `${root}\n${model}`;
    const since = this.untold.get(key);
    if (since !== undefined && Date.now() - since > UNTOLD_MS) { this.shown.delete(key); this.untold.delete(key); }
    let shown = this.shown.get(key);
    if (!shown) {
      shown = this.post(root, '/api/show', headers, { model }, signal).then((body) => {
        const info = isRecord(body) && isRecord(body.model_info) ? body.model_info : {};
        const entry = Object.entries(info).find(([name]) => name.endsWith('.context_length'));
        const remote = isRecord(body) && (typeof body.remote_host === 'string' || typeof body.remote_model === 'string');
        const capabilities = isRecord(body) && Array.isArray(body.capabilities) ? body.capabilities : undefined;
        return { max: entry ? num(entry[1]) : undefined, remote, ...(capabilities ? { tools: capabilities.includes('tools') } : {}) };
      }, () => ({ remote: false }));
      this.shown.set(key, shown);
      // an Ollama that could not tell is asked again after a while (it may have been starting), not before every step
      void shown.then((value) => { if (!value.max && !value.remote) this.untold.set(key, Date.now()); });
    }
    return shown;
  }

  private async create(root: string, headers: Record<string, string>, from: string, name: string, size: number, signal: AbortSignal): Promise<void> {
    await this.post(root, '/api/create', headers, { model: name, from, parameters: { num_ctx: size }, stream: false }, signal);
  }

  private async post(root: string, path: string, headers: Record<string, string>, body: unknown, signal: AbortSignal): Promise<unknown> {
    const response = await this.fetchFn(`${root}${path}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
      body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(20_000)]),
    });
    if (!response.ok) { await response.body?.cancel().catch(() => {}); throw new Error(`${path}: HTTP ${response.status}`); }
    return response.json();
  }
}
