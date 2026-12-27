// The person's yes to a plugin's code in Secure mode: nothing runs without it, it is to exactly the files that lie there, and
// nobody but the person gives it. Real processes, real files.
// Owns: these assertions only. Never: a process or a file that is not this test's own.

import assert from 'node:assert/strict';
import { linkSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { PAGES_MAY } from '../../../src/runtime/security/page-calls.ts';
import { TestClient } from '../rpc/s1-helpers.ts';
import { alive, until, version, world, type World } from './code-helpers.ts';

const TOOL = 'plugin.dice.which';
const quiet = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 1500); });
const status = async (w: World): Promise<string | undefined> => (await w.plugins.list()).find((plugin) => plugin.id === 'dice')?.code?.status;
const waits = (w: World): Promise<void> => until('it waits for the yes', async () => await status(w) === 'waiting');
const markOf = async (w: World): Promise<string> => (await w.plugins.get('dice')).code!.mark;
const refused = (expected: string) => (error: unknown): boolean => (error as { code?: string }).code === expected;

test('Secure mode starts nothing without a yes and nothing after a changed byte, and a stale mark is refused', { timeout: 300_000 }, async (t) => {
  const w = world(t, { trust: false, files: { 'dice/plugin.ts': version('one'), 'dice/data.bin': 'a' } });
  await waits(w);
  await quiet();
  assert.equal(w.up(), 0);
  assert.equal(w.ran().length, 0);
  assert.equal(w.tools.size, 0);
  await assert.rejects(w.runner.ask('dice', 'tool', 'which', {}), /waits for the person's yes/);

  const mark = await markOf(w);
  await w.plugins.allow('dice', mark);
  await until('it runs', () => w.tools.has(TOOL));
  assert.match(await w.call(TOOL), /\none$/);

  w.write('dice/data.bin', 'b'); // any file, any byte
  await until('it is stopped and asks anew', async () => await status(w) === 'waiting' && w.up() === 0);
  assert.equal(alive(w.ran()[0].pid), false);
  assert.equal(w.tools.size, 0);
  await assert.rejects(w.plugins.allow('dice', mark), refused('conflict'));
  await quiet();
  assert.equal(w.ran().length, 1);

  w.write('dice/data.bin', 'a'); // the very files the yes was to
  await until('it runs again', () => w.tools.has(TOOL));
  assert.match(await w.call(TOOL), /\none$/);
});

test('a change that nobody reported does not start, neither after a rest nor after a restart of Autark', { timeout: 300_000 }, async (t) => {
  const w = world(t, { trust: false, files: { 'dice/plugin.ts': version('one') }, deps: { times: { idleMs: 1000 } } });
  await waits(w);
  await w.plugins.allow('dice', await markOf(w));
  await until('it rests', async () => await status(w) === 'resting');
  Object.assign(w.runner, { touched: async () => undefined }); // the watched folder says nothing: only the look before a start is left
  w.write('dice/plugin.ts', version('two'));
  assert.match(await w.call(TOOL), /yes/);
  await waits(w);
  assert.deepEqual(w.ran().map((run) => run.name), ['one']);

  await w.quit();
  const again = w.next();
  await waits(again);
  await quiet();
  assert.equal(again.up(), 0);
  assert.equal(again.tools.size, 0);
});

test('from Trust AI to Secure mode stops what has no yes; a removed plugin loses its yes', { timeout: 300_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': version('one') } });
  await until('it runs', () => w.tools.has(TOOL));
  await w.call(TOOL);
  w.set({ trust: false });
  assert.equal(w.tools.size, 0);
  assert.equal(await status(w), 'waiting');
  await until('nothing runs', () => w.up() === 0);
  assert.equal(alive(w.ran()[0].pid), false);

  const mark = await markOf(w);
  await w.plugins.allow('dice', mark);
  await until('it runs', () => w.tools.has(TOOL));
  await w.plugins.remove('dice');
  w.write('dice/plugin.ts', version('one'));
  await waits(w); // the same files, a new yes
  assert.equal(await markOf(w), mark);
  await quiet();
  assert.equal(w.up(), 0);
});

test('only the person gives the yes and asks for a dashboard, never an agent, a plugin or a page', { timeout: 120_000 }, async (t) => {
  const w = world(t, { trust: false, files: { 'dice/plugin.ts': version('one') } });
  await waits(w);
  const mark = await markOf(w);
  for (const scope of [{ kind: 'owner', agentId: 'ag_1' }, { kind: 'owner', guest: true, plugin: 'dice' }, { kind: 'owner', guest: true, plugin: 'cards' }, { kind: 'owner' }]) {
    const client = new TestClient(w.fixture.server, scope as never);
    for (const [method, params] of [['plugins.allow', { id: 'dice', mark }], ['plugins.call', { id: 'dice', name: 'which' }]] as const) {
      const answer = await client.request(method, params);
      assert.match(JSON.stringify(answer.error ?? 'it went through'), /forbidden/, `${method} by ${JSON.stringify(scope)}`);
    }
  }
  // The phone app on another display than the phone's own: an agent may be the one who taps.
  const aside = await new TestClient(w.fixture.server, { kind: 'device', deviceId: 'dev_full00000001', secure: true, aside: true } as never).request('plugins.allow', { id: 'dice', mark });
  assert.match(aside.error?.message ?? 'it went through', /Only the person allows/);
  // On the phone's own screen right after an agent's step: one more tap.
  const after = await new TestClient(w.fixture.server, { kind: 'device', deviceId: 'dev_full00000001', secure: true, agentTap: true } as never).request('plugins.allow', { id: 'dice', mark });
  assert.match(after.error?.message ?? 'it went through', /Try again 10 seconds after the agent stops/);
  for (const method of ['plugins.allow', 'plugins.call']) assert.equal(PAGES_MAY.has(method), false, `a page by itself: ${method}`);
  assert.equal(await status(w), 'waiting');
  await new TestClient(w.fixture.server, { kind: 'owner', person: true, desktop: true } as never).call('plugins.allow', { id: 'dice', mark });
  await until('it runs', () => w.tools.has(TOOL));
});

test('a file with a second name on the disk gets no yes, and the row says which one and what to do', { timeout: 240_000 }, async (t) => {
  const w = world(t, { trust: false, files: { 'dice/plugin.ts': version('one') } });
  await waits(w);
  const outside = path.join(w.dir('dice'), '..', '..', 'lib.js');
  const inside = path.join(w.dir('dice'), 'lib.js');
  writeFileSync(outside, '1');
  linkSync(outside, inside);
  await until('it cannot be allowed', async () => await status(w) === 'off');
  assert.match((await w.plugins.get('dice')).problem ?? '', /lib\.js has a second name .* Put a copy of the file in its place\./);
  await assert.rejects(w.plugins.allow('dice', await markOf(w)), /cannot be allowed: lib\.js has a second name/);

  rmSync(inside);
  w.write('dice/lib.js', '1');
  await waits(w);
  await w.plugins.allow('dice', await markOf(w));
  await until('it runs', () => w.tools.has(TOOL));
  rmSync(inside);
  linkSync(outside, inside); // the same bytes under the same name, now with a second one
  await until('it is stopped', async () => await status(w) === 'off' && w.up() === 0);
  assert.equal(w.tools.size, 0);
});

test('a change that ends the yes is named in the row; after a restart of Autark it is told without the name', { timeout: 300_000 }, async (t) => {
  const w = world(t, { trust: false, files: { 'dice/plugin.ts': version('one'), 'dice/data.json': '1' } });
  await waits(w);
  const problem = async (from = w): Promise<string | undefined> => (await from.plugins.get('dice')).problem;
  assert.equal(await problem(), undefined, 'it never had a yes');
  await w.plugins.allow('dice', await markOf(w));
  await until('it runs', () => w.tools.has(TOOL));
  assert.equal(await problem(), undefined);

  w.write('dice/data.json', '2');
  await waits(w);
  assert.equal(await problem(), 'data.json changed, so it waits for a new yes. A plugin keeps its data in autark.state or in files under autark.data.');
  await w.quit();
  const again = w.next();
  await waits(again);
  assert.equal(await problem(again), 'Its files changed since the last yes, so it waits for a new one.');

  await again.plugins.allow('dice', await markOf(again));
  await until('it runs', async () => await status(again) === 'running'); // its tool is listed before, from what was kept
  assert.equal(await problem(again), undefined);
  again.write('dice/plugin.ts', version('two'));
  await waits(again);
  assert.equal(await problem(again), 'plugin.ts changed, so it waits for a new yes.');
  assert.deepEqual(w.ran().map((run) => run.name), ['one', 'one']);
});
