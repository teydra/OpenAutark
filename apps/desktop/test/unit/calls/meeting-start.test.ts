// A company meeting has one writer, even before the first call row syncs. A request to start it is not a device joining it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HUMAN_ID, SYSTEM_ID } from '../../../src/shared/ids.ts';
import { callDevices, callHolder, type CallRecord } from '../../../src/shared/model/call.ts';
import { DROP_GRACE_MS } from '../../../src/shared/model/call-share.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { ownerPersonId } from '../../../src/runtime/calls/call-row.ts';
import { CallLog } from '../../../src/runtime/calls/call-log.ts';
import { servePeer } from '../../../src/runtime/calls/call-peer.ts';
import { watchEmpty } from '../../../src/runtime/calls/empty-call.ts';
import { meetingAtCompany, reserveMeeting } from '../../../src/runtime/calls/meeting-start.ts';
import { DevicesRepo, type DeviceRecord } from '../../../src/runtime/devices/repo.ts';
import { clearRemovedHere, setRemovedHere } from '../../../src/runtime/devices/removed-here.ts';
import { giveUser } from '../../../src/runtime/numbers/index.ts';
import { PeopleService } from '../../../src/runtime/people/service.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { agent, harness } from '../chat/harness.ts';
import { ClockTimers } from './live-fixture.ts';

const pc = (id: string, extra: Partial<DeviceRecord>): DeviceRecord => ({ id, name: id, kind: 'pc', role: 'home', fingerprint: 'fp_' + id, addresses: [], caps: {}, status: 'online', self: false, ...extra });
const owner = { key: 'pc', name: 'Kim', personId: 'kim', stay: 'at-home' };
const member = { pc: 'dev_lena', participant: 'device:pc', name: 'Lena', stay: 'at-work' };

function setup(seat = false) {
  const h = harness();
  h.org.add(agent('ag_cleo', 'Cleo'));
  const chat = h.chats.create({ agentIds: ['ag_cleo'], createdBy: HUMAN_ID, lead: 'ag_cleo', settings: { meeting: 'restricted', roomEntry: 'open' } });
  h.db.run("INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES (?, 'per_lena', 'human', 1)", [chat.id]);
  const repo = new DevicesRepo(h.db);
  repo.upsert(pc('dev_kim', seat ? { joinedAs: 'employee' } : { self: true }));
  if (!seat) giveUser(h.db, 'per_lena', 'human', h.clock.now());
  repo.upsert(pc('dev_lena', seat ? { self: true } : { personId: 'per_lena' }));
  const s = h.services as RuntimeServices;
  h.db.run("INSERT INTO people (id, name, status, created_at, updated_at) VALUES ('per_lena', 'Lena', 'active', 0, 0)");
  Object.assign(s, { people: new PeopleService({ db: h.db, clock: h.clock, bus: s.bus, log: s.log, settings: s.settings, services: () => s }), devices: { online: () => true } });
  const timers = new ClockTimers(h.clock);
  const log = new CallLog(() => s, timers);
  watchEmpty(s, log, timers);
  const params = { conversationId: chat.id, chatRef: chat.chatRef };
  const ask = () => reserveMeeting(s, log, params, 'dev_lena');
  const note = (callId: string, left = false) => servePeer(s, { op: 'note', callId, conversationId: chat.id, device: member, left, hungUp: left }, 'dev_lena', log);
  const legs = (callId: string) => callDevices(log.record(chat.id, callId)!).map(callHolder).sort();
  const withdraw = () => h.db.run("UPDATE members SET left_at = 2 WHERE conversation_id = ? AND member_id = 'per_lena'", [chat.id]);
  return { ...h, s, log, timers, chat, params, ask, note, legs, withdraw };
}

test('the company PC already joined, but its row has not reached the invited PC yet', () => {
  const h = setup();
  const id = h.log.start(h.chat.id, owner);
  assert.equal(h.ask(), id);
  h.note(id);
  assert.deepEqual(h.legs(id), ['dev_kim/device:pc', 'dev_lena/device:pc']);
  assert.equal(h.log.running().length, 1);
});

