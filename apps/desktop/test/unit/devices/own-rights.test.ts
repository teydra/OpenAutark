// A phone or browser has the rights of its own user on every PC of the company (docs/ARCHITECTURE.md "Co-CEO",
// devices/phones/whose.ts): the same user's phone acts as that user on each of their PCs, another CEO's as that CEO, and a
// company with one CEO is as it always was. The same answer holds for a link, a token, a notification and an open connection.
// Owns: these assertions only. Never: a network, a real push service or a real company.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createECDH, randomBytes } from 'node:crypto';
import { FakeNumbers } from '../company/fake-numbers.ts';
import { peopleRig, settle } from '../people/rig.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { ManualClock, fakeHost, memoryDb, recordingBus, silentLog } from './fakes.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { b64url, fingerprintOf } from '../../../src/runtime/devices/keys.ts';
import { phoneGone, phoneScope } from '../../../src/runtime/devices/phones/index.ts';
import { ownDevice } from '../../../src/runtime/devices/phones/whose.ts';
import { PeopleRepo } from '../../../src/runtime/people/repo.ts';
import { PersonTokens } from '../../../src/runtime/people/tokens.ts';
import { DEFAULT_PERSON_SCOPES } from '../../../src/shared/model/people.ts';
import { PushService } from '../../../src/runtime/pwa/push.ts';
import { PwaService } from '../../../src/runtime/pwa/service.ts';
import { ownerHeld, ownerSubs, SUBS_NS, type HeldSub } from '../../../src/runtime/pwa/held.ts';
import { pushPeopleMessages } from '../../../src/runtime/pwa/person-push.ts';
import { TokenService } from '../../../src/runtime/pwa/tokens.ts';
import { VapidKeys } from '../../../src/runtime/pwa/vapid.ts';
import { register as companies } from '../../../src/runtime/rpc/handlers/companies.ts';
import { register as devices } from '../../../src/runtime/rpc/handlers/devices.ts';
import { myPcs } from '../../../src/runtime/rpc/handlers/phone-use.ts';
import { register as security } from '../../../src/runtime/rpc/handlers/security.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import type { UserEntry } from '../../../src/runtime/numbers/types.ts';
import type { ConversationSummary } from '../../../src/shared/model/chat.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { Person } from '../../../src/shared/model/people.ts';

const MAX = 'per_maxxxxxxxx';
const BEN = 'per_bennnnnnnn';

/** A device row with a key of its own. */
function device(db: Db, id: string, kind: 'pc' | 'phone' | 'browser' = 'phone', extra: { self?: boolean; personId?: string; caps?: Device['caps'] } = {}): string {
  const key = randomBytes(32);
  new DevicesRepo(db).upsert({
    id, name: id, kind, role: kind === 'pc' ? 'home' : 'client', fingerprint: fingerprintOf(key), publicKey: b64url(key), addresses: [],
    caps: extra.caps ?? {}, status: 'online', self: extra.self === true, pairedAt: 1, ...(extra.personId ? { personId: extra.personId } : {}),
  });
  return b64url(key);
}

const person = (db: Db, id: string, name: string, role: 'ceo' | 'member'): void => {
  new PeopleRepo(db).save({ id, name, title: '', avatar: { kind: 'initials', value: name[0]! }, status: 'active', owner: false, role, scopes: DEFAULT_PERSON_SCOPES, createdAt: 0, updatedAt: 0 });
};

const LENA: UserEntry = { n: 1, kind: 'human', name: 'Lena', role: 'ceo', ref: 'human', status: 'active', addedAt: 0 };
const OTHER: UserEntry = { ...LENA, n: 2, name: 'Max', ref: MAX };
const MEMBER: UserEntry = { ...LENA, n: 3, name: 'Ben', role: 'member', ref: BEN };

