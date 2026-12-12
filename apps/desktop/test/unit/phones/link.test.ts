// identity-sync P8 (30.11.2026): a phone's link is the same link as PC ↔ PC – the real handshake and channel over a
// simulated tunnel, then only the one frame set: a call answered with the scope the phone's row gives (no token), a live
// frame for a topic it holds, a file read in pieces of at most 1 MiB, phone use as the PC's call to the phone (the driver's
// bus request → call → bus reply, an 'off' refusal too), the PC's sync calls answered by the phone's window
// (ui/pwa/units.ts), the beat, devices.call reaching the phone, and a reconnect: the old link's calls end, the new one
// serves again. Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { PIECE } from '../../../src/runtime/devices/files/index.ts';
import { PhoneUnits, unitHandlers, type UnitBackend } from '../../../src/ui/pwa/units.ts';
import { WINDOW_MS } from '../../../src/shared/window.ts';
import { RECORD_WAIT_MS } from '../../../src/runtime/secrets/input-sequence.ts';
import { phoneUseWait } from '../../../src/runtime/devices/phones/link.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { DEFAULT_PERSON_SCOPES } from '../../../src/shared/model/people.ts';
import { connectSecure } from '../../../src/runtime/devices/channel.ts';
import { socketPair } from '../devices/socket-pair.ts';
import { PHONE_ID, link, pairedPhone, pc, settle, until } from './rig.ts';

test('a call runs with the scope the phone\'s row gives – no token in any frame – and a live frame follows a topic it holds', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const phone = await link(desk, await pairedPhone(desk));
  assert.deepEqual(await phone.call('test.who'), { scope: { kind: 'device', deviceId: PHONE_ID, secure: true } });
  assert.equal(desk.links.online(PHONE_ID), true);
  await phone.call('events.subscribe', { topics: ['system'] });
  desk.bus.emit('notify', { kind: 'info', title: 'Hi', body: 'there' } as never);
  await until(() => phone.lives.some((live) => live.event === 'notify'), 'the live frame');
  await assert.rejects(phone.call('no.such'), /Unknown method/);
});

// Review 09.12.2026 (Felix): a phone recording waits for two taps of the person (RECORD_WAIT_MS, over 120 s); the link's own 120 s
// cap is for an ordinary step and must not cut it – the request names its wait, the link waits at least that long.
test('phone use: a request that names a longer wait than the link\'s 120 s gets it; an ordinary one keeps 120 s', async (t) => {
  const waits: number[] = [];
  const timers = { set: (_fn: () => void, ms: number) => { waits.push(ms); return waits.length; }, clear: () => {} } as never;
  const desk = await pc({ timers });
  t.after(() => desk.stop());
  await link(desk, await pairedPhone(desk), { 'phoneUse.request': () => new Promise(() => {}) });
  waits.length = 0;
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_1', op: 'tap', args: {}, deadlineMs: 20_000 });
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_2', op: 'record', args: {}, deadlineMs: RECORD_WAIT_MS });
  await until(() => waits.filter((ms) => ms >= 120_000).length >= 2, 'both calls armed');
  assert.deepEqual(waits.filter((ms) => ms >= 120_000).sort((a, b) => a - b), [120_000, RECORD_WAIT_MS]);
});

test('a stored file comes in pieces of at most 1 MiB and hashes to its id', async (t) => {
  const desk = await pc({ fileSize: 2 * PIECE + 4321 });
  t.after(() => desk.stop());
  const phone = await link(desk, await pairedPhone(desk));
  const parts: Buffer[] = [];
  for (let offset = 0; ;) {
    const piece = await phone.call('files.piece', { id: desk.stored.ref.id, offset }) as { data: string; size: number; mime: string };
    const bytes = Buffer.from(piece.data, 'base64');
    assert.ok(bytes.length <= PIECE, 'one piece is at most 1 MiB');
    assert.equal(piece.mime, 'video/mp4');
    parts.push(bytes);
    offset += bytes.length;
    if (offset >= piece.size) break;
  }
  assert.equal(parts.length, 3);
  assert.equal(createHash('sha256').update(Buffer.concat(parts)).digest('hex'), desk.stored.ref.id);
});

