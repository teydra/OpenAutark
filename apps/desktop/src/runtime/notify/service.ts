// NotificationService: the single path for "the human should know".
// Every notification goes on the bus ('notify' with a `toast` flag: whether the in-window toast
// should show, and a `push` flag: whether the filters below let it interrupt – the phone apps hear the bus
// and show no notice on false). OS pushes (host.notify) and extra channels (web push, registered later via addChannel): to-dos (in quiet hours only urgent ones; the rest wait and come as one notice when they end, 16.12.2026),
// blockers and important messages always (B-078, D17 – Settings only has the sound switch; an
// old settings.json with them off cannot silence them); replies and finished work when Settings.notifications allow
// it: enabled, kind listed in pushFor, outside quiet hours (evaluated in the profile timezone). 'info' never pushes.
// With a sound by default (main plays one per burst: main/host-services.ts).
// Per chat (C3, notify/levels.ts): the conversation's notification level filters pushes and
// toasts ('off' lets only human to-dos and approvals through, 'mentions' also important messages
// and blockers, 'all' pushes replies and results past pushFor) and its `sound: false` makes the
// push silent. The chat settings come from a lookup wired in compose/services.ts.
// Owns: the push filter, the per-chat filter, light de-duplication, channel fan-out with error
// isolation. Never: decides *what* is important (callers pass the kind) or blocks on a channel.
// Employees' devices: pwa/person-push.ts.
// The owner's other PCs: a notification that pushes here gets an id and goes to the `relay` hook (devices/sync/notify.ts:
// the held subscriptions of my other PCs, B-078).
// While the person is at this PC (atPc), the phones' copy – the bus event to phones (`to`, rpc/server.ts), web push and
// relay – waits PHONE_HOLD_MS and goes only if its chat is still unread; the window's toast and this PC's notice go at once.
// The bus event carries the chat's lasting reference (`chatRef`), so an answer from a notice reaches that chat also after its number changed.
// A notice with its own `tag` and `closeAfterMs` (the due notice, notify/due.ts) carries both to every receiver unchanged.
// A caller may name the way (NoticeWay): this PC alone, the phones' copy at once, or web push only to this PC's phones or not at all.

import { randomUUID } from 'node:crypto';
import type { Bus } from '../bus.ts';
import type { ConversationSettings } from '../../shared/model/chat.ts';
import type { Clock, Logger, NotificationChannel, NoticeWay, NotificationInput, NotificationService, SettingsService } from '../contracts.ts';
import type { Host } from '../host.ts';
import { wallOf } from '../../shared/text/when.ts';
import { levelAllows, levelForcesPush, toastFor } from './levels.ts';

export interface NotifyDeps {
  bus: Bus;
  host: Pick<Host, 'notify'>;
  settings: Pick<SettingsService, 'get'>;
  clock: Clock;
  log: Logger;
  /** The chat a notification belongs to (its level and sound, its lasting reference); late-bound in the composition root. */
  chat?: (conversationId: string) => { settings: ConversationSettings; chatRef?: string } | undefined;
  /** Hands a notification that pushes here to the owner's other PCs (their phones); wired in compose/services.ts. */
  relay?: (pushed: Pushed) => void;
  /** The person is at this PC now (own input in the last minute); wired in compose/services.ts. Absent: never held. */
  atPc?: () => Promise<boolean>;
  /** The person has not read this chat to its end. */
  unread?: (conversationId: string) => boolean;
}

/** At the PC, the phone's copy waits this long and goes only if its chat is still unread then (CEO 16.12.2026). */
export const PHONE_HOLD_MS = 2 * 60_000;

/** A notification as it pushes: its id (the same on every PC and phone it reaches), sound and tag. */
export type Pushed = Parameters<NotificationChannel>[0];

/** How often held to-dos look whether quiet hours have ended. */
export const HELD_CHECK_MS = 5 * 60_000;

/** B-078 (D17): these push whatever enabled or pushFor say (Settings shows no switch for them any more); since 16.12.2026 a
 *  to-do that is not urgent waits out quiet hours (notify above) – it still arrives, only in the morning. */
const ALWAYS: ReadonlySet<string> = new Set(['todo', 'blocker', 'important']);

/** Same tag within this window is not pushed twice (bursts of status changes). */
const DEDUPE_MS = 3000;

