// What goes over the lines between a person's own devices beside the list (My ID, 25.12.2026): messages of further kinds, asks with
// their answers, and the round that asks every device for news (`refresh`).
// - A further message goes as {t: kind, v:1, b}, an ask as {t: kind, v:1, id, b}, its answer as {t:'answer', v:1, id, b} or, when
//   there is none, {t:'answer', v:1, id, no}. line.ts asks before each of them leaves, and when one is dealt with, whether the other
//   device is in.
// - An ask and its answer belong to one line. When that line ends, the ask ends without an answer, and an answer that comes later
//   goes nowhere: another line is another beginning.
// - A handler runs beside the turn of the line. Whatever it does or throws, the line stays. AT_WORK asks of one device may run here.
// - This side sends no more than the other one takes (patience.ts, MAX_WAITING in line.ts), or it would lose the line by it.
// - A refresh counts a device as heard only by what it said of the list after the ask. On a line that stood already that is the pong to
//   this very ask, together with its list when the two differ; on a line opened since, its list. A device that never answered a ping
//   may have an older app: a list from it that is taken or the digest of what is held here counts too, but only at the end of the
//   time, because its pong could still be on the way. A message of a further kind or an answer says nothing of the list.
// Owns: these messages, and who was heard. Never: the lines and who dials (links.ts), who is in, what a kind means (its handler).

import { randomBytes } from 'node:crypto';
import { WorkforceError } from '../../shared/errors.ts';
import type { Clock } from '../contracts.ts';
import type { Timers } from '../devices/mesh.ts';
import { MAX_ID, type Further, type Line } from './line.ts';
import { Account, BACK_MS, HEAVY } from './patience.ts';

/** Why an ask has no answer. 'away': nothing was sent. 'busy': too many run already, here or there. 'unknown': that device has nobody
 *  for this kind. 'failed': its handler threw. 'silent': the time was over or the line ended; the device may have got the ask. */
export type NoAnswer = 'away' | 'busy' | 'unknown' | 'failed' | 'silent';
export type Answered = { body: unknown; no?: undefined } | { no: NoAnswer; body?: undefined };
/** `from`: the person key of the device. `ask`: it waits for what the handler gives back. */
export interface Told { from: string; body: unknown; ask: boolean }
export type Handler = (told: Told) => unknown;
/** Person keys of own devices. */
export interface News { heard: string[]; silent: string[] }

/** Asks of one device that run here at the same time, and asks to one device that wait for their answer. */
export const AT_WORK = 3;
/** The longest body, as JSON: with what stands around it a message stays below the size from which it costs more than one. */
export const LARGEST = HEAVY - 512;
/** So long the answer of a refresh holds. */
export const HELD_MS = 60_000;
/** Of what the other device takes at once (CALM), so much is for this file; the rest is for the list. The last ones of it are kept
 *  for answers. */
const SHARE = 28;
const FOR_ANSWERS = 8;
/** So many messages without an answer at the same moment, then one each time this has passed: the other device takes one thing
 *  after the other. Asks keep their own pace, because only AT_WORK of them wait. */
const AT_ONCE = 2;
const PAUSE_MS = 250;
/** What line.ts and this file say themselves. */
const OWN_KINDS: ReadonlySet<unknown> = new Set(['list', 'have', 'notice', 'heard', 'ping', 'pong', 'answer']);
const KIND = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/i;

/** Throws for a word that cannot be a further kind. */
export function checked(kind: string): string {
  if (typeof kind !== 'string' || kind.length > 40 || !KIND.test(kind)) throw new WorkforceError('bad_request', 'This is no kind of message.');
  if (OWN_KINDS.has(kind.toLowerCase())) throw new WorkforceError('bad_request', `"${kind}" belongs to the line itself.`);
  return kind;
}

/** Who deals with which kind. It outlives the lines: they come and go with the process that speaks. */
export class Kinds {
  readonly #handlers = new Map<string, Handler>();

