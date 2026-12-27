// One listener for a person's *existing* final words. Never starts audio, a
// transcription, a voice session or a timer to look for work. One consent is
// good for one connection, call and speaking leg, not the next join.
// Owns: consent lifetime, the single source and handover. Never: whom to invite.

import { realTimers } from '../../flow/timers.ts';
import type { RoomSpeech } from './speech-line.ts';
import type { SpeechOptIn } from '../../../shared/model/room-speech.ts';

interface Speaker {
  runtime: object;
  connection: AbortSignal;
  holder: string;
  personId: string;
  now(): number;
  /** The current listening voice itself, ordinary dictation, or no permission. */
  source(): object | 'dictation' | undefined;
  fresh(fileId: string, since: number): boolean;
  watch(check: () => void, stop: () => void): Array<() => void>;
  emit(line: RoomSpeech): void;
}

const connections = new WeakMap<AbortSignal, Consent>();
const rooms = new WeakMap<object, Map<string, Consent>>();
const leg = (callId: string, holder: string) => callId + '/' + holder;
const WINDOW = 10_000;

class Consent {
  private off: Array<() => void> = [];
  private readonly controller = new AbortController();
  private source?: object | 'dictation';
  private epoch = 0;
  private armed = false;
  private micAt = -Infinity;
  private expiry?: unknown;
  private since = 0;
  private uploaded = new Set<string>();
  private takes = new Map<string, { text?: string; at: number }>();
  private recent: Array<{ key: string; epoch: number; at: number }> = [];

  readonly who: Speaker;
  readonly opt: SpeechOptIn;

  constructor(who: Speaker, opt: SpeechOptIn) {
    this.who = who;
    this.opt = opt;
  }

  open(): boolean {
    const { runtime, connection, holder } = this.who;
    const here = rooms.get(runtime) ?? new Map<string, Consent>();
    const key = leg(this.opt.callId, holder);
    if (connections.has(connection) || here.has(key) || !this.check()) return false;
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
    realTimers.clear(this.expiry);
    this.controller.abort();
    for (const unsubscribe of this.off.splice(0)) unsubscribe();
  };

  check = (): boolean => {
    if (this.controller.signal.aborted) return false;
    try {
      const current = !this.who.connection.aborted && this.who.source();
      if (current) {
        if (current !== this.source) {
          this.epoch++;
          this.armed = false;
          this.micAt = -Infinity;
          this.source = current;
          this.since = this.who.now();
          this.uploaded.clear();
          this.takes.clear();
        }
        return true;
      }
    } catch { /* unreadable policy: stop */ }
    this.stop();
    return false;
  };

  // Live's first text delta is not a microphone onset. After opt-in or a
  // handover skip the entire uncertain turn, including any pieces split by
  // the voice. Then require new activity from the consenting mic itself.
  boundary(session: object): void {
    if (!this.check() || this.source !== session) return;
    this.armed = true;
    this.micAt = -Infinity;
  }

  mic(): void {
    if (this.check() && this.armed) this.micAt = this.who.now();
  }

  live(session: object) {
    if (!this.check() || this.source !== session || !this.armed || this.who.now() - this.micAt >= WINDOW) return;
    const epoch = this.epoch;
    let used = false;
    return (text: string) => {
      if (used) return;
      used = true;
      if (this.check() && this.epoch === epoch) this.send(text);
    };
  }

  uploadedHere(fileId: string): void {
    if (!this.check() || this.source !== 'dictation') return;
    if (this.uploaded.size >= 24) this.uploaded.delete(this.uploaded.values().next().value!);
    this.uploaded.add(fileId);
  }

  // The trusted result can arrive before the page rejects a room echo. Keep
  // only a few recent takes. No words from the acknowledgement itself.
  dictation(fileId: string) {
    if (!this.check() || this.source !== 'dictation' || this.takes.has(fileId)) return;
    if (!this.uploaded.delete(fileId) || !this.who.fresh(fileId, this.since)) return;
    if (this.takes.size >= 16) this.takes.delete(this.takes.keys().next().value!);
    const take: { text?: string; at: number } = { at: this.who.now() };
    this.takes.set(fileId, take);
    return (heard: { text: string; by?: string }) => {
      if (!this.check() || this.takes.get(fileId) !== take) return;
      if (heard.by === 'plan' || heard.by === 'local') {
        take.text = heard.text.slice(0, 2000);
        take.at = this.who.now();
        this.expire();
      }
    };
  }

  final(fileId: string): void {
    const take = this.takes.get(fileId);
    if (!take?.text) return;
    const text = take.text;
    delete take.text;
    if (this.who.now() - take.at < WINDOW) this.send(text);
  }

  // Forget even an unconfirmed echo or the last line before a long silence.
  private expire(): void {
    if (this.expiry !== undefined) return;
    this.expiry = realTimers.set(() => {
      this.expiry = undefined;
      const cutoff = this.who.now() - WINDOW;
      this.recent = this.recent.filter((old) => old.at > cutoff);
      let more = !!this.recent.length;
      for (const take of this.takes.values()) {
        if (take.at <= cutoff) delete take.text;
        if (take.text) more = true;
      }
      if (more) this.expire();
    }, WINDOW);
  }

  private send(words: string): void {
    const text = words.trim().slice(0, 2000);
    const key = text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
    const at = this.who.now();
    this.recent = this.recent.filter((old) => at - old.at < WINDOW).slice(-15);
    if (!key || this.recent.some((old) => old.epoch !== this.epoch && old.key === key)) return;
    this.recent.push({ key, epoch: this.epoch, at });
    this.expire();
    const { callId, conversationId } = this.opt;
    const { personId } = this.who;
    try { this.who.emit({ conversationId, callId, personId, text, signal: this.controller.signal }); }
    catch { /* a failed invitation cannot interrupt a call */ }
  }
}

export function allowSpeech(who: Speaker, opt: SpeechOptIn): boolean {
  const consent = new Consent(who, opt);
  try { return consent.open(); } catch { consent.stop(); return false; }
}

export function confirmSpeech(connection: AbortSignal, opt: SpeechOptIn): boolean {
  const consent = connections.get(connection);
  if (!consent || consent.opt.ticket !== opt.ticket || consent.opt.callId !== opt.callId
    || consent.opt.conversationId !== opt.conversationId) return false;
  if (opt.action === 'stop') { consent.stop(); return false; }
  if (!consent.check()) return false;
  if (opt.action === 'final' && opt.fileId) consent.final(opt.fileId);
  return true;
}

export function liveBoundary(runtime: object, callId: string, holder: string, session: object): void {
  rooms.get(runtime)?.get(leg(callId, holder))?.boundary(session);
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
