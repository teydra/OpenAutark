// Which call notes counted. A note that came by the sync counts by the word of its leg's own PC (call-peer.ts notedHere), and
// the same line can come through another PC first, or at the same moment: it is stored then and moves nothing. So a call
// remembers what counted, never what is still to come: the notes of each leg. A line that comes again from the PC that may
// say it counts unless it, or a newer one that undoes it, counted already – a join from before a leave joins nobody. A hang-up
// that names its stay (stay.ts) speaks of that stay alone: it is never too late, only that stay's join is undone by it, and a
// link lost before it is lost all the same. One that says by which stay the device goes on (`next`) is its join there too: the
// two can come here in either order, and between them a call of two people must not look left. A leave that names `next` and is
// no hang-up comes from the PC the device moved away from: that leg is gone, and the call waits for what the new PC tells.
// A call that comes here from another PC starts with the notes the chat holds: they are the past, who is in it says its row –
// so the end of a stay that row still names counts yet, whoever brought it before.
// A quiet device on its way to another PC leaves with its person's hang-up as one in the row does (quiet-out.ts): nobody waits for
// it any more, and the stay it comes by is over, so its late join joins nobody. The hang-up can also be on a device that is on its
// way itself, with its person's sound: what was in beside it as it left goes with it, wherever that went on since.
// A leg can go out, or be in, without a note (a hang-up that hands the call on; a call taken), so a note the row does not show
// may have counted long ago, at any PC that held the call.
// Owns: that memory of one open call; it goes with the call (OpenCall.notes). Never: whose word counts, or the call's row.

import { grantAudio, soundLeg } from '../../shared/model/call-audio.ts';
import { callDevices, callHolder, callMember, type CallJoin, type CallRecord } from '../../shared/model/call.ts';
import { DROP_GRACE_MS } from '../../shared/model/call-share.ts';
import type { Message } from '../../shared/model/chat.ts';
import { samePhone } from '../../shared/model/same-phone.ts';
import { parseStamp } from '../../shared/stamp.ts';
import type { RuntimeServices } from '../contracts.ts';
import { noteCounts, takesPart, type notedHere } from './call-peer.ts';
import { applyNote, callNotes, notedDevice } from './call-row.ts';
import { leaveChat, leaveEnds, notedLeave, type Leave } from './leave-rule.ts';
import { phoneLegs } from './phone-legs.ts';
import { isQuiet, leaver, quietStays, withoutQuiet } from './quiet-out.ts';
import { hungUp, isOver, legStay, movedOn, over, sameStay } from './stay.ts';

export { onAgain } from '../devices/sync/came-again.ts';

export type Noted = NonNullable<ReturnType<typeof notedHere>>;
type Made = Pick<Message, 'id' | 'createdAt'>;
/** A note as the call remembers it; `stay`: the one it is of, `over`: the one it ends, `next`: the one its device goes on by there, `asks`: a press of Join, which asks for the person's sound. */
type Heard = Made & { left?: true; stay?: string; over?: string; next?: string; asks?: true };

/** A device on its way to another PC. `quiet`: another device of its person had their sound as it left; `along`: the stays that a hang-up on it would have taken along then. */
interface Coming { stay: string; personId?: string; until: number; quiet: boolean; along: readonly string[] }

/** One PC made both, so its counter says which came first, whatever its clock said. */
function oneMaker(a: Made, b: Made): boolean {
  const [x, y] = [parseStamp(a.id), parseStamp(b.id)];
  return Boolean(x && y && x.user === y.user && x.device === y.device);
}
/** Whether `a` was made after `b`: by the counter of the PC that made both, else by the time. */
const after = (a: Made, b: Made): boolean => (oneMaker(a, b) ? parseStamp(a.id)!.counter > parseStamp(b.id)!.counter : a.createdAt > b.createdAt);
const heardOf = ({ id, createdAt }: Message, { device: { stay, next }, left, hungUp: ended, recording, handoff }: Noted): Heard => ({ id, createdAt, ...(left ? { left } : handoff ? { asks: true as const } : {}),
  ...(stay && !recording ? { stay, ...(left ? { over: stay, ...(next && ended ? { next } : {}) } : {}) } : {}) });
