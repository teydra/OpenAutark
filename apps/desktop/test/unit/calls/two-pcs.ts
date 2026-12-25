// 7.1.7: a phone talks to an agent, PC A holds the call, the company has a second PC B. Two real PCs' call parts: each with
// its CallLog and Rings (createCalls), its RPC server with the real handlers, its PhoneLinks, and the message rows carried
// between them by the sync's own messages table. The phone's page is the real VoiceSessions and the real startLive/MediaLeg,
// and what it tells the app of its live voice (ui/boot/voice-live.ts).
// Played: the network (a channel is an object), relay/PcLinks.java's pick and held (their own test: relay/LinksTest.java),
// the provider, the microphone and time.
// Owns: the stage of short-break.test.ts and phone-hangup.test.ts. Never: a real phone, a provider, or Android's code.

import assert from 'node:assert/strict';
import { signal } from '@preact/signals';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callDevices, callHolder, type LiveCall } from '../../../src/shared/model/call.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { createCalls } from '../../../src/runtime/calls/wiring.ts';
import { MessageRepo } from '../../../src/runtime/chat/message-repo.ts';
import { PhoneLinks } from '../../../src/runtime/devices/phones/link.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { TABLE, readRow, upsert } from '../../../src/runtime/devices/sync/tables.ts';
import { RpcServer } from '../../../src/runtime/rpc/server.ts';
import { VoiceSessions, type ConversationRpc } from '../../../src/shared/voice/conversation.ts';
import { reportToApp, voiceSignals } from '../../../src/ui/boot/voice-live.ts';
import type { LegPeer } from '../../../src/ui/chat/call/leg-peer.ts';
import type { MediaLegDeps } from '../../../src/ui/chat/call/media-leg.ts';
import { realtimeChat, realtimePhase, startLive, stopRealtime } from '../../../src/ui/chat/call/realtime-call.ts';
import { staying } from '../../../src/ui/chat/call/stay.ts';
import { LOST_TEXT, RpcError } from '../../../src/ui/lib/rpc-error.ts';
import { agent, harness } from '../chat/harness.ts';

export const PHONE = 'dev_phone';
const TOPICS = ['chats', 'org', 'devices', 'calls', 'presence'];
export const settle = async () => { for (let i = 0; i < 12; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

/** One time for both PCs and the phone. */
class Time {
  now = 0;
  private next = 1;
  private readonly due = new Map<number, { at: number; fn: () => void }>();
  readonly onStep: Array<(now: number) => void> = [];
  readonly timers = {
    set: (fn: () => void, ms: number) => { const id = this.next++; this.due.set(id, { at: this.now + ms, fn }); return id; },
    clear: (id: unknown) => { this.due.delete(id as number); },
  };
  after(ms: number, fn: () => void): () => void { const id = this.timers.set(fn, ms); return () => this.timers.clear(id); }
  /** Goes on to `seconds` after the break, one second at a time. */
  async to(seconds: number): Promise<void> {
    while (this.now < seconds * 1000) {
      this.now += 1000;
      for (const step of this.onStep) step(this.now);
      for (const [id, one] of [...this.due]) if (one.at <= this.now && this.due.delete(id)) one.fn();
      await settle();
    }
  }
}

export type Pc = ReturnType<typeof pc>;
function pc(id: 'dev_a' | 'dev_b', time: Time) {
  const h = harness();
  h.org.add(agent('ag_ava', 'Ava'));
  const repo = new DevicesRepo(h.db);
  for (const one of ['dev_a', 'dev_b']) repo.upsert({ id: one, name: one, kind: 'pc', role: 'home', fingerprint: `fp_${one}`, addresses: [], caps: {}, status: 'online', self: one === id } as never);
  repo.upsert({ id: PHONE, name: 'Phone', kind: 'phone', role: 'phone', fingerprint: 'fp_phone', addresses: [], caps: {}, status: 'online', self: false } as never);
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Gerd', timezone: 'UTC' } }) },
    secrets: { redact: (text: string) => text },
    host: { ...h.services.host, notify: async () => true },
    devices: { self: () => repo.self(), online: () => true, list: () => repo.list() }, // A and B reach each other all the time
  });
  const services = h.services as RuntimeServices;
  const calls = createCalls(services, { timers: time.timers as never });
  const rpc = new RpcServer({ services: () => services, extras: () => ({}) as never, log: services.log });
  const links = new PhoneLinks({ rpc, scope: () => ({ kind: 'device', deviceId: PHONE, secure: true }) as never, gone: () => false, bus: h.bus, log: services.log, timers: time.timers as never });
  return { id, h, services, log: calls.log, rings: calls.rings, rpc, links };
}