test('the invited PC asks first: neither a retry nor a concurrent Join seats the organizer twice', () => {
  const h = setup();
  const id = h.ask();
  assert.equal(h.ask(), id);
  assert.deepEqual(h.legs(id), []);
  assert.deepEqual(h.log.running(), [], 'no voice, picture or outside bridge without a real join');
  assert.equal(h.log.live(h.chat.id, id, 'pc'), false);
  assert.equal(h.log.start(h.chat.id, owner), id);
  h.note(id);
  h.timers.advance(DROP_GRACE_MS + 1);
  assert.deepEqual(h.legs(id), ['dev_kim/device:pc', 'dev_lena/device:pc']);
  h.note(id, true);
  assert.deepEqual(h.legs(id), ['dev_kim/device:pc']);
  h.log.hangUp(id, owner.key, owner.stay);
  assert.deepEqual(h.log.running(), []);
});

test('a later local Join can host the voice without starting a second call or losing the first speaker', () => {
  const h = setup();
  const starts: string[] = [];
  h.log.onStart((_chat, id) => starts.push(id));
  const id = h.ask();
  assert.deepEqual(starts, []);
  h.note(id);
  assert.deepEqual(starts, [id]);
  const here = h.log.attach(h.chat.id, id, owner, { handoff: true });
  assert.equal(here.kind, 'take');
  assert.equal(h.log.holder(id), 'dev_kim/device:pc');
  assert.deepEqual(h.legs(id), ['dev_kim/device:pc', 'dev_lena/device:pc']);
  assert.deepEqual(starts, [id]);
  h.log.hangUp(id, owner.key, owner.stay);
  assert.deepEqual(h.legs(id), ['dev_lena/device:pc']);
  h.note(id, true);
  assert.deepEqual(h.log.running(true), []);
});

test('a stale direct start cannot create an empty call on the company PC after the door changes', () => {
  const h = setup();
  h.chats.update(h.chat.id, { settings: { roomEntry: 'ask' } }, HUMAN_ID);
  const before = h.chats.members(h.chat.id);
  assert.throws(h.ask, /Wait for the host/);
  assert.deepEqual(h.log.running(true), []);
  assert.deepEqual(h.chats.members(h.chat.id), before);
});

test('switching a member-first meeting to Ask keeps a place only for the actual host', () => {
  const h = setup();
  const id = h.ask();
  h.note(id);
  h.chats.update(h.chat.id, { settings: { roomEntry: 'ask' } }, HUMAN_ID);
  assert.throws(() => h.log.attach(h.chat.id, id, owner), /Ask to join/);
  assert.deepEqual(h.legs(id), ['dev_lena/device:pc']);
  const hostId = ownerPersonId(h.s);
  assert.notEqual(callDevices(h.log.record(h.chat.id, id)!)[0].personId, hostId, 'the host is not already in');
  const here = h.log.attach(h.chat.id, id, { ...owner, personId: hostId }, { handoff: true });
  assert.equal(here.kind, 'take');
  assert.deepEqual(h.legs(id), ['dev_kim/device:pc', 'dev_lena/device:pc']);
});

test('withdrawing the invitation of the first participant leaves the organizer in control', () => {
  for (const joined of [false, true]) {
    const h = setup();
    const id = h.ask();
    h.note(id);
    if (joined) assert.equal(h.log.start(h.chat.id, owner), id);
    h.chats.setMembers(h.chat.id, { remove: ['per_lena'] }, HUMAN_ID);
    if (joined) {
      assert.deepEqual(h.legs(id), ['dev_kim/device:pc']);
      h.log.hangUp(id, owner.key, owner.stay);
    }
    assert.deepEqual(h.log.running(true), []);
    assert.notEqual(h.log.record(h.chat.id, id)?.endedAt, undefined);
  }
});

