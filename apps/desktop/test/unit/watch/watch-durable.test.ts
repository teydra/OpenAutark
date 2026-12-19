// Watch cursors: what a source saw is kept only together with its wake, so a crash or a refusing queue loses nothing.
// Owns: these assertions only. Never: the network, or a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import { agent } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';
import { taskTools } from '../../../src/runtime/tools/builtin/tasks.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import { PAGE_EVERY_MS, PageReader } from '../../../src/runtime/watch/page.ts';
import { seeFolder } from '../../../src/runtime/watch/folder.ts';
import { seeNotices } from '../../../src/runtime/watch/notification.ts';
import { watchesHere } from '../../../src/runtime/watch/fire.ts';
import { createApps } from '../../../src/runtime/apps/index.ts';

function setup(t: { after(fn: () => void): void }) {
  const f = rpcFixture();
  t.after(f.cleanup);
  f.org.add(agent('ag_ava', 'Ava'));
  const watch = async (when: unknown) => {
    const tool = taskTools.find((entry) => entry.name === 'tasks.save')!;
    const ctx = { agent: f.org.get('ag_ava'), runId: 'run_1', mode: 'general', services: f.services, signal: new AbortController().signal, status() {} } as unknown as ToolContext;
    return ((await tool.run({ title: 'Tell me.', when }, ctx)) as ToolOutput).structured as { taskId: string };
  };
  const wakes = () => f.services.wakes.list('ag_ava').filter((wake) => wake.note?.startsWith('What I watch'));
  /** The process dies right after the queue took the wake, before the source is done. */
  const dieAfterWake = () => {
    const queue = f.services.wakes;
    const real = queue.wake.bind(queue);
    queue.wake = (request) => { real(request); queue.wake = real; throw new Error('crash'); };
  };
  /** The process dies (or the queue fails) before the wake is taken. */
  const dieBeforeWake = () => {
    const queue = f.services.wakes;
    const real = queue.wake.bind(queue);
    queue.wake = () => { queue.wake = real; throw new Error('crash'); };
  };
  return { f, watch, wakes, dieAfterWake, dieBeforeWake };
}

const times = (note: string | undefined, part: RegExp) => note?.match(part)?.length ?? 0;

test('page: a change whose wake was never taken is seen again', async (t) => {
  const { f, watch, wakes, dieBeforeWake } = setup(t);
  await watch({ page: 'https://shop.example/tv', part: 'Preis' });
  let price = '10';
  const read = async () => `Preis ${price}`;
  await new PageReader(f.services, read).check();
  price = '5';
  dieBeforeWake();
  f.clock.advance(PAGE_EVERY_MS);
  await new PageReader(f.services, read).check();
  assert.equal(wakes().length, 0);
  await new PageReader(f.services, read).check();
  assert.match(wakes()[0]?.note ?? '', /"10" → "5"/);
});

test('page: a crash between wake and cursor loses nothing and wakes once; the same page seen again adds nothing', async (t) => {
  const { f, watch, wakes, dieAfterWake } = setup(t);
  await watch({ page: 'https://shop.example/tv', part: 'Preis' });
  let price = '10';
  const read = async () => `Preis ${price}`;
  await new PageReader(f.services, read).check();
  price = '5';
  dieAfterWake();
  f.clock.advance(PAGE_EVERY_MS);
  await new PageReader(f.services, read).check();
  await new PageReader(f.services, read).check(); // after the restart
  await new PageReader(f.services, read).check();
  assert.equal(wakes().length, 1);
  assert.match(wakes()[0].note ?? '', /"10" → "5"/);
  assert.equal(times(wakes()[0].note, /What changed/g), 1);
});

test('folder: a crash between wake and cursor loses nothing and wakes once', async (t) => {
  const { f, watch, wakes, dieAfterWake } = setup(t);
  const dir = os.tmpdir();
  const { taskId } = await watch({ folder: dir });
  let files: Record<string, string> = {};
  const list = async () => files;
  await seeFolder(f.services, taskId, dir, list);
  files = { 'a.pdf': '1:1' };
  dieAfterWake();
  await assert.rejects(seeFolder(f.services, taskId, dir, list), /crash/);
  await seeFolder(f.services, taskId, dir, list);
  await seeFolder(f.services, taskId, dir, list);
  assert.equal(wakes().length, 1);
  assert.equal(times(wakes()[0].note, /added "a\.pdf"/g), 1);
});

test('notification: a crash between wake and cursor loses nothing and wakes once', async (t) => {
  const { f, watch, wakes, dieAfterWake } = setup(t);
  Object.assign(f.services, { phones: { here: () => ({ app: ['ph1'] }) } });
  await watch({ notification: { from: 'Mum' } });
  const notice = { at: 2, app: 'wa', label: 'WhatsApp', title: 'Mum', text: 'call me', key: 'k', actions: [] };
  const see = (notices: (typeof notice)[]) => seeNotices(f.services, 'ph1', watchesHere(f.services, 'notification'), notices);
  see([{ ...notice, at: 1, title: 'x' }]);
  dieAfterWake();
  assert.throws(() => see([notice]), /crash/);
  see([notice]);
  see([notice]);
  assert.equal(wakes().length, 1);
  assert.equal(times(wakes()[0].note, /What came/g), 1);
});

test('mail: a watch wake the queue did not take reaches the mail watcher, which keeps its mark; the retry wakes once', async (t) => {
  const { f, watch, wakes, dieAfterWake } = setup(t);
  await watch({ mail: { from: 'telekom' } });
  const apps = createApps(f.services);
  t.after(() => apps.stop());
  const connector = { id: 'app_mail', transport: 'mail', mail: { address: 'me@example.com' } };
  apps.connected = () => connector as never;
  const upkeep = (apps as unknown as { mail: { notice(id: string, info: unknown): void; d: { connected(id: string): unknown } } }).mail;
  upkeep.d.connected = () => connector;
  const report = () => upkeep.notice('app_mail', { count: 0, mails: [{ from: 'no-reply@telekom.de', subject: 'Rechnung' }] });
  dieAfterWake();
  assert.throws(report, /crash/); // mail/idle.ts then does not move its mark
  report();
  report();
  assert.equal(wakes().length, 1);
  assert.equal(times(wakes()[0].note, /What came/g), 1);
});
