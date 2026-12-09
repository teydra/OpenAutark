// The free voice – the talker of today (runtime/calls/talker.ts: a small model speaks for the agent, the device reads it
// aloud) – as an engine of the call's one voice seam (calls rebuilt, DESIGN 07.12.2026 §5.2; shared/model/call-live.ts
// LiveVoiceEngine 'talker', transport 'device-speech'). It wraps the CallTalker that already runs the call; it does not
// open a second voice:
//   heard   – the person's live lines of this call (chat rows with meta.call of this call, as the device stores them), whole
//             lines only: the device's speech recognition gives no partials;
//   said    – the voice's own final rows (meta.call.voice 'talker') with their words;
//   inform  – a note in the talker's NEXT input (CallTalker.note, no answer of its own); the same key replaces the earlier
//             one. tell – a note it answers at once, in its own words; a text that already stands in the chat as an agent's
//             line is not told again (the talker reads those lines itself, talker.ts ownLine);
//   redirect / setQuiet – a note too: the talker's standing prompt is fixed for the call, so new rules reach it as the
//             latest thing it was told; quiet adds that it speaks only when addressed;
//   interrupt – the running answer is cut (CallTalker.cut), the device stops reading by itself;
//   close   – lets go of the call's lines; the talker's own session ends with the call (talker.ended), not here.
// No `delegated`: the talker passes `<main>` on through the Bridge itself (talker.ts passOn). When the talker does not hold
// the call (no model for it, voice.talker off), inform and tell fall back to a quiet system line in the chat (no wake, not
// read aloud, a keyed one replaces its older self) so nothing is lost – and it says so in its first one.
// Owns: the mapping between the talker's chat rows and the seam's events and the notes it hands the talker. Never: a model,
// a second answer to the same lines, a wake, or text read aloud by the program itself.

import type { LiveVoiceConfig, LiveVoiceEngine, LiveVoiceEvents, LiveVoiceSession } from '../../../shared/model/call-live.ts';
import { HUMAN_ID, SYSTEM_ID } from '../../../shared/ids.ts';
import type { Message } from '../../../shared/model/chat.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { CallTalker } from '../talker.ts';
import { flat } from '../talker-prompt.ts';
import { QUIET_LINE } from '../realtime/openai.ts';

export interface TalkerVoiceOptions {
  services: () => RuntimeServices;
  /** The running talker of this runtime (calls/wiring.ts talkerOf). */
  talker: CallTalker;
  conversationId: string;
  callId: string;
}

const NOTE_MAX = 1200;
const RECENT_ROWS = 20;

const quiet = <T>(read: () => T, fallback: T): T => { try { return read(); } catch { return fallback; } };
const words = (text: string): number => text.split(/\s+/).filter(Boolean).length;

class TalkerVoiceSession implements LiveVoiceSession {
  readonly transport = 'device-speech' as const;
  private readonly opts: TalkerVoiceOptions;
  private readonly events: LiveVoiceEvents;
  private readonly off: Array<() => void> = [];
  private readonly seen = new Set<string>();
  private readonly rows = new Map<string, string>(); // fallback: key → the status row's id
  private closed = false;
  private warned: string | undefined; // the fallback row that says the free voice is not running
  private isQuiet = false;

  constructor(opts: TalkerVoiceOptions, events: LiveVoiceEvents) {
    this.opts = opts;
    this.events = events;
    const bus = quiet(() => this.s.bus, undefined);
    if (bus) this.off.push(bus.on('message.created', (message) => this.row(message)), bus.on('message.updated', (message) => this.row(message)));
  }

  private get s(): RuntimeServices { return this.opts.services(); }

