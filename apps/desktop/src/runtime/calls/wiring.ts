// Composition of calls (compose/services.ts calls createCalls once the accounts, catalog and chats exist): the call rows
// (call-log.ts – one value per call in its chat), the realtime sessions over `ws` (realtime/session.ts), the call voice as
// one kept conversation per call on the helper lane (talker.ts with decision/engine-runner.ts createChatOpener; the end of
// a call reaches it through CallLog.onEnd), an agent's rings (ring.ts, B-081) and the lookups the RPC handlers, the
// chat.call tool and the context fold use (callLogOf, realtimeOf, talkerOf, ringsOf, inLiveCall); Team-Call 21.11.2026: the
// mesh method between people's PCs (call-peer.ts). A call otherwise runs on the device (shared/voice/conversation.ts).
// Shutdown: stopCalls (compose/lifecycle.ts); start-up: endCallsLeftOpen (main.ts reconciliation, after the sync listens).
// Calls rebuilt (workspace DESIGN.md 07.12.2026 §6): createCalls hands today's objects (CallParts) to the new wirings –
// live/live-wiring.ts, live/gate-wiring.ts, voice/wiring.ts, audio-port/wiring.ts –, and stopCalls stops them first.
// Owns: that wiring. Never: provider protocol.

import WebSocket from 'ws';
import { WorkforceError } from '../../shared/errors.ts';
import type { RuntimeServices } from '../contracts.ts';
import { createChatOpener, type ChatOpener } from '../decision/engine-runner.ts';
import type { PushFetch } from '../pwa/push.ts';
import { CallLog } from './call-log.ts';
import { registerCallPeer } from './call-peer.ts';
import type { EngineSocket, SocketFactory } from './realtime/engine.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { RealtimeCalls } from './realtime/session.ts';
import { Rings } from './ring.ts';
import { CallTalker } from './talker.ts';
import { stopAudioPort, wireAudioPort } from './audio-port/wiring.ts';
import { stopMeetSeats } from './meet/meet-place.ts';
import { clearStaleSeats } from './meet/seat-browser.ts';
import { stopGate, wireGate } from './live/gate-wiring.ts';
import { stopLive, wireLive } from './live/live-wiring.ts';
import { stopVoice, voiceCallsOf, wireVoice } from './voice/wiring.ts';

/** A ws client socket to the provider (no redirects, bounded frames). */
export const wsConnect: SocketFactory = (url, headers) => new WebSocket(url, { headers, followRedirects: false, maxPayload: 4 * 1024 * 1024 }) as unknown as EngineSocket;

const logs = new WeakMap<object, CallLog>();
const realtimes = new WeakMap<object, RealtimeCalls>();
const talkers = new WeakMap<object, CallTalker>();
const rings = new WeakMap<object, Rings>();

/** Today's call objects of one runtime – what the rebuilt calls' wirings (live, gate, voice, audio port) plug into. */
export interface CallParts { log: CallLog; realtime: RealtimeCalls; talker: CallTalker; rings: Rings }

export function createCalls(services: RuntimeServices, options: { connect?: SocketFactory; timers?: Timers; voice?: ChatOpener; fetch?: PushFetch } = {}): CallParts {
  const log = new CallLog(() => services);
  const realtime = new RealtimeCalls({ services: () => services, log, connect: options.connect ?? wsConnect, timers: options.timers ?? realTimers, voices: () => voiceCallsOf(services) });
  // Calls rebuilt: the talker's voice joins the call's one voice seam (voice/voice-calls.ts holdTalker) whenever it holds a call;
  // the voice's session opens with the call (decision 7.1) only when the talker is its voice – VoiceCalls decides that on the call's start.
  const talker = new CallTalker({ services: () => services, voice: options.voice ?? createChatOpener(services), calls: log, opened: (conversationId, callId) => voiceCallsOf(services)?.holdTalker(conversationId, callId) });
  log.onEnd((conversationId, callId, handOver) => talker.ended(conversationId, callId, handOver)); // the voice's last act (decision 8.4)
  registerCallPeer(services); // Team-Call: join notes and WebRTC signals between people's PCs
  const ring = new Rings({ services: () => services, log, timers: options.timers ?? realTimers, fetch: options.fetch });
  log.listed = (conversationId) => ring.current(conversationId); // call-door.ts: one running call per chat
  logs.set(services, log);
  realtimes.set(services, realtime);
  talkers.set(services, talker);
  rings.set(services, ring);
  const parts: CallParts = { log, realtime, talker, rings: ring };
  if (services.paths?.data) clearStaleSeats(services.paths.data); // F4: a crash leaves a seat's browser profile behind
  // Calls rebuilt (DESIGN 07.12.2026 §6): live state (P2), Gate and rings (P3), voice engines (P4), Audio Port (P4)
  wireLive(services, parts);
  wireGate(services, parts);
  wireVoice(services, parts);
  wireAudioPort(services, parts);
  return parts;
}

/** The runtime's call rows, or undefined (tests, headless setups). */
export const callLogOf = (services: object): CallLog | undefined => logs.get(services);

/** The runtime's call talker, or undefined (tests, headless setups). */
export const talkerOf = (services: object): CallTalker | undefined => talkers.get(services);

/** B-081: the runtime's rings (chat.call, calls.decline/live), or undefined (tests, headless setups). */
export const ringsOf = (services: object): Rings | undefined => rings.get(services);

/**
 * KI-Runde 17.11.2026: whether this agent is in a call running on this PC right now (CallLog.inCall). The context fold
 * has no part in the agent's own fold (context/ledger/fold.ts); without a call log there is no call either.
 */
export const inLiveCall = (services: object, agentId: string): boolean => logs.get(services)?.inCall(agentId) ?? false;

/** Start-up reconciliation: the calls this PC left open end now, so their end travels to the other PCs. Returns how many. */
export function endCallsLeftOpen(services: object): number {
  return logs.get(services)?.endLeftOpen() ?? 0;
}

export function realtimeOf(services: object): RealtimeCalls {
  const realtime = realtimes.get(services);
  if (!realtime) throw new WorkforceError('unavailable', 'Realtime voice is not available in this runtime.');
  return realtime;
}

/** Shutdown: realtime sessions close, the talker's unanswered lines go to the agent, open calls end at the next start. */
export function stopCalls(services: object): void {
  void stopMeetSeats(services); // F4: a seat leaves its meeting and closes its browser with the runtime
  stopAudioPort(services);
  stopVoice(services);
  stopGate(services);
  stopLive(services);
  realtimes.get(services)?.stop();
  rings.get(services)?.stop();
  rings.delete(services);
  logs.get(services)?.stop();
  logs.delete(services);
  realtimes.delete(services);
  talkers.get(services)?.stop();
  talkers.delete(services);
}
