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
  /** Its own list of what changed names these last, in this order. */
  say(...lines: Array<{ user: UserEntry } | { device: DeviceEntry }>): Promise<void>;
  /** Whatever `from` has new, on the link that is there; `anew`: the link just came up. What is left to ask it for. */
  pull(from: DeviceEntry, anew?: boolean): Promise<Array<[string, string]>>;
  ownerOf(key: string): number | undefined;
  /** The lines of each answer to the last pull. */
  lines(): string[];
}
type Net = Map<string, Pc>;

/** One PC of the company on `net`; `old`: it answers like a version that sends a device's line without its person's. A pull goes when the test says so. */
function pc(net: Net, self: DeviceEntry, options: { old?: boolean; pageSize?: number } = {}): Pc {
  const h = harness();
  const id = self.ref!;
  const repo = new DevicesRepo(h.db);
  repo.upsert(record(id, { self: true }));
  const numbers = createNumbers({ db: h.db, clock: h.clock, bus: h.bus, stampIds: true });
  h.services.numbers = numbers;
  numbers.join({ users: PEOPLE, devices: HELD }, { user: self.user, device: self.n });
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
  const lena = pc(net, LENAS);
  pc(net, SECOND);
  await lena.pull(SECOND, true);
  // The founder's PC went to Lena by a gift, the second one says the same of itself: made before that gift, and after it.
  for (const [later, expected] of [[false, [STAN, LENA]], [true, [LENA, STAN]]] as const) {
    const at = pc(net, STANS);
    for (const from of [SECOND, LENAS]) await at.pull(from, true);
    const gift = (device: DeviceEntry, time: number) => ({ k: 'assigned', id: `device:${device.key}`, l: 50, at: time, by: device.ref!, s: { user: 'per_lena', from: 'human', keep: [`device:key_${device === STANS ? SECOND.ref : STANS.ref}`] } });
    await at.core.apply([gift(STANS, 5000)], at.core.peer(LENAS.ref!)!, false);
    assert.equal(at.ownerOf(STANS.key!), LENA);
    await at.core.apply([gift(SECOND, later ? 6000 : 4000)], at.core.peer(SECOND.ref!)!, false);
    assert.deepEqual([at.ownerOf(STANS.key!), at.ownerOf(SECOND.key!)], expected);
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