  /** The call's lines as the seam's events: the person's live line is heard, the voice's final row is said. */
  private row(message: Message): void {
    const { conversationId, callId } = this.opts;
    if (this.closed || message.conversationId !== conversationId || message.meta.call?.id !== callId || message.kind !== 'text' || message.state !== 'final' || !message.body.trim() || this.seen.has(message.id)) return;
    if (message.authorKind === 'human') {
      if (message.authorId !== HUMAN_ID) return; // Team-Call: another person's line, the hub takes it under their name
      this.seen.add(message.id);
      this.events.heard(message.body.trim(), 'person-mic');
    } else if (message.authorKind === 'agent' && message.meta.call?.voice === 'talker') {
      this.seen.add(message.id);
      this.events.said(message.body.trim(), { words: words(message.body), by: message.authorId }); // the row's author speaks it: the hub's label reads the same fact
    }
  }

  interrupt(): void {
    this.opts.talker.cut(this.opts.conversationId, this.opts.callId);
  }

  inform(text: string, key?: string): void {
    const note = this.safe(text);
    if (!note) return;
    if (!this.opts.talker.note(this.opts.conversationId, this.opts.callId, `For me to know, not to say unless it fits or I am asked: ${note}`, key ? { key: `inform:${key}` } : {})) this.fallback(note, key);
  }

  tell(text: string): void {
    const note = this.safe(text);
    if (!note || this.inChat(text)) return; // an agent's line the talker reads itself
    if (!this.opts.talker.note(this.opts.conversationId, this.opts.callId, `Something to tell the person now, in my own words, short: "${note.replace(/"/g, "'")}"`, { say: true })) this.fallback(note);
  }

  redirect(instructions: string): void {
    const note = this.safe(instructions);
    if (!note) return;
    const text = `New standing rules for me from now on – they replace my earlier ones: ${note}${this.isQuiet ? ` ${QUIET_LINE}` : ''}`;
    if (!this.opts.talker.note(this.opts.conversationId, this.opts.callId, text, { key: 'redirect' })) this.fallback(note, 'redirect');
  }

  setQuiet(value: boolean): void {
    if (value === this.isQuiet) return;
    this.isQuiet = value;
    const text = value ? `From now on: ${QUIET_LINE}` : 'From now on I speak as before: I answer when the person speaks.';
    if (!this.opts.talker.note(this.opts.conversationId, this.opts.callId, text, { key: 'quiet' })) this.fallback(text, 'quiet');
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const off of this.off.splice(0)) quiet(off, undefined);
    this.events.closed();
  }

  /** The text flat, cut and without a secret of this company. */
  private safe(text: string): string {
    return flat(quiet(() => this.s.secrets.redact(text), text), NOTE_MAX);
  }

  /** Whether this text is an agent's line in the call's chat already (stored before any listener sees it). */
  private inChat(text: string): boolean {
    const wanted = text.trim();
    return quiet(() => this.s.chats.messages(this.opts.conversationId, { limit: RECENT_ROWS }), [] as Message[]).some((row) => row.authorKind === 'agent' && row.body.trim() === wanted);
  }

  /** The talker does not hold this call: a quiet system line of the chat (a keyed one replaces its older self). */
  private fallback(text: string, key?: string): void {
    const s = this.s;
    const { conversationId } = this.opts;
    try {
      const older = key ? this.rows.get(key) : undefined;
      if (older) { this.rows.delete(key!); quiet(() => s.chats.removeMessage(older, SYSTEM_ID), undefined); }
      const lead = !this.warned || older === this.warned ? 'The free voice is not running for this call, so these notes only stand here. ' : ''; // said once – again if its row was replaced
      const row = s.chats.send({ conversationId, body: `${lead}${text}`, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], silent: true, deliver: false });
      if (lead) this.warned = row.id;
      if (key) this.rows.set(key, row.id);
    } catch (error) {
      s.log.warn('call voice note not stored', { conversationId, error: String(error) });
    }
  }
}

/** The talker as the call's voice engine: one per call (it needs the call's chat and id), each `open` one session over the running talker. */
export function createTalkerVoice(opts: TalkerVoiceOptions): LiveVoiceEngine {
  return {
    id: 'talker',
    async open(_config: LiveVoiceConfig, events: LiveVoiceEvents) {
      return { session: new TalkerVoiceSession(opts, events) };
    },
  };
}
