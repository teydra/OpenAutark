// An agent the floor grants speaks in a voice
// session of its own – its "mouth", opened by the person's device (MOUTH → calls.voiceOffer {agentId}) and held in
// entry.voices under the agent's id. Two sessions have no common queue, so code keeps them from talking over each other:
//  - hold: words wait while another session speaks; a mouth's also while the person speaks (it is deaf, it cannot wait for
//    a gap). Held words go one at a time, oldest first; after FLOOR_BID_TTL_MS they stay in the chat only.
//  - first answer wins: an answer that starts while another session speaks (a mouth's also while the person does) is none;
//    the shared voice is cut at the leg, a mouth closes and its words, which nobody heard, wait again.
//  - the person wins: their speech closes a speaking mouth (the shared voice has its engine's own barge-in), and what it
//    was told is not said again.
// A mouth that must stop is closed – a cut, an answer out of turn, a sick one alike: it is deaf, so
// muting it would not end its answer. Otherwise it stays open until a newer grant needs its slot or the call ends – no
// idle close. In quiet mode no mouth is asked.
// Owns: the held words, which session the running answer is on, and asking the device for a mouth. Never: a session's life
// (voice-calls.ts), who speaks (CallAgentState.speaking) or the floor's rules (floor/arbiter.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { FLOOR_BID_TTL_MS } from '../../../shared/model/call-floor.ts';
import { MAX_MOUTHS, MOUTH, SHARED_VOICE, type CallLiveHub, type CallLiveState, type MouthControl } from '../../../shared/model/call-live.ts';
import { quiet } from '../call-row.ts';
import { voiceFor, type CallLive, type LiveEntry } from './hub.ts';

/** A device's offer may arrive after Leave, or the agent may leave while its engine opens.
 * Drop the pending place on the role change itself (even a quick rejoin is a different seat).
 * Check once more before attach: an engine may answer despite abort, or before a roster update emits. */
export function openingMouth(hub: CallLiveHub | undefined, callId: string, agentId: string, here: AbortSignal, cancel: () => void) {
  if (!hub?.state) return; // no live roster in headless calls
  const present = (state?: CallLiveState) => state?.state === 'running' && state.agents.some((agent) =>
    agent.agentId === agentId && (agent.role === 'in' || agent.role === 'listening'));
  const gone = () => new WorkforceError('conflict', 'This agent is no longer in the call.');
  if (!present(hub.state(callId))) throw gone();
  const stop = new AbortController();
  const signal = AbortSignal.any([here, stop.signal]);
  const leave = () => {
    if (stop.signal.aborted) return;
    stop.abort();
    cancel();
  };
  const release = hub.onChange((state) => {
    if (state.callId === callId && !present(state)) leave();
  });
  const checkSeat = () => {
    if (!present(hub.state(callId))) leave();
    if (signal.aborted) throw gone();
  };
  return { signal, checkSeat, release };
}

interface Words { agentId: string; text: string; at: number }
interface Talk {
  /** Words not told yet, oldest first. */
  waiting: Words[];
  /** Per mouth: the words told last that it has not started to say. */
  told: Map<string, Words>;
  /** The session the newest admitted answer is on. */
  on?: string;
}

export class CallMouths {
  private readonly hub: CallLive;
  private readonly talks = new WeakMap<LiveEntry, Talk>();

  constructor(hub: CallLive) {
    this.hub = hub;
  }

  /**
   * The floor gave `agentId` a turn: the device is asked to open its mouth. With every slot taken, the oldest mouth that
   * neither speaks nor has words to say gives up its own; if none can, the shared voice speaks for the agent.
   */
  granted(entry: LiveEntry, agentId: string): void {
    if (agentId === entry.state.lead || entry.voices.has(agentId)) return; // the lead keeps the shared voice and the ear
    if (entry.state.voice?.mode === 'quiet') return; // a quiet call speaks through the shared voice, as without mouths
    const mouths = mouthsOf(entry);
    if (mouths.length >= MAX_MOUTHS) {
      const spare = mouths.find((key) => !this.busy(entry, key));
      if (spare === undefined) return;
      this.shut(entry, spare);
    }
    const event: MouthControl = { type: MOUTH, agentId, open: true };
    quiet(() => this.hub.services().bus.emit('calls.voiceControl', { callId: entry.state.callId, event }), undefined);
  }

