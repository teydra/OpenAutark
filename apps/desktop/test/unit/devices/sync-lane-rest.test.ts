// Two own PCs (home-rig.ts): both companies rest while a large file waits for a direct link.
// The broker's clock and the helper are simulated; the queue, the pieces and both disks are real.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Device } from '../../../src/shared/model/devices.ts';
import { filesAt } from '../../../src/runtime/devices/sync/lane.ts';
import { startResting } from '../../../src/runtime/devices/wake.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { calm, homePc, until } from './home-rig.ts';
import { Net, link } from './sync-net.ts';

const DAY = 24 * 60 * 60_000;

test('after both companies rest, the waiting file brings its holder back once and arrives', async () => {
  const net = new Net();
  const a = await homePc(net, 'A', 'A', ['B']);
  const b = await homePc(net, 'B', 'A', ['B']);
  const { services, clock, db, bus } = b.h;
  const { devices } = services;
  let via: Device['via'] = 'tunnel';
  devices.list = () => b.repo.list().map((device): Device => {
    if (device.id !== a.id) return device;
    return { ...device, n: a.device.n, caps: { wakeKey: 'key' }, status: via ? 'online' : 'offline', ...(via ? { via } : {}) };
  });
  const say = () => bus.emit('device.upserted', devices.list().find(({ id }) => id === a.id)!);
  const starts: string[] = [];
  Object.assign(devices, {
    startResting: (id: string) => startResting(b.repo.get(id), devices.online(id), async () => {
      starts.push(id);
      a.again();
    }),
  });

  const film = randomBytes(6 * 1024 * 1024);
  await mkdir(a.root, { recursive: true });
  await writeFile(path.join(a.root, 'film.bin'), film);
  const queue = new KvRepo(db);
  const queued = () => queue.list('sync.lane').length;
  const pieces = () => net.calls.filter(({ method, params }) => method === 'sync.file' && (params as { rel?: string }).rel === 'film.bin');
  const since = clock.now();
  link(a, b);
  say();
  await until(() => queued() === 1, 'film waiting for a direct link');
  await calm();
  assert.equal(pieces().length, 0, 'not over the tunnel');

  net.part(a, b);
  a.detach();
  via = undefined;
  say();
  await calm();
  assert.deepEqual(starts, [], 'no start while the file waits its day');
  b.detach();
  const at = filesAt(services);
  assert.ok(at !== undefined && Number.isFinite(at) && at >= since + DAY, 'even after sync stops the broker gets the end of the wait');
  for (const pc of [a, b]) pc.h.clock.advance(at - pc.h.clock.now());
  b.again();
  await until(() => starts.length > 0, 'the saved queue asks the resting holder to start');
  assert.deepEqual(starts, [a.id]);

  // Only the link comes back. No fresh pull or edit can take the place of the saved queue.
  net.together(a, b);
  via = 'direct';
  say();
  await until(() => queued() === 0, 'the queue drains');
  assert.ok(pieces().some(({ params }) => (params as { lane?: number }).lane === 1));
  assert.ok((await readFile(path.join(b.root, 'film.bin'))).equals(film), 'all the original bytes arrived');
  await calm();
  assert.equal(filesAt(services), undefined, 'delivery clears the old slot');

  net.part(a, b);
  a.detach();
  via = undefined;
  say();
  await calm();
  b.detach();
  assert.equal(filesAt(services), undefined, 'no more file slot');
  clock.advance(DAY);
  b.again();
  await calm();
  assert.deepEqual(starts, [a.id], 'nothing left to start A for');
  b.detach();
});
