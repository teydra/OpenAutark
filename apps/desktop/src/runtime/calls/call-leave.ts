// A device leaves a call of this PC and the call goes on (call-log.ts decides whether it does, by leave-rule.ts): a joined
// device beside it, a guest of another PC's call, the quiet legs of the person who hung up, or the holder – then the next
// device holds it. What happens to the legs, the row and the call's notes then, through the log's own ways (LeaveWays).
// Owns: those leaves. Never: whether a leave ends the call (leave-rule.ts), the end itself or which calls are open (call-log.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { callHolder, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { heldBy, quietLegs } from './call-attach.ts';
import { release, type Guest, type OpenCall } from './call-members.ts';
import { otherPerson } from './call-peer.ts';
import { deviceEntry, quiet, thisPc, withoutDevices } from './call-row.ts';
import { keepOpenRow } from './open-rows.ts';

/** What a leave reaches in the call log. */
export interface LeaveWays {
  s: RuntimeServices;
  write: (rowId: string, change: (record: CallRecord) => CallRecord) => boolean;
  record: (conversationId: string, callId: string) => CallRecord | undefined;
  /** A device's join or leave as the call's quiet note. */
  note: (conversationId: string, callId: string, device: CallJoin, left: boolean, hungUp?: boolean) => void;
  /** The device went out of the call: a late line of it is a line only. */
  out: (callId: string, deviceKey: string) => void;
  who: (deviceKey: string) => string;
}

/** A device beside the holder leaves: alone. A device not in the call: forbidden. */
export function leaveBeside(ways: LeaveWays, call: OpenCall, deviceKey: string, dropped: boolean): void {
  const out = call.joined.find((member) => member.device.key === deviceKey);
  if (!out) throw new WorkforceError('forbidden', 'This call belongs to another device.');
  out.off();
  call.joined = call.joined.filter((member) => member !== out);
  if (!dropped) ways.out(call.id, deviceKey);
  ways.note(call.conversationId, call.id, deviceEntry(ways.s, out.device), true);
}

/** Devices of this PC leave a call another PC holds (no device: all of them), each with its note for the holder PC. */
export function leaveGuest(ways: LeaveWays, guests: Map<string, Guest>, guest: Guest, deviceKey: string | undefined, dropped: boolean): void {
  const out = guest.members.filter((member) => deviceKey === undefined || member.device.key === deviceKey);
  release(out);
  guest.members = guest.members.filter((member) => !out.includes(member));
  if (!guest.members.length) { guests.delete(guest.id); keepOpenRow(ways.s, guest.rowId, false); }
  for (const member of out) {
    if (!dropped) ways.out(guest.id, member.device.key);
    ways.note(guest.conversationId, guest.id, deviceEntry(ways.s, member.device), true, !dropped);
  }
}

/** 3.1.182: the device with the person's sound hung up – their quiet legs leave with it (a drop hands on instead). */
export function hushOut(ways: LeaveWays, call: OpenCall): void {
  const legs = quietLegs(call.holder.device, call.joined);
  call.joined = call.joined.filter((member) => !legs.includes(member));
  for (const leg of legs) { leg.off(); ways.out(call.id, leg.device.key); ways.note(call.conversationId, call.id, deviceEntry(ways.s, leg.device), true); }
  ways.write(call.rowId, (record) => withoutDevices(record, quietLegs(call.holder.device, (record.joined ?? []).map((leg) => ({ device: leg }))).map((leg) => callHolder(leg.device)))); // theirs on other PCs of theirs
}

/** The holder leaves while other devices are in: one of this PC holds the call next, else one on a reachable PC; false: none. */
export function handOn(ways: LeaveWays, call: OpenCall): boolean {
  const next = call.joined.shift();
  if (next) {
    call.holder.off();
    call.holder = next;
    ways.write(call.rowId, (record) => heldBy({ ...withoutDevices(record, [ways.who(next.device.key)]), participant: `device:${next.device.key}`, name: next.device.name }, next.device));
    return true;
  }
  const pc = thisPc(ways.s);
  const reachable = (device: CallJoin) => Boolean(device.pc && device.pc !== pc && quiet(() => ways.s.devices.online(device.pc!), false));
  const joined = (ways.record(call.conversationId, call.id)?.joined ?? []).filter(reachable);
  const away = joined.find((device) => !otherPerson(ways.s, device.pc!));
  if (!away) { // Team-Call: other people are still in – the call stays with this PC, its row says the holder is out
    if (!joined.length) return false;
    call.holder.off();
    delete call.holder.shows; // the leg stays as the call's place, its device is gone
    return ways.write(call.rowId, (record) => ({ ...record, holderOut: true }));
  }
  // that PC writes the call from now on (guest() there); here left() lets it go
  return ways.write(call.rowId, (record) => ({ ...withoutDevices(record, [callHolder(away)]), participant: away.participant, name: away.name, pc: away.pc, person: away.person, personId: away.personId }));
}