/** A PC of user `me` in a company of `users`, with one phone of each user 1–3 (`dev_phone1` …). */
function pcOf(me: number, users: UserEntry[]) {
  const db = memoryDb();
  device(db, 'dev_pc', 'pc', { self: true });
  person(db, MAX, 'Max', users.find((user) => user.n === 2)?.role ?? 'member');
  person(db, BEN, 'Ben', 'member');
  const numbers = new FakeNumbers(db, 'Lena');
  numbers.join({ users, devices: [] }, { user: me, device: 1 });
  for (const n of [1, 2, 3]) numbers.give(device(db, `dev_phone${n}`), n);
  const deps = { db, numbers: () => numbers };
  return { db, numbers, deps, scope: (n: number) => phoneScope(deps, `dev_phone${n}`) };
}
const own = (n: number) => ({ kind: 'device', deviceId: `dev_phone${n}`, secure: true });
const theirs = (n: number, personId: string, role: 'ceo' | 'member') => ({ kind: 'person', personId, deviceId: `dev_phone${n}`, secure: true, role });

test('a phone has its own user\'s rights on a PC of the company\'s first CEO', () => {
  const pc = pcOf(1, [LENA, OTHER, MEMBER]);
  assert.deepEqual(pc.scope(1), own(1));
  assert.deepEqual(pc.scope(2), theirs(2, MAX, 'ceo'));
  assert.deepEqual(pc.scope(3), theirs(3, BEN, 'member'));
});

test('a phone has its own user\'s rights on a PC of the second CEO; the first CEO\'s phone goes on to the next PC', () => {
  const pc = pcOf(2, [LENA, OTHER, MEMBER]);
  assert.deepEqual(pc.scope(2), own(2));
  assert.deepEqual(pc.scope(3), theirs(3, BEN, 'member'));
  assert.equal(pc.scope(1), undefined);
});

test('the same CEO keeps every right on each of their own PCs', () => {
  for (const users of [[LENA, MEMBER], [LENA, OTHER, MEMBER]]) {
    const pc = pcOf(1, users); // a phone paired at another PC of hers: the lists name her as its user, whoever added it
    device(pc.db, 'dev_notebook', 'pc');
    assert.deepEqual(pc.scope(1), own(1));
    assert.equal(ownDevice(pc.deps, 'dev_notebook'), true);
  }
  const second = pcOf(2, [LENA, OTHER]);
  assert.deepEqual(second.scope(2), own(2));
});

test('a phone hears of its own user\'s PCs; a PC the lists name no user of stays in, as before', () => {
  const pc = pcOf(1, [LENA, OTHER, MEMBER]);
  device(pc.db, 'dev_notebook', 'pc');
  pc.numbers.give(device(pc.db, 'dev_maxpc', 'pc'), 2);
  const listed = (numbers?: unknown) => myPcs({ db: pc.db, ...(numbers ? { numbers: numbers as never } : {}) }).map((entry) => entry.deviceId).sort();
  assert.deepEqual(listed(pc.numbers), ['dev_notebook', 'dev_pc']);
  const unknown = { self: () => pc.numbers.self(), deviceByRef: () => undefined };
  for (const numbers of [undefined, unknown]) assert.deepEqual(listed(numbers), ['dev_maxpc', 'dev_notebook', 'dev_pc']);
});

test('a phone pins an own PC with its addresses unless that PC is on hold here', () => {
  const { db, numbers } = pcOf(1, [LENA, OTHER]);
  const key = device(db, 'dev_notebook', 'pc');
  numbers.give(key, 1);
  const repo = new DevicesRepo(db);
  const addresses = ['http://192.0.2.1:8000'];
  repo.upsert({ ...repo.get('dev_notebook')!, addresses });
  const pins = () => myPcs({ db, numbers });
  assert.deepEqual(pins().find((pin) => pin.publicKey === key)?.addresses, addresses);
  Object.assign(numbers, { held: (row: { key?: string }) => row.key === key });
  assert.deepEqual(pins().map((pin) => pin.deviceId), ['dev_pc']);
});

test('a company with one CEO: a phone whose row names no user is still theirs; with several CEOs it is nobody\'s', () => {
  const unnamed = (pc: ReturnType<typeof pcOf>) => pc.db.run('UPDATE devices SET user_n = NULL WHERE id = ?', ['dev_phone1']);
  const one = pcOf(1, [LENA, MEMBER]);
  unnamed(one);
  assert.deepEqual(one.scope(1), own(1));
  const member = pcOf(1, [LENA, { ...OTHER, role: 'member' }, MEMBER]);
  unnamed(member);
  assert.deepEqual(member.scope(1), own(1), 'a member is no second CEO');
  const several = pcOf(1, [LENA, OTHER, MEMBER]);
  unnamed(several);
  assert.equal(several.scope(1), undefined);
});