  /** Words for `agentId`'s voice (its mouth, else the shared one): told now, or when it is their turn. */
  say(entry: LiveEntry, agentId: string, text: string): void {
    this.talk(entry).waiting.push({ agentId, text, at: this.hub.nowMs() });
    this.free(entry);
  }

  /** Something changed on the floor: the oldest held words whose voice may speak now go out. */
  free(entry: LiveEntry): void {
    const talk = this.talks.get(entry);
    if (!talk?.waiting.length) return;
    const now = this.hub.nowMs();
    talk.waiting = talk.waiting.filter((words) => now - words.at < FLOOR_BID_TTL_MS);
    const at = talk.waiting.findIndex((words) => !this.blocked(entry, keyOf(entry, words.agentId)));
    if (at < 0) return;
    const [words] = talk.waiting.splice(at, 1);
    const key = keyOf(entry, words.agentId);
    if (key !== SHARED_VOICE) talk.told.set(key, words);
    quiet(() => voiceFor(entry, words.agentId)?.tell(words.text), undefined);
  }

  /** The session under `key` starts an answer. False: it is not its turn, and that answer is none. */
  admit(entry: LiveEntry, key: string): boolean {
    const talk = this.talk(entry);
    const words = talk.told.get(key);
    talk.told.delete(key);
    if (!this.blocked(entry, key)) { talk.on = key; return true; }
    if (words) talk.waiting.unshift(words); // before a mouth closes: its end sends them on
    if (key === SHARED_VOICE) quiet(() => entry.voices.get(key)?.interrupt(), undefined);
    else this.shut(entry, key);
    return false;
  }

  /** The person started to speak while `agentId` did: its own mouth closes, and nothing it was told is said again. */
  cut(entry: LiveEntry, agentId: string): void {
    const talk = this.talks.get(entry);
    if (talk?.on !== agentId) return; // it speaks through the shared voice: the engine's barge-in does it
    talk.told.delete(agentId);
    this.shut(entry, agentId);
  }

  /** A deliberate exit: unlike a lost mouth, no queued word should follow it to the shared voice. */
  left(entry: LiveEntry, agentId: string): void {
    const talk = this.talks.get(entry);
    if (talk) {
      talk.waiting = talk.waiting.filter((words) => words.agentId !== agentId);
      talk.told.delete(agentId);
    }
    if (entry.voices.has(agentId)) this.shut(entry, agentId);
  }

  /** A mouth ended (sick, lost, its slot taken, out of turn): what is still to be said of it goes to the shared voice. */
  closed(entry: LiveEntry, key: string): void {
    const talk = this.talks.get(entry);
    const words = talk?.told.get(key);
    talk?.told.delete(key);
    if (words && !entry.closing) talk?.waiting.unshift(words);
    this.free(entry);
  }

  /** Closes the mouth under `key`. A turn it holds ends first, so its end brings nobody else in. */
  private shut(entry: LiveEntry, key: string): void {
    if (this.talks.get(entry)?.on === key) this.hub.setSpeaking(entry, key, false);
    quiet(() => entry.voices.get(key)?.close(), undefined);
  }

  private talk(entry: LiveEntry): Talk {
    const talk = this.talks.get(entry) ?? { waiting: [], told: new Map<string, Words>() };
    this.talks.set(entry, talk);
    return talk;
  }

  /** May the session under `key` not speak now? */
  private blocked(entry: LiveEntry, key: string): boolean {
    if (key !== SHARED_VOICE && entry.state.floor?.person !== undefined) return true;
    const on = this.talks.get(entry)?.on;
    return on !== undefined && on !== key && entry.voices.has(on) && entry.state.agents.some((agent) => agent.speaking);
  }

  /** Does this mouth speak, or have something to say? */
  private busy(entry: LiveEntry, key: string): boolean {
    const talk = this.talks.get(entry);
    const told = talk?.told.get(key);
    return entry.state.agents.some((agent) => agent.agentId === key && agent.speaking)
      || (talk?.waiting.some((words) => words.agentId === key) ?? false)
      || (told !== undefined && this.hub.nowMs() - told.at < FLOOR_BID_TTL_MS);
  }
}

const mouthsOf = (entry: LiveEntry): string[] => [...entry.voices.keys()].filter((key) => key !== SHARED_VOICE);
const keyOf = (entry: LiveEntry, agentId: string): string => (entry.voices.has(agentId) ? agentId : SHARED_VOICE);
