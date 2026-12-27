// A copied call row can outlive a crash. Only the holding PC knows which agents
// are seated now; only the PC with a connection knows if its person is there.
// Owns: a bounded, on-demand check on an existing company link. Never: dials,
// pushes, enrols, forwards, or shares names, devices, speech or history.

import { HUMAN_ID } from '../../../shared/ids.ts';
import { AUDIO_PORT_LEG, callDevices, callState, isNobodysLeg, type CallRecord } from '../../../shared/model/call.ts';
import { OWNER_ALIAS } from '../../../shared/model/people.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { CEO_LINKS } from '../../devices/mesh-methods.ts';
import { DevicesRepo } from '../../devices/repo.ts';
import { linkOf, rowPerson } from '../../devices/sync/home.ts';
import { fromCompany } from '../../devices/sync/own-room.ts';
import type { CallLog } from '../call-log.ts';
import { callRecordOf, ownerPersonId, personOfPc, thisPc } from '../call-row.ts';
import { callHub } from '../live/hub-of.ts';
import { meetingHere, roomRoster } from './roster.ts';

const METHOD = 'calls.presence';
export interface Check { conversationId: string; callId: string; viewer: string }
export interface Proof { here: boolean; agents?: string[] }

/** No held call means no list, distinct from a running call with no AI. */
export function seated(s: RuntimeServices, log: CallLog, conversationId: string, callId: string): string[] | undefined {
  if (!log.running().some(c => c.callId === callId && c.conversationId === conversationId)) return;
  const state = callHub(s)?.state(callId);
  if (state?.conversationId !== conversationId || state.state !== 'running') return;
  return state.agents.filter(a => a.role === 'in' || a.role === 'listening').map(a => a.agentId);
}

/** For another PC, this is only discovery. Its log must still confirm. */
export function joined(s: RuntimeServices, log: CallLog, conversationId: string, record: CallRecord, pc: string | undefined, id: string): boolean {
  const local = pc === thisPc(s);
  return callDevices(record).some(leg => {
    if (leg.pc !== pc || leg.personId !== id || !leg.participant.startsWith('device:') || isNobodysLeg(leg)) return false;
    const key = leg.participant.slice('device:'.length);
    if (!key || key === AUDIO_PORT_LEG) return false;
    if (key !== 'pc') {
      const device = new DevicesRepo(s.db).get(key);
      if (device && (device.kind === 'pc' || device.status === 'revoked' || device.status === 'pairing'
        || device.revokedAt !== undefined || (device.user !== undefined && personOfPc(device) !== id))) return false;
    }
    return !local || log.live(conversationId, record.id, key);
  });
}

function answer(s: RuntimeServices, log: CallLog, params: unknown, from: string): Proof | null {
  const { conversationId, callId, viewer } = (params ?? {}) as Partial<Check>;
  if (!conversationId || !callId || !viewer || [conversationId, callId, viewer].some(v => typeof v !== 'string' || v.length > 200)) return null;
  const sender = new DevicesRepo(s.db).get(from);
  const link = linkOf(sender);
  if (!sender || !link || link.kind === 'employee' || !s.devices.online(from)) return null;
  const room = meetingHere(s, conversationId);
  if (!room?.agent(viewer)) return null;
  const me = ownerPersonId(s);
  if (link.kind === 'employer') {
    // At a member's seat the employer must never learn about their own meetings.
    if (!fromCompany(s.db, conversationId) || !room.humans.some(m => m.memberId === HUMAN_ID)) return null;
    // A linked employer can confirm its shared room before its user number
    // syncs here. A private room still needs a proven, invited person.
    const ref = rowPerson(s.db, from);
    if (room.access === 'restricted' && (!ref || !room.humans.some(m =>
      (m.memberId === OWNER_ALIAS ? room.settings.ownOf ?? HUMAN_ID : m.memberId) === ref && m.memberId !== HUMAN_ID))) return null;
  } else {
    const roster = roomRoster(s, conversationId, viewer);
    if (![me, personOfPc(sender)].every(id => roster.some(c => c.kind === 'person' && c.id === id))) return null;
  }
  const record = callRecordOf(s, conversationId, callId);
  if (!record || record.id !== callId || callState(record, s.clock.now()) !== 'running') return null;
  const here = joined(s, log, conversationId, record, thisPc(s), me);
  if (record.pc !== thisPc(s)) return here ? { here } : null;
  const agents = seated(s, log, conversationId, callId)?.filter(room.agent);
  return agents ? { here, agents } : null;
}

export function registerPresencePeer(s: RuntimeServices, log: CallLog): void {
  const mesh = s.devices as unknown as { register?: (method: string, handler: (params: unknown, from: string) => Promise<unknown>, kinds: readonly string[]) => void };
  mesh?.register?.(METHOD, async (params, from) => answer(s, log, params, from), CEO_LINKS);
}

export async function confirmAt(s: RuntimeServices, pc: string, check: Check, signal: AbortSignal): Promise<Proof | undefined> {
  try {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(3_000)]);
    const reply = await s.devices.call(pc, METHOD, check, stop, 3_000) as Partial<Proof> | null;
    if (typeof reply?.here !== 'boolean') return;
    if (reply.agents !== undefined && (!Array.isArray(reply.agents) || !reply.agents.every(a => typeof a === 'string'))) return;
    return { here: reply.here, agents: reply.agents };
  } catch { return; } // offline, timed out or too old to confirm
}
