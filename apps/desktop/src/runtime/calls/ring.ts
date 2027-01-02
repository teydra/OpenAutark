// Owns: the ringing row, notifications, timeout and result. Never: a voice session.
// An agent rings the person (tool chat.call). The ring is the call row itself, born ringing: a quiet status row whose
// meta.call has ring {by, why, say, until}, written on the PC the agent's turn runs on. That PC pushes once, urgent, to every
// phone of the person it holds, whatever the chat's notification level says (an iPhone also through Apple's call screen:
// calls/ring-iphone.ts). Every PC follows call rows on its bus (also
// synced ones): a newly ringing row rings this PC's window once and goes out once as a 'notify' event of kind 'call'; the
// list of ringing and running calls goes out as 'calls.live' when it changes (a running call only while its PC is this one
// or reachable – a stopped PC's row would stay "running"). A removed PC loses both calls and rings, even on a late sync.
// The device that accepts takes the row; then answered() posts the agent's opening line. A ring nobody takes is missed after
// RING_MS: its writer writes the end. Any device may decline (last writer wins). Wherever the ring ends, each PC that saw it
// sends the 'notify' once more to the same devices with until 0 (past on any clock), so the app phone's notice stops. The PC holding the row
// closes the phones' ring notices and, for a decline or a missed ring, wakes the agent once with a first-person note.
// An employee's seat rings only when explicitly targeted; a call another person's PC holds is listed with `others`.

import { WorkforceError } from '../../shared/errors.ts';
import { SYSTEM_ID } from '../../shared/ids.ts';
import { syncedId } from '../numbers/index.ts';
import { RING_MS, SHORT_CALL_WHY, ringBody, callDeviceNames, callHolder, callRecord, callState, type CallDevice, type CallRecord, type CallRing, type CallState, type LiveCall, type PhoneRing } from '../../shared/model/call.ts';
import { pictureAgent, pictureLegs } from '../../shared/model/picture-leg.ts';
import type { Message } from '../../shared/model/chat.ts';
import type { RingAlert, RingDevice } from '../../shared/model/call-live.ts';
import { SELF_PC } from './live/presence.ts';
import { callHub } from './live/hub-of.ts';
import { callRoster } from './live/call-people.ts';
import { keepOpenRow } from './open-rows.ts';
import type { RuntimeServices } from '../contracts.ts';
import { chatWakeKey } from '../chat/delivery.ts';
import { ownerSubs, pushTo, type HeldSub } from '../pwa/held.ts';
import { ringIPhones } from './ring-iphone.ts';
import type { PushFetch } from '../pwa/push.ts';
import { NO_CALLS_HERE, removedHere, whileHere } from '../devices/removed-here.ts';
import { isSeat, links, ownPc } from '../devices/sync/home.ts';
import { pushTarget } from '../pwa/push.ts';
import { clearNotice } from '../pwa/read-clear.ts';
import type { CallLog } from './call-log.ts';
import { otherPerson, pcLeft, sendRingReply } from './call-peer.ts';
import { ownerPersonId, quiet, thisPc, unanswered, writeCallRow } from './call-row.ts';
import type { Timers } from '../../shared/flow/timers.ts';
import { flat, isVoiceScript } from './voice-text.ts';

import type { RingRequest, Rung } from './ring-request.ts';
export type { RingRequest, Rung };
export { RING_MS };

/** Call rows newer than this are read again at start (a ring or call that still runs). */
const SEED_MS = 2 * 60 * 60_000;
/** A ring that ended longer ago than this wakes nobody (a line edit rewrites old call rows). */
const FRESH_MS = 5 * 60_000;
const LAST_TEXT = 140;
const WHY_MAX = 200;
const SAY_MAX = 600;

export interface RingsDeps {
  services: () => RuntimeServices;
  log: CallLog;
  timers: Timers;
  /** Tests: the push service's fetch. */
  fetch?: PushFetch;
}

interface Entry { rowId: string; conversationId: string; record: CallRecord; timer?: unknown }

