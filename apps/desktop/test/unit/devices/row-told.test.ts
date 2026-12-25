// 5.1.50: what one PC knows of a device's row, the company's other devices hear. A new name given in Settings › Devices
// (mesh.ts rename) travels like every change of the row, and a PC whose own row comes back without its security mode – from
// a device that never heard of it – says it again (kinds/numbers.ts). What an earlier app kept to itself is said once (rows-said.ts).
// The mesh, the numbers islands and the sync are real.
// Owns: these assertions and their small company. Never: a real network.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { DeviceIdentity } from '../../../src/runtime/devices/identity.ts';
import { DeviceMesh } from '../../../src/runtime/devices/mesh.ts';
import { PULL_METHOD, type Page } from '../../../src/runtime/devices/sync/pull.ts';
import { sayRowsOnce } from '../../../src/runtime/devices/sync/rows-said.ts';
import type { DeviceEntry, UserEntry } from '../../../src/runtime/numbers/types.ts';
import { securityDefaults, type PcSecurity } from '../../../src/shared/model/security-settings.ts';
import { ManualClock, fakeHost, memoryDb, silentLog } from './fakes.ts';
import { World, device, quiet, type Device } from './switch-rig.ts';

const [STAN, MAX] = [1, 3];
const person = (n: number, ref: string, role: UserEntry['role']): UserEntry => ({ n, kind: 'human', name: ref, role, ref, status: 'active', addedAt: n });
const PEOPLE = [person(STAN, 'human', 'ceo'), person(MAX, 'per_max', 'member')];
const [FIRST, SECOND, MAXS, PHONE] = [1, 2, 3, 4];
const { pcUse: _pcUse, ...section } = securityDefaults('secure');
/** What a CEO's PC says of its security, and what a member's PC says of its own. */
const SAID: Record<number, PcSecurity> = { [SECOND]: { mode: 'trust' }, [MAXS]: { ...section, mode: 'secure' } };

type Pc = Device & { mesh: DeviceMesh; n: number };
const open: Array<() => void> = [];
after(() => { for (const close of open) close(); });

/** Stan's two PCs (`alone`: only the first), Max's PC and Stan's phone, which only the lists know. The PCs are not linked yet. */
async function company(alone = false): Promise<{ world: World; first: Pc; second: Pc; max: Pc }> {
  const world = new World();
  const pcs: Pc[] = [];
  for (const [n, name] of [[FIRST, 'First'], [SECOND, 'Second'], [MAXS, 'Max'] ] as const) {
    if (alone && n === SECOND) continue;
    const db = memoryDb();
    const clock = new ManualClock();
    const identity = await DeviceIdentity.load({ db, host: fakeHost(), clock, name });
    const pc = device(world, '', { db, at: 1_000_000 + n });
    const mesh = new DeviceMesh({ db, identity, clock, log: silentLog, bus: pc.h.bus, dial: async () => { throw new Error('no network'); } });
    open.push(pc.stop);
    pcs.push(Object.assign(pc, { mesh, n }));
  }
  const devices: DeviceEntry[] = pcs.map(({ id, n, repo }) => ({ n, user: n === MAXS ? MAX : STAN, kind: 'pc', name: repo.self()!.name, key: repo.self()!.publicKey!, commOnly: false, addedAt: 100 + n, ref: id }));
  devices.push({ n: PHONE, user: STAN, kind: 'phone', name: 'SM-S918B', key: 'key_phone', commOnly: false, addedAt: 104, ref: 'phone' });
  for (const pc of pcs) pc.numbers.join({ users: PEOPLE, devices }, { user: pc.n === MAXS ? MAX : STAN, device: pc.n });
  const at = (n: number) => pcs.find((pc) => pc.n === n)!;
  return { world, first: at(FIRST), second: at(SECOND), max: at(MAXS) };
}

/** Every one of `pcs` has a link to every other one, and takes what is new there. */
async function link(world: World, ...pcs: Pc[]): Promise<void> {
  for (const a of pcs) for (const b of pcs) if (a !== b) { a.core.offline(b.id); a.core.online(b.id); }
  await quiet(world);
}

const names = (n: number, ...pcs: Pc[]) => pcs.map((pc) => pc.numbers.device(n)!.name);
const line = (pc: Pc, n: number) => { const { l, at, by, h } = pc.core.feed.get('devices', String(n))!; return { l, at, by, h }; };

