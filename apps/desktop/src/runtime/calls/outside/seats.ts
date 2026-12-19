// An agent's seat in a Google Meet, Teams or Zoom meeting (CEO 19.12.2026). Main's hidden window sits in the meeting as a
// guest (host op 'meeting'); once the meeting let it in, the agent gets an Autark call of its own in a chat of its own,
// and the window is that call's media leg – a runtime leg like the Audio Port's, so it holds the call under the same key.
// What it hears is `app:<service>`: data, never the person's word (live/stop-detector.ts).
// Owns: the seats, one per agent, from the door to the goodbye. Never: the service's page (main/meeting-window.ts), the
// voice's engines, whether an agent may join.

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { AUDIO_PORT_LEG, type CallDevice } from '../../../shared/model/call.ts';
import { LAST_WORDS_MS, type AudioSource } from '../../../shared/model/call-live.ts';
import { MEETING_NAMES, type MeetingAsk, type MeetingLink, type MeetingPhase, type MeetingPicture, type MeetingSound, type MeetingTell } from '../../../shared/model/outside-meeting.ts';
import type { CallLog } from '../call-log.ts';
import { TRANSPORT, autoEngine } from '../voice/engine-choice.ts';
import type { VoiceCalls } from '../voice/voice-calls.ts';

const LOOK_MS = 1_000;
/** How long `join` waits for its answer; the seat goes on at the door until DOOR_MS. */
const ANSWER_MS = 60_000;
const DOOR_MS = 10 * 60_000;
const LOST_LOOKS = 5;

export interface SeatDeps {
  log: Pick<CallLog, 'start' | 'end' | 'onEnd'>;
  voice: () => Pick<VoiceCalls, 'candidates' | 'connect' | 'watch' | 'onCut' | 'onRenew'> | undefined;
  meeting: (ask: MeetingAsk) => Promise<MeetingTell>;
  warn: (text: string, details: Record<string, unknown>) => void;
  wait?: (ms: number) => Promise<void>;
}

export interface JoinAsk {
  agentId: string;
  /** The name the others read. */
  name: string;
  meeting: MeetingLink;
  /** The Autark call this seat belongs to: it ends, the seat leaves. */
  within?: string;
  /** Makes the chat the seat's own call runs in – called once the meeting let it in. */
  chat: () => string;
  /** Hears what became of the seat after `join` had answered. */
  later: (text: string) => void;
}

export interface SeatState { service: string; phase: MeetingPhase; text: string; callId?: string; chatId?: string; sharing?: string }

interface Seat extends JoinAsk {
  id: string; phase: MeetingPhase; words?: string; /** Why it ended, when no phase says it. */ why?: string; answered: boolean; /** Its voice is connected. */ ready: boolean; callId?: string; chatId?: string; sharing?: string;
  over: boolean; cut: boolean; renewing: boolean; abort: AbortController; off: Array<() => void>;
}

/** What a phase means for the agent, in plain words. */
export function seatText(service: string, phase: MeetingPhase, words?: string): string {
  const said = words ? ` ${service} says: "${words}".` : '';
  switch (phase) {
    case 'joining': return `Still opening ${service}.${said}`;
    case 'waiting': return `At the door of ${service}: the host has to let me in.${said}`;
    case 'in': return `In the ${service} meeting.`;
    case 'signin': return `${service} lets only signed-in accounts into this meeting; I join as a guest. The host can allow guests.${said}`;
    case 'passcode': return `${service} asks for this meeting's passcode: I need the full link with the passcode in it.${said}`;
    case 'robot': return `${service} checks whether a person is joining. I do not answer such a check, so I cannot join this meeting.${said}`;
    case 'refused': return `${service} did not let me in.${said}`;
    case 'ended': return `The ${service} meeting is over for me.${said}`;
  }
}

