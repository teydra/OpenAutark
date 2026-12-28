// A new device's entry over a real pull (devices/sync/pull.ts, serve.ts) between PCs with their own change lists and the real
// numbers island: it arrives in whatever order its lines come, from this version and from one that does not send the person
// along, and what a PC does not take from one device leaves nothing to ask that device for.
// Owns: these assertions and their small net. Never: who may bring an entry (entry-from-its-person.test.ts).

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { harness } from '../chat/harness.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { createNumbers } from '../../../src/runtime/numbers/index.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { DeviceSync, POSITION_NS, PULL_METHOD, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import { LISTS_METHOD, receiveLists } from '../../../src/runtime/devices/sync/lists.ts';
import { deviceKey, giftOf, noteGift, type Gift } from '../../../src/runtime/devices/sync/kinds/assigned.ts';
import { keepOne } from '../../../src/runtime/devices/sync/keep-one.ts';
import { numberKinds } from '../../../src/runtime/devices/sync/kinds/numbers.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import type { DeviceService } from '../../../src/runtime/contracts.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { record } from './sync-net.ts';

const [STAN, LENA, MAX, NEW] = [1, 2, 3, 6];
const person = (n: number, ref: string, extra: Partial<UserEntry> = {}): UserEntry => ({ n, kind: 'human', name: ref, role: 'member', ref, status: 'active', addedAt: n, ...extra });
const PEOPLE = [person(STAN, 'human', { role: 'ceo' }), person(LENA, 'per_lena', { role: 'ceo' }), person(MAX, 'per_max')];
const entry = (n: number, user: number, ref: string, extra: Partial<DeviceEntry> = {}): DeviceEntry => ({ n, user, kind: 'pc', name: ref, key: `key_${ref}`, commOnly: false, addedAt: 100 + n, ref, ...extra });
const STANS = entry(1, STAN, 'stan_pc');
const SECOND = entry(2, STAN, 'stan_second');
const LENAS = entry(3, LENA, 'lena_pc');
const MAXS = entry(4, MAX, 'max_pc');
const MAXS_SECOND = entry(5, MAX, 'max_second');
const HELD = [STANS, SECOND, LENAS, MAXS, MAXS_SECOND];

const settle = async (): Promise<void> => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setTimeout(resolve, 2)); };
const open: Array<() => void> = [];
after(() => { for (const close of open) close(); });
interface Pc {
  core: DeviceSync;
  numbers: ReturnType<typeof createNumbers>;
  pages: Page[];
  warned: string[];
  serve(params: unknown, from: string): Promise<Page>;
  /** Its own list of what changed names these last, in this order; `from`: who gave the device away. */
  say(...lines: Array<{ user: UserEntry } | { device: DeviceEntry; from?: string }>): Promise<void>;
  /** Whatever `from` has new, on the link that is there; `anew`: the link just came up. What is left to ask it for. */
  pull(from: DeviceEntry, anew?: boolean): Promise<Array<[string, string]>>;
  ownerOf(key: string): number | undefined;
  /** The lines of each answer to the last pull. */
  lines(): string[];
}
type Net = Map<string, Pc>;