/** Nothing more travels: all hold one version of row `n`, and another look at each other brings no device row. */
async function atRest(world: World, n: number, ...pcs: Pc[]): Promise<void> {
  const before = pcs.map((pc) => line(pc, n));
  for (const held of before) assert.deepEqual(held, before[0], 'one version of the row everywhere');
  await link(world, ...pcs);
  assert.deepEqual(pcs.map((pc) => line(pc, n)), before, 'and it stays that one');
}

test('a PC\'s new name reaches the company\'s other PCs, and stays when its row changes there', async () => {
  const { world, first, second, max } = await company();
  await link(world, first, second, max);
  first.mesh.rename(first.id, 'Studio');
  await quiet(world);
  assert.deepEqual(names(FIRST, first, second, max), ['Studio', 'Studio', 'Studio']);
  assert.equal(second.repo.get(first.id)?.name, 'Studio', 'where Settings › Devices reads it');

  first.mesh.rename(max.id, 'Reception');
  await quiet(world);
  second.numbers.setCommOnly(MAXS, true);
  await quiet(world);
  assert.deepEqual(names(MAXS, first, second, max), ['Reception', 'Reception', 'Reception'], 'a later change on another PC does not bring the old name back');
  await atRest(world, MAXS, first, second, max);
});

test('a phone\'s new name reaches the other PCs too', async () => {
  const { world, first, second, max } = await company();
  await link(world, first, second, max);
  first.mesh.rename('phone', 'Stan\'s phone');
  await quiet(world);
  assert.deepEqual(names(PHONE, first, second, max), ['Stan\'s phone', 'Stan\'s phone', 'Stan\'s phone']);
});

test('a member\'s PC tells its own new name; a name it gives another device stays there, and that device\'s next name still arrives', async () => {
  const { world, first, second, max } = await company();
  await link(world, first, second, max);
  max.mesh.rename(max.id, 'Max\'s laptop');
  await quiet(world);
  assert.deepEqual(names(MAXS, first, second, max), ['Max\'s laptop', 'Max\'s laptop', 'Max\'s laptop']);

  for (const name of ['One', 'Two', 'Three']) { max.mesh.rename(first.id, name); await quiet(world); }
  assert.deepEqual(names(FIRST, first, second, max), ['First', 'First', 'Three'], 'only a CEO names the devices of others');
  first.mesh.rename(first.id, 'Studio');
  await quiet(world);
  assert.deepEqual(names(FIRST, first, second, max), ['Studio', 'Studio', 'Studio']);
  await atRest(world, FIRST, first, second, max);
});

for (const [n, whose] of [[SECOND, 'a CEO\'s PC'], [MAXS, 'a member\'s PC']] as const) {
  test(`${whose} whose row comes back without its security mode says it again`, async () => {
    const { world, first, second, max } = await company();
    const pc = n === SECOND ? second : max;
    pc.numbers.setSecurity(n, SAID[n]!);
    // the first PC never heard of the mode, and its version of the row is the newer one
    for (const name of ['Desk', 'Desk 2', 'Desk 3']) first.numbers.put({ list: 'devices', entry: { ...first.numbers.device(n)!, name } });
    await link(world, first, pc);
    assert.deepEqual([first, pc].map((at) => at.numbers.device(n)!.security), [SAID[n], SAID[n]], 'both know the mode');
    assert.deepEqual(names(n, first, pc), ['Desk 3', 'Desk 3'], 'and the newer name counts');
    await atRest(world, n, first, pc);
  });

  test(`${whose} whose row an older app sends without the mode each time does not answer it without end`, async () => {
    const { world, first, second, max } = await company();
    const pc = n === SECOND ? second : max;
    const without = (page: Page): Page => ({ ...page, rows: page.rows.map((row) => {
      if (row.k !== 'devices' || !row.s) return row;
      const { security: _security, securityAt: _at, ...s } = row.s;
      return { ...row, s };
    }) });
    const serve = first.handlers.get(PULL_METHOD)!;
    first.handlers.set(PULL_METHOD, async (params, from) => without(await serve(params, from) as Page));
    const call = first.h.services.devices.call.bind(first.h.services.devices);
    first.h.services.devices.call = async (to, method, params, ...more) => { const answer = await call(to, method, params, ...more); return method === PULL_METHOD ? without(answer as Page) : answer; };
    pc.numbers.setSecurity(n, SAID[n]!);
    await link(world, first, pc);
    for (const name of ['Desk', 'Desk 2']) {
      first.numbers.put({ list: 'devices', entry: { ...first.numbers.device(n)!, name } });
      await quiet(world);
      assert.deepEqual(names(n, first, pc), [name, name]);
      const versions = [line(first, n).l, line(pc, n).l];
      assert.equal(versions[0], versions[1], 'both hold one version');
      await link(world, first, pc);
      assert.deepEqual([line(first, n).l, line(pc, n).l], versions, 'and it stays that one');
    }
    assert.deepEqual([first.numbers.device(n)!.security, pc.numbers.device(n)!.security], [undefined, SAID[n]], 'the PC keeps its own word');
  });
}

