// autark.hook('turn', …) in a plugin's own process: what it may give, and that a wrong or late answer is told to the author
// with the line of the hook while the plugin goes on.
// Owns: these assertions only. Never: how the text stands in a turn (turn-lines.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plugin, until } from './host-helpers.ts';

const TURN = { agent: { id: 'ag_tom', name: 'Tom' }, reason: 'message', text: 'Is it open?' };

test('anything else is told with the line of the hook; the other hooks count and the plugin goes on', { timeout: 120_000 }, async (t) => {
  const { plugin: one } = plugin(t, {
    'plugin.js': "export default (autark) => {\n  autark.hook('turn', () => 'good');\n  autark.hook('turn', () => ({ text: 'no' }));\n  autark.method('ping', () => 'pong');\n}\n",
  });
  assert.equal(await one.ask('hook', 'turn', TURN), 'good');
  await until('the wrong answer is told', () => one.state.problem !== undefined);
  assert.deepEqual(one.state.problem, { message: 'hook(\'turn\') gave {"text":"no"}. It can give a text, a list of texts, or nothing.', file: 'plugin.js', line: 3 });
  assert.equal(await one.ask('method', 'ping', null), 'pong');
});

test('a late one is told with the line of the hook, and the plugin goes on', { timeout: 120_000 }, async (t) => {
  const { plugin: one } = plugin(t, {
    'plugin.js': "export default (autark) => {\n  autark.method('ping', () => 'pong');\n  autark.hook('turn', () => new Promise(() => {}));\n}\n",
  });
  await one.start();
  const { pid } = one.state as { pid?: number };
  await assert.rejects(one.ask('hook', 'turn', TURN, { timeoutMs: 300 }));
  await until('the late answer is told', () => one.state.problem !== undefined);
  const { message, file, line } = one.state.problem!;
  assert.match(message, /^hook\('turn'\) took longer than 2 seconds, .*Prepare the text beforehand.* After 3 late turns in a row it is left out for 10 minutes/);
  assert.deepEqual([file, line], ['plugin.js', 3]);
  assert.equal(await one.ask('method', 'ping', null), 'pong');
  assert.equal((one.state as { pid?: number }).pid, pid, 'the same process');
});