/** Whether the note `older` of a leg – a join or a lost link – says nothing any more once `newer` was heard. */
function undoes(newer: Heard, older: Heard): boolean {
  if (older.over !== undefined) return false; // the end of a stay stands
  if (newer.over === undefined) return true;
  if (newer.next !== undefined) return older.left === true || older.stay !== newer.next;
  return older.left !== true && sameStay(newer.over, older.stay);
}
/** A leg of the call; its recording is told apart. */
const placeOf = ({ device, recording }: Noted): string => JSON.stringify([device.pc, device.participant, Boolean(recording)]);

/**
 * The row after a note that did not count. A hang-up can come here before the join of its stay, which another PC of the person
 * tells: that stay is over all the same (stay.ts), so the join that comes late joins nobody. Whether the call ends by it: call-leave.ts uncounted.
 */
export function overtook(s: Pick<RuntimeServices, 'db' | 'chats'>, conversationId: string, record: CallRecord, { device, left, recording }: Noted): CallRecord {
  return left && !recording && device.stay && takesPart(s, conversationId, device.pc) ? hungUp(record, [], device.stay).record : record;
}

/** The row `after` a phone only moved: the sound it had by the stay that is over (`before`, on it or one of its `legs`) goes along to its leg of the `next` stay, not to a quiet device of its person. */
function soundAlong(after: CallRecord, before: CallRecord, device: CallJoin, legs: readonly CallJoin[]): CallRecord {
  const had = device.personId ? soundLeg(before, device.personId) : undefined;
  if (!had || ![device, ...legs].some((leg) => callHolder(leg) === had && sameStay(device.stay, legStay(before, leg)))) return after;
  const now = callDevices(after).find((leg) => samePhone(leg, device) && legStay(after, leg) === device.next);
  return now ? grantAudio(after, callHolder(now)) : after;
}

/** Whether the row still has the noted device in by the very stay the note ends. */
function stillIn(s: RuntimeServices, record: CallRecord | undefined, { device, left, recording }: Noted): boolean {
  if (!record || !left || recording || !device.stay) return false;
  return [...phoneLegs(s, record, device), ...callDevices(record).filter((leg) => callHolder(leg) === callHolder(device))].some((leg) => legStay(record, leg) === device.stay);
}

export class HeardNotes {
  /** The notes of each leg. */
  private readonly heard = new Map<string, Heard[]>();
  /** The stays by which devices that were in go on at another PC ('<participant> <stay>'). A late hang-up counts even after the wait is over. */
  private readonly awaited = new Map<string, Coming>();
  /** By the stay a device goes on by at another PC: the stays it was in by before. */
  private readonly led = new Map<string, readonly string[]>();
  /** By the stay a lost link ended: the stays that a hang-up on that device would have taken along then. */
  private readonly lostWith = new Map<string, readonly string[]>();

  /** The memory of the call `call` as it opens on this PC. */
  constructor(s: RuntimeServices, call: { id: string; conversationId: string }) {
    for (const message of callNotes(s, call.conversationId, call.id)) this.keep(message, notedDevice(message)!);
  }

  private keep(message: Message, noted: Noted): void {
    const leg = placeOf(noted), notes = this.heard.get(leg);
    if (!notes) this.heard.set(leg, [heardOf(message, noted)]);
    else if (!notes.some((other) => other.id === message.id)) notes.push(heardOf(message, noted));
  }

  /** Whether a note of the leg made after `one` undoes it. */
  private undone(one: Heard, noted: Noted): boolean {
    return this.heard.get(placeOf(noted))?.some((other) => other.id !== one.id && after(other, one) && undoes(other, one)) === true;
  }