/** Quiet hours may span midnight ("22:00"–"07:00"). from === to means no quiet time. */
export function inQuietHours(ms: number, timeZone: string, quiet?: { from: string; to: string }): boolean {
  if (!quiet) return false;
  const toMinutes = (value: string) => {
    const [hour, minute] = value.split(':').map(Number);
    return hour * 60 + minute;
  };
  const from = toMinutes(quiet.from);
  const to = toMinutes(quiet.to);
  if (!Number.isFinite(from) || !Number.isFinite(to) || from === to) return false;
  const now = wallOf(ms, timeZone).minutes;
  return from < to ? now >= from && now < to : now >= from || now < to;
}

export class Notifications implements NotificationService {
  private readonly deps: NotifyDeps;
  private readonly channels = new Set<NotificationChannel>();
  private readonly recent = new Map<string, number>();
  /** To-dos that came in quiet hours and can wait (not urgent): they go as one notice when quiet hours end. */
  private held: Array<{ input: NotificationInput; pcOnly: boolean }> = [];
  private releaseTimer: ReturnType<typeof setInterval> | undefined;

  constructor(deps: NotifyDeps) {
    this.deps = deps;
  }

  addChannel(channel: NotificationChannel): () => void {
    this.channels.add(channel);
    return () => { this.channels.delete(channel); };
  }

  get waiting(): boolean { return this.held.length > 0; }

  notify(input: NotificationInput, way: NoticeWay = {}): void {
    // an ask is one notice, its to-do's with the buttons: its line in the room right after adds none (and would replace it on the phone)
    if (input.kind === 'reply' && this.deps.clock.now() - (this.recent.get(`todo:${input.taskId}`) ?? -Infinity) < DEDUPE_MS) return;
    // 16.12.2026 (changes B-078): a to-do that can wait waits out quiet hours and comes with the others as one notice then
    const waits = input.kind === 'todo' && !input.urgent && !input.tag;
    const quiet = (waits || this.held.length > 0) && this.quiet();
    if (quiet && waits) { this.hold(input, !!way.pcOnly); return; }
    if (!quiet && !way.pcOnly) this.releaseHeld(); // the first notice after quiet hours brings the held ones along, before the check would
    const clean: NotificationInput = {
      ...input,
      title: input.title.slice(0, 120),
      body: input.body.slice(0, 400),
    };
    const about = this.chatOf(clean.conversationId), chat = about?.settings;
    const note = { ...clean, ...(about?.chatRef ? { chatRef: about.chatRef } : {}), ...(chat?.roomPublished ? { roomPublished: chat.roomPublished } : {}), toast: toastFor(chat?.notifications, clean.kind), push: this.pushes(clean.kind, chat) };
    if (way.pcOnly) { this.deps.bus.emit('notify', { ...note, to: 'pc' }); this.pushHere(clean, chat); return; }
    const { atPc, unread } = this.deps;
    if (!atPc || way.now) { this.deps.bus.emit('notify', note); this.toPhones(this.pushHere(clean, chat), way.push); return; }
    // the window's toast and this PC's own notice at once; the phones' copy (their app, web push, my other PCs) waits
    // while the person is at this PC and goes only if the chat is still unread then
    this.deps.bus.emit('notify', { ...note, to: 'pc' });
    const pushed = this.pushHere(clean, chat);
    const phones = () => { this.deps.bus.emit('notify', { ...note, to: 'phone' }); this.toPhones(pushed, way.push); };
    void atPc().catch(() => false).then((here) => {
      if (!here) { phones(); return; }
      setTimeout(() => { if (!clean.conversationId || unread?.(clean.conversationId) !== false) phones(); }, PHONE_HOLD_MS).unref?.();
    });
  }

  private quiet(): boolean {
    const settings = this.deps.settings.get();
    return inQuietHours(this.deps.clock.now(), settings.profile.timezone, settings.notifications.quietHours);
  }

  /** A held to-do (one per task); a check every few minutes sends them once quiet hours end. */
  private hold(input: NotificationInput, pcOnly: boolean): void {
    this.held = [...this.held.filter((note) => !input.taskId || note.input.taskId !== input.taskId || note.pcOnly !== pcOnly), { input, pcOnly }].slice(-50);
    this.releaseTimer ??= setInterval(() => { if (!this.quiet()) this.releaseHeld(); }, HELD_CHECK_MS);
    this.releaseTimer.unref?.();
  }