test('a phone before the lists know it: its row\'s person as before, and no guess with several CEOs', () => {
  for (const [users, expected] of [[[LENA, MEMBER], own(1)], [[LENA, OTHER, MEMBER], undefined]] as const) {
    const pc = pcOf(1, [...users]);
    const lists = { users: () => pc.numbers.users(), self: () => pc.numbers.self(), user: (n: number) => pc.numbers.user(n), deviceByKey: () => undefined, deviceByRef: () => undefined };
    assert.deepEqual(phoneScope({ db: pc.db, numbers: () => lists as never }, 'dev_phone1'), expected);
  }
  const db = memoryDb();
  device(db, 'dev_phone1');
  assert.deepEqual(phoneScope({ db, numbers: () => undefined }, 'dev_phone1'), own(1));
});

test('a removed device, a person whose access ended and another member\'s phone have no rights here', () => {
  const pc = pcOf(1, [LENA, OTHER, MEMBER]);
  pc.db.run(`UPDATE people SET status = 'revoked' WHERE id = ?`, [MAX]);
  assert.equal(pc.scope(2), undefined);
  new DevicesRepo(pc.db).patch('dev_phone1', { status: 'revoked', revokedAt: 5 });
  assert.equal(pc.scope(1), undefined);
  const members = pcOf(3, [LENA, OTHER, MEMBER]);
  assert.deepEqual(members.scope(3), own(3));
  assert.deepEqual([members.scope(1), members.scope(2)], [undefined, undefined]);
});

test('a phone counts as let go only when the company did it, not when this PC merely does not serve it (2.1.199)', () => {
  const gone = (pc: ReturnType<typeof pcOf>, n: number) => phoneGone({ db: pc.db, numbers: () => pc.numbers }, `dev_phone${n}`);
  const members = pcOf(3, [LENA, OTHER, MEMBER]);
  assert.deepEqual([1, 2, 3].map((n) => gone(members, n)), [false, false, false], 'a member\'s PC gives the others no link, yet they are in the company');
  const lena = pcOf(1, [LENA, OTHER, MEMBER]);
  lena.db.run(`UPDATE people SET status = 'revoked' WHERE id = ?`, [MAX]);
  assert.deepEqual([gone(lena, 1), gone(lena, 2)], [false, true], 'its user\'s access ended');
  assert.equal(phoneGone({ db: lena.db, numbers: () => lena.numbers }, 'dev_unknown'), false, 'no row: it cannot be told');
  const db = memoryDb();
  device(db, 'dev_phone1');
  const alone = () => phoneGone({ db, numbers: () => undefined }, 'dev_phone1');
  assert.equal(alone(), false);
  new DevicesRepo(db).patch('dev_phone1', { status: 'revoked', revokedAt: 5 });
  assert.equal(alone(), true, 'its own entry was removed');
});

/** The RPC of Lena's PC with Max (a CEO) and Ben (a member), each with a phone linked by its row. */
async function desk() {
  const r = peopleRig({ modules: [companies, devices, security] });
  const max = (await r.join('Max Vogel')).person;
  const ben = (await r.join('Ben Vogt')).person;
  await r.owner.call<Person>('people.save', { id: max.id, role: 'ceo' });
  device(r.db, 'dev_pc', 'pc', { self: true, caps: { wakeKey: 'wake-key', macs: ['aa:bb:cc:dd:ee:ff'], adbPhones: ['SERIAL1'] } });
  new DevicesRepo(r.db).patch('dev_pc', { addresses: ['http://192.168.1.7:47812'] });
  const numbers = new FakeNumbers(r.db, 'Lena');
  numbers.addUser(max.id, 'Max Vogel', 'ceo');
  numbers.addUser(ben.id, 'Ben Vogt');
  numbers.give(device(r.db, 'dev_phone1'), 1);
  numbers.give(device(r.db, 'dev_phone2'), numbers.userOf(max.id)!.n);
  numbers.give(device(r.db, 'dev_phone3'), numbers.userOf(ben.id)!.n);
  r.services.numbers = numbers;
  Object.assign(r.services, { devices: { list: () => numbers.devices().map((entry) => ({ ...new DevicesRepo(r.db).get(entry.ref!)!, n: entry.n })).concat([{ id: 'dev_elsewhere', name: 'Elsewhere', caps: {}, joinedAs: 'employee' } as never]) } });
  const phone = (n: number) => new TestClient(r.server, phoneScope({ db: r.db, numbers: () => numbers }, `dev_phone${n}`)!);
  return { r, max, ben, numbers, phone };
}

