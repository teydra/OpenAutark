// A device leaves a call of this PC and the call goes on (call-log.ts decides whether it does, by leave-rule.ts): a joined
// device beside it, a guest of another PC's call, the quiet legs of the person who hung up, or the holder – then the next
// device holds it. What happens to the legs, the row and the call's notes then, through the log's own ways (LeaveWays).
// Owns: those leaves. Never: whether a leave ends the call (leave-rule.ts), the end itself or which calls are open (call-log.ts).

import { WorkforceError } from '../../shared/errors.ts';
import { callHolder, isNobodysKey, isNobodysLeg, type CallDevice, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import type { RuntimeServices } from '../contracts.ts';
import { heldBy, quietLegs } from './call-attach.ts';
import { release, type Guest, type OpenCall } from './call-members.ts';
import { otherPerson } from './call-peer.ts';
import { joinOf, quiet, thisPc, withoutDevices } from './call-row.ts';
import { keepOpenRow } from './open-rows.ts';
import { left, legStay, sameStay, unstayed } from './stay.ts';

/** What a leave reaches in the call log. */
export interface LeaveWays {
  readonly s: RuntimeServices;
  write(rowId: string, change: (record: CallRecord) => CallRecord): boolean;
  record(conversationId: string, callId: string): CallRecord | undefined;
  /** A device's leave as the call's quiet note; `says`: what the note reads instead. */
  left(conversationId: string, callId: string, device: CallJoin, hungUp?: boolean, says?: string): void;
  /** The device went out of the call by a hang-up: a late line of it is a line only. */
  out(callId: string, device: CallDevice): void;
  /** A device of this PC as a call names it (callHolder form). */
  who(deviceKey: string): string;
}

/** A device beside the holder leaves, alone. A device not in the call: forbidden. */
export function leaveBeside(ways: LeaveWays, call: OpenCall, deviceKey: string, dropped: boolean): void {
  const out = call.joined.find((member) => member.device.key === deviceKey);
  if (!out) throw new WorkforceError('forbidden', 'This call belongs to another device.');
  out.off();
  call.joined = call.joined.filter((member) => member !== out);
  if (!dropped) ways.out(call.id, out.device);
  ways.left(call.conversationId, call.id, joinOf(ways.s, dropped ? unstayed(out.device) : out.device), false, out.device.says);
}

/** Devices of this PC leave a call another PC holds (no device: all of them), each with its note for the holder PC. */
export function leaveGuest(ways: LeaveWays, guests: Map<string, Guest>, guest: Guest, deviceKey: string | undefined, dropped: boolean): void {
  const out = guest.members.filter((member) => deviceKey === undefined || member.device.key === deviceKey);
  release(out);
  guest.members = guest.members.filter((member) => !out.includes(member));
  if (!guest.members.length) { guests.delete(guest.id); keepOpenRow(ways.s, guest.rowId, false); }
  for (const member of out) {
    if (!dropped) ways.out(guest.id, member.device);
    ways.left(guest.conversationId, guest.id, joinOf(ways.s, dropped ? unstayed(member.device) : member.device), !dropped, member.device.says);
  }
}

/** The device with the person's sound hung up – their quiet legs leave with it (a drop hands on instead), but not that same device once it is in again by another stay. */
export function hushOut(ways: LeaveWays, call: OpenCall): void {
  const legs = quietLegs(call.holder.device, call.joined);
  call.joined = call.joined.filter((member) => !legs.includes(member));
  for (const leg of legs) { leg.off(); ways.out(call.id, leg.device); ways.left(call.conversationId, call.id, joinOf(ways.s, leg.device)); }
  ways.write(call.rowId, (record) => withoutDevices(record, quietLegs(call.holder.device, (record.joined ?? []).filter((leg) => leg.participant !== `device:${call.holder.device.key}` || sameStay(call.holder.device.stay, legStay(record, leg))).map((leg) => ({ device: leg }))).map((leg) => callHolder(leg.device)))); // theirs on other PCs of theirs
}

/** The holder leaves while other devices are in: one of this PC holds the call next, else one on a reachable PC; false: none. `stay`: the holder's, when it hung up – said in the same write, so this row is no newer than an older app's would be. */
export function handOn(ways: LeaveWays, call: OpenCall, stay?: string): boolean {
  const { s } = ways, was = ways.who(call.holder.device.key);
  const at = call.joined.findIndex((member) => !isNobodysKey(member.device.key));
  const next = at < 0 ? undefined : call.joined.splice(at, 1)[0];
  if (next) {
    call.holder.off();
    call.holder = next;
    ways.write(call.rowId, (record) => heldBy({ ...withoutDevices(left(record, stay, was), [ways.who(next.device.key)]), participant: `device:${next.device.key}`, name: next.device.name, signs: next.device.signs && ways.who(next.device.key) }, next.device));
    return true;
  }
  const pc = thisPc(s);
  const reachable = (device: CallJoin) => !isNobodysLeg(device) && Boolean(device.pc && device.pc !== pc && quiet(() => s.devices.online(device.pc!), false));
  const joined = (ways.record(call.conversationId, call.id)?.joined ?? []).filter(reachable);
  const away = joined.find((device) => !otherPerson(s, device.pc!));
  if (!away) { // other people are still in – the call stays with this PC, its row says the holder is out
    if (!joined.length) return false;
    call.holder.off();
    delete call.holder.shows; // the leg stays as the call's place, its device is gone
    return ways.write(call.rowId, (record) => ({ ...left(record, stay), holderOut: true }));
  }
  // that PC writes the call from now on (guest() there); here left() lets it go
  return ways.write(call.rowId, (record) => ({ ...withoutDevices(left(record, stay, was), [callHolder(away)]), participant: away.participant, name: away.name, pc: away.pc, person: away.person, personId: away.personId, signs: away.signs && callHolder(away) }));
}