/** How a ring ends for the agent that rang – the turn it wakes with says it in one clear word, so it writes instead or tries later (never a ring that goes on). */
export const missedNote = (about: string) => `Not answered: nobody picked up my call about "${about}" within ${RING_MS / 1000} s, and it stopped ringing. I write what I wanted in this chat, or call again later when it still matters.`;
export const declinedNote = (about: string, device?: string) => `Declined: the person declined my call about "${about}" on ${device ?? 'a device'}. I write what I wanted in this chat, or call again later when it still matters.`;
/** What an agent hears when the person is already in a call: `private` – a call nobody can knock on; `knocked` – it knocked, they let it in or not. */
export const busyNote = (how: 'private' | 'knocked') => how === 'private' ? 'Busy: they are in a private call right now. I write in the chat instead, or call again later.' : 'Busy: they are in a call right now. I knocked there; they let me in or not, and I write in the chat meanwhile.';

const rowDevices = (ring: CallRing): RingDevice[] | undefined => ring.devices?.map((device) => ({ device, name: device, alert: ring.alert ?? 'sound' }));

export class Rings {
  private readonly deps: RingsDeps;
  private readonly entries = new Map<string, Entry>(); // ringing and running calls by id
  private done: string[] = []; // rings whose end this PC handled (bounded)
  private shown = '[]';
  private readonly off: Array<() => void>;
  private readonly alerts = new Map<string, RingDevice[]>(); // loudness per device as planned here
  private waiting: Array<() => void | Promise<void>> = []; // RingPolicy 'queued'

  constructor(deps: RingsDeps) {
    this.deps = deps;
    const bus = this.s.bus;
    const changed = (id?: string) => {
      for (const { record } of this.entries.values()) if (!id || id === record.pc) this.dropRemoved(record);
      this.emit(); // offline: hide a running call but not a ring. Removed: forget both.
    };
    this.off = [
      bus.on('message.created', (message) => this.seen(message)),
      bus.on('message.updated', (message) => this.seen(message)),
      bus.on('device.upserted', (device) => changed(device?.id)),
      bus.on('numbers.changed', ({ list }) => { if (list === 'devices' && this.entries.size) changed(); }),
      bus.on('calls.state', () => this.emit()), // roster changes use the same live-list publisher
      bus.on('conversation.upserted', ({ id }) => { if ([...this.entries.values()].some((entry) => entry.conversationId === id)) { this.shown = ''; this.emit(); } }), // who is told may differ now (rpc/ring-device.ts)
    ];
    this.seed();
  }

  private get s(): RuntimeServices { return this.deps.services(); }