/** The messages of the two PCs, each change carried by the sync's own table (devices/sync/tables.ts); of two versions of one row the
 *  newer stands on both, by the sync's rule (apply.ts newer: logical time, then clock, then PC). `hold`: what this PC writes stays on
 *  its way until the returned release. */
function synced(a: Pc, b: Pc) {
  type Version = { l: number; at: number; by: string; row: string };
  const held = new Map<Pc, Array<() => void>>(), versions = new Map<Pc, Map<string, Version>>([[a, new Map()], [b, new Map()]]);
  const table = TABLE.get('messages')!;
  const queue: Array<() => void> = [];
  const same = (row: Record<string, unknown> | undefined) => JSON.stringify(row && { ...row, seq: 0, client_id: null });
  const newer = (one: Version, two: Version) => (one.l - two.l || one.at - two.at || (one.by > two.by ? 1 : -1)) > 0;
  const carry = (from: Pc, to: Pc) => (message: { id: string }) => {
    const mine = versions.get(from)!, theirs = versions.get(to)!, row = same(readRow(from.services, table, message.id, from.id));
    if (mine.get(message.id)?.row === row) return; // it came from the other PC, or nothing changed
    mine.set(message.id, { l: (mine.get(message.id)?.l ?? 0) + 1, at: from.h.clock.now(), by: from.id, row });
    (held.get(from) ?? queue).push(() => {
      const version = mine.get(message.id)!, there = theirs.get(message.id), sent = readRow(from.services, table, message.id, from.id);
      if (!sent || there?.row === version.row || (there && !newer(version, there))) return;
      theirs.set(message.id, version);
      const ctx = { s: to.services, first: false };
      table.write!(sent, ctx, there !== undefined);
      table.emit!(message.id, ctx, there !== undefined);
    });
  };
  for (const [from, to] of [[a, b], [b, a]] as const) {
    from.h.bus.on('message.created', carry(from, to));
    from.h.bus.on('message.updated', carry(from, to));
  }
  let going = false;
  const pump = () => { if (going) return; going = true; try { for (let one = queue.shift(); one; one = queue.shift()) one(); } finally { going = false; } };
  for (const one of [a, b]) for (const event of ['message.created', 'message.updated'] as const) one.h.bus.on(event, () => { queueMicrotask(pump); });
  return { hold: (from: Pc) => { held.set(from, []); return async () => { queue.push(...(held.get(from) ?? [])); held.delete(from); pump(); await settle(); }; } };
}

/** One channel of the phone's link: what PhoneLinks needs of a SecureChannel, and the phone's end of it. */
class Channel {
  readonly peerPub = new Uint8Array(32); // the key the phone proved: every call carries it as `via`
  closed = false;
  toPhone: (frame: any) => void = () => undefined;
  private readonly heard: Array<(frame: unknown) => void> = [];
  private readonly closers: Array<() => void> = [];
  send(frame: unknown) { if (!this.closed) this.toPhone(JSON.parse(JSON.stringify(frame))); return Promise.resolve(); }
  onMessage(fn: (frame: unknown) => void) { this.heard.push(fn); }
  onClose(fn: () => void) { this.closers.push(fn); }
  fromPhone(frame: unknown) { for (const fn of this.heard) fn(frame); }
  close() { if (this.closed) return; this.closed = true; for (const fn of this.closers) fn(); }
}

