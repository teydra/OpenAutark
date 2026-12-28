// One source per speaking leg: Live, or the person's own microphone with
// ordinary dictation taking priority. One consent is good for one connection,
// call and speaking leg, not the next join.
// A sentence waits here until the page, still sharing, has heard of it
// and says so ('here'). A page that is gone or opted out says nothing: it is dropped.
// Owns: consent lifetime, the single source and handover. Never: whom to invite.

import { createHash } from 'node:crypto';
import { realTimers } from '../../flow/timers.ts';
import { ageOf, LEASE, momentOf, PageThere, type Moment } from './page-there.ts';
import type { RoomSpeech } from './speech-line.ts';
import type { SpeechOptIn, SpeechReply } from '../../../shared/model/room-speech.ts';

interface Speaker {
  runtime: object;
  connection: AbortSignal;
  holder: string;
  personId: string;
  now(): number;
  /** The current listening voice itself, dictation with or without room capture, or no permission. */
  source(): object | 'dictation' | 'room' | undefined;
  hear(bytes: Uint8Array, signal: AbortSignal): Promise<string>;
  fresh(fileId: string, since: number): boolean;
  watch(check: () => void, stop: () => void): Array<() => void>;
  emit(line: RoomSpeech): void;
}

const connections = new WeakMap<AbortSignal, Consent>();
const rooms = new WeakMap<object, Map<string, Consent>>();
const leg = (callId: string, holder: string) => callId + '/' + holder;
// Never reuse a permission, even if a page repeats its ticket after stopping.
let nextEpoch = 0;
const HEAR_LIMIT = 15_000;
const WINDOW = 10_000;
/** A turn's first words come this soon after the page heard somebody begin (ui/chat/call/mic-voice.ts). */
const MIC_FRESH = 5_000;
const MAX_HELD = 16;
const MAX_TURNS = 256;

class Consent {
  private off: Array<() => void> = [];
  private readonly controller = new AbortController();
  private source?: ReturnType<Speaker['source']>;
  private hearing?: AbortController;
  private readonly turns = new Set<string>();
  private readonly opened: Moment;
  private announced = 0;
  private epoch = 0;
  /** The page's microphone was quiet for a while since the tap: whatever was being said at the tap is over. */
  private quiet = false;
  private armed = false;
  /** Somebody spoke into this microphone, since the last turn or answer. */
  private micAt?: Moment;
  private readonly page: PageThere;
  private mark = 0;
  private held: Array<{ mark: number; text: string; at: Moment; own: () => boolean }> = [];
  private expiry?: unknown;
  private since = 0;
  private uploaded = new Set<string>();
  private takes = new Map<string, { text?: string; at: Moment; done?: boolean }>();
  private recent: Array<{ key: string; epoch: number; at: Moment }> = [];

  readonly who: Speaker;
  readonly opt: SpeechOptIn;

  constructor(who: Speaker, opt: SpeechOptIn) {
    this.who = who;
    this.opt = opt;
    this.page = new PageThere(who.now);
    this.opened = this.now();
  }

  private now(): Moment { return momentOf(this.who.now()); }
  private within(at: Moment | undefined, ms: number): boolean { return ageOf(at, this.who.now()) < ms; }

  open(): boolean {
    const { runtime, connection, holder } = this.who;
    // A phone's link outlives the page on it: the person's newer choice replaces what a lost page left behind.
    connections.get(connection)?.stop();
    const here = rooms.get(runtime) ?? new Map<string, Consent>();
    const key = leg(this.opt.callId, holder);
    if (here.has(key) || !this.check()) return false;
    rooms.set(runtime, here);
    here.set(key, this);
    connections.set(connection, this);
    connection.addEventListener('abort', this.stop, { once: true });
    this.off = this.who.watch(this.check, this.stop);
    return true;
  }

  stop = (): void => {
    if (this.controller.signal.aborted) return;
    const { runtime, connection, holder } = this.who;
    connection.removeEventListener('abort', this.stop);
    rooms.get(runtime)?.delete(leg(this.opt.callId, holder));
    connections.delete(connection);
    this.uploaded.clear();
    this.takes.clear();
    this.recent = [];
    this.held = [];
    realTimers.clear(this.expiry);
    this.controller.abort();
    this.hearing?.abort();
    this.turns.clear();
    this.page.gone();
    for (const unsubscribe of this.off.splice(0)) unsubscribe();
  };

  check = (): boolean => {
    if (this.controller.signal.aborted) return false;
    try {
      const current = !this.who.connection.aborted && this.who.source();
      if (current) {
        if (current !== this.source) {
          this.resetCapture();
          this.armed = false;
          this.micAt = undefined;
          this.source = current;
          this.since = this.who.now();
          this.uploaded.clear();
          this.takes.clear();
          this.held = [];
        }
        return true;
      }
    } catch { /* unreadable policy: stop */ }
    this.stop();
    return false;
  };

