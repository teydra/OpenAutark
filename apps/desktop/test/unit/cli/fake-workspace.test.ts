// The headless runtime's --fake workspace (src/runtime/cli.ts) and that of a test runtime on a real provider:
// with --fake and neither --workspace nor WORKFORCE_WORKSPACE the agents' files live in
// <data>/workspace – never in ~/Workforce, also when HOME/USERPROFILE point into the temp profile
// (the E2E tests do that so the runtime never sees the real home).
// cli.ts starts a runtime on import, so its default is checked in the source (like
// compose/services-wiring.test.ts).
// Owns: these assertions only. Never: starts a runtime, touches the file system or the real home.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const source = (file: string) => readFileSync(new URL(file, root), 'utf8');

test('--fake without a workspace option: the agents\' files are <data>/workspace', () => {
  const cli = source('src/runtime/cli.ts');
  const fallback = /\?\? \(fake \|\| inside \? path\.join\(dataDir, '([^']+)'\) : undefined\)/.exec(cli);
  assert.ok(fallback, 'cli.ts falls back to a folder in the data dir with --fake (and with --inside)');
  assert.equal(fallback[1], 'workspace');
});

test('a test runtime on a real provider (fake: false) gets a workspace in its own data dir too', () => {
  const helper = source('test/e2e/lib/runtime-client.mjs');
  const named = /if \(options\.fake !== false\) args\.push\('--fake'\);\s*else args\.push\('--workspace', options\.env\?\.WORKFORCE_WORKSPACE \?\? path\.join\(dataDir, '([^']+)'\)\);/.exec(helper);
  assert.ok(named, 'runtime-client.mjs names --workspace where it leaves out --fake: the default there is the person\'s ~/Workforce');
  assert.equal(named[1], 'workspace');
});
