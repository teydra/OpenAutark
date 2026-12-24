// The runtime's start deletes the request bodies and the turns' files of Claude Code and Codex a crash left in its temp folder (engines/claude/bodies.ts
// clearBodies; what it spares: test/unit/engines/claude-bodies.test.ts).

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createNodeHost } from '../../../src/runtime/host-node.ts';
import { createRuntime } from '../../../src/runtime/main.ts';

test('request bodies a crash left do not survive the next start', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'wf-bodies-start-'));
  const left = ['claude-run_1-0a1b2c3d.bodies', 'codex-acc_1-0a1b2c3d.trace'].map((name) => path.join(dir, 'tmp', name));
  for (const folder of left) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(path.join(folder, 'a.request.json'), '{"system":"hunter2"}');
  }
  left.push(path.join(dir, 'tmp', 'claude-run_1-0a1b2c3d.prompt.md'));
  writeFileSync(left.at(-1)!, 'hunter2');
  const options = { dataDir: dir, resourcesDir: dir, workspaceDir: path.join(dir, 'workspace'), staticDir: dir, version: 'test', launchToken: 'test', fakeEngine: true, peer: 'off' as const };
  const runtime = await createRuntime({ ...options, host: createNodeHost(options) });
  t.after(async () => {
    await runtime.shutdown('quit');
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  });
  assert.deepEqual(left.filter((folder) => existsSync(folder)), []);
});
