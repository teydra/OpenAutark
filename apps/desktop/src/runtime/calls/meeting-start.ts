// A member's own system rows never sync to the company. For a meeting from there, a Join without a call id
// asks that PC to choose the one row synchronously with its own Join. Only the id travels back here: the
// actual row must come through ordinary membership-filtered sync, and the device joins by the usual note.
// Owns: this rendezvous, its two admission checks and replacing the empty holder on the first local Join.
// Never: sends a row, joins someone by the request alone or starts media.

import { WorkforceError } from '../../shared/errors.ts';
import { callHolder, callRecord, callState, type CallDevice, type CallRecord } from '../../shared/model/call.ts';
import { roomEntry } from '../../shared/model/room-topics.ts';
import { isMeeting } from '../../shared/model/meeting.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { removedHere, whileHere } from '../devices/removed-here.ts';
import { links } from '../devices/sync/home.ts';
import { meetingFromEmployer } from '../devices/sync/employee.ts';
import { realTimers } from '../flow/timers.ts';
import { admit } from './call-door.ts';
import type { CallLog } from './call-log.ts';
import { pcLeft } from './call-peer.ts';
import type { Attached } from './call-attach.ts';
import { replaced, type Member, type OpenCall } from './call-members.ts';
import { callRecordOf, takenRow, thisPc, writeCallRow } from './call-row.ts';
import { personMayJoin } from './live/calls-chat.ts';

const METHOD = 'calls.meeting';
const missing = () => new WorkforceError('unavailable', 'Could not join the meeting on the company PC. Try again.');
const refused = () => new WorkforceError('forbidden', 'This meeting is not open to this device.');

// In an Ask meeting there is no one to approve a request until the host joins. Never create an
// empty holder or add a member on a start request. After approval Join names the exact running call.
function requireDirect(chat: Parameters<typeof roomEntry>[0]): void {
  if (roomEntry(chat) === 'ask') throw new WorkforceError('forbidden', 'Wait for the host to start this meeting, then ask to join.');
}

/** Company end: the caller speaks only for the person of the link. No device or person supplied by the caller. */
export function reserveMeeting(s: RuntimeServices, log: CallLog, params: unknown, from: string): string {
  const { conversationId, chatRef } = (params ?? {}) as { conversationId?: unknown; chatRef?: unknown };
  if (typeof conversationId !== 'string' || !conversationId || conversationId.length > 128 ||
      typeof chatRef !== 'string' || !chatRef || chatRef.length > 128) throw refused();
  const link = links(s.db).find(({ record }) => record.id === from)?.link;
  if (link?.kind !== 'employee' || s.people?.get(link.personId)?.status !== 'active' || !thisPc(s) || removedHere(s.db) || pcLeft(s, from)) throw refused();
  const chat = s.chats.get(conversationId);
  if (!chat || chat.archivedAt !== undefined || chat.chatRef !== chatRef || !isMeeting(chat.settings)) throw refused();
  requireDirect(chat);
  if (personMayJoin(s, conversationId, link.personId)) throw refused();
  return log.reserve(conversationId);
}

export function registerMeetingStart(s: RuntimeServices, log: CallLog): void {
  const mesh = s.devices as unknown as { register?: (method: string, handler: (params: unknown, from: string) => Promise<unknown>, kinds: string[]) => void } | undefined;
  mesh?.register?.(METHOD, async (params, from) => reserveMeeting(s, log, params, from), ['employee']);
}

/** The first real Join here can run the call's voice just as if this PC had started it. Keep the notes,
 * remote legs and live parts of the same call. The placeholder is not a device left listening beside it. */
export function claimMeeting(s: RuntimeServices, call: OpenCall, record: CallRecord, device: CallDevice, connect: () => Member): Attached | undefined {
  if (!device.personId || !record.holderOut || record.participant !== 'device:meeting' || call.holder.device.key !== 'meeting') return;
  const holder = callHolder({ pc: thisPc(s), participant: `device:${device.key}` });
  const next = takenRow(s, record, device, holder, undefined, undefined);
  const old = call.holder;
  call.holder = connect();
  if (!writeCallRow(s, call.rowId, () => next)) {
    call.holder.off();
    call.holder = old;
    throw missing();
  }
  old.off();
  call.joined = replaced(call.joined, call.holder);
  return { kind: 'take', callId: call.id, holder, taken: { callId: call.id, holder, answered: false, record: next } };
}

export function companyMeeting(s: RuntimeServices, conversationId: string): string | undefined {
  const chat = s.chats.get(conversationId);
  if (!chat?.settings || !isMeeting(chat.settings)) return;
  const pc = meetingFromEmployer(s.db, conversationId);
  if (pc && (pcLeft(s, pc) || !links(s.db).some(({ record, link }) => record.id === pc && link.kind === 'employer'))) throw missing();
  return pc;
}

/** No await for local calls: the lookup and creation on the writing PC stay one operation. */
export function meetingAtCompany(s: RuntimeServices, conversationId: string, connection?: AbortSignal) {
  const pc = companyMeeting(s, conversationId);
  if (!pc) return;
  const stay = whileHere(s.db);
  const signal = connection ? AbortSignal.any([stay, connection]) : stay;
  const chat = s.chats.get(conversationId);
  if (!chat?.chatRef || chat.archivedAt !== undefined || signal?.aborted) throw missing();
  requireDirect(chat);
  admit(s, conversationId);
  const target = { conversationId, chatRef: chat.chatRef };
  const check = () => {
    const here = s.chats.get(conversationId);
    if (signal.aborted || here?.chatRef !== target.chatRef || here.archivedAt !== undefined || companyMeeting(s, conversationId) !== pc) throw missing();
    admit(s, conversationId);
  };
  const ready = s.devices.call(pc, METHOD, target, signal, 5_000).then(async (id) => {
    if (typeof id !== 'string' || !id || id.length > 64 || signal.aborted) throw missing();
    await waitForRow(s, conversationId, id, signal);
    check();
    const record = callRecordOf(s, conversationId, id);
    if (!record || callState(record, s.clock.now()) !== 'running') throw missing();
    return id;
  });
  return { ready, check };
}

/** The row can precede the reply. A lost reply, withdrawal or timeout never falls back to local creation. */
function waitForRow(s: RuntimeServices, conversationId: string, id: string, signal?: AbortSignal): Promise<void> {
  if (callRecordOf(s, conversationId, id)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const seen = (line: Message) => {
      if (line.conversationId === conversationId && callRecord(line)?.id === id) { clear(); resolve(); }
    };
    const stop = () => { clear(); reject(missing()); };
    const timer = realTimers.set(stop, 10_000);
    const offs = [s.bus.on('message.created', seen), s.bus.on('message.updated', seen),
      s.bus.on('conversation.upserted', (chat) => { if (chat.id === conversationId && chat.archivedAt !== undefined) stop(); })];
    function clear() {
      realTimers.clear(timer);
      for (const off of offs) off();
      signal?.removeEventListener('abort', stop);
    }
    signal?.addEventListener('abort', stop, { once: true });
  });
}
