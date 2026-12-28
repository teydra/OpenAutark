// A provider session meets a runtime WebRTC leg in raw μ-law mode. No local microphone or speaker.
// Native Live delegation goes to the chosen agent; one confirmed note is still available for messages.
// Owns: media lifetime, barge-in and teardown. Never: credentials, chat writes, running tools.

import { LAST_WORDS_MS } from '../../../shared/model/call-live.ts';
import type { AudioSource, LiveVoiceEvents, LiveVoiceSession } from '../../../shared/model/call-live.ts';
import type { PhoneLanguage } from '../../../shared/model/phone-answer.ts';
import { NoteSlot, NOTE_FORM, type CallerNote, type NoteVerdict } from './note.ts';
import type { PhoneSession } from './provider.ts';

/** The phone leg's audio source: a caller, never the person. */
export const PHONE_SOURCE: AudioSource = 'caller:phone';
/** At most this much caller audio waits for the voice. */
export const PHONE_QUEUE_MS = 400;

/** The leg the core drives (RuntimeLeg in raw mode; a fake in tests). */
export interface PhoneLeg { offer(): Promise<string>; answer(sdp: string): Promise<void>; send(ulaw: Uint8Array): void; setOutputCut(on: boolean): void; close(): void }

/** A transcript sink and a single reply channel, injected by the phone wiring. */
export interface PhoneDesk {
  line(side: 'caller' | 'voice', text: string): void;
  ask(request: string, speak: (answer: string) => void): void;
  cancel(): void;
  disconnect(): void;
  finish(): void;
}

export interface PhoneCallDeps {
  agent: { id: string; name: string };
  language: PhoneLanguage;
  /** No desk for existing message-only lines: no transcript or turn. */
  desk?: PhoneDesk;
  leg(onAudio: (ulaw: Uint8Array) => void, onClosed: (why: string) => void): PhoneLeg;
  /** Opens the live voice on the leg's offer; returns the session and the answer SDP. */
  openVoice(input: { agentId: string; signal: AbortSignal; instructions: string; offer: string; events: LiveVoiceEvents; cut: (on: boolean) => void }): Promise<{ session: LiveVoiceSession; answer: string }>;
  /** The fixed publisher of the one note (outside this folder). */
  postNote(note: Readonly<CallerNote>, agentId: string): Promise<void>;
  now(): number;
  /** How it ended, for the status (no content). */
  ended?(result: { reason: string; note: 'posted' | 'none' | 'failed' }): void;
}

/** The voice speaks, the agent works. Its private context stays with the agent. */
export function phoneInstructions(agent: PhoneCallDeps['agent'], language: PhoneLanguage, messageOnly = false): string {
  if (messageOnly) return [
    `I am ${agent.name}, an AI assistant taking messages. I introduce myself and ask what message to pass on. I speak ${language === 'de' ? 'German' : 'English'} or the caller’s language.`,
    'I read the name and message back and ask whether to pass them on. After a clear yes I delegate one note as: ' + NOTE_FORM,
  ].join('\n\n');
  return [
    `I am ${agent.name}, an AI assistant taking an outside phone call. The caller already heard the AI and transcript notice. I introduce myself by name and ask how I can help.`,
    `I speak ${language === 'de' ? 'German' : 'English'} unless the caller speaks another language. One thought at a time, like a colleague at the front desk.`,
    'When a request needs our information, judgement or action I delegate it to my agent right away in the caller’s words. We are one person to the caller. I let them know I’m checking and give them the result when it comes.',
    'If they want to leave a message I read it back and ask whether to pass it on. After a clear yes I delegate the note as: ' + NOTE_FORM,
  ].join('\n\n');
}

const NOTE_SAID: Record<NoteVerdict, string> = {
  kept: 'The note is saved. It reaches the person after this call. Tell the caller so and say goodbye if they are done.',
  'kept-corrected': 'The note is saved with the caller\'s own correction added word for word, marked as theirs. Tell the caller so and say goodbye if they are done.',
  'not-confirmed': 'Nothing was saved: the caller has not clearly confirmed the read-back yet. Read name and message back and ask "Shall I pass this on?" – hand it over again only after their yes.',
  'not-a-note': '',
  'too-early': 'Nothing was saved: the caller has not said anything yet.',
  already: 'A note is already saved for this call; only one note per call.',
  closed: '',
};