/** The phone's app: a channel to every PC it reaches; the page is on one of them. */
class PhoneApp {
  private readonly channels = new Map<Pc, Channel>();
  private readonly waits = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void }>();
  private readonly listeners = new Map<string, Set<(data: any) => void>>();
  private ids = 0;
  private voice: string | null = null;
  private holder: Pc | undefined;
  page: Pc | undefined;
  onOpen: () => Promise<void> = async () => undefined;
  async open(to: Pc, run?: string): Promise<Channel> {
    const channel = new Channel();
    channel.toPhone = (frame) => this.heard(to, frame);
    this.channels.set(to, channel);
    to.links.add(channel as never, PHONE);
    if (run) channel.fromPhone({ t: 'callRun', run });
    await this.pick();
    return channel;
  }
  async break(from: Pc): Promise<void> { this.channels.get(from)?.close(); this.channels.delete(from); await this.pick(); }
  /** PcLinks.held: the PC the page is on as a live voice begins holds it, until that voice is over. */
  held(chat: string | null): void {
    if (chat === this.voice) return;
    this.voice = chat;
    this.holder = chat ? this.page : undefined;
  }
  /** PcLinks.pick: a live voice's PC first, else the page stays while its PC's channel is open, else it goes to the first open one.
   *  A move is a dropped link to the page (ui/lib/rpc.ts): what it had asked is lost, it subscribes and reads again. */
  private async pick(): Promise<void> {
    const next = [this.holder, this.page, ...this.channels.keys()].find((one) => one && this.channels.has(one));
    if (next === this.page) return;
    this.page = next;
    for (const wait of this.waits.values()) wait.reject(new RpcError({ code: 'unavailable', message: LOST_TEXT }));
    this.waits.clear();
    if (!next) return;
    await this.call('events.subscribe', { topics: this.topics });
    await this.onOpen();
    await settle();
  }
  topics: string[] = [];
  private heard(from: Pc, frame: any) {
    if (typeof frame?.id === 'number') {
      const wait = this.waits.get(frame.id);
      this.waits.delete(frame.id);
      if (frame.error) wait?.reject(new RpcError(frame.error)); else wait?.resolve(frame.result);
    } else if (frame?.event && from === this.page) for (const fn of this.listeners.get(frame.event) ?? []) fn(frame.data);
  }
  /** As the page asks: with its stay in the call (ui/chat/call/stay.ts); an old app has none. */
  readonly asPage = staying(((method: string, params?: unknown) => this.call(method, params)) as never) as unknown as (method: string, params?: unknown) => Promise<any>;
  call = (method: string, params?: unknown): Promise<any> => new Promise((resolve, reject) => {
    const id = ++this.ids;
    this.waits.set(id, { resolve, reject });
    const channel = this.page && this.channels.get(this.page);
    if (!channel) { reject(new Error('no link')); return; }
    channel.fromPhone({ id, method, params });
  });
  on = (event: string, fn: (data: any) => void) => {
    const all = this.listeners.get(event) ?? new Set();
    this.listeners.set(event, all.add(fn));
    return () => { all.delete(fn); };
  };
}

/** Both PCs with the same chat (`room`: a meeting room's), the phone linked to both, its page on A. */
export async function world({ room = false, run }: { room?: boolean; run?: string } = {}) {
  const time = new Time();
  const a = pc('dev_a', time), b = pc('dev_b', time);
  const start = a.h.clock.now();
  time.onStep.push((now) => { for (const one of [a, b]) one.h.clock.set(start + now); });
  const chat = a.h.chats.create({ agentIds: ['ag_ava'], createdBy: HUMAN_ID, lead: 'ag_ava', ...(room ? { settings: { room: true as const } } : {}) });
  for (const [table, where] of [['conversations', 'id'], ['members', 'conversation_id']] as const) {
    for (const row of a.h.db.all<Record<string, unknown>>(`SELECT * FROM ${table} WHERE ${where} = ?`, [chat.id])) upsert(b.h.db, table, row, table === 'members' ? ['conversation_id', 'member_id'] : ['id']);
  }
  const { hold } = synced(a, b);
  const phone = new PhoneApp();
  phone.topics = [...TOPICS.slice(0, 2), `chat:${chat.id}`];
  await phone.open(a, run);
  await phone.open(b, run);
  assert.equal(phone.page, a);
  const record = (on: Pc, callId: string) => on.log.record(chat.id, callId)!;
  return {
    time, a, b, chat, phone, record, hold,
    running: (on: Pc) => on.rings.live().map((one) => one.callId),
    holder: (on: Pc, callId: string) => callHolder(record(on, callId)),
    devices: (on: Pc, callId: string) => callDevices(record(on, callId)).map((one) => callHolder(one)),
    stop: () => { for (const one of [a, b]) { one.links.closeAll(); one.rpc.close(); } },
  };
}