  /** Whether `message`, which says `noted` of the call `record`, counts now; `again`: the line is known here and came from one more PC. */
  hear(s: RuntimeServices, record: CallRecord | undefined, noted: Noted, message: Message, again: boolean): boolean {
    const one = heardOf(message, noted);
    const known = this.heard.get(placeOf(noted))?.some((other) => (other.id === one.id ? !stillIn(s, record, noted) : (again || oneMaker(other, one)) && !after(one, other) && undoes(other, one)));
    if (known) return false;
    // a phone hung up on one PC leaves with every leg of it, also where the call names it on another PC only (phone-legs.ts)
    const phone = record !== undefined && noted.left && noted.hungUp && phoneLegs(s, record, noted.device).length > 0;
    const { participant, stay, next, pc, personId } = noted.device, ended = noted.left && noted.hungUp, now = s.clock.now();
    // A hang-up or another move can reach the holder before the join by that stay.
    const came = noted.left && (ended || next !== undefined) && this.awaits(noted.device, stay) && takesPart(s, message.conversationId, pc);
    const counts = phone || came || noteCounts(s, message.conversationId, record, noted), before = this.awaited.get(`${participant} ${stay}`);
    if (counts && !noted.recording && !ended) this.awaited.delete(`${participant} ${stay}`); // after a hang-up row() ends the wait: who leaves with it is asked first (leavesOnWay)
    if (counts && noted.left && next && stay) this.led.set(next, [...(this.led.get(stay) ?? []), stay]);
    if (counts && noted.left && !ended) {
      // One that moves on before it came is not in the row any more: how it left the call's first PC still says whether it is quiet, and who was in beside it.
      const quiet = before?.quiet ?? (record !== undefined && (isQuiet(record, noted.device) || this.loudOnWay(noted.device, now)));
      const coming = quiet || personId === undefined ? [] : [...this.awaited.values()].filter((other) => other.quiet && other.personId === personId).map((other) => other.stay);
      const along = before?.along ?? (quiet ? [] : [...quietStays(record, callHolder(noted.device)), ...coming]), was = record && legStay(record, noted.device);
      if (!next) { if (was) this.lostWith.set(was, along); }
      else if (!this.awaits(noted.device, next) && !isOver(record, next) && ![...this.heard.values()].flat().some((other) => other.stay === next)) this.awaited.set(`${participant} ${next}`, { stay: next, personId, until: now + DROP_GRACE_MS, quiet, along });
    }
    if (counts || noted.left) this.keep(message, noted);
    return counts;
  }

  /** Whether `device` is on its way into the call by `stay`: the PC it left said so, the one it is on did not yet. */
  awaits({ participant }: Pick<CallJoin, 'participant'>, stay: string | undefined): boolean { return stay !== undefined && this.awaited.has(`${participant} ${stay}`); }

  /** Whether another device of the person is on its way with their sound and this one was in beside it as it left: until it comes, the row gives the sound to one that sits in the call quiet. One they pressed Join on since is not quiet: they talk on it. */
  private loudOnWay({ participant, personId, stay }: CallJoin, now: number): boolean {
    if (personId === undefined || stay === undefined) return false;
    const mine = [...(this.led.get(stay) ?? []), stay];
    return [...this.awaited].some(([key, one]) => one.personId === personId && !one.quiet && one.until > now && key !== `${participant} ${one.stay}` && mine.some((was) => one.along.includes(was)));
  }

  /** `device`, which hangs up, is on its way with its person's sound: the stays that were in beside it as it left. undefined: it is not on its way, or it is quiet. */
  leavesOnWay({ participant, stay }: CallJoin): readonly string[] | undefined {
    const one = this.awaited.get(`${participant} ${stay}`);
    return one && !one.quiet ? one.along : undefined;
  }

  /** The stays that leave with `device`, which hangs up after it went: those in beside it then (CallJoin.along, and what this PC knew of), and those by which their devices went on to another PC since. */
  leavesWith({ stay, along = [] }: CallJoin): string[] {
    const then = [...along, ...(this.lostWith.get(stay ?? '') ?? [])];
    return [...then, ...[...this.led].filter(([, was]) => was.some((one) => then.includes(one))).map(([next]) => next)];
  }

  /** Last deadline of the devices still to come. Hearing the same move again never buys another wait. */
  waitingUntil(): number {
    let last = 0;
    for (const { until } of this.awaited.values()) last = Math.max(last, until);
    return last;
  }

  /** For one grace only, count a moving device as still in. A leg without a person in an older note may be the one who hung up. */
  withComing(leave: Leave, now: number): Leave {
    const coming = [...this.awaited.values()].filter(({ until }) => until > now).map(({ personId }) => ({ personId: personId ?? leave.hungUp }));
    return coming.length ? { ...leave, stillIn: [...leave.stillIn, ...coming] } : leave;
  }

  /** `row` without the quiet devices that `before` gives to `who`, who hung up: the legs in it, and those on their way to another PC. */
  withoutQuiet(row: CallRecord, before: CallRecord, who: string): CallRecord {
    const person = leaver(before, who);
    return person === undefined ? row : this.callOff(withoutQuiet(row, before, who), (one) => one.quiet && one.personId === person);
  }