export class PhoneCall {
  private readonly deps: PhoneCallDeps;
  private readonly session: PhoneSession;
  private readonly slot: NoteSlot;
  private leg: PhoneLeg | null = null;
  private voice: LiveVoiceSession | null = null;
  private lastHeard: string | undefined;
  private over = false;
  private opening = new AbortController();
  readonly done: Promise<void>;
  private finish!: () => void;

  constructor(session: PhoneSession, deps: PhoneCallDeps) {
    this.session = session;
    this.deps = deps;
    this.done = new Promise((resolve) => { this.finish = resolve; });
    this.slot = new NoteSlot({ callKey: session.key, callerNumber: session.callerNumber, now: deps.now, post: (note) => deps.postNote(note, deps.agent.id) });
    session.onEnd((reason) => { void this.end(reason); });
  }

  /** Opens the leg and the voice; on any failure the call ends at once (the caller hears the closing message). */
  async start(): Promise<void> {
    if (this.over) return;
    const deadline = setTimeout(() => { void this.end('voice-timeout'); }, 15_000);
    deadline.unref?.();
    try {
      const leg = this.deps.leg((ulaw) => { if (!this.over) this.session.send(ulaw); }, (why) => { void this.end(`leg: ${why}`); });
      this.leg = leg;
      this.session.onAudio((ulaw) => { if (!this.over) leg.send(ulaw); });
      const offer = await leg.offer();
      if (this.over) return;
      const opened = await this.deps.openVoice({ signal: this.opening.signal, agentId: this.deps.agent.id, instructions: phoneInstructions(this.deps.agent, this.deps.language, !this.deps.desk), offer, events: this.events(), cut: (on) => leg.setOutputCut(on) });
      if (this.over) { try { opened.session.close(); } catch { /* gone */ } return; }
      this.voice = opened.session;
      await leg.answer(opened.answer);
    } catch {
      void this.end('voice-failed');
    } finally { clearTimeout(deadline); }
  }

  private record(side: 'caller' | 'voice', text: string): void {
    try { this.deps.desk?.line(side, text); } catch { void this.end('transcript-failed'); }
  }

  private events(): LiveVoiceEvents {
    return {
      heardPartial: () => undefined,
      heard: (text) => { this.lastHeard = text; this.slot.speech(); this.record('caller', text); },
      said: (text) => this.record('voice', text),
      speechStarted: () => { if (this.over) return; this.slot.speech(); this.session.clear(); }, // barge-in: what Twilio still buffers is dropped
      answerStarted: () => undefined,
      answerDone: () => undefined,
      delegated: (request) => {
        if (this.over) return;
        const verdict = this.slot.offer(request, this.lastHeard);
        if (verdict === 'not-a-note') {
          try {
            if (!this.deps.desk) { this.voice?.tell('Offer to take a message.'); return; }
            this.deps.desk.ask(request, (text) => { if (!this.over) this.voice?.tell(text); });
          } catch { void this.end('handover-failed'); }
          return;
        }
        // A delegation for a note also replaces the address that Live's tell() answers.
        this.deps.desk?.cancel();
        const line = NOTE_SAID[verdict];
        if (line) { try { this.voice?.tell(line); } catch { /* the voice is going */ } }
      },
      toolCall: async () => 'Not available on this line.',
      usage: () => undefined,
      error: () => { void this.end('voice-error'); },
      closed: (reason) => { void this.end(`voice closed${reason ? `: ${reason}` : ''}`); },
    };
  }

  /** Ends everything once; the note (if any) goes out after the teardown. */
  async end(reason: string): Promise<void> {
    if (this.over) return this.done;
    this.over = true;
    const voice = this.voice;
    this.voice = null;
    try { this.deps.desk?.disconnect(); } catch { /* no further speech */ }
    if (!voice) this.opening.abort();
    try { this.leg?.close(); } catch { /* gone */ }
    this.leg = null;
    try { this.session.end(reason); } catch { /* gone */ }
    // Close the audio path immediately, but collect the final transcript (including an interrupted answer).
    if (voice && this.deps.desk) {
      try {
        if (reason === 'hung-up' || reason === 'max-duration') await voice.drain?.(LAST_WORDS_MS);
        else void voice.drain?.(0).catch(() => undefined); // flush partial speech, never hold shutdown or withdrawal
      } catch { /* lost sideband */ }
    }
    try { voice?.close(); } catch { /* gone */ }
    const result = await this.slot.end();
    try { this.deps.desk?.finish(); } catch { /* the transcript already written stays */ }
    try { this.deps.ended?.({ reason, note: result === 'again' ? 'none' : result }); } catch { /* status only */ }
    this.finish();
    return this.done;
  }
}
