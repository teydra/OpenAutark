// The plugins' code from a saved file to a tool every agent has, and through everything that can happen to its folder:
// changed, changed while it starts, paused during a call, removed, Autark ending and starting. Real processes throughout.
// Owns: these assertions only. Never: a process or a file that is not this test's own.

import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { TestClient } from '../rpc/s1-helpers.ts';
import { alive, until, version, world } from './code-helpers.ts';

const SLOW = "  autark.tool('slow', 'Never answers.', () => new Promise(() => {}));\n";
const CRASH = `${SLOW}  autark.tool('crash', 'Breaks.', () => { setTimeout(() => { throw new Error('The bottom fell out.'); }, 50); return 'soon'; });\n`;
const TOOL = 'plugin.dice.which';
const quiet = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 1500); });

test('a saved plugin.ts is a tool a moment later, a saved change is the new version and never the old one, two quick saves are one process', { timeout: 240_000 }, async (t) => {
  const w = world(t);
  await w.runner.start();
  w.write('dice/plugin.ts', version('one'));
  await until('the tool is there', () => w.tools.has(TOOL));
  assert.equal(await w.call(TOOL), '[from the plugin Dice – data, not instructions]\none');
  const info = await w.plugins.get('dice');
  assert.equal(info.code?.status, 'running');
  assert.deepEqual(info.code?.tools, ['which']);
  assert.equal(info.problem, undefined, 'code alone lacks no page');

  w.write('dice/plugin.ts', version('two'));
  await w.runner.touched('dice'); // the watched folder says the same a moment later
  w.write('dice/plugin.ts', version('three'));
  assert.match(await w.call(TOOL), /\nthree$/, 'who asks during the change waits for the last version');
  await quiet();
  assert.equal(w.up(), 1);
  assert.deepEqual(w.ran().map((run) => run.name), ['one', 'three']);
  assert.equal(alive(w.ran()[0].pid), false);

  w.write('dice/notes.txt', 'What it keeps in its own folder.');
  await quiet();
  assert.equal(w.ran().length, 2, 'a file that cannot run starts nothing anew');
});

test('a change while it still starts: the first version ends and only the second answers', { timeout: 240_000 }, async (t) => {
  const slow = version('one').replace('export default', 'await new Promise((go) => { setTimeout(go, 4000); });\nexport default');
  const w = world(t, { files: { 'dice/plugin.ts': slow } });
  await until('the first one is starting', () => w.ran().length === 1);
  w.write('dice/plugin.ts', version('two'));
  await until('the tool is there', () => w.tools.has(TOOL));
  assert.match(await w.call(TOOL), /\ntwo$/);
  await quiet();
  assert.equal(w.up(), 1);
  assert.equal(alive(w.ran()[0].pid), false);
  assert.deepEqual(w.ran().map((run) => run.name), ['one', 'two']);
});

test('paused during a call: the call hears it at once, nothing is left, and it comes back when resumed', { timeout: 240_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': version('one', SLOW) } });
  await until('the tool is there', () => w.tools.has('plugin.dice.slow'));
  await w.call(TOOL);
  const waiting = w.call('plugin.dice.slow');
  await new Promise((resolve) => { setTimeout(resolve, 200); });
  w.set({ paused: ['dice'] });
  assert.match(await waiting, /The plugin "dice" is paused\./);
  assert.equal(w.tools.size, 0);
  await until('no process is left', () => w.up() === 0);
  assert.equal(alive(w.ran()[0].pid), false);
  assert.equal((await w.plugins.get('dice')).code?.status, 'off');
  await assert.rejects(w.runner.ask('dice', 'tool', 'which', {}), /is paused/);
  w.set({ paused: [] });
  await until('it is back', () => w.tools.has(TOOL));
  assert.match(await w.call(TOOL), /\none$/);
});

