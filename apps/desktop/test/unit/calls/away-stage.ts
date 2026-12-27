// The stage of moved-away.test.ts and quiet-moves.test.ts: Ava's PC holds the call of a chat, Ben is a member with two PCs and
// one phone. Synthetic people, one clock for all, no real waiting.
// Owns: the people, their PCs and what a test does with them. Never: asserts what a call has to do.

import assert from 'node:assert/strict';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { callDevices, callHolder, callRecord, type CallRecord } from '../../../src/shared/model/call.ts';
import type { Message } from '../../../src/shared/model/chat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { deviceNote, writeCallRow } from '../../../src/runtime/calls/call-row.ts';
import { createCalls, stopCalls } from '../../../src/runtime/calls/wiring.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { tellAgain } from '../../../src/runtime/devices/sync/came-again.ts';
import { syncedFrom } from '../../../src/runtime/devices/sync/home.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { agent, harness } from '../chat/harness.ts';

export const AVA = { key: 'pc', name: 'office', personId: 'user:1', stay: 'ava-window' };
export const ON_BEN = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ben', person: 'Ben', personId: 'user:2', stay: 'phone-1' };
export const ON_BEN2 = { ...ON_BEN, pc: 'dev_ben2', stay: 'phone-2' };
/** Ava's own phone on her two other PCs. */
export const ON_AVA2 = { participant: 'device:handset', name: 'handset', pc: 'dev_ava2', person: 'Ava', personId: 'user:1', stay: 'handset-1' };
export const ON_AVA3 = { ...ON_AVA2, pc: 'dev_ava3' };
export const AVA_LEG = 'dev_ava/device:pc', PHONE_1 = 'dev_ben/device:mobile', PHONE_2 = 'dev_ben2/device:mobile', HANDSET_2 = 'dev_ava2/device:handset', HANDSET_3 = 'dev_ava3/device:handset';
export const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

export type Kind = 'two' | 'group' | 'room';
export const KINDS: readonly Kind[] = ['two', 'group', 'room'];

/** Ava's PC holds the call of a chat with Ben, with Dee in a group; Ben's phone is in by his first PC. */
export function setup(t: { after: (fn: () => void) => void }, kind: Kind) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', ...(kind === 'room' ? { settings: { room: true as const } } : {}) });
  for (const id of kind === 'group' ? ['per_ben', 'per_dee'] : ['per_ben']) h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, ?, 'human', 1)", [chat.id, id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pcRecord('dev_ava', { self: true }));
  for (const id of ['dev_ava2', 'dev_ava3']) repo.upsert(pcRecord(id));
  giveUser(h.db, 'per_ben', 'human', 1);
  for (const id of ['dev_ben', 'dev_ben2']) repo.upsert(pcRecord(id, { personId: 'per_ben' }));
  Object.assign(h.services, {
    settings: { get: () => ({ profile: { name: 'Ava', timezone: 'UTC' } }) },
    secrets: { redact: (text: string) => text },
    host: { ...h.services.host, notify: async () => true },
    devices: { self: () => repo.self(), online: () => true, list: () => repo.list(), call: async () => ({ ok: true }) },
  });

  let next = 1;
  const due = new Map<number, { at: number; fn: () => void }>();
  const timers = {
    set: (fn: () => void, ms: number) => { const id = next++; due.set(id, { at: h.clock.now() + ms, fn }); return id; },
    clear: (id: unknown) => { due.delete(id as number); },
  };
  const s = h.services as RuntimeServices, { log } = createCalls(s, { timers: timers as never });
  t.after(() => stopCalls(s));
  const callId = log.start(chat.id, AVA);
  const row = (): Message => h.chats.messages(chat.id, { limit: 200 }).find((message) => callRecord(message)?.id === callId)!;
  const record = (): CallRecord => callRecord(row())!;
  /** Ben's PC that the device is on tells Ava's PC. */
  const note = (device: { pc: string } & Record<string, unknown>, how: { left?: true; hungUp?: true; handoff?: { from: string } } = {}) =>
    servePeer(s, { op: 'note', conversationId: chat.id, callId, device, left: how.left === true, ...(how.hungUp ? { hungUp: true } : {}), ...(how.handoff ? { handoff: how.handoff } : {}) }, device.pc, log);
  note(ON_BEN);
  const seen = new Set<string>(); // every leg the row ever showed
  h.bus.on('message.updated', (message) => { const now = callRecord(message); if (now?.id === callId) for (const leg of callDevices(now)) seen.add(callHolder(leg)); });
  const lastNote = () => h.chats.messages(chat.id, { limit: 200 }).filter((message) => message.meta.status?.details?.callId === callId && !callRecord(message)).at(-1)!;
  return {
    seen, replay: () => tellAgain(h.bus, lastNote()),
    /** The newest note of the call comes once more, by another PC, while the row has Ben's phone in again as before it. */
    toldAgain: () => {
      const last = lastNote();
      assert.ok(writeCallRow(s, row().id, (now) => ({ ...now, joined: [...(now.joined ?? []), ON_BEN], stays: { ...now.stays, [PHONE_1]: ON_BEN.stay } })));
      return () => tellAgain(h.bus, last);
    },
    log, chat, callId, record, note,
    legs: () => callDevices(record()).map(callHolder),
    over: () => record().endedAt !== undefined,
    /** Seconds go by, one at a time. */
    pass: (seconds: number) => {
      for (let i = 0; i < seconds; i++) {
        h.clock.set(h.clock.now() + 1000);
        for (const [id, one] of [...due]) if (one.at <= h.clock.now() && due.delete(id)) one.fn();
      }
    },
    /** Ava's window is out while Ben is in: by its connection in a call of two, where a hang-up ends it for both, else by a hang-up. */
    avaOut: () => { log.end(callId, 'pc', kind === 'two'); assert.equal(record().holderOut, true, 'her PC keeps the call for Ben'); },
    /** Ben's phone went on to his second PC, as the first one tells. */
    moved: () => note({ ...ON_BEN, next: ON_BEN2.stay }, { left: true }),
    /** A note one of Ava's other PCs brings by the sync: `device` is on that PC, or on one it heard it from, which made the line. */
    synced: (from: string, device: { pc: string; next?: string }, how: { left?: boolean; hungUp?: boolean } = {}) => {
      const message = h.chats.send(deviceNote(chat.id, 'another call', device as never, how.left === true, how.hungUp === true));
      const details = { ...message.meta.status!.details, callId }, maker = repo.get(device.pc) ?? repo.get(from)!;
      const line = { ...message, id: `1.${maker.n}.${9000 + next++}`, meta: { ...message.meta, status: { ...message.meta.status!, details } } } as Message;
      syncedFrom.set(line, from);
      h.bus.emit('message.created', line);
    },
    /** The PC leaves the company, as the mesh ends it here (devices/mesh.ts revoke). */
    removed: (id: string) => h.bus.emit('device.upserted', repo.end(id, undefined, h.clock.now())!),
    offline: (id: string) => h.bus.emit('device.upserted', repo.patch(id, { status: 'offline' })!),
  };
}
