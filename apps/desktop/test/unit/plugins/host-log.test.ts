// Owns: rotating and removing one mini-app's logs beside another's. Never: starts a mini-app.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { forgetLog, PluginLog } from '../../../src/runtime/plugins/host/log.ts';

test('a rotated log and a live log have different endings', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'plugin-logs-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const neighbour = join(dir, 'dice.old.log');
  await writeFile(neighbour, 'neighbour');
  const path = join(dir, 'dice.log');
  const log = new PluginLog(path, 1);
  for (const line of ['first', 'second', 'third']) {
    log.line(line);
    await log.flush();
  }
  assert.match(await readFile(path, 'utf8'), / third\n$/);
  assert.match(await readFile(path + '.old', 'utf8'), / second\n$/);
  assert.equal(await readFile(neighbour, 'utf8'), 'neighbour');
  await forgetLog(dir, 'dice');
  assert.deepEqual(await readdir(dir), ['dice.old.log']);
  assert.equal(await readFile(neighbour, 'utf8'), 'neighbour');
});
