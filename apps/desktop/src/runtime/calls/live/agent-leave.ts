// An agent steps back from its own call seat, on the PC with the live hub. The synced row
// locates the call; it never grants a seat. A linked PC gets one receipt to redeem on the
// agent's home PC, while the verified turn is still making this request. No forwarded tool,
// choice of another agent, retry on a new session, or right to end the room comes with it.
// Owns: this handoff and applying it. Never: voices, admission or the host's decision.

import { randomUUID } from 'node:crypto';
import { SHARED_VOICE } from '../../../shared/model/call-live.ts';
import { callState } from '../../../shared/model/call.ts';
import type { RuntimeServices } from '../../contracts.ts';
import type { DeviceMesh } from '../../devices/mesh.ts';
import { whileHere } from '../../devices/removed-here.ts';
import { isOwnPc } from '../../devices/sync/home.ts';
import { pcLeft, takesPart } from '../call-peer.ts';
import { callRecordOf, thisPc } from '../call-row.ts';
import { requestRoomEnd } from '../topics/end-room.ts';
import { voiceCallsOf } from '../voice/wiring.ts';
import { mayJoin } from './calls-chat.ts';
import { callHub } from './hub-of.ts';
import { liveOf } from './live-wiring.ts';

export const LEAVE_ACTIONS = ['out', 'listening', 'request-end-for-everyone'] as const;
export type LeaveAction = typeof LEAVE_ACTIONS[number];
export const NOTE_MAX = 200;
interface Leave { conversationId: string; callId: string; agentId: string; to: LeaveAction; note?: string }
type Result = 'out' | 'listening' | 'requested' | 'declined' | 'knocking' | 'absent' | 'denied' | 'unknown';

/** The hub may still hold a closing call for the last transcript. Only the current one counts. */
export function leaveHere(s: RuntimeServices, { conversationId, callId, agentId, to, note }: Leave): Result {
  const hub = callHub(s), call = hub?.byChat(conversationId);
  if (!hub || !call || call.callId !== callId || call.state !== 'running') return 'absent';
  const role = call.agents.find((a) => a.agentId === agentId)?.role;
  if (!role || role === 'out') return 'absent';
  if (to === 'request-end-for-everyone') {
    return role !== 'knocking' && requestRoomEnd(s, conversationId, callId, agentId) ? 'requested' : 'declined';
  }
  // Withdrawing a knock is fine; knocking does not give access to the transcript.
  if (role === 'knocking' && to === 'listening' && mayJoin(s, call, agentId, `agent:${agentId}`, to)) return 'knocking';
  const live = liveOf(s)?.hub, entry = live?.entry(callId);
  const spoke = entry?.voices.has(SHARED_VOICE) && live?.speaker(entry) === agentId;
  const state = hub.setRole(callId, agentId, to, `agent:${agentId}`, note);
  if (state.agents.find((a) => a.agentId === agentId)?.role !== to) return 'denied';
  if (to === 'out' && !state.agents.some((a) => a.role === 'in') && (spoke || state.agents.every((a) => a.role === 'out'))) {
    voiceCallsOf(s)?.agentsLeft(state, agentId, Boolean(note));
  }
  return to;
}

const METHOD = 'calls.agentLeave';
type Claim = Leave & { startedAt: number };
const receipts = new WeakMap<RuntimeServices, Map<string, (from: string) => Claim | undefined>>();

function linked(s: RuntimeServices, pc: string): boolean {
  return isOwnPc(s.db, pc) && !pcLeft(s, pc) && s.devices.online(pc);
}

function current(s: RuntimeServices, ask: Leave, pc: string) {
  const row = callRecordOf(s, ask.conversationId, ask.callId);
  return row && row.pc === pc && callState(row, s.clock.now()) === 'running' ? row : undefined;
}

/** Ask just the PC holding this call. No acknowledgement is not proof of departure. */
export async function leaveAway(s: RuntimeServices, ask: Leave, verified: () => boolean, signal: AbortSignal): Promise<Result> {
  const row = callRecordOf(s, ask.conversationId, ask.callId), pc = row?.pc, here = whileHere(s.db);
  const pending = receipts.get(s);
  const mine = () => {
    const agent = s.org.get(ask.agentId);
    return verified() && agent && (!agent.deviceId || agent.deviceId === thisPc(s));
  };
  if (!pending || !pc || !row || !linked(s, pc) || signal.aborted || here.aborted || !mine()) return 'denied';
  if (callState(row, s.clock.now()) !== 'running') return 'absent';
  const id = randomUUID();
  pending.set(id, (from) => {
    if (from !== pc || signal.aborted || here.aborted || !mine() || current(s, ask, pc)?.startedAt !== row.startedAt) return;
    return { ...ask, startedAt: row.startedAt };
  });
  try {
    const result = await s.devices.call(pc, METHOD, { id }, signal, 6_000);
    if (pending.has(id) || here.aborted) return 'unknown';
    if (result === 'denied' || result === 'declined' || result === 'knocking' || result === 'absent') return result;
    const expected = ask.to === 'request-end-for-everyone' ? 'requested' : ask.to;
    return result === expected ? expected : 'unknown';
  } catch { return 'unknown'; }
  finally { pending.delete(id); }
}

/** Only another linked PC of this person. The agent's home and the seat are checked
 * here after the round trip, not taken from a tool argument or a stale display roster. */
export function registerAgentLeave(s: RuntimeServices): void {
  const mesh = s.devices as Partial<DeviceMesh> | undefined;
  if (typeof mesh?.register !== 'function') return;
  const pending = new Map<string, (from: string) => Claim | undefined>();
  receipts.set(s, pending);
  mesh.register(METHOD, async (params, from, signal) => {
    const { id, redeem } = (params ?? {}) as { id?: unknown; redeem?: unknown };
    const here = whileHere(s.db);
    if (typeof id !== 'string' || id.length !== 36 || here.aborted || signal.aborted || !linked(s, from)) return 'denied';
    if (redeem === true) {
      const claim = pending.get(id)?.(from);
      if (claim) pending.delete(id);
      return claim ?? null;
    }
    const ask = await s.devices.call(from, METHOD, { id, redeem: true }, signal, 3_000) as Claim | null;
    if (!ask || here.aborted || signal.aborted || !linked(s, from) || typeof ask.agentId !== 'string'
      || typeof ask.callId !== 'string' || typeof ask.conversationId !== 'string' || !Number.isFinite(ask.startedAt)
      || !LEAVE_ACTIONS.includes(ask.to) || (ask.note !== undefined && (typeof ask.note !== 'string' || ask.note.length > NOTE_MAX))) return 'denied';
    const agent = s.org.get(ask.agentId), pc = thisPc(s);
    if (!agent || agent.archivedAt !== undefined || agent.deviceId !== from || !takesPart(s, ask.conversationId, from)) return 'denied';
    if (!pc || current(s, ask, pc)?.startedAt !== ask.startedAt || callHub(s)?.state(ask.callId)?.startedAt !== ask.startedAt) return 'absent';
    return leaveHere(s, ask);
  }, ['ceo']);
}
