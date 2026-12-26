// 5.1.33: a call ends properly when a PC is gone. A phone in it moves to another PC of its person, and that PC goes away before
// it could say that the phone joined there; or a PC leaves the company while a device of it is in the call. The PC that holds
// the call asks once more whether anybody is in, after the same grace a closed connection has (DROP_GRACE_MS). As much here
// is about the calls that must go on: a join that comes late but in time, a second move, the holder's device back.
// Synthetic people: Ava's PC holds the row, Ben is a member with two PCs and one phone. One clock for all, no real waiting.
// Owns: these assertions only. Never: a move between two PCs that both answer (moved-late.test.ts, lost-holder.test.ts).

import { test } from 'node:test';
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

const AVA = { key: 'pc', name: 'office', personId: 'user:1', stay: 'ava-window' };
const ON_BEN = { participant: 'device:mobile', name: 'mobile', pc: 'dev_ben', person: 'Ben', personId: 'user:2', stay: 'phone-1' };
const ON_BEN2 = { ...ON_BEN, pc: 'dev_ben2', stay: 'phone-2' };
/** Ava's own phone on her two other PCs. */
const ON_AVA2 = { participant: 'device:handset', name: 'handset', pc: 'dev_ava2', person: 'Ava', personId: 'user:1', stay: 'handset-1' };
const ON_AVA3 = { ...ON_AVA2, pc: 'dev_ava3' };
const AVA_LEG = 'dev_ava/device:pc', PHONE_1 = 'dev_ben/device:mobile', PHONE_2 = 'dev_ben2/device:mobile', HANDSET_2 = 'dev_ava2/device:handset', HANDSET_3 = 'dev_ava3/device:handset';
const pcRecord = (id: string, extra: Partial<DeviceRecord> = {}): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online', self: false, ...extra });

type Kind = 'two' | 'group' | 'room';
const KINDS: readonly Kind[] = ['two', 'group', 'room'];

/** Ava's PC holds the call of a chat with Ben, with Dee in a group; Ben's phone is in by his first PC. */
function setup(t: { after: (fn: () => void) => void }, kind: Kind) {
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
  const note = (device: { pc: string } & Record<string, unknown>, how: { left?: true; hungUp?: true } = {}) =>
    servePeer(s, { op: 'note', conversationId: chat.id, callId, device, left: how.left === true, ...(how.hungUp ? { hungUp: true } : {}) }, device.pc, log);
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

test('the phone moves to a PC that never tells of it, and nobody else is in: the call ends as a lost one after the grace, not before', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.moved();
    assert.deepEqual([h.over(), h.legs()], [false, []], `${kind}: it waits for the other PC`);
    h.pass(29);
    assert.equal(h.over(), false, `${kind}: still in the grace`);
    h.pass(2);
    assert.deepEqual([h.over(), h.record().lost, h.log.running()], [true, true, []], `${kind}: nobody came`);
  }
});

test('7.1.35: the holder leaves during a move: the same call takes the phone, but only waits out the original grace', (t) => {
  for (const kind of KINDS) {
    for (const comes of [false, true]) {
      const h = setup(t, kind);
      h.moved();
      h.pass(15);
      h.avaOut();
      h.pass(14);
      assert.deepEqual([h.over(), h.legs()], [false, []], kind);
      if (comes) h.note(ON_BEN2);
      h.pass(2);
      if (comes) assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]], kind);
      else assert.deepEqual([h.over(), h.record().lost], [true, true], kind);
    }
  }
});

test('7.1.35: a hang-up in a call of two still ends it for the other person who is moving', (t) => {
  const h = setup(t, 'two');
  h.moved();
  h.log.end(h.callId, 'pc');
  assert.deepEqual([h.over(), h.record().lost], [true, undefined]);
});

test('7.1.35: the last device beside the holder leaves a group during a move: the phone can still come in', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.note(ON_AVA2);
  h.moved();
  h.note(ON_AVA2, { left: true, hungUp: true });
  assert.deepEqual([h.over(), h.legs()], [false, []]);
  h.pass(28);
  h.note(ON_BEN2);
  h.pass(32);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]]);
});

