// The live line at Deepgram (18.1.15): the words of a sentence while it is spoken, with the person's own Deepgram key. It goes before the
// ChatGPT plan's line (live-hearing.ts) as soon as such a key is stored. Measured 29.12.2026 with computer voices: a word is here 0.18-0.21 s
// after it was said; 1.4 % wrong words in German, 0 % in English, 11.4 % where both mix in one sentence; about $0.47 an hour of sound.
// Flux tells each turn anew as it grows, with the moment every word ended. The page thinks in pieces instead: a piece ends where it said
// "end". So a word belongs to the piece whose sound it ended in, and a piece is told again whenever its words changed (it may shrink).
// The person's own phone opens the same line itself (phonePass, RPC voice.liveLogin): with a pass this PC fetches, or with the key where
// Deepgram gives that key no passes (Stanislaus, 31.12.2026: the phone gets its own access).
// Owns: the address, the key's way there, the phone's pass, which words belong to which piece. Never: stores or logs sound, words, key or pass.

import WebSocket from 'ws';
import type { RuntimeServices } from '../contracts.ts';
import type { Account } from '../../shared/model/providers.ts';
import { USE_AUTO, useValue } from '../../shared/model/models-uses.ts';
import { WorkforceError } from '../../shared/errors.ts';
import { assertChargeAllowed, withinPlan } from '../accounts/paid-lock.ts';
import { endpointFor } from '../engines/http/common.ts';

const MODEL = 'flux-general-multi';
/** The languages of MODEL (Deepgram's documentation, 30.12.2026); it refuses a hint for any other. */
const SPEAKS: ReadonlySet<string> = new Set(['en', 'es', 'fr', 'de', 'hi', 'ru', 'pt', 'ja', 'it', 'nl']);
const PER_MS = 24; // samples: the page's sound is 24 kHz, 16 bit, one channel
const AWAKE_MS = 20_000; // Flux ends a line that gets no sound for 60 s
const HUSH_MS = 40;
const KEEP_MS = 60_000; // a turn this long over changes no piece any more
const REST_MS = 60_000; // after a failure the plan's line gets its turn for this long
const REFUSED_MS = 10 * 60_000; // the same after a refused key or an empty balance
const PASS_S = 600; // a pass opens lines for this long; an open line lives on without it
const PASS_MS = 2500; // the phone waits about this long before it takes the plan's line

let restsUntil = 0;
let passRestsUntil = 0; // apart from this PC's own line: a key may hear and yet give no passes

/** The Deepgram account the live line runs on; undefined: none that may be used now, another ear was chosen, or it does not speak `language`. */
export function deepgramEar(s: Pick<RuntimeServices, 'accounts' | 'settings'>, language: string | undefined, now = Date.now()): Account | undefined {
  if (now < restsUntil || (language && !SPEAKS.has(language))) return undefined;
  const choice = useValue(s.settings.get().routing, 'stt');
  const owner = choice.slice(0, Math.max(0, choice.indexOf(':')));
  const ours = s.accounts.list().filter((account) => account.provider === 'deepgram' && account.enabled && (account.state === 'ok' || account.state === 'unknown')
    && (choice === USE_AUTO || owner === 'deepgram' || owner === account.id));
  return withinPlan(s.settings, ours, now)[0];
}

interface Word { text: string; end: number }

/** Which words belong to which piece: `sent` and every piece's end on the clock of the sound sent, `turns` as Flux told them last. */
export class DeepgramPieces {
  readonly words: string[] = [];
  readonly fresh = new Set<number>();
  private sent = 0;
  private readonly ends: number[] = [];
  private readonly turns = new Map<number, Word[]>();

  sound(samples: number): void { this.sent += samples / PER_MS; }
  end(): void { this.ends.push(this.sent); }

  private piece(word: Word): number {
    const at = this.ends.findIndex((end) => word.end <= end);
    return at < 0 ? this.ends.length : at;
  }

  /** One message of Flux; false when the line cannot be trusted any more. */
  heard(message: Record<string, unknown>): boolean {
    if (/error/i.test(String(message.type))) return false;
    if (message.type !== 'TurnInfo' || typeof message.turn_index !== 'number' || !Array.isArray(message.words)) return true;
    const until = Number(message.audio_window_end) || this.sent / 1000;
    const words = (message.words as Array<{ word?: unknown; end?: unknown }>).filter((one) => typeof one?.word === 'string')
      .map((one) => ({ text: one.word as string, end: (typeof one.end === 'number' ? one.end : until) * 1000 }));
    const touched = new Set([...this.turns.get(message.turn_index) ?? [], ...words].map((word) => this.piece(word)));
    this.turns.set(message.turn_index, words);
    for (const n of touched) {
      const text = [...this.turns.entries()].sort(([a], [b]) => a - b).flatMap(([, turn]) => turn).filter((word) => this.piece(word) === n).map((word) => word.text).join(' ');
      if (text !== (this.words[n] ?? '')) { this.words[n] = text; this.fresh.add(n); }
    }
    const done = Math.min(this.sent - KEEP_MS, this.ends.at(-1) ?? 0); // a piece still open is told again whole, however long it gets
    for (const [turn, held] of this.turns) if (turn !== message.turn_index && (held.at(-1)?.end ?? 0) < done) this.turns.delete(turn);
    return true;
  }
}

