// A plugin's own code in the real headless runtime with the built plugin host (app/plugin-host.mjs): a saved plugin.ts waits
// for the person in Secure mode, answers after their yes, is the new version after a saved change and a new yes, ends when
// Autark ends without a word, and answers again after the next start with the yes it has; in Trust AI it needs none.
// Needs: node scripts/build.mjs --only cli,pluginhost
// Owns: that the pieces are wired together. Never: the order of things in detail (test/unit/plugins/code*.test.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { phoneClient, startRuntime } from './lib/runtime-client.mjs';

const CODE = (word) => `
export default (autark: any) => {
  const say = (): { word: string; pid: number } => ({ word: '${word}', pid: process.pid });
  autark.tool('word', 'Says its word.', say);
  autark.method('word', say);
};
`;

const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

async function until(what, look, ms = 40_000) {
  const end = Date.now() + ms;
  for (let last; ; ) {
    last = await look();
    if (last?.ok) return last.value;
    if (Date.now() > end) throw new Error(`${what}: not in time, last seen ${JSON.stringify(last?.value)}`);
    await new Promise((resolve) => { setTimeout(resolve, 200); });
  }
}

test('plugin.ts in a whole Autark: waits for the yes, answers, changes, ends with Autark and comes back', { timeout: 300_000 }, async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'autark-plugin-code-'));
  let runtime;
  t.after(async () => {
    await runtime?.stop();
    await rm(dataDir, { recursive: true, force: true, maxRetries: 20, retryDelay: 500 });
  });
  const start = async () => {
    runtime = await startRuntime({ dataDir, keepData: true });
    return phoneClient(runtime); // the person's own window
  };
  const code = async (client) => (await client.call('plugins.list')).find((one) => one.id === 'word');
  const status = (client, wanted, not) => until(`status ${wanted}`, async () => {
    const value = await code(client);
    return { ok: value?.code?.status === wanted && value.code.mark !== not, value };
  });
  const word = async (client) => (await client.call('plugins.call', { id: 'word', name: 'word' })).value;

  let person = await start();
  await runtime.client.call('settings.update', { security: { mode: 'secure' } });
  const file = path.join(dataDir, 'plugins', 'word', 'plugin.ts');
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, CODE('first'));

  const asked = await status(person, 'waiting');
  await assert.rejects(word(person), /waits for the person's yes/);
  await person.call('plugins.allow', { id: 'word', mark: asked.code.mark });
  const runs = await status(person, 'running');
  assert.deepEqual(runs.code.tools, ['word']);
  const first = await word(person);
  assert.equal(first.word, 'first');

  await writeFile(file, CODE('second'));
  const again = await status(person, 'waiting', asked.code.mark);
  await assert.rejects(word(person), /waits for the person's yes/); // from now on, also while the old process still ends
  await until('the version before is gone', async () => ({ ok: !alive(first.pid), value: first.pid }));
  await assert.rejects(person.call('plugins.allow', { id: 'word', mark: asked.code.mark }), { code: 'conflict' });
  await person.call('plugins.allow', { id: 'word', mark: again.code.mark });
  await status(person, 'running');
  const second = await word(person);
  assert.equal(second.word, 'second');

  runtime.child.kill('SIGKILL'); // no stop step runs
  await until('the plugin ends with Autark', async () => ({ ok: !alive(second.pid), value: second.pid }));
  await runtime.stop();

  person = await start();
  await status(person, 'running');
  const third = await word(person);
  assert.equal(third.word, 'second');

  await runtime.client.call('settings.update', { security: { mode: 'trust' } });
  await writeFile(file, CODE('third'));
  await until('the new version without a yes', async () => {
    const value = await word(person).catch((error) => ({ word: error.message }));
    return { ok: value.word === 'third', value };
  });
  assert.equal(alive(third.pid), false);
});