  /** One handler for each kind; what this gives takes it away again. */
  on(kind: string, handler: Handler): () => void {
    if (this.#handlers.has(checked(kind))) throw new WorkforceError('conflict', `"${kind}" has its handler already.`);
    this.#handlers.set(kind, handler);
    return () => { if (this.#handlers.get(kind) === handler) this.#handlers.delete(kind); };
  }
  of(kind: unknown): Handler | undefined { return typeof kind === 'string' ? this.#handlers.get(kind) : undefined; }
}

export interface TalkDeps {
  kinds: Kinds;
  clock: Clock;
  timers: Timers;
  /** The line to that device, when one stands. */
  line(key: string): Line | undefined;
  /** The other devices that are in, read anew. */
  others(): string[];
  /** Tries these now, whatever rest they have. */
  dial(keys: string[]): void;
}

/** One device in a refresh. `line`: opened since the ask. `listed`: the last list of it since then is taken. `said`: a
 *  message since then left nothing open between the two lists. `older`: an ask that still waited when this one went out; what answers
 *  this one answers it too. */
interface Asked { at: number; until: number; n: string; line?: Line; listed?: boolean; said?: true; heard?: true; older?: Asked }
interface Running { line: Line; done(answer: Answered): void }

const newId = (): string => randomBytes(16).toString('base64url');

export class Talk implements Further {
  readonly #deps: TalkDeps;
  readonly #running = new Map<string, Running>();
  /** The asks of each device that run here, by their ids. */
  readonly #work = new Map<string, Set<string>>();
  readonly #sent = new Map<string, { share: Account; pace: Account }>();
  readonly #asked = new Map<string, Asked>();
  /** Devices that answered a ping once: they do it always. */
  readonly #answers = new Set<string>();
  /** Refreshes that wait: each looks whether it has what it needs. */
  readonly #waiting = new Set<() => void>();
  #stopped = false;

  constructor(deps: TalkDeps) { this.#deps = deps; }

  // ---------------------------------------------------------------- messages and asks

  /** True: it went out. That is no word that it arrived; whoever needs one asks. False: no line, not in, or too much at once. */
  send(key: string, kind: string, body: unknown): boolean {
    const message = { t: checked(kind), v: 1, b: fits(body) };
    const line = this.#deps.line(key);
    return line !== undefined && this.#room(key, 'send') && said(line, message);
  }

  ask(key: string, kind: string, body: unknown, ms: number): Promise<Answered> {
    const id = newId();
    const message = { t: checked(kind), v: 1, id, b: fits(body) };
    const line = this.#deps.line(key);
    if (this.#stopped || !line) return Promise.resolve({ no: 'away' });
    if ([...this.#running.values()].filter((one) => one.line.peer === key).length >= AT_WORK || !this.#room(key, 'ask')) return Promise.resolve({ no: 'busy' });
    return new Promise((resolve) => {
      const { timers } = this.#deps;
      const timer = timers.set(() => done({ no: 'silent' }), ms);
      const done = (answer: Answered): void => {
        if (!this.#running.delete(id)) return;
        timers.clear(timer);
        resolve(answer);
      };
      this.#running.set(id, { line, done });
      if (!said(line, message)) done({ no: 'away' });
    });
  }

  /** From the line, for a device that is in (line.ts, `#hear`). */
  take(line: Line, message: Record<string, unknown>): void {
    const { t: kind, id, b: body } = message;
    if (kind === 'pong') { this.#pong(line, message.n, message.h); return; }
    if (kind === 'answer') {
      const running = typeof id === 'string' ? this.#running.get(id) : undefined;
      if (running?.line === line) running.done(message.no === undefined ? { body } : { no: message.no === 'busy' || message.no === 'unknown' ? message.no : 'failed' });
      return;
    }
    const handler = this.#deps.kinds.of(kind);
    if (id === undefined) { if (handler) void run(handler, { from: line.peer, body, ask: false }, () => this.#deps.line(line.peer) === line); return; }
    if (typeof id === 'string' && id.length <= MAX_ID) this.#answer(line, id, handler, body);
  }

  /** One ask. Its answer is paid for before the work begins: work whose answer could not go would be for nothing. */
  #answer(line: Line, id: string, handler: Handler | undefined, body: unknown): void {
    const key = line.peer;
    const work = this.#work.get(key) ?? new Set<string>();
    if (work.has(id) || !this.#room(key, 'answer')) return;
    const say = (what: object): boolean => said(line, { t: 'answer', v: 1, id, ...what });
    if (!handler) { say({ no: 'unknown' }); return; }
    if (work.size >= AT_WORK) { say({ no: 'busy' }); return; }
    this.#work.set(key, work.add(id));
    void run(handler, { from: key, body, ask: true }, () => this.#deps.line(key) === line).then((given) => {
      work.delete(id);
      if (!work.size) this.#work.delete(key);
      try { say('no' in given ? given : { b: fits(given.body) }); } catch { say({ no: 'failed' }); } // too large
    });
  }

  /** Whether one more message may go to that device now, and pays for it. */
  #room(key: string, what: 'send' | 'ask' | 'answer'): boolean {
    const now = () => this.#deps.clock.now();
    const sent = this.#sent.get(key) ?? { share: new Account(now, SHARE, BACK_MS), pace: new Account(now, AT_ONCE, PAUSE_MS) };
    this.#sent.set(key, sent);
    if (sent.share.left(what === 'answer' ? 1 : FOR_ANSWERS + 1) > 0 || (what === 'send' && sent.pace.left() > 0)) return false;
    sent.share.spend(1);
    if (what === 'send') sent.pace.spend(1);
    return true;
  }

  // ---------------------------------------------------------------- news from all of them

  /**
   * Asks every other device for what it knows, but not `but`, the one on whose account it is asked, and gives who said something and
   * who did not, after `ms` at the latest. A device that was asked less than HELD_MS ago is not asked again, except with `anew`: then
   * each is asked now, and only what it says after that counts.
   */
  async refresh(ms: number, but?: string, anew = false): Promise<News> {
    const { clock, timers, line, dial } = this.#deps;
    const others = () => this.#deps.others().filter((key) => key !== but);
    const now = clock.now();
    const all = this.#stopped ? [] : others();
    const missing: string[] = [];
    for (const key of all) {
      const before = this.#asked.get(key);
      if (before && !anew && Math.abs(now - before.at) < HELD_MS) continue;
      const asked: Asked = { at: now, until: now + ms, n: newId(), ...(before && !before.heard && now < before.until ? { older: before } : {}) };
      this.#asked.set(key, asked);
      const there = line(key);
      try { if (!there?.ping(asked.n)) missing.push(key); } catch { /* the record cannot be read now: that device stays silent */ }
    }
    if (missing.length) dial(missing);
    const rounds = all.map((key) => [key, this.#asked.get(key)!] as const);
    const open = () => rounds.filter(([, asked]) => !asked.heard);
    if (open().length) await new Promise<void>((resolve) => {
      const end = () => { timers.clear(timer); this.#waiting.delete(look); resolve(); };
      const look = () => { if (this.#stopped || !open().length) end(); };
      const timer = timers.set(end, Math.max(0, Math.min(ms, Math.max(...open().map(([, { until }]) => until - clock.now())))));
      this.#waiting.add(look);
    });
    const there = new Set(this.#stopped ? all : others()); // one that went out meanwhile is neither
    const news: News = { heard: [], silent: [] };
    for (const [key, asked] of rounds) if (there.has(key)) news[asked.heard || (asked.said && !this.#answers.has(key)) ? 'heard' : 'silent'].push(key);
    return news;
  }

  /** A line that was just opened. */
  opened(line: Line): void {
    const asked = this.#asked.get(line.peer);
    if (asked) asked.line = line;
  }

  came(line: Line): (() => void) | undefined {
    const asked = this.#asked.get(line.peer);
    return asked && !asked.heard ? () => {
      asked.said = true;
      if (asked.line === line) this.#heard(asked);
    } : undefined;
  }

  listed(line: Line, fine: boolean): void {
    const asked = this.#asked.get(line.peer);
    if (asked) asked.listed = fine;
  }

  #pong(line: Line, n: unknown, h: unknown): void {
    this.#answers.add(line.peer);
    const asked = this.#asked.get(line.peer);
    if (asked && n === asked.n && (asked.listed || line.same(h))) this.#heard(asked);
  }

  #heard(asked: Asked): void {
    for (let one: Asked | undefined = asked; one; one = one.older) one.heard = true;
    delete asked.older;
    for (const look of [...this.#waiting]) look();
  }

  // ---------------------------------------------------------------- the end

  /** That line is gone, and with it what was asked over it. */
  ended(line: Line): void {
    for (const running of [...this.#running.values()]) if (running.line === line) running.done({ no: 'silent' });
  }

  stop(): void {
    this.#stopped = true;
    for (const { done } of [...this.#running.values()]) done({ no: 'silent' });
    for (const look of [...this.#waiting]) look();
  }
}

/** The body itself, when it fits into one message. */
export function fits(body: unknown): unknown {
  const bytes = Buffer.byteLength(JSON.stringify(body) ?? '');
  if (bytes > LARGEST) throw new WorkforceError('bad_request', `Too large for one message: ${bytes} bytes, at most ${LARGEST}.`);
  return body;
}

/** A record that cannot be read now says nothing about who is in: nothing goes. */
function said(line: Line, message: object): boolean {
  try { return line.say(message); } catch { return false; }
}

/** Runs a handler after the turn of the line. */
async function run(handler: Handler, told: Told, current: () => boolean): Promise<{ body: unknown } | { no: 'failed' }> {
  await undefined;
  try {
    if (!current()) return { no: 'failed' }; // a replacement line has a different challenge
    return { body: await handler(told) };
  } catch { return { no: 'failed' }; }
}
