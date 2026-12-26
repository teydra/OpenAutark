import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loginPaths, wranglerCommand } from '../jobs/cloud.mjs';

test('wrangler gets its absolute JS entry and each argument separately, through Node', () => {
  for (const ext of ['js', 'cjs']) {
    const entry = resolve('fake tools & scripts', 'wrangler', 'bin', 'wrangler.' + ext);
    for (const args of [['whoami'], ['whoami', '--config', resolve('fake path & spaces', 'wrangler.json')]]) {
      assert.deepEqual(wranglerCommand(args, entry), [process.execPath, [entry, ...args]]);
    }
  }
});

test('ordinary executables and relative names still run directly', () => {
  for (const name of ['wrangler', resolve('tools', 'wrangler.exe'), './wrangler.js', 'wrangler.cjs']) {
    assert.deepEqual(wranglerCommand(['whoami'], name), [name, ['whoami']]);
  }
});

test('only Windows adds the roaming config, after the two existing login locations', () => {
  const home = resolve('fake home');
  const roaming = join(home, 'AppData', 'Roaming');
  const file = '.wrangler/config/default.toml';
  const previous = [join(home, file), join(home, '.config', file)];
  assert.deepEqual(loginPaths(home, 'win32', roaming), [...previous, join(roaming, 'xdg.config', file)]);
  assert.deepEqual(loginPaths(home, 'linux', roaming), previous);
  assert.deepEqual(loginPaths(home, 'win32', undefined), previous);
  assert.deepEqual(loginPaths(home, 'win32', 'relative'), previous);
});
