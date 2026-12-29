// Composition of calls (createCalls, once accounts, catalog and chats exist): the call rows (call-log.ts), the realtime
// sessions over `ws`, an agent's rings (ring.ts), the lookups the RPC handlers and chat.call use (callLogOf, realtimeOf,
// ringsOf) and the mesh method between people's PCs (call-peer.ts). createCalls hands its objects (CallParts) to the live,
// gate, voice and audio-port wirings; stopCalls stops them first.
// Shutdown: stopCalls; start-up: endCallsLeftOpen and finishRecordings (after the sync listens); this device was removed: endHere (reached through end-here.ts).
// Owns: that wiring. Never: provider protocol.

import WebSocket from 'ws';
import { WorkforceError } from '../../shared/errors.ts';
import type { RuntimeServices } from '../contracts.ts';
import { createChatOpener, type ChatOpener } from '../decision/engine-runner.ts';
import type { PushFetch } from '../pwa/push.ts';
import { removedHere } from '../devices/removed-here.ts';
import { diskFree } from '../voice/local/download.ts';
import { CallLog } from './call-log.ts';
import { watchEmpty } from './empty-call.ts';
import { bindCallsEnd } from './end-here.ts';
import { registerAgentLeave } from './live/agent-leave.ts';
import { registerRoomPeer } from './topics/peer.ts';
import { registerTransferPeer } from './topics/transfer.ts';
import { watchRooms } from './topics/room.ts';
import { registerMeetingStart } from './meeting-start.ts';
import { registerCallPeer } from './call-peer.ts';
import { confirmedPresence } from './topics/presence.ts';
import { registerPresencePeer } from './topics/presence-peer.ts';
import { registerPeerLook } from './linked-look.ts';
import { watchStarts } from './start-notice.ts';
import { registerSeatPresence } from './topics/presence-seat.ts';
import type { EngineSocket, SocketFactory } from './realtime/engine.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { RealtimeCalls } from './realtime/session.ts';
import { Recordings } from './recording.ts';
import { Rings } from './ring.ts';
import { stopAudioPort, wireAudioPort } from './audio-port/wiring.ts';
import { outsideSeatsOf, stopOutside, wireOutside } from './outside/wiring.ts';
import { stopMeetingRelay, wireMeetingRelay } from './relay/relay-wiring.ts';
import { stopPictures, wirePictures } from './pictures.ts';
import { endPhoneCall, stopPhone, wirePhone } from './phone-wiring.ts';
import { stopGate, wireGate } from './live/gate-wiring.ts';
import { stopStandIn } from './spoken-stand-in.ts';
import { appCallsOf, stopAppCalls } from './app/meetings.ts';
import { AppCallTalk } from './app/talk.ts';
import { liveHubOf, stopLive, wireLive } from './live/live-wiring.ts';
import { stopVoice, voiceCallsOf, wireVoice } from './voice/wiring.ts';

/** A ws client socket to the provider (no redirects, bounded frames). */
export const wsConnect: SocketFactory = (url, headers) => new WebSocket(url, { headers, followRedirects: false, maxPayload: 4 * 1024 * 1024 }) as unknown as EngineSocket;

const logs = new WeakMap<object, CallLog>();
const watches = new WeakMap<object, () => void>();
const realtimes = new WeakMap<object, RealtimeCalls>();
const rings = new WeakMap<object, Rings>();
const recordings = new WeakMap<object, Recordings>();

/** The call objects of one runtime that the live, gate, voice and audio-port wirings plug into. */
export interface CallParts { log: CallLog; realtime: RealtimeCalls; rings: Rings }

