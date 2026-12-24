// The sync's STATUS.md line (devices/sync/health.ts, root/status-devices.ts syncLine): per device of the company, by its
// number, how many changes its vector does not show yet and its last complete link-up as a UTC time (never relative, so
// the page stays the same until a state changes) – ok while every device holds every change, waits otherwise; and the files
// that wait for a direct link, which change neither word.
// Owns: these assertions. Never: a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEHIND_SHOW_MS, behindSince, syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import { deviceState } from '../../../src/ui/settings/connect-text.ts';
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

test('files that wait for a direct link stand in the sync line and make it no worse', async () => {
  const net = new Net();
  const a = makePc(net, 'dev_a');
  link(a, makePc(net, 'dev_b'));
  await settle();
  const devices = a.h.services.devices, list = devices.list;
  devices.list = () => list().map((device) => ({ ...device, ...(device.id === 'dev_b' ? { n: 2, waiting: { files: 3, bytes: 12 * 1024 ** 2 } } : {}) }));
  const [fact] = syncHealth(a.h.services);
  assert.deepEqual([fact.name, fact.waiting], ['dev_b', { files: 3, bytes: 12 * 1024 ** 2 }]);
  const line = (behind: number, files: number) => statusLines({ sync: [{ ...fact, behind, linkedAt: 0, waiting: { ...fact.waiting!, files } }], problems: [] })[0];
  assert.deepEqual([line(0, 3).word, line(0, 3).reason], ['ok', 'every device holds every change (2 dev_b); 3 files (12 MB) from 2 dev_b wait for a direct link and come by themselves']);
  assert.match(line(0, 1).reason, /; 1 file \(12 MB\) from 2 dev_b waits for a direct link and comes by itself$/);
  assert.equal(line(4, 3).word, 'waits');
  assert.match(line(4, 3).reason, /at its next link-up; 3 files \(12 MB\) from 2 dev_b wait for a direct link/);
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
  assert.equal(deviceState(row, () => '14:02').text, 'Connected now · Not up to date since 14:02');
  assert.equal(deviceState({ ...row, kind: 'phone', lastSeenAt: 1 }, () => '14:02').text, 'Last seen 14:02 · Not up to date since 14:02');
  assert.equal(deviceState({ ...row, status: 'offline' }, () => '14:02').text, 'Not reachable', 'not reachable already says it');
});
