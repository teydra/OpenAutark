// Wires the call's live state – the hub, the Bridge into the agents' turns, the Digest of their work, the voice Stop – into
// the calls (wiring.ts createCalls calls wireLive once the call rows, realtime sessions and rings exist; stopCalls calls
// stopLive). One set per runtime; the hub hears the call log's start and end, the call's chat rows (voice-events.ts
// tapMessages) and its voice session. The call floor grants through the pick path: the agent comes in by 'gate', is
// addressed, and gets a voice of its own (mouths.ts).
// Owns: that wiring and the lookups liveHubOf / liveOf / floorOf. Never: the parts' logic or another package's wiring.

import type { CallLiveHub } from '../../../shared/model/call-live.ts';
import { FLOOR_SETTINGS_DEFAULT } from '../../../shared/model/call-floor.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { realTimers, type Timers } from '../../flow/timers.ts';
import type { CallParts } from '../wiring.ts';
import { Bridge } from './bridge.ts';
import { Digest } from './digest.ts';
import { CallFloor } from '../floor/floor-of.ts';
import { quiet } from '../call-row.ts';
import { CallLive, type CallSource } from './hub.ts';
import { briefed } from './roster.ts';
import { readShown, sight, watchShown } from './shown.ts';
import { followParticipants } from './speakers.ts';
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
  /** A share, a received video or a choice was said or ended: the call's live state takes it (shown.ts). */
  shown(callId: string): void;
  /** Whom an agent sees in the call from now on, all of them by CallShare.device (tool call.look). */
  see(callId: string, agentId: string, devices: readonly string[]): void;
  stop(): void;
}

const lives = new WeakMap<object, Live>();

/** Builds and connects the live parts (tests pass a fake call log, timers and model). */
export function createLive(services: RuntimeServices, log: CallSource, timers: Timers = realTimers, opener?: ChatOpener): Live {
  const hub = new CallLive({ services: () => services, log, timers });
  let made = opener;
  const chats: ChatOpener = (request) => (made ??= createChatOpener(services))(request);
  const bridge = new Bridge({ services: () => services, hub, timers, chats, shares: (callId) => hub.state(callId)?.shares ?? log.shares(callId) });
  const digest = new Digest({ services: () => services, hub, timers });
  const stops = new CallStops({ services: () => services, hub, bridge, timers });
  const warn = (what: string) => (error: unknown) => services.log.warn(`call live: ${what} failed`, { error: String(error) });
  hub.floor = new CallFloor({
    hub, timers,
    mode: () => quiet(() => services.settings.get().calls?.floor?.mode, undefined) ?? FLOOR_SETTINGS_DEFAULT.mode,
    grant: (entry, agentId, about) => {
      const callId = entry.state.callId;
      hub.setRole(callId, agentId, 'in', 'gate', about || 'given the floor');
      if (entry.state.stop) return;
      void bridge.addressed(callId, [agentId]).catch(warn('floor grant'));
      hub.mouths.granted(entry, agentId); // The device opens its own voice while its post is written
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
      briefed(entry); // a brief the roster still owes them is paid by this one (roster.ts)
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
  const eyes = sight(services, hub, log, timers);
  const unpeople = followParticipants(hub); // the voices hear who is in (the transcript's names, speakers.ts)
  return {
    hub, bridge, stops, digest,
    shown: (callId) => readShown(services, hub, log, callId),
    see: eyes.see,
    stop: () => { untap(); unshown(); eyes.stop(); unpeople(); digest.stop(); bridge.stop(); hub.stop(); },
  };
}

/** Starts the live parts for this runtime. */
export function wireLive(services: RuntimeServices, calls: CallParts): void {
  if (lives.has(services)) return;
  try { lives.set(services, createLive(services, calls.log, realTimers)); } catch (error) {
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

/** All live parts (the call.say tool, the calls.* RPC, the "## Live call" section). */
export function liveOf(services: object): Live | undefined {
  return lives.get(services);
}

/** Tests: a runtime's live parts built by createLive, found as liveOf finds them. */
export function setLive(services: object, live: Live | undefined): void {
  if (live) lives.set(services, live); else lives.delete(services);
}
