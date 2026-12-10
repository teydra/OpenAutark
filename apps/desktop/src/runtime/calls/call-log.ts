// A call is one value in its chat (owner 04.11.2026): one quiet status row per call, written only by the PC of the device
// holding it. calls.start opens it (or returns the device's open one); its meta.call (CallRecord) is the call: stamp id, device
// ('device:<key>', name), startedAt, endedAt and the newest CALL_LINES lines with its id (3.1.91). It syncs like any message;
// one writer. It ends with calls.end (when: leave-rule.ts), its connection closing, or this runtime stopping
// (then at the next start, endLeftOpen). B-081: a device takes a call (a ring, ring.ts, or its person's own call): the row
// becomes its own; a PC whose open call shows another holder lets it go without an end (`gone`). `onStart`/`onEnd` tell the
// call's voice (talker.ts). Owner 19.11.2026: more devices join a running call (joinDevice, record.joined) and leave alone; when the holder leaves the
// next device holds it (this PC's first, else one on a reachable PC) and it ends with the last one. A join or leave is a quiet
// note of the call (details {callId, device, left}) the holding PC writes into the row. A device of this PC in a call another
// PC holds is a guest here (its plain lines marked relay). A line naming a running call its device is not in (connection
// closed) joins it again – not one that left with calls.end (`gone`). Team-Call 21.11.2026: a device names its person
// (personHere); a note for another person's PC goes by the mesh (call-peer.ts); the holder leaving while only other people
// are in leaves the call with this PC (holderOut) until the last one is out, or it is back (again).
// Calls v3 (08.12.2026): start()/attach() are the one door (call-door.ts) asking the one rule (call-attach.ts); 3.1.182: a
// take keeps the earlier holder in as its person's quiet leg, the holder's hang-up takes them along (hushOut).
// Owns: open calls, their rows, lines, devices, takes and who is told of an end. Never: audio, pictures, wakes, rings.

import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { syncedId } from '../numbers/index.ts';
import { audioEpoch, audioHeldBy, grantAudio, holderStamp } from '../../shared/model/call-audio.ts';
import { CALL_LINES, callHolder, callMember, callRecord, callState, type CallDevice, type CallJoin, type CallRecord, type CallState } from '../../shared/model/call.ts';
import { attachOrRefuse, heldBy, quietHolder, quietLegs, type AttachKind } from './call-attach.ts';
import { admit, isRunning, runningCall, type ListedCall } from './call-door.ts';
import { holderLeave, leaveChat, leaveEnds, notedLeave } from './leave-rule.ts';
import { liveLeg, release, setShare, sharesOf, type Guest, type Member, type OpenCall } from './call-members.ts';
import { endLeftOpen, keepOpenRow } from './open-rows.ts';
import type { CallShare, CallShareKind } from '../../shared/model/call-share.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { callRowId, deviceNote, applyNote, followLines, type AudioHandoff, lineOf, notedDevice, personHere, quiet, thisPc, withoutDevices, writeCallRow } from './call-row.ts';
import { noteByPeer, otherPerson } from './call-peer.ts';

/** KI-Runde 17.11.2026: a call running on this PC right now – its chat, so the fold and the voice can read the live state. */
export interface RunningCall { callId: string; conversationId: string }

export { callRowId, callRunning, thisPc, writeCallRow } from './call-row.ts'; // their home; named here as before
export { attachKind, type AttachKind } from './call-attach.ts';

/** What a take gave: the call, its holder now, whether it answered a ring, and the row as it reads now. */
export interface Taken { callId: string; holder: string; answered: boolean; record: CallRecord }

/** What attach() did: its kind, how the call names the device, and – answer or take – the take. */
export interface Attached { kind: AttachKind; callId: string; holder: string; taken?: Taken }

export class CallLog {
  private readonly services: () => RuntimeServices;
  private readonly calls = new Map<string, OpenCall>();
  /** Owner 19.11.2026: calls another PC holds that devices of this PC joined. */
  private readonly guests = new Map<string, Guest>();
  private readonly listening: Array<() => void>;
  /** Devices that went out of a call – taken over, or left with calls.end ('<callId> <key>', newest last, bounded): a late line of theirs is a line of it, never the device again. */
  private gone: string[] = [];
  /** Who is told that a call of this PC ended (the call voice's hand-over; `handOver` false: it left this PC another way). */
  private ending: Array<(conversationId: string, callId: string, handOver: boolean) => void> = [];
  /** Who is told that a call opened on this PC (the call voice opens its session). */
  private starting: Array<(conversationId: string, callId: string) => void> = [];
  /** The rings' list (wiring.ts sets it): the call running in a chat, also one another reachable PC holds. */
  listed?: ListedCall;