/** Flux's address for this account, with what the person speaks as a hint (English may be mixed in); no hint: it finds out by itself. */
export function fluxUrl(account: Pick<Account, 'provider' | 'baseUrl'>, language: string | undefined): string {
  const url = new URL(`${endpointFor(account).replace(/^http/, 'ws').replace(/\/v1$/, '')}/v2/listen`);
  for (const [name, value] of Object.entries({ model: MODEL, encoding: 'linear16', sample_rate: String(PER_MS * 1000), mip_opt_out: 'true' })) url.searchParams.set(name, value);
  if (language) for (const one of new Set([language, 'en'])) url.searchParams.append('language_hint', one);
  return url.href;
}

/** What live-hearing.ts holds of an open line. */
export interface DeepgramLine extends Pick<DeepgramPieces, 'words' | 'fresh'> { send(sound: string | undefined, end: boolean): void; stop(): void }

/** Opens the line; `up` once it hears, `lost` when it ended or never came up. */
export function openDeepgram(s: RuntimeServices, account: Account, language: string | undefined, openMs: number, on: { up(): void; lost(): void }): DeepgramLine {
  const pieces = new DeepgramPieces();
  let socket: WebSocket | undefined, over = false, last = Date.now();
  const lost = (rest: number, why: string): void => {
    if (over) return;
    over = true;
    restsUntil = Date.now() + rest;
    s.log.info('live hearing at Deepgram ended', { why });
    socket?.terminate();
    on.lost();
  };
  const push = (sound: Buffer): void => { socket!.send(sound); pieces.sound(sound.length / 2); last = Date.now(); };
  assertChargeAllowed(s.settings, account, 'dictation', { now: Date.now() });
  const url = fluxUrl(account, language);
  void Promise.resolve(s.accounts.apiKey(account.id)).then((key) => {
    if (over) return;
    if (!key) { lost(REFUSED_MS, 'no key'); return; }
    socket = new WebSocket(url, { handshakeTimeout: openMs, followRedirects: false, maxPayload: 1024 * 1024, headers: { Authorization: `Token ${key}` } });
    socket.on('message', (data) => {
      let message: Record<string, unknown>;
      try { message = JSON.parse(String(data)) as Record<string, unknown>; } catch { return; }
      if (over) return;
      if (message.type === 'Connected') on.up();
      else if (!pieces.heard(message)) lost(REST_MS, 'an error message');
    });
    socket.on('error', (error) => {
      const code = /\b40[0-9]\b/.exec(error.message)?.[0];
      lost(code && code !== '408' ? REFUSED_MS : REST_MS, code ?? 'the connection');
    });
    socket.on('close', () => lost(REST_MS, 'closed'));
  }).catch(() => lost(REFUSED_MS, 'no key'));
  return {
    words: pieces.words, fresh: pieces.fresh,
    send(sound, end) {
      if (socket?.readyState !== WebSocket.OPEN) return;
      if (sound) push(Buffer.from(sound, 'base64'));
      else if (Date.now() - last > AWAKE_MS) push(Buffer.alloc(HUSH_MS * PER_MS * 2));
      if (end) pieces.end();
    },
    stop() { over = true; try { socket?.terminate(); } catch { /* closed already */ } },
  };
}

/** The line did not get ready in time: the plan's line gets its turn. 0: no rest is left. */
export function restDeepgram(ms = REST_MS): void { restsUntil = ms ? Date.now() + ms : 0; if (!ms) passRestsUntil = 0; }

/** What the person's own phone opens the line with: the address, a pass of ten minutes (Deepgram's temporary token) and when it ends (ms).
 *  Deepgram gives passes only to a key with the role Member or higher (403). With any other key the phone gets the key itself, for as long:
 *  `scheme` says how Deepgram wants it. The caller has proven that phone (handlers/voice-plan.ts). */
export async function phonePass(s: RuntimeServices, language: string | undefined, now = Date.now()): Promise<{ url: string; token: string; scheme: 'Bearer' | 'Token'; expiresAt: number }> {
  const none = (why: string, rest = 0): WorkforceError => {
    if (rest) passRestsUntil = now + rest;
    s.log.info('no Deepgram pass for the phone', { why });
    return new WorkforceError('unavailable', 'Live hearing at Deepgram is not available for the phone now.');
  };
  const account = now < passRestsUntil ? undefined : deepgramEar(s, language, now);
  if (!account) throw none('no key that may be used now');
  assertChargeAllowed(s.settings, account, 'dictation', { now });
  let key: string | undefined;
  try { key = await s.accounts.apiKey(account.id); } catch { key = undefined; }
  if (!key) throw none('no key', REFUSED_MS);
  let status = 0, given: { access_token?: unknown; expires_in?: unknown } = {};
  try {
    const answer = await fetch(`${endpointFor(account)}/auth/grant`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(PASS_MS),
      headers: { Authorization: `Token ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ ttl_seconds: PASS_S }),
    });
    status = answer.status;
    if (answer.ok) given = await answer.json() as typeof given;
  } catch { throw none('not reached', REST_MS); }
  if (status === 403) return { url: fluxUrl(account, language), token: key, scheme: 'Token', expiresAt: now + PASS_S * 1000 };
  if (typeof given.access_token !== 'string' || !given.access_token) throw none(String(status), [400, 401, 402].includes(status) ? REFUSED_MS : REST_MS);
  return { url: fluxUrl(account, language), token: given.access_token, scheme: 'Bearer', expiresAt: now + (Number(given.expires_in) || 30) * 1000 };
}