test('the member can meet alone, end the call and come back; an abandoned request expires', () => {
  const h = setup();
  const id = h.ask();
  h.note(id);
  h.timers.advance(DROP_GRACE_MS + 1);
  assert.deepEqual(h.legs(id), ['dev_lena/device:pc']);
  h.note(id, true);
  assert.deepEqual(h.log.running(), []);
  const abandoned = h.ask();
  assert.notEqual(abandoned, id);
  assert.equal(h.log.running(true).length, 1);
  h.timers.advance(DROP_GRACE_MS + 1);
  assert.deepEqual(h.log.running(true), []);
});

test('a linked PC needs its current invitation and the same meeting; refuses even for an existing call', () => {
  const h = setup();
  for (const from of ['dev_kim', 'dev_unknown']) assert.throws(() => reserveMeeting(h.s, h.log, h.params, from));
  assert.throws(() => reserveMeeting(h.s, h.log, { ...h.params, chatRef: 'replaced' }, 'dev_lena'));
  assert.deepEqual(h.log.running(), []);
  h.ask();
  h.withdraw();
  assert.throws(h.ask);
});

test('a revoked employee cannot reserve or join even before their link is cleared', () => {
  const h = setup();
  const id = h.ask();
  h.db.run("UPDATE people SET status = 'revoked' WHERE id = 'per_lena'");
  assert.throws(h.ask);
  assert.throws(() => h.note(id));
  assert.deepEqual(h.legs(id), []);
});

test('a lost company link must not start a local meeting, not even with the first spoken line', () => {
  const h = setup(true);
  new KvRepo(h.db).set('sync.origin', 'conversations/' + h.chat.id, 'dev_kim', h.clock.now());
  assert.throws(() => h.log.start(h.chat.id, owner));
  new DevicesRepo(h.db).upsert(pc('dev_kim', { joinedAs: 'employee', status: 'revoked', revokedAt: 1 }));
  assert.throws(() => meetingAtCompany(h.s, h.chat.id));
  assert.throws(() => h.log.start(h.chat.id, owner));
  assert.deepEqual(h.log.here(), []);
});

test('removal while waiting for sync cancels this Join, also when the device rejoins immediately', async () => {
  const h = setup(true);
  new KvRepo(h.db).set('sync.origin', 'conversations/' + h.chat.id, 'dev_kim', h.clock.now());
  h.s.devices.call = async () => 'shared';
  const join = meetingAtCompany(h.s, h.chat.id)!;
  await Promise.resolve();
  setRemovedHere(h.db, { key: 'dev_lena', by: 'dev_kim', at: h.clock.now() }, h.clock.now());
  clearRemovedHere(h.db);
  await assert.rejects(join.ready, /Could not join/);
  assert.throws(join.check);
  assert.deepEqual(h.log.here(), []);
});

test('wait for the exact shared row, whether the row or the reply arrives first', async () => {
  for (const first of [true, false]) {
    const h = setup(true);
    assert.equal(meetingAtCompany(h.s, h.chat.id), undefined, 'a private local meeting');
    new KvRepo(h.db).set('sync.origin', 'conversations/' + h.chat.id, 'dev_kim', h.clock.now());
    const row = (id: string) => {
      const call: CallRecord = { id, pc: 'dev_kim', participant: 'device:pc', name: 'Kim', startedAt: h.clock.now(), lines: [] };
      h.chats.send({ conversationId: h.chat.id, body: 'Meeting', kind: 'status', silent: true, authorId: SYSTEM_ID, authorKind: 'system', mentions: [], meta: { status: { type: 'note', text: 'Meeting' }, call } });
    };
    h.s.devices.call = async (target, _method, params) => {
      assert.equal(target, 'dev_kim');
      assert.deepEqual(params, h.params);
      row('another');
      if (first) row('shared'); else setImmediate(() => row('shared'));
      return 'shared';
    };
    assert.equal(await meetingAtCompany(h.s, h.chat.id)!.ready, 'shared');
    assert.deepEqual(h.log.running(), [], 'the invited PC opens no local call');
  }
});
