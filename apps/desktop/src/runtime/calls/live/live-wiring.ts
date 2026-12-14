// Calls rebuilt (workspace DESIGN.md 07.12.2026 §5.1, package P2): wires the call's live state – the hub, the Bridge into
// the agents' turns, the Digest of their work, the voice Stop – into today's calls (runtime/calls/wiring.ts createCalls
// calls wireLive once the call rows, the realtime sessions, the talker and the rings exist; stopCalls calls stopLive).
// One set per runtime; the hub hears the call log's start and end, the call's chat rows (voice-events.ts tapMessages)
// and – once P4 attaches one – its voice session. The call floor (calls/floor, F1) grants through today's pick path: the
// agent comes in by 'gate' and is addressed, as a name said brings it in (gate-wiring.ts), and is asked a voice of its
// own (mouths.ts, F3); where the free voice is the call's voice, it speaks that turn itself (talker.ts turn).
// Owns: that wiring and the lookups liveHubOf / liveOf / floorOf. Never: the parts' logic or another package's wiring.

import type { CallLiveHub } from '../../../shared/model/call-live.ts';
import { FLOOR_SETTINGS_DEFAULT } from '../../../shared/model/call-floor.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import type { CallTalker } from '../talker.ts';
import type { CallParts } from '../wiring.ts';
import { voiceUsesTalker } from '../voice/wiring.ts';
import { Bridge } from './bridge.ts';
import { Digest } from './digest.ts';
import { CallFloor } from '../floor/floor-of.ts';
import { quiet } from '../call-row.ts';
import { CallLive, type CallSource } from './hub.ts';
import { readShown, watchShown } from './shown.ts';
import { CallStops } from './stop.ts';
import { briefText, voiceBrief } from './voice-context.ts';
import { createChatOpener, type ChatOpener } from '../../decision/engine-runner.ts';
import { tapMessages } from './voice-events.ts';
import { voiceTool } from './voice-tools.ts';

/** The live parts of one runtime. */
export interface Live {
  hub: CallLive;
  bridge: Bridge;
  stops: CallStops;
  digest: Digest;
  /** A share was said or ended on a leg: the call's live state takes it (shown.ts). */
  shown(callId: string): void;
  stop(): void;
}

const lives = new WeakMap<object, Live>();

/** Builds and connects the live parts (tests pass a fake call log, timers and model). */
export function createLive(services: RuntimeServices, log: CallSource, timers: Timers = realTimers, talkerEnds?: (callId: string) => boolean, opener?: ChatOpener, talker?: Pick<CallTalker, 'turn'>): Live {
  const hub = new CallLive({ services: () => services, log, timers });
  let made = opener;
  const chats: ChatOpener = (request) => (made ??= createChatOpener(services))(request);
  const bridge = new Bridge({ services: () => services, hub, timers, chats, shares: (callId) => log.shares(callId), talkerEnds: talkerEnds ?? ((callId) => voiceUsesTalker(services, callId)) });
  const digest = new Digest({ services: () => services, hub, timers });
  const stops = new CallStops({ services: () => services, hub, bridge, timers, rules: (entry, key) => briefText(voiceBrief(hub, entry, key, digest)) });
  const warn = (what: string) => (error: unknown) => services.log.warn(`call live: ${what} failed`, { error: String(error) });
  hub.floor = new CallFloor({
    hub, timers,
    mode: () => quiet(() => services.settings.get().calls?.floor?.mode, undefined) ?? FLOOR_SETTINGS_DEFAULT.mode,
    grant: (entry, agentId, about) => {
      const callId = entry.state.callId;
      hub.setRole(callId, agentId, 'in', 'gate', about || 'given the floor');
      if (entry.state.stop) return;
      // the free voice is the call's mouth: it speaks the granted turn itself – a woken agent beside it would say it twice
      const free = !entry.state.voice || entry.state.voice.engine === 'talker';
      if (free && talker?.turn(entry.state.conversationId, callId)) return;
      void bridge.addressed(callId, [agentId]).catch(warn('floor grant'));
      hub.mouths.granted(entry, agentId); // F3: the device opens its own voice while its post is written
    },
  });
  hub.parts = {
    utterance: (entry) => bridge.utterance(entry),
    answered: (entry) => bridge.answered(entry),
    delegated: (entry, agentId, text, mode) => { void bridge.voiceRead(entry.state.callId, agentId, text, mode).catch(warn('hand-over')); },
    stop: (entry, by) => { void stops.stop(entry, by).catch(warn('stop')); },
    resume: (entry, how, note) => { stops.resume(entry, how, note); },
    brief: (entry, key, as) => voiceBrief(hub, entry, key, digest, as),
    roles: (entry) => {
      const callId = entry.state.callId;
      for (const [key, session] of entry.voices) { // every voice of the call: its whole text again, built as at its start
        try {
          session.redirect(briefText(voiceBrief(hub, entry, key, digest))); // logged by the send itself ('call voice send')
        } catch (error) { services.log.warn('call voice instructions not sent', { callId, error: String(error) }); }
      }
    },
    // The stop first: what it decided for its agents, the end's verdict leaves alone.
    ended: (entry, handOver) => { const decided = stops.ended(entry, handOver); bridge.end(entry, handOver, decided); },
    toolCall: (entry, name, args) => voiceTool({ hub, bridge, stops, digest }, entry, name, args),
  };
  const untap = tapMessages(hub, () => services);
  const unshown = watchShown(services, hub, log);
  return {
    hub, bridge, stops, digest,
    shown: (callId) => readShown(hub, log, callId),
    stop: () => { untap(); unshown(); digest.stop(); bridge.stop(); hub.stop(); },
  };
}

/** Starts the live parts for this runtime. */
export function wireLive(services: RuntimeServices, calls: CallParts): void {
  if (lives.has(services)) return;
  try { lives.set(services, createLive(services, calls.log, realTimers, undefined, undefined, calls.talker)); } catch (error) {
    services.log.warn('call live parts did not start', { error: String(error) });
  }
}

/** Shutdown of the live parts. */
export function stopLive(services: object): void {
  lives.get(services)?.stop();
  lives.delete(services);
}

/** The runtime's call hub (P3's Gate and tools, P4's voice calls reach it here), or undefined (tests, headless). */
export function liveHubOf(services: object): CallLiveHub | undefined {
  return lives.get(services)?.hub;
}

/** The runtime's call floors (the gate's names, F2's listener pass and the screens' taps reach them here), or undefined. */
export function floorOf(services: object): CallFloor | undefined {
  return lives.get(services)?.hub.floor;
}

/** All live parts (the call.say tool, the calls.* RPC, the "## Live call" section, the talker's hand-over). */
export function liveOf(services: object): Live | undefined {
  return lives.get(services);
}

/** Tests: a runtime's live parts built by createLive, found as liveOf finds them. */
export function setLive(services: object, live: Live | undefined): void {
  if (live) lives.set(services, live); else lives.delete(services);
}
