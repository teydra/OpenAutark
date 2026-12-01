// Gone briefly and back is not a new PC (devices/sync/back-soon.ts and its use in service.ts, Einfach-Runde 2, point 7;
// live 30.11.: company-4's linked PC flapped every 101 s – 11 s gone, 90 s back – and each time every folder was
// rescanned). With the version-vector sync (identity-sync P6) a link-up sends only what the other's vector lacks; what stays
// heavy is the data files' look before the units' link-up (engine.online `look`) and the home projects' lists after it
// (afterLinkUp: share.catchUp `again`). A link that comes up within BACK_SOON_MS of a link-up of this process that went to
// its end skips both; a run that did not end, a longer break or a goodbye of that PC (quit, update) brings both again.
// Owns: these assertions only.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Logger } from '../../../src/runtime/contracts.ts';
import { DevicesRepo, publicDevice } from '../../../src/runtime/devices/repo.ts';
import { BACK_SOON_MS, backSoon } from '../../../src/runtime/devices/sync/back-soon.ts';
import { afterLinkUp } from '../../../src/runtime/devices/sync/service.ts';
import type { Kind } from '../../../src/runtime/devices/sync/kinds/kind.ts';
import { ManualClock, memoryDb, recordingBus } from './fakes.ts';
import { link, makePc, Net, record, settle } from './sync-net.ts';

const START = 1_000_000;
const silent: Logger = { debug() {}, info() {}, warn() {}, error() {} };
const turns = async () => { for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** The service's wiring of one PC's link-ups: back.soon at 'online', the after-parts told it, back.done at their end. */
function fixture() {
  const clock = new ManualClock(START);
  const repo = new DevicesRepo(memoryDb());
  repo.upsert(record('dev_b', { caps: { version: '0.3.23' } }));
  const { bus } = recordingBus();
  const back = backSoon({ bus, clock });
  const told: Array<boolean | undefined> = [];
  let up = true;
  let now: { soon: boolean; at: number } | undefined;
  const after = afterLinkUp({ log: silent }, {
    share: { catchUp: async (_peer, again) => { told.push(again); if (!up) throw new Error('link gone'); } },
    wakes: { resume: () => undefined },
  }, () => up, () => now?.soon ?? false, (peer) => { if (now) back.done(peer, now.at); });
  /** One link-up of dev_b that reaches its after-parts; what it was: back soon (no looks) or not. */
  const linkUp = async () => {
    const soon = back.soon('dev_b');
    now = { soon, at: clock.now() };
    after('dev_b');
    await turns();
    return { soon, told: told.at(-1) };
  };
  return { clock, repo, bus, back, linkUp, cut: (gone: boolean) => { up = !gone; } };
}

test('point 7: the first link-up of this process looks at everything; back 11 s later it skips both looks', async () => {
  const f = fixture();
  assert.deepEqual(await f.linkUp(), { soon: false, told: false }, 'nothing known yet: the files are looked at, the home projects sent');
  f.clock.advance(90_000 + 11_000); // the 101-s cycle of company-4: 90 s up, 11 s gone
  assert.deepEqual(await f.linkUp(), { soon: true, told: true }, 'no rescan, the browser sign-ins only');
  f.clock.advance(60_000);
  assert.deepEqual(await f.linkUp(), { soon: true, told: true }, 'and again: its link-up of a minute ago went to its end too');
});

test('point 7: a break longer than BACK_SOON_MS, or no link-up of this process yet, brings both looks', async () => {
  const f = fixture();
  await f.linkUp();
  f.clock.advance(BACK_SOON_MS);
  assert.equal((await f.linkUp()).soon, false, 'gone for minutes: a new link');
  assert.equal(fixture().back.soon('dev_b'), false, 'a fresh process knows nothing of what it missed while it was off');
});

test('point 7: when the last link-up did not go to its end, the next one looks at everything', async () => {
  const f = fixture();
  f.cut(true); // the link went while its after-parts ran
  await f.linkUp();
  f.cut(false);
  f.clock.advance(11_000);
  assert.equal((await f.linkUp()).soon, false, 'its run never ended: nothing to stand on');
  f.clock.advance(11_000);
  assert.equal((await f.linkUp()).soon, true, 'that one ended: the next short break is a short break');
});

test('point 7: a goodbye of that PC (an update, a quit) since the last link-up brings both looks once', async () => {
  const f = fixture();
  await f.linkUp();
  f.clock.advance(30_000);
  const away = f.repo.patch('dev_b', { status: 'offline', away: { reason: 'update', at: f.clock.now() } })!;
  f.bus.emit('device.upserted', publicDevice(away));
  f.clock.advance(30_000);
  assert.equal((await f.linkUp()).soon, false, 'it restarted: everything looked at again');
  f.clock.advance(11_000);
  assert.equal((await f.linkUp()).soon, true, 'the goodbye counts once');
  f.back.stop();
});

test('point 7: a link back soon skips the data files\' look before the units\' link-up; any other looks again', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  let looks = 0;
  const probe = { name: 'probe', async: true, read: async () => undefined, has: () => false, keys: () => [], write: async () => undefined, drop: async () => {}, emit: () => {}, refresh: async () => { looks++; } } as unknown as Kind;
  a.sync.engine.kinds.set(probe.name, probe); // a kind read through files, like kinds/files.ts
  link(a, b);
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(looks, 1, 'a link-up looks at the files first');
  a.sync.engine.online('dev_b', false);
  for (let i = 0; i < 3; i++) await settle();
  assert.ok(a.sync.engine.steady('dev_b'), 'the units\' link-up went to its end');
  assert.equal(looks, 1, 'back soon: no look');
  a.sync.engine.online('dev_b');
  for (let i = 0; i < 3; i++) await settle();
  assert.equal(looks, 2, 'a new link looks again');
});