  /** The held to-dos as one notice: the one itself, or "3 things need you" with their titles. */
  private releaseHeld(): void {
    if (this.releaseTimer) { clearInterval(this.releaseTimer); this.releaseTimer = undefined; }
    const waiting = this.held;
    if (!waiting.length) return;
    this.held = [];
    for (const pcOnly of [false, true]) {
      const held = waiting.filter(note => note.pcOnly === pcOnly).map(note => note.input);
      if (held.length) this.summary(held, pcOnly);
    }
  }

  private summary(held: NotificationInput[], pcOnly: boolean): void {
    this.notify(held.length === 1 ? { ...held[0], urgent: true }
      : { kind: 'todo', title: `${held.length} things need you`, body: held.map((note) => note.title).join(' · '), route: '#/tasks', urgent: true }, { pcOnly });
  }

  /** This PC's own notice when the filters let it push; the push the phones get, or undefined. */
  private pushHere(clean: NotificationInput, chat: ConversationSettings | undefined): Pushed | undefined {
    if (!this.pushes(clean.kind, chat)) return undefined;
    const settings = this.deps.settings.get().notifications;
    const tag = clean.tag ?? clean.taskId ?? clean.conversationId;
    const now = this.deps.clock.now();
    if (tag && !clean.tag) { // a notice with its own tag is built to replace the one open under it (notify/due.ts): never held back
      const last = this.recent.get(`${clean.kind}:${tag}`);
      if (last !== undefined && now - last < DEDUPE_MS) return undefined;
      this.recent.set(`${clean.kind}:${tag}`, now);
      if (this.recent.size > 200) this.prune(now);
    }
    const pushed: Pushed = { ...clean, id: randomUUID(), silent: clean.silent === true || !settings.sound || chat?.sound === false };
    const meeting = /^#\/meeting\/([A-Za-z0-9._~-]{1,200})$/.exec(clean.route ?? '')?.[1];
    this.deps.host.notify({ title: pushed.title, body: pushed.body, silent: pushed.silent, ...(tag ? { tag } : {}), ...(meeting ? { meetingId: meeting } : {}) }).catch((error: unknown) => {
      this.deps.log.warn('notification failed', { error });
    });
    return pushed;
  }

  /** A push to the phones: web push channels and my other PCs (`push`: NoticeWay). */
  private toPhones(pushed: Pushed | undefined, push: NoticeWay['push'] = 'all'): void {
    if (!pushed || push === 'none') return;
    this.toChannels(pushed);
    if (push === 'all') this.deps.relay?.(pushed);
  }

  /** The channels (web push), each on its own. */
  private toChannels(pushed: Pushed): void {
    for (const channel of this.channels) {
      try {
        Promise.resolve(channel(pushed)).catch((error: unknown) => this.deps.log.warn('notification channel failed', { error }));
      } catch (error) {
        this.deps.log.warn('notification channel failed', { error });
      }
    }
  }

  /** Exposed for tests and the settings preview ("would this push now?"); with a chat, its level counts. */
  shouldPush(input: Pick<NotificationInput, 'kind' | 'conversationId'>): boolean {
    return this.pushes(input.kind, this.chatOf(input.conversationId)?.settings);
  }

  private pushes(kind: NotificationInput['kind'], chat: ConversationSettings | undefined): boolean {
    if (kind === 'info' || !levelAllows(chat?.notifications, kind)) return false;
    if (ALWAYS.has(kind)) return true; // B-078 (D17): what needs the person always arrives
    const settings = this.deps.settings.get();
    const notifications = settings.notifications;
    if (!notifications.enabled) return false;
    if (!notifications.pushFor.includes(kind) && !levelForcesPush(chat?.notifications, kind)) return false;
    return !inQuietHours(this.deps.clock.now(), settings.profile.timezone, notifications.quietHours);
  }

  /** The chat's settings and reference; a missing chat or a failing lookup means the global settings alone decide. */
  private chatOf(conversationId: string | undefined): { settings: ConversationSettings; chatRef?: string } | undefined {
    if (!conversationId || !this.deps.chat) return undefined;
    try {
      return this.deps.chat(conversationId);
    } catch (error) {
      this.deps.log.warn('chat settings lookup failed', { conversationId, error: String(error) });
      return undefined;
    }
  }

  private prune(now: number): void {
    for (const [key, at] of this.recent) if (now - at >= DEDUPE_MS) this.recent.delete(key);
  }
}