/** One PC of the company on `net`; `old`: it answers like a version that sends a device's line without its person's. A pull goes when the test says so. */
function pc(net: Net, self: DeviceEntry, options: { old?: boolean; pageSize?: number; held?: DeviceEntry[] } = {}): Pc {
  const h = harness();
  const id = self.ref!;
  const repo = new DevicesRepo(h.db);
  repo.upsert(record(id, { self: true }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers = numbers;
  numbers.join({ users: PEOPLE, devices: options.held ?? HELD }, { user: self.user, device: self.n });
  const warned: string[] = [];
  h.services.log = { ...h.services.log, warn: (text: string, more?: unknown) => { warned.push(`${text} ${JSON.stringify(more)}`); } };
  const pages: Page[] = [];
  h.services.devices = {
    self: () => repo.self()!, list: () => repo.list(), online: (to: string) => net.has(to),
    call: async (to: string, method: string, params: unknown) => {
      const other = net.get(to);
      if (!other) throw new WorkforceError('unavailable', 'offline');
      const said = JSON.parse(JSON.stringify(params ?? null)) as unknown;
      const answer = method === PULL_METHOD ? await other.serve(said, id) : method === LISTS_METHOD ? await receiveLists(other.core, said, id) : null;
      const back = JSON.parse(JSON.stringify(answer ?? null)) as unknown;
      if (method === PULL_METHOD) pages.push(back as Page);
      return back;
    },
  } as unknown as DeviceService;
  const core = new DeviceSync(h.services, numbers, numberKinds(h.services, numbers), { pokeMs: 0, ...(options.pageSize ? { pageSize: options.pageSize } : {}) });
  const off = core.attach();
  open.push(() => { off(); core.stop(); });
  const made: Pc = {
    core, numbers, pages, warned,
    serve: async (params, from) => {
      const { feed } = core;
      const [get, put] = [feed.get.bind(feed), feed.put.bind(feed)];
      if (options.old) {
        feed.get = (kind, key) => (kind === 'users' ? undefined : get(kind, key));
        feed.put = (kind, key, version) => { if (kind !== 'users') put(kind, key, version); };
      }
      try { return await core.serve(params, from); } finally { feed.get = get; feed.put = put; }
    },
    say: async (...lines) => {
      for (const line of lines) {
        if ('device' in line && line.from) noteGift(h.db, deviceKey(line.device), { from: line.from }, h.clock.now());
        numbers.put('user' in line ? { list: 'users', entry: line.user } : { list: 'devices', entry: line.device });
        await settle();
      }
    },
    pull: async (from, anew = false) => {
      pages.length = 0;
      if (anew) { core.offline(from.ref!); core.online(from.ref!); }
      assert.equal(await core.pull(from.ref!), true, warned.join('\n'));
      await settle();
      return new KvRepo(h.db).get<{ retry: Array<[string, string]> }>(POSITION_NS, from.ref!)!.retry;
    },
    ownerOf: (key) => numbers.deviceByKey(key)?.user,
    lines: () => pages.map((page) => page.rows.map((row) => `${row.k}/${row.id}`).join(' ')),
  };
  net.set(id, made);
  return made;
}

for (const sender of [SECOND, MAXS]) {
  for (const old of [false, true]) {
    const who = `${sender === MAXS ? 'a member\'s PC' : 'a CEO\'s PC'}${old ? ' of an earlier version' : ''}`;

    test(`from ${who}: a device whose person changed after it was added arrives with small answers too`, async () => {
      const net: Net = new Map();
      const here = pc(net, STANS);
      const there = pc(net, sender, { old, pageSize: 1 });
      assert.deepEqual(await here.pull(sender, true), []);
      const added = person(NEW, 'per_new');
      await there.say({ user: added }, { device: entry(9, NEW, 'new_pc') }, { user: { ...added, name: 'New name' } });
      assert.deepEqual(there.core.feed.after(0, 500).map((line) => `${line.kind}/${line.id}`).filter((line) => line === 'users/6' || line === 'devices/9'), ['devices/9', 'users/6']);
      assert.deepEqual(await here.pull(sender), [], 'nothing is left to ask for');
      assert.deepEqual([here.ownerOf('key_new_pc'), here.numbers.user(NEW)?.name], [NEW, 'New name']);
      assert.equal(here.lines().find((line) => line.includes('devices/9'))?.replace('assigned/person:per_new ', ''), old ? 'devices/9' : 'users/6 devices/9', 'the person goes ahead of the device');
    });

    if (sender === MAXS) {
      test(`from ${who}: a device of a person who is not taken is not asked for without end`, async () => {
        const net: Net = new Map();
        const here = pc(net, STANS);
        const there = pc(net, sender, { old, pageSize: 1 });
        await here.pull(sender, true);
        await there.say({ user: person(NEW, 'per_new', { role: 'ceo' }) }, { device: entry(9, NEW, 'new_pc') });
        const left = await here.pull(sender);
        assert.deepEqual([here.numbers.user(NEW), here.ownerOf('key_new_pc')], [undefined, undefined]);
        assert.deepEqual(left, old ? [['devices', '9']] : [], 'an earlier version is asked again, after a second and then up to every half minute (pull.ts later)');
        assert.ok(here.pages.length <= 5, `one run ends: ${here.lines().join(' | ')}`);
      });
    }
  }
}

for (const sender of [SECOND, MAXS]) {
  test(`from ${sender === MAXS ? 'a member\'s PC' : 'a CEO\'s PC'}: a person it knows from the lists alone goes ahead of their device, on the link that is there`, async () => {
    const net: Net = new Map();
    const here = pc(net, STANS);
    const there = pc(net, sender);
    await here.pull(sender, true);
    there.numbers.take({ users: [...PEOPLE, person(NEW, 'per_new')], devices: [] });
    await settle();
    assert.deepEqual([there.numbers.user(NEW)?.ref, there.core.feed.get('users', String(NEW))], ['per_new', undefined], 'known there, without a line');
    await there.say({ device: entry(9, NEW, 'new_pc') });
    assert.deepEqual([await here.pull(sender), here.warned], [[], []], 'nothing is left to ask for');
    assert.deepEqual([here.numbers.user(NEW)?.ref, here.ownerOf('key_new_pc')], ['per_new', NEW]);
    assert.match(here.lines().join(' '), /users\/6 .*devices\/9/, 'the person goes ahead of the device');
    assert.deepEqual(await here.pull(sender), []);
  });
}

for (const sender of [SECOND, MAXS]) {
  for (const owns of [false, true]) {
    test(`from ${sender === MAXS ? 'a member\'s PC' : 'a CEO\'s PC'}: a device waits while its person's number is that of another one here, ${owns ? 'who has a device' : 'who has none'}, and arrives under its own`, async () => {
      const net: Net = new Map();
      const here = pc(net, STANS);
      const there = pc(net, sender);
      await here.pull(sender, true);
      await there.pull(STANS, true);
      await here.say({ user: person(NEW, 'per_other') }, ...(owns ? [{ device: entry(8, NEW, 'other_pc') }] : []));
      there.numbers.take({ users: [...PEOPLE, person(NEW, 'per_new')], devices: [] });
      await settle();
      await there.say({ device: entry(9, NEW, 'new_pc') });
      const left = await here.pull(sender);
      assert.deepEqual([here.numbers.user(NEW)?.ref, here.ownerOf('key_new_pc')], ['per_other', undefined], 'not the other person\'s');
      assert.ok(left.some(([kind, key]) => kind === 'devices' && key === '9'), 'asked for again');
      await there.pull(STANS); // the other way of the same link: from here on both number them alike
      assert.deepEqual(await here.pull(sender), [], 'nothing is left to ask for');
      const refOf = (side: Pc, key: string) => side.numbers.user(side.ownerOf(key) ?? -1)?.ref;
      for (const side of [here, there]) assert.deepEqual([refOf(side, 'key_new_pc'), refOf(side, 'key_other_pc')], ['per_new', owns ? 'per_other' : undefined]);
      assert.deepEqual(...([here, there].map((side) => ['per_other', 'per_new'].map((ref) => side.numbers.userOf(ref)?.n)) as [unknown, unknown]));
      assert.deepEqual([await here.pull(sender), await there.pull(STANS)], [[], []]);
    });
  }
}

for (const [asker, sender, between] of [[STANS, SECOND, 'two PCs of a CEO'], [STANS, MAXS, 'a CEO\'s PC and a member\'s'], [MAXS_SECOND, MAXS, 'two PCs of a member']] as const) {
  for (const line of [true, false]) {
    test(`${between}: a number given to two people is settled by asking again on the link that is there, ${line ? 'though the line that came is the newer one' : 'though one of them has no line here'}`, async () => {
      const net: Net = new Map();
      const here = pc(net, asker);
      const there = pc(net, sender);
      await here.pull(sender, true);
      await there.pull(asker, true);
      const other = person(NEW, 'per_other');
      if (line) await here.say({ user: other });
      else here.numbers.take({ users: [...PEOPLE, other], devices: [] });
      await settle();
      const added = person(NEW, 'per_new');
      await there.say({ user: added }, { user: { ...added, name: 'New name' } }, { user: { ...added, name: 'Last name' } }, { device: entry(9, NEW, 'new_pc') });
      assert.ok(there.core.feed.get('users', String(NEW))!.l > (here.core.feed.get('users', String(NEW))?.l ?? -1), 'the line that comes is the newer one');
      const refOf = (side: Pc) => side.numbers.user(side.ownerOf('key_new_pc') ?? -1)?.ref;
      await here.pull(sender);
      assert.notEqual(refOf(here), 'per_other', 'not the other person\'s');
      assert.deepEqual(await here.pull(sender), [], 'nothing is left to ask for');
      for (let round = 0; round < 2; round++) {
        assert.deepEqual([refOf(here), refOf(there)], ['per_new', 'per_new']);
        assert.deepEqual([await there.pull(asker), await here.pull(sender)], [[], []]);
      }
      const numbered = (side: Pc) => ['per_other', 'per_new'].map((ref) => side.numbers.userOf(ref)?.n);
      assert.deepEqual(numbered(here), numbered(there));
      assert.ok(numbered(here).every(Boolean), 'both people are known on both');
    });
  }
}

for (const list of ['devices', 'users'] as const) {
  test(`a number an entry of this PC left is free for the one another PC gave it to (${list})`, async () => {
    const net: Net = new Map();
    const here = pc(net, STANS);
    const second = pc(net, SECOND);
    const lena = pc(net, LENAS);
    for (const from of [SECOND, LENAS]) await here.pull(from, true);
    // This PC and Lena's give the number 9 at once. The second PC heard of both and moved this one's on, and its word comes first.
    const mine = (n: number, name = 'Mine') => (list === 'devices' ? { device: entry(n, STAN, 'mine', { name }) } : { user: person(n, 'per_mine', { name }) });
    await here.say(mine(9), mine(9, 'Renamed'), mine(9, 'Renamed again'));
    await second.say(mine(10), ...['a', 'b', 'c', 'd'].map((name) => mine(10, name)));
    await lena.say(list === 'devices' ? { device: entry(9, LENA, 'theirs', { kind: 'phone' }) } : { user: person(9, 'per_theirs') });
    assert.ok(here.core.feed.get(list, '9')!.l > lena.core.feed.get(list, '9')!.l, 'the line this PC made for its own is the newer one');
    const at = (key: string) => (list === 'devices' ? here.numbers.deviceByKey(`key_${key}`) : here.numbers.userOf(`per_${key}`))?.n;
    assert.deepEqual([await here.pull(SECOND), at('mine'), here.core.feed.get(list, '9')], [[], 10, undefined], 'no line of its own is left under 9');
    assert.deepEqual([await here.pull(LENAS), at('mine'), at('theirs')], [[], 10, 9]);
    assert.deepEqual([await here.pull(SECOND), await here.pull(LENAS), here.warned], [[], [], []], 'and it stays so');
  });
}

for (const earlier of [true, false]) {
  test(`a number left by ${earlier ? 'an earlier pairing' : 'a browser known by its row id'} takes another PC's device`, async () => {
    const net: Net = new Map();
    const here = pc(net, STANS);
    const second = pc(net, SECOND);
    const lena = pc(net, LENAS);
    for (const from of [SECOND, LENAS]) await here.pull(from, true);
    const mine = earlier ? entry(9, STAN, 'first', { kind: 'phone', removedAt: 110 }) : entry(9, STAN, 'browser', { kind: 'web', key: '' });
    await here.say({ device: mine }, { device: { ...mine, name: 'Renamed' } });
    if (earlier) await here.say({ device: entry(11, STAN, 'again', { kind: 'phone', key: mine.key }) });
    const current = here.core.feed.get('devices', '11');
    await second.say({ device: { ...mine, n: 10 } });
    await lena.say({ device: entry(9, LENA, 'theirs', { kind: 'phone' }) });
    assert.ok(here.core.feed.get('devices', '9')!.l > lena.core.feed.get('devices', '9')!.l);
    assert.deepEqual(await here.pull(SECOND), []);
    assert.deepEqual([9, 10].map((n) => here.numbers.device(n)?.ref), [undefined, mine.ref]);
    if (earlier) {
      assert.equal(here.numbers.deviceByKey(mine.key)?.n, 11);
      assert.deepEqual(here.core.feed.get('devices', '11'), current);
    }
    assert.equal(here.core.feed.get('devices', '9'), undefined, 'the former entry no longer speaks for 9');
    assert.deepEqual([await here.pull(LENAS), here.numbers.device(9)?.ref], [[], 'theirs']);
  });
}

test('reconnecting to the PC that lists a missing device restores it after an older version left a line at an empty number', async () => {
  const net: Net = new Map();
  const here = pc(net, STANS);
  const lena = pc(net, LENAS);
  await here.pull(LENAS, true);
  const browser = entry(9, STAN, 'browser', { kind: 'web', key: '' });
  await here.say({ device: browser }, { device: { ...browser, name: 'Renamed' } });
  const stale = here.core.feed.get('devices', '9')!;
  await here.say({ device: { ...browser, n: 10 } });
  here.core.feed.put('devices', '9', stale); // as left by 0.3.76
  await lena.say({ device: entry(9, LENA, 'theirs', { kind: 'phone' }) });
  await here.pull(LENAS);
  assert.equal(here.numbers.device(9), undefined, 'the old line beat the new device on the open link');
  await here.pull(LENAS, true);
  assert.deepEqual([9, 10].map((n) => here.numbers.device(n)?.ref), ['theirs', 'browser']);
});

for (const pageSize of [1, 100]) {
  test(`a new phone comes before the line that frees its number (page size ${pageSize})`, async () => {
    const net: Net = new Map();
    const here = pc(net, STANS);
    const there = pc(net, LENAS, { pageSize });
    await here.pull(LENAS, true);
    const mine = entry(9, STAN, 'mine');
    await here.say({ device: mine }, { device: { ...mine, name: 'Renamed' } }, { device: { ...mine, name: 'Renamed twice' } });
    await there.say({ device: entry(9, LENA, 'theirs', { kind: 'phone' }) }, { device: { ...mine, n: 10 } });
    assert.ok(here.core.feed.get('devices', '9')!.l > there.core.feed.get('devices', '9')!.l);
    assert.deepEqual(await here.pull(LENAS), []);
    assert.deepEqual([9, 10].map((n) => here.numbers.device(n)?.key), ['key_theirs', 'key_mine']);
    // The assignment may arrive while the phone still waits for 9. Both must be in by the end of this pull.
    assert.equal(here.ownerOf('key_theirs'), LENA);
    assert.ok(here.core.feed.get('assigned', 'device:key_theirs'));
    const warnings = [...here.warned];
    assert.ok(warnings.length <= 1);
    if (warnings.length) assert.match(warnings[0]!, /"key":"device:key_theirs".*that device or its person is not here yet/);
    assert.deepEqual([await here.pull(LENAS), here.warned], [[], warnings], 'nothing left to retry, no further warning');
  });
}

for (const sender of [MAXS, LENAS]) {
  test(`an unknown phone waits for its number, even without an assignment line (from ${sender.name})`, async () => {
    const net: Net = new Map();
    const here = pc(net, STANS);
    pc(net, sender);
    await here.pull(sender, true);
    const mine = entry(9, STAN, 'mine');
    await here.say({ device: mine });
    const peer = here.core.peer(sender.ref!)!;
    // A member's phone has the newer version, but cannot move the holder. A CEO's phone has the older one.
    const phone = entry(9, sender.user, 'phone', { kind: 'phone' });
    const wire = { k: 'devices', id: '9', s: phone, l: sender === MAXS ? 100 : 0, at: 1, by: sender.ref! };
    assert.deepEqual(await here.core.apply([wire], peer, false), [['devices', '9']]);
    assert.equal(here.core.greeted.has(sender.ref!), false);
    assert.deepEqual([here.numbers.device(9)?.key, here.ownerOf(phone.key!)], [mine.key, undefined]);
    const move = { k: 'devices', id: '10', s: { ...mine, n: 10 }, l: 101, at: 2, by: SECOND.ref! };
    assert.deepEqual(await here.core.apply([move], here.core.peer(SECOND.ref!)!, false), []);
    assert.deepEqual(await here.core.apply([wire], peer, false), []);
    assert.deepEqual([here.numbers.device(10)?.key, here.numbers.device(9)?.key], [mine.key, phone.key]);
  });
}

test('a device whose person the other PC does not know either stays there until it does', async () => {
  const net: Net = new Map();
  const here = pc(net, STANS);
  const there = pc(net, SECOND);
  await here.pull(SECOND, true);
  await there.say({ device: entry(9, NEW, 'new_pc') });
  assert.deepEqual([await here.pull(SECOND), here.ownerOf('key_new_pc'), here.warned], [[], undefined, []]);
  await there.say({ user: person(NEW, 'per_new') });
  assert.deepEqual([await here.pull(SECOND, true), here.ownerOf('key_new_pc')], [[], NEW], 'the lists of the next link bring it');
});

test('whose a device is can come before the device: it is asked for again', async () => {
  const net: Net = new Map();
  const here = pc(net, STANS);
  const there = pc(net, LENAS, { pageSize: 1 });
  await here.pull(LENAS, true);
  const phone = entry(9, MAX, 'max_phone', { kind: 'phone' });
  await there.say({ device: phone });
  await there.core.touch('assigned', 'device:key_max_phone');
  await there.say({ device: { ...phone, name: 'Last name' } });
  assert.deepEqual(await here.pull(LENAS), []);
  const at = (part: string) => here.lines().findIndex((line) => line.includes(part));
  assert.ok(at('assigned/device:key_max_phone') >= 0 && at('assigned/device:key_max_phone') < at('devices/9'), here.lines().join(' | '));
  assert.equal(here.ownerOf('key_max_phone'), MAX);
});

test('a device another CEO\'s PC calls this CEO\'s stays whose it is, and nothing is left to ask that PC for; the CEO\'s own PC brings it', async () => {
  const net: Net = new Map();
  const first = pc(net, STANS);
  const second = pc(net, SECOND);
  const lena = pc(net, LENAS);
  for (const [at, from] of [[first, SECOND], [first, LENAS], [second, STANS]] as const) await at.pull(from, true);
  await lena.say({ device: { ...MAXS, user: STAN } });
  for (const anew of [false, false, true, true]) {
    assert.deepEqual([await first.pull(LENAS, anew), first.ownerOf('key_max_pc'), first.warned], [[], MAX, []]);
  }
  net.delete('lena_pc');
  await second.say({ device: { ...MAXS_SECOND, user: STAN } });
  assert.deepEqual([await first.pull(SECOND), first.ownerOf('key_max_second')], [[], STAN]);
});

test('two PCs given to another CEO apart: the one given last stays its giver\'s, whichever line comes first', async () => {
  const net: Net = new Map();
  const held = HELD.filter((device) => device !== LENAS); // she has none yet: her first one another CEO gives her
  pc(net, SECOND, { held });
  // The founder's PC went to Lena by a gift made on the second one, which then says the same of itself: made before that gift, and after it.
  for (const [later, expected] of [[false, [STAN, LENA]], [true, [LENA, STAN]]] as const) {
    const at = pc(net, STANS, { held });
    await at.pull(SECOND, true);
    const gift = (device: DeviceEntry, time: number) => ({ k: 'assigned', id: `device:${device.key}`, l: 50, at: time, by: device.ref!, s: { user: 'per_lena', from: 'human', keep: [`device:key_${device === STANS ? SECOND.ref : STANS.ref}`] } });
    await at.core.apply([gift(STANS, 5000)], at.core.peer(SECOND.ref!)!, false);
    assert.equal(at.ownerOf(STANS.key!), LENA);
    await at.core.apply([gift(SECOND, later ? 6000 : 4000)], at.core.peer(SECOND.ref!)!, false);
    assert.deepEqual([at.ownerOf(STANS.key!), at.ownerOf(SECOND.key!)], expected);
  }
});

/** `at` hears from the PC `from` that the device is the person's now. */
const hears = (at: Pc, from: DeviceEntry, device: DeviceEntry, ref: string) =>
  at.core.apply([{ k: 'assigned', id: `device:${device.key}`, l: 50, at: 5000, by: device.ref!, s: { user: ref } }], at.core.peer(from.ref!)!, false);

test('a CEO\'s device goes to someone else by the word of that CEO\'s own devices only, on that device and on every other PC', async () => {
  for (const self of [STANS, SECOND, MAXS]) {
    for (const [device, ref] of [[STANS, 'per_lena'], [SECOND, 'per_lena'], [STANS, 'per_max']] as const) {
      const net: Net = new Map();
      const at = pc(net, self);
      await hears(at, LENAS, device, ref);
      assert.equal(at.ownerOf(device.key!), STAN, `${self.ref} hears from Lena's PC that ${device.ref} is ${ref}'s`);
      assert.equal(at.numbers.self()!.user, self.user);
    }
    const at = pc(new Map(), self);
    await hears(at, self === SECOND ? STANS : SECOND, STANS, 'per_max');
    assert.equal(at.ownerOf(STANS.key!), MAX, 'one of that CEO\'s own says it');
  }
});

const role = (ref: string, said: 'ceo' | 'member', l = 50) => ({ k: 'assigned', id: `person:${ref}`, l, at: 5000, by: LENAS.ref!, s: { role: said } });
const whose = (device: DeviceEntry, ref: string, gift: Gift = {}, l = 50) => ({ k: 'assigned', id: deviceKey(device), l, at: 5000, by: device.ref!, s: { user: ref, ...gift } });

test('the device of a CEO stays theirs beside a line about their role that does not hold here; one that holds lets it go in the same answer', async () => {
  for (const self of [STANS, SECOND, MAXS]) for (const turned of [false, true]) {
    const at = pc(new Map(), self);
    const lines = [role('human', 'member'), whose(SECOND, 'per_lena'), whose(STANS, 'per_max')];
    await at.core.apply(turned ? lines.reverse() : lines, at.core.peer(LENAS.ref!)!, false);
    assert.deepEqual([at.ownerOf(STANS.key!), at.ownerOf(SECOND.key!), at.numbers.user(STAN)!.role, at.numbers.self()!.user], [STAN, STAN, 'ceo', self.user], `${self.ref}, ${turned}`);
  }
  for (const [l, expected] of [[40, ['ceo', MAX]], [60, ['member', LENA]]] as const) for (const turned of [false, true]) {
    const at = pc(new Map(), STANS);
    await at.core.apply([role('per_max', 'ceo')], at.core.peer(LENAS.ref!)!, false);
    const lines = [role('per_max', 'member', l), whose(MAXS, 'per_lena')];
    await at.core.apply(turned ? lines.reverse() : lines, at.core.peer(LENAS.ref!)!, false);
    assert.deepEqual([at.numbers.user(MAX)!.role, at.ownerOf(MAXS.key!)], expected, `an ${l === 40 ? 'older' : 'newer'} line, ${turned}`);
  }
});

test('who is a CEO by the last of several lines in one answer keeps their device, who is a member by it lets it go', async () => {
  const orders = [[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]];
  for (const self of [STANS, SECOND]) for (const way of ['answer', 'lists']) for (const order of orders) {
    for (const [lines, expected] of [
      [[role('per_max', 'member', 60), role('per_max', 'ceo', 70), whose(MAXS, 'per_lena', {}, 80)], ['ceo', MAX]],
      [[role('per_max', 'ceo', 60), role('per_max', 'member', 70), whose(MAXS, 'per_lena', {}, 80)], ['member', LENA]],
    ] as const) {
      const at = pc(new Map(), self);
      const lena = at.core.peer(LENAS.ref!)!;
      await at.core.apply([role('per_max', 'ceo')], lena, false);
      const assigned = order.map((i) => lines[i]!);
      if (way === 'lists') await receiveLists(at.core, { users: at.numbers.users(), devices: at.numbers.devices(), assigned }, LENAS.ref!);
      else await at.core.apply(assigned, lena, false);
      assert.deepEqual([at.numbers.user(MAX)!.role, at.ownerOf(MAXS.key!)], expected, `${self.ref}, ${way}, ${order.join()}`);
    }
  }
  const at = pc(new Map(), STANS);
  const lena = at.core.peer(LENAS.ref!)!;
  await at.core.apply([role('per_max', 'ceo')], lena, false);
  await at.core.apply([role('per_max', 'member', 60), role('per_max', 'ceo', 70), role('per_max', 'member', 80), whose(MAXS, 'per_lena', {}, 90)], lena, false);
  assert.deepEqual([at.numbers.user(MAX)!.role, at.ownerOf(MAXS.key!)], ['member', LENA], 'a member by the third line');
});

test('of a newer word about a CEO\'s device that is not taken only its count stays: what is decided next is newer than it', async () => {
  const next = async (from: DeviceEntry, ...counts: number[]) => {
    const at = pc(new Map(), STANS);
    await at.core.apply([whose(SECOND, 'human')], at.core.peer(SECOND.ref!)!, false);
    at.numbers.put({ list: 'users', entry: person(NEW, 'per_new') });
    for (const l of counts) await at.core.apply([whose(SECOND, 'per_new', { from: 'per_new' }, l)], at.core.peer(from.ref!)!, false);
    assert.equal(at.ownerOf(SECOND.key!), STAN);
    assert.doesNotMatch(JSON.stringify(at.core.s.db.all("SELECT * FROM kv WHERE ns = 'assigned'")), /per_new/, 'nothing it says is kept');
    await at.say({ device: { ...SECOND, user: MAX } });
    return at.core.feed.get('assigned', deviceKey(SECOND))!.l;
  };
  assert.equal(await next(LENAS), 51);
  assert.equal(await next(LENAS, 60), 61);
  assert.equal(await next(LENAS, 70, 60), 71, 'the newest of them');
  assert.equal(await next(LENAS, 40), 51, 'an older one says nothing new');
  assert.equal(await next(LENAS, Number.MAX_SAFE_INTEGER, 1e300), 51, 'a count nobody reaches is none');
  assert.equal(await next(MAXS, 60), 51, 'a member decides nothing');
});

test('how the device of a CEO came to them stays as their own devices say, so it goes back to nobody by the word of another CEO', async () => {
  const keep = ['device:key_gone'];
  for (const self of [STANS, SECOND, MAXS]) {
    const at = pc(new Map(), self);
    const { db } = at.core.s;
    const stands = () => { const line = at.core.feed.get('assigned', deviceKey(SECOND)); return [giftOf(db, deviceKey(SECOND)), line?.l, line?.at, at.ownerOf(SECOND.key!)]; };
    at.numbers.put({ list: 'users', entry: person(NEW, 'per_new') });
    await at.core.apply([whose(SECOND, 'human', { from: 'per_gone', keep })], at.core.peer((self === SECOND ? STANS : SECOND).ref!)!, false);
    const before = stands();
    assert.deepEqual(before, [{ from: 'per_gone', keep }, 50, 5000, STAN], 'one of their own says it');
    for (const said of [whose(SECOND, 'human', { from: 'per_new', keep }, 60), whose(SECOND, 'human', {}, 60), whose(SECOND, 'human', { from: 'per_gone', keep }, 60), { ...whose(SECOND, 'human', {}, 60), s: null }, whose(SECOND, 'per_nobody', { from: 'per_new', keep }, 60)]) {
      await at.core.apply([said], at.core.peer(LENAS.ref!)!, false);
      keepOne(at.core);
      assert.deepEqual(stands(), before, `${self.ref} hears ${JSON.stringify(said.s)}`);
    }
  }
});

test('a member whose last two PCs two CEOs took apart has the one taken last again, on the PCs of both', async () => {
  for (const later of [false, true]) {
    const net: Net = new Map();
    const [stan, lena] = [pc(net, STANS), pc(net, LENAS)];
    const [toLena, toStan] = [{ ...whose(MAXS, 'per_lena', { from: 'per_max', keep: [deviceKey(MAXS_SECOND)] }), at: 5000 }, { ...whose(MAXS_SECOND, 'human', { from: 'per_max', keep: [deviceKey(MAXS)] }), at: later ? 6000 : 4000 }];
    await stan.core.apply([toStan], stan.core.peer(SECOND.ref!)!, false);
    noteGift(lena.core.s.db, toLena.id, { from: 'per_max', keep: toLena.s.keep! }, 5000);
    lena.numbers.put({ list: 'devices', entry: { ...MAXS, user: LENA } });
    await settle();
    lena.core.feed.put('assigned', toLena.id, { ...lena.core.feed.get('assigned', toLena.id)!, l: 50, at: 5000 });
    for (let i = 0; i < 2; i++) {
      await stan.core.apply([toLena], stan.core.peer(LENAS.ref!)!, false);
      await lena.core.apply([toStan], lena.core.peer(STANS.ref!)!, false);
      for (const at of [stan, lena]) keepOne(at.core);
    }
    for (const at of [stan, lena]) assert.deepEqual([at.ownerOf(MAXS.key!), at.ownerOf(MAXS_SECOND.key!)], later ? [LENA, MAX] : [MAX, STAN], `${later}`);
  }
});

test('what another CEO noted with the removal of a PC is taken: the one its owner gave away apart from it comes back', async () => {
  const net: Net = new Map();
  const two = entry(8, LENA, 'lena_second');
  const [lena, at] = [LENAS, two].map((self) => pc(net, self, { held: [...HELD, two] })) as [Pc, Pc];
  await at.pull(LENAS, true);
  await at.core.apply([whose(SECOND, 'per_max', { from: 'human', keep: [deviceKey(STANS)] })], at.core.peer(SECOND.ref!)!, false);
  assert.equal(at.ownerOf(SECOND.key!), MAX, 'given away while the first one was there');
  noteGift(lena.core.s.db, deviceKey(STANS), { keep: [deviceKey(SECOND)] }, 6000);
  await lena.say({ device: { ...STANS, removedAt: 6000 } });
  await at.pull(LENAS);
  assert.deepEqual([giftOf(at.core.s.db, deviceKey(STANS)), at.ownerOf(SECOND.key!)], [{ keep: [deviceKey(SECOND)] }, STAN]);
});

test('another CEO\'s PC that lists this one as its own changes nothing here when both exchange their lists', async () => {
  const net: Net = new Map();
  const first = pc(net, STANS);
  const lena = pc(net, LENAS);
  await lena.say({ device: { ...STANS, user: LENA } });
  assert.equal(lena.ownerOf(STANS.key!), LENA);
  first.core.online(LENAS.ref!);
  await settle();
  await receiveLists(first.core, JSON.parse(JSON.stringify({ users: lena.numbers.users(), devices: lena.numbers.devices(), assigned: [{ k: 'assigned', id: `device:${STANS.key}`, l: 50, at: 5000, by: LENAS.ref, s: { user: 'per_lena' } }] })), LENAS.ref!);
  assert.deepEqual([first.ownerOf(STANS.key!), first.numbers.self()!.user], [STAN, STAN]);
});

test('a member\'s device goes by the word of any CEO\'s PC, and any CEO\'s PC removes another CEO\'s device', async () => {
  const net: Net = new Map();
  const first = pc(net, STANS);
  const lena = pc(net, LENAS);
  await first.pull(LENAS, true);
  await lena.say({ device: { ...MAXS_SECOND, user: LENA } }, { device: { ...SECOND, removedAt: 9000 } });
  await first.pull(LENAS);
  assert.equal(first.ownerOf(MAXS_SECOND.key!), LENA);
  assert.equal(first.numbers.deviceByKey(SECOND.key!)?.removedAt, 9000);
});

test('a member who becomes a CEO with the devices given to them has them on every PC, and it goes back whole, with small and large answers and their own PC away', async () => {
  for (const [first, pageSize] of [['role', 1], ['devices', 1], ['role', 200], ['devices', 200]] as const) {
    const net: Net = new Map();
    const stan = pc(net, STANS, { pageSize });
    const lena = pc(net, LENAS);
    await lena.pull(STANS, true);
    const phone = entry(9, STAN, 'stan_phone', { kind: 'phone' });
    const role = { user: { ...PEOPLE[2]!, role: 'ceo' as const } };
    const gifts = [{ device: { ...SECOND, user: MAX } }, { device: { ...phone, user: MAX } }];
    await stan.say({ device: phone });
    await stan.say(...(first === 'role' ? [role, ...gifts] : [...gifts, role]));
    if (first === 'devices') await stan.core.touch('assigned', `device:${SECOND.key}`);
    await lena.pull(STANS);
    assert.deepEqual([lena.numbers.user(MAX)?.role, lena.ownerOf(SECOND.key!), lena.ownerOf(phone.key!)], ['ceo', MAX, MAX], `${first} first, ${pageSize} a page: ${lena.lines().join(' | ')}`);
    const [member, back] = [{ user: PEOPLE[2]! }, [{ device: SECOND, from: 'per_max' }, { device: phone, from: 'per_max' }]];
    await stan.say(...(first === 'role' ? [member, ...back] : [...back, member]));
    await lena.pull(STANS);
    assert.deepEqual([lena.numbers.user(MAX)?.role, lena.ownerOf(SECOND.key!), lena.ownerOf(phone.key!)], ['member', STAN, STAN], `taken back, ${first} first, ${pageSize} a page: ${lena.lines().join(' | ')}`);
  }
});

test('a CEO\'s phone passed on by another CEO\'s PC: nothing is left to ask that PC for, and the CEO\'s own PC brings it', async () => {
  const net: Net = new Map();
  const first = pc(net, STANS);
  const second = pc(net, SECOND);
  const lena = pc(net, LENAS);
  for (const [at, from] of [[first, SECOND], [first, LENAS], [lena, SECOND], [lena, STANS], [second, STANS], [second, LENAS]] as const) await at.pull(from, true);
  net.delete('stan_pc');
  await second.say({ device: entry(9, STAN, 'stan_phone', { kind: 'phone' }) });
  assert.deepEqual([await lena.pull(SECOND), lena.ownerOf('key_stan_phone')], [[], STAN], 'the second CEO\'s PC has it');
  net.delete('stan_second');
  net.set('stan_pc', first);
  for (const anew of [false, true]) {
    assert.deepEqual([await first.pull(LENAS, anew), first.ownerOf('key_stan_phone'), first.warned], [[], undefined, []]);
    if (!anew) assert.match(first.lines().join(' '), /devices\/9.*assigned\/device:key_stan_phone/, 'both lines came');
  }
  net.set('stan_second', second);
  assert.deepEqual([await first.pull(SECOND, true), first.ownerOf('key_stan_phone')], [[], STAN]);
  assert.deepEqual([await first.pull(LENAS, true), first.warned], [[], []]);
});