test('7.1.35: the holder and its reachable second PC both leave during a move: keep the original deadline', (t) => {
  for (const comes of [false, true]) {
    const h = setup(t, 'room');
    h.note(ON_AVA2);
    h.moved();
    h.pass(10);
    h.avaOut();
    h.pass(5);
    h.note(ON_AVA2, { left: true, hungUp: true });
    h.pass(14);
    assert.deepEqual([h.over(), h.legs()], [false, []]);
    if (comes) h.note(ON_BEN2);
    h.pass(2);
    if (comes) assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]]);
    else assert.deepEqual([h.over(), h.record().lost], [true, true]);
  }
});

test('7.1.35: the same move comes again by the sync: no new grace', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(20);
  h.replay();
  h.pass(9);
  assert.equal(h.over(), false);
  h.pass(2);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('7.1.35: a late hang-up on Ben’s other device counts his moving phone only within the grace', (t) => {
  for (const during of [true, false]) {
    const h = setup(t, 'two');
    const tablet = { ...ON_BEN, participant: 'device:tablet', stay: 'tablet-1' };
    h.note(tablet);
    h.note({ ...tablet, stay: undefined }, { left: true }); // lost the connection
    assert.deepEqual(h.legs(), [AVA_LEG, PHONE_1]);
    h.moved();
    h.pass(during ? 15 : 40);
    h.note(tablet, { left: true, hungUp: true });
    assert.deepEqual([h.over(), h.record().lost], [!during, undefined]);
    if (during) {
      h.note(ON_BEN2);
      h.pass(40);
      assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG, PHONE_2]]);
    }
  }
});

test('the phone moves on twice and the last PC is silent: the grace counts from the last move', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(10);
  h.note(ON_BEN2);
  h.pass(15);
  h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
  h.pass(20);
  assert.equal(h.over(), false, 'the first move is long over');
  h.pass(11);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('goes on: two moves close to each other, and the second join comes in its own time', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(10);
  h.note(ON_BEN2);
  h.pass(15);
  h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
  h.pass(25);
  h.note({ ...ON_BEN, stay: 'phone-3' });
  h.pass(120);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_1]]);
});

test('goes on: the PC between two moves never told of the join, and the phone comes in by its last PC', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(20);
  h.note({ ...ON_BEN2, next: 'phone-3' }, { left: true });
  h.pass(25);
  assert.equal(h.over(), false, 'the grace counts from the word of the second move');
  h.note({ ...ON_BEN, stay: 'phone-3' });
  h.pass(120);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_1]]);
});

test('the word that the phone moved on counts only when it comes once more: the call ends after the grace all the same', (t) => {
  const h = setup(t, 'group');
  h.moved();
  const again = h.toldAgain();
  h.avaOut();
  h.pass(60);
  assert.deepEqual([h.over(), h.legs()], [false, [PHONE_1]], 'by its row he is in');
  again();
  assert.deepEqual([h.over(), h.legs()], [false, []]);
  h.pass(31);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('goes on: the join comes late but in time, after a short loss of the link; his hang-up ends it later, not as a lost one', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.offline('dev_ben2');
    h.moved();
    h.pass(29);
    h.note(ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [PHONE_2]], kind);
    h.note(ON_BEN2, { left: true, hungUp: true });
    assert.deepEqual([h.over(), h.record().lost], [true, undefined], kind);
  }
});

test('goes on: Ava is back at the PC while it waits', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.moved();
    h.pass(20);
    h.log.start(h.chat.id, { ...AVA, stay: 'ava-back' }, undefined, h.callId);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], kind);
  }
});

test('goes on: Ava is in all the time and only his phone does not come', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.moved();
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], kind);
  }
});

test('he hangs up on the new PC before its join came: the call of two is over at once, and by a hang-up', (t) => {
  const h = setup(t, 'two');
  h.moved();
  h.pass(5);
  h.note(ON_BEN2, { left: true, hungUp: true });
  assert.deepEqual([h.over(), h.record().lost], [true, undefined], 'also for Ava, who is still in');
  const at = h.record().endedAt;
  h.pass(120);
  assert.deepEqual([h.record().endedAt, h.record().lost], [at, undefined], 'nothing ends it again');
});

test('goes on: the first PC says a hang-up of the stay he moved on from, while his phone is on its way to the next', (t) => {
  for (const out of [false, true]) {
    const h = setup(t, 'two');
    if (out) h.avaOut();
    h.moved();
    h.pass(5);
    h.note(ON_BEN, { left: true, hungUp: true });
    assert.equal(h.over(), false, 'he is still coming');
    h.pass(15);
    h.note(ON_BEN2);
    h.pass(120);
    assert.deepEqual([h.over(), h.legs()], [false, out ? [PHONE_2] : [AVA_LEG, PHONE_2]]);
  }
});