  /**
   * `row` after a hang-up of `device`, which is not in it any more, without what leaves with it on its way to another PC: the devices
   * that were in when it went (`along`: leavesWith), and the quiet ones that had gone before that – unless the person is still in by another device.
   */
  withoutLate(row: CallRecord, { personId, along = [] }: CallJoin): CallRecord {
    if (personId === undefined) return row;
    const next = this.callOff(row, (one) => one.personId === personId && along.includes(one.stay));
    const stays = callDevices(next).some((leg) => leg.personId === personId && !along.includes(legStay(next, leg) ?? '')) || [...this.awaited.values()].some((one) => one.personId === personId && !one.quiet);
    return stays ? next : this.callOff(next, (one) => one.personId === personId);
  }

  /** Nobody waits any more for the devices `which` means; the stays they come by are over. */
  private callOff(row: CallRecord, which: (one: Coming) => boolean): CallRecord {
    let next = row;
    for (const [key, one] of this.awaited) if (which(one)) { this.awaited.delete(key); next = over(next, one.stay); }
    return next;
  }

  /** Whether a note that did not count is its person's hang-up all the same: its device is out already, by a connection that closed for good. Once of each stay: the row `record` does not know yet that it is over. */
  late(s: RuntimeServices, conversationId: string, record: CallRecord, { device, left, hungUp: ended, recording }: Noted): boolean {
    return left && ended && !recording && device.stay !== undefined && !device.next && !isOver(record, device.stay) && takesPart(s, conversationId, device.pc);
  }

  /** Whether such a late hang-up ends a call of two people for both. */
  lateEnds(s: RuntimeServices, conversationId: string, record: CallRecord, device: CallJoin): boolean {
    const leave = notedLeave(record, { device, hungUp: true });
    return leaveEnds(this.withComing(leave, s.clock.now()), leaveChat(s, conversationId));
  }

  /**
   * The note with its handoff as of now. Two presses of Join on two devices of one person can cross on their way: both saw the sound
   * where it was before either, so the later one would ask for nothing and stay silent. The later press counts, wherever the
   * earlier one brought the sound (7.1.19) – not between the legs of one phone, and only against a press a note told of.
   */
  private pressed(record: CallRecord, noted: Noted, message: Message): Noted {
    const { device, handoff } = noted, had = device.personId ? soundLeg(record, device.personId) : undefined, me = callHolder(device);
    if (!handoff || had === undefined || had === me || handoff.from === had || handoff.from === me) return noted;
    const loud = callDevices(record).find((leg) => callHolder(leg) === had);
    const presses = loud && !samePhone(loud, device) ? (this.heard.get(placeOf({ ...noted, device: loud })) ?? []).filter((one) => one.asks) : [];
    return presses.length && presses.every((one) => after(message, one)) ? { ...noted, handoff: { from: had } } : noted;
  }

  /** The row after the note `message` that counted. The stay its device goes on by is in first, unless it is over or its link was lost since. A person who hung up on the device with their sound is out with their quiet ones too (quiet-out.ts). */
  row(s: RuntimeServices, conversationId: string, record: CallRecord, noted: Noted, message: Message): CallRecord {
    const { next, ...leg } = noted.device, device = { ...leg, ...(next ? { stay: next } : {}) };
    const goesOn = noted.hungUp && next !== undefined && legStay(record, leg) !== next && takesPart(s, conversationId, leg.pc) && !this.undone({ id: message.id, createdAt: message.createdAt, stay: next }, noted);
    const ended = noted.left && noted.hungUp, legs = ended ? phoneLegs(s, record, noted.device) : [];
    if (ended) for (const told of [leg.stay, next]) this.awaited.delete(`${leg.participant} ${told}`);
    const after = applyNote(goesOn ? applyNote(record, { device, left: false }) : record, this.pressed(record, noted, message), legs);
    if (ended && movedOn(after, noted.device)) return soundAlong(after, record, noted.device, legs);
    if (!ended || leaveChat(s, conversationId).room) return after;
    const loud = [noted.device, ...legs].map(callHolder).find((who) => !callMember(after, who) && leaver(record, who) !== undefined);
    return loud === undefined ? after : this.withoutQuiet(after, record, loud);
  }
}
