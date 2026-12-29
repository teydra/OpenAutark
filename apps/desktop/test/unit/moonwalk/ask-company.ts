// A small company for the tests of Moonwalk's model line: accounts with their model lists, a provider that streams a scripted
// answer, and a plan's program that plays one.
// Owns: these stand-ins. Never: a real model, account, key or network call.
import { after } from 'node:test';
import { account, setup, T0, type FakeEngine } from '../models/harness.ts';
import { RESOURCES, tempDir } from '../store/helpers.ts';
import type { EngineTurnInput, EngineTurnResult } from '../../../src/runtime/engines/types.ts';
import type { FetchFn } from '../../../src/runtime/engines/http/common.ts';
import type { MoonBill, MoonQuestion } from '../../../src/runtime/moonwalk/types.ts';
import type { Account, Effort, ProviderId } from '../../../src/shared/model/providers.ts';

const TEMP = tempDir('moon-ask-');
after(() => TEMP.cleanup());

const efforts: Effort[] = ['low', 'medium', 'high'];
const CLAUDE = [
  { model: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6', efforts, vision: true },
  { model: 'claude-haiku-5-5', name: 'Claude Haiku 5.5', efforts, vision: true },
];
const GPT = [
  { model: 'gpt-6.1-sol', name: 'GPT-6.1 Sol', efforts, vision: true },
  { model: 'gpt-6-luna', name: 'GPT-6 Luna', efforts, vision: false },
];

const GROK = [
  { model: 'grok-4.7', name: 'Grok 4.7', efforts, vision: true },
  { model: 'grok-4.7-mini', name: 'Grok 4.7 Mini', efforts, vision: true },
];

/** A plan with most of its week left. */
export const plan = (id: string, provider: ProviderId, patch: Partial<Account> = {}): Account =>
  account(id, provider, { limits: { readAt: T0, windows: [{ name: 'week', windowMinutes: 10080, usedPercent: 10 }] }, ...patch });

/** A company with these accounts. `paid: false`: paid use is off in its Settings. */
export async function company(accounts: Account[], options: { paid?: boolean } = {}) {
  const h = setup();
  h.engine('claude').lists.set('claude', CLAUDE);
  h.engine('anthropic').lists.set('anthropic', CLAUDE);
  h.engine('codex').lists.set('codex', GPT);
  h.engine('openai').lists.set('openai', GPT);
  h.engine('compatible').lists.set('xai', GROK);
  for (const one of accounts) h.accounts.upsert(one, false);
  Object.assign(h.accounts, { apiKey: async (id: string) => `key-of-${id}` });
  Object.assign(h.services, { paths: { temp: TEMP.dir, resources: RESOURCES }, notifications: { notify() {} } });
  if (options.paid === false) h.settings.update({ routing: { allowPaidFallback: false } });
  await h.catalog.refresh({ force: true });
  return h;
}

/** A question of the job's work with everything a test does not care about filled in. */
export const question = (patch: Partial<MoonQuestion> = {}): MoonQuestion =>
  ({ role: 'work', system: 'The rules.', messages: [{ role: 'user', content: 'The page.' }], timeoutMs: 5000, ...patch });

export const bills = (): MoonBill[] => [];
export const noPause = async () => {};

/** Resolves when `open()` is called: a test holds an answer back with it. */
export function gate() {
  let open!: () => void;
  const wait = new Promise<void>((done) => { open = done; });
  return { open, wait };
}

// --- a provider's stream ---------------------------------------------------------------------------------------------------

type Piece = Record<string, unknown> | (() => Promise<void>);
export const begins = (fresh = 10, read = 0, write = 0): Piece =>
  ({ type: 'message_start', message: { usage: { input_tokens: fresh, cache_read_input_tokens: read, cache_creation_input_tokens: write } } });
export const says = (text: string): Piece => ({ type: 'content_block_delta', delta: { type: 'text_delta', text } });
export const ends = (out = 5, reason = 'end_turn'): Piece => ({ type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: out } });

/** The pieces one after the other, each only once the one before was read; `lost`: then the connection breaks. */
export function streamed(pieces: Piece[], how: 'whole' | 'lost' = 'whole'): Response {
  const left = [...pieces];
  const encoder = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async pull(out) {
      let next = left.shift();
      while (typeof next === 'function') { await next(); next = left.shift(); }
      if (next) out.enqueue(encoder.encode(`event: ${String(next.type)}\ndata: ${JSON.stringify(next)}\n\n`));
      else if (how === 'lost') out.error(new Error('connection reset'));
      else out.close();
    },
  }, { highWaterMark: 0 });
  return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
}
export const answered = (text: string): Response => streamed([begins(), says(text), ends()]);
export const refused = (status: number, body = '', headers: Record<string, string> = {}): Response => new Response(body, { status, headers });

export interface Sent { url: string; key: string; body: Record<string, any>; signal: AbortSignal }

/** Plays one answer per request, in order; the last one again when more requests come. */
export function provider(...answers: Array<(sent: Sent) => Response | Promise<Response>>) {
  const sent: Sent[] = [];
  const fetch: FetchFn = async (url, init) => {
    const headers = init.headers as Record<string, string>;
    const one: Sent = { url, key: headers['x-api-key'], body: JSON.parse(String(init.body)), signal: init.signal as AbortSignal };
    sent.push(one);
    return answers[Math.min(sent.length, answers.length) - 1](one);
  };
  return { fetch, sent };
}

// --- a plan's program --------------------------------------------------------------------------------------------------------

/** What the program answers: the text in pieces as it is written, then its end. */
export function speaks(turn: EngineTurnInput, pieces: string[], patch: Partial<EngineTurnResult> = {}): EngineTurnResult {
  for (const delta of pieces) turn.onEvent({ type: 'text', delta });
  return { text: pieces.join(''), stop: 'done', usage: { inputTokens: 100, outputTokens: 5 }, ...patch };
}

/** The plan's program with kept conversations; `play` answers each turn. */
export function program(engine: FakeEngine, play: (turn: EngineTurnInput, at: number) => EngineTurnResult | Promise<EngineTurnResult>) {
  const turns: EngineTurnInput[] = [];
  const ended: string[] = [];
  const opened: string[] = [];
  Object.assign(engine.caps, { sessions: true });
  Object.assign(engine, {
    run: async (turn: EngineTurnInput) => { turns.push(turn); return play(turn, turns.length); },
    keeps: (ref: string) => !ended.includes(ref),
    unload: async (_account: Account, ref: string) => { ended.push(ref); },
    keepOpen: async () => { opened.push(`warm${opened.length + 1}`); return { ref: opened[opened.length - 1], generation: 1 }; },
  });
  /** The words turn `at` (from 1) was given. */
  const heard = (at: number) => turns[at - 1].input.map((item) => (item.type === 'text' ? item.text : '')).join('');
  return { turns, ended, opened, heard };
}

/** A program that never answers, whatever is asked or stopped. */
export const silent = () => new Promise<never>(() => {});