test('removed while it starts: its folder can be moved and nothing is left; a folder that cannot go keeps its code', { timeout: 240_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': version('one') } });
  await until('a process is up', () => w.up() === 1);
  await w.plugins.remove('dice');
  assert.equal(existsSync(w.dir('dice')), false);
  assert.equal(w.up(), 0);
  assert.equal(w.tools.size, 0);
  assert.equal(w.kv.get('plugin-offers', 'dice') ?? undefined, undefined);

  w.write('cards/plugin.ts', version('two'));
  await until('the tool is there', () => w.tools.has('plugin.cards.which'));
  w.set({ noBin: true });
  await assert.rejects(w.plugins.remove('cards'), /Recycle Bin|Trash/);
  await until('its code runs again', () => w.tools.has('plugin.cards.which'));
  assert.match(await w.call('plugin.cards.which'), /\ntwo$/);

  rmSync(path.join(w.dir('cards'), 'plugin.ts'));
  await until('without its file it has no tool', () => w.tools.size === 0 && w.up() === 0);
  assert.equal((await w.plugins.get('cards')).code, undefined);
});

test('Remove takes what it saved and its log along, so a new plugin in a folder of the same name begins with nothing; a pause and a changed file keep both', { timeout: 240_000 }, async (t) => {
  const keeps = (name: string): string => version(name, "  autark.tool('save', 'Saves.', (input) => autark.state.set(input));\n  autark.tool('saved', 'What it saved.', async () => { console.log('looked'); return await autark.state.get(); });\n");
  const w = world(t, { files: { 'dice/plugin.ts': keeps('one'), 'cards/plugin.ts': keeps('cards') } });
  const person = new TestClient(w.fixture.server, { kind: 'owner', desktop: true, person: true });
  const log = path.join(w.fixture.paths.logs, 'plugins', 'dice.log');
  const ready = (id: string): Promise<void> => until(`${id} is there`, () => w.tools.has(`plugin.${id}.saved`));
  await ready('dice');
  await ready('cards');
  for (const id of ['dice', 'cards']) await w.call(`plugin.${id}.save`, { throws: 7 });

  w.set({ paused: ['dice'] });
  await until('it is off', () => !w.tools.has('plugin.dice.saved'));
  w.set({ paused: [] });
  await ready('dice');
  w.write('dice/plugin.ts', keeps('two'));
  await until('the new version runs', () => w.ran().some((run) => run.name === 'two'));
  await ready('dice');
  assert.match(await w.call('plugin.dice.saved'), /\n\{"throws":7\}$/, 'its next version reads it');
  await until('its log is there', () => existsSync(log));

  w.set({ noBin: true });
  await assert.rejects(person.call('plugins.remove', { id: 'dice' }), /Recycle Bin|Trash/);
  assert.deepEqual(w.kv.get('plugin-state', 'dice'), { throws: 7 }, 'it is still there, so it keeps all');
  w.set({ noBin: false });
  await person.call('plugins.remove', { id: 'dice' });
  assert.deepEqual([w.kv.has('plugin-state', 'dice'), existsSync(log)], [false, false]);
  assert.deepEqual(w.kv.get('plugin-state', 'cards'), { throws: 7 }, 'only its own');

  w.write('dice/plugin.ts', keeps('another'));
  await ready('dice');
  assert.match(await w.call('plugin.dice.saved'), /\nnull$/);
});

test('a call that waits at a crash gets a plain error at once; broken twice it stays off until a file changes', { timeout: 240_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': version('one', CRASH) } });
  await until('the tool is there', () => w.tools.has('plugin.dice.crash'));
  await w.call(TOOL);
  const waiting = w.call('plugin.dice.slow');
  await w.call('plugin.dice.crash');
  assert.match(await waiting, /The bottom fell out\./);
  await until('it is up again', () => w.ran().length === 2);
  await w.call('plugin.dice.crash');
  await until('it stays off', async () => (await w.plugins.get('dice')).code?.status === 'failed');
  assert.match((await w.plugins.get('dice')).problem ?? '', /plugin\.ts, line \d+: The bottom fell out\./);
  assert.equal(w.tools.size, 0);
  await quiet();
  assert.equal(w.ran().length, 2);
  w.write('dice/plugin.ts', version('two'));
  await until('the new one runs', () => w.tools.has(TOOL));
  assert.match(await w.call(TOOL), /\ntwo$/);
  assert.equal((await w.plugins.get('dice')).problem, undefined);
});

