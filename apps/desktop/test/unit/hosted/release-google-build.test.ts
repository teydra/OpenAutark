// The desktop build must reject a missing release OAuth pair before writing any outputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const build = fileURLToPath(new URL('../../../scripts/build.mjs', import.meta.url));

test('desktop release needs both Google Desktop OAuth values; dev builds can use their own client', () => {
  for (const [id, secret] of [['', ''], ['fake-id', ''], ['', 'fake-value'], [' ', ' ']]) {
    const result = spawnSync(process.execPath, [build, '--release'], {
      env: { ...process.env, AUTARK_GOOGLE_CLIENT_ID: id, AUTARK_GOOGLE_CLIENT_SECRET: secret }, encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Release build requires AUTARK_GOOGLE_CLIENT_ID and AUTARK_GOOGLE_CLIENT_SECRET/);
    assert.doesNotMatch(result.stderr, /fake-id|fake-value/);
  }
  // An unknown target stops before compiling, but gets past the dev config check.
  // Use only an unknown target so this invocation doesn't remove existing build outputs.
  const result = spawnSync(process.execPath, [build, '--only', 'no-such-build-target'], {
    env: { ...process.env, AUTARK_GOOGLE_CLIENT_ID: '', AUTARK_GOOGLE_CLIENT_SECRET: '' }, encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.match(result.stderr, /Unknown build target: no-such-build-target/);
});