test('another CEO\'s phone: the company\'s chats, and nothing that is the PC user\'s own', async (t) => {
  const { r, phone } = await desk();
  t.after(() => r.cleanup());
  const group = r.chats.create({ agentIds: ['ag_research', 'ag_manager'], createdBy: 'human', title: 'Launch' });
  const direct = r.chats.create({ agentIds: ['ag_research'], createdBy: 'human', title: '' });
  const max = phone(2);
  const chats = await max.call<ConversationSummary[]>('chats.list');
  assert.deepEqual([chats.some((chat) => chat.id === group.id), chats.some((chat) => chat.id === direct.id)], [true, false]);
  await max.call('messages.list', { conversationId: group.id });
  await assert.rejects(max.call('messages.list', { conversationId: direct.id }), /not found/);
  await assert.rejects(max.call('messages.send', { conversationId: direct.id, body: 'x' }));
  for (const method of ['companies.list', 'companies.export', 'companies.leave', 'companies.remove', 'secrets.browserSources', 'secrets.browserImport']) {
    assert.ok(r.server.methods().includes(method), method);
    assert.equal((await max.request(method, {})).error?.code, 'forbidden', method);
  }
  const lena = phone(1);
  assert.ok((await lena.call<ConversationSummary[]>('chats.list')).some((chat) => chat.id === direct.id), 'her own phone reads her own chat');
  await lena.call('messages.list', { conversationId: direct.id });
});

test('devices.list: another user\'s phone, a CEO\'s or a member\'s, gets this company\'s devices without the wake key and where they are in their network', async (t) => {
  const { r, phone } = await desk();
  t.after(() => r.cleanup());
  for (const n of [2, 3]) {
    const listed = await phone(n).call<Device[]>('devices.list');
    assert.deepEqual(listed.map((entry) => entry.id).sort(), ['dev_pc', 'dev_phone1', 'dev_phone2', 'dev_phone3'], `user ${n}`);
    assert.doesNotMatch(JSON.stringify(listed), /wake-key|aa:bb|SERIAL1|192\.168/, `user ${n}`);
    for (const secure of [undefined, false]) {
      const plain = new TestClient(r.server, { ...phoneScope({ db: r.db, numbers: () => r.services.numbers as never }, `dev_phone${n}`)!, secure } as never);
      for (const method of ['devices.list', 'devices.revoke']) assert.equal((await plain.request(method, { id: 'dev_phone1' })).error?.code, 'forbidden', `${method}: only over a secure transport`);
    }
  }
  const hers = JSON.stringify(await phone(1).call('devices.list'));
  for (const one of ['wake-key', 'aa:bb', 'SERIAL1', '192.168']) assert.ok(hers.includes(one), `her own phone as before: ${one}`);
});

test('devices.revoke: a member\'s phone removes any device of the company, a CEO\'s too, and none of another company', async (t) => {
  const { r, phone } = await desk();
  t.after(() => r.cleanup());
  const removed: string[] = [];
  Object.assign(r.extras, { company: { keyOf: (deviceId: string) => `key of ${deviceId}`, remove: (key: string) => { removed.push(key); } } });
  const ben = phone(3);
  await ben.call('devices.revoke', { id: 'dev_phone2' });
  await ben.call('devices.revoke', { id: 'dev_phone1' });
  assert.deepEqual(removed, ['key of dev_phone2', 'key of dev_phone1'], 'the other CEO\'s phone and the one of the PC\'s own user');
  for (const elsewhere of ['dev_elsewhere', 'dev_nobody']) assert.equal((await ben.request('devices.revoke', { id: elsewhere })).error?.code, 'not_found', elsewhere);
  for (const method of ['devices.rename', 'devices.commOnly', 'devices.give', 'devices.setSecurity']) assert.equal((await ben.request(method, { id: 'dev_phone2' })).error?.code, 'forbidden', method);
  assert.equal(removed.length, 2);
});

