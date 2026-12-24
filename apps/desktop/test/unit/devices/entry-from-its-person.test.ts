// The devices list takes the entry of a new device only from who may bring it (company/rules.ts mayPlace): the person's own
// devices, or a device that may add one for them – with the lists (devices/sync/lists.ts) and by the sync (access.ts), with
// the real numbers island. An entry that is not taken moves no number and changes nothing held here, and is taken as soon
// as it comes from the right device.
// Owns: these assertions. Never: the row in a hello (../company/hello-row.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../chat/harness.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { DeviceSync } from '../../../src/runtime/devices/sync/pull.ts';
import { receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { record } from './sync-net.ts';

const [STAN, LENA, MAX, GONE, AGENT, NEW] = [1, 2, 3, 4, 5, 6];
const person = (n: number, ref: string, extra: Partial<UserEntry> = {}): UserEntry => ({ n, kind: 'human', name: ref, role: 'member', ref, status: 'active', addedAt: n, ...extra });
const PEOPLE: UserEntry[] = [
  person(STAN, 'human', { role: 'ceo' }),
  person(LENA, 'per_lena', { role: 'ceo' }),
  person(MAX, 'per_max'),
  person(GONE, 'per_gone', { status: 'archived' }),
  person(AGENT, 'agt_helper', { kind: 'ai' }),
];
const entry = (n: number, user: number, ref: string, extra: Partial<DeviceEntry> = {}): DeviceEntry => ({ n, user, kind: 'pc', name: ref, key: `key_${ref}`, commOnly: false, addedAt: 100 + n, ref, ...extra });
const STANS = entry(1, STAN, 'stan_pc');
const LENAS = entry(2, LENA, 'lena_pc');
const MAXS = entry(3, MAX, 'max_pc');
const HELD = [STANS, LENAS, MAXS];

type Way = 'lists' | 'sync';
const WAYS: Way[] = ['lists', 'sync'];
let version = 10;

/** One PC of the company above, as its own database holds it. */
function pc(self: DeviceEntry, users = PEOPLE) {
  const h = harness();
  const repo = new DevicesRepo(h.db);
  repo.upsert(record(self.ref!, { self: true }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers = numbers;
  numbers.join({ users, devices: HELD }, { user: self.user, device: self.n });
  h.services.devices = { self: () => repo.self()!, list: () => repo.list(), online: () => false, call: async () => { throw new WorkforceError('unavailable', 'offline'); } } as unknown as DeviceService;
  const core = new DeviceSync(h.services, numbers, numberKinds(h.services, numbers), { pokeMs: 0 });
  /** Its whole lists, as `from` sends them. */
  const say = async (from: DeviceEntry, theirs: UserEntry[], devices: DeviceEntry[]): Promise<void> => { await receiveLists(core, { users: theirs, devices }, from.ref!); };
  /** What `from` says: these entries (and users), with the lists or as lines of the sync. */
  const hear = async (way: Way, from: DeviceEntry, devices: DeviceEntry[], added: UserEntry[] = []) => {
    if (way === 'lists') return say(from, [...users, ...added], [...HELD.filter((kept) => !devices.some((device) => device.n === kept.n)), ...devices]);
    const line = (k: string, item: { n: number }) => ({ k, id: String(item.n), l: ++version, at: 1000 + version, by: from.ref!, s: { ...item } });
    await core.apply([...added.map((user) => line('users', user)), ...devices.map((device) => line('devices', device))], core.peer(from.ref!)!, false);
  };
  /** What `from` says was decided: this device is that person's (by record id), a person's role. */
  const decide = async (way: Way, from: DeviceEntry, ...decisions: Array<[DeviceEntry, string] | [string, 'ceo' | 'member']>) => {
    const assigned = decisions.map(([what, is]) => ({ k: 'assigned', id: typeof what === 'string' ? `person:${what}` : `device:${what.key}`, l: ++version, at: 1000 + version, by: STANS.ref!, s: typeof what === 'string' ? { role: is } : { user: is, from: 'human' } }));
    if (way === 'lists') await receiveLists(core, { users, devices: HELD, assigned }, from.ref!); else await core.apply(assigned, core.peer(from.ref!)!, false);
  };
  const ownerOf = (key: string) => numbers.deviceByKey(key)?.user;
  const list = () => numbers.devices({ withRemoved: true }).map((device) => `${device.n} ${device.key} ${device.kind} user ${device.user}`).sort();
  return { numbers, say, hear, decide, ownerOf, list };
}
const held = pc(STANS).list();

for (const way of WAYS) {
  for (const kind of ['pc', 'phone', 'web'] as const) {
    test(`${way}, a ${kind}: from a member's PC an entry is taken only for that member`, async () => {
      for (const user of [STAN, LENA, GONE, AGENT, 77, undefined as unknown as number]) {
        const at = pc(STANS);
        await at.hear(way, MAXS, [entry(9, user, 'extra', { kind })]);
        assert.deepEqual(at.list(), held, `under user ${user}: not taken, and nothing held here changed`);
        assert.deepEqual(at.numbers.self(), { user: STAN, device: 1 });
      }
      const at = pc(STANS);
      await at.hear(way, MAXS, [entry(9, MAX, 'max_second', { kind })]);
      assert.equal(at.ownerOf('key_max_second'), MAX, 'a member adds their own');
    });
  }

  test(`${way}: a new person a member's PC names is a member, never a CEO, with the first device they join with`, async () => {
    const at = pc(STANS);
    await at.hear(way, MAXS, [entry(9, NEW, 'new_pc')], [person(NEW, 'per_new', { role: 'ceo' })]);
    assert.notEqual(at.numbers.userOf('per_new')?.role, 'ceo');
    assert.notEqual(at.numbers.user(at.ownerOf('key_new_pc') ?? 0)?.role, 'ceo');
    const other = pc(STANS);
    await other.hear(way, MAXS, [entry(9, NEW, 'new_pc')], [person(NEW, 'per_new')]);
    assert.equal(other.numbers.user(other.ownerOf('key_new_pc')!)?.ref, 'per_new', 'someone accepted on a member\'s PC joins');
    await other.hear(way, MAXS, [entry(10, NEW, 'new_other')], way === 'lists' ? [person(NEW, 'per_new')] : []);
    assert.equal(other.ownerOf('key_new_other'), undefined, 'the next one comes from their own device or a CEO\'s');
  });

  test(`${way}: an entry held here stays as it is when a member's PC sends it with another key, person or kind`, async () => {
    for (const change of [
      { ...LENAS, key: 'key_other' }, { ...LENAS, user: MAX }, { ...LENAS, kind: 'phone' as const }, { ...STANS, key: 'key_other' }, { ...STANS, user: MAX },
      { ...LENAS, n: 9, user: MAX }, { ...LENAS, n: 9, key: 'key_other' }, { ...LENAS, n: 9, key: 'key_other', user: MAX }, { ...STANS, n: 9, key: 'key_other', user: MAX }, { ...MAXS, user: STAN },
    ]) {
      const at = pc(STANS);
      await at.hear(way, MAXS, [change]);
      assert.deepEqual(at.list(), held, JSON.stringify(change));
      assert.deepEqual(at.numbers.self(), { user: STAN, device: 1 });
    }
  });

  test(`${way}: the other CEO's PC brings the members' devices and its own, none for the CEO whose PC this is`, async () => {
    const at = pc(STANS);
    for (const kind of ['pc', 'phone', 'web'] as const) await at.hear(way, LENAS, [entry(9, STAN, `extra_${kind}`, { kind })]);
    await at.hear(way, LENAS, [{ ...STANS, key: 'key_other' }, entry(9, 77, 'nobodys')]);
    assert.deepEqual(at.list(), held);
    await at.hear(way, LENAS, [entry(9, LENA, 'lena_second'), entry(10, MAX, 'max_phone', { kind: 'phone' })]);
    assert.deepEqual([at.ownerOf('key_lena_second'), at.ownerOf('key_max_phone')], [LENA, MAX]);
  });

  test(`${way}: an entry passed on by one PC after the other reaches no CEO's PC as theirs`, async () => {
    const extra = [entry(9, STAN, 'extra')];
    const second = entry(8, MAX, 'max_second');
    const lena = pc(LENAS);
    await lena.hear(way, MAXS, extra);
    assert.deepEqual(lena.list(), held, 'not taken at the second CEO\'s PC');
    const stan = pc(STANS);
    await stan.hear(way, MAXS, [second]);
    await stan.hear(way, second, extra);
    await stan.hear(way, LENAS, extra);
    assert.equal(stan.ownerOf('key_extra'), undefined, 'neither from the member\'s other PC nor from the other CEO\'s');
  });

  test(`${way}: a CEO's new PC or phone, added at one of their PCs, reaches the others and the second CEO`, async () => {
    const second = entry(8, STAN, 'stan_second');
    const other = pc(LENAS);
    await other.hear(way, STANS, [second, entry(9, STAN, 'stan_phone', { kind: 'phone' })]);
    assert.deepEqual([other.ownerOf('key_stan_second'), other.ownerOf('key_stan_phone')], [STAN, STAN]);
  });

  test(`${way}: a CEO who has a device gets another only by the word of their own devices, on every PC`, async () => {
    for (const self of [STANS, MAXS]) for (const device of [LENAS, MAXS]) {
      const at = pc(self);
      await at.decide(way, LENAS, [device, 'human']); // whoever the line says made it
      await at.hear(way, LENAS, [{ ...device, n: 9, key: 'key_other', user: STAN }]);
      assert.deepEqual(at.list(), held, `${device.ref} on ${self.ref}`);
    }
    const lena = pc(LENAS);
    await lena.decide(way, STANS, [MAXS, 'human']);
    assert.equal(lena.ownerOf(MAXS.key!), STAN, 'their own device says it');
    await lena.decide(way, STANS, [MAXS, 'per_max']);
    assert.equal(lena.ownerOf(MAXS.key!), MAX, 'a member gets one from any CEO');
  });

  test(`${way}: a first device, several at once and a role with them come from another CEO's PC`, async () => {
    const more = [entry(8, STAN, 'stan_second'), entry(9, STAN, 'stan_phone', { kind: 'phone' })];
    const owners = (at: ReturnType<typeof pc>) => more.map((device) => at.ownerOf(device.key!));
    const lena = pc(LENAS);
    await lena.hear(way, STANS, more);
    await lena.decide(way, STANS, ['per_max', 'ceo'], [more[0]!, 'per_max'], [more[1]!, 'per_max']);
    assert.deepEqual([lena.numbers.userOf('per_max')?.role, owners(lena)], ['ceo', [MAX, MAX]], 'a member who has a device');
    const max = pc(MAXS);
    await max.hear(way, STANS, more);
    max.numbers.put({ list: 'devices', entry: { ...LENAS, removedAt: 5 } });
    await max.decide(way, STANS, [more[0]!, 'per_lena'], [more[1]!, 'per_lena']);
    assert.deepEqual(owners(max), [LENA, LENA], 'a CEO without one');
  });

  test(`${way}: an entry not taken is taken once it comes from the right device, under the number it has there`, async () => {
    const lena = pc(LENAS);
    const phone = entry(9, STAN, 'stan_phone', { kind: 'phone' });
    await lena.hear(way, MAXS, [phone]);
    assert.equal(lena.ownerOf('key_stan_phone'), undefined);
    await lena.hear(way, STANS, [phone]);
    assert.deepEqual([lena.numbers.deviceByKey('key_stan_phone')?.n, lena.ownerOf('key_stan_phone')], [9, STAN]);
    assert.deepEqual(lena.numbers.self(), { user: LENA, device: 2 });
  });
}

for (const way of WAYS) {
  test(`${way}: a device that left stands only for itself, and its key brings nobody else's device`, async () => {
    const phone = entry(9, MAX, 'max_phone', { kind: 'phone' });
    const at = pc(STANS);
    await at.hear(way, MAXS, [phone]);
    await at.hear('sync', STANS, [{ ...phone, removedAt: 500_000 }]);
    assert.equal(at.numbers.deviceByKey(phone.key)?.removedAt, 500_000, 'it left');
    const left = at.list();
    for (const user of [STAN, LENA, GONE, AGENT, 77]) await at.hear(way, MAXS, [entry(10, user, 'again', { kind: 'phone', key: phone.key })]);
    await at.hear(way, LENAS, [entry(10, STAN, 'again', { key: phone.key })]);
    assert.deepEqual(at.list(), left, 'no entry under its key for somebody else');
    await at.hear(way, MAXS, [entry(10, MAX, 'again', { kind: 'phone', key: phone.key, addedAt: 50 })]);
    assert.notEqual(at.numbers.deviceByKey(phone.key)?.removedAt, undefined, 'an earlier pairing than the one that left: the key stays out for its own person too');
    assert.equal(at.numbers.devices().some((device) => device.key === phone.key), false);
    // 5.1.8: paired again after it left, which only its own person's PC (or a CEO's) can say
    const anew = (n: number, user: number) => entry(n, user, 'anew', { kind: 'phone', key: phone.key, addedAt: 600_000 });
    const before = at.list();
    for (const user of [STAN, LENA, GONE, AGENT, 77]) await at.hear('sync', MAXS, [anew(11, user)]);
    assert.deepEqual(at.list(), before, 'not for somebody else');
    await at.hear('sync', MAXS, [anew(11, MAX)]);
    assert.deepEqual([at.numbers.deviceByKey(phone.key)?.n, at.numbers.deviceByKey(phone.key)?.removedAt, at.ownerOf(phone.key)], [11, undefined, MAX]);
  });
}

test('sync: a member\'s phone paired again at their PC takes its new number, and only theirs does', async () => {
  const phone = entry(9, MAX, 'max_phone', { kind: 'phone' });
  const again = entry(10, MAX, 'max_phone_again', { kind: 'phone', key: phone.key });
  const at = pc(STANS);
  await at.hear('sync', MAXS, [phone]);
  for (const other of [{ ...again, user: STAN }, { ...again, kind: 'pc' as const }, { ...again, n: 8, addedAt: phone.addedAt }]) await at.hear('sync', MAXS, [other]);
  assert.deepEqual([at.numbers.deviceByKey(phone.key)?.n, at.ownerOf(phone.key)], [9, MAX]);
  await at.hear('sync', MAXS, [again]);
  assert.deepEqual([at.numbers.deviceByKey(phone.key)?.n, at.ownerOf(phone.key)], [10, MAX]);
  await at.hear('sync', MAXS, [{ ...phone, removedAt: 500 }]);
  assert.equal(at.numbers.deviceByKey(phone.key)?.removedAt, undefined, 'that its earlier row left says nothing about the one in use');

  const lenas = entry(11, LENA, 'lena_phone', { kind: 'phone' });
  await at.hear('sync', LENAS, [lenas]);
  await at.hear('sync', MAXS, [entry(12, LENA, 'lena_again', { kind: 'phone', key: lenas.key }), entry(12, MAX, 'lena_again', { kind: 'phone', key: lenas.key })]);
  assert.deepEqual([at.numbers.deviceByKey(lenas.key)?.n, at.ownerOf(lenas.key)], [11, LENA], 'another person\'s phone stays');
  for (const user of [LENA, MAX]) await at.say(MAXS, PEOPLE, [...HELD, lenas, entry(12, user, 'lena_again', { kind: 'phone', key: lenas.key })]);
  assert.deepEqual([at.numbers.deviceByKey(lenas.key)?.n, at.ownerOf(lenas.key)], [11, LENA], 'also when their list names it a second time');
});

for (const way of WAYS) {
  test(`${way}: of a person without a device a member's PC brings one, in one go as one after the other`, async () => {
    const waiting = person(7, 'per_waiting'); // added by a CEO, no device yet
    const added = person(NEW, 'per_new');
    for (const [user, news] of [[waiting, []], [added, [added]]] as Array<[UserEntry, UserEntry[]]>) {
      const [one, two] = [entry(9, user.n, 'their_first'), entry(10, user.n, 'their_second')];
      const once = pc(STANS, [...PEOPLE, waiting]);
      await once.hear(way, MAXS, [one, two], news);
      const each = pc(STANS, [...PEOPLE, waiting]);
      for (const device of [one, two]) await each.hear(way, MAXS, [device], news);
      assert.deepEqual([once.ownerOf(one.key), once.ownerOf(two.key)], [user.n, undefined], user.name);
      assert.deepEqual(once.list(), each.list(), 'the same end');
      await once.hear(way, one, [two], news);
      assert.equal(once.ownerOf(two.key), user.n, 'their second one comes from their own first one');
    }
  });
}

test('lists: of several first devices of a person the one added first stands, whatever their order and under whatever number', async () => {
  const waiting = person(7, 'per_waiting');
  const at = pc(STANS, [...PEOPLE, waiting]);
  await at.say(MAXS, [...PEOPLE, waiting, person(8, 'per_waiting')], [...HELD, entry(10, 7, 'later'), entry(9, 8, 'earlier'), entry(11, MAX, 'max_second'), entry(12, MAX, 'max_third')]);
  assert.deepEqual([at.ownerOf('key_earlier'), at.ownerOf('key_later')], [7, undefined]);
  assert.deepEqual([at.ownerOf('key_max_second'), at.ownerOf('key_max_third')], [MAX, MAX], 'their own devices all come');
});

test('sync: the very same line is taken once it comes from the right device', async () => {
  const lena = pc(LENAS);
  version = 50;
  await lena.hear('sync', MAXS, [entry(9, STAN, 'stan_phone', { kind: 'phone' })]);
  assert.equal(lena.ownerOf('key_stan_phone'), undefined, 'not from another member\'s PC');
  version = 50;
  await lena.hear('sync', STANS, [entry(9, STAN, 'stan_phone', { kind: 'phone' })]);
  assert.equal(lena.ownerOf('key_stan_phone'), STAN, 'no version was noted for the one not taken');
});

test('lists: whose a device is goes by the person\'s record, not by the number that list gives them', async () => {
  const at = pc(STANS);
  const swapped = [person(STAN, 'per_max'), person(MAX, 'human'), person(8, 'human')];
  await at.say(MAXS, swapped, [...HELD, entry(9, MAX, 'extra'), entry(10, 8, 'extra_two')]);
  const owners = at.numbers.devices({ withRemoved: true }).map((device) => `${device.ref} ${at.numbers.user(device.user)?.ref}`).sort();
  assert.deepEqual(owners, ['lena_pc per_lena', 'max_pc per_max', 'stan_pc human'], 'every device stays its person\'s, and no other came');
  assert.equal(at.numbers.user(at.numbers.self()!.user)?.ref, 'human');
  assert.deepEqual([at.numbers.userOf('human')?.role, at.numbers.userOf('per_max')?.role], ['ceo', 'member'], 'and no role changed');
});

test('sync: a phone that left, then paired by another person at their PC, is theirs, and nobody brings it back as the first one\'s', async () => {
  const phone = entry(9, LENA, 'lena_phone', { kind: 'phone', addedAt: 101 }); // it leaves at 105: after its pairing, before the next one
  const now = entry(10, MAX, 'max_now', { kind: 'phone', key: phone.key });
  for (const early of [false, true]) {
    const at = pc(STANS);
    await at.hear('sync', LENAS, [phone]);
    if (early) await at.hear('sync', MAXS, [now]); // before the word that it left: no member takes a phone in use
    assert.deepEqual([at.numbers.deviceByKey(phone.key)?.n, at.ownerOf(phone.key)], [9, LENA]);
    await at.hear('sync', LENAS, [{ ...phone, removedAt: 105 }]);
    await at.hear('sync', MAXS, [now]);
    assert.deepEqual([at.numbers.deviceByKey(phone.key)?.n, at.numbers.deviceByKey(phone.key)?.removedAt, at.ownerOf(phone.key)], [10, undefined, MAX]);
    assert.equal(at.numbers.device(9)?.user, LENA, 'the earlier row stays whose it was');
    await at.hear('sync', MAXS, [entry(11, LENA, 'lena_back', { kind: 'phone', key: phone.key })]);
    assert.deepEqual([at.numbers.deviceByKey(phone.key)?.n, at.ownerOf(phone.key)], [10, MAX]);
  }
});