test('phone use: the driver\'s request is a call to the phone, its answer the bus reply – an \'off\' refusal too', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  let on = true;
  const phone = await link(desk, await pairedPhone(desk), {
    'phoneUse.request': (params) => {
      const step = params as { id: string; op: string; args: { x?: number } };
      if (!on) throw Object.assign(new Error('Phone use is off on this phone.'), { code: 'off' });
      return { tapped: step.args.x, op: step.op };
    },
  });
  void phone;
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_1', op: 'tap', args: { x: 5 }, by: 'Lukas' });
  await until(() => desk.events.some((event) => event.event === 'phoneUse.reply'), 'the reply');
  assert.deepEqual(desk.events.find((event) => event.event === 'phoneUse.reply')?.data, { deviceId: PHONE_ID, id: 'pu_1', result: { tapped: 5, op: 'tap' } });
  on = false;
  desk.bus.emit('phoneUse.request', { deviceId: PHONE_ID, id: 'pu_2', op: 'tap', args: {} });
  await until(() => desk.events.filter((event) => event.event === 'phoneUse.reply').length === 2, 'the refusal');
  assert.deepEqual(desk.events.filter((event) => event.event === 'phoneUse.reply')[1].data, { deviceId: PHONE_ID, id: 'pu_2', error: { code: 'off', message: 'Phone use is off on this phone.' } });
  desk.bus.emit('phoneUse.request', { deviceId: 'dev_other', id: 'pu_3', op: 'tap', args: {} });
  await settle();
  assert.equal(desk.events.filter((event) => event.event === 'phoneUse.reply').length, 2, 'a request for a phone not linked here is not answered here');
});

test('the PC\'s sync calls are answered by the phone\'s window: in-window units kept, an old line not, the claim raises its vector', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const data = new Map<string, unknown>();
  const backend: UnitBackend = {
    get: async (key) => data.get(key), set: async (key, value) => { data.set(key, value); }, delete: async (key) => { data.delete(key); },
    entries: async (prefix) => [...data].filter(([key]) => key.startsWith(prefix)),
  };
  const now = Date.now();
  const units = new PhoneUnits(backend, () => now);
  await link(desk, await pairedPhone(desk), unitHandlers(units));
  assert.deepEqual(await desk.links.call(PHONE_ID, 'sync.lists', { users: [], devices: [] }), { users: [], devices: [] }, 'no lists of its own');
  assert.deepEqual(await desk.links.call(PHONE_ID, 'sync.have', { seen: {} }), { seen: {}, all: {}, caps: { draftLines: true } });
  const answer = await desk.links.call(PHONE_ID, 'sync.units', {
    units: [
      { k: 'messages', id: 'msg_new', v: '1.1.7', at: now - 1000, s: { id: 'msg_new', conversation_id: 'ch_a', created_at: now - 1000, body: 'hi' } },
      { k: 'messages', id: 'msg_old', v: '1.1.3', at: now - WINDOW_MS - 1000, s: { id: 'msg_old', conversation_id: 'ch_a', created_at: now - WINDOW_MS - 1000, body: 'old' } },
      { k: 'tasks', id: 'task_1', v: '1.1.8', at: now, s: { id: 'task_1', status: 'open', updated_at: now } },
    ],
    seen: { '1.1': 8 },
  }) as { seen: Record<string, number> };
  assert.deepEqual(answer.seen, { '1.1': 8 }, 'the receipt: the claim raised its vector');
  assert.deepEqual((await units.read('messages')).map((unit) => unit.id), ['msg_new'], 'only the window');
  assert.equal((await units.read('tasks')).length, 1);
  const older = await desk.links.call(PHONE_ID, 'sync.units', { units: [{ k: 'messages', id: 'msg_new', v: '1.1.2', at: now - 5000, s: { body: 'stale', created_at: now } }] });
  assert.deepEqual((older as { seen: object }).seen, { '1.1': 8 });
  assert.equal((await units.read('messages'))[0].s?.body, 'hi', 'an older version of a unit changes nothing');
  assert.deepEqual(await desk.links.call(PHONE_ID, 'sync.have', { seen: {} }), { seen: { '1.1': 8 }, all: {}, caps: { draftLines: true } }, 'its next link-up starts from its vector');
});

test('devices.call reaches the linked phone; the beat comes while nothing else goes; a reconnect ends the old link\'s calls and serves again', async (t) => {
  const desk = await pc({ beatMs: 60 });
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  let release: (() => void) | undefined;
  const first = await link(desk, handset, { slow: () => new Promise<string>((resolve) => { release = () => resolve('late'); }) });
  await until(() => first.beats >= 1, 'a beat');
  const pending = desk.links.call(PHONE_ID, 'slow', {});
  await until(() => release !== undefined, 'the call reached the phone');
  const changes: Array<[string, boolean]> = [];
  desk.links.onChange((id, online) => changes.push([id, online]));
  first.channel.close();
  await assert.rejects(pending, /link dropped/, 'a call whose link ended ends with LINK_DROPPED');
  await until(() => !desk.links.online(PHONE_ID), 'offline');
  await assert.rejects(desk.links.call(PHONE_ID, 'slow', {}), (error: { details?: { reachable?: boolean } }) => error.details?.reachable === false, 'not linked: refused before anything went');
  const second = await link(desk, handset, { ping: () => 'pong' });
  assert.equal(await desk.links.call(PHONE_ID, 'ping', {}), 'pong');
  assert.deepEqual(changes, [[PHONE_ID, false], [PHONE_ID, true]]);
  assert.deepEqual(await second.call('test.who'), { scope: { kind: 'device', deviceId: PHONE_ID, secure: true } });
});

