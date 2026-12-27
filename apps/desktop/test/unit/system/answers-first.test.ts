// The runtime goes first on a full Windows PC (runtime/system/answers-first.ts), and what it starts does not.
// Owns: these assertions. Never: changes the priority of the test's own process.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { answersFirst } from '../../../src/runtime/system/answers-first.ts';

const { PRIORITY_ABOVE_NORMAL, PRIORITY_NORMAL } = os.constants.priority;

test('on Windows it asks for one step above normal, elsewhere for nothing', () => {
  const asked: number[] = [];
  const raise = (priority: number) => { asked.push(priority); };
  assert.equal(answersFirst('win32', raise), true);
  assert.deepEqual(asked, [PRIORITY_ABOVE_NORMAL]);
  for (const platform of ['linux', 'darwin', 'android']) assert.equal(answersFirst(platform, raise), false);
  assert.deepEqual(asked, [PRIORITY_ABOVE_NORMAL], 'there raising needs root, and the engines would inherit it');
});

test('a PC that refuses leaves the runtime as it was and stops no start', () => {
  assert.equal(answersFirst('win32', () => { throw new Error('EPERM'); }), false);
});

test('on a real Windows PC the process goes first, and a program it starts runs at normal', { skip: process.platform !== 'win32' }, () => {
  const file = pathToFileURL(path.join(import.meta.dirname, '../../../src/runtime/system/answers-first.ts')).href;
  const code = `
    import os from 'node:os';
    import { execFileSync } from 'node:child_process';
    import { answersFirst } from ${JSON.stringify(file)};
    const went = answersFirst();
    const child = Number(execFileSync(process.execPath, ['-e', 'console.log(os.getPriority())'], { encoding: 'utf8', windowsHide: true }));
    console.log(JSON.stringify({ went, own: os.getPriority(), child }));`;
  const said = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', windowsHide: true })) as unknown;
  assert.deepEqual(said, { went: true, own: PRIORITY_ABOVE_NORMAL, child: PRIORITY_NORMAL });
});
