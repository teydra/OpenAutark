// The sync's STATUS.md line (devices/sync/health.ts, root/status-devices.ts syncLine): per device of the company, by its
// number, how many changes its vector does not show yet and its last complete link-up as a UTC time (never relative, so
// the page stays the same until a state changes) – ok while every device holds every change, waits otherwise.
// Owns: these assertions. Never: a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEHIND_SHOW_MS, behindSince, syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import { deviceHint } from '../../../src/ui/settings/connect-text.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import { link, makePc, Net, settle } from './sync-net.ts';

test('the sync line says every device holds every change, and which lag behind since when', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  a.h.tasks.create({ title: 'Draft', createdBy: 'human' });
  for (let i = 0; i < 3; i++) await settle();
  const linked = syncHealth(a.h.services);
  assert.deepEqual(linked.map((device) => [device.name, device.behind, typeof device.linkedAt, typeof device.n]), [['dev_b', 0, 'number', 'number']]);
  assert.deepEqual(statusLines({ sync: linked, problems: [] }).map((line) => [line.word, line.part]), [['ok', 'Sync']]);

  net.up = false;
  a.h.tasks.create({ title: 'While B is away', createdBy: 'human' });
  await settle();
  const away = syncHealth(a.h.services);
  assert.ok(away[0].behind > 0, `B is behind (${away[0].behind})`);
  const [line] = statusLines({ sync: away, problems: [] });
  assert.equal(line.word, 'waits');
  const utc = `${new Date(away[0].linkedAt!).toISOString().slice(5, 16).replace('T', ' ')} UTC`;
  assert.equal(line.reason, `${away[0].n} dev_b: up to ${away[0].behind} changes behind, last complete link-up ${utc} – it catches up by itself at its next link-up`);
});

test('the device line: not up to date since its last link-up once the lag is older than 5 minutes; caught up says nothing', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  const b = makePc(net, 'dev_b');
  link(a, b);
  a.h.tasks.create({ title: 'Draft', createdBy: 'human' });
  for (let i = 0; i < 3; i++) await settle();
  const [synced] = syncHealth(a.h.services);
  assert.equal(behindSince(a.h.db, synced.n, synced.linkedAt! + 60 * 60_000), undefined, 'caught up: nothing to say, however long ago');
  net.up = false;
  a.h.tasks.create({ title: 'While B is away', createdBy: 'human' });
  await settle();
  const [away] = syncHealth(a.h.services);
  assert.equal(behindSince(a.h.db, away.n, away.linkedAt! + BEHIND_SHOW_MS - 1), undefined, 'normal syncing: no flicker');
  assert.equal(behindSince(a.h.db, away.n, away.linkedAt! + BEHIND_SHOW_MS), away.linkedAt);
  const row = { id: 'dev_b', name: 'dev_b', kind: 'pc', status: 'online', self: false, behindSince: away.linkedAt } as Device;
  assert.equal(deviceHint(row, () => undefined, () => '14:02'), 'PC · Online · Not up to date since 14:02');
  assert.equal(deviceHint({ ...row, kind: 'phone', lastSeenAt: 1 }, () => undefined, () => '14:02'), 'Phone · Last used 14:02 · Not up to date since 14:02');
  assert.equal(deviceHint({ ...row, status: 'offline' }, () => undefined, () => '14:02'), 'PC · Not reachable', 'not reachable already says it');
});