test('a removed phone\'s link ends and a new channel is refused; a person\'s phone gets that person\'s scope', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const phone = await link(desk, handset);
  new PeopleRepo(desk.db).save({ id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'active', owner: false, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  desk.db.run(`UPDATE devices SET allow = json_set(allow, '$.personId', 'per_anaaaaaaaa') WHERE id = ?`, [PHONE_ID]); // the row names its person (migration 127 for one paired before P8)
  phone.channel.close();
  await until(() => !desk.links.online(PHONE_ID), 'offline');
  const again = await link(desk, handset);
  const who = await again.call('test.who') as { scope: { kind: string; personId?: string; tokenId?: string } };
  assert.equal(who.scope.kind, 'person');
  assert.equal(who.scope.personId, 'per_anaaaaaaaa');
  assert.equal(who.scope.tokenId, undefined, 'no token: the row names the person');
  desk.repo.patch(PHONE_ID, { status: 'revoked', revokedAt: Date.now() });
  desk.bus.emit('device.upserted', { id: PHONE_ID, status: 'revoked', revokedAt: Date.now() } as never);
  await until(() => again.channel.closed, 'the removed phone\'s channel ends');
  await assert.rejects(link(desk, handset), 'a removed phone gets no channel');
});

test('a phone of a revoked person is refused in its handshake – its link never comes up, nothing is closed after it', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  new PeopleRepo(desk.db).save({ id: 'per_anaaaaaaaa', name: 'Ana', title: '', avatar: { kind: 'initials', value: 'A' }, status: 'revoked', owner: false, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
  desk.db.run(`UPDATE devices SET allow = json_set(allow, '$.personId', 'per_anaaaaaaaa') WHERE id = ?`, [PHONE_ID]);
  const changes: Array<[string, boolean]> = [];
  desk.links.onChange((id, online) => changes.push([id, online]));
  assert.equal(desk.links.may(PHONE_ID), false, 'its row gives it no scope');
  const [mine, theirs] = socketPair();
  const accepted = desk.bridge.accept(theirs, desk.repo.get(PHONE_ID)!);
  const dialed = connectSecure(mine, handset, desk.identity.fingerprint);
  await assert.rejects(accepted, /Unknown device/, 'the PC refuses it in the handshake');
  await assert.rejects(dialed, 'the phone hears the refusal: no channel');
  await settle();
  assert.deepEqual(changes, [], 'its link never came up – no channel served and closed after the handshake');
  assert.equal(desk.links.online(PHONE_ID), false);
});

test('file requests prefer the direct link and name quota when the fallback closes', async (t) => {
  const desk = await pc();
  t.after(() => desk.stop());
  const handset = await pairedPhone(desk);
  const direct = await link(desk, handset, { 'phoneUse.request': () => 'direct' }, { direct: true });
  let started = false;
  const relay = await link(desk, handset, {
    'phoneUse.request': () => { started = true; return new Promise(() => {}); },
  }, { quotaOnClose: true });
  const params = { op: 'files', args: { action: 'list', path: '.' } };
  assert.equal(await desk.links.call(PHONE_ID, 'phoneUse.request', params), 'direct');
  direct.channel.close();
  await settle();
  const waiting = desk.links.call(PHONE_ID, 'phoneUse.request', params);
  const checked = assert.rejects(waiting, /daily transfer limit/);
  await until(() => started, 'the relayed file request');
  relay.channel.close();
  await checked;
});

test('Felix 09.12.2026: a bad deadline neither waits forever nor ends the call at once – it stays between 120 s and RECORD_WAIT_MS', () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, 1e12, -5, 0, undefined]) {
    const ms = phoneUseWait(bad);
    assert.ok(ms >= 120_000 && ms <= RECORD_WAIT_MS, `${bad} → ${ms}`);
  }
  assert.equal(phoneUseWait(1e12), RECORD_WAIT_MS);
  assert.equal(phoneUseWait(20_000), 120_000);
});
