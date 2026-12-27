// The life of a plugin's own process, with real processes: it breaks, hangs, rests, comes back and ends, and only itself.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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

test('two crashes far apart are each the first one', { timeout: 180_000 }, async (t) => {
  const { plugin: one } = plugin(t, { 'plugin.ts': CRASHING }, { crashWindowMs: 1 });
  for (let n = 0; n < 2; n++) {
    await one.start();
    const { pid } = one.state;
    await one.ask('tool', 'crash', {});
    await until('it runs again', () => one.state.status === 'running' && one.state.pid !== pid);
  }
  assert.equal(await one.ask('tool', 'ok', {}), 'fine');
});

test('code that can never run says in plain words what to write, with its place, and is not tried twice', { timeout: 300_000 }, async (t) => {
  const cases: Array<[string, Record<string, string>, RegExp, string?, number?]> = [
    ['enum', { 'plugin.ts': '\nenum Color { Red }\nexport default () => Color.Red;' }, /"enum" does not run here\. Write a plain object instead/, 'plugin.ts', 2],
    ['TypeScript it cannot read', { 'plugin.ts': 'export default (autark) => {\n  const = 3;\n}' }, /cannot be read/, 'plugin.ts', 2],
    ['JavaScript it cannot read', { 'plugin.js': 'export default (autark) => {\n  const = 3;\n}' }, /cannot be read/, 'plugin.js', 2],
    ['no function', { 'plugin.ts': 'export const a = 1;' }, /Write: export default \(autark\) => \{ … \}/, 'plugin.ts'],
    ['two of one name', { 'plugin.ts': "export default (autark) => {\n  autark.tool('a', 'One.', () => 1);\n  autark.tool('a', 'Two.', () => 2);\n}" }, /There are two tools with the name "a"/, 'plugin.ts', 3],
    ['no function in a tool', { 'plugin.ts': "export default (autark) => {\n  autark.tool('a', 'One.');\n}" }, /The tool "a" has no function\. Write/, 'plugin.ts', 2],
    ['a name that does not work', { 'plugin.ts': "export default (autark) => { autark.tool('Get Weather!', 'One.', () => 1); }" }, /"get_weather" would/, 'plugin.ts', 1],
    ['a type there is not', { 'plugin.ts': "export default (autark) => { autark.tool('a', 'One.', { day: 'date' }, () => 1); }" }, /says "day" is "date"\. It can be 'string'/, 'plugin.ts', 1],
    ['an import without its ending', { 'part.ts': 'export const a = 1;', 'plugin.ts': "import path from 'node:path';\nimport { a } from './part';\nexport default () => path.join(String(a));" }, /lacks the ending of the file\. Write "part\.ts"/, 'plugin.ts', 2],
    ['a package that is not there', { 'plugin.ts': "import x from 'left-pad-of-nobody';\nexport default () => x;" }, /The package "left-pad-of-nobody" is not there/, 'plugin.ts', 1],
  ];
  for (const [name, files, message, file, line] of cases) {
    await t.test(name, async (sub) => {
      const { plugin: one, states } = plugin(sub, files);
      await assert.rejects(one.start(), { code: 'unavailable' });
      assert.equal(one.state.status, 'failed');
      assert.match(one.state.problem!.message, message);
      assert.deepEqual([one.state.problem!.file, one.state.problem!.line], [file, line]);
      assert.equal(states.filter((s) => s.status === 'starting').length, 1);
    });
  }
});

test('a plugin that ends its own process, or runs out of patience at the start, is a crash like any other', { timeout: 180_000 }, async (t) => {
  const quits = plugin(t, { 'plugin.ts': 'export default () => {\n  process.exit(3);\n}' });
  await assert.rejects(quits.plugin.start(), /plugin\.ts, line 2: Its code ended the process \(process\.exit\(3\)\)/);
  const hangs = plugin(t, { 'plugin.ts': 'export default () => { for (;;); }' }, { startMs: 4000 });
  await assert.rejects(hangs.plugin.start(), /did not get ready within 4 seconds\. Is there an endless loop/);
  assert.equal(hangs.plugin.state.status, 'failed');
});

test('a function that goes on for long counts as ready with what it registered so far', { timeout: 120_000 }, async (t) => {
  const { plugin: one } = plugin(t, { 'plugin.ts': "export default async (autark) => {\n  autark.tool('a', 'One.', () => { autark.tool('b', 'Two.', () => 2); return 1; });\n  await new Promise(() => {});\n}" }, { readyMs: 200 });
  assert.deepEqual((await one.start()).tools.map((tool) => tool.name), ['a']);
  assert.equal(await one.ask('tool', 'a', {}), 1);
  await until('what came later is offered too', () => one.state.offers!.tools.length === 2);
  assert.equal(await one.ask('tool', 'b', {}), 2);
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

test('an ask in the very moment it ends is asked again of the next process', { timeout: 180_000 }, async (t) => {
  const { plugin: one, dir } = plugin(t, { 'plugin.ts': `import { existsSync, writeFileSync } from 'node:fs';
export default (autark) => {
  autark.tool('ok', 'Works.', () => {
    if (!existsSync('once')) { writeFileSync('once', '1'); process.exit(0); }
    return 'back';
  });
  autark.tool('never', 'Ends each time.', () => process.exit(0));
}` });
  assert.equal(await one.ask('tool', 'ok', {}), 'back');
  assert.equal(readFileSync(path.join(dir, 'once'), 'utf8'), '1'); // its working folder is its own
  assert.equal(one.state.problem, undefined);
  await assert.rejects(one.ask('tool', 'never', {}), /ended before it answered/);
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
