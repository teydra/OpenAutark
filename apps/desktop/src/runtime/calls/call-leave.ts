// A device leaves a call of this PC and the call goes on (call-log.ts decides whether it does, by leave-rule.ts): a joined
// device beside it, a guest of another PC's call, the quiet legs of the person who hung up, or the holder – then the next
// device holds it. What happens to the legs, the row and the call's notes then, through the log's own ways (LeaveWays).
// Owns: those leaves. Never: whether a leave ends the call (leave-rule.ts), the end itself or which calls are open (call-log.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { soundLeg } from '../../shared/model/call-audio.ts';
import { callDevices, callHolder, callMember, callRecord, callState, isNobodysKey, isNobodysLeg, type CallDevice, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import type { Message } from '../../shared/model/chat.ts';
import { isRestricted } from '../../shared/model/meeting.ts';
import { samePhone } from '../../shared/model/same-phone.ts';
import type { RuntimeServices } from '../contracts.ts';
import { heldBy } from './call-attach.ts';
import { release, type Gone, type Guest, type Lost, type Member, type OpenCall, type OverStays } from './call-members.ts';
import { otherPerson, takesPart } from './call-peer.ts';
import { joinOf, quiet, thisPc, withoutDevices } from './call-row.ts';
import { overtook, type Noted } from './heard-notes.ts';
import { leaveChat } from './leave-rule.ts';
import { keepOpenRow } from './open-rows.ts';
import { dropElsewhere, phoneLegs } from './phone-legs.ts';
import { alongNow, holds, quietHolds, quietStays, quietWith, withoutLegs, withoutQuiet } from './quiet-out.ts';
import { left, leftovers, legStay, movedOn, sameStay, stayed, unstayed } from './stay.ts';

/** What a leave reaches in the call log. */
export interface LeaveWays {
  readonly s: RuntimeServices;
  write(rowId: string, change: (record: CallRecord) => CallRecord): boolean;
  record(conversationId: string, callId: string): CallRecord | undefined;
  /** A device's leave as the call's quiet note; `says`: what the note reads instead. */
  left(conversationId: string, callId: string, device: CallJoin, hungUp?: boolean, says?: string): void;
  /** The device went out of the call by a hang-up: a late line of it is a line only. */
  out(callId: string, device: CallDevice): void;
  /** The device's connection closed for good (`others`: the stays a hang-up would have ended with it), whoever held the call (`holder`: another PC, which its note goes to): a row that still hands the call to it finds nobody here (handedLate), and one that only names it is told (strays). */
  lost(callId: string, deviceKey: string, others: readonly string[], holder?: string): void;
  /** A device of this PC as a call names it (callHolder form). */
  who(deviceKey: string): string;
  /** The stay by which a device of this PC is in the call now. */
  stay(callId: string, deviceKey: string): string | undefined;
  /** Whether a device of this PC is in the call now. */
  here(callId: string, deviceKey: string): boolean;
}

/** The connection of a device of this PC closed for good in `call`, whose row still has it. */
export function lose(ways: LeaveWays, call: { id: string; conversationId: string }, deviceKey: string, holder?: string): void {
  ways.lost(call.id, deviceKey, quietStays(ways.record(call.conversationId, call.id), ways.who(deviceKey)), holder);
}

/** A device beside the holder leaves: alone, or with its person's quiet ones (hushOut). A device not in the call: forbidden. */
export function leaveBeside(ways: LeaveWays, call: OpenCall, deviceKey: string, dropped: boolean): void {
  const out = call.joined.find((member) => member.device.key === deviceKey);
  if (!out) throw new WorkforceError('forbidden', 'This call belongs to another device.');
  if (!dropped && !leaveChat(ways.s, call.conversationId).room) hushOut(ways, call, ways.who(deviceKey));
  out.off();
  call.joined = call.joined.filter((member) => member !== out);
  if (dropped) lose(ways, call, out.device.key); else ways.out(call.id, out.device);
  ways.left(call.conversationId, call.id, joinOf(ways.s, dropped ? unstayed(out.device) : out.device), !dropped, out.device.says); // the row's one judge is the note (noted): it ends a call of two and takes a quiet holder along
}

const puttingOut = new Set<string>();

/** Someone lost an invite-only meeting while it runs here: their PC can no longer tell their leave (the chat is gone there, and it would be refused), so the PC holding the call writes it. */
export function putOut(ways: LeaveWays, calls: Iterable<OpenCall>, conversationId: string): void {
  const chat = quiet(() => ways.s.chats.get(conversationId), undefined);
  if (!chat || !isRestricted(chat.settings) || puttingOut.has(conversationId)) return; // its own notes tell the chat again
  puttingOut.add(conversationId);
  try {
    for (const call of calls) {
      if (call.conversationId !== conversationId) continue;
      for (const device of ways.record(conversationId, call.id)?.joined ?? []) if (device.pc && !takesPart(ways.s, conversationId, device.pc)) ways.left(conversationId, call.id, device, true);
    }
  } finally { puttingOut.delete(conversationId); }
}

/** Devices of this PC leave a call another PC holds (no device: all of them), each with its note for the holder PC. */
export function leaveGuest(ways: LeaveWays, guests: Map<string, Guest>, guest: Guest, deviceKey: string | undefined, dropped: boolean): void {
  const out = guest.members.filter((member) => deviceKey === undefined || member.device.key === deviceKey);
  release(out);
  guest.members = guest.members.filter((member) => !out.includes(member));
  if (!guest.members.length) { guests.delete(guest.id); keepOpenRow(ways.s, guest.rowId, false); }
  for (const member of out) {
    if (dropped) lose(ways, guest, member.device.key, ways.record(guest.conversationId, guest.id)?.pc); else ways.out(guest.id, member.device);
    ways.left(guest.conversationId, guest.id, joinOf(ways.s, dropped ? unstayed(member.device) : member.device), !dropped, member.device.says);
  }
}

/** A start that failed, as the PC knows it: `mine` is the leg its device has here, `asked` the stay it was for, `heard` the chat of the note that told it (none: the page said it here). */
export interface FailedStart { callId: string; chat: string | undefined; key: string; mine: CallDevice | undefined; asked: string | undefined; heard: string | undefined }

/**
 * A device's start failed and nobody hung up: `drop` takes its leg here out as when its connection closed; one of a newer stay stays in.
 * The phone's page may be on another PC than the one that took the start: the PC with the leg is told and drops it itself, and what a
 * PC heard so it never tells on. A device that is in nowhere: `drop` refuses it.
 */
export function dropLeg(ways: LeaveWays, { callId, chat, key, mine, asked, heard }: FailedStart, drop: () => void): void {
  if (heard !== undefined && heard !== chat) return;
  const row = chat !== undefined ? ways.record(chat, callId) : undefined;
  const out = row?.holderOut === true && callHolder(row) === ways.who(key); // told once more: its leg is only the call's place by now, others talk on
  if (mine && !out && sameStay(asked, mine.stay)) drop();
  if (heard !== undefined) return;
  const told = chat !== undefined && dropElsewhere(ways.s, chat, ways.record(chat, callId), key, asked);
  if (!told && !mine && !asked) drop();
}

/** Legs of this PC beside the holder let go, for good. */
function letGo(ways: LeaveWays, call: OpenCall, who: readonly string[]): Member[] {
  const out = call.joined.filter((member) => who.includes(ways.who(member.device.key)));
  call.joined = call.joined.filter((member) => !out.includes(member));
  for (const { off, device } of out) { off(); ways.out(call.id, device); }
  return out;
}

/** The device `who` of this PC hung up in a chat: with its person's sound on it, their quiet legs leave first, here and on other PCs of theirs (quiet-out.ts) – so the sound goes to none of them. */
export function hushOut(ways: LeaveWays, call: OpenCall, who = ways.who(call.holder.device.key)): void {
  const row = ways.record(call.conversationId, call.id);
  for (const { device } of row ? letGo(ways, call, quietWith(row, who).map(callHolder)) : []) ways.left(call.conversationId, call.id, joinOf(ways.s, device));
  ways.write(call.rowId, (record) => withoutQuiet(record, record, who));
}

/** A note that counted goes into the row; the quiet legs of this PC that leave with it (heard-notes.ts row) let go here. True: the device holding the call is one of them, and the caller lets it leave. A phone that holds the call itself is not meant: its stay decides (call-log.ts phoneOut). */
export function writeNoted(ways: LeaveWays, call: OpenCall, noted: Noted, message: Message): boolean {
  const before = noted.left && noted.hungUp ? ways.record(call.conversationId, call.id) : undefined;
  ways.write(call.rowId, (record) => call.notes!.row(ways.s, call.conversationId, record, noted, message));
  const now = before && ways.record(call.conversationId, call.id);
  if (!now) return false;
  letGo(ways, call, (before.joined ?? []).filter((leg) => callHolder(leg) !== callHolder(noted.device) && !samePhone(leg, noted.device)).map(callHolder).filter((who) => !callMember(now, who)));
  if (samePhone(before, noted.device) || movedOn(now, noted.device) || leaveChat(ways.s, call.conversationId).room) return false;
  return [noted.device, ...phoneLegs(ways.s, before, noted.device)].map(callHolder).some((who) => !callMember(now, who) && quietHolds(before, who));
}

/**
 * A note that did not count: what it still says of its stay goes into the row. A late hang-up (HeardNotes.late) takes along the
 * other devices of its person that were in when its connection closed, and can end the call – `end`, or with `holder` that
 * device's leave: it holds the call here and is one of them.
 */
export function uncounted(ways: LeaveWays, call: OpenCall, noted: Noted, end: (holder?: string) => void): void {
  const { s } = ways, chat = call.conversationId, row = ways.record(chat, call.id), late = row !== undefined && call.notes!.late(s, chat, row, noted);
  const legs = late && !leaveChat(s, chat).room ? alongNow(row, noted.device) : [], beside = legs.filter((leg) => !holds(row!, leg));
  ways.write(call.rowId, (record) => withoutLegs(overtook(s, chat, record, noted), record, beside));
  letGo(ways, call, beside.map(callHolder));
  if (beside.length < legs.length) return end(call.holder.device.key);
  const now = late ? ways.record(chat, call.id) : undefined;
  if (now && call.notes!.lateEnds(s, chat, now, noted.device)) end();
}

/** The holder leaves while other devices are in: one of this PC holds the call next, else one on a reachable PC; false: none. `stay`: the holder's, when it hung up – said in the same write, so this row is no newer than an older app's would be. The next holder's own stay goes along: its PC reads there whether it is still in (handedLate). */
export function handOn(ways: LeaveWays, call: OpenCall, stay?: string): boolean {
  const { s } = ways, was = ways.who(call.holder.device.key);
  const first = call.joined.find((member) => !isNobodysKey(member.device.key)), row = first && ways.record(call.conversationId, call.id);
  const loud = row && first.device.personId ? soundLeg(row, first.device.personId) : undefined; // a quiet leg never holds the call while its person talks on another one here
  const next = call.joined.find((member) => ways.who(member.device.key) === loud) ?? first;
  if (next) {
    call.joined = call.joined.filter((member) => member !== next);
    call.holder.off();
    call.holder = next;
    ways.write(call.rowId, (record) => stayed(heldBy({ ...withoutDevices(left(record, stay, was), [ways.who(next.device.key)]), participant: `device:${next.device.key}`, name: next.device.name, signs: next.device.signs && ways.who(next.device.key) }, next.device), ways.who(next.device.key), next.device.stay));
    return true;
  }
  const pc = thisPc(s);
  const reachable = (device: CallJoin) => !isNobodysLeg(device) && Boolean(device.pc && device.pc !== pc && quiet(() => s.devices.online(device.pc!), false));
  const joined = (ways.record(call.conversationId, call.id)?.joined ?? []).filter(reachable);
  // Only this PC knows how long the moving phone has left. A new holder elsewhere would lose that wait.
  const waiting = (call.notes?.waitingUntil() ?? 0) > s.clock.now();
  const away = waiting ? undefined : joined.find((device) => !otherPerson(s, device.pc!) && takesPart(s, call.conversationId, device.pc));
  if (!away) { // other people are still in – the call stays with this PC, its row says the holder is out
    // Even with nobody else in the row, the holder can leave its place for a phone moving between PCs.
    if (!joined.length && !waiting) return false;
    call.holder.off();
    delete call.holder.shows; // the leg stays as the call's place, its device is gone
    return ways.write(call.rowId, (record) => ({ ...left(record, stay), holderOut: true }));
  }
  // that PC writes the call from now on (guest() there); here left() lets it go
  return ways.write(call.rowId, (record) => stayed({ ...withoutDevices(left(record, stay, was), [callHolder(away)]), participant: away.participant, name: away.name, pc: away.pc, person: away.person, personId: away.personId, signs: away.signs && callHolder(away) }, callHolder(away), legStay(record, away)));
}

/**
 * A row that comes here late still names a stay this PC `heard` hang up: the PC holding the call is told, once. When that is
 * this PC now (handedLate), `takeUp` has the call taken up here and left at once – `lost`: as when a connection closes. It waits
 * until the row has gone round: who hears of rows after the call log (rings, open pages) would else hear of the end first and of
 * this running row last.
 * A device that moved to another PC hung up nowhere: only its leg here is over, and the note says by which stay it goes on. That
 * PC tells of it itself, so a leg elsewhere is not this PC's to say.
 */
export function lateRow(ways: LeaveWays, message: Message, heard: OverStays, lost: Lost, held: (callId: string) => boolean, takeUp: (callId: string, device: CallDevice, lost: boolean) => void): void {
  const pc = thisPc(ways.s), given = (record: CallRecord | undefined) => (record && !held(record.id) && callState(record, ways.s.clock.now()) === 'running' ? handedLate(ways, record, heard, lost) : undefined);
  const record = callRecord(message);
  if (!pc || !record || callState(record, ways.s.clock.now()) !== 'running') return;
  if (!given(record)) {
    for (const { next: away, ...leg } of leftovers(record, heard)) {
      const here = ways.stay(record.id, leg.participant.slice('device:'.length)), next = here !== leg.stay ? here : undefined; // it moved here
      if (next || !away) ways.left(message.conversationId, record.id, { ...leg, pc, ...(next ? { next } : {}) }, true);
      else if (leg.pc === pc) ways.left(message.conversationId, record.id, { ...leg, next: away }, false);
    }
    for (const leg of strays(ways, record, lost)) ways.left(message.conversationId, record.id, leg);
    return;
  }
  queueMicrotask(() => { const late = given(ways.record(message.conversationId, record.id)); if (late) takeUp(record.id, late.device, late.lost); });
}

/** The legs of this PC a row still names although their connection closed for good (7.1.19): their note reached a PC that had handed the call on by then, and nobody else would take them out. The PC that holds it now is told, once. */
function strays(ways: LeaveWays, record: CallRecord, lost: Lost): CallJoin[] {
  return callDevices(record).filter((leg) => {
    const key = leg.participant.slice('device:'.length);
    return ways.who(key) === callHolder(leg) && lost.has(record.id, key) && !ways.here(record.id, key) && lost.tell(record.id, key, record.pc ?? '');
  });
}

/** Another PC handed the call to a device of this PC while that device's leave was on its way there: its hang-up, or its connection closed for good (`lost`, 7.1.19). That PC let the call go, so nobody would end or pass on the row: the device it names; undefined: not so. A device that came back here has its leg again, and the call log holds the call for it by now. */
function handedLate(ways: LeaveWays, record: CallRecord, heard: Gone, closed: Gone): { device: CallDevice; lost: boolean } | undefined {
  const who = callHolder(record), key = record.participant.slice('device:'.length), stay = legStay(record, record);
  if (ways.who(key) !== who) return undefined;
  const lost = !stay || !heard.has(record.id, stay);
  if (lost && !closed.has(record.id, key)) return undefined;
  return { device: { key, name: record.name, ...(stay ? { stay } : {}), ...(record.personId ? { personId: record.personId } : {}), ...(record.signs === who ? { signs: true as const } : {}) }, lost };
}