test('devices.revoke of the PC that answers: every person\'s phone and the PC\'s own window have it removed by another PC, or hear why not', async (t) => {
  const { r, phone } = await desk();
  t.after(() => r.cleanup());
  let asked = 0;
  Object.assign(r.extras, { company: { keyOf: () => 'key', remove: () => assert.fail('it signs no removal of its own'), removeSelf: async () => { asked++; } } });
  for (const from of [phone(1), phone(2), phone(3), r.owner]) await from.call('devices.revoke', { id: 'dev_pc' });
  assert.equal(asked, 4);
  Object.assign(r.extras.company, { removeSelf: async () => { throw new WorkforceError('conflict', 'Another PC has to be online.'); } });
  assert.equal((await phone(3).request('devices.revoke', { id: 'dev_pc' })).error?.message, 'Another PC has to be online.');
});

test('an open connection ends as soon as its device is not this PC\'s user\'s any more; the others stay', async (t) => {
  const { r, numbers, phone } = await desk();
  t.after(() => r.cleanup());
  const own = { kind: 'device' as const, secure: true };
  const lena = phone(1);
  const max = new TestClient(r.server, { ...own, deviceId: 'dev_phone2' }); // opened while the lists still said something else
  const before = r.server.size;
  numbers.give(new DevicesRepo(r.db).get('dev_phone2')!.publicKey!, 1);
  r.bus.emit('numbers.changed', { list: 'users', n: 2 });
  await settle();
  assert.equal(r.server.size, before, 'still hers: nothing ends');
  numbers.give(new DevicesRepo(r.db).get('dev_phone2')!.publicKey!, 2);
  r.bus.emit('numbers.changed', { list: 'users', n: 2 });
  await settle();
  assert.equal(r.server.size, before - 1);
  await lena.call('chats.list');
  void max;
});