  // Live's first text delta is not a microphone onset, and a turn's end may
  // come late: one begun before the tap can still be open behind it. So first
  // the page's microphone is quiet, then one more turn passes unused (all its
  // pieces, however the voice splits it), then the mic itself must be active.
  boundary(session: object): void {
    if (!this.check() || this.source !== session) return;
    this.armed ||= this.quiet;
    this.micAt = undefined;
  }

  mic(): void {
    if (this.check() && this.armed) this.micAt = this.now();
  }

  /** What was heard before the agent spoke does not vouch for words after it: they may be the agent's, out of a loudspeaker. */
  answered(): void { this.micAt = undefined; }

  /** Words of a turn that begins now; `own`: whether they still count as this person's when they go out. */
  live(session: object) {
    if (!this.check() || this.source !== session || !this.armed || !this.within(this.micAt, MIC_FRESH)) return;
    const epoch = this.epoch;
    let used = false;
    return (text: string, own: () => boolean) => {
      if (used) return;
      used = true;
      if (!this.check() || this.epoch !== epoch) return;
      this.hold(text, own);
    };
  }

  private hold(text: string, own: () => boolean): void {
    this.held = [...this.held, { mark: ++this.mark, text: text.slice(0, 2000), at: this.now(), own }].slice(-MAX_HELD);
    this.expire();
  }

  private resetCapture(): void {
    this.epoch = ++nextEpoch;
    this.hearing?.abort();
    this.turns.clear();
  }

  private present(): boolean { return this.page.still() || this.within(this.opened, LEASE); }

  private capturing(): boolean {
    if (this.source !== 'room' || !this.present()) return false;
    for (const take of this.takes.values()) if (!take.done && this.within(take.at, WINDOW)) return false;
    return true;
  }

  async turn(epoch: number, bytes: Uint8Array): Promise<SpeechReply> {
    if (this.hearing || this.turns.size >= MAX_TURNS || epoch !== this.epoch || !this.capturing()) return { active: true };
    const id = createHash('sha256').update(bytes).digest('hex');
    if (this.turns.has(id) || this.uploaded.has(id) || this.takes.has(id)) return { active: true };
    this.turns.add(id);
    const started = this.now();
    const hearing = this.hearing = new AbortController();
    const { signal } = hearing;
    const stopped = new Promise<void>(resolve => signal.addEventListener('abort', () => resolve(), { once: true }));
    const timeout = realTimers.set(() => hearing.abort(), HEAR_LIMIT);
    try {
      const words = await Promise.race([this.who.hear(bytes, signal), stopped]);
      if (words && this.check() && !signal.aborted && this.within(started, HEAR_LIMIT)
        && this.capturing() && epoch === this.epoch) {
        this.hold(words, () => epoch === this.epoch && this.page.still());
      }
    } catch { /* No fallback to a paid service; no audio or reason leaves this path. */ }
    finally {
      realTimers.clear(timeout);
      this.hearing = undefined;
    }
    return { active: this.check() };
  }

  /** A new stamp: only the page's echo of it says that it was there after this reply. */
  reply(mark?: number): SpeechReply {
    const stamp = this.page.stamp();
    return { active: true, stamp, ...(mark ? { mark } : {}), ...(this.capturing() ? { turnEpoch: this.epoch } : {}) };
  }

  /** The page shares, had read the reply `stamp`, and knows of the sentences up to `mark`. Returns the newest one that waits for its word. */
  here({ mark = 0, quiet = false, stamp }: SpeechOptIn): number | undefined {
    this.quiet ||= quiet;
    if (this.source === 'room' && !this.present()) this.resetCapture();
    if (stamp) this.page.heard(stamp);
    if (mark > this.announced) mark = 0;
    const known = this.held.filter((one) => one.mark <= mark);
    this.held = this.held.filter((one) => one.mark > mark);
    for (const one of known) if (this.within(one.at, WINDOW) && one.own()) this.send(one.text);
    // Bound the replay set without ever reopening a used turn in its epoch.
    if (!this.hearing && !this.held.length && this.turns.size >= MAX_TURNS) this.resetCapture();
    this.announced = this.held.at(-1)?.mark ?? 0;
    return this.announced || undefined;
  }

  uploadedHere(fileId: string): void {
    if (!this.check() || typeof this.source !== 'string') return;
    if (this.source === 'room') this.resetCapture();
    if (this.uploaded.size >= 24) this.uploaded.delete(this.uploaded.values().next().value!);
    this.uploaded.add(fileId);
  }

