import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { execFile, execFileSync, spawn, spawnDesktopApp, spawnSync } from '../../../src/host/child-process.ts';

test('subprocess adapters force windowsHide and preserve each overload', (t) => {
  const native = createRequire(import.meta.url)('node:child_process') as typeof import('node:child_process');
  const start = () => ({});
  const asyncSpawn = t.mock.method(native, 'spawn', start);
  const syncSpawn = t.mock.method(native, 'spawnSync', start);
  const asyncFile = t.mock.method(native, 'execFile', start);
  const syncFile = t.mock.method(native, 'execFileSync', start);
  syncBuiltinESMExports();
  try {
    const input = { windowsHide: false, stdio: 'ignore' as const, detached: true };
    const opts = { ...input, windowsHide: true };
    spawn('one', ['arg'], input);
    spawn('two', input);
    spawn('three');
    spawnDesktopApp('desktop', ['arg'], opts);
    assert.deepEqual(asyncSpawn.mock.calls.map((c) => c.arguments), [
      ['one', ['arg'], opts], ['two', opts], ['three', { windowsHide: true }],
      ['desktop', ['arg'], { ...opts, windowsHide: false, shell: false }],
    ]);
    spawnSync('one', ['arg'], { encoding: 'utf8' });
    assert.deepEqual(syncSpawn.mock.calls[0]?.arguments, ['one', ['arg'], { encoding: 'utf8', windowsHide: true }]);
    execFileSync('one', { timeout: 500 });
    assert.deepEqual(syncFile.mock.calls[0]?.arguments, ['one', { timeout: 500, windowsHide: true }]);
    const cb = () => {};
    execFile('one', ['arg'], { encoding: 'utf8', windowsHide: false }, cb);
    execFile('two', cb);
    execFile('three', ['arg'], cb);
    assert.deepEqual(asyncFile.mock.calls.map((c) => c.arguments), [
      ['one', ['arg'], { encoding: 'utf8', windowsHide: true }, cb],
      ['two', [], { windowsHide: true }, cb],
      ['three', ['arg'], { windowsHide: true }, cb],
    ]);
    assert.equal(input.windowsHide, false, 'the caller’s options are not mutated');
  } finally {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  }
});
