// An agent's seat in a Google Meet, Teams, Zoom or other web meeting (CEO 19.12.2026). Main's hidden window sits in the meeting as a
// guest (host op 'meeting'); once the meeting let it in, the agent gets an Autark call of its own in a chat of its own,
// and the window is that call's media leg – a runtime leg like the Audio Port's, so it holds the call under the same key.
// What it hears is `app:<service>`: data, never the person's word (shared/model/call-live.ts personSource). Every end it did not ask for
// reaches the agent with its reason (drop).
// Owns: the seats, one per agent, from the door to the goodbye. Never: the service's page (main/meeting-window.ts), the
// voice's engines, whether an agent may join.

import { randomUUID } from 'node:crypto';
import { WorkforceError } from '../../../shared/errors.ts';
import { AUDIO_PORT_LEG, type CallDevice } from '../../../shared/model/call.ts';
import { LAST_WORDS_MS, type AudioSource } from '../../../shared/model/call-live.ts';
import { meetingName, ZOOM_PERSON, type MeetingLink, type MeetingPhase, type MeetingPicture, type MeetingSound } from '../../../shared/model/outside-meeting.ts';
import { NO_CALLS_HERE } from '../../devices/removed-here.ts';
import type { CallLog } from '../call-log.ts';
import { MEETING_IDLE_MS, PAID_MAX_MS, PAID_SOON_MS, type Limit, type MeetingSeat } from '../voice/call-limits.ts';
import { TRANSPORT, autoEngine } from '../voice/engine-choice.ts';
import type { VoiceCalls } from '../voice/voice-calls.ts';
import { LOOK_MS, reason, visit, waited, type DoorDeps, type Visitor } from './door.ts';

/** How long `join` waits for its answer; the seat goes on at the door (door.ts). */
const ANSWER_MS = 60_000;
const MY_CALL_ENDED = 'my call there ended';
const PAID_END = `a call on a paid voice ends after ${PAID_MAX_MS / 60_000} minutes`;
const LIMIT_ENDS: Record<Limit, string> = { idle: `nobody spoke there for ${MEETING_IDLE_MS / 60_000} minutes`, paid: `${PAID_END}. I can join again` };

export interface SeatDeps extends DoorDeps {
  log: Pick<CallLog, 'start' | 'end' | 'onEnd'>;
  voice: () => Pick<VoiceCalls, 'candidates' | 'connect' | 'watch' | 'onCut' | 'onRenew' | 'parting'> | undefined;
  /** Fires when this device is removed from the company (devices/removed-here.ts whileHere). */
  stay: () => AbortSignal;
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
  /** Hears what becomes of the seat after `join` had answered. */
  later: (text: string) => void;
}

export interface SeatState { service: string; phase: MeetingPhase; text: string; callId?: string; chatId?: string; sharing?: string }

interface Seat extends JoinAsk, Visitor {
  answered: boolean; /** Its voice is connected. */ ready: boolean; callId?: string; chatId?: string;
  cut: boolean; renewing: boolean; abort: AbortController; off: Array<() => void>;
  /** It is on its way out; resolves once its window is gone. */
  gone?: Promise<void>;
}

/** What a phase means for the agent, in plain words. */
export function seatText(service: string, phase: MeetingPhase, words?: string): string {
  const said = words ? ` ${service} says: "${words}".` : '';
  switch (phase) {
    case 'joining': return `Still opening ${service}.${said}`;
    case 'waiting': return `At the door of ${service}: the host has to let me in.${said}`;
    case 'in': return `In the ${service} meeting.`;
    case 'signin': return `${service} lets only people with an account into this meeting. A person can sign in once for this PC: in a meeting here that has this link, "Finish joining" opens the window for it. After that my seat joins with that account.${said}`;
    case 'passcode': return `${service} asks for this meeting's passcode: I need the full link with the passcode in it.${said}`;
    case 'person': return `${service} wants a person to join there: I cannot do that step from my own seat.${said}`;
    case 'robot': return `${service} checks whether a person is joining, and the meeting seat cannot pass such a check, so I cannot join this meeting.${said}`;
    case 'refused': return `${service} did not let me in.${said}${/can.t join this (video )?call/i.test(words ?? '') ? ' It gives no reason: the host may have said no, or this account may not be allowed in. A person can join with the same link in their own browser: I give them the link.' : ''}`;
    case 'ended': return `The ${service} meeting is over for me.${said}`;
  }
}