  constructor(services: () => RuntimeServices) {
    this.services = services;
    const bus = this.s.bus;
    this.listening = [
      bus.on('message.created', (message) => { this.noted(message); this.heard(message); }),
      bus.on('message.updated', (message) => {
        this.left(message);
        this.guest(message);
        this.heard(message);
        if (message.editedAt !== undefined && message.state === 'final' && !callRecord(message)) this.follow(message.conversationId, message.id, message);
      }),
      bus.on('message.removed', ({ id, conversationId }) => this.follow(conversationId, id)),
    ];
  }

  private get s(): RuntimeServices { return this.services(); }

  /**
   * This device's call in the chat: the one open there (also one it joined), else the one running there – `callId` or
   * another device's, come into as attach() says (call-attach.ts) –, else a new row (`opened` runs then). `signal`:
   * the device's connection – its closing makes it leave. Throws not_found for an unknown chat, forbidden for a chat whose
   * call is not the person's.
   */
  start(conversationId: string, device: CallDevice, signal?: AbortSignal, callId?: string, how: { opened?: () => void } = {}): string {
    const has = (members: readonly Member[]) => members.some((member) => member.device.key === device.key);
    const named = <T>(map: Map<string, T>) => [...(callId && map.has(callId) ? [map.get(callId)!] : []), ...map.values()];
    const open = named(this.calls).find((call) => call.conversationId === conversationId && has([call.holder, ...call.joined]))
      ?? named(this.guests).find((guest) => guest.conversationId === conversationId && has(guest.members));
    if (open) { this.again(open.id, device, signal); return open.id; }
    if (callId && this.gone.includes(`${callId} ${device.key}`)) return callId; // B-081: it went out of the call (taken over, left); this late line joins it
    const s = this.s;
    if (!s.chats.get(conversationId)) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
    admit(s, conversationId);
    const running = (callId && isRunning(s, conversationId, callId) ? callId : runningCall(s, conversationId, this.listed, this.calls.values()));
    if (running) return this.attach(conversationId, running, device, { signal }).callId;
    const now = s.clock.now();
    const id = syncedId(s.db, 'call', now); // 3.1.91: a call's id is a stamp like a chat's or a task's ("1.3.812")
    const text = `Call from ${device.name}`;
    const pc = thisPc(s);
    const record: CallRecord = { id, participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}), ...personHere(s), ...(device.personId ? { personId: device.personId } : {}), startedAt: now, lines: [], audio: 1, audioSeq: 1 }; // the first leg of its person has the sound
    const row = s.chats.send({ conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text }, call: record } });
    this.open({ id, rowId: row.id, conversationId, seq: row.seq, holder: this.member(id, device, signal), joined: [] }, signal);
    how.opened?.();
    return id;
  }

  /** Calls v3: this device comes into the call as call-attach.ts decides (answer, take or join) – the only way into a call there is. */
  attach(conversationId: string, callId: string, device: CallDevice, options: { signal?: AbortSignal; handoff?: boolean } = {}): Attached {
    admit(this.s, conversationId);
    const { record, state } = this.row(conversationId, callId);
    const handoff = options.handoff !== false, asked = attachOrRefuse(record, state, device, callId), kind = asked === 'take' && !handoff ? 'join' : asked; // the Join of a person's other device is the explicit handoff; false joins without the sound
    if (kind === 'join') return { kind, callId, holder: this.joinDevice(conversationId, callId, device, options.signal, handoff) };
    const taken = this.take(conversationId, callId, device, options.signal);
    return { kind, callId, holder: taken.holder, taken };
  }

  /**
   * B-081: this device takes the call `callId` of the chat – it answers a ring or takes its person's call from their other
   * device (also one on another PC: the synced row tells that PC). Only attach() calls it, after attachKind said answer or take.
   * The devices joined beside the call stay in it; on a take the earlier holder too, as its person's quiet leg (call-attach.ts).
   */
  private take(conversationId: string, callId: string, device: CallDevice, signal?: AbortSignal): Taken {
    const s = this.s;
    const held = this.calls.get(callId);
    const guest = this.guests.get(callId);
    const { row, record, state } = this.row(conversationId, callId);
    if (state !== 'ringing' && state !== 'running') throw new WorkforceError('conflict', 'The call already ended.', { details: { callId } });
    const now = s.clock.now();
    const pc = thisPc(s);
    const participant = `device:${device.key}`;
    if (held && held.holder.device.key === device.key && record.participant === participant) { this.again(callId, device, signal); return { callId, holder: callHolder(record), answered: false, record }; }
    const answered = state === 'ringing';
    const quiet = !answered && record.participant !== participant ? quietHolder(record) : undefined; // 3.1.182: it stays in, quiet
    const mine = this.member(callId, device, signal); // a device that comes in again keeps what it shows
    const kept = quiet && held && held.holder.device.key !== device.key ? [held.holder] : [];
    const stay = [...kept, ...(held?.joined ?? []), ...(guest?.members ?? [])].filter((member) => { if (member.device.key !== device.key) return true; member.off(); mine.shows = member.shows; return false; });
    if (held) { if (kept.length) this.calls.delete(callId); else { held.joined = []; this.letGo(held); } } // another device of this PC had it (kept: in, quiet)
    this.guests.delete(callId);
    this.back(callId, device.key);
    const rest = withoutDevices(record, [this.who(device.key)]);
    const joined = [...(rest.joined ?? []), ...(quiet ? [quiet] : [])];
    const taking: CallRecord = heldBy({ ...rest, ...(joined.length ? { joined } : {}), participant, name: device.name, ...(pc ? { pc } : {}), ...personHere(s), ...(answered && record.ring ? { ring: { ...record.ring, answeredAt: now } } : {}) }, device);
    if (!pc) delete taking.pc; delete taking.holderOut; delete taking.audio; // the earlier holder's stamp is not the new holder's: the take stamps it (its person's other legs lose theirs)
    const next = grantAudio(taking, callHolder(taking));
    writeCallRow(s, row.id, () => next);
    this.open({ id: callId, rowId: row.id, conversationId, seq: row.seq, holder: mine, joined: stay }, signal);
    return { callId, holder: callHolder(next), answered, record: next };
  }

  /**
   * Owner 19.11.2026: this device joins the running call `callId` beside the devices already in it (another person's
   * device, call-attach.ts); only it leaves again (calls.end, its connection closing). Returns how the call names it (callHolder form). 10.12.2026: a person's first leg has the sound, a later one only with `handoff` (attach()'s explicit Join, asked against the row's audio epoch).
   */
  joinDevice(conversationId: string, callId: string, device: CallDevice, signal?: AbortSignal, handoff = false): string {
    const { row, record, state } = this.row(conversationId, callId);
    if (state !== 'running') throw new WorkforceError('conflict', 'The call is not running.', { details: { callId } });
    const me = this.who(device.key);
    if (callHolder(record) === me) { this.again(callId, device, signal); return me; } // it holds the call already
    const member = this.member(callId, device, signal);
    const others = (members: readonly Member[]) => members.filter((other) => { if (other.device.key !== device.key) return true; other.off(); member.shows = other.shows; return false; });
    const call = this.calls.get(callId);
    if (call) call.joined = [...others(call.joined), member];
    else {
      this.guests.set(callId, { id: callId, rowId: row.id, conversationId, seq: row.seq, members: [...others(this.guests.get(callId)?.members ?? []), member] });
      keepOpenRow(this.s, row.id, true);
    }
    this.back(callId, device.key);
    if (!callMember(record, me) || (handoff && !audioHeldBy(record, me))) this.note(conversationId, callId, this.entry(device), false, false, handoff ? { seen: audioEpoch(record) } : undefined);
    if (signal?.aborted) this.end(callId, device.key, true);
    return me;
  }

  /** A device of this PC as a call names it (callHolder form: '<pc>/device:<key>'). */
  who(deviceKey: string): string {
    const pc = thisPc(this.s);
    return callHolder({ ...(pc ? { pc } : {}), participant: `device:${deviceKey}` });
  }

  /** B-081: the holder of an open call of this PC (callHolder of its row), else undefined. */
  holder(callId: string): string | undefined {
    const call = this.calls.get(callId);
    return call ? this.who(call.holder.device.key) : undefined;
  }

  /** B-081: the call's record (open here or in the chat), else undefined. */
  record(conversationId: string, callId: string): CallRecord | undefined {
    const rowId = this.calls.get(callId)?.rowId ?? this.guests.get(callId)?.rowId ?? callRowId(this.s, conversationId, callId);
    const row = rowId ? quiet(() => this.s.chats.message(rowId), undefined) : undefined;
    return row ? callRecord(row) : undefined;
  }

  /** What a device of this PC shows in a call held here (calls.share, null: nothing) – on its leg, so it goes with it. */
  share(callId: string, deviceKey: string, kind: CallShareKind | null): void { setShare(this.legs(callId), deviceKey, kind); }
  /** Who shows what in a call held here (call.look, "## Live call"). */
  shares(callId: string): CallShare[] { return sharesOf(this.legs(callId)); }
  private legs(callId: string): Member[] { const call = this.calls.get(callId); return call ? [call.holder, ...call.joined] : []; }

  /** B-081: an agent joins a call of this PC (the talker gave it a line): it is in record.agents from now on. */
  join(conversationId: string, callId: string, agentId: string): void {
    const rowId = this.calls.get(callId)?.rowId ?? callRowId(this.s, conversationId, callId);
    if (rowId) writeCallRow(this.s, rowId, (record) => (record.agents?.includes(agentId) ? record : { ...record, agents: [...(record.agents ?? []), agentId] }));
  }

  /**
   * A device leaves its call (no device: the whole call ends). A joined device leaves alone; the holder gives the call to
   * the next device in it (handOn), and the last one ends it. A device not in the call: forbidden. `dropped`: its
   * connection closed – unlike a leave with calls.end, its next line names the call and is in again.
   */
  end(callId: string, deviceKey?: string, dropped = false): void {
    const guest = this.guests.get(callId);
    if (guest) { this.leaveGuest(guest, deviceKey, dropped); return; }
    const call = this.calls.get(callId);
    if (!call) return;
    if (deviceKey !== undefined && deviceKey !== call.holder.device.key) {
      const out = call.joined.find((member) => member.device.key === deviceKey);
      if (!out) throw new WorkforceError('forbidden', 'This call belongs to another device.');
      out.off();
      call.joined = call.joined.filter((member) => member !== out);
      if (!dropped) this.out(callId, deviceKey);
      this.note(call.conversationId, callId, this.entry(out.device), true);
      return;
    }
    if (deviceKey !== undefined && !dropped) this.out(callId, deviceKey);
    const chat = deviceKey !== undefined ? leaveChat(this.s, call.conversationId) : undefined;
    if (chat && !dropped && !chat.room) this.hushOut(call); // calls end quiet legs; room devices leave independently
    if (chat && !leaveEnds(holderLeave(call, this.record(call.conversationId, call.id), dropped), chat) && this.handOn(call)) return;
    this.calls.delete(callId);
    release([call.holder, ...call.joined]);
    this.write(call.rowId, (record) => ({ ...record, endedAt: this.s.clock.now() }));
    keepOpenRow(this.s, call.rowId, false);
    // KI-Runde 17.11.2026 (decision 8.4): the call's voice does its last act with the whole call in its session.
    this.tell(call, true);
  }

  /** The listeners of a call's end; `handOver` false: it left this PC without an end here (taken by another PC, its row deleted). */
  private tell(call: OpenCall, handOver: boolean): void {
    for (const listener of this.ending) { try { listener(call.conversationId, call.id, handOver); } catch (error) { this.s.log.warn('call end listener failed', { callId: call.id, error: String(error) }); } }
  }

  /** KI-Runde 17.11.2026: told when a call of this PC ends (the voice's hand-over, wiring.ts); returns its end. */
  onEnd(listener: (conversationId: string, callId: string, handOver: boolean) => void): () => void {
    this.ending.push(listener);
    return () => { this.ending = this.ending.filter((other) => other !== listener); };
  }

  /** KI-Runde 17.11.2026 (decision 7.1): told when a call opens on this PC – started or taken (the voice opens its session); returns its end. */
  onStart(listener: (conversationId: string, callId: string) => void): () => void {
    this.starting.push(listener); return () => { this.starting = this.starting.filter((other) => other !== listener); };
  }

  /** KI-Runde 17.11.2026: the calls running on this PC right now (the fold asks whether its agent is in one). */
  running(): RunningCall[] { return [...this.calls.values()].map((call) => ({ callId: call.id, conversationId: call.conversationId })); }
  /** S1: a device of this PC is in the call now by its own connection (call-members.ts liveLeg) – call-peer.ts asks before it routes a signal. */
  live(conversationId: string, callId: string, deviceKey: string): boolean { return liveLeg(this.calls.get(callId), this.guests.get(callId), this.record(conversationId, callId)?.holderOut === true, deviceKey); }

  /** Whether an agent of this company is in a call running on this PC right now (a member of its chat). */
  inCall(agentId: string): boolean {
    return this.running().some((call) => quiet(() => this.s.chats.members(call.conversationId), []).some((member) => member.memberId === agentId && member.kind === 'agent' && member.leftAt === undefined));
  }

  /** Shutdown: the calls are let go; their rows end at the next start (endLeftOpen), when the end can travel. */
  stop(): void {
    for (const call of this.calls.values()) release([call.holder, ...call.joined]);
    for (const guest of this.guests.values()) release(guest.members);
    this.calls.clear();
    this.guests.clear();
    this.ending = []; // a shutdown is no end of a call: the voice's own stop() handles its open lines
    this.starting = [];
    for (const off of this.listening.splice(0)) off();
  }

  /** Start-up: the calls this PC left open (a stop or a crash) end at their last line; its devices leave the others (open-rows.ts). */
  endLeftOpen(): number {
    return endLeftOpen(this.s, (rowId, change) => this.write(rowId, change), (conversationId, callId, device) => this.note(conversationId, callId, device, true));
  }

  /** The call row of `callId` in the chat, its record and state; not_found without one. */
  private row(conversationId: string, callId: string): { row: Message; record: CallRecord; state: CallState } {
    const s = this.s;
    const rowId = this.calls.get(callId)?.rowId ?? this.guests.get(callId)?.rowId ?? callRowId(s, conversationId, callId);
    const row = rowId ? quiet(() => s.chats.message(rowId), undefined) : undefined;
    const record = row ? callRecord(row) : undefined;
    if (!row || !record || row.conversationId !== conversationId) throw new WorkforceError('not_found', 'Call not found.', { details: { callId } });
    return { row, record, state: callState(record, s.clock.now()) };
  }

  /** A device of this PC in a call: its connection closing makes it leave. */
  private member(callId: string, device: CallDevice, signal?: AbortSignal): Member {
    const leave = () => { try { this.end(callId, device.key, true); } catch { /* it is out already */ } };
    signal?.addEventListener('abort', leave, { once: true });
    return { device, off: () => signal?.removeEventListener('abort', leave) };
  }

  /** 3.1.182: the device with the person's sound hung up – their quiet legs leave with it (a drop hands on instead). */
  private hushOut(call: OpenCall): void {
    const quiet = quietLegs(call.holder.device, call.joined);
    call.joined = call.joined.filter((member) => !quiet.includes(member));
    for (const leg of quiet) { leg.off(); this.out(call.id, leg.device.key); this.note(call.conversationId, call.id, this.entry(leg.device), true); }
    this.write(call.rowId, (record) => withoutDevices(record, quietLegs(call.holder.device, (record.joined ?? []).map((leg) => ({ device: leg }))).map((leg) => callHolder(leg.device)))); // theirs on other PCs of theirs
  }

  /** The holder leaves while other devices are in: one of this PC holds the call next, else one on a reachable PC. */
  private handOn(call: OpenCall): boolean {
    const next = call.joined.shift();
    if (next) {
      call.holder.off();
      call.holder = next;
      this.write(call.rowId, (record) => holderStamp(heldBy({ ...withoutDevices(record, [this.who(next.device.key)]), participant: `device:${next.device.key}`, name: next.device.name }, next.device), (record.joined ?? []).find((leg) => callHolder(leg) === this.who(next.device.key)))); // its own stamp comes with it, the leaving holder's does not
      return true;
    }
    const pc = thisPc(this.s);
    const reachable = (device: CallJoin) => Boolean(device.pc && device.pc !== pc && quiet(() => this.s.devices.online(device.pc!), false));
    const joined = (this.record(call.conversationId, call.id)?.joined ?? []).filter(reachable);
    const away = joined.find((device) => !otherPerson(this.s, device.pc!));
    if (!away) { // Team-Call: other people are still in – the call stays with this PC, its row says the holder is out
      if (!joined.length) return false;
      call.holder.off();
      delete call.holder.shows; // the leg stays as the call's place, its device is gone
      return this.write(call.rowId, (record) => ({ ...record, holderOut: true }));
    }
    // that PC writes the call from now on (guest() there); here left() lets it go
    return this.write(call.rowId, (record) => holderStamp({ ...withoutDevices(record, [callHolder(away)]), participant: away.participant, name: away.name, pc: away.pc, person: away.person, personId: away.personId }, (record.joined ?? []).find((leg) => callHolder(leg) === callHolder(away))));
  }

  /** Devices of this PC leave a call another PC holds (no device: all of them), each with its note for the holder PC. */
  private leaveGuest(guest: Guest, deviceKey: string | undefined, dropped: boolean): void {
    const out = guest.members.filter((member) => deviceKey === undefined || member.device.key === deviceKey);
    release(out);
    guest.members = guest.members.filter((member) => !out.includes(member));
    if (!guest.members.length) { this.guests.delete(guest.id); keepOpenRow(this.s, guest.rowId, false); }
    for (const member of out) {
      if (!dropped) this.out(guest.id, member.device.key);
      this.note(guest.conversationId, guest.id, this.entry(member.device), true, !dropped);
    }
  }

  /** How the call row names a device of this PC (CallRecord.joined). */
  private entry(device: CallDevice): CallJoin {
    const pc = thisPc(this.s);
    return { participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}), ...personHere(this.s), ...(device.personId ? { personId: device.personId } : {}) };
  }

  /** A device's join or leave as a quiet note of the call (call-row.ts deviceNote): the holder PC writes it into the row (noted). */
  private note(conversationId: string, callId: string, device: CallJoin, left: boolean, hungUp = false, handoff?: AudioHandoff): void {
    const note = deviceNote(conversationId, callId, device, left, hungUp, handoff); // Team-Call: to another person's PC holding the call by the mesh (its sync takes no system rows)
    try { if (!noteByPeer(this.s, this.record(conversationId, callId)?.pc, conversationId, callId, device, left, hungUp, handoff)) this.s.chats.send(note); } catch (error) { this.s.log.warn('call join note not stored', { callId, error: String(error) }); }
  }

  /** A join or leave note of a call this PC holds (written here or synced): the row's devices follow it. */
  private noted(message: Message): void {
    const noted = notedDevice(message);
    const call = noted ? this.calls.get(noted.callId) : undefined;
    if (!noted || !call || message.conversationId !== call.conversationId) return;
    this.write(call.rowId, (record) => applyNote(record, noted));
    const now = noted.left ? this.record(call.conversationId, call.id) : undefined;
    if (now && leaveEnds(notedLeave(now, noted), leaveChat(this.s, call.conversationId))) this.end(call.id);
  }

  /** Team-Call: the holder's device is back in a call it left while other people stayed (holderOut): its connection counts again. */
  private again(callId: string, device: CallDevice, signal?: AbortSignal): void {
    const call = this.calls.get(callId);
    if (!call || call.holder.device.key !== device.key || !this.record(call.conversationId, callId)?.holderOut) return;
    call.holder.off();
    call.holder = this.member(callId, device, signal);
    this.back(callId, device.key);
    this.write(call.rowId, (record) => { const next = { ...record }; delete next.holderOut; return next; });
  }

  /** The device went out of the call with calls.end (or was taken over): a late line of it is a line only. */
  private out(callId: string, deviceKey: string): void {
    const key = `${callId} ${deviceKey}`;
    this.gone = [...this.gone.filter((entry) => entry !== key), key].slice(-50);
  }

  /** The device is in the call again (it joined or took it). */
  private back(callId: string, deviceKey: string): void {
    this.gone = this.gone.filter((entry) => entry !== `${callId} ${deviceKey}`);
  }

  /** Owner 19.11.2026: a device of this PC is a guest in `callId` and the PC that holds it is reachable – that PC's call voice answers the lines said here. */
  relays(conversationId: string, callId: string): boolean {
    const pc = this.guests.has(callId) ? this.record(conversationId, callId)?.pc : undefined;
    return pc !== undefined && quiet(() => this.s.devices.online(pc), false);
  }

  /** A row of a call devices of this PC joined as guests: ended – they go; it names one of them the holder – this PC writes the call from now on. */
  private guest(message: Message): void {
    const record = callRecord(message);
    const guest = record && !this.calls.has(record.id) ? this.guests.get(record.id) : undefined;
    if (!record || !guest) return;
    const holder = guest.members.find((member) => this.who(member.device.key) === callHolder(record));
    if (callState(record, this.s.clock.now()) === 'running' && !holder) return;
    this.guests.delete(guest.id);
    if (holder) this.open({ id: guest.id, rowId: guest.rowId, conversationId: guest.conversationId, seq: guest.seq, holder, joined: guest.members.filter((member) => member !== holder) });
    else { release(guest.members); keepOpenRow(this.s, guest.rowId, false); }
  }

  /** A final row of an open call's chat after its row joins its lines (once; edits come through follow). */
  private heard(message: Message): void {
    for (const call of [...this.calls.values()]) {
      const line = lineOf(this.s, call, message);
      if (line) this.write(call.rowId, (record) => (record.lines.some((entry) => entry.messageId === line.messageId) ? record : { ...record, lines: [...record.lines, line].slice(-CALL_LINES) }));
    }
  }

  /**
   * A row was edited (`message`) or deleted: its line follows in every call row of this PC that names it – open or ended –
   * with the new text, or out. A deleted open call row ends that call here: nothing is left to write.
   */
  private follow(conversationId: string, messageId: string, message?: Message): void {
    for (const call of [...this.calls.values()]) {
      if (!message && call.rowId === messageId) { this.calls.delete(call.id); release([call.holder, ...call.joined]); keepOpenRow(this.s, call.rowId, false); this.tell(call, false); }
    }
    for (const guest of [...this.guests.values()]) {
      if (!message && guest.rowId === messageId) { this.guests.delete(guest.id); release(guest.members); keepOpenRow(this.s, guest.rowId, false); }
    }
    followLines(this.s, conversationId, messageId, message);
  }

  /** A call this PC writes from now: lines join it, the next start knows it, its voice hears it opened (a closed connection: it is out at once). */
  private open(call: OpenCall, signal?: AbortSignal): void {
    this.calls.set(call.id, call);
    keepOpenRow(this.s, call.rowId, true);
    if (signal?.aborted) { this.end(call.id, call.holder.device.key); return; }
    for (const listener of this.starting) { try { listener(call.conversationId, call.id); } catch (error) { this.s.log.warn('call start listener failed', { callId: call.id, error: String(error) }); } }
  }

  /** B-081: an open call's row shows another holder (another device took it, here or by sync): it goes without an end. */
  private left(message: Message): void {
    const record = callRecord(message);
    const call = record ? this.calls.get(record.id) : undefined;
    if (record && call && call.rowId === message.id && this.holder(call.id) !== callHolder(record)) { this.letGo(call, callMember(record, this.holder(call.id)!)); this.tell(call, false); }
  }

  /** The call is another device's now: no end is written, a late line of the old device still joins it (start); the devices of this PC joined beside it – `quiet`: the old holder too (3.1.182) – stay in as guests. */
  private letGo(call: OpenCall, quiet = false): void {
    this.calls.delete(call.id);
    keepOpenRow(this.s, call.rowId, false);
    if (!quiet) { call.holder.off(); this.out(call.id, call.holder.device.key); }
    const members = quiet ? [call.holder, ...call.joined] : call.joined;
    if (!members.length) return;
    this.guests.set(call.id, { id: call.id, rowId: call.rowId, conversationId: call.conversationId, seq: call.seq, members });
    keepOpenRow(this.s, call.rowId, true);
  }

  private write(rowId: string, change: (record: CallRecord) => CallRecord): boolean {
    return writeCallRow(this.s, rowId, change);
  }
}