  // The trusted result can arrive before the page rejects a room echo. Keep
  // only a few recent takes. No words from the acknowledgement itself.
  dictation(fileId: string) {
    if (!this.check() || typeof this.source !== 'string' || this.takes.has(fileId)) return;
    if (!this.uploaded.delete(fileId) || !this.who.fresh(fileId, this.since)) return;
    if (this.takes.size >= 16) this.takes.delete(this.takes.keys().next().value!);
    const take: { text?: string; at: Moment } = { at: this.now() };
    this.takes.set(fileId, take);
    return (heard: { text: string; by?: string }) => {
      if (!this.check() || this.takes.get(fileId) !== take) return;
      if (heard.by === 'plan' || heard.by === 'local') {
        take.text = heard.text.slice(0, 2000);
        take.at = this.now();
        this.expire();
      }
    };
  }

  final(fileId: string): void {
    const take = this.takes.get(fileId);
    if (!take?.text) return;
    const text = take.text;
    delete take.text;
    take.done = true;
    if (this.within(take.at, WINDOW)) this.send(text);
  }

  // Forget even an unconfirmed echo or the last line before a long silence.
  private expire(): void {
    if (this.expiry !== undefined) return;
    this.expiry = realTimers.set(() => {
      this.expiry = undefined;
      this.recent = this.recent.filter((old) => this.within(old.at, WINDOW));
      this.held = this.held.filter((one) => this.within(one.at, WINDOW));
      let more = this.recent.length + this.held.length > 0;
      for (const take of this.takes.values()) {
        if (!this.within(take.at, WINDOW)) delete take.text;
        if (take.text) more = true;
      }
      if (more) this.expire();
    }, WINDOW);
  }

  /** Words that went on wait for the next look at the room (offers.ts); a page that fell silent meanwhile takes them back. */
  private still = (): boolean => this.check() && this.page.still();
  private again = async (): Promise<boolean> => this.check() && this.page.again();

  private send(words: string): void {
    const text = words.trim().slice(0, 2000);
    const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    this.recent = this.recent.filter((old) => this.within(old.at, WINDOW)).slice(-15);
    if (!key || this.recent.some((old) => old.epoch !== this.epoch && old.key === key)) return;
    this.recent.push({ key, epoch: this.epoch, at: this.now() });
    this.expire();
    const { callId, conversationId } = this.opt;
    const { personId } = this.who;
    try { this.who.emit({ conversationId, callId, personId, text, signal: this.controller.signal, still: this.still, again: this.again }); }
    catch { /* a failed invitation cannot interrupt a call */ }
  }
}

export function allowSpeech(who: Speaker, opt: SpeechOptIn): SpeechReply {
  const consent = new Consent(who, opt);
  try { return consent.open() ? consent.reply() : { active: false }; }
  catch { consent.stop(); return { active: false }; }
}

export function confirmSpeech(connection: AbortSignal, opt: SpeechOptIn, bytes?: Uint8Array): SpeechReply | Promise<SpeechReply> {
  const consent = connections.get(connection);
  if (!consent || consent.opt.ticket !== opt.ticket || consent.opt.callId !== opt.callId
    || consent.opt.conversationId !== opt.conversationId) return { active: false };
  if (opt.action === 'stop') { consent.stop(); return { active: false }; }
  if (!consent.check()) return { active: false };
  if (opt.action === 'turn' && opt.epoch && bytes) return consent.turn(opt.epoch, bytes);
  if (opt.action === 'final' && opt.fileId) consent.final(opt.fileId);
  if (opt.action !== 'here') return { active: true };
  return consent.reply(consent.here(opt));
}

export function liveBoundary(runtime: object, callId: string, holder: string, session: object): void {
  rooms.get(runtime)?.get(leg(callId, holder))?.boundary(session);
}

export function liveAnswered(runtime: object, callId: string, holder: string): void {
  rooms.get(runtime)?.get(leg(callId, holder))?.answered();
}

export function roomMic(connection: AbortSignal, callId: string): void {
  const consent = connections.get(connection);
  if (consent?.opt.callId === callId) consent.mic();
}

export function beginLive(runtime: object, callId: string, holder: string, session: object) {
  return rooms.get(runtime)?.get(leg(callId, holder))?.live(session);
}

/** Only the connection that just uploaded this chat's own take can use it. */
export function roomTake(connection: AbortSignal, conversationId: string, chatRef: string, fileId: string): void {
  const consent = connections.get(connection);
  if (consent && consent.opt.conversationId === conversationId && consent.opt.chatRef === chatRef) consent.uploadedHere(fileId);
}

export function beginDictation(connection: AbortSignal, ticket: string, fileId: string) {
  const consent = connections.get(connection);
  if (consent?.opt.ticket === ticket) {
    try { return consent.dictation(fileId); } catch { consent.stop(); }
  }
}