const atDoor = (phase: MeetingPhase) => phase === 'joining' || phase === 'waiting';
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export class OutsideSeats {
  private readonly deps: SeatDeps;
  private readonly seats = new Map<string, Seat>();
  private readonly off: () => void;

  constructor(deps: SeatDeps) {
    this.deps = deps;
    this.off = deps.log.onEnd((_chat, callId, here) => { // `here` false: the call went on to another PC
      for (const seat of this.seats.values()) if (seat.callId === callId || (here && seat.within === callId)) void this.leave(seat.agentId);
    });
  }

  state(agentId: string): SeatState | undefined {
    const seat = this.seats.get(agentId);
    return seat && this.told(seat);
  }

  /** Answers when the agent is in, cannot get in, or still waits after ANSWER_MS (the seat then stays at the door). */
  async join(ask: JoinAsk): Promise<SeatState> {
    const service = MEETING_NAMES[ask.meeting.service];
    const here = this.seats.get(ask.agentId);
    if (here && here.meeting.url !== ask.meeting.url) throw new WorkforceError('bad_request', `I am already in another meeting (${MEETING_NAMES[here.meeting.service]}): leave it first.`);
    if (here) return this.told(here);
    this.needVoice();
    const seat: Seat = { ...ask, id: randomUUID(), phase: 'joining', answered: false, ready: false, over: false, cut: false, renewing: false, abort: new AbortController(), off: [] };
    this.seats.set(ask.agentId, seat);
    const run = this.run(seat, service).then((text) => { if (seat.answered && text) seat.later(text); });
    for (let waited = 0; waited < ANSWER_MS && !seat.over && !seat.ready; waited += LOOK_MS) await Promise.race([run, this.wait(LOOK_MS)]);
    seat.answered = true;
    return this.told(seat);
  }

  async share(agentId: string, picture: MeetingPicture, sound: MeetingSound): Promise<SeatState> {
    const seat = this.mine(agentId);
    if (seat.phase !== 'in') throw new WorkforceError('bad_request', seatText(MEETING_NAMES[seat.meeting.service], seat.phase, seat.words));
    seat.sharing = undefined;
    seat.sharing = (await this.deps.meeting({ seat: seat.id, do: 'share', picture, sound })).shown;
    return this.told(seat);
  }

  async unshare(agentId: string): Promise<SeatState> {
    const seat = this.mine(agentId);
    await this.deps.meeting({ seat: seat.id, do: 'unshare' });
    seat.sharing = undefined;
    return this.told(seat);
  }

  /** Nothing more is said or shown at once; the window goes after the voice heard its last words. False: no seat. */
  async leave(agentId: string): Promise<boolean> {
    const seat = this.seats.get(agentId);
    if (!seat) return false;
    await this.close(seat);
    return true;
  }

  /** The runtime stops: main closes the windows with the app; these words are for one that goes on. */
  stop(): void {
    this.off();
    for (const seat of this.seats.values()) { seat.over = true; this.release(seat); void this.deps.meeting({ seat: seat.id, do: 'close' }).catch(() => undefined); }
    this.seats.clear();
  }

  private wait(ms: number): Promise<void> { return this.deps.wait?.(ms) ?? new Promise((done) => { setTimeout(done, ms).unref?.(); }); }

  private mine(agentId: string): Seat {
    const seat = this.seats.get(agentId);
    if (!seat) throw new WorkforceError('bad_request', 'I am in no outside meeting: join one first.');
    return seat;
  }

  private told(seat: Seat): SeatState {
    const service = MEETING_NAMES[seat.meeting.service];
    return { service, phase: seat.phase, text: seat.why ?? seatText(service, seat.phase, seat.words), ...(seat.callId ? { callId: seat.callId, chatId: seat.chatId } : {}), ...(seat.sharing ? { sharing: seat.sharing } : {}) };
  }

  /** Only a WebRTC voice tells the meeting's words from the person's (audio-port/server.ts has the same rule). */
  private needVoice(): VoiceChoice {
    const voice = this.deps.voice();
    const auto = autoEngine(voice?.candidates() ?? []);
    if (!voice || !auto || TRANSPORT[auto] !== 'webrtc') throw new WorkforceError('unavailable', 'A meeting needs a live voice that can be joined to it – ChatGPT Live or GPT-Live – and none is free or set up on this PC (Settings › Calls).');
    return voice;
  }

  /** The seat's life: the door, the voice, then a look each second until it is over. Resolves with why it ended, unless the agent left. */
  private async run(seat: Seat, service: string): Promise<string | undefined> {
    try {
      await this.deps.meeting({ seat: seat.id, do: 'open', link: seat.meeting.url, name: seat.name });
      for (let door = 0, lost = 0; !seat.over; await this.wait(LOOK_MS)) {
        const seen = await this.deps.meeting({ seat: seat.id, do: 'look' }).catch((error: unknown) => { if (++lost >= LOST_LOOKS) throw error; return null; });
        if (seat.over) return undefined;
        if (!seen?.phase) continue;
        lost = 0;
        seat.phase = seen.phase;
        seat.words = seen.words;
        if (seen.stopped) seat.sharing = undefined;
        if (seen.phase === 'in') {
          if (!seat.callId) { await this.speak(seat, service); seat.ready = true; if (seat.answered && !seat.over) seat.later(seatText(service, 'in')); }
          continue;
        }
        if (!atDoor(seen.phase)) break;
        if (!seat.callId && (door += LOOK_MS) >= DOOR_MS) { seat.phase = 'refused'; seat.why = `Nobody let me into the ${service} meeting for ${DOOR_MS / 60_000} minutes, so I left its door.`; break; }
      }
      if (seat.over) return undefined;
      await this.close(seat);
      return seat.why ?? seatText(service, seat.phase, seat.words);
    } catch (error) {
      if (seat.over) return undefined;
      seat.phase = seat.callId ? 'ended' : 'refused';
      seat.why = `I left ${service}: ${reason(error)}`;
      this.deps.warn('outside meeting failed', { agentId: seat.agentId, service, error: reason(error) });
      await this.close(seat);
      return seat.why;
    }
  }

  /** The meeting let it in: its own call starts and the window's connection becomes the call's voice. */
  private async speak(seat: Seat, service: string): Promise<void> {
    const voice = this.needVoice();
    const device: CallDevice = { key: AUDIO_PORT_LEG, name: service };
    const source: AudioSource = `app:${service} meeting`;
    const connect = async (callId: string, renew: boolean) => {
      const { sdp } = await this.deps.meeting({ seat: seat.id, do: 'offer' });
      const answer = await voice.connect(callId, device.key, sdp ?? '', { source, ...(renew ? { renew } : {}) });
      if (!seat.over) await this.deps.meeting({ seat: seat.id, do: 'answer', sdp: answer.sdp });
    };
    const chatId = seat.chat();
    const callId = this.deps.log.start(chatId, device, seat.abort.signal);
    seat.chatId = chatId;
    seat.callId = callId;
    const loud = (on: boolean) => this.deps.meeting({ seat: seat.id, do: 'voice', on }).catch((error: unknown) => this.deps.warn('outside meeting: voice switch', { callId, error: reason(error) }));
    seat.off.push(
      voice.onCut(callId, (on) => { seat.cut = on; void loud(!on); }),
      voice.onRenew(callId, () => { // the voice stayed mute: a fresh connection
        if (seat.renewing || seat.over) return;
        seat.renewing = true;
        void connect(callId, true).then(() => (seat.cut ? loud(false) : undefined)).catch((error: unknown) => this.deps.warn('outside meeting: voice not renewed', { callId, error: reason(error) })).finally(() => { seat.renewing = false; });
      }),
    );
    await connect(callId, false);
    if (seat.over) return;
    await loud(!seat.cut);
    seat.off.push(voice.watch(callId, { closed: () => { void this.leave(seat.agentId); } }));
  }

  private release(seat: Seat): void {
    for (const off of seat.off.splice(0)) { try { off(); } catch { /* released */ } }
    if (seat.callId) { try { this.deps.log.end(seat.callId, AUDIO_PORT_LEG); } catch { /* ended */ } }
    seat.abort.abort();
  }

  private async close(seat: Seat): Promise<void> {
    if (seat.over) return;
    seat.over = true;
    const ask = (what: { do: 'voice'; on: false } | { do: 'unshare' } | { do: 'close' }) => this.deps.meeting({ seat: seat.id, ...what }).catch(() => undefined);
    if (seat.callId) await Promise.all([ask({ do: 'voice', on: false }), ask({ do: 'unshare' })]);
    this.release(seat);
    if (seat.callId) await this.wait(LAST_WORDS_MS);
    await ask({ do: 'close' });
    if (this.seats.get(seat.agentId) === seat) this.seats.delete(seat.agentId);
  }
}

type VoiceChoice = NonNullable<ReturnType<SeatDeps['voice']>>;