const whyText = (seat: Seat, service: string) => (seat.why ? `I left ${service}: ${seat.why.replace(/\.$/, '')}.` : seatText(service, seat.phase, seat.words));

export class OutsideSeats {
  private readonly deps: SeatDeps;
  private readonly seats = new Map<string, Seat>();
  private readonly off: () => void;

  constructor(deps: SeatDeps) {
    this.deps = deps;
    this.off = deps.log.onEnd((_chat, callId, here) => { // `here` false: the call went on to another PC
      for (const seat of this.seats.values()) {
        if (seat.callId === callId) void this.drop(seat, MY_CALL_ENDED);
        else if (here && seat.within === callId) void this.drop(seat, 'the Autark call I joined it from ended');
      }
    });
  }

  state(agentId: string): SeatState | undefined {
    const seat = this.sitting(agentId);
    return seat && this.told(seat);
  }

  /** The meeting the agent's seat is in (its link, for the gate: a yes to share there is for that meeting only). */
  meetingOf(agentId: string): string | undefined {
    return this.sitting(agentId)?.meeting.url;
  }

  /** Answers when the agent is in, cannot get in, or still waits after ANSWER_MS (the seat then stays at the door). */
  async join(ask: JoinAsk): Promise<SeatState> {
    const service = meetingName(ask.meeting);
    const stay = this.deps.stay();
    for (let old = this.seats.get(ask.agentId); old?.over; old = this.seats.get(ask.agentId)) { // it still says goodbye: its voice and its name there go first
      if (old.callId) this.deps.voice()?.parting.leaves(old.callId);
      await this.close(old);
    }
    if (stay.aborted) throw new WorkforceError('forbidden', NO_CALLS_HERE);
    const here = this.seats.get(ask.agentId);
    if (here && here.meeting.url !== ask.meeting.url) throw new WorkforceError('bad_request', `I am already in another meeting (${meetingName(here.meeting)}): leave it first.`);
    if (here) return this.told(here);
    if (ask.meeting.service === 'zoom') return { service, phase: 'refused', text: ZOOM_PERSON + ' I cannot join. The person can open the Zoom link themselves.' };
    this.needVoice();
    const seat: Seat = { ...ask, id: randomUUID(), phase: 'joining', answered: false, ready: false, over: false, cut: false, renewing: false, abort: new AbortController(), off: [] };
    this.seats.set(ask.agentId, seat);
    const run = this.run(seat, service);
    for (let waited = 0; waited < ANSWER_MS && !seat.over && !seat.ready; waited += LOOK_MS) await Promise.race([run, this.wait(LOOK_MS)]);
    seat.answered = true;
    return this.told(seat);
  }