  /** Rings the person in a chat: the row born ringing, one push to each of their phones. Refused (forbidden) on a device that was removed from the company. */
  async ring(request: RingRequest): Promise<Rung> {
    const s = this.s;
    if (removedHere(s.db)) throw new WorkforceError('forbidden', NO_CALLS_HERE, { details: { conversationId: request.conversationId } });
    const now = s.clock.now();
    const id = syncedId(s.db, 'call', now, request.agentId); // 3.1.91: a stamp, like the chat's
    const name = this.nameOf(request.agentId);
    // 5A12: a test script is no reason the person reads and nothing the voice opens with (voice-text.ts isVoiceScript)
    const scripted = isVoiceScript(request.why) || Boolean(request.say && isVoiceScript(request.say));
    if (scripted) quiet(() => s.log.warn('call ring: a test script as its reason was not shown or spoken', { agentId: request.agentId, conversationId: request.conversationId }), undefined);
    const why = isVoiceScript(request.why) ? SHORT_CALL_WHY : flat(request.why, WHY_MAX);
    const say = request.say && !isVoiceScript(request.say) ? flat(request.say, SAY_MAX) : '';
    const until = now + RING_MS;
    const pc = thisPc(s);
    const text = `${name} calls: ${why}`;
    const chosen = request.devices;
    const record: CallRecord = {
      id, participant: `agent:${request.agentId}`, name, ...(pc ? { pc } : {}), startedAt: now, lines: [],
      ring: {
        by: request.agentId, why, ...(request.colleague && pc ? { callerPc: pc } : {}), ...(say ? { say } : {}), until,
        ...(request.alert ? { alert: request.alert } : {}), ...(request.volume !== undefined ? { volume: request.volume } : {}), ...(request.vibrate !== undefined ? { vibrate: request.vibrate } : {}), ...(chosen ? { devices: chosen.map((one) => one.device) } : {}),
      },
      agents: [request.agentId, ...(request.agents ?? []).filter((agentId) => agentId !== request.agentId)],
    };
    if (chosen) this.alerts.set(id, chosen);
    const row = s.chats.send({ conversationId: request.conversationId, body: text, kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text }, call: record } });
    keepOpenRow(this.s, row.id, true); // a stop while it rings: the next start ends it (missed)
    const here = whileHere(s.db);
    const subs = await ownerSubs(s, request.user).catch(() => [] as HeldSub[]);
    const all = here.aborted ? [] : subs; // removed meanwhile: endHere ended the ring, no phone is pushed after it
    const phones = chosen ? all.filter((sub) => (sub.deviceId ? chosen.some((one) => one.device === sub.deviceId) : Boolean(request.everyPhone))) : all;
    const loudness = (sub: { deviceId?: string }): RingAlert | undefined => chosen?.find((one) => one.device === sub.deviceId)?.alert ?? request.alert ?? 'sound';
    const { url } = pushTarget({ kind: 'important', conversationId: request.conversationId });
    const tag = `call:${id}`;
    for (const alert of ['sound', 'display'] as const) {
      const group = phones.filter((sub) => loudness(sub) === alert);
      const payload = { kind: 'important', title: `${name} calls`, body: ringBody(why), url, tag, id, conversationId: request.conversationId, ring: true, alert, ...(alert === 'display' ? { silent: true } : request.vibrate === false ? { vibrate: false } : {}) };
      void pushTo(s, group, payload, { urgent: true, ttl: RING_MS / 1000, fetch: this.deps.fetch, signal: here }).catch((error: unknown) => s.log.debug('ring push failed', { error: String(error) }));
    }
    const iPhones = here.aborted ? [] : ringIPhones(s, { user: request.user, chosen, everyPhone: request.everyPhone, loudness });
    const pcs = 1 + quiet(() => links(s.db).filter(({ record: peer }) => ownPc(s.db, peer) && s.devices.online(peer.id)).length, 0);
    return { callId: id, rowId: row.id, until, online: { pcs, phones: new Set([...phones.map((sub) => sub.deviceId ?? sub.endpoint), ...iPhones]).size } };
  }

  /** A ring of the person that runs now (any chat), with the agents it carries. */
  ringing(): { callId: string; conversationId: string; agents: string[] } | undefined {
    const now = this.s.clock.now();
    for (const [callId, entry] of this.entries) {
      const ring = entry.record.ring;
      if (ring && callState(entry.record, now) === 'ringing') return { callId, conversationId: entry.conversationId, agents: [ring.by, ...(ring.also ?? [])] };
    }
    return undefined;
  }

  /** A second agent rings with the running ring – both are in when the person picks up. False: it rings no more. */
  joinRing(callId: string, agentId: string): boolean {
    const entry = this.entries.get(callId);
    const now = this.s.clock.now();
    if (!entry) return false;
    let joined = false;
    writeCallRow(this.s, entry.rowId, (record) => {
      if (callState(record, now) !== 'ringing' || !record.ring) return record;
      joined = true;
      if (record.ring.by === agentId || record.ring.also?.includes(agentId)) return record;
      return { ...record, ring: { ...record.ring, also: [...(record.ring.also ?? []), agentId] }, agents: [...(record.agents ?? [record.ring.by]).filter((one) => one !== agentId), agentId] };
    });
    if (joined) {
      const ring = this.entries.get(callId)?.record.ring ?? entry.record.ring;
      if (ring) quiet(() => this.s.bus.emit('notify', this.ringNotice(callId, entry.conversationId, ring)), undefined); // the phone's notice shows "With: …"
    }
    return joined;
  }

  /** Asked again when the ring running now ends on this PC. */
  queue(retry: () => void | Promise<void>): void { this.waiting.push(retry); }

  /** The ringing or running call of a chat (running: its PC reachable, as in live()), else undefined (chat.call rings once per chat). */
  current(conversationId: string): { callId: string; state: 'ringing' | 'running' } | undefined {
    const now = this.s.clock.now();
    const pc = thisPc(this.s);
    let ringing: { callId: string; state: 'ringing' } | undefined;
    for (const [callId, entry] of this.entries) {
      const state = callState(entry.record, now);
      if (entry.conversationId !== conversationId || !this.goesOn(entry.record, state, pc)) continue;
      if (state === 'running') return { callId, state }; // a running call goes before a ring beside it
      ringing ??= { callId, state };
    }
    return ringing;
  }

  /** The chat of a ringing or running call, whichever PC has it (CallLog.chatOf). */
  chatOf(callId: string): string | undefined { return this.entries.get(callId)?.conversationId; }

  /** The person says no on `device`: the row ends declined (any PC writes it; the holding PC wakes the agent). */
  decline(callId: string, device: CallDevice): void {
    const entry = this.entries.get(callId);
    const now = this.s.clock.now();
    let declined = false;
    if (entry) {
      writeCallRow(this.s, entry.rowId, (record) => {
        if (callState(record, now) !== 'ringing' || !record.ring) return record;
        declined = true;
        return { ...record, endedAt: now, ring: { ...record.ring, declined: { at: now, name: device.name } } };
      });
    }
    if (!declined) throw new WorkforceError('conflict', 'This call no longer rings.', { details: { callId } });
  }

  /** A device took the ring (calls.start): the agent's opening line in the chat, as its live voice; returns it and who said it. */
  answered(conversationId: string, callId: string): { say: string; by: string } | undefined {
    const s = this.s;
    const ring = this.deps.log.record(conversationId, callId)?.ring;
    if (!ring) return undefined;
    const say = ring.say || ring.why;
    try {
      s.chats.send({
        conversationId, body: quiet(() => s.secrets.redact(say), say), authorId: ring.by, authorKind: 'agent', mentions: [],
        meta: { via: 'voice', call: { id: callId, participant: `agent:${ring.by}`, name: this.nameOf(ring.by) } },
      });
    } catch (error) {
      s.log.warn('call opening line not stored', { conversationId, error: String(error) });
    }
    return { say, by: ring.by };
  }

  /** Discovery only. A reader must still check access and confirm the live
   * seats. Unlike live(), this never looks at names, pictures or speech. */
  running(): Array<{ conversationId: string; callId: string }> {
    const now = this.s.clock.now(), pc = thisPc(this.s);
    const out: Array<{ conversationId: string; callId: string }> = [];
    for (const [callId, { conversationId, record }] of this.entries) {
      const state = callState(record, now);
      if (state === 'running' && this.goesOn(record, state, pc)) out.push({ conversationId, callId });
    }
    return out;
  }

  /** The ringing and running calls (a seat sees a ring only with explicit targets). A running call carries its roster, display only. */
  live(): LiveCall[] {
    const s = this.s;
    const seat = this.seat();
    const now = s.clock.now();
    const pc = thisPc(s);
    const out: LiveCall[] = [];
    for (const [callId, { rowId, conversationId, record }] of this.entries) {
      const state = callState(record, now);
      if (!this.goesOn(record, state, pc) || (seat && state !== 'running' && !record.ring?.devices)) continue;
      const last = record.lines.at(-1);
      const running = state === 'running';
      out.push({
        callId, rowId, conversationId, state,
        ...(running ? { members: callRoster(record, callHub(s)?.state(record.id)?.agents, (id) => this.nameOf(id), quiet(() => s.settings.get().profile?.name?.trim(), undefined) || 'You', { personId: ownerPersonId(s), pc }) } : {}),
        ...(record.ring ? { agentName: this.nameOf(record.ring.by), why: record.ring.why, until: record.ring.until } : {}),
        ...(record.ring && state === 'ringing' ? { ...this.ringExtras(record.ring, pc), phoneRing: this.phoneRing(callId, record.ring) } : {}),
        ...(state === 'running' ? { device: callDeviceNames(record), holder: callHolder(record), ...(record.joined?.length ? { legs: record.joined.map(callHolder) } : {}), ...(record.holderOut ? {} : { soundOn: record.name }) } : {}), // owner 19.11.2026: with the devices joined beside it
        ...(running && record.recording ? { recording: record.recording } : {}),
        ...(running && pictureLegs(record).length ? { pictures: pictureLegs(record).flatMap((leg) => pictureAgent(leg) ?? []) } : {}),
        ...(last ? { last: { name: last.name, text: flat(last.text, LAST_TEXT) } } : {}),
        ...(state === 'running' && record.pc && record.pc !== pc && otherPerson(s, record.pc) ? { others: true as const } : {}),
      });
    }
    return out;
  }

  /** This PC was removed from its company (end-here.ts): nothing rings here any more and no queued ring begins. Its own ring ends as missed; another PC's goes on there. */
  endHere(): void {
    const now = this.s.clock.now(), pc = thisPc(this.s);
    this.waiting = [];
    for (const [callId, entry] of [...this.entries]) {
      if (callState(entry.record, now) !== 'ringing') continue;
      if (entry.record.pc === pc) { quiet(() => writeCallRow(this.s, entry.rowId, (record) => (callState(record, now) === 'ringing' ? { ...record, endedAt: now } : record)), undefined); continue; }
      this.unlist(callId);
      this.silence(entry.conversationId, entry.record); // not ended(): its real end, heard once this PC is in a company again, still counts
    }
    this.emit();
  }

  stop(): void {
    for (const off of this.off.splice(0)) off();
    for (const entry of this.entries.values()) if (entry.timer !== undefined) this.deps.timers.clear(entry.timer);
    this.entries.clear();
  }

  /** A removed PC cannot write the end here. Stop its ring once, without changing its row or waking its agents. */
  private dropRemoved(record: CallRecord): boolean {
    if (!quiet(() => pcLeft(this.s, record.pc), false) || record.pc === thisPc(this.s)) return false;
    const entry = this.entries.get(record.id);
    this.unlist(record.id);
    if (entry?.timer !== undefined) this.ended(entry, entry.record, 'ended', thisPc(this.s), this.s.clock.now());
    return true;
  }

  /** A call row on the bus (written here or synced): the list, the alert, the deadline and the end. */
  private seen(message: Message, alert = true): void {
    const record = callRecord(message);
    if (!record) return;
    const s = this.s;
    const now = s.clock.now();
    const state = callState(record, now);
    const pc = thisPc(s);
    const before = this.entries.get(record.id);
    // A snapshot from before the answer can arrive after it, even after the PC that rang was removed.
    if (before?.record.ring?.answeredAt !== undefined && unanswered(record)) return;
    if (before && record.ring?.callerPc && record.ring.callerPc !== pc && this.seat()) {
      if (state === 'declined' && before.record.pc === record.ring.callerPc) sendRingReply(s, message.conversationId, record, state);
      if (record.pc === pc && (state === 'ended' || (state === 'running' && !before.record.ring?.answeredAt))) sendRingReply(s, message.conversationId, record, state);
    }
    if (state === 'missed' && record.endedAt === undefined && record.pc === pc) {
      writeCallRow(s, message.id, (current) => (callState(current, now) === 'missed' && current.endedAt === undefined ? { ...current, endedAt: current.ring?.until ?? now } : current));
      return; // the written end comes back here through the bus
    }
    if (state === 'ringing' && record.pc !== pc && removedHere(s.db)) { // another PC's ring: a removed PC does not list it, nor after a restart
      this.unlist(record.id);
      this.emit();
      return;
    }
    if (state === 'ringing' || state === 'running') {
      if (record.pc !== pc && this.dropRemoved(record)) { this.emit(); return; } // late sync or restart
      const entry: Entry = { rowId: message.id, conversationId: message.conversationId, record, timer: before?.timer };
      this.entries.set(record.id, entry);
      if (state === 'ringing' && entry.timer === undefined) {
        entry.timer = this.deps.timers.set(() => this.expire(record.id), Math.max(0, record.ring!.until - now));
        if (alert && !before && (!this.seat() || record.ring?.devices)) {
          const title = `${this.nameOf(record.ring!.by)} calls`;
          const own = this.ownAlert(record.ring!, pc);
          if (own) quiet(() => void s.host.notify({ title, body: ringBody(record.ring!.why), tag: `call:${record.id}`, ...(own === 'display' ? { silent: true } : {}) }).catch(() => false), undefined);
          quiet(() => s.bus.emit('notify', this.ringNotice(record.id, message.conversationId, record.ring!)), undefined);
        }
      }
      if (state === 'running' && entry.timer !== undefined) { this.deps.timers.clear(entry.timer); entry.timer = undefined; }
      if (state === 'running' && before?.record.ring && before.record.ring.answeredAt === undefined && record.pc !== pc) keepOpenRow(this.s, message.id, false); // another PC took the ring
    } else this.unlist(record.id);
    if (record.ring && state !== 'ringing') this.ended(message, record, state, pc, now);
    this.emit();
  }

  /** The ring's time is over: the row is read again (its writer writes the end; elsewhere it leaves the list). */
  private expire(callId: string): void {
    const entry = this.entries.get(callId);
    if (!entry) return;
    entry.timer = undefined;
    const row = quiet(() => this.s.chats.message(entry.rowId), undefined);
    if (row) this.seen(row); else this.entries.delete(callId);
    this.emit();
  }

  /** A call leaves the list with its timer. */
  private unlist(callId: string): void {
    const entry = this.entries.get(callId);
    if (entry?.timer !== undefined) this.deps.timers.clear(entry.timer);
    this.entries.delete(callId);
  }

  /** A phone may have learned of the ring only through calls.live, so the end names its targets too. 0 is past on every clock. */
  private silence(conversationId: string, record: CallRecord): void {
    quiet(() => {
      const ring = record.ring!, devices = rowDevices(ring);
      this.s.bus.emit('notify', {
        kind: 'call', title: `${this.nameOf(ring.by)} calls`, body: ring.why, conversationId, toast: false,
        call: { id: record.id, until: 0, ...(devices ? { devices } : {}) },
      });
    }, undefined);
  }

  /** Once per ring: the devices it rang hear that the ring is over (the app phone's notice); on the PC holding the row the phones' ring notices close and a decline or a missed ring wakes the agent. */
  private ended(message: Pick<Message, 'conversationId'>, record: CallRecord, state: string, pc: string | undefined, now: number): void {
    const ring = record.ring!;
    const at = ring.answeredAt ?? ring.declined?.at ?? record.endedAt ?? ring.until;
    if (this.done.includes(record.id) || now - at > FRESH_MS) return;
    this.done = [...this.done, record.id].slice(-100);
    const s = this.s;
    this.silence(message.conversationId, record);
    if (this.waiting.length && !this.ringing() && !removedHere(s.db)) { // a queued ring can have waited on a remote PC too
      for (const retry of this.waiting.splice(0)) queueMicrotask(() => { void Promise.resolve().then(retry).catch((error: unknown) => s.log.warn('queued ring failed', { error: String(error) })); }); // RingPolicy decides again: ring, or knock when they picked up
    }
    if (record.pc !== pc) return; // the rest is the holding PC's: the web-push notices and the agent's wake
    const { url } = pushTarget({ kind: 'important', conversationId: message.conversationId });
    void clearNotice(s, `call:${record.id}`, this.deps.fetch, { id: record.id, title: `${this.nameOf(ring.by)} calls`, body: ring.why, url })
      .catch((error: unknown) => s.log.debug('ring notices not cleared', { error: String(error) }));
    this.alerts.delete(record.id);
    if (state === 'running' || state === 'ended' || removedHere(s.db)) return; // answered, or no agent works here any more
    const about = ring.why.replace(/"/g, "'");
    const note = state === 'declined' ? declinedNote(about, ring.declined?.name) : missedNote(about);
    // the one who rang and every agent that joined hear the same end
    for (const agentId of [ring.by, ...(ring.also ?? []).filter((one) => one !== ring.by)]) {
      quiet(() => s.wakes.wake({ agentId, reason: 'message', conversationId: message.conversationId, coalesceKey: chatWakeKey(message.conversationId), note }), undefined);
    }
  }

  private ownAlert(ring: CallRing, pc: string | undefined): RingAlert | undefined {
    if (ring.devices && !ring.devices.includes(pc ?? SELF_PC)) return undefined;
    return ring.alert ?? 'sound';
  }

  private ringExtras(ring: CallRing, pc: string | undefined): Pick<LiveCall, 'alert' | 'also' | 'say'> {
    const alert = ring.alert || ring.devices || ring.urgent ? this.ownAlert(ring, pc) ?? 'display' : undefined; // a B-081 ring keeps today's list entry
    const also = (ring.also ?? []).map((agentId) => this.nameOf(agentId));
    return { ...(alert ? { alert } : {}), ...(also.length ? { also } : {}), ...(ring.say ? { say: ring.say } : {}) };
  }

  /** The 'notify' event of a ring: alert, devices with their loudness, and the agents with it. */
  private ringNotice(callId: string, conversationId: string, ring: CallRing) {
    const call = this.phoneRing(callId, ring);
    return { kind: 'call' as const, title: `${call.caller?.name ?? 'Agent'} calls`, body: ring.why, conversationId, toast: false, call };
  }

  private phoneRing(callId: string, ring: CallRing): PhoneRing {
    const devices = this.alerts.get(callId) ?? rowDevices(ring);
    const also = (ring.also ?? []).map((agentId) => this.nameOf(agentId));
    const { name = 'Agent', role, avatar } = quiet(() => this.s.org.get(ring.by), undefined) ?? {};
    return {
      id: callId, until: ring.until, alert: ring.alert ?? 'sound', ...(devices ? { devices } : {}), ...(also.length ? { with: also } : {}),
      caller: { name, ...(role ? { role } : {}),
        ...(avatar?.kind === 'image' ? { avatar: avatar.value } : avatar?.value ? { mark: avatar.value } : {}) },
      ...(ring.volume !== undefined ? { volume: ring.volume } : {}),
      ...(ring.vibrate !== undefined ? { vibrate: ring.vibrate } : {}),
    };
  }

  private emit(): void {
    const calls = this.live();
    const text = JSON.stringify(calls);
    if (text === this.shown) return;
    this.shown = text;
    this.s.bus.emit('calls.live', { calls });
  }

  /** Start: the call rows of the last hours that have not ended (no alert again). */
  private seed(): void {
    const s = this.s;
    const rows = quiet(() => s.db.all<{ id: string }>(
      `SELECT id FROM messages WHERE kind = 'status' AND created_at > ? AND json_extract(meta, '$.call.lines') IS NOT NULL AND json_extract(meta, '$.call.endedAt') IS NULL`,
      [s.clock.now() - SEED_MS]), []);
    for (const { id } of rows) {
      const row = quiet(() => s.chats.message(id), undefined);
      if (row) this.seen(row, false);
    }
  }

  /** A ringing call, or a running one whose PC is this one or reachable (a stopped PC's row would stay "running"). */
  private goesOn(record: CallRecord, state: CallState, pc: string | undefined): state is 'ringing' | 'running' {
    if (state === 'ringing') return true;
    return state === 'running' && (!record.pc || record.pc === pc || quiet(() => this.s.devices.online(record.pc!), false));
  }

  /** This PC is an employee's seat (it joined another PC as an employee): the owner's calls do not ring here. */
  private seat(): boolean { return quiet(() => isSeat(this.s.db), false); }

  private nameOf(agentId: string): string { return quiet(() => this.s.org.get(agentId)?.name, undefined) ?? 'Agent'; }
}
