// The sync's STATUS.md line (devices/sync/health.ts, root/status-devices.ts syncLine): per device of the company, by its
// number, how many changes its vector does not show yet and its last complete link-up as a UTC time (never relative, so
// the page stays the same until a state changes) – ok while every device holds every change, waits otherwise; and the files
// still to come, the first ten by name, which change neither word.
// Owns: these assertions. Never: a real channel.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BEHIND_SHOW_MS, behindSince, syncHealth } from '../../../src/runtime/devices/sync/health.ts';
import { deviceState } from '../../../src/ui/settings/connect-text.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import { statusLines } from '../../../src/runtime/root/status.ts';
import type { WaitingFile } from '../../../src/runtime/devices/sync/lane-files.ts';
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

test('files still to come stand in the sync line by name, the first ten, and make it no worse', () => {
  const MB = 1024 ** 2;
  const line = (behind: number, waiting: WaitingFile[]) => statusLines({ sync: [{ n: 2, name: 'dev_b', behind, linkedAt: 0, waiting }], problems: [] })[0];
  const film = { name: 'film.bin', left: 8 * MB }, note = { name: 'a  long\nname.md', left: 300 * 1024 };
  assert.deepEqual([line(0, [film, note]).word, line(0, [film, note]).reason], ['ok', 'every device holds every change (2 dev_b); 2 files (8 MB) from 2 dev_b still to come, bit by bit or at once over a direct link: film.bin (8 MB), a long name.md (300 KB)']);
  assert.equal(line(0, []).reason, 'every device holds every change (2 dev_b)', 'nothing waits: nothing is said');
  assert.equal(line(4, [film]).word, 'waits');
  assert.match(line(4, [film]).reason, /at its next link-up; 1 file \(8 MB\) from 2 dev_b still to come/);
  const many = Array.from({ length: 12 }, (_, i) => ({ name: `${i + 1}.bin`, left: MB }));
  assert.match(line(0, many).reason, /; 12 files \(12 MB\) .*: 1\.bin \(1 MB\), .*, 10\.bin \(1 MB\) and 2 more$/);
  assert.match(line(0, [film, { ...note, failed: true }]).reason, /; 1 file \(8 MB\) from 2 dev_b still to come, [^;]*: film\.bin \(8 MB\); 1 file from 2 dev_b could not be taken yet and is tried again by itself \(the log says why\): a long name\.md$/, 'one held up by something else is not said to wait for a link');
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
