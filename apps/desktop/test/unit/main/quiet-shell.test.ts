import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { shell } from 'electron';
import { installQuietShell } from '../../../src/main/quiet-shell.ts';

test('quiet shell intercepts repair folder and external link without invoking desktop; trash remains real', async () => {
  const calls: string[] = [], lines: string[] = [];
  const real = { openPath: async () => { calls.push('path'); return ''; }, showItemInFolder: () => { calls.push('folder'); }, openExternal: async () => { calls.push('external'); }, trashItem: async () => { calls.push('trash'); } } as unknown as typeof shell;
  installQuietShell(real, true, { line: line => lines.push(line) });
  real.showItemInFolder('/tmp/repair/diagnostics.txt');
  await real.openPath('/tmp/repair');
  await real.openExternal('https://example.com/');
  await real.trashItem('/tmp/discard');
  assert.deepEqual(calls, ['trash']);
  assert.deepEqual(lines, ['test: showItemInFolder not shown: /tmp/repair/diagnostics.txt', 'test: openPath not shown: /tmp/repair', 'test: openExternal not shown: https://example.com/']);
});

test('quiet shell leaves normal launches untouched', async () => {
  let called = false;
  const real = { openExternal: async () => { called = true; } } as unknown as typeof shell;
  installQuietShell(real, false, { line: () => assert.fail('unexpected log') });
  await real.openExternal('https://example.com/');
  assert.equal(called, true);
});