const subscription = (name: string) => {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  return { endpoint: `https://push.example/${name}`, keys: { p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url') } };
};

test('a browser\'s token and the notifications go by the same answer, and a refused token is not a removed one', async () => {
  const pc = pcOf(1, [LENA, OTHER, MEMBER]);
  const { db } = pc;
  const clock = new ManualClock();
  const host = fakeHost();
  const sent: string[] = [];
  const mine = (id: string) => ownDevice(pc.deps, id);
  const push = new PushService({ db, clock, log: silentLog, vapid: () => VapidKeys.load({ db, host, clock }), mine, fetch: async (url) => { sent.push(url); return { ok: true, status: 201 }; } });
  const pwa = new PwaService({ db, clock, bus: recordingBus().bus, log: silentLog, settings: {} as never, push, port: () => 1, qr: async () => '', mine });
  const tokens = new TokenService(db, clock);
  const token = (n: number) => tokens.issueDevice(`dev_phone${n}`);
  const [first, second] = [token(1), token(2)].map((issued) => typeof issued === 'string' ? issued : (issued as { token: string }).token);
  assert.equal(pwa.authenticate(first!)?.kind, 'device');
  assert.equal(pwa.authenticate(second!), undefined);
  assert.equal(pwa.revoked(second!), false, 'refused here, not removed: the phone keeps its company');
  push.subscribe(subscription('window'));
  push.subscribe(subscription('one'), 'dev_phone1');
  push.subscribe(subscription('two'), 'dev_phone2');
  assert.equal(await push.send({ kind: 'todo', title: 'x', body: 'y' }), 2);
  assert.deepEqual(sent.sort(), ['https://push.example/one', 'https://push.example/window']);
  const targets = await ownerSubs({ db, host, clock, numbers: pc.numbers } as never);
  assert.deepEqual(targets.map((sub) => sub.endpoint).sort(), ['https://push.example/one', 'https://push.example/window']);
});

test('a person\'s device that is on hold gets none of that person\'s notifications', async () => {
  const { db } = pcOf(1, [LENA, OTHER, MEMBER]);
  const [clock, host] = [new ManualClock(), fakeHost()];
  const sent: string[] = [];
  const held = new Set<string>();
  const push = new PushService({ db, clock, log: silentLog, vapid: () => VapidKeys.load({ db, host, clock }), held: (id) => held.has(id), fetch: async (url) => { sent.push(url); return { ok: true, status: 201 }; } });
  const { deviceId } = new PersonTokens(db, clock).issue(BEN, 'Pixel');
  push.subscribe(subscription('three'), deviceId);
  assert.equal(await push.sendToPerson(BEN, { kind: 'todo', title: 'x', body: 'y' }), 1);
  held.add(deviceId);
  assert.equal(await push.sendToPerson(BEN, { kind: 'todo', title: 'x', body: 'y' }), 0);
  assert.equal(sent.length, 1);
});

test('notifications held from other PCs go to this PC\'s own user; with one CEO as before', () => {
  const held = (pc: ReturnType<typeof pcOf>) => {
    const n = (id: string) => pc.numbers.deviceByRef(id)!.n;
    const sub = (endpoint: string, device?: number): HeldSub => ({ endpoint, data: subscription(endpoint), key: 'k', ...(device ? { device } : {}) });
    return ownerHeld({ numbers: pc.numbers }, [sub('1', n('dev_phone1')), sub('2', n('dev_phone2')), sub('3', n('dev_phone3')), sub('none')]).map((entry) => entry.endpoint);
  };
  assert.deepEqual(held(pcOf(1, [LENA, OTHER, MEMBER])), ['1']);
  assert.deepEqual(held(pcOf(2, [LENA, OTHER, MEMBER])), ['2']);
  assert.deepEqual(held(pcOf(1, [LENA, MEMBER])), ['1', 'none']);
});

test('a chat line for the other CEO rings the phone paired at that CEO\'s own PC, and only that one', async (t) => {
  const rings = async (users: UserEntry[], personId: string, kind: 'reply' | 'todo' = 'reply', conversationId: string | undefined = '1.1.7', tag?: string) => {
    const pc = pcOf(1, users);
    const [clock, host, { bus }] = [new ManualClock(), fakeHost(), recordingBus()];
    const { publicKey: key } = await VapidKeys.load({ db: pc.db, host, clock });
    const kv = new KvRepo(pc.db);
    for (const n of [1, 2, 3]) {
      const data = subscription(String(n));
      kv.set(SUBS_NS, data.endpoint, { endpoint: data.endpoint, data, key, device: pc.numbers.deviceByRef(`dev_phone${n}`)!.n } satisfies HeldSub, 1);
    }
    const sent: string[] = [];
    const fetched = t.mock.method(globalThis, 'fetch', (async (url: string) => { sent.push(url); return { ok: true, status: 201 }; }) as never);
    const stop = pushPeopleMessages({ db: pc.db, host, clock, bus, log: silentLog, numbers: pc.numbers }, { sendToPerson: async () => 0 });
    bus.emit('person.notice', { personId, kind, title: 'Otto', body: 'Done', ...(conversationId ? { conversationId } : {}), ...(tag ? { tag, silent: true } : {}) });
    for (let i = 0; i < 20; i++) await settle();
    stop();
    fetched.mock.restore();
    return sent.map((url) => url.split('/').at(-1));
  };
  assert.deepEqual(await rings([LENA, OTHER, MEMBER], MAX), ['2']);
  assert.deepEqual(await rings([LENA, OTHER, MEMBER], BEN), [], 'a member\'s devices are reached by their own token (sendToPerson)');
  assert.deepEqual(await rings([LENA, OTHER, MEMBER], 'human'), [], 'this PC\'s own CEO hears it by the ordinary notification');
  assert.deepEqual(await rings([LENA, { ...OTHER, role: 'member' }, MEMBER], MAX), []);
  assert.deepEqual(await rings([LENA, OTHER, MEMBER], MAX, 'todo'), [], 'a to-do rings from the PC of its own person');
  assert.deepEqual(await rings([LENA, OTHER, MEMBER], MAX, 'todo', '1.1.7', 'call-start:call_1'), ['2'], 'a meeting\'s start reaches it from here: their own PC shows it on the desktop only');
  assert.deepEqual(await rings([LENA, OTHER, MEMBER], MAX, 'reply', ''), [], 'no chat, no line');
});