/** The voice conversation (no live line) in the call, its page on A. */
export async function talking() {
  const w = await world();
  const told: Array<string | undefined> = [];
  const words: string[] = [];
  let ids = 0;
  const rpc = {
    call: async (method: string, params: any) => (method === 'voice.transcribe' ? { text: words.shift() ?? '' } : method === 'agents.activity' ? [] : w.phone.asPage(method, params)),
    on: w.phone.on, subscribe: async () => () => undefined,
  } as unknown as ConversationRpc;
  const read: string[] = [];
  const voice = new VoiceSessions({ rpc, publish: (_mic, error) => { if (error) told.push(error); }, speak: (_mic, text) => { read.push(text); }, silence: () => undefined, newId: () => `id${++ids}`, after: (ms, fn) => w.time.after(ms, fn) });
  w.phone.onOpen = () => voice.resync();
  const view = await voice.start(w.chat.id);
  await settle();
  const callId = w.running(w.a)[0];
  assert.ok(callId);
  assert.equal(w.holder(w.b, callId), `dev_a/device:${PHONE}`, 'B has the row too');
  assert.deepEqual(w.running(w.b), [callId]);
  return { ...w, voice, told, read, callId, say: async (text: string) => { words.push(text); await voice.utterance(view.id, `f${++ids}`); await settle(); } };
}

class Peer {
  localDescription: { sdp: string } | null = null; iceGatheringState = 'complete'; connectionState = 'new';
  onicegatheringstatechange = null; onconnectionstatechange: (() => void) | null = null; ontrack = null; closed = false;
  addTrack(track: unknown) { return { track, replaceTrack: async () => undefined }; }
  getSenders() { return []; }
  createDataChannel() { return { readyState: 'open', send: () => undefined, close: () => undefined }; }
  async createOffer() { return { type: 'offer', sdp: 'v=0\r\n' }; }
  async setLocalDescription(one: { sdp?: string }) { this.localDescription = { sdp: one.sdp ?? '' }; }
  async setRemoteDescription() {}
  async getStats() { return []; }
  close() { this.closed = true; }
  state(next: string) { this.connectionState = next; this.onconnectionstatechange?.(); }
}

/** The live voice in the call: startLive and its MediaLeg, whose sound runs past the PCs; only calls.voiceOffer is played. */
export async function live() {
  const w = await world();
  const ends: Array<string | undefined> = [];
  const peer = new Peer();
  let calls: LiveCall[] = [];
  let looking: (() => void) | undefined;
  const load = async () => { calls = (await w.phone.call('calls.live')).calls; looking?.(); };
  w.phone.on('calls.live', (data) => { calls = data.calls; looking?.(); });
  w.phone.onOpen = load; // call-notices.ts liveCalls: read again after every reconnect
  const track = { kind: 'audio', enabled: true, stop: () => undefined, clone: () => track };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  const deps = {
    call: async (method: string, params: unknown) => (method === 'calls.voiceOffer' ? { sdp: 'v=0\r\n' } : w.phone.asPage(method, params)),
    on: w.phone.on, peer: () => peer as unknown as LegPeer, mic: async () => stream, audio: () => ({ srcObject: null, volume: 1, muted: false, play: async () => undefined, pause: () => undefined }),
    meter: () => () => 0, calls: () => calls, watchCalls: (fn: () => void) => { looking = fn; return () => { looking = undefined; }; },
    now: () => w.time.now, wait: async () => undefined,
    every: (ms: number, fn: () => void) => { let off = () => undefined as void; const again = () => { off = w.time.after(ms, () => { again(); fn(); }); }; again(); return () => off(); },
  } as unknown as MediaLegDeps;
  const voice = voiceSignals({ dictation: signal(false), chats: signal([]), realtime: realtimeChat, phase: realtimePhase, title: () => 'Call' });
  const untell = reportToApp(voice.kind, { send: (msg) => { w.phone.held(msg.held ?? null); return true; }, onPort: () => () => undefined }, voice.connected, voice.held);
  await startLive(w.chat.id, (reason) => { ends.push(reason); }, null, undefined, deps);
  peer.state('connected');
  await settle();
  const callId = w.running(w.a)[0];
  assert.ok(callId);
  assert.deepEqual(w.running(w.b), [callId]);
  return { ...w, ends, peer, callId, stop: () => { stopRealtime(); untell(); w.stop(); } };
}
