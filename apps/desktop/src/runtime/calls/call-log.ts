// A call is one value in its chat: one quiet status row per call, written only by the PC of the device holding it.
// calls.start opens it (or returns the device's open one); its meta.call (CallRecord) is the call: stamp id, device
// ('device:<key>', name), startedAt, endedAt and the newest CALL_LINES lines. It syncs like any message; one writer.
// It ends with calls.end (when: leave-rule.ts), its connection closing, or this runtime stopping (then at the next
// start, endLeftOpen). A device takes a call (a ring, ring.ts, or its person's own call): the row becomes its own; a PC
// whose open call shows another holder lets it go without an end (`gone`). `onStart`/`onEnd` tell the call's live
// parts (live/hub.ts). More devices join a running call (joinDevice, record.joined) and leave alone; when the holder leaves the
// next device holds it (this PC's first, else one on a reachable PC) and it ends with the last one. A join or leave is a quiet
// note of the call (details {callId, device, left}) the holding PC writes into the row. A device of this PC in a call another
// PC holds is a guest here (its plain lines marked relay). A line naming a running call its device is not in (connection
// closed) joins it again – not one that left with calls.end (`gone`). A device names its person (personHere); a note for
// another person's PC goes by the mesh (call-peer.ts); the holder leaving while only other people are in leaves the call
// with this PC (holderOut) until the last one is out, or it is back (again).
// start()/attach() are the one door (call-door.ts) asking the one rule (call-attach.ts); a take keeps the earlier holder
// in as its person's quiet leg, the holder's hang-up takes them along (hushOut). A leave of a call that goes on: call-leave.ts.
// Owns: open calls, their rows, lines, devices, takes and who is told of an end. Never: audio, pictures, wakes, rings.

import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { syncedId } from '../numbers/index.ts';
import { callHolder, callMember, callRecord, callState, type CallDevice, type CallJoin, type CallRecord, type CallState } from '../../shared/model/call.ts';
import { audioEpoch } from '../../shared/model/call-audio.ts';
import { askedKind, attachOrRefuse, quietHolder, soundOnOther, type Attached, type AttachKind, type Taken } from './call-attach.ts';
import { admittedNote, requireRoom } from './topics/admission.ts';
import { prepareTransfer, sendTransfer } from './topics/transfer.ts';
import { admit, isRunning, refuseElsewhere, runningCall, type ListedCall } from './call-door.ts';
import { dropLeg, handOn, hushOut, lateRow, leaveBeside, leaveGuest, lose, uncounted, writeNoted, type LeaveWays } from './call-leave.ts';
import { holderLeave, leaveChat, leaveEnds, notedLeave } from './leave-rule.ts';
import { Gone, Lost, OverStays, legOf, legsOfKey, Listeners, liveLeg, relinkLegs, release, replaced, setShare, sharesOf, without, type Guest, type Member, type OpenCall, type RunningCall } from './call-members.ts';
import { realTimers, type Timers } from '../flow/timers.ts';
import { endLeftOpen, keepOpenRow } from './open-rows.ts';
import type { CallShare, CallShareKind } from '../../shared/model/call-share.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { RuntimeServices } from '../contracts.ts';
import { callRowId, withLine, deviceNote, followLines, handoffOf, joinOf, lineOf, personHere, quiet, signsAs, soundToHolder, takenRow, thisPc, unanswered, unsigned, writeCallRow, type AudioHandoff, type RecordingNote } from './call-row.ts';
import { noteByPeer, notedHere, pcLeft, recordingToHolder } from './call-peer.ts';
import { HeardNotes, onAgain } from './heard-notes.ts';
import { earlierStay, phoneElsewhere, phoneKey } from './phone-legs.ts';
import { isOver, legStay, movedOn, othersStay, over, sameStay, stayed } from './stay.ts';
export { callRowId, callRunning, callStartedAt, thisPc, writeCallRow } from './call-row.ts';
export { attachKind, type Attached, type AttachKind, type Taken } from './call-attach.ts';
export type { RunningCall } from './call-members.ts';

export class CallLog {
  private readonly services: () => RuntimeServices; private readonly calls = new Map<string, OpenCall>();
  /** Calls another PC holds that devices of this PC joined. */
  private readonly guests = new Map<string, Guest>(); private readonly listening: Array<() => void>; private readonly timers: Timers;
  private readonly gone = new Gone(); private readonly lost = new Lost(); // `lost`: their connection closed for good (call-leave.ts handedLate, strays)
  /** The stays that hung up as this PC heard it ('<callId> <stay>', stay.ts). */
  private readonly over = new OverStays();
  /** Who is told that a call of this PC ended (the call voice's hand-over; `handOver` false: it left this PC another way). */
  private readonly ending = new Listeners<[conversationId: string, callId: string, handOver: boolean]>();
  /** Who is told that a call opened on this PC (the call voice opens its session). */
  private readonly starting = new Listeners<[conversationId: string, callId: string]>();
  /** The rings' list (wiring.ts sets both): the call running in a chat, also one another reachable PC holds; and the chat of any running call. */
  listed?: ListedCall; chatOf?: (callId: string) => string | undefined;
  /** What a leave of a call that goes on reaches here (call-leave.ts). */
  private readonly leave: LeaveWays;