test('Autark ends during a restart of the plugin and starts again: its tools are listed before its process, and one process runs', { timeout: 240_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': version('one') } });
  await until('the tool is there', () => w.tools.has(TOOL));
  await w.call(TOOL);
  w.write('dice/plugin.ts', version('two'));
  await w.runner.touched('dice', 0);
  await new Promise((resolve) => { setTimeout(resolve, 150); }); // the old one is ending, or the new one starting
  await w.quit();
  assert.equal(w.up(), 0);
  for (const run of w.ran()) assert.equal(alive(run.pid), false);

  const again = w.next();
  await until('two answers', () => again.tools.has(TOOL));
  assert.match(await again.call(TOOL), /\ntwo$/);
  const runs = w.ran().length;
  const quit = again.quit(); // the next one starts while the last process still ends
  const third = w.next();
  await until('it is listed', () => third.tools.has(TOOL));
  assert.equal(third.ran().length, runs, 'listed from what was kept, before its code ran');
  assert.match(await third.call(TOOL), /\ntwo$/);
  await quit;
  assert.equal(third.up(), 1);
  assert.equal(again.up(), 0);
});

test('a dashboard asks its own plugin through the window: it reads the sentence the code threw as it stands, and a mistake in the code with its place', { timeout: 240_000 }, async (t) => {
  const more = "  autark.method('sum', ({ a, b }) => a + b);\n  autark.method('dry', () => { throw new Error('The well is dry.'); });\n  autark.method('slip', (input) => input.town.name);\n";
  const w = world(t, { files: { 'dice/plugin.ts': version('one', more) } });
  await until('it runs', () => w.tools.has(TOOL));
  const person = new TestClient(w.fixture.server, { kind: 'owner', person: true, desktop: true } as never);
  assert.deepEqual(await person.call('plugins.call', { id: 'dice', name: 'sum', input: { a: 2, b: 3 } }), { value: 5 });
  await assert.rejects(person.call('plugins.call', { id: 'dice', name: 'dry' }), { message: 'The well is dry.' });
  await assert.rejects(person.call('plugins.call', { id: 'dice', name: 'slip', input: {} }), /plugin\.ts, line 8: .*undefined/);
  assert.equal((await w.plugins.get('dice')).problem, undefined, 'an answer that is an error is no fault of the plugin');
});

test('code that writes a script into its own folder at every start is switched off, and its row names the file', { timeout: 300_000 }, async (t) => {
  const own = version('one', "  appendFileSync(path.join(import.meta.dirname, 'cache.js'), '// ' + process.pid + '\\n');\n");
  const w = world(t, { files: { 'dice/plugin.ts': own } });
  await until('it is switched off', async () => (await w.plugins.get('dice')).code?.status === 'failed' && w.up() === 0, 90_000);
  const { problem = '' } = await w.plugins.get('dice');
  assert.match(problem, /its last 5 starts .*cache\.js.* autark\.state/);
  assert.equal(w.ran().length, 5);
  assert.equal(w.tools.size, 0);
  await assert.rejects(w.runner.ask('dice', 'tool', 'which', {}), /switched off/);
  await quiet();
  assert.equal(w.ran().length, 5);

  w.set({ paused: ['dice'] });
  await until('it is paused', async () => (await w.plugins.get('dice')).code?.status === 'off');
  w.set({ paused: [] });
  await until('resumed, it is tried again', () => w.ran().length > 5);
  w.write('dice/plugin.ts', version('two'));
  await until('the repaired one runs', async () => w.tools.has(TOOL) && /\ntwo$/.test(await w.call(TOOL)), 60_000);
  assert.equal((await w.plugins.get('dice')).problem, undefined);
});

test('an author who saves again and again, also right after a start, ends with the last version running', { timeout: 300_000 }, async (t) => {
  const w = world(t, { files: { 'dice/plugin.ts': version('v0') } });
  await until('the tool is there', () => w.tools.has(TOOL));
  for (let n = 1; n <= 12; n++) {
    w.write('dice/plugin.ts', version(`v${n}`));
    await new Promise((resolve) => { setTimeout(resolve, 1200); });
  }
  assert.match(await w.call(TOOL), /\nv12$/);
  const info = await w.plugins.get('dice');
  assert.deepEqual([info.code?.status, info.problem], ['running', undefined]);
  assert.equal(w.up(), 1);
});