test('he hangs up on the new PC after the grace, its join never came: the call of two ends for Ava too, and by a hang-up', (t) => {
  const h = setup(t, 'two');
  h.moved();
  h.pass(40);
  assert.equal(h.over(), false, 'Ava is in');
  h.note(ON_BEN2, { left: true, hungUp: true });
  assert.deepEqual([h.over(), h.record().lost], [true, undefined]);
});

test('a PC leaves the company with his phone in the call: the phone is out, and Ava\'s call goes on', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.removed('dev_ben');
    assert.deepEqual([h.over(), h.legs()], [false, [AVA_LEG]], kind);
    h.pass(120);
    assert.equal(h.over(), false, kind);
  }
});

test('a PC leaves the company with the last phone of the call: it ends as a lost one after the grace', (t) => {
  for (const kind of KINDS) {
    const h = setup(t, kind);
    h.avaOut();
    h.removed('dev_ben');
    h.pass(29);
    assert.equal(h.over(), false, `${kind}: the phone may come by another PC`);
    h.pass(2);
    assert.deepEqual([h.over(), h.record().lost, h.log.running()], [true, true, []], kind);
  }
});

test('the phone came in by his other PC in time, and that PC leaves the company: a whole grace counts from then', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.moved();
  h.pass(10);
  h.note(ON_BEN2);
  h.pass(10);
  h.removed('dev_ben2');
  h.pass(29);
  assert.equal(h.over(), false);
  h.pass(2);
  assert.deepEqual([h.over(), h.record().lost], [true, true]);
});

test('goes on: the phone comes back by his other PC after its PC left the company', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.removed('dev_ben');
  h.pass(25);
  h.note(ON_BEN2);
  h.pass(120);
  assert.equal(h.over(), false);
  assert.ok(h.legs().includes(PHONE_2));
});

test('goes on: the PC his phone moved away from leaves the company, or the PC his phone is on is only offline', (t) => {
  const left = setup(t, 'group');
  left.avaOut();
  left.moved();
  left.note(ON_BEN2);
  left.removed('dev_ben');
  left.pass(120);
  assert.deepEqual([left.over(), left.legs()], [false, [PHONE_2]]);

  const offline = setup(t, 'group');
  offline.avaOut();
  offline.offline('dev_ben');
  offline.pass(120);
  assert.deepEqual([offline.over(), offline.legs()], [false, [PHONE_1]]);
});

test('a join from before its PC left the company comes late through another PC: nobody is in by it, and the call ends with the last one who is', (t) => {
  const h = setup(t, 'group');
  h.avaOut();
  h.removed('dev_ava3');
  h.synced('dev_ava2', ON_AVA3);
  assert.deepEqual(h.legs(), [PHONE_1]);
  assert.ok(!h.seen.has(HANDSET_3), 'no screen showed it for a moment');
  h.note(ON_BEN, { left: true, hungUp: true });
  h.pass(31);
  assert.equal(h.over(), true);
});

test('goes on: the same join while its PC is in the company, and one about a PC that has no link here', (t) => {
  const h = setup(t, 'group');
  h.synced('dev_ava2', ON_AVA3);
  assert.deepEqual(h.legs(), [AVA_LEG, PHONE_1, HANDSET_3]);
  const far = setup(t, 'group');
  far.synced('dev_ava2', { ...ON_AVA3, pc: 'dev_far' });
  assert.deepEqual(far.legs(), [AVA_LEG, PHONE_1, 'dev_far/device:handset']);
});

test('a move from before its PC left the company comes late through another PC: the phone is not in by the PC that is gone', (t) => {
  const h = setup(t, 'two');
  h.synced('dev_ava2', ON_AVA2);
  assert.deepEqual(h.legs(), [AVA_LEG, PHONE_1, HANDSET_2]);
  h.removed('dev_ava3');
  h.synced('dev_ava2', { ...ON_AVA3, next: 'handset-2' }, { left: true, hungUp: true });
  assert.ok(!h.legs().includes(HANDSET_3), h.legs().join(', '));
  h.pass(120);
  assert.equal(h.over(), false, 'Ava and Ben are still in');
});