  constructor(services: () => RuntimeServices, timers: Timers = realTimers) {
    this.services = services; this.timers = timers;
    this.leave = {
      get s() { return services(); },
      write: (rowId, change) => this.write(rowId, change),
      record: (conversationId, callId) => this.record(conversationId, callId), who: (deviceKey) => this.who(deviceKey),
      left: (conversationId, callId, device, hungUp, says) => this.note(conversationId, callId, device, true, hungUp, undefined, says),
      out: (callId, device) => this.out(callId, device.key, device.stay), lost: (callId, deviceKey, others, holder) => this.lost.add(callId, deviceKey, others, holder),
      stay: (callId, deviceKey) => legsOfKey(deviceKey, [this.calls.get(callId), this.guests.get(callId)])[0]?.device.stay,
      here: (callId, deviceKey) => legsOfKey(deviceKey, [this.calls.get(callId), this.guests.get(callId)]).length > 0,
    };
    const bus = this.s.bus;
    this.listening = [
      bus.on('message.created', (message) => { this.noted(message); this.heard(message); this.late(message); }),
      bus.on('message.updated', (message) => {
        const lost = this.left(message);
        this.guest(message);
        if (lost) this.note(message.conversationId, lost.callId, lost.device, false, false, lost.handoff);
        this.heard(message);
        this.late(message);
        if (message.editedAt !== undefined && message.state === 'final' && !callRecord(message)) this.follow(message.conversationId, message.id, message);
      }),
      bus.on('message.removed', ({ id, conversationId }) => this.follow(conversationId, id)), onAgain(bus, (message) => this.noted(message, true)),
    ];
  }

