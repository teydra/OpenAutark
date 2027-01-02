// The life of a plugin's own process, with real processes: it breaks, hangs, rests, comes back and ends, and only itself.

import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { alive, plugin, until } from './host-helpers.ts';

const CRASHING = `export default (autark) => {
  autark.tool('ok', 'Works.', () => 'fine');
  autark.tool('slow', 'Never answers.', () => new Promise(() => {}));
  autark.tool('crash', 'Breaks.', () => {
    setTimeout(() => {
      throw new Error('The bottom fell out.');
    }, 50);
    return 'soon';
  });
}`;

test('a crash ends only the plugin: whoever waits hears it at once, it starts again, and the second crash leaves it off', { timeout: 180_000 }, async (t) => {
  const { plugin: one, states, printed } = plugin(t, { 'plugin.ts': CRASHING });
  await one.start();
  const first = one.state.pid!;
  const waiting = assert.rejects(one.ask('tool', 'slow', {}), /The plugin "my dice" broke\. plugin\.ts, line 6: The bottom fell out\./);
  assert.equal(await one.ask('tool', 'crash', {}), 'soon');
  await waiting;
  await until('it runs again', () => one.state.status === 'running');
  assert.notEqual(one.state.pid, first);
  assert.equal(alive(first), false);
  assert.deepEqual(one.state.problem, { message: 'The bottom fell out.', file: 'plugin.ts', line: 6 }); // the person still sees why
  assert.equal(await one.ask('tool', 'ok', {}), 'fine');

  await one.ask('tool', 'crash', {});
  await until('it stays off', () => one.state.status === 'failed');
  assert.deepEqual(one.state.problem, { message: 'The bottom fell out.', file: 'plugin.ts', line: 6 });
  assert.equal(one.state.pid, undefined);
  await assert.rejects(one.ask('tool', 'ok', {}), /plugin\.ts, line 6: The bottom fell out\./);
  await assert.rejects(one.start(), /line 6/);
  assert.equal(states.filter((s) => s.status === 'starting').length >= 2, true);
  assert.match(await printed(), /It broke\. plugin\.ts, line 6/);
});

test('nobody waits for ever: a time limit, a caller that gives up, and an endless loop', { timeout: 180_000 }, async (t) => {
  const { plugin: one } = plugin(t, { 'plugin.ts': `export default (autark) => {
  autark.tool('ok', 'Works.', () => 'fine');
  autark.tool('slow', 'Never answers.', (_input, { signal }) => new Promise(() => { signal.addEventListener('abort', () => autark.log('given up')); }));
  autark.tool('loop', 'Hangs.', () => { for (;;); });
}` }, { silentMs: 1500 });
  await one.start();
  const { pid } = one.state;
  await assert.rejects(one.ask('tool', 'slow', {}, { timeoutMs: 100 }), { code: 'timeout' });
  const gone = new AbortController();
  const given = assert.rejects(one.ask('tool', 'slow', {}, { signal: gone.signal }), /enough/);
  gone.abort(new Error('enough')); // before the ask is even on its way
  await given;
  const later = new AbortController();
  const givenLater = assert.rejects(one.ask('tool', 'slow', {}, { signal: later.signal }), /enough/);
  setTimeout(() => later.abort(new Error('enough')), 100); // while its function runs
  await givenLater;
  assert.equal(await one.ask('tool', 'ok', {}), 'fine');
  await new Promise((resolve) => { setTimeout(resolve, 2000); });
  assert.equal(one.state.pid, pid); // it answered that it gave up, so it is well

  await assert.rejects(one.ask('tool', 'loop', {}, { timeoutMs: 100 }), { code: 'timeout' });
  await until('the hanging one is ended and there again', () => one.state.status === 'running' && one.state.pid !== pid);
  assert.match(one.state.problem!.message, /It hangs: "loop" does not end/);
  assert.equal(alive(pid!), false);
  assert.equal(await one.ask('tool', 'ok', {}), 'fine');
});

test('unused, it ends by itself and the next ask brings it back; one with a timer of its own stays', { timeout: 180_000 }, async (t) => {
  const tools = plugin(t, { 'plugin.ts': "export default (autark) => { autark.tool('ok', 'Works.', () => process.pid); }" }, { idleMs: 300 });
  const timer = plugin(t, { 'plugin.ts': "export default (autark) => { setInterval(() => {}, 1000); autark.tool('ok', 'Works.', () => process.pid); }" }, { idleMs: 300 });
  const listens = plugin(t, { 'plugin.ts': "export default (autark) => { autark.on('chat.changed', () => {}); }" }, { idleMs: 300 });
  const first = await tools.plugin.ask('tool', 'ok', {});
  await timer.plugin.start();
  await listens.plugin.start();
  await until('it rests', () => tools.plugin.state.status === 'resting');
  assert.equal(tools.plugin.state.pid, undefined);
  assert.equal(tools.plugin.state.offers!.tools.length, 1); // still known while it rests
  assert.equal(alive(Number(first)), false);
  const second = await tools.plugin.ask('tool', 'ok', {});
  assert.notEqual(second, first);
  assert.equal(tools.states.some((s) => s.problem), false);
  assert.equal(timer.plugin.state.status, 'running');
  assert.equal(listens.plugin.state.status, 'running');
});

test('stop: a word to the plugin, and then every program it started ends too', { timeout: 180_000 }, async (t) => {
  const { plugin: one, printed } = plugin(t, { 'plugin.ts': `import { spawn } from 'node:child_process';
export default (autark) => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  autark.on('stop', async () => { await new Promise((resolve) => setTimeout(resolve, 100)); autark.log('goodbye'); });
  autark.tool('pid', 'The program.', () => child.pid);
  autark.tool('slow', 'Never answers.', () => new Promise(() => {}));
}` });
  const child = Number(await one.ask('tool', 'pid', {}));
  const own = one.state.pid!;
  assert.ok(alive(child) && alive(own));
  const waiting = assert.rejects(one.ask('tool', 'slow', {}), /is off/);
  await one.stop();
  await waiting;
  await until('both are gone', () => !alive(child) && !alive(own));
  assert.equal(one.state.status, 'off');
  assert.match(await printed(), /goodbye/);
  await assert.rejects(one.ask('tool', 'pid', {}), /is off/); // a stopped one stays off: the next version is a new object
});

test('one that does not listen to "stop" is ended all the same', { timeout: 120_000 }, async (t) => {
  const { plugin: one } = plugin(t, { 'plugin.ts': "export default (autark) => { autark.tool('loop', 'Hangs.', () => { for (;;); }); }" }, { stopMs: 500 });
  await one.start();
  const { pid } = one.state;
  const waiting = assert.rejects(one.ask('tool', 'loop', {}), /is off/);
  await one.stop();
  await waiting;
  assert.equal(alive(pid!), false);
});
