import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createNodeHost } from '../../../src/runtime/host-node.ts';
import { createRuntime } from '../../../src/runtime/main.ts';
import { browserTmpDir } from '../../../src/runtime/secrets/browser-copy.ts';

test('copies of the browser password store do not survive a start or a quit', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-browser-copies-'));
  const copy = path.join(browserTmpDir(path.join(dir, 'tmp')), 'run', 'Login Data');
  const leave = () => {
    mkdirSync(path.dirname(copy), { recursive: true });
    writeFileSync(copy, 'left behind by a crash');
  };
  leave();
  const options = { dataDir: dir, resourcesDir: dir, workspaceDir: path.join(dir, 'workspace'), staticDir: dir, version: 'test', launchToken: 'test', fakeEngine: true, peer: 'off' as const };
  const runtime = await createRuntime({ ...options, host: createNodeHost(options) });
  let stopped = false;
  t.after(async () => {
    if (!stopped) await runtime.shutdown('quit');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  assert.equal(existsSync(copy), false, 'a copy left by the last run is gone after the start');
  leave();
  stopped = true;
  await runtime.shutdown('quit');
  assert.equal(existsSync(copy), false, 'a copy made while running is gone after the quit');
});