  private get s(): RuntimeServices { return this.services(); }
  /**
   * This device's call in the chat: the one open there (also one it joined), else the one running there – `callId` or
   * another device's, come into as attach() says (call-attach.ts) –, else a new row (`opened` runs then). `signal`:
   * the device's connection – its closing makes it leave. Throws not_found for an unknown chat, forbidden for a chat whose
   * call is not the person's.
   */
  start(conversationId: string, device: CallDevice, signal?: AbortSignal, callId?: string, how: { opened?: () => void; handoff?: boolean } = {}): string {
    if (callId && this.ended(callId, this.record(conversationId, callId), device.stay)) return callId; // this late line joins no more
    const has = (members: readonly Member[]) => members.some((member) => member.device.key === device.key);
    const named = <T>(map: Map<string, T>) => [...(callId && map.has(callId) ? [map.get(callId)!] : []), ...map.values()];
    const open = named(this.calls).find((call) => call.conversationId === conversationId && has([call.holder, ...call.joined]))
      ?? named(this.guests).find((guest) => guest.conversationId === conversationId && has(guest.members));
    if (open) { this.again(open.id, device, signal); return open.id; }
    if (callId && this.gone.has(callId, device.key)) return callId; // it went out of the call (taken over, left); this late line joins it
    const s = this.s;
    if (!s.chats.get(conversationId)) throw new WorkforceError('not_found', 'Chat not found.', { details: { conversationId } });
    const running = (callId && isRunning(s, conversationId, callId) ? callId : runningCall(s, conversationId, this.listed, this.calls.values()));
    if (running) return this.attach(conversationId, running, device, { signal, ...(how.handoff !== undefined ? { handoff: how.handoff } : {}) }).callId;
    admit(s, conversationId);
    const now = s.clock.now(), id = syncedId(s.db, 'call', now), text = `Call from ${device.name}`;
    const pc = thisPc(s);
    const record: CallRecord = { id, participant: `device:${device.key}`, name: device.name, ...(pc ? { pc } : {}), ...(device.signs ? { signs: this.who(device.key) } : {}), ...(device.stay ? { stays: { [this.who(device.key)]: device.stay } } : {}), ...personHere(s), ...(device.personId ? { personId: device.personId } : {}), startedAt: now, lines: [] };
    const row = s.chats.send({ conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text }, call: record } });
    this.open({ id, rowId: row.id, conversationId, seq: row.seq, holder: this.member(id, device, signal), joined: [] }, signal);
    how.opened?.();
    return id;
  }

  /** This device comes into the call as call-attach.ts decides (answer, take or join); `there`: a ring is answered only on the PC that rang. */
  attach(conversationId: string, callId: string, device: CallDevice, options: { signal?: AbortSignal; handoff?: boolean; there?: boolean } = {}): Attached {
    const { record, state } = this.row(conversationId, callId);
    if (this.ended(callId, record, device.stay)) throw new WorkforceError('conflict', 'This device hung up already.', { details: { callId } }); // a Join that comes late
    if (state === 'running') requireRoom(this.s, conversationId, callId, record, device.personId);
    admit(this.s, conversationId);
    if (options.there) refuseElsewhere(this.s, record, state, callId, device);
    const kind = askedKind(attachOrRefuse(record, state, device, callId), options.handoff), past = earlierStay(this.s, record, device);
    const joined = kind === 'join' ? this.joinDevice(conversationId, callId, device, options.signal, options.handoff === true) : undefined;
    const taken = joined === undefined ? this.take(conversationId, callId, device, options.signal) : undefined;
    if (past) this.hangUp(callId, device.key, past, device.stay);
    if (kind === 'join' || !taken) return { kind: 'join', callId, holder: joined! };
    return { kind, callId, holder: taken.holder, taken };
  }

  /** This device takes the call `callId` of the chat – it answers a ring or takes its person's call from their other
   * device (also one on another PC: the synced row tells that PC). Only attach() calls it, after attachKind said answer or take.
   * The devices joined beside the call stay in it; on a take the earlier holder too, as its person's quiet leg (call-attach.ts). */
  private take(conversationId: string, callId: string, device: CallDevice, signal?: AbortSignal): Taken {
    const s = this.s, held = this.calls.get(callId), guest = this.guests.get(callId);
    const { row, record, state } = this.row(conversationId, callId);
    if (state !== 'ringing' && state !== 'running') throw new WorkforceError('conflict', 'The call already ended.', { details: { callId } });
    const participant = `device:${device.key}`;
    if (held && held.holder.device.key === device.key && record.participant === participant) {
      this.again(callId, device, signal);
      writeCallRow(s, row.id, soundToHolder); // asking again brings its person's sound back
      return { callId, holder: callHolder(record), answered: false, record };
    }
    const answered = state === 'ringing', quiet = !answered && record.participant !== participant ? quietHolder(record) : undefined; // it stays in, quiet
    const mine = this.member(callId, device, signal); // a device that comes in again keeps what it shows
    const kept = quiet && held && held.holder.device.key !== device.key ? [held.holder] : [];
    const stay = replaced([...kept, ...(held?.joined ?? []), ...(guest?.members ?? [])], mine);
    if (held) { if (kept.length) this.calls.delete(callId); else { held.joined = []; this.letGo(held); } } // another device of this PC had it (kept: in, quiet)
    this.guests.delete(callId);
    this.gone.drop(callId, device.key);
    const next = takenRow(s, record, device, this.who(device.key), quiet, answered ? s.clock.now() : undefined);
    prepareTransfer(s, row, record, next);
    writeCallRow(s, row.id, () => next);
    this.open({ id: callId, rowId: row.id, conversationId, seq: row.seq, holder: mine, joined: stay, notes: held?.notes }, signal);
    return { callId, holder: callHolder(next), answered, record: next };
  }

  /**
   * This device joins the running call `callId` beside the devices already in it (another person's
   * device, call-attach.ts); only it leaves again (calls.end, its connection closing). Returns how the call names it (callHolder form).
   * A person's first leg has the sound, a later one only with `handoff` (the explicit Join, asked against the leg that had it).
   */
  joinDevice(conversationId: string, callId: string, device: CallDevice, signal?: AbortSignal, handoff = false): string {
    const { row, record, state } = this.row(conversationId, callId);
    if (state !== 'running') throw new WorkforceError('conflict', 'The call is not running.', { details: { callId } });
    const me = this.who(device.key);
    if (callHolder(record) === me) { this.again(callId, device, signal); return me; } // it holds the call already
    const member = this.member(callId, device, signal);
    const call = this.calls.get(callId);
    if (call) call.joined = [...replaced(call.joined, member), member];
    else {
      this.guests.set(callId, { id: callId, rowId: row.id, conversationId, seq: row.seq, members: [...replaced(this.guests.get(callId)?.members ?? [], member), member] });
      keepOpenRow(this.s, row.id, true);
    }
    this.gone.drop(callId, device.key);
    const asked = handoffOf(record, device, handoff), entry = this.entry(device), asks = asked !== undefined && asked.from !== me;
    if (asks) member.asks = audioEpoch(record);
    if (!callMember(record, me) || unsigned(record, entry) || (device.stay && legStay(record, entry) !== device.stay) || asks) this.note(conversationId, callId, entry, false, false, asked, device.says);
    if (signal?.aborted) this.end(callId, device.key, true);
    return me;
  }

  /** A device of this PC as a call names it (callHolder form: '<pc>/device:<key>'). */
  who(deviceKey: string): string {
    const pc = thisPc(this.s);
    return callHolder({ ...(pc ? { pc } : {}), participant: `device:${deviceKey}` });
  }

  /** The holder of an open call of this PC (callHolder of its row), else undefined. */
  holder(callId: string): string | undefined {
    const call = this.calls.get(callId);
    return call ? this.who(call.holder.device.key) : undefined;
  }
  /** The call's record (open here or in the chat), else undefined. */
  record(conversationId: string, callId: string): CallRecord | undefined { const row = this.message(conversationId, callId); return row ? callRecord(row) : undefined; }
  /** 7.1.16: the sound of the device's person is on another device of theirs (soundOnOther), so this one opens no microphone. */
  soundElsewhere(conversationId: string, callId: string, device: CallDevice): boolean { const record = this.record(conversationId, callId), [leg] = legsOfKey(device.key, [this.calls.get(callId), this.guests.get(callId)]); return record !== undefined && soundOnOther(record, device, this.who(device.key), leg?.asks); }

  private rowId(conversationId: string, callId: string): string | undefined { return this.calls.get(callId)?.rowId ?? this.guests.get(callId)?.rowId ?? callRowId(this.s, conversationId, callId); }
  private message(conversationId: string, callId: string): Message | undefined {
    const rowId = this.rowId(conversationId, callId);
    return rowId ? quiet(() => this.s.chats.message(rowId), undefined) : undefined;
  }

  /** What a device of this PC shows in a call held here (calls.share, null: nothing) – on its leg, so it goes with it. */
  share(callId: string, deviceKey: string, kind: CallShareKind | null): void { setShare(this.legs(callId), deviceKey, kind); }
  /** Who shows what in a call held here (call.look, "## Live call"). */
  shares(callId: string): CallShare[] { return sharesOf(this.legs(callId)); }
  private legs(callId: string): Member[] { const call = this.calls.get(callId); return call ? [call.holder, ...call.joined] : []; }

  /** An agent joins a call of this PC: it is in record.agents from now on. */
  join(conversationId: string, callId: string, agentId: string): void {
    const rowId = this.rowId(conversationId, callId);
    if (rowId) writeCallRow(this.s, rowId, (record) => (record.agents?.includes(agentId) ? record : { ...record, agents: [...(record.agents ?? []), agentId] }));
  }

  /** The person hangs up on `deviceKey`. A phone the call names on another PC too (phone-legs.ts) is out there as well: one note says it (noted). `asked`: the stay that is over – a newer one of the same device stays in, here and there (stay.ts); `next`: that newer one, when the device only moved; `by`: the device itself, whose person pressed End. */
  hangUp(callId: string, deviceKey: string, asked?: string, next?: string, by?: CallDevice): void {
    const chat = (this.calls.get(callId) ?? this.guests.get(callId))?.conversationId ?? this.chatOf?.(callId);
    const held = this.calls.get(callId), mine = legsOfKey(deviceKey, [held, this.guests.get(callId)])[0]?.device, stay = asked ?? mine?.stay;
    if (asked && chat !== undefined && othersStay(this.record(chat, callId), `device:${deviceKey}`, asked)) throw new WorkforceError('forbidden', 'This call belongs to another device.');
    this.out(callId, deviceKey, stay, next);
    const phone = chat === undefined ? undefined : phoneElsewhere(this.s, this.record(chat, callId), deviceKey, stay);
    if (chat === undefined || !phone) {
      if (asked && by && !next && chat !== undefined && this.lost.has(callId, deviceKey) && !isOver(this.record(chat, callId), asked)) return this.note(chat, callId, { ...this.entry(by), stay: asked, ...this.lost.along(callId, deviceKey) }, true, true); // even a holder still named here (holderOut) takes only quiet stays from the loss (call-leave.ts uncounted)
      if (!asked || (mine && sameStay(asked, mine.stay))) return this.end(callId, deviceKey);
      return void (held && this.write(held.rowId, (record) => over(record, asked))); // that stay has no leg here: the other PCs read it in the row
    }
    this.note(chat, callId, next ? { ...phone, next } : phone, true, true);
    this.phoneOut(chat, callId, deviceKey, stay, next); // a note that goes by the mesh is not written here
  }

  /** A phone hung up, here or on another PC: its leg on this PC goes too, without a note of its own. `next`: it only moved, to that stay. */
  private phoneOut(conversationId: string, callId: string, key: string, stay?: string, next?: string): void {
    const call = this.calls.get(callId), guest = this.guests.get(callId);
    if (((call ?? guest)?.conversationId ?? this.chatOf?.(callId)) !== conversationId) return;
    this.out(callId, key, stay, next);
    if (call) call.joined = without(call.joined, key, stay);
    if (guest) guest.members = without(guest.members, key, stay);
    if (guest && !guest.members.length) { this.guests.delete(callId); keepOpenRow(this.s, guest.rowId, false); }
    if (call?.holder.device.key === key && sameStay(stay, call.holder.device.stay) && !this.record(conversationId, callId)?.holderOut) this.end(callId, key, false, next !== undefined && !this.ended(callId, this.record(conversationId, callId), next));
  }

  /** The device hung up: a late line of it is a line only. By its stay, when it says one: a newer stay is not meant. */
  private out(callId: string, key: string, stay?: string, next?: string): void { if (stay) this.over.add(callId, stay, next); else this.gone.add(callId, key); }

  /** This stay hung up, here or on another PC. */
  private ended(callId: string, record: CallRecord | undefined, stay?: string): boolean { return stay !== undefined && (this.over.has(callId, stay) || isOver(record, stay)); }

  /** A row that comes here late (lateRow). A call it hands to a device of this PC that is out by now is taken up and left at once: the next device holds it, or it ends. */
  private late(message: Message): void {
    lateRow(this.leave, message, this.over, this.lost, (id) => this.calls.has(id), (id, device, lost) => {
      const joined = this.guests.get(id)?.members ?? [];
      this.guests.delete(id);
      this.open({ id, rowId: message.id, conversationId: message.conversationId, seq: message.seq, holder: this.member(id, device), joined }, AbortSignal.abort(), lost);
    });
  }

  /**
   * A device leaves its call (no device: the whole call ends). A joined device leaves by its note (noted); the holder gives the call to the next device in it (handOn), and the last one ends it. A device not in the call: forbidden.
   * `dropped`: its connection closed – unlike a leave with calls.end, its next line names the call and is in again. `alone`: no other device of its person leaves with it – it only goes on through another PC, or they are out already.
   */
  end(callId: string, deviceKey?: string, dropped = false, alone = false): void {
    const guest = this.guests.get(callId);
    if (guest) { leaveGuest(this.leave, this.guests, guest, deviceKey, dropped); return; }
    const call = this.calls.get(callId);
    if (!call) return;
    if (deviceKey !== undefined && deviceKey !== call.holder.device.key) { leaveBeside(this.leave, call, deviceKey, dropped); return; }
    if (deviceKey !== undefined) { if (dropped) lose(this.leave, call, deviceKey); else this.out(callId, deviceKey, call.holder.device.stay); }
    const chat = deviceKey !== undefined ? leaveChat(this.s, call.conversationId) : undefined;
    if (chat && !dropped && !alone && !chat.room) hushOut(this.leave, call); // calls end quiet legs; room devices leave independently
    if (chat && !leaveEnds(call.notes!.withComing(holderLeave(call, this.record(call.conversationId, call.id), dropped), this.s.clock.now()), chat) && handOn(this.leave, call, dropped ? undefined : call.holder.device.stay)) return;
    this.calls.delete(callId);
    release([call.holder, ...call.joined]);
    this.write(call.rowId, (record) => ({ ...record, endedAt: this.s.clock.now(), ...(dropped ? { lost: true as const } : {}) }));
    keepOpenRow(this.s, call.rowId, false);
    // The call's voice does its last act with the whole call in its session.
    this.tell(call, true);
  }

  /** The start of `deviceKey` failed and nobody hung up: it is out as when its connection closed, here and on another PC that has the phone's leg (call-leave.ts dropLeg) – by the stay it `asked` for, a newer one stays in. `heard`: another PC's note in that chat says it. */
  dropStart(callId: string, deviceKey: string, asked?: string, heard?: string): void { const at = this.calls.get(callId) ?? this.guests.get(callId); dropLeg(this.leave, { callId, chat: at?.conversationId ?? this.chatOf?.(callId), key: deviceKey, mine: legsOfKey(deviceKey, [at])[0]?.device, asked, heard }, () => this.end(callId, deviceKey, true)); }

  /** The listeners of a call's end; `handOver` false: it left this PC without an end here (taken by another PC, its row deleted). */
  private tell(call: OpenCall, handOver: boolean): void { this.ending.tell((error) => this.s.log.warn('call end listener failed', { callId: call.id, error: String(error) }), call.conversationId, call.id, handOver); }
  /** Told when a call of this PC ends (the voice's hand-over, wiring.ts); returns its end. */
  onEnd(listener: (conversationId: string, callId: string, handOver: boolean) => void): () => void { return this.ending.add(listener); }
  /** Told when a call opens on this PC – started or taken (the voice opens its session); returns its end. */
  onStart(listener: (conversationId: string, callId: string) => void): () => void { return this.starting.add(listener); }

  /** The calls running on this PC right now (the fold asks whether its agent is in one). */
  running(): RunningCall[] { return [...this.calls.values()].map((call) => ({ callId: call.id, conversationId: call.conversationId })); }
  /** How long an empty call still waits for a phone moving to another PC (empty-call.ts). */
  waitingUntil(callId: string): number { return this.calls.get(callId)?.notes?.waitingUntil() ?? 0; }
  /** Every call a device of this PC is in: the ones held here and the ones another PC holds (end-here.ts). */
  here(): string[] { return [...this.calls.keys(), ...this.guests.keys()]; }
  /** A device of this PC is in the call now by its own connection (call-members.ts liveLeg) – call-peer.ts asks before it routes a signal. */
  live(conversationId: string, callId: string, deviceKey: string): boolean { return liveLeg(this.calls.get(callId), this.guests.get(callId), this.record(conversationId, callId)?.holderOut === true, deviceKey); }

  /** Shutdown: the calls are let go; their rows end at the next start (endLeftOpen), when the end can travel. */
  stop(): void {
    for (const call of this.calls.values()) release([call.holder, ...call.joined]);
    for (const guest of this.guests.values()) release(guest.members);
    this.calls.clear(); this.guests.clear();
    this.ending.clear(); this.starting.clear(); // a shutdown is no end of a call: the voice's own stop() handles its open lines
    for (const off of this.listening.splice(0)) off();
  }

  /** Start-up: the calls this PC left open (a stop or a crash) end at their last line; its devices leave the others (open-rows.ts). */
  endLeftOpen(): number {
    return endLeftOpen(this.s, (rowId, change) => this.write(rowId, change), (conversationId, callId, device) => { lose(this.leave, { id: callId, conversationId }, device.participant.slice('device:'.length), this.record(conversationId, callId)?.pc); this.note(conversationId, callId, device, true); });
  }

  /** The call row of `callId` in the chat, its record and state; not_found without one. */
  private row(conversationId: string, callId: string): { row: Message; record: CallRecord; state: CallState } {
    const row = this.message(conversationId, callId);
    const record = row ? callRecord(row) : undefined;
    if (!row || !record || row.conversationId !== conversationId) throw new WorkforceError('not_found', 'Call not found.', { details: { callId } });
    return { row, record, state: pcLeft(this.s, record.pc) ? 'ended' : callState(record, this.s.clock.now()) }; // also a late tap on the old ring
  }
  /** A device of this PC in a call, so not lost (any more): its connection closing makes it leave – after the grace of call-members.ts. */
  private member = (callId: string, device: CallDevice, signal?: AbortSignal): Member =>
    (this.lost.drop(callId, device.key), legOf(device, signal, () => { try { this.end(callId, device.key, true); } catch { /* it is out already */ } }, this.timers));

  /** How the call row names a device of this PC (CallRecord.joined). */
  private entry(device: CallDevice): CallJoin { return joinOf(this.s, device); }

  /** The app on `device` says that it shows when a meeting is recorded (calls.showsRecording, on every connection): its legs that stand without it say so from now on – of a person who updated or reloaded the page during the call. */
  showsRecording(device: CallDevice): void {
    for (const call of [...this.calls.values(), ...this.guests.values()]) for (const member of legsOfKey(device.key, [call])) {
      member.device = { ...member.device, signs: true };
      const entry = this.entry(member.device);
      if (this.calls.has(call.id)) this.write(call.rowId, (row) => signsAs(row, callHolder(entry), true));
      else if (unsigned(this.record(call.conversationId, call.id), entry)) this.note(call.conversationId, call.id, entry, false);
    }
  }

  /** A device's join or leave as a quiet note of the call (call-row.ts deviceNote): the holder PC writes it into the row (noted). */
  private note(conversationId: string, callId: string, device: CallJoin, left: boolean, hungUp = false, handoff?: AudioHandoff, says?: string): void {
    const note = deviceNote(conversationId, callId, device, left, hungUp, handoff, says); // Team-Call: to another person's PC holding the call by the mesh (its sync takes no system rows)
    try { if (!noteByPeer(this.s, this.record(conversationId, callId)?.pc, conversationId, callId, device, left, hungUp, handoff)) this.s.chats.send(note); } catch (error) { this.s.log.warn('call join note not stored', { callId, error: String(error) }); }
  }
  /** A device of this PC starts or stops recording its call (calls/recording.ts): the PC holding the call writes the sign into the row, which every screen reads. */
  tellRecording(conversationId: string, callId: string, device: CallDevice, recording: RecordingNote): void { recordingToHolder(this.s, this.record(conversationId, callId)?.pc, conversationId, callId, this.entry(device), recording); }
  /** A join, leave or recording note of a call this PC holds (written here or synced): the row follows it. */
  private noted(message: Message, again = false): void {
    const noted = notedHere(this.s, message);
    if (!noted || noted.dropped) return noted && (!again || noted.device.stay) ? this.dropStart(noted.callId, phoneKey(this.s, noted.device) ?? '', noted.device.stay, message.conversationId) : undefined; // the PC with that leg writes its own leave; said again it means a stay it names, else a newer leg could go
    const held = this.calls.get(noted.callId), call = held?.conversationId === message.conversationId ? held : undefined;
    if (call && (!noted.left || noted.device.next) && !admittedNote(this.s, call.conversationId, call.id, this.record(call.conversationId, call.id), noted.device)) return;
    if (call ? !call.notes?.hear(this.s, this.record(call.conversationId, call.id), noted, message, again) : again) return call && uncounted(this.leave, call, noted, (holder) => this.end(call.id, holder, false, holder !== undefined)); // a call held elsewhere remembers no notes: only a new line moves it
    const phone = phoneKey(this.s, noted.device), hungUp = noted.left && noted.hungUp, along = call !== undefined && writeNoted(this.leave, call, noted, message);
    if (phone !== undefined && hungUp) this.phoneOut(message.conversationId, noted.callId, phone, noted.device.stay, noted.device.next);
    else if (phone !== undefined && !noted.left && !noted.recording) this.gone.drop(noted.callId, phone); // a recording's word is no join
    if (!call || this.calls.get(noted.callId) !== call) return;
    if (along) return this.end(call.id, call.holder.device.key, false, true);
    const now = noted.left ? this.record(call.conversationId, call.id) : undefined, { next } = noted.device, moved = now !== undefined && movedOn(now, noted.device);
    if (now && !(moved && call.notes!.awaits(noted.device, next)) && leaveEnds(call.notes!.withComing(notedLeave(now, { ...noted, hungUp: !moved && (hungUp || next !== undefined) }), this.s.clock.now()), leaveChat(this.s, call.conversationId))) this.end(call.id);
  }

  /** `deviceKey` of this PC has a new connection (rpc/server.ts attach): only the same app process keeps a silent call. */
  relinked(deviceKey: string, signal: AbortSignal, run?: string): void { relinkLegs(legsOfKey(deviceKey, [...this.calls.values(), ...this.guests.values()]), signal, run); }

  /** The holder's device is back in a call it left while other people stayed (holderOut): its connection counts again. */
  private again(callId: string, device: CallDevice, signal?: AbortSignal): void {
    const call = this.calls.get(callId);
    for (const member of legsOfKey(device.key, [call, this.guests.get(callId)])) {
      member.back?.(signal); // its new connection takes the call up
      if (!device.stay || member.device.stay === device.stay) continue;
      member.device = { ...member.device, stay: device.stay }; // it hung up elsewhere, or pressed Join again
      if (call) this.write(call.rowId, (record) => stayed(record, this.who(device.key), device.stay));
      else this.note(this.guests.get(callId)!.conversationId, callId, this.entry(member.device), false);
    }
    if (!call || call.holder.device.key !== device.key || !this.record(call.conversationId, callId)?.holderOut) return;
    call.holder.off();
    call.holder = this.member(callId, device, signal);
    this.gone.drop(callId, device.key);
    this.write(call.rowId, (record) => { const next = { ...record }; delete next.holderOut; return next; }); if (signal?.aborted) this.end(callId, device.key, true); // closed before it was back: out again
  }

  /** A row of a call devices of this PC joined as guests: ended – they go; it names one of them the holder – this PC writes the call from now on. */
  private guest(message: Message): void {
    const record = callRecord(message);
    const guest = record && !this.calls.has(record.id) ? this.guests.get(record.id) : undefined;
    if (!record || !guest) return;
    guest.members = guest.members.filter((member) => { if (!isOver(record, member.device.stay)) return true; member.off(); return false; }); // it hung up on another PC
    const holder = guest.members.find((member) => this.who(member.device.key) === callHolder(record));
    if (callState(record, this.s.clock.now()) === 'running' && !holder) return;
    this.guests.delete(guest.id);
    if (holder?.device.signs) this.write(guest.rowId, (row) => signsAs(row, callHolder(row), true)); // handed on by an older app, which does not say it
    if (holder) this.open({ id: guest.id, rowId: guest.rowId, conversationId: guest.conversationId, seq: guest.seq, holder, joined: guest.members.filter((member) => member !== holder) });
    else { release(guest.members); keepOpenRow(this.s, guest.rowId, false); }
  }

  /** A final row of an open call's chat after its row joins its lines (once; edits come through follow). */
  private heard(message: Message): void {
    for (const call of [...this.calls.values()]) {
      const line = lineOf(this.s, call, message);
      if (line) this.write(call.rowId, (record) => withLine(record, line)); // a line that grew in place keeps its place (call-row.ts)
    }
  }

  /**
   * A row was edited (`message`) or deleted: its line follows in every call row of this PC that names it – open or ended –
   * with the new text, or out. A deleted open call row ends that call here: nothing is left to write.
   */
  private follow(conversationId: string, messageId: string, message?: Message): void {
    for (const call of [...this.calls.values()]) if (!message && call.rowId === messageId) { this.calls.delete(call.id); release([call.holder, ...call.joined]); keepOpenRow(this.s, call.rowId, false); this.tell(call, false); }
    for (const guest of [...this.guests.values()]) if (!message && guest.rowId === messageId) { this.guests.delete(guest.id); release(guest.members); keepOpenRow(this.s, guest.rowId, false); }
    followLines(this.s, conversationId, messageId, message);
  }

  /** A call this PC writes from now: lines join it, the next start knows it, its voice hears it opened (a closed connection: its holder is out at once, `lost` unless it hung up, and the voice hears of a call that others go on with here). */
  private open(call: OpenCall, signal?: AbortSignal, lost = true): void {
    call.notes ??= new HeardNotes(this.s, call); this.calls.set(call.id, call);
    keepOpenRow(this.s, call.rowId, true);
    if (signal?.aborted) this.end(call.id, call.holder.device.key, lost);
    if (this.calls.get(call.id) !== call) return;
    this.starting.tell((error) => this.s.log.warn('call start listener failed', { callId: call.id, error: String(error) }), call.conversationId, call.id);
  }

  /**
   * An open call's row shows another holder (another device took it, here or by sync): it goes without an end. A take names the
   * earlier holder beside the new one; a row that does not was written before its PC heard of ours (7.1.9: hung up there, back
   * here). (A row that still says our stay: its PC, an older app, took our leg out, or the phone goes on there – its sound is not pulled back.) A stay that is not over, its connection not closed for good, then goes on beside that holder and says its join again: what is returned.
   */
  private left(message: Message): { callId: string; device: CallJoin; handoff?: AudioHandoff } | undefined {
    const record = callRecord(message);
    const call = record ? this.calls.get(record.id) : undefined;
    if (!record || !call || call.rowId !== message.id || this.holder(call.id) === callHolder(record) || unanswered(record)) return undefined; // a call held here is answered: such a row is a copy from before
    const { device } = call.holder, named = callMember(record, this.who(device.key));
    const lost = !named && device.stay !== undefined && !Object.values(record.stays ?? {}).includes(device.stay) && !isOver(record, device.stay) && !this.over.has(call.id, device.stay) && !this.lost.has(call.id, device.key) && callState(record, this.s.clock.now()) === 'running';
    sendTransfer(this.s, message, record, device.personId);
    this.letGo(call, (named && !this.lost.has(call.id, device.key)) || lost); this.tell(call, false); // a place kept for the others (holderOut) is no leg: late() tells the new holder
    return lost ? { callId: call.id, device: this.entry(device), handoff: handoffOf(record, device, true) } : undefined;
  }

  /** The call is another device's now: no end is written, a late line of the old device still joins it (start), and one whose connection closed is in again with its next line; the devices of this PC joined beside it – `quiet`: the old holder too – stay in as guests. */
  private letGo(call: OpenCall, quiet = false): void {
    this.calls.delete(call.id);
    keepOpenRow(this.s, call.rowId, false);
    if (!quiet) { call.holder.off(); if (!this.lost.has(call.id, call.holder.device.key)) this.gone.add(call.id, call.holder.device.key); }
    const members = quiet ? [call.holder, ...call.joined] : call.joined;
    if (!members.length) return;
    this.guests.set(call.id, { id: call.id, rowId: call.rowId, conversationId: call.conversationId, seq: call.seq, members });
    keepOpenRow(this.s, call.rowId, true);
  }

  private write(rowId: string, change: (record: CallRecord) => CallRecord): boolean { return writeCallRow(this.s, rowId, change); }
}