  async share(agentId: string, picture: MeetingPicture, sound: MeetingSound): Promise<SeatState> {
    const seat = this.mine(agentId);
    if (seat.phase !== 'in') throw new WorkforceError('bad_request', seatText(meetingName(seat.meeting), seat.phase, seat.words));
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

  /** The whole call goes into this meeting (bridge.ts), its agents' voice with it: their own seats there would speak twice. */
  giveWay(callId: string, url: string): void {
    for (const seat of this.seats.values()) if (seat.within === callId && seat.meeting.url === url) void this.drop(seat, 'the whole call I joined it from is in this meeting now and speaks for me there');
  }

  /** This PC was removed from its company (calls/end-here.ts): also a seat still at the door goes, which no call's end reaches. */
  leaveAll(why: string): void { for (const seat of this.seats.values()) void this.drop(seat, why); }

  /** The runtime stops: main closes the windows with the app; these words are for one that goes on. */
  stop(): void {
    this.off();
    for (const seat of this.seats.values()) { seat.over = true; this.release(seat); void this.deps.meeting({ seat: seat.id, do: 'close' }).catch(() => undefined); }
    this.seats.clear();
  }

  private wait(ms: number): Promise<void> { return waited(this.deps, ms); }

  /** An agent's seat; one on its way out is none. */
  private sitting(agentId: string): Seat | undefined {
    const seat = this.seats.get(agentId);
    return seat?.over ? undefined : seat;
  }

  private mine(agentId: string): Seat {
    const seat = this.sitting(agentId);
    if (!seat) throw new WorkforceError('bad_request', 'I am in no outside meeting: join one first.');
    return seat;
  }

  private told(seat: Seat): SeatState {
    const service = meetingName(seat.meeting);
    return { service, phase: seat.phase, text: whyText(seat, service), ...(seat.callId ? { callId: seat.callId, chatId: seat.chatId } : {}), ...(seat.sharing ? { sharing: seat.sharing } : {}) };
  }

  /** Only a WebRTC voice tells the meeting's words from the person's (audio-port/server.ts has the same rule). */
  private needVoice(): VoiceChoice {
    const voice = this.deps.voice();
    const auto = autoEngine(voice?.candidates() ?? []);
    if (!voice || !auto || TRANSPORT[auto] !== 'webrtc') throw new WorkforceError('unavailable', 'A meeting needs a live voice that can be joined to it – ChatGPT Live or GPT-Live – and none is free or set up on this PC (Settings › Calls).');
    return voice;
  }

  private tell(seat: Seat, text: string): void {
    try { seat.later(text); } catch (error) { this.deps.warn('outside meeting: the agent was not told', { seat: seat.id, error: reason(error) }); }
  }

  /** An end the agent did not ask for: it hears why – from `join` while that still waits; not after a removal, no agent works here then. `why`: no phase says it. */
  private async drop(seat: Seat, why?: string): Promise<void> {
    if (seat.over) return;
    if (why) { seat.phase = 'ended'; seat.why = why; }
    const { answered } = seat;
    const stay = this.deps.stay();
    await this.close(seat);
    if (answered && !stay.aborted) this.tell(seat, whyText(seat, meetingName(seat.meeting)));
  }

  /** The seat's life: the door, the voice, until it is over. */
  private async run(seat: Seat, service: string): Promise<void> {
    await visit(this.deps, seat, async () => {
      if (seat.phase !== 'in' || seat.callId) return;
      await this.speak(seat, service);
      seat.ready = true;
      if (seat.answered && !seat.over) this.tell(seat, seatText(service, 'in'));
    });
    await this.drop(seat);
  }

  /** The meeting let it in: its own call starts and the window's connection becomes the call's voice. */
  private async speak(seat: Seat, service: string): Promise<void> {
    const voice = this.needVoice();
    const device: CallDevice = { key: AUDIO_PORT_LEG, name: service };
    const source: AudioSource = `app:${service} meeting`;
    const limits: MeetingSeat = {
      soon: () => { if (!seat.over) this.tell(seat, `In ${PAID_SOON_MS / 60_000} minutes I leave ${service}: ${PAID_END}. Then I can join again.`); },
      ended: (limit) => { void this.drop(seat, LIMIT_ENDS[limit]); },
      goodbye: () => { void this.drop(seat, 'my voice said goodbye there and hung up'); },
    };
    const connect = async (callId: string, renew: boolean) => {
      const { sdp } = await this.deps.meeting({ seat: seat.id, do: 'offer' });
      const answer = await voice.connect(callId, device.key, sdp ?? '', { source, seat: limits, ...(renew ? { renew } : {}) });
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
    seat.off.push(voice.watch(callId, { closed: (why) => { void this.drop(seat, why && why !== 'ended' ? `my voice there ended: ${why}` : MY_CALL_ENDED); } }));
  }

  private release(seat: Seat): void {
    for (const off of seat.off.splice(0)) { try { off(); } catch { /* released */ } }
    if (seat.callId) { try { this.deps.log.end(seat.callId, AUDIO_PORT_LEG); } catch { /* ended */ } }
    seat.abort.abort();
  }

  /** Once: whoever ends it a second time waits for the first. */
  private close(seat: Seat): Promise<void> { return (seat.gone ??= this.shut(seat)); }

  private async shut(seat: Seat): Promise<void> {
    seat.over = true;
    // only a meeting that is itself over gives its voice a silent last turn: else the window would sit in it, listening, for that long
    if (seat.callId && (seat.phase !== 'ended' || seat.why)) this.deps.voice()?.parting.leaves(seat.callId);
    const ask = (what: { do: 'voice'; on: false } | { do: 'unshare' } | { do: 'close' }) => this.deps.meeting({ seat: seat.id, ...what }).catch(() => undefined);
    if (seat.callId) await Promise.all([ask({ do: 'voice', on: false }), ask({ do: 'unshare' })]);
    this.release(seat);
    if (seat.callId) { await this.wait(LAST_WORDS_MS); await this.deps.voice()?.parting.settled(seat.callId); }
    await ask({ do: 'close' });
    if (this.seats.get(seat.agentId) === seat) this.seats.delete(seat.agentId);
  }
}

type VoiceChoice = NonNullable<ReturnType<SeatDeps['voice']>>;