export function createCalls(services: RuntimeServices, options: { connect?: SocketFactory; timers?: Timers; fetch?: PushFetch } = {}): CallParts {
  const log = new CallLog(() => services, options.timers ?? realTimers);
  const emptied = watchEmpty(services, log, options.timers ?? realTimers); // 5.1.33: a call whose last device is on a PC that is gone
  const started = watchStarts(services, options.timers ?? realTimers); // the silent "Meeting started" notice
  const rooms = watchRooms(services, log);
  watches.set(services, () => { emptied(); rooms(); started(); });
  const realtime = new RealtimeCalls({ services: () => services, log, timers: options.timers ?? realTimers, voices: () => voiceCallsOf(services) });
  registerAgentLeave(services);
  registerRoomPeer(services);
  registerTransferPeer(services, log);
  registerMeetingStart(services, log);
  registerCallPeer(services, log); // Team-Call: join notes and WebRTC signals between people's PCs
  registerPresencePeer(services, log);
  registerPeerLook(services, log); // call.look at a linked member's camera or screen
  registerSeatPresence(services, confirmedPresence); // a company agent on a member's PC
  const ring = new Rings({ services: () => services, log, timers: options.timers ?? realTimers, fetch: options.fetch });
  log.listed = (conversationId) => ring.current(conversationId); // call-door.ts: one running call per chat
  log.chatOf = (callId) => ring.chatOf(callId); // a phone hangs up a call another PC holds (CallLog.hangUp)
  logs.set(services, log);
  realtimes.set(services, realtime);
  rings.set(services, ring);
  let opener: ChatOpener | undefined;
  const record = (): void => {
    recordings.get(services)?.close();
    recordings.set(services, new Recordings({ services: () => services, log, timers: options.timers ?? realTimers, free: diskFree, open: (request) => (opener ??= createChatOpener(services))(request) }));
  };
  record();
  bindCallsEnd(services, (why) => endHere(services, why, record));
  const parts: CallParts = { log, realtime, rings: ring };
  wireLive(services, parts);
  wireGate(services, parts);
  wireVoice(services, parts);
  wireAudioPort(services, parts);
  wireOutside(services, parts); // 19.12.2026: an agent's seat in a Meet, Teams or Zoom meeting
  wireMeetingRelay(services, { log, rings: ring }); // 22.12.2026: a PC of the company passes a meeting's sound and pictures on
  wirePictures(services, parts); // 22.12.2026: what an agent shows of itself in the call (call.show)
  wirePhone(services, options.connect ?? wsConnect); // 3.1.161: the AI answers the person's phone calls (phone-wiring.ts)
  appCallsOf(services, options.timers ?? realTimers) // calls a phone reports, as meetings (app/): closes those left open
    .talkThrough(new AppCallTalk({ services: () => services, log, realtime, voice: () => voiceCallsOf(services), seat: (callId, agentId) => liveHubOf(services)?.setRole(callId, agentId, 'in', 'start') })); // the owner's AI on one of them
  return parts;
}

/** The runtime's call rows, or undefined (tests, headless setups). */
export const callLogOf = (services: object): CallLog | undefined => logs.get(services);

/** The runtime's rings (chat.call, calls.decline/live), or undefined (tests, headless setups). */
export const ringsOf = (services: object): Rings | undefined => rings.get(services);

/** The recordings of this runtime's calls (calls.recordStart and its kin), or undefined (tests, headless setups). */
export const recordingsOf = (services: object): Recordings | undefined => recordings.get(services);

/** Start-up: a recording a crash, a stop or a removal cut off comes into its chat with what was kept. Returns how many; while this device is removed from the company none, and they stay on its disk. */
export const finishRecordings = async (services: Pick<RuntimeServices, 'db'>): Promise<number> => (removedHere(services.db) ? 0 : await recordings.get(services)?.finishLeftOver()) ?? 0;

/** Start-up reconciliation: the calls this PC left open end now, so their end travels to the other PCs. Returns how many. */
export function endCallsLeftOpen(services: object): number {
  return logs.get(services)?.endLeftOpen() ?? 0;
}

/**
 * This device was removed from its company (company/removed.ts): every call it is in ends, with `why` for its voice, and so do
 * the phone call it answers, a seat at the door of an outside meeting and what rings here. The voice goes first, so it takes no
 * silent last turn: that would hand work to an agent that does not run here any more. A call hung up just before is no longer in
 * the log, but its voice still waits for its last words: it ends too. A device's realtime session that has only begun has no voice
 * in a call yet: the sessions end by their own list. Each end is a step of its own: one that fails keeps no other call open. The
 * recordings stop before the calls (`record` puts a fresh recorder in place, for a rejoin): their sound stays on this device as
 * at a shutdown, and nothing of it is heard, posted or summed up.
 */
function endHere(services: RuntimeServices, why: string, record: () => void): void {
  const end = (what: string, run: () => void) => { try { run(); } catch (error) { services.log.warn('call did not end', { what, error: String(error) }); } };
  end('recordings', record);
  end('phone', () => endPhoneCall(services, why));
  const log = logs.get(services);
  const voices = voiceCallsOf(services);
  for (const callId of new Set([...(log?.here() ?? []), ...(voices?.withVoice() ?? [])])) {
    end(`voice of ${callId}`, () => voices?.end(callId, why));
    end(callId, () => log?.end(callId));
  }
  end('realtime sessions', () => realtimes.get(services)?.stop(why));
  end('outside meetings', () => outsideSeatsOf(services)?.leaveAll(why));
  end('rings', () => rings.get(services)?.endHere());
}

export function realtimeOf(services: object): RealtimeCalls {
  const realtime = realtimes.get(services);
  if (!realtime) throw new WorkforceError('unavailable', 'Realtime voice is not available in this runtime.');
  return realtime;
}

/** Shutdown: realtime sessions close, open calls end at the next start. */
export function stopCalls(services: object): void {
  recordings.get(services)?.close();
  recordings.delete(services);
  stopPhone(services);
  stopAppCalls(services);
  stopAudioPort(services);
  stopOutside(services);
  stopMeetingRelay(services);
  stopPictures(services);
  stopVoice(services);
  stopGate(services);
  stopStandIn(services);
  stopLive(services);
  realtimes.get(services)?.stop();
  rings.get(services)?.stop();
  rings.delete(services);
  watches.get(services)?.();
  watches.delete(services);
  logs.get(services)?.stop();
  logs.delete(services);
  realtimes.delete(services);
}