test('names an earlier app kept to itself are told once, after the first look at a CEO\'s PC', async () => {
  const { world, first, second, max } = await company();
  await link(world, first, second, max);
  first.repo.patch('phone', { name: 'Stan\'s phone' }); // as the earlier app did it: written here, told to nobody
  first.repo.patch(second.id, { name: 'Older' });
  max.repo.patch(max.id, { name: 'Max\'s laptop' });
  max.repo.patch(second.id, { name: 'Not Max\'s to say' });
  second.numbers.put({ list: 'devices', entry: { ...second.numbers.device(SECOND)!, name: 'Newer' } }); // told meanwhile: this one counts
  await link(world, first, second, max);
  assert.deepEqual([names(PHONE, second)[0], names(MAXS, first)[0]], ['SM-S918B', 'Max'], 'a look alone tells nothing of them');

  for (const pc of [first, second, max]) sayRowsOnce(pc.core);
  await link(world, first, second, max);
  assert.deepEqual(names(PHONE, first, second, max), ['Stan\'s phone', 'Stan\'s phone', 'Stan\'s phone']);
  assert.deepEqual(names(MAXS, first, second, max), ['Max\'s laptop', 'Max\'s laptop', 'Max\'s laptop']);
  assert.deepEqual(names(SECOND, first, second, max), ['Newer', 'Newer', 'Newer']);
  for (const n of [SECOND, MAXS, PHONE]) await atRest(world, n, first, second, max);

  first.repo.patch('phone', { name: 'Once more' });
  sayRowsOnce(first.core);
  await link(world, first, second, max);
  assert.equal(names(PHONE, second)[0], 'Stan\'s phone', 'one time only');
});

test('the only CEO\'s PC tells the names it kept to itself at its start, before a member\'s PC says its own row again', async () => {
  const { world, first, max } = await company(true);
  await link(world, first, max);
  first.numbers.put({ list: 'devices', entry: { ...first.numbers.device(MAXS)!, name: 'Desk' } }); // so the row Max's PC holds is the first PC's version
  await quiet(world);
  first.repo.patch('phone', { name: 'Stan\'s phone' });
  first.repo.patch(max.id, { name: 'Reception' });
  max.h.db.run('UPDATE devices SET security = ? WHERE n = ?', [JSON.stringify(SAID[MAXS]), MAXS]);
  await max.core.touch('devices', String(MAXS), false, true);

  for (const pc of [first, max]) sayRowsOnce(pc.core);
  await link(world, first, max);
  assert.deepEqual(names(PHONE, first, max), ['Stan\'s phone', 'Stan\'s phone']);
  assert.deepEqual(names(MAXS, first, max), ['Reception', 'Reception']);
  assert.deepEqual([first, max].map((pc) => pc.numbers.device(MAXS)!.security), [SAID[MAXS], SAID[MAXS]]);
  for (const n of [MAXS, PHONE]) await atRest(world, n, first, max);
});

test('a mode an earlier app left untold is told once, by the PC it belongs to', async () => {
  const { world, first, second, max } = await company();
  await link(world, first, second, max);
  for (const pc of [second, max]) {
    first.numbers.put({ list: 'devices', entry: { ...first.numbers.device(pc.n)!, name: `Desk ${pc.n}` } });
    await quiet(world);
    pc.h.db.run('UPDATE devices SET security = ? WHERE n = ?', [JSON.stringify(SAID[pc.n]), pc.n]);
    await pc.core.touch('devices', String(pc.n), false, true); // its line, the first PC's version, holds what stands here
  }
  await link(world, first, second, max);
  assert.deepEqual([SECOND, MAXS].map((n) => first.numbers.device(n)!.security), [undefined, undefined], 'a look alone tells nothing of it');

  for (const pc of [first, second, max]) sayRowsOnce(pc.core);
  await link(world, first, second, max);
  for (const n of [SECOND, MAXS]) {
    assert.deepEqual([first, second, max].map((pc) => pc.numbers.device(n)!.security), [SAID[n], SAID[n], SAID[n]]);
    await atRest(world, n, first, second, max);
  }
});
