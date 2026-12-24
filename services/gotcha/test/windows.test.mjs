import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { loginPaths, wranglerCommand } from '../jobs/cloud.mjs';
import { wrangler } from '../jobs/deploy.mjs';

test('whoami and deploy pass the absolute JS entry and each argument separately to Node', () => {
  const config = resolve('fake path & spaces', 'wrangler.json');
  for (const ext of ['js', 'cjs']) {
    const entry = resolve('fake tools & scripts', 'wrangler', 'bin', 'wrangler.' + ext);
    for (const args of [['whoami'], ['deploy', '--config', config]]) {
      assert.deepEqual(wranglerCommand(args, entry), [process.execPath, [entry, ...args]]);
    }
  }
  // guard/deploy imports this same single-settings wrapper.
  assert.equal(wrangler.length, 1);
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
